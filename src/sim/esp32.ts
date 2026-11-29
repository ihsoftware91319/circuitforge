/**
 * Runs an ESP32 sketch compiled to WebAssembly (behavioural model of the Arduino-ESP32 API, not Xtensa emulation).
 * Time is simulated: the sketch pauses in delay() via asyncify while the rest of the circuit keeps simulating, and
 * every hardware call costs a little time so busy-wait loops (pulseIn, DHT bit timing) still advance the clock.
 */
import type { MqttBroker } from './mqtt';

export interface Esp32Host {
  onPinChange(): void;                 // re-solve the circuit after a GPIO change
  fireDue(nowUs: number): void;        // run timed circuit events up to this time
  serialOut(text: string): void;
  i2cStart(addr: number, read: boolean): boolean;
  i2cWrite(v: number): boolean;
  i2cRead(): number;
  i2cStop(): void;
  wifiAvailable(): boolean;
  broker: MqttBroker;
}

export interface PinState { mode: number; out: number; pwm: { freq: number; duty: number } | null }
const OUTPUT = 0x03, PULLUP = 0x04, PULLDOWN = 0x08;
const CALL_COST_US = 0.5;
const ASYNC_IMPORTS = ['cf_delay_us', 'cf_yield', 'cf_pin_read', 'cf_adc_read', 'cf_now_us', 'cf_serial_available', 'cf_wifi_status', 'cf_i2c_start', 'cf_mqtt_connect'];
export const ESP32_ASYNC_IMPORTS = ASYNC_IMPORTS;

export function decodeWasm(fw: string): Uint8Array | null {
  if (!fw.startsWith('wasm:')) return null;
  const b64 = fw.slice(5);
  if (typeof atob === 'function') { const s = atob(b64); const u = new Uint8Array(s.length); for (let i = 0; i < s.length; i++) u[i] = s.charCodeAt(i); return u; }
  return new Uint8Array(Buffer.from(b64, 'base64'));
}

export class Esp32Runtime {
  nowUs = 0;
  pins: PinState[] = Array.from({ length: 40 }, () => ({ mode: 0, out: 0, pwm: null }));
  inLevel = new Uint8Array(40);
  adcVolts = new Float64Array(40);
  error: string | null = null;
  /** things the sketch did that would misbehave on a real ESP32 (key → message) */
  warnings = new Map<string, string>();
  wifi = { status: 6, connectAt: -1, ssid: '' };
  mqttId = `esp32-${Math.random().toString(36).slice(2, 7)}`;
  mqttUp = false;
  private mqttQueue: [string, string][] = [];
  private serialIn: number[] = [];
  private isrMode = new Int8Array(40);
  private isrQueue: number[] = [];
  private ex!: any;
  private mem!: WebAssembly.Memory;
  private data = 0;
  private phase: 'setup' | 'loop' | 'halted' = 'setup';
  private sleeping = false;
  private wakeAt = 0;
  private target = 0;

  private constructor(private host: Esp32Host) {}

  static async create(wasm: Uint8Array | WebAssembly.Module, host: Esp32Host): Promise<Esp32Runtime> {
    const rt = new Esp32Runtime(host);
    const module = wasm instanceof WebAssembly.Module ? wasm : await WebAssembly.compile(wasm as BufferSource);
    const inst = await WebAssembly.instantiate(module, { env: rt.envImports(), wasi_snapshot_preview1: rt.wasiImports() });
    rt.ex = inst.exports;
    rt.mem = rt.ex.memory;
    rt.ex._initialize?.();
    rt.data = rt.ex.cf_asyncify_data();
    return rt;
  }

  // ---------------------------------------------------------------- scheduling
  /** Run the sketch until simulated time `untilUs` (or until it sleeps past it). */
  runUntil(untilUs: number) {
    this.target = untilUs;
    let guard = 0;
    while (this.phase !== 'halted' && guard++ < 100_000) {
      if (this.sleeping) {
        if (this.wakeAt > untilUs) { this.advanceTo(untilUs); return; }
        this.advanceTo(this.wakeAt);
        this.call(true);
      } else {
        if (this.nowUs >= untilUs) return;
        this.call(false);
      }
    }
  }

  private advanceTo(us: number) { if (us > this.nowUs) { this.nowUs = us; this.host.fireDue(us); } }

  private call(resume: boolean) {
    const fn = this.phase === 'setup' ? this.ex.cf_setup : this.ex.cf_loop;
    try {
      if (resume) { this.sleeping = false; this.ex.asyncify_start_rewind(this.data); }
      fn();
      if (this.ex.asyncify_get_state() === 1) { this.ex.asyncify_stop_unwind(); this.sleeping = true; return; }
      // the entry point returned normally
      if (this.phase === 'setup') this.phase = 'loop';
      this.advanceTo(this.nowUs + 1);                  // loop() itself takes a little time
    } catch (e: any) {
      this.phase = 'halted';
      this.error = `ESP32 sketch stopped: ${e?.message ?? e}`;
      this.host.serialOut(`\r\n[${this.error}]\r\n`);
    }
  }

  /** Inside an import: either finish a resume, or pause the sketch until `wake`. Returns true if the caller should return now. */
  private sleepUntil(wake: number): boolean {
    if (this.ex.asyncify_get_state() === 2) { this.ex.asyncify_stop_rewind(); return false; }   // just resumed
    this.wakeAt = wake;
    this.ex.asyncify_start_unwind(this.data);
    return true;
  }
  /** Cheap calls advance time a little; when the frame's time is used up the sketch yields. */
  private cost(us = CALL_COST_US): boolean {
    if (this.ex.asyncify_get_state() === 2) { this.ex.asyncify_stop_rewind(); return false; }
    this.advanceTo(this.nowUs + us);
    if (this.nowUs >= this.target) { this.wakeAt = this.nowUs; this.ex.asyncify_start_unwind(this.data); return true; }
    return false;
  }

  // ---------------------------------------------------------------- simulator side
  setInput(pin: number, high: boolean, volts: number) {
    const prev = this.inLevel[pin];
    this.inLevel[pin] = high ? 1 : 0;
    this.adcVolts[pin] = volts;
    const m = this.isrMode[pin];
    if (m && prev !== this.inLevel[pin]) {
      const rising = !prev && high;
      if (m === 3 || (m === 1 && rising) || (m === 2 && !rising)) this.isrQueue.push(pin);
    }
  }
  sendSerial(text: string) { for (const ch of text) this.serialIn.push(ch.charCodeAt(0) & 255); }
  get halted() { return this.phase === 'halted'; }
  dispose() { if (this.mqttUp) this.host.broker.disconnect(this.mqttId); }

  // ---------------------------------------------------------------- imports
  private str(ptr: number, len: number) { return new TextDecoder().decode(new Uint8Array(this.mem.buffer, ptr, len)); }

  private envImports() {
    const rt = this;
    const pinChanged = () => this.host.onPinChange();
    return {
      cf_pin_mode(pin: number, mode: number) {
        if (pin >= 40) return;
        if (pin >= 34 && (mode & 0x02)) rt.warnings.set(`out${pin}`, `pinMode(${pin}, OUTPUT): GPIO${pin} is input-only on a real ESP32 – it can never drive a load.`);
        if (pin >= 34 && (mode === 0x05 || mode === 0x09)) rt.warnings.set(`pull${pin}`, `GPIO${pin} has no internal pull-up/pull-down on a real ESP32 – add an external resistor (10 kΩ).`);
        if (pin >= 6 && pin <= 11) rt.warnings.set(`flash${pin}`, `GPIO${pin} is connected to the ESP32's flash chip – using it will crash a real board.`);
        rt.pins[pin].mode = mode; pinChanged();
      },
      cf_pin_write(pin: number, v: number) {
        if (pin >= 40) return;
        const p = rt.pins[pin];
        if (p.mode !== OUTPUT && p.mode !== 0x13) p.mode = OUTPUT;   // writing an unconfigured pin drives it, like the real core after pinMode
        if (p.out !== v || p.pwm) { p.out = v; p.pwm = null; pinChanged(); }
      },
      cf_pin_read(pin: number) { if (rt.cost()) return 0; const p = rt.pins[pin]; return p && p.mode === OUTPUT ? p.out : rt.inLevel[pin] ?? 0; },
      cf_adc_read(pin: number) {
        if (rt.cost(10)) return 0;
        if (rt.wifi.status === 3 && [0, 2, 4, 12, 13, 14, 15, 25, 26, 27].includes(pin)) rt.warnings.set(`adc2_${pin}`, `analogRead(${pin}) while WiFi is on: GPIO${pin} is an ADC2 pin, which a real ESP32 can't read while WiFi is active. Use an ADC1 pin (GPIO32–39).`);
        return Math.max(0, Math.min(4095, Math.round(((rt.adcVolts[pin] ?? 0) / 3.3) * 4095))); },
      cf_pwm(pin: number, freq: number, duty: number) {
        if (pin >= 40) return;
        const p = rt.pins[pin];
        p.mode = OUTPUT;
        p.pwm = freq > 0 && duty > 0 ? { freq, duty: Math.min(1, duty) } : null;
        p.out = duty >= 1 ? 1 : 0;
        pinChanged();
      },
      cf_now_us() { if (rt.cost(0.2)) return 0; return rt.nowUs; },
      cf_delay_us(us: number) { rt.sleepUntil(rt.nowUs + Math.max(0, us)); },
      cf_yield() { rt.sleepUntil(rt.nowUs + 1); },
      cf_isr_take() { return rt.isrQueue.length ? rt.isrQueue.shift()! : -1; },
      cf_isr_mode(pin: number, mode: number) { if (pin < 40) rt.isrMode[pin] = mode; },
      cf_serial_write(ptr: number, n: number) { rt.host.serialOut(rt.str(ptr, n)); },
      cf_serial_available() { if (rt.cost()) return 0; return rt.serialIn.length; },
      cf_serial_read() { return rt.serialIn.length ? rt.serialIn.shift()! : -1; },
      cf_i2c_start(addr: number, read: number) { if (rt.cost(25)) return 0; return rt.host.i2cStart(addr, !!read) ? 1 : 0; },
      cf_i2c_write(v: number) { rt.advanceTo(rt.nowUs + 22); return rt.host.i2cWrite(v & 255) ? 1 : 0; },
      cf_i2c_read() { rt.advanceTo(rt.nowUs + 22); return rt.host.i2cRead() & 255; },
      cf_i2c_stop() { rt.host.i2cStop(); },
      cf_wifi_begin(ptr: number, n: number) { rt.wifi.ssid = rt.str(ptr, n); rt.wifi.status = 6; rt.wifi.connectAt = rt.nowUs + 1_200_000; },
      cf_wifi_status() {
        if (rt.cost(50)) return 0;
        if (!rt.host.wifiAvailable()) { if (rt.wifi.status === 3) rt.dropMqtt(); rt.wifi.status = rt.wifi.connectAt >= 0 ? 5 : 6; if (rt.wifi.connectAt >= 0) rt.wifi.connectAt = Math.max(rt.wifi.connectAt, rt.nowUs + 1_200_000); return rt.wifi.status; }
        if (rt.wifi.connectAt >= 0 && rt.nowUs >= rt.wifi.connectAt) rt.wifi.status = 3;
        return rt.wifi.status;
      },
      cf_wifi_disconnect() { rt.wifi.status = 6; rt.wifi.connectAt = -1; rt.dropMqtt(); },
      cf_mqtt_connect(_h: number, _hn: number, _port: number, idp: number, idn: number) {
        if (rt.sleepUntil(rt.nowUs + 30_000)) return 0;                     // a connect takes a moment
        if (rt.wifi.status !== 3 || !rt.host.wifiAvailable()) return 0;
        if (rt.mqttUp) rt.host.broker.disconnect(rt.mqttId);
        rt.mqttId = rt.str(idp, idn) || rt.mqttId;
        rt.host.broker.connect(rt.mqttId, (t, p) => { rt.mqttQueue.push([t, p]); if (rt.mqttQueue.length > 200) rt.mqttQueue.shift(); });
        rt.mqttUp = true;
        return 1;
      },
      cf_mqtt_connected() { if (rt.mqttUp && (rt.wifi.status !== 3 || !rt.host.wifiAvailable())) rt.dropMqtt(); return rt.mqttUp ? 1 : 0; },
      cf_mqtt_disconnect() { rt.dropMqtt(); },
      cf_mqtt_publish(tp: number, tn: number, pp: number, pn: number, retain: number) {
        if (!rt.mqttUp) return 0;
        rt.host.broker.publish(rt.mqttId, rt.str(tp, tn), rt.str(pp, pn), !!retain, rt.nowUs / 1e6);
        return 1;
      },
      cf_mqtt_subscribe(tp: number, tn: number) { return rt.mqttUp && rt.host.broker.subscribe(rt.mqttId, rt.str(tp, tn)) ? 1 : 0; },
      cf_mqtt_poll(tp: number, tcap: number, pp: number, pcap: number, lensPtr: number) {
        const m = rt.mqttQueue.shift();
        if (!m) return 0;
        const enc = new TextEncoder(), t = enc.encode(m[0]).slice(0, tcap), p = enc.encode(m[1]).slice(0, pcap);
        new Uint8Array(rt.mem.buffer, tp, t.length).set(t);
        new Uint8Array(rt.mem.buffer, pp, p.length).set(p);
        new Int32Array(rt.mem.buffer, lensPtr, 2).set([t.length, p.length]);
        return 1;
      },
      cf_random() { return (Math.random() * 0x100000000) >>> 0; },
    };
  }
  private dropMqtt() { if (this.mqttUp) { this.host.broker.disconnect(this.mqttId); this.mqttUp = false; } }

  /** Minimal WASI: stdout/stderr go to the serial monitor, everything else is stubbed. */
  private wasiImports() {
    const rt = this;
    const ENOSYS = 52;
    const base: Record<string, (...a: number[]) => number> = {
      fd_write(fd: number, iovs: number, n: number, out: number) {
        const v = new DataView(rt.mem.buffer); let total = 0;
        for (let i = 0; i < n; i++) {
          const p = v.getUint32(iovs + i * 8, true), l = v.getUint32(iovs + i * 8 + 4, true);
          if (fd === 1 || fd === 2) rt.host.serialOut(rt.str(p, l));
          total += l;
        }
        v.setUint32(out, total, true); return 0;
      },
      fd_close: () => 0, fd_seek: () => ENOSYS, fd_fdstat_get: () => ENOSYS, fd_read: () => ENOSYS,
      environ_sizes_get(c: number, s: number) { const v = new DataView(rt.mem.buffer); v.setUint32(c, 0, true); v.setUint32(s, 0, true); return 0; },
      environ_get: () => 0, args_sizes_get(c: number, s: number) { const v = new DataView(rt.mem.buffer); v.setUint32(c, 0, true); v.setUint32(s, 0, true); return 0; }, args_get: () => 0,
      clock_time_get(_id: number, _p: bigint | number, out: number) { new DataView(rt.mem.buffer).setBigUint64(out, BigInt(Math.round(rt.nowUs * 1000)), true); return 0; },
      random_get(p: number, n: number) { const u = new Uint8Array(rt.mem.buffer, p, n); for (let i = 0; i < n; i++) u[i] = (Math.random() * 256) | 0; return 0; },
      proc_exit() { rt.phase = 'halted'; throw new Error('exit() was called'); },
      sched_yield: () => 0,
    };
    return new Proxy(base, { get: (o, k: string) => o[k] ?? (() => ENOSYS) });
  }
}
