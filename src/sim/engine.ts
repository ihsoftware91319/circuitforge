import {
  CPU, avrInstruction, AVRTimer, timer0Config, timer1Config, timer2Config,
  AVRIOPort, portBConfig, portCConfig, portDConfig, AVRUSART, usart0Config,
  AVRADC, adcConfig, PinState, AVRTWI, twiConfig, type TWIEventHandler,
} from 'avr8js';
import { PARTS } from '../parts';
import { staticLinks } from '../breadboard';
import { Esp32Runtime, decodeWasm } from './esp32';
import { MqttBroker } from './mqtt';
import { Mna, bjt, capacitor, diode, inductor, isource, resistor, vsource, type AnalogDev, type WeakSource } from './analog';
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
  /** p = 3 hard driver; p < 3 weak driver (pull-up) behind `r` ohms */
  drive(i: number, v: number, p: number, pwm?: Pwm, r?: number): void;
  set(i: number, v: number, p: number, pwm?: Pwm): void;
  /** PWM carried by a net driven from a hardware PWM output (ESP32 LEDC): brightness, speed, servo angle use it */
  pwm(i: number): Pwm | undefined;
  v(i: number): number;
  p(i: number): number;
  hi(i: number): 0 | 1;
  cycles: number;
  /** this solve samples a continuously changing signal (analog step, generator), not a digital event */
  smooth: boolean;
  /** the analog solution of this solve (null when the circuit has no analog elements) */
  a: Mna | null;
}

export interface Pwm { freq: number; duty: number }

/** Time-averaged value (PWM brightness, motor speed, meter readings). */
class Avg {
  acc = 0; last: number; val = 0; win: number; out = 0; window: number; ready = false;
  constructor(c: number, window = 8000) { this.last = c; this.win = c; this.window = window; }
  set(v: number, c: number) { this.acc += (c - this.last) * this.val; this.last = c; this.val = v; }
  sample(c: number) {
    const span = c - this.win;
    if (span > this.window) { this.out = (this.acc + (c - this.last) * this.val) / span; this.acc = 0; this.last = c; this.win = c; this.ready = true; }
    else if (span < 0) { this.acc = 0; this.last = c; this.win = c; }
    else if (!this.ready) return span > 0 ? (this.acc + (c - this.last) * this.val) / span : this.val;   // before the first full window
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
  /** elements of the analog (MNA) network */
  analog?: AnalogDev[];
  /** capacitors / inductors: the simulator steps time for them; returns the change in the last step (V) */
  reactive?: boolean;
  /** problems to report while running (burned LED, blown fuse …) */
  warn?(): { id: string; message: string; severity: 'error' | 'warning' } | null;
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
/** typical LED forward voltages by colour */
export const LED_VF: Record<string, number> = { red: 1.8, orange: 2.0, yellow: 2.1, green: 2.2, blue: 2.7, white: 2.8 };
/** perceived brightness 0..1 from LED current (≈3 mA already looks fully lit) */
const ledLevel = (amps: number) => (amps > 2e-5 ? Math.min(1, Math.sqrt(amps / 0.003)) : 0);
const num = (v: any, d: number) => { const x = parseFloat(v); return Number.isFinite(x) ? x : d; };

/** several LEDs in one package (RGB, 7-segment, bar graph, matrix): each pair is a diode anode → cathode */
function lamps(b: B, pairs: [number, number][], vf: number[], extra: Partial<Inst> = {}): Inst {
  const st = b.old?.avgs?.length === pairs.length ? b.old : { avgs: pairs.map(() => new Avg(b.now)) };
  const ds = pairs.map(([a, k], i) => diode(a, k, vf[i] ?? vf[0], 15));
  return {
    id: b.part.id, type: b.part.type, state: st, ...extra,
    analog: ds,
    commit(s) { pairs.forEach(([a, k], i) => st.avgs[i].set(s.a ? ledLevel(ds[i].i(s.a)) * ((s.pwm(a) ?? s.pwm(k))?.duty ?? 1) : 0, s.cycles)); return false; },
    live(c) { return { duties: st.avgs.map((x: Avg) => x.sample(c)) }; },
  };
}

/**
 * Voltage source between P (+) and N (−). When one terminal is already held by something else it drives the
 * other one hard (fast path); a floating source becomes an ideal voltage source in the analog solve.
 */
function source(b: B, P: number, N: number, volts: () => number, extra: Partial<Inst> = {}): Inst {
  const st = { float: false };
  const vs = vsource(P, N, volts, () => st.float);
  return {
    id: b.part.id, type: b.part.type, state: b.old ?? {}, order: 1,
    drive(s) {
      const V = volts();
      st.float = false;
      if (s.p(N) === 3) s.drive(P, s.v(N) + V, 3);
      else if (s.p(P) === 3) s.drive(N, s.v(P) - V, 3);
      else st.float = true;
    },
    analog: [vs],
    ...extra,
  };
}

/** resistor-like part with live current / power readings and an optional power rating */
function passive(b: B, a: string, c: string, ohms: () => number, watts = 0, extra: Partial<Inst> = {}): Inst {
  const A = b.pin(a), C = b.pin(c);
  const r = resistor(A, C, ohms);
  const st = { i: 0, w: 0, hot: false };
  return {
    id: b.part.id, type: b.part.type, state: st,
    analog: [r],
    commit(s) {
      const i = s.a ? r.i(s.a) : 0;
      st.i = Number.isFinite(i) ? i : 0; st.w = st.i * st.i * Math.max(1e-3, ohms());
      st.hot = watts > 0 && st.w > watts;
      return false;
    },
    live: () => ({ amps: st.i, watts: st.w }),
    warn: () => (st.hot ? { id: `hot${b.part.id}`, severity: 'warning', message: `${b.part.ref} dissipates ${fmtW(st.w)} but is rated ${fmtW(watts)} – a real one would overheat. Use a larger resistance or a higher power rating.` } : null),
    ...extra,
  };
}
const fmtW = (w: number) => (w >= 1 ? `${+w.toFixed(2)} W` : `${+(w * 1000).toFixed(w < 0.01 ? 2 : 0)} mW`);
const fmtA = (a: number) => { const x = Math.abs(a); return x >= 1 ? `${a.toFixed(2)} A` : x >= 1e-3 ? `${(a * 1e3).toFixed(x >= 0.1 ? 0 : x >= 0.01 ? 1 : 2)} mA` : `${(a * 1e6).toFixed(0)} µA`; };

/** MOSFET as a switch with an on-resistance: on while |Vgs| reaches the threshold */
function mosfet(b: B, nch: boolean): Inst {
  const D = b.pin('d'), S = b.pin('s'), G = b.pin('g');
  const vth = num(b.props.vth, 2), rds = Math.max(1e-3, num(b.props.rds, nch ? 0.022 : 0.2));
  const st = b.old && 'on' in b.old ? b.old : { on: false };
  const dev: AnalogDev = {
    pins: [D, S, G],
    edges: () => (st.on ? [[D, S]] : []),
    stamp: m => { if (st.on) m.G(D, S, 1 / rds); },
    update(m) {
      const vg = m.v(G), vs = m.v(S);
      if (Number.isNaN(vg) || Number.isNaN(vs)) return false;   // not part of this solve: settle() decides from the nets
      const on = (nch ? vg - vs : vs - vg) >= vth;
      if (on === st.on) return false;
      st.on = on; return true;
    },
  };
  return {
    id: b.part.id, type: b.part.type, state: st, analog: [dev],
    settle(s) {
      // the gate may be driven hard (no analog element on it): decide from the net levels too
      const vg = s.v(G), vs = s.v(S);
      const on = !Number.isNaN(vg) && !Number.isNaN(vs) && (nch ? vg - vs : vs - vg) >= vth;
      if (on === st.on) return false;
      st.on = on; return true;
    },
    live: () => ({ on: st.on }),
  };
}

function transistorBjt(b: B, pnp: boolean, opts: { vbe?: number; vsat?: number } = {}): Inst {
  const beta = Math.max(1, num(b.props.hfe, 150));
  const q = bjt(b.pin('b'), b.pin('e'), b.pin('c'), b.pin('e'), () => beta, { pnp, ...opts });
  return {
    id: b.part.id, type: b.part.type, state: q.st, analog: [q],
    live: () => ({ on: q.on() }),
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
  battery: b => source(b, b.pin('p'), b.pin('n'), () => num(b.props.volts, 9)),
  rail: b => ({ id: b.part.id, type: 'rail', state: {}, order: 0, drive: s => s.drive(b.pin('v'), num(b.props.volts, 12), 3) }),

  resistor: b => passive(b, 'a', 'b', () => num(b.props.ohms, 220), num(b.props.power, 0.25)),
  pot: b => potBehaviour(b),
  slidepot: b => potBehaviour(b),
  diode: b => diodeBehaviour(b, num(b.props.vf, 0.7)),
  schottky: b => diodeBehaviour(b, num(b.props.vf, 0.3)),
  zener: b => diodeBehaviour(b, 0.7, num(b.props.volts, 5.1)),
  bridge: b => {
    // full-wave bridge: ~1/~2 are the AC inputs, + and − the DC outputs
    const A1 = b.pin('ac1'), A2 = b.pin('ac2'), P = b.pin('p'), N = b.pin('n');
    return { id: b.part.id, type: 'bridge', state: {}, analog: [diode(A1, P, 0.7, 0.2), diode(A2, P, 0.7, 0.2), diode(N, A1, 0.7, 0.2), diode(N, A2, 0.7, 0.2)] };
  },
  photores: b => passive(b, 'a', 'b', () => 1e6 * Math.pow(1e-4, Math.max(0, Math.min(100, num(b.props.light, 50))) / 100)),
  ntc: b => passive(b, 'a', 'b', () => {
    const T = num(b.props.temp, 25) + 273.15, beta = num(b.props.beta, 3950);
    return num(b.props.ohms, 10000) * Math.exp(beta * (1 / T - 1 / 298.15));
  }),
  capacitor: b => capBehaviour(b, 'a', 'b', 0),
  elcap: b => capBehaviour(b, 'p', 'n', num(b.props.vmax, 25)),
  inductor: b => {
    const A = b.pin('a'), C = b.pin('b');
    const st = b.old && 'i' in b.old ? b.old : { i: 0, dv: 0 };
    const L = inductor(A, C, () => num(b.props.henry, 1e-5), st);
    return {
      id: b.part.id, type: 'inductor', state: st, analog: [L], reactive: true,
      commit(s) {
        if (!s.a) return false;
        const i = L.i(s.a);
        if (Number.isFinite(i)) { st.dv = Math.abs(i - st.i) * 10; st.i = i; } else { st.i = 0; st.dv = 0; }
        return false;
      },
      live: () => ({ amps: st.i }),
    };
  },
  fuse: b => {
    const st = b.old && 'blown' in b.old ? b.old : { blown: false, i: 0 };
    const rating = num(b.props.amps, 1);
    const A = b.pin('a'), C = b.pin('b');
    const r = resistor(A, C, () => 0.05);
    const dev: AnalogDev = { edges: () => (st.blown ? [] : r.edges()), stamp: m => { if (!st.blown) r.stamp(m); } };
    return {
      id: b.part.id, type: 'fuse', state: st, analog: [dev],
      commit(s) {
        st.i = st.blown || !s.a ? 0 : Math.abs(r.i(s.a)) || 0;
        if (st.i > rating && !st.blown) { st.blown = true; st.i = 0; return true; }
        return false;
      },
      live: () => ({ amps: st.i, burned: st.blown, reading: st.blown ? 'BLOWN' : '' }),
      warn: () => (st.blown ? { id: `fuse${b.part.id}`, severity: 'error', message: `${b.part.ref} blew (current went above ${fmtA(rating)}). Fix the overload, then restart the simulation to replace it.` } : null),
    };
  },

  npn: b => transistorBjt(b, false),
  pnp: b => transistorBjt(b, true),
  tip120: b => transistorBjt(b, false, { vbe: 1.3, vsat: 0.8 }),
  nmos: b => mosfet(b, true),
  pmos: b => mosfet(b, false),
  /** PC817: the input LED's current, times the current-transfer ratio, can flow C → E */
  pc817: b => {
    const ctr = num(b.props.ctr, 100) / 100;
    const q = bjt(b.pin('a'), b.pin('k'), b.pin('c'), b.pin('e'), () => ctr, { vbe: 1.2, rbe: 20, vsat: 0.2, rsat: 5 });
    return { id: b.part.id, type: 'pc817', state: q.st, analog: [q], live: () => ({ on: q.on() }) };
  },

  reg7805: b => regulator(b, 5, 2),
  ams1117: b => regulator(b, 3.3, 1.1),

  lamp: b => {
    const A = b.pin('a'), Bp = b.pin('b'), rating = num(b.props.rating, 5), watts = Math.max(0.05, num(b.props.watts, 1));
    const st = b.old?.avg ? b.old : { avg: new Avg(b.now) };
    const inner = passive(b, 'a', 'b', () => (rating * rating) / watts);
    return {
      ...inner, state: st,
      commit(s) {
        inner.commit!(s);
        const v = s.p(A) > 0 && s.p(Bp) > 0 ? Math.abs(s.v(A) - s.v(Bp)) : 0;
        st.avg.set(v >= 0.6 * rating ? Math.min(1, v / rating) * ((s.pwm(A) ?? s.pwm(Bp))?.duty ?? 1) : 0, s.cycles);
        return false;
      },
      live(c) { return { ...inner.live!(c), duty: st.avg.sample(c) }; },
    };
  },

  led: b => {
    const A = b.pin('a'), K = b.pin('k');
    const vf = b.props.vf && b.props.vf !== 'auto' ? num(b.props.vf, 2) : LED_VF[b.props.color] ?? 2;
    const imax = num(b.props.imax, 0.05);
    const st = b.old?.avg ? b.old : { avg: new Avg(b.now), burn: false, i: 0 };
    const d = diode(A, K, vf, 10);
    const dev: AnalogDev = { pins: d.pins, edges: () => (st.burn ? [] : d.edges()), stamp: m => { if (!st.burn) d.stamp(m); }, update: (m, lazy) => (st.burn ? false : d.update(m, lazy)) };
    return {
      id: b.part.id, type: 'led', state: st, analog: [dev],
      commit(s) {
        const i = st.burn || !s.a ? 0 : d.i(s.a);
        st.i = Number.isFinite(i) ? i : 0;
        let ch = false;
        if (st.i > imax && !st.burn) { st.burn = true; ch = true; }
        st.avg.set(st.burn ? 0 : ledLevel(st.i) * ((s.pwm(A) ?? s.pwm(K))?.duty ?? 1), s.cycles);
        return ch;
      },
      live(c) { return { duty: st.avg.sample(c), burned: st.burn, amps: st.i }; },
      warn: () => (st.burn ? { id: `burn${b.part.id}`, severity: 'error', message: `${b.part.ref} burned out: its current went above ${fmtA(imax)}. Add (or increase) a series resistor, then restart the simulation.` } : null),
    };
  },
  rgbled: b => {
    const com = b.pin('com'), ca = b.props.common !== 'anode';
    return lamps(b, ['r', 'g', 'b'].map(ch => (ca ? [b.pin(ch), com] : [com, b.pin(ch)]) as [number, number]), [1.8, 2.2, 2.7]);
  },
  seg7: b => {
    const com = b.pin('com'), ca = b.props.common !== 'anode';
    return lamps(b, SEG_ORDER.map(sg => (ca ? [b.pin(sg), com] : [com, b.pin(sg)]) as [number, number]), [1.8], {
      merge: s => s.union(b.pin('com'), b.pin('com2')),
    });
  },
  seg4: b => lamps(b, [1, 2, 3, 4].flatMap(d => SEG_ORDER.map(sg => [b.pin(sg), b.pin(`D${d}`)] as [number, number])), [1.8]),
  bargraph: b => lamps(b, Array.from({ length: 10 }, (_, i) => [b.pin(`A${i + 1}`), b.pin('k')] as [number, number]), [1.8]),
  matrix8: b => lamps(b, Array.from({ length: 64 }, (_, i) => [b.pin(`R${(i >> 3) + 1}`), b.pin(`C${(i & 7) + 1}`)] as [number, number]), [1.8]),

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
    const P = b.pin('p'), N = b.pin('n'), rated = Math.max(0.5, num(b.props.rated, 5));
    const inner = passive(b, 'p', 'n', () => num(b.props.ohms, 10));
    return {
      ...inner, state: st,
      commit(s) { inner.commit!(s); st.avg.set(s.p(P) > 0 && s.p(N) > 0 ? (s.v(P) - s.v(N)) * ((s.pwm(P) ?? s.pwm(N))?.duty ?? 1) : 0, s.cycles); return false; },
      live(c) { return { ...inner.live!(c), spin: Math.max(-1, Math.min(1, st.avg.sample(c) / rated)) }; },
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
  logicstate: b => ({ id: b.part.id, type: 'logicstate', state: {}, order: 1, drive: s => s.drive(b.pin('out'), b.props.state === '1' ? num(b.props.level, 5) : 0, 3), live: () => ({ reading: b.props.state === '1' ? '1' : '0' }) }),
  logictoggle: b => ({ id: b.part.id, type: 'logictoggle', state: {}, order: 1, drive: s => s.drive(b.pin('out'), b.sim.key(b.part.id, 'btn') ? num(b.props.level, 5) : 0, 3), live: () => ({ reading: b.sim.key(b.part.id, 'btn') ? '1' : '0' }) }),
  dcsource: b => source(b, b.pin('p'), b.pin('n'), () => Math.max(-60, Math.min(60, num(b.props.volts, 12)))),
  isource: b => {
    const P = b.pin('p'), N = b.pin('n');
    return { id: b.part.id, type: 'isource', state: {}, analog: [isource(N, P, () => num(b.props.amps, 0.01))] };
  },
  funcgen: b => generator(b, b.pin('out'), b.pin('com')),
  acsource: b => generator(b, b.pin('a'), b.pin('b')),
  clockgen: b => {
    const f = Math.max(0.01, Math.min(1_000_000, parseFloat(b.props.freq) || 1));
    const duty = Math.max(1, Math.min(99, +b.props.duty || 50)) / 100;
    const amp = Math.max(0.1, Math.min(24, parseFloat(b.props.amplitude) || 5));
    const st = b.old?.gen !== undefined ? b.old : { level: 0, gen: 0 };
    const gen = ++st.gen;                                // a rebuild starts a new chain; old timers stop
    const tick = () => {
      if (st.gen !== gen) return false;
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
  scope: b => scopeBehaviour(b),
  voltmeter: b => {
    // DC: time average over 40 ms (like a real meter's integration); AC: true RMS of the varying part over 50 ms
    const st = b.old?.avg ? b.old : { avg: new Avg(b.now, 640_000), av: new Avg(b.now, 8e5), av2: new Avg(b.now, 8e5), ok: false, acPwm: null as number | null };
    const P = b.pin('p'), N = b.pin('n');
    return {
      id: b.part.id, type: 'voltmeter', state: st,
      analog: [resistor(P, N, () => 10e6)],      // 10 MΩ input resistance
      commit(s) {
        st.ok = s.p(P) > 0 && s.p(N) > 0;
        const pwm = s.pwm(P) ?? s.pwm(N);
        const duty = pwm?.duty ?? 1;
        const level = st.ok ? s.v(P) - s.v(N) : 0;
        // a PWM pin holds one level and varies its duty, so the ripple follows Vpk·√(d(1−d))
        st.acPwm = pwm && duty < 1 ? level * Math.sqrt(Math.max(0, duty * (1 - duty))) : null;
        st.avg.set(level * duty, s.cycles);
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
  ammeter: b => {
    const P = b.pin('p'), N = b.pin('n');
    const r = resistor(P, N, () => 0.01);
    const st = b.old?.avg ? b.old : { avg: new Avg(b.now, 640_000), av: new Avg(b.now, 8e5), av2: new Avg(b.now, 8e5), ok: false, i: 0 };
    return {
      id: b.part.id, type: 'ammeter', state: st, analog: [r],
      commit(s) {
        const i = s.a ? r.i(s.a) : NaN;
        st.ok = Number.isFinite(i);
        st.i = st.ok ? i * ((s.pwm(P) ?? s.pwm(N))?.duty ?? 1) : 0;
        st.avg.set(st.i, s.cycles); st.av.set(st.i, s.cycles); st.av2.set(st.i * st.i, s.cycles);
        return false;
      },
      live(c) {
        if (!st.ok) return { reading: '— A' };
        if (b.props.mode === 'AC (RMS)') return { reading: `${fmtA(Math.sqrt(Math.max(0, st.av2.sample(c) - st.av.sample(c) ** 2)))}~` };
        const i = st.avg.sample(c);
        return { reading: fmtA(Math.abs(i) < 5e-7 ? 0 : i), amps: i };
      },
    };
  },
  buttonnc: b => SWITCH(b, 'a', 'b', () => !b.sim.key(b.part.id, 'btn')),

  // ---------------------------------------------------------- analog ICs
  opamp: b => {
    // LM358-style: open-loop gain 100 000, output swings from V− + 0.02 V up to V+ − 1.5 V
    const IP = b.pin('inp'), IN = b.pin('inn'), O = b.pin('out'), VP = b.pin('vp'), VN = b.pin('vn');
    const gain = 1e5, hiDrop = b.props.rail === 'rail-to-rail' ? 0.05 : 1.5, loDrop = b.props.rail === 'rail-to-rail' ? 0.05 : 0.02;
    const st = { mode: 0 as -1 | 0 | 1, k: -1 };
    const dev: AnalogDev = {
      pins: [IP, IN, O, VP, VN],
      edges: () => [[O, VN, true], [VP, VN]],
      stamp(m) {
        if (!m.known(VP) || !m.known(VN) || m.v(VP) - m.v(VN) < 1) { st.k = -1; return; }   // unpowered: output floats
        if (!m.known(IP) || !m.known(IN)) st.mode = -1;
        st.k = st.mode === 1 ? m.V(O, VP, -hiDrop) : st.mode === -1 ? m.V(O, VN, loDrop) : m.VCVS(O, VN, IP, IN, gain, 0);
        m.G(VP, VN, 1e-3);                        // ≈1 mA quiescent supply current
      },
      update(m) {
        const vo = m.v(O), vp = m.v(VP), vn = m.v(VN), d = m.v(IP) - m.v(IN);
        if (Number.isNaN(vo) || Number.isNaN(vp) || Number.isNaN(vn)) return false;
        let mode = st.mode;
        if (st.mode === 0) { if (vo > vp - hiDrop) mode = 1; else if (vo < vn + loDrop) mode = -1; }
        else if (st.mode === 1) { if (!(d > 0) || gain * d + vn < vp - hiDrop) mode = 0; }
        else if (Number.isFinite(d) && d > 0 && gain * d + vn > vn + loDrop) mode = 0;
        if (mode === st.mode) return false;
        st.mode = mode; return true;
      },
    };
    return { id: b.part.id, type: 'opamp', state: st, analog: [dev] };
  },
  lm317: b => {
    // adjustable regulator: OUT − ADJ = 1.25 V while IN − OUT ≥ 1.5 V dropout
    const I = b.pin('IN'), A = b.pin('ADJ'), O = b.pin('OUT');
    const st = { drop: false };
    const dev: AnalogDev = {
      pins: [I, A, O],
      edges: () => [[I, O, true], [O, A]],
      stamp(m) {
        if (!m.known(I) || Number.isNaN(m.v(I))) return;
        if (st.drop || !m.known(A)) m.V(I, O, 1.5); else m.regulate(I, O, O, A, 1.25);
      },
      update(m) {
        const vi = m.v(I), vo = m.v(O), va = m.v(A);
        if (Number.isNaN(vi) || Number.isNaN(vo)) return false;
        const drop = st.drop ? !(vo - va > 1.25 + 1e-6) : vi - vo < 1.5 - 1e-6;
        if (drop === st.drop) return false;
        st.drop = drop; return true;
      },
    };
    return { id: b.part.id, type: 'lm317', state: st, analog: [dev] };
  },
  ne555: b => {
    // comparators at ⅓ / ⅔ VCC (or CTRL), SR latch, discharge transistor, push-pull output
    const pin = b.pin;
    const st = b.old && 'q' in b.old ? b.old : { q: 0 };
    const dis = resistor(pin('DIS'), pin('GND'), () => 10);
    const disDev: AnalogDev = { pins: [pin('TRIG'), pin('THR'), pin('CTRL')], edges: () => (st.q ? [] : dis.edges()), stamp: m => { if (!st.q) dis.stamp(m); } };
    const ctl = (s: Ctx, pw: { g: number; V: number }) => { const c = s.v(pin('CTRL')); return Number.isFinite(c) && s.p(pin('CTRL')) === 3 ? c - pw.g : (2 / 3) * pw.V; };
    return {
      id: b.part.id, type: 'ne555', state: st,
      analog: [disDev, resistor(pin('CTRL'), pin('GND'), () => 10000), resistor(pin('VCC'), pin('CTRL'), () => 5000)],
      drive(s) {
        const pw = powered(s, pin('VCC'), pin('GND'));
        if (pw) s.drive(pin('OUT'), st.q ? pw.g + Math.max(0, pw.V - 1.5) : pw.g, 3);
      },
      commit(s) {
        const pw = powered(s, pin('VCC'), pin('GND'));
        if (!pw) return false;
        const before = st.q;
        const hi = ctl(s, pw), lo = hi / 2;
        const trig = s.v(pin('TRIG')) - pw.g, thr = s.v(pin('THR')) - pw.g;
        const rst = s.p(pin('RESET')) > 0 && s.v(pin('RESET')) - pw.g < 0.7;
        if (rst) st.q = 0;
        else if (trig < lo) st.q = 1;
        else if (thr > hi) st.q = 0;
        return st.q !== before;
      },
      live: () => ({ on: !!st.q }),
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
  const pos = Math.max(0, Math.min(100, num(b.props.position, 50))) / 100;
  const R = Math.max(1, num(b.props.ohms, 10000));
  const taper = b.props.taper === 'log' ? (x: number) => (Math.pow(10, 2 * x) - 1) / 99 : (x: number) => x;
  const k = taper(pos);
  return { id: b.part.id, type: b.part.type, state: {}, analog: [resistor(V, S, () => R * (1 - k)), resistor(S, G, () => R * k)] };
}
/** one-way conduction anode → cathode with a forward drop; zener > 0 adds reverse breakdown */
function diodeBehaviour(b: B, drop: number, zener = 0): Inst {
  const d = diode(b.pin('a'), b.pin('k'), drop, zener ? 2 : 0.5, zener);
  const st = { i: 0 };
  return {
    id: b.part.id, type: b.part.type, state: st, analog: [d],
    commit(s) { const i = s.a ? d.i(s.a) : 0; st.i = Number.isFinite(i) ? i : 0; return false; },
    live: () => ({ amps: st.i }),
  };
}
/** capacitor; vmax > 0 = electrolytic (polarised, voltage rating) */
function capBehaviour(b: B, a: string, c: string, vmax: number): Inst {
  const A = b.pin(a), C = b.pin(c);
  const st = b.old && 'v' in b.old ? b.old : { v: 0, dv: 0, i: 0, rev: false, over: false };
  const cap = capacitor(A, C, () => num(b.props.farads, 1e-7), st);
  return {
    id: b.part.id, type: b.part.type, state: st, analog: [cap], reactive: true,
    commit(s) {
      if (!s.a) return false;
      const v = s.a.v(A) - s.a.v(C);
      if (Number.isFinite(v)) { st.i = cap.i(s.a); st.dv = Math.abs(v - st.v); st.v = v; } else { st.dv = 0; st.i = 0; }
      if (vmax > 0) { if (st.v < -1) st.rev = true; if (st.v > vmax) st.over = true; }
      return false;
    },
    live: () => ({ amps: st.i, reading: `${st.v.toFixed(2)} V` }),
    warn: () => (st.rev ? { id: `rev${b.part.id}`, severity: 'error', message: `${b.part.ref} is an electrolytic capacitor wired backwards (− is more positive than +). A real one heats up and can burst – swap its leads.` }
      : st.over ? { id: `ovc${b.part.id}`, severity: 'warning', message: `${b.part.ref} saw more than its ${vmax} V rating. Use a capacitor rated above the highest voltage in the circuit.` } : null),
  };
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
/**
 * Function generator / AC source. Sine, triangle and sawtooth are sampled ~40 000 times per second
 * (at least 24 points per period) and the scope draws straight lines between samples; a square wave switches
 * exactly at its edges.
 */
function generator(b: B, P: number, N: number): Inst {
  const ac = b.part.type === 'acsource';
  const wave = ac ? 'sine' : String(b.props.wave ?? 'sine');
  const f = Math.max(0.01, Math.min(200_000, num(b.props.freq, ac ? 50 : 1000)));
  const amp = ac ? num(b.props.vrms, 12) * Math.SQRT2 : num(b.props.amp, 2);
  const off = ac ? 0 : num(b.props.offset, 0);
  const duty = Math.max(1, Math.min(99, num(b.props.duty, 50))) / 100;
  const st = b.old?.gen !== undefined ? b.old : { gen: 0, val: 0, t0: b.now, level: 1 };
  const gen = ++st.gen;
  const period = F_CPU / f;
  const phase = (c: number) => ((((c - st.t0) / period) % 1) + 1) % 1;
  const shape = (ph: number) => (wave === 'triangle' ? (ph < 0.5 ? 4 * ph - 1 : 3 - 4 * ph) : wave === 'sawtooth' ? 2 * ph - 1 : Math.sin(2 * Math.PI * ph));
  if (wave === 'square') {
    const ph = phase(b.now);
    st.level = ph < duty ? 1 : 0;
    st.val = off + (st.level ? amp : -amp);
    const tick = () => {
      if (st.gen !== gen) return false;
      st.level ^= 1;
      st.val = off + (st.level ? amp : -amp);
      b.sim.schedule(((st.level ? duty : 1 - duty) * period) / US, tick);
    };
    b.sim.schedule(((st.level ? duty - ph : 1 - ph) * period) / US, tick);
  } else {
    const steps = Math.max(24, Math.min(400, Math.round(40_000 / f)));
    st.val = off + amp * shape(phase(b.now));
    const tick = () => {
      if (st.gen !== gen) return false;
      st.val = off + amp * shape(phase(b.sim.cycles));
      b.sim.markSmooth();
      b.sim.schedule(period / steps / US, tick);
    };
    b.sim.schedule(period / steps / US, tick);
  }
  return source(b, P, N, () => st.val, { state: st, live: () => ({ reading: `${st.val.toFixed(2)} V` }) });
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

// ===================================================================== oscilloscope
interface ScopeTrace { t: number[]; v: number[]; sm: number[]; pw: (Pwm | null)[]; seen: number }
interface Seg { a: number; b: number; v0: number; v1: number; pw: Pwm | null }
const SCOPE_CH = ['A', 'B', 'C', 'D'];

/** last index with t[i] <= x (−1 if none) */
function lastAtOrBefore(t: number[], x: number) {
  let lo = 0, hi = t.length;
  while (lo < hi) { const m = (lo + hi) >> 1; if (t[m] <= x) lo = m + 1; else hi = m; }
  return lo - 1;
}

/** the recorded signal between t0 and t1 as held / linear / PWM segments (NaN = not connected) */
function scopeSegs(tr: ScopeTrace, t0: number, t1: number, now: number): Seg[] {
  const out: Seg[] = [];
  const n = tr.t.length;
  if (!n) return out;
  let i = Math.max(0, lastAtOrBefore(tr.t, t0));
  for (; i < n; i++) {
    const ti = tr.t[i], tj = i + 1 < n ? tr.t[i + 1] : now;
    const a = Math.max(ti, t0), b = Math.min(tj, t1);
    if (ti > t1) break;
    if (b <= a) continue;
    const vi = tr.v[i];
    if (i + 1 < n && tr.sm[i + 1] && !Number.isNaN(vi) && !Number.isNaN(tr.v[i + 1]) && tj > ti) {
      const vj = tr.v[i + 1], at = (t: number) => vi + ((vj - vi) * (t - ti)) / (tj - ti);
      out.push({ a, b, v0: at(a), v1: at(b), pw: null });
    } else out.push({ a, b, v0: vi, v1: vi, pw: tr.pw[i] });
  }
  return out;
}

function scopeBehaviour(b: B): Inst {
  const st = b.old?.tr?.[0]?.sm ? b.old : {
    tr: SCOPE_CH.map((): ScopeTrace => ({ t: [], v: [], sm: [], pw: [], seen: 0 })),
    frozen: null as PartLive | null, lastStart: -1,
  };
  const G = b.pin('GND');
  const props = b.props;
  return {
    id: b.part.id, type: 'scope', state: st,
    commit(s) {
      const g = s.p(G) ? s.v(G) : 0;
      SCOPE_CH.forEach((c, i) => {
        const tr = st.tr[i], idx = b.pin(c);
        const v = s.p(idx) ? s.v(idx) - g : NaN;
        const pwm = s.pwm(idx);
        const pw = pwm && pwm.duty < 1 ? pwm : null;
        const n = tr.t.length, last = tr.v[n - 1], lastPw = tr.pw[n - 1];
        const same = n > 0 && (last === v || (Number.isNaN(last) && Number.isNaN(v))) && (lastPw?.duty === pw?.duty && lastPw?.freq === pw?.freq);
        if (same) { tr.seen = s.cycles; return; }
        if (n && tr.t[n - 1] === s.cycles) { tr.v[n - 1] = v; tr.pw[n - 1] = pw; tr.sm[n - 1] = tr.sm[n - 1] && s.smooth ? 1 : 0; tr.seen = s.cycles; return; }
        // a ramp starts where the signal was last seen unchanged, not at the previous change
        if (s.smooth && n && tr.seen > tr.t[n - 1]) { tr.t.push(tr.seen); tr.v.push(last); tr.sm.push(0); tr.pw.push(lastPw); }
        tr.t.push(s.cycles); tr.v.push(v); tr.sm.push(s.smooth ? 1 : 0); tr.pw.push(pw);
        tr.seen = s.cycles;
        if (tr.t.length > 120_000) { tr.t.splice(0, 40_000); tr.v.splice(0, 40_000); tr.sm.splice(0, 40_000); tr.pw.splice(0, 40_000); }
      });
      return false;
    },
    live(c) {
      if (props.run === false && st.frozen) return st.frozen;
      const tb = Math.max(1e-4, num(props.timebase, 10));         // ms per division
      const span = (tb * 10 / 1000) * F_CPU;
      const trigCh = SCOPE_CH.indexOf(String(props.trigger ?? 'A'));
      const falling = props.slope === 'falling';
      const normal = props.trigmode === 'normal';
      let start = c - span, level = NaN, triggered = false;
      if (trigCh >= 0) {
        const tr = st.tr[trigCh];
        // trigger level: fixed, or 50 % of the signal over the last few screens
        if (props.trigauto === false) level = num(props.triglevel, 2.5);
        else {
          let lo = Infinity, hi = -Infinity;
          for (const sg of scopeSegs(tr, c - 3 * span, c, c)) {
            if (Number.isNaN(sg.v0)) continue;
            if (sg.pw) { lo = Math.min(lo, 0, sg.v0); hi = Math.max(hi, sg.v0); }
            else { lo = Math.min(lo, sg.v0, sg.v1); hi = Math.max(hi, sg.v0, sg.v1); }
          }
          level = hi - lo > 1e-3 ? (lo + hi) / 2 : NaN;
        }
        const latest = c - 0.9 * span;                 // the trigger sits at 10 % of the screen
        const n = tr.t.length;
        let i = lastAtOrBefore(tr.t, latest);
        if (!Number.isNaN(level) && i >= 0 && tr.pw[i] && tr.v[i] > level) {
          // hardware PWM: edges are at known times
          const P = F_CPU / tr.pw[i]!.freq, d = tr.pw[i]!.duty;
          const k = Math.floor(latest / P);
          let tc = falling ? (k + d) * P : k * P;
          if (tc > latest) tc -= P;
          if (tc >= tr.t[i]) { start = tc - 0.1 * span; triggered = true; }
        }
        if (!Number.isNaN(level) && !triggered) {
          // newest crossing at or before `latest`; the ramp into sample j is linear when it is a smooth sample
          if (i < n - 1) i++;
          for (let j = i, guard = 0; j > 0 && guard < 50_000 && tr.t[j] > c - 6 * span; j--, guard++) {
            const v0 = tr.v[j - 1], v1 = tr.v[j];
            if (Number.isNaN(v0) || Number.isNaN(v1)) continue;
            const cross = falling ? v0 > level && v1 <= level : v0 < level && v1 >= level;
            if (!cross) continue;
            const tc = tr.sm[j] ? tr.t[j - 1] + ((level - v0) / (v1 - v0)) * (tr.t[j] - tr.t[j - 1]) : tr.t[j];
            if (tc > latest) continue;
            start = tc - 0.1 * span; triggered = true; break;
          }
        }
        if (!triggered && normal && st.lastStart >= 0 && st.lastStart > c - 50 * span) start = st.lastStart;
        if (triggered) st.lastStart = start;
      }
      const end = start + span;

      const traces: [number, number][][] = [];
      const stats = st.tr.map((tr: ScopeTrace, ch: number) => {
        const segs = scopeSegs(tr, start, end, c);
        // ---------- measurements (time weighted)
        let T = 0, sum = 0, sq = 0, lo = Infinity, hi = -Infinity, pwHz = 0, pwDuty = 0;
        for (const sg of segs) {
          if (Number.isNaN(sg.v0) || Number.isNaN(sg.v1)) continue;
          const d = sg.b - sg.a;
          if (sg.pw) {
            const L = sg.v0, du = sg.pw.duty;
            T += d; sum += L * du * d; sq += L * L * du * d; lo = Math.min(lo, 0, L); hi = Math.max(hi, 0, L);
            pwHz = sg.pw.freq; pwDuty = du;
          } else {
            T += d; sum += ((sg.v0 + sg.v1) / 2) * d; sq += ((sg.v0 * sg.v0 + sg.v0 * sg.v1 + sg.v1 * sg.v1) / 3) * d;
            lo = Math.min(lo, sg.v0, sg.v1); hi = Math.max(hi, sg.v0, sg.v1);
          }
        }
        const ok = T > 0;
        const mean = ok ? sum / T : 0, rms = ok ? Math.sqrt(Math.max(0, sq / T)) : 0, vpp = ok ? hi - lo : 0;
        // frequency and duty from crossings of the 50 % level, with 10 % hysteresis
        let hz = 0, duty = 0;
        if (pwHz && segs.every(sg => sg.pw || Number.isNaN(sg.v0))) { hz = pwHz; duty = pwDuty; }
        else if (ok && vpp > 0.02) {
          const mid = (lo + hi) / 2, h = vpp * 0.1;
          let state = 0;                                   // 0 unknown, 1 high, −1 low
          const rises: number[] = [], falls: number[] = [];
          const at = (sg: Seg, v: number) => (sg.v1 === sg.v0 ? sg.a : sg.a + ((v - sg.v0) / (sg.v1 - sg.v0)) * (sg.b - sg.a));
          for (const sg of segs) {
            if (Number.isNaN(sg.v0) || Number.isNaN(sg.v1) || sg.pw) { state = 0; continue; }
            for (const v of [sg.v0, sg.v1]) {
              if (state <= 0 && v >= mid + h) { if (state === -1) rises.push(at(sg, mid)); state = 1; }
              else if (state >= 0 && v <= mid - h) { if (state === 1) falls.push(at(sg, mid)); state = -1; }
            }
          }
          if (rises.length >= 2) {
            const per = (rises[rises.length - 1] - rises[0]) / (rises.length - 1);
            hz = F_CPU / per;
            let hiT = 0, cnt = 0;
            for (let k = 0; k < rises.length - 1; k++) { const f = falls.find(x => x > rises[k] && x < rises[k + 1]); if (f !== undefined) { hiT += f - rises[k]; cnt++; } }
            duty = cnt ? hiT / cnt / per : 0;
          }
        }
        // ---------- drawable polyline (x 0..1); NaN breaks the line
        let pts: [number, number][] = [];
        const X = (t: number) => (t - start) / span;
        for (const sg of segs) {
          if (Number.isNaN(sg.v0)) { pts.push([X(sg.a), NaN]); continue; }
          if (sg.pw) {
            const P = F_CPU / sg.pw.freq, d = sg.pw.duty, L = sg.v0;
            const edges = (sg.b - sg.a) / P;
            if (edges > 1500) { const n = 600; for (let k = 0; k <= n; k++) pts.push([X(sg.a + ((sg.b - sg.a) * k) / n), k & 1 ? L : 0]); continue; }
            let t = sg.a;
            pts.push([X(t), (t / P) % 1 < d ? L : 0]);
            while (t < sg.b) {
              const ph = (t / P) % 1;
              const next = Math.min(sg.b, t + (ph < d ? d - ph : 1 - ph) * P + 1e-6);
              const v = (t / P) % 1 < d ? L : 0;
              pts.push([X(next), v]);
              if (next < sg.b) pts.push([X(next), v === L ? 0 : L]);
              t = next;
            }
            continue;
          }
          pts.push([X(sg.a), sg.v0], [X(sg.b), sg.v1]);
        }
        if (pts.length > 4000) {
          // keep the envelope: min and max per screen column
          const cols = 900, mn = new Array(cols).fill(Infinity), mx = new Array(cols).fill(-Infinity);
          const col = (x: number) => Math.max(0, Math.min(cols - 1, Math.floor(x * cols)));
          const put = (k: number, v: number) => { if (v < mn[k]) mn[k] = v; if (v > mx[k]) mx[k] = v; };
          for (let j = 0; j < pts.length; j++) {
            const [x, v] = pts[j];
            if (Number.isNaN(v)) continue;
            put(col(x), v);
            // a line to the next point covers every column in between (a slow ramp or a held level)
            const nx = pts[j + 1];
            if (!nx || Number.isNaN(nx[1]) || nx[0] <= x) continue;
            const k0 = col(x), k1 = col(nx[0]);
            for (let k = k0 + 1; k <= k1; k++) put(k, v + ((nx[1] - v) * (k / cols - x)) / (nx[0] - x));
          }
          pts = [];
          for (let k = 0; k < cols; k++) { if (mn[k] === Infinity) { pts.push([k / cols, NaN]); continue; } pts.push([k / cols, mn[k]], [(k + 0.5) / cols, mx[k]]); }
        }
        traces.push(pts);
        return { on: props[`ch${SCOPE_CH[ch]}`] !== false, vpp, min: ok ? lo : 0, max: ok ? hi : 0, mean, rms, hz, duty };
      });
      const a = stats[0];
      const reading = a.hz > 0 ? (a.hz >= 1000 ? `${(a.hz / 1000).toFixed(2)} kHz` : `${a.hz.toFixed(a.hz < 10 ? 2 : 1)} Hz`) : '';
      const live: PartLive = { traces, scope: stats, reading, trig: { ch: trigCh, level, triggered, x: 0.1 } };
      st.frozen = live;
      return live;
    },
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
  /** per pin: level / priority from the previous solve, read by drivers whose input is solved later */
  private prevV = new Float64Array(0);
  private prevP = new Int8Array(0);
  private smoothFlag = false;
  /** cycle count of the last analog time step */
  private analogT = 0;
  private reactive: Inst[] = [];
  private tick = { gen: 0, dt: 5, at: -1 };      // dt in µs
  /** the next solve samples a continuously changing signal (scope draws a line to it, capacitors integrate) */
  markSmooth() { this.smoothFlag = true; }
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
  /** run fn after `us` microseconds and re-solve the circuit; fn may return false to say it did nothing */
  schedule(us: number, fn: () => void | boolean) {
    const cycles = Math.max(1, Math.round(us * US));
    if (this.cpu && this.hasProgram) { this.cpu.addClockEvent(() => { if (fn() !== false) this.solve(); }, cycles); return; }
    // no firmware running: keep our own timeline (clock generators etc. in plain logic circuits)
    const ev = { t: this.cycles + cycles, fn };
    let i = this.events.length;
    while (i > 0 && this.events[i - 1].t > ev.t) i--;
    this.events.splice(i, 0, ev);
  }
  private events: { t: number; fn: () => void | boolean }[] = [];

  /** run queued circuit events up to `now` (cycles) – used by the idle timeline and the ESP32 runtime */
  fireDue(now: number) {
    let guard = 0;
    while (this.events.length && this.events[0].t <= now && guard++ < 200_000) {
      const ev = this.events.shift()!;
      if (ev.fn() !== false) this.solve();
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
    this.analogT = 0; this.tick = { gen: this.tick.gen + 1, dt: 5, at: -1 };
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
    this.prevV = new Float64Array(this.N).fill(NaN);
    this.prevP = new Int8Array(this.N);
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
    this.reactive = this.insts.filter(x => x.reactive);
    this.solve();
    if (this.reactive.length) this.kickTicker();
  }

  // ---------------------------------------------------------------- analog time steps
  /** step simulated time for capacitors / inductors: small steps while they change, up to 2 ms when settled */
  private kickTicker() {
    const now = this.cycles;
    if (this.tick.at >= 0 && this.tick.at - now <= 2 * US && this.tick.dt <= 2) return;
    const gen = ++this.tick.gen;
    this.tick.dt = 1;
    const step = () => {
      // a superseded step must not solve: that would count as a (non-smooth) event and restart the ticker again
      if (gen !== this.tick.gen) return false;
      if (!this.reactive.length) { this.tick.at = -1; return false; }
      this.markSmooth();
      const after = () => {
        if (gen !== this.tick.gen) return;
        let act = 0;
        for (const x of this.reactive) act = Math.max(act, (x.state as { dv?: number }).dv ?? 0);
        this.tick.dt = act > 0.05 ? Math.max(1, this.tick.dt / 2) : act < 0.01 ? Math.min(2000, this.tick.dt * 2) : this.tick.dt;
        this.tick.at = this.cycles + this.tick.dt * US;
        this.schedule(this.tick.dt, step);
      };
      this.afterSolve = after;
    };
    this.tick.at = now + US;
    this.schedule(1, step);
  }
  private afterSolve: (() => void) | null = null;

  // ---------------------------------------------------------------- solve
  solve() {
    if (this.solving) { this.again++; return; }
    this.solving = true;
    const smooth = this.smoothFlag;
    this.smoothFlag = false;
    try {
      let rounds = 0;
      do { this.again = 0; this.solveOnce(smooth && rounds === 0); } while (this.again && ++rounds < 4);
    } finally {
      this.solving = false;
    }
    const after = this.afterSolve;
    this.afterSolve = null;
    after?.();
    if (!smooth && this.reactive.length) this.kickTicker();
  }

  private solveOnce(smooth = false) {
    const N = this.N;
    const par = new Int32Array(N);
    const find = (x: number) => { while (par[x] !== x) { par[x] = par[par[x]]; x = par[x]; } return x; };
    const lvl = new Float64Array(N);
    const pr = new Int8Array(N);
    const pw: (Pwm | undefined)[] = new Array(N);
    const shorts = new Set<string>();
    const cycles = this.cycles;
    const weak: WeakSource[] = [];
    // while drivers run, a net nobody has driven yet reads its value from the previous solve (a regulator
    // fed through a diode, a module powered from a battery …); a mismatch afterwards triggers another pass
    let driving = false;
    const consulted: [number, number, number][] = [];
    const prevV = this.prevV, prevP = this.prevP;
    const ctx: Ctx = {
      find,
      union: (a, b) => { const ra = find(a), rb = find(b); if (ra !== rb) par[ra] = rb; },
      drive: (i, v, p, m, r) => {
        const rt = find(i);
        if (p < 3) weak.push({ pin: i, v, r: r ?? 20_000 });
        if (p > pr[rt]) { lvl[rt] = v; pr[rt] = p; pw[rt] = m; }
        else if (p === 3 && pr[rt] === 3 && Math.abs(lvl[rt] - v) > 0.01) shorts.add(`Short circuit at ${this.pinLabel[i]}: net driven to both ${+lvl[rt].toFixed(2)} V and ${+v.toFixed(2)} V`);
      },
      set: (i, v, p, m) => { const r = find(i); lvl[r] = v; pr[r] = p; pw[r] = m; },
      pwm: i => pw[find(i)],
      v: i => {
        const r = find(i);
        if (pr[r]) return lvl[r];
        if (driving) { consulted.push([i, prevV[i], prevP[i]]); return prevP[i] ? prevV[i] : NaN; }
        return NaN;
      },
      p: i => {
        const r = find(i);
        if (pr[r]) return pr[r];
        if (driving) { consulted.push([i, prevV[i], prevP[i]]); return prevP[i]; }
        return 0;
      },
      hi: i => { const r = find(i); return pr[r] && lvl[r] >= 2.5 ? 1 : 0; },
      cycles,
      smooth,
      a: null,
    };
    const devs: AnalogDev[] = [];
    for (const x of this.insts) if (x.analog) devs.push(...x.analog);
    const dt = (smooth ? Math.max(1, cycles - this.analogT) : 1) / F_CPU;

    const mcuState = new Map<string, PinState>();
    const run = this.cpu && this.hasProgram;
    const esp = this.esp;
    if (run) for (const m of this.mcuPins) if (m.port) mcuState.set(m.name, this.ports[m.port].pinState(m.bit));

    for (let iter = 0; iter < 8; iter++) {
      par.set(this.base);
      for (const x of this.insts) x.merge?.(ctx);
      lvl.fill(NaN); pr.fill(0); pw.fill(undefined); shorts.clear();
      weak.length = 0; consulted.length = 0; driving = true;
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
      driving = false;
      for (let k = 0; k < 12; k++) { let ch = false; for (const x of this.insts) if (x.prop?.(ctx)) ch = true; if (!ch) break; }
      // ---- analog network
      ctx.a = null;
      if (devs.length) {
        const m = Mna.run(find, devs, r => (pr[r] === 3 ? lvl[r] : undefined), weak.filter(w => pr[find(w.pin)] !== 3), dt);
        const cpw = new Map<number, Pwm>();
        for (const [r, c] of m.comp) if (pw[r] && pr[r] === 3) cpw.set(c, pw[r]!);
        for (const [r, v] of m.solved()) {
          lvl[r] = v; pr[r] = 2;
          const p = cpw.get(m.comp.get(r)!);
          if (p) pw[r] = p;
        }
        ctx.a = m;
      }
      let unstable = false;
      for (const x of this.insts) if (x.settle?.(ctx)) unstable = true;
      // values the drivers read from the previous solve must match this one
      let stale = false;
      for (const [i, v, p] of consulted) {
        const r = find(i), nv = pr[r] ? lvl[r] : NaN;
        if ((pr[r] ? 1 : 0) !== (p ? 1 : 0) || (pr[r] && Math.abs(nv - v) > 1e-6)) { stale = true; break; }
      }
      if (stale || unstable) for (let i = 0; i < N; i++) { const r = find(i); prevV[i] = lvl[r]; prevP[i] = pr[r]; }
      if (!unstable && !stale) break;
    }

    const root = new Int32Array(N);
    for (let i = 0; i < N; i++) root[i] = find(i);
    for (let i = 0; i < N; i++) if (!pr[i]) lvl[i] = NaN;
    for (let i = 0; i < N; i++) { prevV[i] = lvl[root[i]]; prevP[i] = pr[root[i]]; }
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
    this.analogT = cycles;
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
        this.idleCycles = ev.t; if (ev.fn() !== false) this.solve();
      }
      this.idleCycles = target; this.markSmooth(); this.solve();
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
    // looking at the circuit changes nothing in it: a smooth solve keeps the analog time steps running
    this.markSmooth();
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
    for (const x of this.insts) {
      const w = x.warn?.();
      if (w) hw.push({ ...w, partId: x.id });
    }
    return { time: cycles / F_CPU, cycles, hasProgram: this.hasProgram, parts, burned, volts, shorts: [...this.shorts], hw };
  }
}
