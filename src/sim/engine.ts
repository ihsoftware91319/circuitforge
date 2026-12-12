import {
  CPU, avrInstruction, AVRTimer, timer0Config, timer1Config, timer2Config,
  AVRIOPort, portBConfig, portCConfig, portDConfig, AVRUSART, usart0Config,
  AVRADC, adcConfig, PinState, AVRTWI, twiConfig, type TWIEventHandler,
} from 'avr8js';
import { PARTS } from '../parts';
import { staticLinks } from '../breadboard';
import { Esp32Runtime, decodeWasm } from './esp32';
import { MqttBroker } from './mqtt';
import type { PartInst, PartLive, Project } from '../model';

export const F_CPU = 16_000_000;
export const DIGITAL_PINS = Array.from({ length: 14 }, (_, i) => `D${i}`);
const US = F_CPU / 1e6; // cycles per microsecond

export interface SimSnapshot {
  time: number;
  cycles: number;
  hasProgram: boolean;
  parts: Record<string, PartLive>;
  burned: string[];
  volts: Record<string, number | null>;
  shorts: string[];
  /** runtime hardware warnings (things that would fail on a real board) */
  hw: { id: string; message: string; severity: 'error' | 'warning'; partId?: string }[];
}

export function parseHex(text: string): Uint16Array {
  const bytes = new Uint8Array(0x8000);
  let max = 0;
  for (const line of text.split(/\r?\n/)) {
    if (line[0] !== ':') continue;
    const len = parseInt(line.substr(1, 2), 16);
    const addr = parseInt(line.substr(3, 4), 16);
    if (parseInt(line.substr(7, 2), 16) !== 0) continue;
    for (let i = 0; i < len; i++) bytes[addr + i] = parseInt(line.substr(9 + i * 2, 2), 16);
    max = Math.max(max, addr + len);
  }
  const words = new Uint16Array(0x4000);
  for (let i = 0; i < max; i++) words[i >> 1] |= bytes[i] << (8 * (i & 1));
  return words;
}

// ===================================================================== solver context
/**
 * Levels are resolved per net with a priority:
 *   3 = hard driver (GND, supplies, MCU outputs, IC outputs)
 *   2 = propagated through a resistor / pot / diode
 *   1 = weak pull-up (MCU internal, module pull-up resistors)
 */
export interface Ctx {
  find(i: number): number;
  union(a: number, b: number): void;
  drive(i: number, v: number, p: number, pwm?: Pwm): void;
  set(i: number, v: number, p: number, pwm?: Pwm): void;
  /** PWM carried by a net driven from a hardware PWM output (ESP32 LEDC): brightness, speed, servo angle use it */
  pwm(i: number): Pwm | undefined;
  v(i: number): number;
  p(i: number): number;
  hi(i: number): 0 | 1;
  cycles: number;
}

export interface Pwm { freq: number; duty: number }

/** Time-averaged value (PWM brightness, motor speed, meter readings). */
class Avg {
  acc = 0; last: number; val = 0; win: number; out = 0; window: number;
  constructor(c: number, window = 8000) { this.last = c; this.win = c; this.window = window; }
  set(v: number, c: number) { this.acc += (c - this.last) * this.val; this.last = c; this.val = v; }
  sample(c: number) {
    const span = c - this.win;
    if (span > this.window) { this.out = (this.acc + (c - this.last) * this.val) / span; this.acc = 0; this.last = c; this.win = c; }
    else if (span < 0) { this.acc = 0; this.last = c; this.win = c; }
    return this.out;
  }
}

interface Inst {
  id: string;
  type: string;
  state: any;
  order?: number;                    // lower drives first (sources)
  merge?(s: Ctx): void;              // dynamic connections (switches, transistors)
  drive?(s: Ctx): void;              // drivers
  prop?(s: Ctx): boolean;            // resistive propagation; true if something changed
  settle?(s: Ctx): boolean;          // combinational state from levels; true if it changed
  commit?(s: Ctx): boolean;          // sequential logic after convergence; true if outputs changed
  live?(cycles: number): PartLive;
  onInput?(sub: string, down: boolean): void;
  i2c?: I2CDevice;
}

/** An I2C target on the bus; ok() = wired to the MCU's SDA/SCL and powered. */
interface I2CDevice {
  addr(): number;
  ok(): boolean;
  start(read: boolean): void;
  write(v: number): boolean;
  read(): number;
  stop(): void;
}

interface B {
  part: PartInst;
  props: Record<string, any>;
  pin(id: string): number;
  sim: Simulator;
  old: any;
  now: number;
}

const powered = (s: Ctx, vcc: number, gnd: number): { g: number; V: number } | null => {
  if (s.p(vcc) === 0 || s.p(gnd) === 0) return null;
  const g = s.v(gnd), V = s.v(vcc) - g;
  return V >= 2 ? { g, V } : null;
};
const lampLit = (s: Ctx, a: number, k: number) => s.p(a) > 0 && s.p(k) > 0 && s.v(a) - s.v(k) >= 1.6;

function lamps(b: B, pairs: [number, number][], extra: Partial<Inst> = {}): Inst {
  const st = b.old?.avgs?.length === pairs.length ? b.old : { avgs: pairs.map(() => new Avg(b.now)) };
  return {
    id: b.part.id, type: b.part.type, state: st, ...extra,
    commit(s) { pairs.forEach(([a, k], i) => st.avgs[i].set(lampLit(s, a, k) ? (s.pwm(a) ?? s.pwm(k))?.duty ?? 1 : 0, s.cycles)); return false; },
    live(c) { return { duties: st.avgs.map((x: Avg) => x.sample(c)) }; },
  };
}

const SWITCH = (b: B, a: string, c: string, closed: () => boolean): Inst => ({
  id: b.part.id, type: b.part.type, state: {},
  merge(s) { if (closed()) s.union(b.pin(a), b.pin(c)); },
});


/** HD44780 character-LCD controller (DDRAM, 4/8-bit interface, entry mode, display control). */
class HD44780 {
  ddram = new Array(128).fill(32);
  addr = 0; mode8 = true; half = -1; display = true; cgram = false; inc = true;
  /** called on each falling edge of E with the data lines (hi nibble D7..D4, lo nibble D3..D0) */
  edge(rs: number, hiN: number, loN: number) {
    if (this.mode8) this.exec(rs, (hiN << 4) | loN);
    else if (this.half < 0) this.half = hiN;
    else { const v = (this.half << 4) | hiN; this.half = -1; this.exec(rs, v); }
  }
  private exec(rs: number, v: number) {
    if (rs) {
      if (!this.cgram) { this.ddram[this.addr & 0x7f] = v; this.addr = (this.addr + (this.inc ? 1 : 127)) & 0x7f; }
      return;
    }
    if (v & 0x80) { this.addr = v & 0x7f; this.cgram = false; }
    else if (v & 0x40) this.cgram = true;
    else if (v & 0x20) { this.mode8 = !!(v & 0x10); this.half = -1; }
    else if (v & 0x10) { /* cursor/display shift: not modelled */ }
    else if (v & 0x08) this.display = !!(v & 0x04);
    else if (v & 0x04) this.inc = !!(v & 0x02);
    else if (v & 0x02) this.addr = 0;
    else if (v & 0x01) { this.ddram.fill(32); this.addr = 0; this.inc = true; }
  }
  lines(on: boolean): string[] {
    const ch = (c: number) => (c >= 32 && c < 127 ? String.fromCharCode(c) : c < 8 ? '▮' : ' ');
    const line = (o: number) => this.ddram.slice(o, o + 16).map(ch).join('');
    return on && this.display ? [line(0), line(0x40)] : ['', ''];
  }
}

const SEG_ORDER = ['a', 'b', 'c', 'd', 'e', 'f', 'g', 'dp'];
const HALF_STEP = [0b1000, 0b1100, 0b0100, 0b0110, 0b0010, 0b0011, 0b0001, 0b1001];

// ===================================================================== behaviours
const BEHAVIOURS: Record<string, (b: B) => Inst> = {
  gnd: b => ({ id: b.part.id, type: 'gnd', state: {}, order: 0, drive: s => s.drive(b.pin('g'), 0, 3) }),
  vcc: b => ({ id: b.part.id, type: 'vcc', state: {}, order: 0, drive: s => s.drive(b.pin('v'), 5, 3) }),
  vcc33: b => ({ id: b.part.id, type: 'vcc33', state: {}, order: 0, drive: s => s.drive(b.pin('v'), 3.3, 3) }),
  battery: b => {
    const V = parseFloat(b.props.volts) || 9, P = b.pin('p'), N = b.pin('n');
    return {
      id: b.part.id, type: 'battery', state: {}, order: 1,
      drive(s) {
        if (s.p(N) === 3) s.drive(P, s.v(N) + V, 3);
        else if (s.p(P) === 3) s.drive(N, s.v(P) - V, 3);
        else { s.drive(N, 0, 3); s.drive(P, V, 3); }
      },
    };
  },

  resistor: b => {
    const A = b.pin('a'), Bp = b.pin('b');
    return {
      id: b.part.id, type: 'resistor', state: {},
      prop(s) {
        if (s.p(A) >= 2 && s.p(Bp) < 2) { s.set(Bp, s.v(A), 2, s.pwm(A)); return true; }
        if (s.p(Bp) >= 2 && s.p(A) < 2) { s.set(A, s.v(Bp), 2, s.pwm(Bp)); return true; }
        return false;
      },
    };
  },
  pot: b => potBehaviour(b),
  slidepot: b => potBehaviour(b),
  diode: b => diodeBehaviour(b, 0.7),
  schottky: b => diodeBehaviour(b, 0.3),

  npn: b => transistor(b, 'c', 'e', s => s.v(b.pin('b')) - s.v(b.pin('e')) >= 0.6),
  pnp: b => transistor(b, 'e', 'c', s => s.v(b.pin('e')) - s.v(b.pin('b')) >= 0.6),
  nmos: b => transistor(b, 'd', 's', s => s.v(b.pin('g')) - s.v(b.pin('s')) >= 2),
  pmos: b => transistor(b, 's', 'd', s => s.v(b.pin('s')) - s.v(b.pin('g')) >= 2),
  /** PC817: the input LED (≥1.2 V forward) switches the output transistor's C–E path */
  pc817: b => transistor(b, 'c', 'e', s => s.p(b.pin('a')) > 0 && s.p(b.pin('k')) > 0 && s.v(b.pin('a')) - s.v(b.pin('k')) >= 1.2),

  reg7805: b => regulator(b, 5, 2),
  ams1117: b => regulator(b, 3.3, 1.1),

  lamp: b => {
    const A = b.pin('a'), Bp = b.pin('b'), rating = parseFloat(b.props.rating) || 5;
    const st = b.old?.avg ? b.old : { avg: new Avg(b.now) };
    return {
      id: b.part.id, type: 'lamp', state: st,
      commit(s) {
        const v = s.p(A) > 0 && s.p(Bp) > 0 ? Math.abs(s.v(A) - s.v(Bp)) : 0;
        st.avg.set(v >= 0.6 * rating ? Math.min(1, v / rating) * ((s.pwm(A) ?? s.pwm(Bp))?.duty ?? 1) : 0, s.cycles);
        return false;
      },
      live(c) { return { duty: st.avg.sample(c) }; },
    };
  },

  led: b => {
    const A = b.pin('a'), K = b.pin('k');
    const st = b.old?.avg ? b.old : { avg: new Avg(b.now), burn: false };
    return {
      id: b.part.id, type: 'led', state: st,
      commit(s) { const lit = lampLit(s, A, K); st.avg.set(lit ? (s.pwm(A) ?? s.pwm(K))?.duty ?? 1 : 0, s.cycles); st.burn = lit && s.p(A) === 3 && s.p(K) === 3; return false; },
      live(c) { return { duty: st.avg.sample(c), burned: st.burn }; },
    };
  },
  rgbled: b => {
    const com = b.pin('com'), ca = b.props.common !== 'anode';
    return lamps(b, ['r', 'g', 'b'].map(ch => (ca ? [b.pin(ch), com] : [com, b.pin(ch)]) as [number, number]));
  },
  seg7: b => {
    const com = b.pin('com'), ca = b.props.common !== 'anode';
    return lamps(b, SEG_ORDER.map(sg => (ca ? [b.pin(sg), com] : [com, b.pin(sg)]) as [number, number]), {
      merge: s => s.union(b.pin('com'), b.pin('com2')),
    });
  },
  seg4: b => lamps(b, [1, 2, 3, 4].flatMap(d => SEG_ORDER.map(sg => [b.pin(sg), b.pin(`D${d}`)] as [number, number]))),
  bargraph: b => lamps(b, Array.from({ length: 10 }, (_, i) => [b.pin(`A${i + 1}`), b.pin('k')] as [number, number])),
  matrix8: b => lamps(b, Array.from({ length: 64 }, (_, i) => [b.pin(`R${(i >> 3) + 1}`), b.pin(`C${(i & 7) + 1}`)] as [number, number])),

  buzzer: b => {
    const P = b.pin('p'), N = b.pin('n');
    const st = b.old ?? { on: false, edges: 0, t0: b.now, freq: 0, buzz: false };
    return {
      id: b.part.id, type: 'buzzer', state: st,
      commit(s) {
        const on = s.p(P) > 0 && s.p(N) > 0 && s.v(P) - s.v(N) >= 2;
        st.pwmFreq = on ? (s.pwm(P) ?? s.pwm(N))?.freq ?? 0 : 0;
        if (on !== st.on) { st.edges++; st.on = on; }
        return false;
      },
      live(c) {
        const dt = (c - st.t0) / F_CPU;
        if (dt > 0.02) { st.freq = st.pwmFreq ? st.pwmFreq : st.edges > 4 ? st.edges / 2 / dt : st.on ? 2300 : 0; st.buzz = st.freq > 0; st.edges = 0; st.t0 = c; }
        else if (dt < 0) st.t0 = c;
        return { buzz: st.buzz, freq: st.freq };
      },
    };
  },

  // ---------------------------------------------------------- displays
  lcd1602: b => {
    const st = b.old?.hd ? b.old : { hd: new HD44780(), prevE: 0, powered: false, back: false };
    const pin = b.pin;
    return {
      id: b.part.id, type: 'lcd1602', state: st,
      commit(s) {
        const pw = powered(s, pin('VDD'), pin('VSS'));
        st.powered = !!pw;
        st.back = s.p(pin('A')) > 0 && s.p(pin('K')) > 0 && s.v(pin('A')) - s.v(pin('K')) >= 2;
        const e = s.hi(pin('E'));
        if (pw && st.prevE && !e) {
          const hiN = (s.hi(pin('D7')) << 3) | (s.hi(pin('D6')) << 2) | (s.hi(pin('D5')) << 1) | s.hi(pin('D4'));
          const loN = (s.hi(pin('D3')) << 3) | (s.hi(pin('D2')) << 2) | (s.hi(pin('D1')) << 1) | s.hi(pin('D0'));
          st.hd.edge(s.hi(pin('RS')), hiN, loN);
        }
        st.prevE = e;
        return false;
      },
      live() { return { text: st.hd.lines(st.powered), on: st.powered && st.back }; },
    };
  },

  // ---------------------------------------------------------- I2C devices
  lcd1602i2c: b => {
    // PCF8574 backpack: P0 RS, P1 RW, P2 EN, P3 backlight, P4..P7 = D4..D7
    const st = b.old?.hd ? b.old : { hd: new HD44780(), out: 0, prevE: 0 };
    return {
      id: b.part.id, type: 'lcd1602i2c', state: st,
      i2c: i2cTarget(b, () => parseInt(b.props.address) || 0x27, {
        write(v) { const e = (v >> 2) & 1; if (st.prevE && !e) st.hd.edge(v & 1, v >> 4, 0); st.prevE = e; st.out = v; return true; },
        read() { return st.out; },
      }),
      live() { const on = b.sim.devicePowered(b.pin('VCC'), b.pin('GND')); return { text: st.hd.lines(on), on: on && !!(st.out & 0x08) }; },
    };
  },
  oled: b => {
    const ARGS: Record<number, number> = { 0x20: 1, 0x21: 2, 0x22: 2, 0x81: 1, 0x8d: 1, 0xa8: 1, 0xd3: 1, 0xd5: 1, 0xd9: 1, 0xda: 1, 0xdb: 1, 0x26: 6, 0x27: 6, 0x29: 5, 0x2a: 5, 0xa3: 2 };
    const st = b.old?.ram ? b.old : { ram: new Uint8Array(1024), mode: 2, col: 0, page: 0, c0: 0, c1: 127, p0: 0, p1: 7, on: false, inv: false, remap: false, comRev: false, ver: 0, ctrl: true, data: false, single: false, op: -1, args: [] as number[] };
    const command = (v: number) => {
      if (st.op >= 0) {
        st.args.push(v);
        if (st.args.length < ARGS[st.op]) return;
        const [x, y] = st.args, op = st.op;
        st.op = -1; st.args = [];
        if (op === 0x20) st.mode = x & 3;
        else if (op === 0x21) { st.c0 = x & 127; st.c1 = y & 127; st.col = st.c0; }
        else if (op === 0x22) { st.p0 = x & 7; st.p1 = y & 7; st.page = st.p0; }
        return;
      }
      if (ARGS[v]) { st.op = v; st.args = []; return; }
      if (v === 0xae || v === 0xaf) st.on = v === 0xaf;
      else if (v === 0xa6 || v === 0xa7) st.inv = v === 0xa7;
      else if (v === 0xa0 || v === 0xa1) st.remap = v === 0xa1;
      else if (v === 0xc0 || v === 0xc8) st.comRev = v === 0xc8;
      else if (v >= 0xb0 && v <= 0xb7) st.page = v & 7;
      else if (v <= 0x0f) st.col = (st.col & 0xf0) | v;
      else if (v >= 0x10 && v <= 0x1f) st.col = ((st.col & 0x0f) | ((v & 0x0f) << 4)) & 127;
      st.ver++;
    };
    const data = (v: number) => {
      st.ram[st.page * 128 + st.col] = v; st.ver++;
      if (st.mode === 0) { if (++st.col > st.c1) { st.col = st.c0; if (++st.page > st.p1) st.page = st.p0; } }
      else if (st.mode === 1) { if (++st.page > st.p1) { st.page = st.p0; if (++st.col > st.c1) st.col = st.c0; } }
      else st.col = (st.col + 1) & 127;
    };
    return {
      id: b.part.id, type: 'oled', state: st,
      i2c: i2cTarget(b, () => parseInt(b.props.address) || 0x3c, {
        start() { st.ctrl = true; },
        write(v) {
          if (st.ctrl) { st.data = !!(v & 0x40); st.single = !!(v & 0x80); st.ctrl = false; return true; }
          if (st.data) data(v); else command(v);
          if (st.single) st.ctrl = true;
          return true;
        },
        read() { return st.on ? 0x00 : 0x40; },
      }),
      live() {
        const on = st.on && b.sim.devicePowered(b.pin('VCC'), b.pin('GND'));
        return { fb: st.ram, fbVer: st.ver, on, inv: st.inv, flip: (st.remap ? 0 : 1) | (st.comRev ? 0 : 2) };
      },
    };
  },
  bmp280: b => {
    const C = { T1: 27504, T2: 26435, T3: -1000, P1: 36477, P2: -10685, P3: 3024, P4: 2855, P5: 140, P6: -7, P7: 15500, P8: -14600, P9: 6000 };
    const st = b.old?.regs ? b.old : { regs: new Uint8Array(256), ptr: 0, expectReg: true };
    const r = st.regs;
    r[0xd0] = 0x58;
    const cal = [C.T1, C.T2, C.T3, C.P1, C.P2, C.P3, C.P4, C.P5, C.P6, C.P7, C.P8, C.P9];
    cal.forEach((v, i) => { const u = v & 0xffff; r[0x88 + i * 2] = u & 255; r[0x89 + i * 2] = u >> 8; });
    const tOf = (adc: number) => {
      const v1 = (adc / 16384 - C.T1 / 1024) * C.T2, v2 = (adc / 131072 - C.T1 / 8192) ** 2 * C.T3;
      return { t: (v1 + v2) / 5120, fine: v1 + v2 };
    };
    const pOf = (adc: number, fine: number) => {
      let v1 = fine / 2 - 64000, v2 = (v1 * v1 * C.P6) / 32768;
      v2 += v1 * C.P5 * 2; v2 = v2 / 4 + C.P4 * 65536;
      v1 = ((C.P3 * v1 * v1) / 524288 + C.P2 * v1) / 524288; v1 = (1 + v1 / 32768) * C.P1;
      let p = 1048576 - adc; p = ((p - v2 / 4096) * 6250) / v1;
      v1 = (C.P9 * p * p) / 2147483648; v2 = (p * C.P8) / 32768;
      return p + (v1 + v2 + C.P7) / 16;
    };
    const search = (f: (x: number) => number, target: number, increasing: boolean) => {
      let lo = 0, hi = (1 << 20) - 1;
      for (let i = 0; i < 24; i++) { const m = (lo + hi) >> 1; if ((f(m) < target) === increasing) lo = m; else hi = m; }
      return lo;
    };
    const sample = () => {
      const adcT = search(a => tOf(a).t, Math.max(-40, Math.min(85, +b.props.temp)), true);
      const fine = tOf(adcT).fine;
      const adcP = search(a => pOf(a, fine), Math.max(300, Math.min(1100, +b.props.pressure)) * 100, false);
      const put = (at: number, v: number) => { r[at] = (v >> 12) & 255; r[at + 1] = (v >> 4) & 255; r[at + 2] = (v & 15) << 4; };
      put(0xf7, adcP); put(0xfa, adcT);
    };
    return {
      id: b.part.id, type: 'bmp280', state: st,
      i2c: i2cTarget(b, () => parseInt(b.props.address) || 0x76, {
        start(read) { if (!read) st.expectReg = true; else if (st.ptr >= 0xf7 && st.ptr <= 0xfc) sample(); },
        write(v) { if (st.expectReg) { st.ptr = v; st.expectReg = false; } else { if (st.ptr !== 0xd0 && st.ptr < 0xf7) r[st.ptr] = v; st.ptr = (st.ptr + 1) & 255; } return true; },
        read() { const v = r[st.ptr]; st.ptr = (st.ptr + 1) & 255; return v; },
      }),
    };
  },
  mpu6050: b => {
    const st = b.old?.regs ? b.old : { regs: new Uint8Array(256), ptr: 0, expectReg: true };
    const r = st.regs;
    if (!b.old) r[0x6b] = 0x40; // sleeping after power-up
    r[0x75] = 0x68;
    const sample = () => {
      const sleep = r[0x6b] & 0x40;
      const aScale = 16384 / (1 << ((r[0x1c] >> 3) & 3)), gScale = 131 / (1 << ((r[0x1b] >> 3) & 3));
      const vals = sleep ? [0, 0, 0, 0, 0, 0, 0] : [
        +b.props.ax * aScale, +b.props.ay * aScale, +b.props.az * aScale, (+b.props.temp - 36.53) * 340,
        +b.props.gx * gScale, +b.props.gy * gScale, +b.props.gz * gScale,
      ];
      vals.forEach((v, i) => { const w = Math.max(-32768, Math.min(32767, Math.round(v))) & 0xffff; r[0x3b + i * 2] = w >> 8; r[0x3c + i * 2] = w & 255; });
    };
    return {
      id: b.part.id, type: 'mpu6050', state: st,
      i2c: i2cTarget(b, () => parseInt(b.props.address) || 0x68, {
        start(read) { if (!read) st.expectReg = true; else if (st.ptr >= 0x3b && st.ptr <= 0x48) sample(); },
        write(v) { if (st.expectReg) { st.ptr = v; st.expectReg = false; } else { if (st.ptr !== 0x75) r[st.ptr] = v; st.ptr = (st.ptr + 1) & 255; } return true; },
        read() { const v = r[st.ptr]; st.ptr = (st.ptr + 1) & 255; return v; },
      }),
    };
  },
  ds3231: b => {
    const st = b.old?.regs ? b.old : { regs: new Uint8Array(0x13), ptr: 0, expectReg: true };
    const r = st.regs;
    const base = (() => {
      const m = /^(\d{1,2}):(\d{1,2})(?::(\d{1,2}))?$/.exec(String(b.props.start ?? '12:00:00'));
      return m ? (+m[1]) * 3600 + (+m[2]) * 60 + (+m[3] || 0) : 43200;
    })();
    const [y0, m0, d0] = (() => {
      const m = /^(\d{4})-(\d{1,2})-(\d{1,2})$/.exec(String(b.props.date ?? '2026-01-01'));
      return m ? [+m[1], +m[2], +m[3]] : [2026, 1, 1];
    })();
    const bcd = (n: number) => ((Math.floor(n / 10) << 4) | (n % 10)) & 0xff;
    const refresh = () => {
      const t = base + Math.floor(b.sim.cycles / F_CPU);
      const d = new Date(Date.UTC(y0, m0 - 1, d0 + Math.floor(t / 86400)));
      r[0x00] = bcd(t % 60);
      r[0x01] = bcd(Math.floor(t / 60) % 60);
      r[0x02] = bcd(Math.floor(t / 3600) % 24);
      r[0x03] = d.getUTCDay() + 1;                       // 1 = Sunday, as in the DS3231
      r[0x04] = bcd(d.getUTCDate());
      r[0x05] = bcd(d.getUTCMonth() + 1);
      r[0x06] = bcd(d.getUTCFullYear() % 100);
      r[0x0e] = 0x00; r[0x0f] = 0x00;                    // control, status (OSF cleared)
      r[0x10] = 0x00; r[0x11] = 25; r[0x12] = 0x00;      // ageing, temperature 25.00 °C
    };
    refresh();
    return {
      id: b.part.id, type: 'ds3231', state: st,
      i2c: i2cTarget(b, () => 0x68, {
        start(read) { st.expectReg = !read; if (read) refresh(); },
        write(v) { if (st.expectReg) { st.ptr = v & 0x7f; st.expectReg = false; } else st.ptr = (st.ptr + 1) % 0x13; return true; },
        read() { refresh(); const v = r[st.ptr] ?? 0; st.ptr = (st.ptr + 1) % 0x13; return v; },
      }),
    };
  },
  ads1115: b => {
    const st = b.old?.conf !== undefined ? b.old : { conf: 0x8583, ptr: 0, expectReg: true, rhi: true, conv: 0 };
    const convert = () => {
      const mux = (st.conf >> 12) & 7, pga = (st.conf >> 9) & 7;
      const fs = [6.144, 4.096, 2.048, 1.024, 0.512, 0.256, 0.256, 0.256][pga];
      const a = [b.props.a0, b.props.a1, b.props.a2, b.props.a3].map(x => Math.max(0, Math.min(5, +x || 0)));
      // ADS1115: 100..111 are single-ended AIN0..3; 000..011 the four differential pairs
      const v = mux >= 4 ? a[mux - 4] : mux === 0 ? a[0] - a[1] : mux === 1 ? a[0] - a[3] : mux === 2 ? a[1] - a[3] : a[2] - a[3];
      st.conv = Math.max(-32768, Math.min(32767, Math.round((v / fs) * 32768))) & 0xffff;
    };
    return {
      id: b.part.id, type: 'ads1115', state: st,
      i2c: i2cTarget(b, () => parseInt(b.props.address) || 0x48, {
        start(read) { st.expectReg = !read; st.rhi = true; if (read) convert(); },
        write(v) {
          if (st.expectReg) { st.ptr = v & 3; st.expectReg = false; st.rhi = true; return true; }
          if (st.ptr === 1) {
            if (st.rhi) st.conf = (st.conf & 0x00ff) | (v << 8); else st.conf = (st.conf & 0xff00) | v;
            st.rhi = !st.rhi;
          }
          return true;
        },
        read() {
          if (st.ptr === 0 && st.rhi) convert();
          let v: number;
          if (st.ptr === 0) v = st.rhi ? (st.conv >> 8) & 0xff : st.conv & 0xff;
          else if (st.ptr === 1) v = st.rhi ? (st.conf >> 8) & 0xff : st.conf & 0xff;
          else if (st.ptr === 2) v = 0;
          else v = st.rhi ? 0x80 : 0x00;
          st.rhi = !st.rhi;
          if (st.rhi) st.ptr = (st.ptr + 1) & 3;
          return v;
        },
      }),
    };
  },

  // ---------------------------------------------------------- inputs
  button: b => SWITCH(b, 'a', 'b', () => b.sim.key(b.part.id, 'btn')),
  switch: b => SWITCH(b, 'a', 'b', () => b.props.state === 'on'),
  tilt: b => SWITCH(b, 'a', 'b', () => b.props.state === 'on'),
  dip4: b => ({
    id: b.part.id, type: 'dip4', state: {},
    merge(s) { for (let i = 1; i <= 4; i++) if (b.props[`s${i}`] === 'on') s.union(b.pin(`a${i}`), b.pin(`b${i}`)); },
  }),
  keypad: b => ({
    id: b.part.id, type: 'keypad', state: {},
    merge(s) { for (let r = 0; r < 4; r++) for (let c = 0; c < 4; c++) if (b.sim.key(b.part.id, `k${r}${c}`)) s.union(b.pin(`R${r + 1}`), b.pin(`C${c + 1}`)); },
  }),
  joystick: b => ({
    id: b.part.id, type: 'joystick', state: {},
    merge(s) { if (b.sim.key(b.part.id, 'sw')) s.union(b.pin('SW'), b.pin('GND')); },
    drive(s) {
      const pw = powered(s, b.pin('VCC'), b.pin('GND'));
      if (!pw) return;
      s.drive(b.pin('VRX'), pw.g + (pw.V * +b.props.x) / 100, 3);
      s.drive(b.pin('VRY'), pw.g + (pw.V * +b.props.y) / 100, 3);
    },
  }),
  encoder: b => {
    // (CLK, DT) contact states, clockwise order; 1 = open (pulled up), 0 = closed to GND
    const PH: [number, number][] = [[1, 1], [0, 1], [0, 0], [1, 0]];
    const st = b.old ?? { phase: 0 };
    const step = (dir: 1 | -1, n: number) => {
      if (n === 0) return;
      st.phase = (st.phase + (dir === 1 ? 1 : 3)) % 4;
      b.sim.schedule(1500, () => step(dir, n - 1));
    };
    return {
      id: b.part.id, type: 'encoder', state: st,
      merge(s) { if (b.sim.key(b.part.id, 'sw')) s.union(b.pin('SW'), b.pin('GND')); },
      drive(s) {
        const pw = powered(s, b.pin('VCC'), b.pin('GND'));
        if (!pw) return;
        const [clk, dt] = PH[st.phase];
        s.drive(b.pin('CLK'), clk ? pw.g + pw.V : pw.g, clk ? 1 : 3);
        s.drive(b.pin('DT'), dt ? pw.g + pw.V : pw.g, dt ? 1 : 3);
      },
      onInput(sub, down) { if (down && (sub === 'cw' || sub === 'ccw')) step(sub === 'cw' ? 1 : -1, 4); },
    };
  },

  // ---------------------------------------------------------- sensors
  dht22: b => {
    const st = b.old ?? { low: false, busy: false, lowSince: -1, prev: 1 };
    const DATA = b.pin('DATA');
    const respond = () => {
      const h = Math.round(Math.max(0, Math.min(100, +b.props.hum)) * 10);
      const tc = +b.props.temp;
      const t = Math.round(Math.abs(tc) * 10) | (tc < 0 ? 0x8000 : 0);
      const bytes = [h >> 8, h & 255, t >> 8, t & 255];
      bytes.push((bytes[0] + bytes[1] + bytes[2] + bytes[3]) & 255);
      const seq: [boolean, number][] = [[true, 80], [false, 80]];
      for (const by of bytes) for (let i = 7; i >= 0; i--) seq.push([true, 50], [false, (by >> i) & 1 ? 70 : 26]);
      seq.push([true, 50]);
      const run = (i: number) => {
        if (i >= seq.length) { st.low = false; st.busy = false; st.lowSince = -1; return; }
        st.low = seq[i][0];
        b.sim.schedule(seq[i][1], () => run(i + 1));
      };
      b.sim.schedule(30, () => run(0));
    };
    return {
      id: b.part.id, type: 'dht22', state: st,
      drive(s) {
        const pw = powered(s, b.pin('VCC'), b.pin('GND'));
        if (!pw) return;
        s.drive(DATA, pw.g + pw.V, 1); // on-board pull-up
        if (st.low) s.drive(DATA, pw.g, 3);
      },
      commit(s) {
        const lv = s.hi(DATA);
        if (!st.busy && powered(s, b.pin('VCC'), b.pin('GND'))) {
          if (st.prev && !lv) st.lowSince = s.cycles;
          if (!st.prev && lv && st.lowSince >= 0) {
            if (s.cycles - st.lowSince >= 500 * US) { st.busy = true; respond(); }
            st.lowSince = -1;
          }
        }
        st.prev = lv;
        return false;
      },
    };
  },
  hcsr04: b => {
    const st = b.old ?? { prev: 0, at: 0, echo: false, busy: false };
    return {
      id: b.part.id, type: 'hcsr04', state: st,
      drive(s) { const pw = powered(s, b.pin('VCC'), b.pin('GND')); if (pw) s.drive(b.pin('ECHO'), st.echo ? pw.g + pw.V : pw.g, 3); },
      commit(s) {
        const t = s.hi(b.pin('TRIG'));
        if (t && !st.prev) st.at = s.cycles;
        if (!t && st.prev && !st.busy && s.cycles - st.at >= 8 * US && powered(s, b.pin('VCC'), b.pin('GND'))) {
          st.busy = true;
          const d = Math.max(2, Math.min(400, +b.props.distance));
          b.sim.schedule(250, () => { st.echo = true; b.sim.schedule(d * 58, () => { st.echo = false; st.busy = false; }); });
        }
        st.prev = t;
        return false;
      },
    };
  },
  pir: b => digitalSensor(b, 'OUT', () => b.props.motion === 'yes'),
  irobstacle: b => digitalSensor(b, 'OUT', () => b.props.obstacle !== 'yes'),
  ldr: b => ({
    id: b.part.id, type: 'ldr', state: {},
    drive(s) {
      const pw = powered(s, b.pin('VCC'), b.pin('GND'));
      if (!pw) return;
      s.drive(b.pin('AO'), pw.g + (pw.V * +b.props.light) / 100, 3);
      s.drive(b.pin('DO'), +b.props.light >= +b.props.threshold ? pw.g : pw.g + pw.V, 3);
    },
  }),
  lm35: b => ({
    id: b.part.id, type: 'lm35', state: {},
    drive(s) { const pw = powered(s, b.pin('VCC'), b.pin('GND')); if (pw) s.drive(b.pin('OUT'), pw.g + Math.max(0, +b.props.temp) * 0.01, 3); },
  }),
  soil: b => ({
    id: b.part.id, type: 'soil', state: {},
    drive(s) { const pw = powered(s, b.pin('VCC'), b.pin('GND')); if (pw) s.drive(b.pin('AO'), pw.g + (pw.V * +b.props.moisture) / 100, 3); },
  }),
  mq2: b => ({
    id: b.part.id, type: 'mq2', state: {},
    drive(s) {
      const pw = powered(s, b.pin('VCC'), b.pin('GND'));
      if (!pw) return;
      s.drive(b.pin('AO'), pw.g + (pw.V * +b.props.gas) / 100, 3);
      s.drive(b.pin('DO'), +b.props.gas >= +b.props.threshold ? pw.g : pw.g + pw.V, 3);
    },
  }),

  // ---------------------------------------------------------- actuators
  servo: b => {
    const st = b.old ?? { prev: 0, rise: 0, angle: 90 };
    return {
      id: b.part.id, type: 'servo', state: st,
      commit(s) {
        const pwm = s.pwm(b.pin('SIG'));
        if (pwm && pwm.freq > 20 && pwm.freq < 400) {               // hardware PWM (ESP32): pulse width = duty / freq
          const w = (pwm.duty / pwm.freq) * 1e6;
          if (w >= 400 && w <= 2700) st.angle = Math.max(0, Math.min(180, ((w - 500) / 2000) * 180));
          st.prev = 1; return false;
        }
        const v = s.hi(b.pin('SIG'));
        if (v && !st.prev) st.rise = s.cycles;
        if (!v && st.prev) { const w = (s.cycles - st.rise) / US; if (w >= 400 && w <= 2700) st.angle = Math.max(0, Math.min(180, ((w - 500) / 2000) * 180)); }
        st.prev = v;
        return false;
      },
      live() { return { angle: st.angle }; },
    };
  },
  dcmotor: b => {
    const st = b.old?.avg ? b.old : { avg: new Avg(b.now) };
    const P = b.pin('p'), N = b.pin('n');
    return {
      id: b.part.id, type: 'dcmotor', state: st,
      commit(s) { st.avg.set(s.p(P) > 0 && s.p(N) > 0 ? (s.v(P) - s.v(N)) * ((s.pwm(P) ?? s.pwm(N))?.duty ?? 1) : 0, s.cycles); return false; },
      live(c) { return { spin: Math.max(-1, Math.min(1, st.avg.sample(c) / 5)) }; },
    };
  },
  stepper: b => {
    const st = b.old ?? { steps: 0, last: -1 };
    return {
      id: b.part.id, type: 'stepper', state: st,
      commit(s) {
        if (!powered(s, b.pin('VCC'), b.pin('GND'))) return false;
        const pat = (s.hi(b.pin('IN1')) << 3) | (s.hi(b.pin('IN2')) << 2) | (s.hi(b.pin('IN3')) << 1) | s.hi(b.pin('IN4'));
        const idx = HALF_STEP.indexOf(pat);
        if (idx >= 0 && idx !== st.last) {
          if (st.last >= 0) { const d = (idx - st.last + 8) % 8; if (d < 4) st.steps += d; else if (d > 4) st.steps -= 8 - d; }
          st.last = idx;
        }
        return false;
      },
      live() { return { angle: (st.steps * 360) / 4096 }; },
    };
  },
  relay: b => {
    const st = b.old ?? { on: false };
    return {
      id: b.part.id, type: 'relay', state: st,
      settle(s) {
        const pw = powered(s, b.pin('VCC'), b.pin('GND'));
        const IN = b.pin('IN');
        const on = !!pw && s.p(IN) > 0 && (b.props.trigger === 'low' ? s.v(IN) - pw.g < 1.5 : s.v(IN) - pw.g >= 2.5);
        const ch = on !== st.on; st.on = on; return ch;
      },
      merge(s) { s.union(b.pin('COM'), b.pin(st.on ? 'NO' : 'NC')); },
      live() { return { on: st.on }; },
    };
  },

  // ---------------------------------------------------------- logic
  ...Object.fromEntries((['and', 'or', 'not', 'nand', 'nor', 'xor', 'xnor', 'buf'] as const).map(g => [g, (b: B) => {
    const st = b.old ?? { out: g === 'not' || g === 'nand' || g === 'nor' || g === 'xnor' ? 1 : 0 };
    return {
      id: b.part.id, type: g, state: st,
      settle(s: Ctx) {
        const A = s.hi(b.pin('a')), Bv = g === 'not' || g === 'buf' ? 0 : s.hi(b.pin('b'));
        const out = g === 'and' ? A & Bv : g === 'or' ? A | Bv : g === 'not' ? 1 - A : g === 'buf' ? A : g === 'nand' ? 1 - (A & Bv) : g === 'nor' ? 1 - (A | Bv) : g === 'xnor' ? 1 - (A ^ Bv) : A ^ Bv;
        const ch = out !== st.out; st.out = out; return ch;
      },
      drive(s: Ctx) { s.drive(b.pin('y'), st.out ? 5 : 0, 3); },
    } as Inst;
  }])),
  hc595: b => {
    const st = b.old ?? { sr: 0, latch: 0, prevSh: 0, prevSt: 0 };
    const pin = b.pin;
    return {
      id: b.part.id, type: 'hc595', state: st,
      drive(s) {
        const pw = powered(s, pin('VCC'), pin('GND'));
        if (!pw) return;
        const oe = s.p(pin('OE')) > 0 ? s.hi(pin('OE')) : 0;
        if (!oe) for (let i = 0; i < 8; i++) s.drive(pin(`Q${i}`), (st.latch >> i) & 1 ? pw.g + pw.V : pw.g, 3);
        s.drive(pin('Q7S'), (st.sr >> 7) & 1 ? pw.g + pw.V : pw.g, 3);
      },
      commit(s) {
        if (!powered(s, pin('VCC'), pin('GND'))) return false;
        const sh = s.hi(pin('SHCP')), stc = s.hi(pin('STCP'));
        const mr = s.p(pin('MR')) > 0 ? s.hi(pin('MR')) : 1;
        let changed = false;
        if (!mr && st.sr) { st.sr = 0; changed = true; }
        if (sh && !st.prevSh && mr) { st.sr = ((st.sr << 1) | s.hi(pin('DS'))) & 0xff; changed = true; }
        if (stc && !st.prevSt && st.latch !== st.sr) { st.latch = st.sr; changed = true; }
        st.prevSh = sh; st.prevSt = stc;
        return changed;
      },
    };
  },

  // ---------------------------------------------------------- sources & logic tools
  logicstate: b => ({ id: b.part.id, type: 'logicstate', state: {}, order: 1, drive: s => s.drive(b.pin('out'), b.props.state === '1' ? +b.props.level || 5 : 0, 3), live: () => ({ reading: b.props.state === '1' ? '1' : '0' }) }),
  logictoggle: b => ({ id: b.part.id, type: 'logictoggle', state: {}, order: 1, drive: s => s.drive(b.pin('out'), b.sim.key(b.part.id, 'btn') ? 5 : 0, 3), live: () => ({ reading: b.sim.key(b.part.id, 'btn') ? '1' : '0' }) }),
  dcsource: b => {
    const V = Math.max(0, Math.min(30, +b.props.volts || 0)), P = b.pin('p'), N = b.pin('n');
    return {
      id: b.part.id, type: 'dcsource', state: {}, order: 1,
      drive(s) { if (s.p(N) === 3) s.drive(P, s.v(N) + V, 3); else if (s.p(P) === 3) s.drive(N, s.v(P) - V, 3); else { s.drive(N, 0, 3); s.drive(P, V, 3); } },
    };
  },
  clockgen: b => {
    const f = Math.max(0.1, Math.min(100_000, parseFloat(b.props.freq) || 1));
    const duty = Math.max(1, Math.min(99, +b.props.duty || 50)) / 100;
    const amp = Math.max(1, Math.min(5, parseFloat(b.props.amplitude) || 5));
    const st = b.old?.gen !== undefined ? b.old : { level: 0, gen: 0 };
    const gen = ++st.gen;                                // a rebuild starts a new chain; old timers stop
    const tick = () => {
      if (st.gen !== gen) return;
      st.level ^= 1;
      b.sim.schedule((st.level ? duty : 1 - duty) * 1e6 / f, tick);
    };
    b.sim.schedule((st.level ? duty : 1 - duty) * 1e6 / f, tick);
    return { id: b.part.id, type: 'clockgen', state: st, order: 1, drive: s => s.drive(b.pin('out'), st.level ? amp : 0, 3), live: () => ({ on: !!st.level }) };
  },
  spdt: b => ({ id: b.part.id, type: 'spdt', state: {}, merge: s => s.union(b.pin('com'), b.pin(b.props.pos === 'B' ? 'b' : 'a')) }),
  touch: b => digitalSensor(b, 'OUT', () => b.sim.key(b.part.id, 'btn')),
  soundsensor: b => digitalSensor(b, 'DO', () => b.props.loud === 'yes'),
  flame: b => digitalSensor(b, 'DO', () => b.props.flame !== 'yes'),
  hall: b => digitalSensor(b, 'OUT', () => b.props.magnet !== 'yes'),
  rain: b => ({
    id: b.part.id, type: 'rain', state: {},
    drive(s) {
      const pw = powered(s, b.pin('VCC'), b.pin('GND'));
      if (!pw) return;
      const wet = +b.props.wet / 100;
      s.drive(b.pin('AO'), pw.g + pw.V * (1 - wet), 3);
      s.drive(b.pin('DO'), wet >= +b.props.threshold / 100 ? pw.g : pw.g + pw.V, 3);
    },
  }),

  // ---------------------------------------------------------- sequential logic
  dff: b => flipflop(b, (st, s) => { st.q = s.hi(b.pin('D')); }),
  jkff: b => flipflop(b, (st, s) => {
    const j = s.hi(b.pin('J')), k = s.hi(b.pin('K'));
    st.q = j && k ? 1 - st.q : j ? 1 : k ? 0 : st.q;
  }),
  cd4017: b => {
    const st = b.old ?? { n: 0, prev: 0 };
    const pin = b.pin;
    return {
      id: b.part.id, type: 'cd4017', state: st,
      drive(s) {
        const pw = powered(s, pin('VDD'), pin('VSS'));
        if (!pw) return;
        for (let i = 0; i < 10; i++) s.drive(pin(`Q${i}`), st.n === i ? pw.g + pw.V : pw.g, 3);
        s.drive(pin('CO'), st.n < 5 ? pw.g + pw.V : pw.g, 3);
      },
      commit(s) {
        if (!powered(s, pin('VDD'), pin('VSS'))) return false;
        const clk = s.hi(pin('CLK')), rst = s.hi(pin('RST')), inh = s.hi(pin('EN'));
        const before = st.n;
        if (rst) st.n = 0;
        else if (clk && !st.prev && !inh) st.n = (st.n + 1) % 10;
        st.prev = clk;
        return st.n !== before;
      },
    };
  },
  hc138: b => {
    const st = b.old ?? { sel: -1 };
    const pin = b.pin;
    return {
      id: b.part.id, type: 'hc138', state: st,
      settle(s) {
        const en = !s.hi(pin('E1')) && !s.hi(pin('E2')) && (s.p(pin('E3')) === 0 || s.hi(pin('E3')));
        const sel = en ? s.hi(pin('A0')) | (s.hi(pin('A1')) << 1) | (s.hi(pin('A2')) << 2) : -1;
        const ch = sel !== st.sel; st.sel = sel; return ch;
      },
      drive(s) {
        const pw = powered(s, pin('VCC'), pin('GND'));
        if (pw) for (let i = 0; i < 8; i++) s.drive(pin(`Y${i}`), st.sel === i ? pw.g : pw.g + pw.V, 3);
      },
    };
  },
  cd4511: b => {
    const SEGS = [0x3f, 0x06, 0x5b, 0x4f, 0x66, 0x6d, 0x7d, 0x07, 0x7f, 0x6f];   // 4511 blanks codes 10-15
    const st = b.old ?? { pat: 0, latched: 0 };
    const pin = b.pin;
    return {
      id: b.part.id, type: 'cd4511', state: st,
      settle(s) {
        const lt = s.p(pin('LT')) > 0 && !s.hi(pin('LT')), bl = s.p(pin('BL')) > 0 && !s.hi(pin('BL'));
        const le = s.hi(pin('LE'));
        const code = s.hi(pin('A')) | (s.hi(pin('B')) << 1) | (s.hi(pin('C')) << 2) | (s.hi(pin('D')) << 3);
        if (!le) st.latched = code;
        const pat = lt ? 0x7f : bl ? 0 : SEGS[st.latched] ?? 0;
        const ch = pat !== st.pat; st.pat = pat; return ch;
      },
      drive(s) {
        const pw = powered(s, pin('VDD'), pin('VSS'));
        if (pw) ['a', 'b', 'c', 'd', 'e', 'f', 'g'].forEach((sg, i) => s.drive(pin(sg), (st.pat >> i) & 1 ? pw.g + pw.V : pw.g, 3));
      },
    };
  },
  l298n: b => {
    const pin = b.pin;
    return {
      id: b.part.id, type: 'l298n', state: {},
      drive(s) {
        const pw = powered(s, pin('VS'), pin('GND'));
        if (!pw) return;
        for (const [en, a, bb, oa, ob] of [['ENA', 'IN1', 'IN2', 'OUT1', 'OUT2'], ['ENB', 'IN3', 'IN4', 'OUT3', 'OUT4']]) {
          const enabled = s.p(pin(en)) === 0 || s.hi(pin(en));          // floating ENx = jumper fitted
          if (!enabled) continue;
          s.drive(pin(oa), s.hi(pin(a)) ? pw.g + pw.V : pw.g, 3);
          s.drive(pin(ob), s.hi(pin(bb)) ? pw.g + pw.V : pw.g, 3);
        }
      },
    };
  },

  // ---------------------------------------------------------- instruments
  scope: b => {
    const CH = ['A', 'B', 'C', 'D'];
    const st = b.old?.tr ? b.old : { tr: CH.map(() => ({ t: [] as number[], v: [] as number[] })) };
    return {
      id: b.part.id, type: 'scope', state: st,
      commit(s) {
        CH.forEach((c, i) => {
          const tr = st.tr[i], idx = b.pin(c);
          const v = s.p(idx) ? s.v(idx) - (s.p(b.pin('GND')) ? s.v(b.pin('GND')) : 0) : NaN;
          const last = tr.v[tr.v.length - 1];
          if (tr.v.length && (last === v || (Number.isNaN(last) && Number.isNaN(v)))) return;
          tr.t.push(s.cycles); tr.v.push(v);
          if (tr.t.length > 6000) { tr.t.splice(0, 2000); tr.v.splice(0, 2000); }
        });
        return false;
      },
      live(c) {
        // screen window: 10 divisions of `timebase` ms, aligned to a rising edge of the trigger channel
        const tb = Math.max(0.01, parseFloat(b.props.timebase) || 10);
        const span = (tb * 10 / 1000) * F_CPU;
        const CH = ['A', 'B', 'C', 'D'];
        const trig = CH.indexOf(String(b.props.trigger ?? 'A'));
        let start = c - span;
        if (trig >= 0) {
          const edgeBefore = c - span * 0.9;   // wait for 90 % of the window after the edge
          const tr = st.tr[trig];
          for (let i = tr.t.length - 1; i > 0 && tr.t[i] > c - span * 4; i--) {
            if (tr.t[i] <= edgeBefore && tr.v[i] >= 2.5 && !(tr.v[i - 1] >= 2.5)) { start = tr.t[i] - span * 0.1; break; }
          }
        }
        const end = start + span;
        const clip = (x: number) => Math.max(0, Math.min(1, x));
        const traces = st.tr.map((tr: { t: number[]; v: number[] }) => {
          const pts: [number, number][] = [];
          let i = tr.t.length - 1;
          while (i > 0 && tr.t[i] > start) i--;
          if (i > 0) i--;                                   // include the sample just before the window
          for (; i < tr.t.length; i++) if (tr.t[i] <= end) pts.push([clip((tr.t[i] - start) / span), tr.v[i]]);
          if (pts.length) pts.push([1, pts[pts.length - 1][1]]);
          return pts;
        });
        // measurements over the visible window, per channel
        const scope = st.tr.map((tr: { t: number[]; v: number[] }, i: number) => {
          let min = Infinity, max = -Infinity, sum = 0, n = 0;
          let rises = 0, first = -1, last = -1;
          let prev: number | null = null;
          for (let j = 0; j < tr.t.length; j++) {
            const t = tr.t[j], v = tr.v[j];
            if (t < start || t > end || Number.isNaN(v)) { prev = null; continue; }
            min = Math.min(min, v); max = Math.max(max, v); sum += v; n++;
            if (prev !== null && v >= 2.5 && prev < 2.5) { rises++; if (first < 0) first = t; last = t; }
            prev = v;
          }
          const hz = rises > 1 ? ((rises - 1) * F_CPU) / (last - first) : 0;
          return { on: b.props[`ch${CH[i]}`] !== false, vpp: n ? max - min : 0, min: n ? min : 0, max: n ? max : 0, mean: n ? sum / n : 0, hz };
        });
        const a = scope[0];
        const reading = a.hz > 0 ? (a.hz >= 1000 ? `${(a.hz / 1000).toFixed(2)} kHz` : `${a.hz.toFixed(a.hz < 10 ? 2 : 1)} Hz`) : '';
        return { traces, scope, reading } as PartLive;
      },
    };
  },
  // ---------------------------------------------------------- instruments
  voltmeter: b => {
    // `av`/`av2` integrate the raw pin voltage over 50 ms so a low-frequency square wave is measured too
    const st = b.old?.avg ? b.old : { avg: new Avg(b.now), av: new Avg(b.now, 8e5), av2: new Avg(b.now, 8e5), ok: false, v: 0, acPwm: null as number | null };
    const P = b.pin('p'), N = b.pin('n');
    return {
      id: b.part.id, type: 'voltmeter', state: st,
      commit(s) {
        st.ok = s.p(P) > 0 && s.p(N) > 0;
        const pwm = s.pwm(P) ?? s.pwm(N);
        const duty = pwm?.duty ?? 1;
        const level = st.ok ? s.v(P) - s.v(N) : 0;
        st.v = level * duty;
        // a PWM pin holds one level and varies its duty, so the ripple follows Vpk·√(d(1−d));
        // a pin that actually swings (clock, square wave) is integrated directly
        st.acPwm = pwm && duty < 1 ? level * Math.sqrt(Math.max(0, duty * (1 - duty))) : null;
        st.avg.set(st.v, s.cycles);
        st.av.set(level, s.cycles); st.av2.set(level * level, s.cycles);
        return false;
      },
      live(c) {
        if (!st.ok) return { reading: '— V' };
        if (b.props.mode === 'AC (RMS)') {
          const rms = st.acPwm !== null ? st.acPwm : Math.sqrt(Math.max(0, st.av2.sample(c) - st.av.sample(c) ** 2));
          return { reading: `${rms.toFixed(2)} V~` };
        }
        return { reading: `${st.avg.sample(c).toFixed(2)} V` };
      },
    };
  },
  probe: b => {
    const st = b.old ?? { r: 'Z' };
    const th = parseFloat(b.props.threshold) || 2.5;
    return {
      id: b.part.id, type: 'probe', state: st,
      commit(s) { const i = b.pin('in'); st.r = s.p(i) === 0 ? 'Z' : s.v(i) >= th ? 'H' : s.v(i) < th * 0.55 ? 'L' : '?'; return false; },
      live() { return { reading: st.r }; },
    };
  },
};

function i2cTarget(b: B, addr: () => number, h: { start?(read: boolean): void; write(v: number): boolean; read(): number; stop?(): void }): I2CDevice {
  return {
    addr,
    ok: () => b.sim.i2cWired(b.pin('SDA'), b.pin('SCL')) && b.sim.devicePowered(b.pin('VCC'), b.pin('GND')),
    start: read => h.start?.(read),
    write: v => h.write(v),
    read: () => h.read(),
    stop: () => h.stop?.(),
  };
}

function potBehaviour(b: B): Inst {
  const G = b.pin('gnd'), S = b.pin('sig'), V = b.pin('vcc');
  const pos = Math.max(0, Math.min(100, +b.props.position)) / 100;
  return {
    id: b.part.id, type: b.part.type, state: {},
    prop(s) { if (s.p(G) >= 2 && s.p(V) >= 2 && s.p(S) < 2) { s.set(S, s.v(G) + (s.v(V) - s.v(G)) * pos, 2); return true; } return false; },
  };
}
/** one-way conduction anode → cathode with a fixed forward drop (silicon 0.7 V, Schottky 0.3 V) */
function diodeBehaviour(b: B, drop: number): Inst {
  const A = b.pin('a'), K = b.pin('k');
  return { id: b.part.id, type: b.part.type, state: {}, prop(s) { if (s.p(A) >= 2 && s.p(K) < 2) { s.set(K, s.v(A) - drop, 2, s.pwm(A)); return true; } return false; } };
}
/** fixed linear regulator: OUT = min(vout, IN − dropout) while IN and GND are connected */
function regulator(b: B, vout: number, dropout: number): Inst {
  const I = b.pin('IN'), G = b.pin('GND'), O = b.pin('OUT');
  return {
    id: b.part.id, type: b.part.type, state: {},
    drive(s) {
      if (s.p(I) === 0 || s.p(G) === 0) return;
      const out = Math.min(vout, s.v(I) - s.v(G) - dropout);
      if (out > 0.5) s.drive(O, s.v(G) + out, 3);
    },
  };
}
function transistor(b: B, x: string, y: string, cond: (s: Ctx) => boolean): Inst {
  const st = b.old ?? { on: false };
  return {
    id: b.part.id, type: b.part.type, state: st,
    settle(s) { const on = cond(s); const ch = on !== st.on; st.on = on; return ch; },
    merge(s) { if (st.on) s.union(b.pin(x), b.pin(y)); },
    live() { return { on: st.on }; },
  };
}
/** edge-triggered flip-flop with Q, Q̄ and optional active-low S̄ / R̄ (floating = inactive) */
function flipflop(b: B, onEdge: (st: { q: number; prev: number }, s: Ctx) => void): Inst {
  const st = b.old ?? { q: 0, prev: 0 };
  return {
    id: b.part.id, type: b.part.type, state: st,
    drive(s) { s.drive(b.pin('Q'), st.q ? 5 : 0, 3); s.drive(b.pin('nQ'), st.q ? 0 : 5, 3); },
    commit(s) {
      const before = st.q, clk = s.hi(b.pin('CLK'));
      const set = s.p(b.pin('S')) > 0 && !s.hi(b.pin('S')), rst = s.p(b.pin('R')) > 0 && !s.hi(b.pin('R'));
      if (rst) st.q = 0; else if (set) st.q = 1; else if (clk && !st.prev) onEdge(st, s);
      st.prev = clk;
      return st.q !== before;
    },
    live() { return { on: !!st.q }; },
  };
}

function digitalSensor(b: B, out: string, high: () => boolean): Inst {
  return {
    id: b.part.id, type: b.part.type, state: {},
    drive(s) { const pw = powered(s, b.pin('VCC'), b.pin('GND')); if (pw) s.drive(b.pin(out), high() ? pw.g + pw.V : pw.g, 3); },
  };
}

// ===================================================================== I2C bus
class I2CBus implements TWIEventHandler {
  private cur: I2CDevice | null = null;
  constructor(private twi: AVRTWI, private sim: Simulator) {}
  start() { this.twi.completeStart(); }
  stop() { this.cur?.stop(); this.cur = null; this.twi.completeStop(); }
  connectToSlave(addr: number, write: boolean) {
    this.cur?.stop();
    this.cur = this.sim.i2cDevice(addr);
    this.cur?.start(!write);
    this.twi.completeConnect(!!this.cur);
  }
  writeByte(v: number) { this.twi.completeWrite(this.cur ? this.cur.write(v) : false); }
  readByte() { this.twi.completeRead(this.cur ? this.cur.read() & 0xff : 0xff); }
}

// ===================================================================== simulator
interface McuPin { name: string; idx: number; port: 'B' | 'C' | 'D' | null; bit: number; adc: number; gpio?: number }

export class Simulator {
  cpu: CPU | null = null;
  ports!: { B: AVRIOPort; C: AVRIOPort; D: AVRIOPort };
  adc!: AVRADC;
  usart!: AVRUSART;
  hasProgram = false;
  /** ESP32 sketch (WebAssembly); ready once espReady resolves */
  esp: Esp32Runtime | null = null;
  espReady: Promise<void> = Promise.resolve();
  broker = new MqttBroker();
  mcuKind: 'avr' | 'esp32' | null = null;
  private espBoardId = '';
  private espGen = 0;
  private i2cCur: I2CDevice | null = null;
  serial = '';
  onSerial: ((chunk: string) => void) | null = null;
  inputs = new Map<string, boolean>(); // "partId:sub" -> held
  trace: Record<string, { t: number[]; v: number[] }> = {};
  speed = 1;

  private project: Project;
  private hex: string;
  private idleCycles = 0;
  private solving = false;
  private again = 0;

  private N = 0;
  private pinIndex = new Map<string, number>();
  private pinLabel: string[] = [];
  private base = new Int32Array(0);
  private insts: Inst[] = [];
  private byId = new Map<string, Inst>();
  private mcuPins: McuPin[] = [];
  private mcuPower: { idx: number; v: number }[] = [];
  private mcuGnd: number[] = [];
  private i2cPins = { sda: 'A4', scl: 'A5' };

  private lvl = new Float64Array(0);
  private root = new Int32Array(0);
  private shorts = new Set<string>();
  private overV = new Map<string, number>();
  private floatIn = new Map<string, number>();
  private lastLogic: Record<string, number> = {};

  constructor(project: Project, hex: string) {
    this.project = project;
    this.hex = hex;
    this.boot();
  }

  get cycles() { return this.esp ? this.esp.nowUs * US : this.cpu && this.hasProgram ? this.cpu.cycles : this.idleCycles; }
  key(id: string, sub: string) { return !!this.inputs.get(`${id}:${sub}`); }

  /** I2C: is this device's SDA/SCL on the same nets as the MCU's A4/A5? (uses the last solve) */
  i2cWired(sda: number, scl: number) {
    const m4 = this.mcuPins.find(m => m.name === this.i2cPins.sda), m5 = this.mcuPins.find(m => m.name === this.i2cPins.scl);
    return !!m4 && !!m5 && this.root[sda] === this.root[m4.idx] && this.root[scl] === this.root[m5.idx];
  }
  devicePowered(vcc: number, gnd: number) {
    const v = this.lvl[this.root[vcc]], g = this.lvl[this.root[gnd]];
    return !Number.isNaN(v) && !Number.isNaN(g) && v - g >= 2;
  }
  i2cDevice(addr: number): I2CDevice | null {
    for (const x of this.insts) if (x.i2c && x.i2c.addr() === addr && x.i2c.ok()) return x.i2c;
    return null;
  }

  /** Run fn `us` microseconds of simulated time from now (needs firmware running). */
  schedule(us: number, fn: () => void) {
    const cycles = Math.max(1, Math.round(us * US));
    if (this.cpu && this.hasProgram) { this.cpu.addClockEvent(() => { fn(); this.solve(); }, cycles); return; }
    // no firmware running: keep our own timeline (clock generators etc. in plain logic circuits)
    const ev = { t: this.cycles + cycles, fn };
    let i = this.events.length;
    while (i > 0 && this.events[i - 1].t > ev.t) i--;
    this.events.splice(i, 0, ev);
  }
  private events: { t: number; fn: () => void }[] = [];

  /** run queued circuit events up to `now` (cycles) – used by the idle timeline and the ESP32 runtime */
  fireDue(now: number) {
    let guard = 0;
    while (this.events.length && this.events[0].t <= now && guard++ < 200_000) {
      const ev = this.events.shift()!;
      ev.fn(); this.solve();
    }
  }

  private boot() {
    this.serial = '';
    this.idleCycles = 0;
    this.events = [];
    this.trace = {};
    for (const p of DIGITAL_PINS) this.trace[p] = { t: [], v: [] };
    this.lastLogic = {};
    this.cpu = null;
    this.byId.clear();
    this.esp?.dispose(); this.esp = null; this.i2cCur = null; this.overV.clear(); this.floatIn.clear();
    const gen = ++this.espGen;
    const boardPart = this.project.parts.find(p => PARTS[p.type]?.board?.mcu);
    this.mcuKind = boardPart ? (PARTS[boardPart.type].board!.mcu === 'esp32' ? 'esp32' : 'avr') : null;
    this.espBoardId = this.mcuKind === 'esp32' ? boardPart!.id : '';
    if (this.mcuKind === 'esp32') {
      this.hasProgram = this.hex.startsWith('wasm:');
      for (const k of Object.keys(this.trace)) delete this.trace[k];
      const bytes = this.hasProgram ? decodeWasm(this.hex) : null;
      this.espReady = bytes ? Esp32Runtime.create(bytes, this.espHost()).then(rt => {
        if (gen !== this.espGen) { rt.dispose(); return; }
        this.esp = rt; this.solve();
      }).catch(e => { this.serial += `[could not start the ESP32 sketch: ${e?.message ?? e}]\r\n`; }) : Promise.resolve();
      this.rebuild(this.project);
      return;
    }
    this.hasProgram = /^:/m.test(this.hex);
    if (this.hasProgram) {
      const cpu = new CPU(parseHex(this.hex));
      this.cpu = cpu;
      this.ports = { B: new AVRIOPort(cpu, portBConfig), C: new AVRIOPort(cpu, portCConfig), D: new AVRIOPort(cpu, portDConfig) };
      new AVRTimer(cpu, timer0Config); new AVRTimer(cpu, timer1Config); new AVRTimer(cpu, timer2Config);
      this.adc = new AVRADC(cpu, adcConfig);
      this.usart = new AVRUSART(cpu, usart0Config, F_CPU);
      const twi = new AVRTWI(cpu, twiConfig, F_CPU);
      twi.eventHandler = new I2CBus(twi, this);
      this.usart.onByteTransmit = b => {
        const ch = String.fromCharCode(b);
        this.serial = (this.serial + ch).slice(-20000);
        this.onSerial?.(ch);
      };
      const ev = () => this.solve();
      this.ports.B.addListener(ev); this.ports.C.addListener(ev); this.ports.D.addListener(ev);
    }
    this.rebuild(this.project);
  }

  reset() { this.boot(); }

  private espHost() {
    return {
      onPinChange: () => this.solve(),
      fireDue: (us: number) => this.fireDue(us * US),
      serialOut: (t: string) => { this.serial = (this.serial + t).slice(-20000); this.onSerial?.(t); },
      i2cStart: (addr: number, read: boolean) => { this.i2cCur?.stop(); this.i2cCur = this.i2cDevice(addr); this.i2cCur?.start(read); return !!this.i2cCur; },
      i2cWrite: (v: number) => (this.i2cCur ? this.i2cCur.write(v) : false),
      i2cRead: () => (this.i2cCur ? this.i2cCur.read() : 0xff),
      i2cStop: () => { this.i2cCur?.stop(); this.i2cCur = null; },
      wifiAvailable: () => (this.project.parts.find(p => p.id === this.espBoardId)?.props.wifi ?? 'on') !== 'off',
      broker: this.broker,
    };
  }
  setHex(hex: string) { this.hex = hex; this.reset(); }
  update(project: Project) { this.project = project; this.rebuild(project); }

  private rebuild(project: Project) {
    this.project = project;
    this.pinIndex.clear(); this.pinLabel = [];
    for (const p of project.parts) for (const pn of PARTS[p.type]?.pins ?? []) {
      this.pinIndex.set(`${p.id}.${pn.id}`, this.pinIndex.size);
      this.pinLabel.push(`${p.ref}.${pn.name}`);
    }
    this.N = this.pinIndex.size;
    this.base = Int32Array.from({ length: this.N }, (_, i) => i);
    const find = (x: number) => { while (this.base[x] !== x) { this.base[x] = this.base[this.base[x]]; x = this.base[x]; } return x; };
    for (const w of project.wires) {
      const a = this.pinIndex.get(`${w.a.part}.${w.a.pin}`), b = this.pinIndex.get(`${w.b.part}.${w.b.pin}`);
      if (a !== undefined && b !== undefined) this.base[find(a)] = find(b);
    }
    for (const [x, y] of staticLinks(project)) {   // breadboard strips and parts plugged into holes
      const a = this.pinIndex.get(`${x.part}.${x.pin}`), b = this.pinIndex.get(`${y.part}.${y.pin}`);
      if (a !== undefined && b !== undefined) this.base[find(a)] = find(b);
    }

    const prev = this.byId;
    this.insts = []; this.byId = new Map();
    this.mcuPins = []; this.mcuPower = []; this.mcuGnd = [];
    let mcuTaken = false;
    for (const p of project.parts) {
      const def = PARTS[p.type];
      if (!def) continue;
      const ix = (pin: string) => this.pinIndex.get(`${p.id}.${pin}`)!;
      if (def.board) {
        if (def.board.mcu && !mcuTaken) {
          mcuTaken = true;
          for (const [pin, v] of Object.entries(def.board.power)) if (this.pinIndex.has(`${p.id}.${pin}`)) this.mcuPower.push({ idx: ix(pin), v });
          for (const g of def.board.gnd) this.mcuGnd.push(ix(g));
          this.i2cPins = def.board.i2c ?? { sda: 'A4', scl: 'A5' };
          if (def.board.mcu === 'esp32') {
            const named: Record<string, number> = { VP: 36, VN: 39, TX0: 1, RX0: 3, TX2: 17, RX2: 16 };
            for (const pn of def.pins) {
              const d = /^D(\d+)$/.exec(pn.id), g = d ? +d[1] : named[pn.id];
              if (g !== undefined) this.mcuPins.push({ name: pn.id, idx: ix(pn.id), port: null, bit: g, adc: -1, gpio: g });
            }
            continue;
          }
          for (const pn of def.pins) {
            const d = /^D(\d+)$/.exec(pn.id), a = /^A(\d)$/.exec(pn.id);
            if (d) { const n = +d[1]; this.mcuPins.push({ name: pn.id, idx: ix(pn.id), port: n < 8 ? 'D' : 'B', bit: n < 8 ? n : n - 8, adc: -1 }); }
            else if (a) { const n = +a[1]; this.mcuPins.push({ name: pn.id, idx: ix(pn.id), port: n < 6 ? 'C' : null, bit: n, adc: n }); }
          }
        }
        continue;
      }
      const mk = BEHAVIOURS[p.type];
      if (!mk) continue;
      const old = prev.get(p.id);
      const inst = mk({ part: p, props: p.props, pin: ix, sim: this, old: old && old.type === p.type ? old.state : undefined, now: this.cycles });
      this.insts.push(inst);
      this.byId.set(p.id, inst);
    }
    this.insts.sort((a, b) => (a.order ?? 5) - (b.order ?? 5));
    this.solve();
  }

  // ---------------------------------------------------------------- solve
  solve() {
    if (this.solving) { this.again++; return; }
    this.solving = true;
    try {
      let rounds = 0;
      do { this.again = 0; this.solveOnce(); } while (this.again && ++rounds < 4);
    } finally {
      this.solving = false;
    }
  }

  private solveOnce() {
    const N = this.N;
    const par = new Int32Array(N);
    const find = (x: number) => { while (par[x] !== x) { par[x] = par[par[x]]; x = par[x]; } return x; };
    const lvl = new Float64Array(N);
    const pr = new Int8Array(N);
    const pw: (Pwm | undefined)[] = new Array(N);
    const shorts = new Set<string>();
    const cycles = this.cycles;
    const ctx: Ctx = {
      find,
      union: (a, b) => { const ra = find(a), rb = find(b); if (ra !== rb) par[ra] = rb; },
      drive: (i, v, p, m) => {
        const r = find(i);
        if (p > pr[r]) { lvl[r] = v; pr[r] = p; pw[r] = m; }
        else if (p === 3 && pr[r] === 3 && Math.abs(lvl[r] - v) > 0.01) shorts.add(`Short circuit at ${this.pinLabel[i]}: net driven to both ${+lvl[r].toFixed(2)} V and ${+v.toFixed(2)} V`);
      },
      set: (i, v, p, m) => { const r = find(i); lvl[r] = v; pr[r] = p; pw[r] = m; },
      pwm: i => pw[find(i)],
      v: i => { const r = find(i); return pr[r] ? lvl[r] : NaN; },
      p: i => pr[find(i)],
      hi: i => { const r = find(i); return pr[r] && lvl[r] >= 2.5 ? 1 : 0; },
      cycles,
    };

    const mcuState = new Map<string, PinState>();
    const run = this.cpu && this.hasProgram;
    const esp = this.esp;
    if (run) for (const m of this.mcuPins) if (m.port) mcuState.set(m.name, this.ports[m.port].pinState(m.bit));

    for (let iter = 0; iter < 8; iter++) {
      par.set(this.base);
      for (const x of this.insts) x.merge?.(ctx);
      lvl.fill(NaN); pr.fill(0); pw.fill(undefined); shorts.clear();
      for (const g of this.mcuGnd) ctx.drive(g, 0, 3);
      for (const s of this.mcuPower) ctx.drive(s.idx, s.v, 3);
      if (run) for (const m of this.mcuPins) {
        const st = mcuState.get(m.name);
        if (st === PinState.Low) ctx.drive(m.idx, 0, 3);
        else if (st === PinState.High) ctx.drive(m.idx, 5, 3);
        else if (st === PinState.InputPullUp) ctx.drive(m.idx, 5, 1);
      }
      if (esp) for (const m of this.mcuPins) {
        const ps = esp.pins[m.gpio!];
        if (!ps) continue;
        if (ps.mode === 0x03 || ps.mode === 0x13) {
          if (ps.pwm) ctx.drive(m.idx, 3.3, 3, ps.pwm);
          else if (ps.mode === 0x03 || !ps.out) ctx.drive(m.idx, ps.out ? 3.3 : 0, 3);
        } else if (ps.mode & 0x04) ctx.drive(m.idx, 3.3, 1);
        else if (ps.mode & 0x08) ctx.drive(m.idx, 0, 1);
      }
      for (const x of this.insts) x.drive?.(ctx);
      for (let k = 0; k < 12; k++) { let ch = false; for (const x of this.insts) if (x.prop?.(ctx)) ch = true; if (!ch) break; }
      let unstable = false;
      for (const x of this.insts) if (x.settle?.(ctx)) unstable = true;
      if (!unstable) break;
    }

    const root = new Int32Array(N);
    for (let i = 0; i < N; i++) root[i] = find(i);
    for (let i = 0; i < N; i++) if (!pr[i]) lvl[i] = NaN;
    this.lvl = lvl; this.root = root; this.shorts = shorts;

    if (run) {
      for (const m of this.mcuPins) {
        const v = ctx.v(m.idx);
        if (m.adc >= 0 && this.adc) this.adc.channelValues[m.adc] = Number.isNaN(v) ? 0 : Math.max(0, Math.min(5, v));
        if (!m.port) continue;
        const st = mcuState.get(m.name)!;
        if (st === PinState.Input || st === PinState.InputPullUp) this.ports[m.port].setPin(m.bit, !Number.isNaN(v) && v >= 2.5);
        if (m.name[0] === 'D') {
          const val = st === PinState.High ? 1 : st === PinState.Low ? 0 : !Number.isNaN(v) && v >= 2.5 ? 1 : 0;
          if (this.lastLogic[m.name] !== val) {
            this.lastLogic[m.name] = val;
            const tr = this.trace[m.name];
            tr.t.push(cycles); tr.v.push(val);
            if (tr.t.length > 60000) { tr.t.splice(0, 20000); tr.v.splice(0, 20000); }
          }
        }
      }
    }
    if (esp) for (const m of this.mcuPins) {
      const v = ctx.v(m.idx), ps = esp.pins[m.gpio!];
      const high = !Number.isNaN(v) && v >= 1.65;
      if (v > 3.6) this.overV.set(m.name, v);
      if (ps.mode === 0x01 && Number.isNaN(v)) this.floatIn.set(m.name, m.idx);
      esp.setInput(m.gpio!, high, Number.isNaN(v) ? 0 : Math.max(0, Math.min(3.3, v)));
      const val = ps.mode === 0x03 ? (ps.pwm ? 1 : ps.out) : high ? 1 : 0;
      if ((ps.mode !== 0 || this.trace[m.name]) && this.lastLogic[m.name] !== val) {
        this.lastLogic[m.name] = val;
        const tr = (this.trace[m.name] ??= { t: [], v: [] });
        tr.t.push(cycles); tr.v.push(val);
        if (tr.t.length > 60000) { tr.t.splice(0, 20000); tr.v.splice(0, 20000); }
      }
    }
    let outputsChanged = false;
    for (const x of this.insts) if (x.commit?.(ctx)) outputsChanged = true;
    if (outputsChanged) this.again++;
  }

  // ---------------------------------------------------------------- run
  advance(ms: number): number {
    const want = Math.min(ms * (F_CPU / 1000) * this.speed, 600_000);
    if (this.mcuKind === 'esp32' && this.hasProgram) {
      if (!this.esp) return 0;                                  // still loading
      this.esp.runUntil((this.cycles + want) / US);
      this.fireDue(this.cycles);
      return want;
    }
    if (!this.cpu || !this.hasProgram) {
      const target = this.idleCycles + want;
      let guard = 0;
      while (this.events.length && this.events[0].t <= target && guard++ < 200_000) {
        const ev = this.events.shift()!;
        this.idleCycles = ev.t; ev.fn(); this.solve();
      }
      this.idleCycles = target; this.solve();
      return want;
    }
    const cpu = this.cpu;
    const target = cpu.cycles + want;
    while (cpu.cycles < target) { avrInstruction(cpu); cpu.tick(); }
    return want;
  }

  setInput(id: string, sub: string, down: boolean) {
    this.inputs.set(`${id}:${sub}`, down);
    this.byId.get(id)?.onInput?.(sub, down);
    this.solve();
  }

  sendSerial(text: string) {
    if (this.esp) { this.esp.sendSerial(text); return; }
    if (!this.hasProgram || !this.usart) return;
    for (const ch of text) this.usart.writeByte(ch.charCodeAt(0));
  }

  snapshot(): SimSnapshot {
    this.solve();
    const cycles = this.cycles;
    const parts: Record<string, PartLive> = {};
    const burned: string[] = [];
    for (const x of this.insts) {
      if (!x.live) continue;
      const l = x.live(cycles);
      parts[x.id] = l;
      if (l.burned) burned.push(x.id);
    }
    if (this.esp && this.espBoardId) {
      const led = this.esp.pins[2];
      parts[this.espBoardId] = { duty: led.mode === 0x03 ? (led.pwm ? led.pwm.duty : led.out) : 0, reading: this.esp.wifi.status === 3 ? (this.esp.mqttUp ? 'wifi+mqtt' : 'wifi') : '' };
    }
    const volts: Record<string, number | null> = {};
    for (const [k, i] of this.pinIndex) { const v = this.lvl[this.root[i]]; volts[k] = Number.isNaN(v) ? null : v; }
    const hw: SimSnapshot['hw'] = [];
    if (this.esp) {
      const ref = this.project.parts.find(p => p.id === this.espBoardId)?.ref ?? 'ESP32';
      for (const [name, v] of this.overV) hw.push({ id: `ov${name}`, severity: 'error', message: `${ref} ${name} saw ${+v.toFixed(2)} V. ESP32 pins tolerate at most 3.6 V – on real hardware this damages the chip.`, partId: this.espBoardId ?? undefined });
      for (const [name, idx] of this.floatIn) {
        const r = this.root[idx];
        const wired = [...this.pinIndex].filter(([k, i]) => this.root[i] === r && !k.startsWith(`${this.espBoardId}.`));
        if (wired.length) hw.push({ id: `fl${name}`, severity: 'warning', message: `${ref} ${name} is an INPUT that floats when ${wired.map(([k]) => this.project.parts.find(p => p.id === k.split('.')[0])?.ref).filter(Boolean).join(', ')} is open. A real pin would read random values – use INPUT_PULLUP (switch to GND) or add a 10 kΩ pull-down.`, partId: this.espBoardId ?? undefined });
      }
      for (const [k, m] of this.esp.warnings) hw.push({ id: `esp${k}`, severity: k.startsWith('out') || k.startsWith('flash') ? 'error' : 'warning', message: m, partId: this.espBoardId ?? undefined });
    }
    return { time: cycles / F_CPU, cycles, hasProgram: this.hasProgram, parts, burned, volts, shorts: [...this.shorts], hw };
  }
}
