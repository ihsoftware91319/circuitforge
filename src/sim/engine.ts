import {
  CPU, avrInstruction, AVRTimer, timer0Config, timer1Config, timer2Config,
  AVRIOPort, portBConfig, portCConfig, portDConfig, AVRUSART, usart0Config,
  AVRADC, adcConfig, PinState,
} from 'avr8js';
import { PARTS } from '../parts';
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
  drive(i: number, v: number, p: number): void;
  set(i: number, v: number, p: number): void;
  v(i: number): number;
  p(i: number): number;
  hi(i: number): 0 | 1;
  cycles: number;
}

/** Time-averaged value (PWM brightness, motor speed, meter readings). */
class Avg {
  acc = 0; last: number; val = 0; win: number; out = 0;
  constructor(c: number) { this.last = c; this.win = c; }
  set(v: number, c: number) { this.acc += (c - this.last) * this.val; this.last = c; this.val = v; }
  sample(c: number) {
    const span = c - this.win;
    if (span > 8000) { this.out = (this.acc + (c - this.last) * this.val) / span; this.acc = 0; this.last = c; this.win = c; }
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
    commit(s) { pairs.forEach(([a, k], i) => st.avgs[i].set(lampLit(s, a, k) ? 1 : 0, s.cycles)); return false; },
    live(c) { return { duties: st.avgs.map((x: Avg) => x.sample(c)) }; },
  };
}

const SWITCH = (b: B, a: string, c: string, closed: () => boolean): Inst => ({
  id: b.part.id, type: b.part.type, state: {},
  merge(s) { if (closed()) s.union(b.pin(a), b.pin(c)); },
});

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
        if (s.p(A) >= 2 && s.p(Bp) < 2) { s.set(Bp, s.v(A), 2); return true; }
        if (s.p(Bp) >= 2 && s.p(A) < 2) { s.set(A, s.v(Bp), 2); return true; }
        return false;
      },
    };
  },
  pot: b => potBehaviour(b),
  slidepot: b => potBehaviour(b),
  diode: b => {
    const A = b.pin('a'), K = b.pin('k');
    return { id: b.part.id, type: 'diode', state: {}, prop(s) { if (s.p(A) >= 2 && s.p(K) < 2) { s.set(K, s.v(A) - 0.7, 2); return true; } return false; } };
  },

  npn: b => transistor(b, 'c', 'e', s => s.v(b.pin('b')) - s.v(b.pin('e')) >= 0.6),
  pnp: b => transistor(b, 'e', 'c', s => s.v(b.pin('e')) - s.v(b.pin('b')) >= 0.6),
  nmos: b => transistor(b, 'd', 's', s => s.v(b.pin('g')) - s.v(b.pin('s')) >= 2),

  led: b => {
    const A = b.pin('a'), K = b.pin('k');
    const st = b.old?.avg ? b.old : { avg: new Avg(b.now), burn: false };
    return {
      id: b.part.id, type: 'led', state: st,
      commit(s) { const lit = lampLit(s, A, K); st.avg.set(lit ? 1 : 0, s.cycles); st.burn = lit && s.p(A) === 3 && s.p(K) === 3; return false; },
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
      commit(s) { const on = s.p(P) > 0 && s.p(N) > 0 && s.v(P) - s.v(N) >= 2; if (on !== st.on) { st.edges++; st.on = on; } return false; },
      live(c) {
        const dt = (c - st.t0) / F_CPU;
        if (dt > 0.02) { st.freq = st.edges > 4 ? st.edges / 2 / dt : st.on ? 2300 : 0; st.buzz = st.freq > 0; st.edges = 0; st.t0 = c; }
        else if (dt < 0) st.t0 = c;
        return { buzz: st.buzz, freq: st.freq };
      },
    };
  },

  // ---------------------------------------------------------- displays
  lcd1602: b => {
    const st = b.old ?? { ddram: new Array(128).fill(32), addr: 0, mode8: true, half: -1, display: true, cgram: false, inc: true, prevE: 0, powered: false, back: false };
    const pin = b.pin;
    const exec = (rs: number, v: number) => {
      if (rs) {
        if (!st.cgram) { st.ddram[st.addr & 0x7f] = v; st.addr = (st.addr + (st.inc ? 1 : 127)) & 0x7f; }
        return;
      }
      if (v & 0x80) { st.addr = v & 0x7f; st.cgram = false; }
      else if (v & 0x40) st.cgram = true;
      else if (v & 0x20) { st.mode8 = !!(v & 0x10); st.half = -1; }
      else if (v & 0x10) { /* cursor/display shift – not modelled */ }
      else if (v & 0x08) st.display = !!(v & 0x04);
      else if (v & 0x04) st.inc = !!(v & 0x02);
      else if (v & 0x02) st.addr = 0;
      else if (v & 0x01) { st.ddram.fill(32); st.addr = 0; st.inc = true; }
    };
    return {
      id: b.part.id, type: 'lcd1602', state: st,
      commit(s) {
        const pw = powered(s, pin('VDD'), pin('VSS'));
        st.powered = !!pw;
        st.back = s.p(pin('A')) > 0 && s.p(pin('K')) > 0 && s.v(pin('A')) - s.v(pin('K')) >= 2;
        const e = s.hi(pin('E'));
        if (pw && st.prevE && !e) {
          const rs = s.hi(pin('RS'));
          const hiN = (s.hi(pin('D7')) << 3) | (s.hi(pin('D6')) << 2) | (s.hi(pin('D5')) << 1) | s.hi(pin('D4'));
          if (st.mode8) exec(rs, (hiN << 4) | (s.hi(pin('D3')) << 3) | (s.hi(pin('D2')) << 2) | (s.hi(pin('D1')) << 1) | s.hi(pin('D0')));
          else if (st.half < 0) st.half = hiN;
          else { const v = (st.half << 4) | hiN; st.half = -1; exec(rs, v); }
        }
        st.prevE = e;
        return false;
      },
      live() {
        const ch = (c: number) => (c >= 32 && c < 127 ? String.fromCharCode(c) : c === 0 ? ' ' : '▮');
        const line = (o: number) => st.ddram.slice(o, o + 16).map(ch).join('');
        return { text: st.powered && st.display ? [line(0), line(0x40)] : ['', ''], on: st.powered && st.back };
      },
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
      commit(s) { st.avg.set(s.p(P) > 0 && s.p(N) > 0 ? s.v(P) - s.v(N) : 0, s.cycles); return false; },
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
  ...Object.fromEntries((['and', 'or', 'not', 'nand', 'nor', 'xor'] as const).map(g => [g, (b: B) => {
    const st = b.old ?? { out: g === 'not' || g === 'nand' || g === 'nor' ? 1 : 0 };
    return {
      id: b.part.id, type: g, state: st,
      settle(s: Ctx) {
        const A = s.hi(b.pin('a')), Bv = g === 'not' ? 0 : s.hi(b.pin('b'));
        const out = g === 'and' ? A & Bv : g === 'or' ? A | Bv : g === 'not' ? 1 - A : g === 'nand' ? 1 - (A & Bv) : g === 'nor' ? 1 - (A | Bv) : A ^ Bv;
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

  // ---------------------------------------------------------- instruments
  voltmeter: b => {
    const st = b.old?.avg ? b.old : { avg: new Avg(b.now), ok: false };
    const P = b.pin('p'), N = b.pin('n');
    return {
      id: b.part.id, type: 'voltmeter', state: st,
      commit(s) { st.ok = s.p(P) > 0 && s.p(N) > 0; st.avg.set(st.ok ? s.v(P) - s.v(N) : 0, s.cycles); return false; },
      live(c) { const v = st.avg.sample(c); return { reading: st.ok ? `${v.toFixed(2)} V` : '— V' }; },
    };
  },
  probe: b => {
    const st = b.old ?? { r: 'Z' };
    return {
      id: b.part.id, type: 'probe', state: st,
      commit(s) { const i = b.pin('in'); st.r = s.p(i) === 0 ? 'Z' : s.v(i) >= 2.5 ? 'H' : s.v(i) < 0.8 ? 'L' : '?'; return false; },
      live() { return { reading: st.r }; },
    };
  },
};

function potBehaviour(b: B): Inst {
  const G = b.pin('gnd'), S = b.pin('sig'), V = b.pin('vcc');
  const pos = Math.max(0, Math.min(100, +b.props.position)) / 100;
  return {
    id: b.part.id, type: b.part.type, state: {},
    prop(s) { if (s.p(G) >= 2 && s.p(V) >= 2 && s.p(S) < 2) { s.set(S, s.v(G) + (s.v(V) - s.v(G)) * pos, 2); return true; } return false; },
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
function digitalSensor(b: B, out: string, high: () => boolean): Inst {
  return {
    id: b.part.id, type: b.part.type, state: {},
    drive(s) { const pw = powered(s, b.pin('VCC'), b.pin('GND')); if (pw) s.drive(b.pin(out), high() ? pw.g + pw.V : pw.g, 3); },
  };
}

// ===================================================================== simulator
interface McuPin { name: string; idx: number; port: 'B' | 'C' | 'D' | null; bit: number; adc: number }

export class Simulator {
  cpu: CPU | null = null;
  ports!: { B: AVRIOPort; C: AVRIOPort; D: AVRIOPort };
  adc!: AVRADC;
  usart!: AVRUSART;
  hasProgram = false;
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

  private lvl = new Float64Array(0);
  private root = new Int32Array(0);
  private shorts = new Set<string>();
  private lastLogic: Record<string, number> = {};

  constructor(project: Project, hex: string) {
    this.project = project;
    this.hex = hex;
    this.boot();
  }

  get cycles() { return this.cpu && this.hasProgram ? this.cpu.cycles : this.idleCycles; }
  key(id: string, sub: string) { return !!this.inputs.get(`${id}:${sub}`); }

  /** Run fn `us` microseconds of simulated time from now (needs firmware running). */
  schedule(us: number, fn: () => void) {
    if (!this.cpu || !this.hasProgram) return;
    this.cpu.addClockEvent(() => { fn(); this.solve(); }, Math.max(1, Math.round(us * US)));
  }

  private boot() {
    this.serial = '';
    this.idleCycles = 0;
    this.trace = {};
    for (const p of DIGITAL_PINS) this.trace[p] = { t: [], v: [] };
    this.lastLogic = {};
    this.hasProgram = /^:/m.test(this.hex);
    this.cpu = null;
    this.byId.clear();
    if (this.hasProgram) {
      const cpu = new CPU(parseHex(this.hex));
      this.cpu = cpu;
      this.ports = { B: new AVRIOPort(cpu, portBConfig), C: new AVRIOPort(cpu, portCConfig), D: new AVRIOPort(cpu, portDConfig) };
      new AVRTimer(cpu, timer0Config); new AVRTimer(cpu, timer1Config); new AVRTimer(cpu, timer2Config);
      this.adc = new AVRADC(cpu, adcConfig);
      this.usart = new AVRUSART(cpu, usart0Config, F_CPU);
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
    const shorts = new Set<string>();
    const cycles = this.cycles;
    const ctx: Ctx = {
      find,
      union: (a, b) => { const ra = find(a), rb = find(b); if (ra !== rb) par[ra] = rb; },
      drive: (i, v, p) => {
        const r = find(i);
        if (p > pr[r]) { lvl[r] = v; pr[r] = p; }
        else if (p === 3 && pr[r] === 3 && Math.abs(lvl[r] - v) > 0.01) shorts.add(`Short circuit at ${this.pinLabel[i]}: net driven to both ${+lvl[r].toFixed(2)} V and ${+v.toFixed(2)} V`);
      },
      set: (i, v, p) => { const r = find(i); lvl[r] = v; pr[r] = p; },
      v: i => { const r = find(i); return pr[r] ? lvl[r] : NaN; },
      p: i => pr[find(i)],
      hi: i => { const r = find(i); return pr[r] && lvl[r] >= 2.5 ? 1 : 0; },
      cycles,
    };

    const mcuState = new Map<string, PinState>();
    const run = this.cpu && this.hasProgram;
    if (run) for (const m of this.mcuPins) if (m.port) mcuState.set(m.name, this.ports[m.port].pinState(m.bit));

    for (let iter = 0; iter < 8; iter++) {
      par.set(this.base);
      for (const x of this.insts) x.merge?.(ctx);
      lvl.fill(NaN); pr.fill(0); shorts.clear();
      for (const g of this.mcuGnd) ctx.drive(g, 0, 3);
      for (const s of this.mcuPower) ctx.drive(s.idx, s.v, 3);
      if (run) for (const m of this.mcuPins) {
        const st = mcuState.get(m.name);
        if (st === PinState.Low) ctx.drive(m.idx, 0, 3);
        else if (st === PinState.High) ctx.drive(m.idx, 5, 3);
        else if (st === PinState.InputPullUp) ctx.drive(m.idx, 5, 1);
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
    let outputsChanged = false;
    for (const x of this.insts) if (x.commit?.(ctx)) outputsChanged = true;
    if (outputsChanged) this.again++;
  }

  // ---------------------------------------------------------------- run
  advance(ms: number): number {
    const want = Math.min(ms * (F_CPU / 1000) * this.speed, 600_000);
    if (!this.cpu || !this.hasProgram) { this.idleCycles += want; this.solve(); return want; }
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
    if (!this.hasProgram) return;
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
    const volts: Record<string, number | null> = {};
    for (const [k, i] of this.pinIndex) { const v = this.lvl[this.root[i]]; volts[k] = Number.isNaN(v) ? null : v; }
    return { time: cycles / F_CPU, cycles, hasProgram: this.hasProgram, parts, burned, volts, shorts: [...this.shorts] };
  }
}
