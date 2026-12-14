import type { ReactNode } from 'react';

export type Dir = 'up' | 'down' | 'left' | 'right' | null;
export type Rot = 0 | 90 | 180 | 270;
export interface Pt { x: number; y: number }

export interface PropDef {
  key: string;
  label: string;
  type: 'si' | 'select' | 'range' | 'text' | 'bool';
  /** show this setting only when another setting has one of these values */
  when?: { key: string; is: any[] };
  options?: string[];
  min?: number;
  max?: number;
  step?: number;
  unit?: string;
  help?: string;
}

/** Per-channel oscilloscope measurements for the current screen window. */
export interface ScopeStats {
  on: boolean;
  /** peak-to-peak of the raw signal in volts */
  vpp: number;
  min: number;
  max: number;
  mean: number;
  /** frequency from the 50 % crossings in the window, 0 when it cannot be measured */
  hz: number;
  /** true RMS over the window (mean is time-weighted too) */
  rms: number;
  /** fraction of each period above the 50 % level (0 when unknown) */
  duty: number;
}

export interface PinDef {
  id: string;
  name: string;
  x: number;
  y: number;
  kind?: 'io' | 'power' | 'gnd' | 'analog' | 'passive';
  /** pins of one part that share this value are connected inside the part (breadboard strips and rails) */
  net?: string;
}

/** Live (simulation-time) state a part's drawing can react to. */
export interface PartLive {
  duty?: number;          // single lamp brightness 0..1 (PWM-averaged)
  duties?: number[];      // multi-lamp parts (RGB, 7-seg, matrix, bar graph)
  pressed?: boolean;      // momentary button held
  pressedKeys?: string[]; // sub-keys held (keypad, joystick, encoder)
  buzz?: boolean;
  freq?: number;
  burned?: boolean;
  on?: boolean;           // relay / transistor state
  angle?: number;         // servo / stepper shaft angle in degrees
  spin?: number;          // DC motor speed -1..1
  text?: string[];        // character displays
  reading?: string;       // instruments
  fb?: Uint8Array;        // 128x64 OLED framebuffer (SSD1306 page layout)
  fbVer?: number;
  inv?: boolean;
  flip?: number;          // bit0 mirror X, bit1 mirror Y (display orientation)
  traces?: [number, number][][]; // oscilloscope: per channel [x 0..1, volts]
  scope?: ScopeStats[];           // oscilloscope: per channel measurements
  trig?: { ch: number; level: number; triggered: boolean; x: number };
  amps?: number;                  // current through the part (A)
  watts?: number;                 // power dissipated (W)
}

export interface DrawCtx {
  props: Record<string, any>;
  live: PartLive;
  w: number;
  h: number;
  pins: PinDef[];
  rot?: Rot;
}

/** What happens when a part is clicked while the simulation runs (local, unrotated coordinates). */
export type InputHit = { momentary?: string; toggle?: Record<string, any> } | null;

export interface BoardInfo {
  mcu: 'atmega328p' | 'esp32' | null;   // null = drawing only, no emulator yet
  /** I2C pin ids (default A4 / A5) */
  i2c?: { sda: string; scl: string };
  power: Record<string, number>; // pin id -> volts it supplies
  gnd: string[];
}

export interface PartDef {
  type: string;
  name: string;
  prefix: string;
  category: string;
  tags: string[];
  description: string;
  w: number;
  h: number;
  pins: PinDef[];
  /** true when the simulator has an electrical/behavioural model for this part */
  sim: boolean;
  props: PropDef[];
  defaults: Record<string, any>;
  /** short value text (e.g. "220Ω") drawn upright next to the part, never rotated */
  label?: (props: Record<string, any>) => string;
  /** pins that may legitimately stay unconnected (no floating-pin warning) */
  optional?: string[];
  /** power symbols etc.: don't print the reference designator */
  hideRef?: boolean;
  /** breadboard-like socket board: every pin is a hole, and any part whose pin sits exactly on a hole is connected to it */
  holes?: boolean;
  board?: BoardInfo;
  /** I2C part: SDA must reach the MCU's A4 and SCL its A5 */
  i2c?: boolean;
  input?: (pt: Pt, props: Record<string, any>) => InputHit;
  draw: (c: DrawCtx) => ReactNode;
}

export interface PartInst {
  id: string;
  type: string;
  ref: string;
  x: number;
  y: number;
  rot: Rot;
  props: Record<string, any>;
}

export interface PinRef { part: string; pin: string }
export interface Wire { id: string; a: PinRef; b: PinRef; via?: Pt[] }

/** source = what's in the editor; hex = last successful build; built = the source that hex came from */
export interface Firmware { source: string; hex: string; built?: string }
export interface Project {
  name: string;
  parts: PartInst[];
  wires: Wire[];
  firmware: Firmware;
}

export const pinKey = (r: PinRef) => `${r.part}.${r.pin}`;

export function rotate(dx: number, dy: number, rot: Rot): Pt {
  switch (rot) {
    case 90: return { x: -dy, y: dx };
    case 180: return { x: -dx, y: -dy };
    case 270: return { x: dy, y: -dx };
    default: return { x: dx, y: dy };
  }
}

/** world point -> part-local (unrotated) coordinates */
export function toLocal(part: PartInst, def: PartDef, p: Pt): Pt {
  const cx = def.w / 2, cy = def.h / 2;
  const r = rotate(p.x - part.x - cx, p.y - part.y - cy, ((360 - part.rot) % 360) as Rot);
  return { x: r.x + cx, y: r.y + cy };
}

export function pinWorld(part: PartInst, def: PartDef, pin: PinDef): Pt {
  const cx = def.w / 2, cy = def.h / 2;
  const r = rotate(pin.x - cx, pin.y - cy, part.rot);
  return { x: part.x + cx + r.x, y: part.y + cy + r.y };
}

const ORDER: Exclude<Dir, null>[] = ['up', 'right', 'down', 'left'];
export function pinDir(def: PartDef, pin: PinDef, rot: Rot): Dir {
  let d: Dir = pin.y === 0 ? 'up' : pin.y === def.h ? 'down' : pin.x === 0 ? 'left' : pin.x === def.w ? 'right' : null;
  if (!d) return null;
  const i = (ORDER.indexOf(d) + rot / 90) % 4;
  return ORDER[i];
}

/** Half extents of the rotated bounding box + its centre (world space). */
export function partBox(part: PartInst, def: PartDef) {
  const swap = part.rot === 90 || part.rot === 270;
  const w = swap ? def.h : def.w, h = swap ? def.w : def.h;
  const cx = part.x + def.w / 2, cy = part.y + def.h / 2;
  return { x: cx - w / 2, y: cy - h / 2, w, h, cx, cy };
}

const V: Record<Exclude<Dir, null>, [number, number]> = { up: [0, -1], down: [0, 1], left: [-1, 0], right: [1, 0] };
const STUB = 10;

/** Orthogonal router: short stubs out of each pin, optional user waypoints, elbows in between. */
export function routeWire(a: Pt, da: Dir, b: Pt, db: Dir, via: Pt[] = []): Pt[] {
  const stub = (p: Pt, d: Dir, q: Pt): Pt => {
    if (!d) return p;
    const [vx, vy] = V[d];
    return (q.x - p.x) * vx + (q.y - p.y) * vy >= 0 ? { x: p.x + vx * STUB, y: p.y + vy * STUB } : p;
  };
  const vertical = (d: Dir) => d === 'up' || d === 'down';
  let raw: Pt[];
  if (!via.length) {
    const p1 = stub(a, da, b), p2 = stub(b, db, a);
    const first = da ?? db;
    const hFirst = first ? (da ? vertical(da) : vertical(db)) : true;
    raw = [a, p1, hFirst ? { x: p2.x, y: p1.y } : { x: p1.x, y: p2.y }, p2, b];
  } else {
    const p1 = stub(a, da, via[0]), p2 = stub(b, db, via[via.length - 1]);
    raw = [a, p1];
    let lastVert = da ? vertical(da) : false;
    for (const q of [...via, p2]) {
      const prev = raw[raw.length - 1];
      if (prev.x !== q.x && prev.y !== q.y) { raw.push(lastVert ? { x: q.x, y: prev.y } : { x: prev.x, y: q.y }); lastVert = !lastVert; }
      else if (prev.x === q.x && prev.y !== q.y) lastVert = true;
      else if (prev.y === q.y && prev.x !== q.x) lastVert = false;
      raw.push(q);
    }
    raw.push(b);
  }
  const out: Pt[] = [];
  for (const p of raw) {
    const last = out[out.length - 1];
    if (last && last.x === p.x && last.y === p.y) continue;
    out.push(p);
  }
  const res: Pt[] = [];
  for (let i = 0; i < out.length; i++) {
    const p = out[i], q = res[res.length - 1], n = out[i + 1];
    if (q && n && ((q.x === p.x && p.x === n.x) || (q.y === p.y && p.y === n.y))) continue;
    res.push(p);
  }
  return res;
}

export const snap = (v: number, g = 10) => Math.round(v / g) * g;

export function parseSI(input: string | number): number | null {
  if (typeof input === 'number') return input;
  const m = String(input).trim().replace(/Ω|ohm/gi, '').match(/^([0-9]*\.?[0-9]+)\s*([pnuµmkKMG]?)$/);
  if (!m) return null;
  const mult: Record<string, number> = { p: 1e-12, n: 1e-9, u: 1e-6, 'µ': 1e-6, m: 1e-3, '': 1, k: 1e3, K: 1e3, M: 1e6, G: 1e9 };
  return parseFloat(m[1]) * mult[m[2]];
}

export function formatSI(v: number, unit = ''): string {
  const a = Math.abs(v);
  const f = (n: number, s: string) => `${+n.toFixed(2)}${s}${unit}`;
  if (a >= 1e9) return f(v / 1e9, 'G');
  if (a >= 1e6) return f(v / 1e6, 'M');
  if (a >= 1e3) return f(v / 1e3, 'k');
  if (a >= 1 || a === 0) return f(v, '');
  if (a >= 1e-3) return f(v * 1e3, 'm');
  if (a >= 1e-6) return f(v * 1e6, 'µ');
  return f(v * 1e9, 'n');
}
