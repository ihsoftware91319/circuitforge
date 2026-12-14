/**
 * Analog solver: modified nodal analysis (MNA) over the nets the digital engine has already formed.
 *
 * Nets that something drives hard (supplies, GND, MCU outputs, IC outputs) are fixed voltages. Weak drivers
 * (pull-ups) are a source behind a resistance. Everything else that touches an analog element (resistor,
 * diode, LED, capacitor, transistor, floating battery …) is an unknown, solved from Kirchhoff's current law.
 * Piecewise-linear devices (diodes, transistors) are iterated until their on/off state is consistent.
 * Capacitors and inductors use backward-Euler companion models, so RC/RL transients follow simulated time.
 */

export const GMIN = 1e-12;

/** An element in the analog network. Pin arguments are global pin indices of the simulator. */
export interface AnalogDev {
  /** pin pairs that conduct in the current state (used to find which nets are referenced and which float);
   *  a third element `true` marks an ideal voltage source (it can reference a floating sub-circuit) */
  edges(): [number, number, boolean?][];
  /** every terminal the device reads, so its nets are part of the solve even while it does not conduct */
  pins?: number[];
  stamp(m: Mna): void;
  /** after a solve: adjust a piecewise-linear state; return true if it changed */
  update?(m: Mna, lazy?: boolean): boolean;
}

export interface WeakSource { pin: number; v: number; r: number }

interface Var { kind: 'fixed' | 'var' | 'out'; idx: number; v: number }

/** One solve of the analog network. Devices call the stamp helpers; afterwards m.v(pin) is the solution. */
export class Mna {
  private nodeOf = new Map<number, Var>();     // net root -> variable
  private n = 0;
  private nb = 0;
  private rows: number[] = [];
  private cols: number[] = [];
  private vals: number[] = [];
  private rhs: number[] = [];
  private x: Float64Array = new Float64Array(0);
  /** seconds since the previous committed time step (for capacitors / inductors); >= one CPU cycle */
  dt = 1e-7;
  constructor(public find: (pin: number) => number) {}

  // ------------------------------------------------------------ helpers for devices
  private node(pin: number): Var | undefined { return this.nodeOf.get(this.find(pin)); }
  /** is this pin's net part of this solve (fixed or solved)? */
  known(pin: number) { const n = this.node(pin); return !!n && n.kind !== 'out'; }
  /** solved voltage of a pin's net (NaN when it floats) */
  v(pin: number): number {
    const n = this.node(pin);
    if (!n || n.kind === 'out') return NaN;
    return n.kind === 'fixed' ? n.v : this.x[n.idx];
  }
  /** current through a voltage source branch created by V() */
  branch(k: number) { return this.x[this.n + k] ?? 0; }

  private add(r: Var | number, c: Var | number, val: number) {
    // r, c: node Vars or raw variable indices (branch rows)
    const ri = typeof r === 'number' ? r : r.kind === 'var' ? r.idx : -1;
    if (ri < 0) return;
    if (typeof c === 'number') { this.rows.push(ri); this.cols.push(c); this.vals.push(val); return; }
    if (c.kind === 'fixed') this.rhs[ri] -= val * c.v;
    else if (c.kind === 'var') { this.rows.push(ri); this.cols.push(c.idx); this.vals.push(val); }
  }
  private addRhs(r: Var | undefined, val: number) { if (r && r.kind === 'var') this.rhs[r.idx] += val; }

  /** conductance g between two pins */
  G(a: number, b: number, g: number) {
    const A = this.node(a), B = this.node(b);
    if (!A || !B || A === B || A.kind === 'out' || B.kind === 'out') return;
    this.add(A, A, g); this.add(B, B, g); this.add(A, B, -g); this.add(B, A, -g);
  }
  /** ideal current source pushing `i` amps through itself from pin a to pin b */
  I(a: number, b: number, i: number) {
    const A = this.node(a), B = this.node(b);
    if (!A || !B || A.kind === 'out' || B.kind === 'out') return;
    this.addRhs(A, -i); this.addRhs(B, i);
  }
  /** branch with i(a→b) = g·(Va − Vb − v0): a diode/battery with series resistance */
  GV(a: number, b: number, g: number, v0: number) { this.G(a, b, g); this.I(b, a, g * v0); }
  /** voltage-controlled current source: i(oa→ob) = gm·(Vcp − Vcn − v0) */
  VCCS(oa: number, ob: number, cp: number, cn: number, gm: number, v0: number) {
    const OA = this.node(oa), OB = this.node(ob), CP = this.node(cp), CN = this.node(cn);
    if (!OA || !OB || !CP || !CN || OA.kind === 'out' || OB.kind === 'out' || CP.kind === 'out' || CN.kind === 'out') return;
    this.add(OA, CP, gm); this.add(OA, CN, -gm); this.addRhs(OA, gm * v0);
    this.add(OB, CP, -gm); this.add(OB, CN, gm); this.addRhs(OB, -gm * v0);
  }
  /** ideal voltage source Va − Vb = volts; returns the branch index (branch(k) = current into + terminal) */
  V(a: number, b: number, volts: number): number {
    const A = this.node(a), B = this.node(b);
    if (!A || !B || A === B || A.kind === 'out' || B.kind === 'out') return -1;
    if (A.kind === 'fixed' && B.kind === 'fixed') return -1;
    const k = this.nb++, row = this.n + k;
    this.rhs[row] = volts;
    this.add(A, row, 1); this.add(B, row, -1);
    this.add(row, A, 1); this.add(row, B, -1);
    return k;
  }
  /** voltage-controlled voltage source: Va − Vb = gain·(Vcp − Vcn) + v0; returns the branch index */
  VCVS(a: number, b: number, cp: number, cn: number, gain: number, v0: number): number {
    const k = this.V(a, b, v0);
    if (k < 0) return k;
    const row = this.n + k, CP = this.node(cp)!, CN = this.node(cn)!;
    this.add(row, CP, -gain); this.add(row, CN, gain);
    return k;
  }

  /**
   * pass element: a branch current flows from a to b (like a voltage source between them) but the
   * constraint row holds Vcp − Vcn = volts instead (a regulator: the ADJ pin draws no current).
   */
  regulate(a: number, b: number, cp: number, cn: number, volts: number): number {
    const k = this.V(a, b, 0);
    if (k < 0) return k;
    const row = this.n + k, A = this.node(a)!, B = this.node(b)!, CP = this.node(cp), CN = this.node(cn);
    if (!CP || !CN || CP.kind === 'out' || CN.kind === 'out') return k;
    // undo the a − b constraint, then write cp − cn = volts
    this.add(row, A, -1); this.add(row, B, 1);
    this.rhs[row] = volts;
    this.add(row, CP, 1); this.add(row, CN, -1);
    return k;
  }

  // ------------------------------------------------------------ solve
  /**
   * fixed: net root -> volts for hard-driven nets. weak: pull-ups. Returns the roots that were solved.
   * Floating sub-circuits (no fixed net, no pull-up, no voltage source) stay out of the solve.
   */
  static run(find: (pin: number) => number, devs: AnalogDev[], fixed: (root: number) => number | undefined,
    weak: WeakSource[], dt: number, maxIter = 60): Mna {
    let m = new Mna(find);
    for (let it = 0; it < maxIter; it++) {
      m = new Mna(find);
      m.dt = dt;
      m.build(devs, fixed, weak);
      m.solveLinear();
      let changed = false;
      for (const d of devs) if (d.update?.(m, false)) changed = true;
      // only once nothing else switches: let parts that merely carry no current turn off (a diode on a
      // dangling branch). Doing both at once makes bridges and other multi-diode loops oscillate.
      if (!changed) for (const d of devs) if (d.update?.(m, true)) changed = true;
      if (!changed) break;
    }
    return m;
  }

  /** the roots solved here (not fixed) with their voltages */
  solved(): [number, number][] {
    const out: [number, number][] = [];
    // 1 µV resolution hides the tiny residue of GMIN (an ideal 50 % divider reads exactly half)
    for (const [r, n] of this.nodeOf) if (n.kind === 'var') out.push([r, Math.round(this.x[n.idx] * 1e6) / 1e6]);
    for (const r of this.virt) out.push([r, 0]);
    return out;
  }
  private virt = new Set<number>();
  /** component id per root, to carry PWM information from a source to the nets it feeds */
  comp = new Map<number, number>();

  private build(devs: AnalogDev[], fixed: (root: number) => number | undefined, weak: WeakSource[]) {
    // connectivity of the analog network in the devices' current state
    const parent = new Map<number, number>();
    const f = (r: number): number => { let x = r; while (parent.get(x)! !== x) x = parent.get(x)!; let y = r; while (parent.get(y)! !== x) { const n = parent.get(y)!; parent.set(y, x); y = n; } return x; };
    const touch = (r: number) => { if (!parent.has(r)) parent.set(r, r); };
    const join = (a: number, b: number) => { touch(a); touch(b); const ra = f(a), rb = f(b); if (ra !== rb) parent.set(ra, rb); };
    const vsrc: [number, number][] = [];
    for (const d of devs) for (const [a, b, src] of d.edges()) {
      const ra = this.find(a), rb = this.find(b);
      join(ra, rb);
      if (src) vsrc.push([ra, rb]);
    }
    for (const w of weak) touch(this.find(w.pin));
    for (const d of devs) for (const p of d.pins ?? []) touch(this.find(p));
    const ref = new Set<number>();
    for (const r of parent.keys()) if (fixed(r) !== undefined) ref.add(f(r));
    for (const w of weak) ref.add(f(this.find(w.pin)));
    // a floating circuit powered by its own battery / generator: its − terminal is the 0 V reference
    const virt = new Map<number, number>();
    for (const [, neg] of vsrc) { const c = f(neg); if (!ref.has(c)) { ref.add(c); virt.set(neg, 0); this.virt.add(neg); } }

    for (const r of parent.keys()) {
      const c = f(r);
      this.comp.set(r, c);
      const fv = fixed(r) ?? virt.get(r);
      if (fv !== undefined) this.nodeOf.set(r, { kind: 'fixed', idx: -1, v: fv });
      else if (ref.has(c)) this.nodeOf.set(r, { kind: 'var', idx: this.n++, v: 0 });
      else this.nodeOf.set(r, { kind: 'out', idx: -1, v: NaN });
    }
    this.rhs = new Array(this.n).fill(0);
    for (let i = 0; i < this.n; i++) { this.rows.push(i); this.cols.push(i); this.vals.push(GMIN); }
    for (const w of weak) { const n = this.node(w.pin); if (n?.kind === 'var') { const g = 1 / w.r; this.add(n, n, g); this.rhs[n.idx] += g * w.v; } }
    for (const d of devs) d.stamp(this);
  }

  private solveLinear() {
    const dim = this.n + this.nb;
    while (this.rhs.length < dim) this.rhs.push(0);
    if (!dim) { this.x = new Float64Array(0); return; }
    const A = new Float64Array(dim * dim);
    for (let i = 0; i < this.rows.length; i++) A[this.rows[i] * dim + this.cols[i]] += this.vals[i];
    const b = Float64Array.from(this.rhs.slice(0, dim));
    // Gaussian elimination with partial pivoting
    for (let k = 0; k < dim; k++) {
      let p = k, best = Math.abs(A[k * dim + k]);
      for (let i = k + 1; i < dim; i++) { const v = Math.abs(A[i * dim + k]); if (v > best) { best = v; p = i; } }
      if (best < 1e-30) continue;
      if (p !== k) {
        for (let j = k; j < dim; j++) { const t = A[k * dim + j]; A[k * dim + j] = A[p * dim + j]; A[p * dim + j] = t; }
        const t = b[k]; b[k] = b[p]; b[p] = t;
      }
      const piv = A[k * dim + k];
      for (let i = k + 1; i < dim; i++) {
        const fct = A[i * dim + k] / piv;
        if (fct === 0) continue;
        for (let j = k; j < dim; j++) A[i * dim + j] -= fct * A[k * dim + j];
        b[i] -= fct * b[k];
      }
    }
    const x = new Float64Array(dim);
    for (let i = dim - 1; i >= 0; i--) {
      let s = b[i];
      for (let j = i + 1; j < dim; j++) s -= A[i * dim + j] * x[j];
      const d = A[i * dim + i];
      x[i] = Math.abs(d) < 1e-30 ? 0 : s / d;
    }
    this.x = x;
  }
}

// ======================================================================= standard devices
/** linear resistor; ohms is read on every stamp so it can change (pot, LDR, thermistor) */
export function resistor(a: number, b: number, ohms: () => number): AnalogDev & { i(m: Mna): number } {
  const R = () => Math.max(1e-3, ohms());
  return {
    edges: () => [[a, b]],
    stamp: m => m.G(a, b, 1 / R()),
    i: m => (m.v(a) - m.v(b)) / R(),
  };
}

/**
 * Piecewise-linear diode: off (open) or on (vf in series with ron).
 * zener > 0 adds reverse breakdown at that voltage.
 */
export function diode(a: number, k: number, vf: number, ron: number, zener = 0) {
  // 1 forward, 0 off, -1 reverse breakdown. It starts "on" and switches off when (almost) no current flows.
  const st = { s: 1 as -1 | 0 | 1 };
  const dev = {
    st,
    pins: [a, k],
    edges: (): [number, number][] => (st.s !== 0 ? [[a, k]] : []),
    stamp(m: Mna) {
      if (st.s === 1) m.GV(a, k, 1 / ron, vf);
      else if (st.s === -1) m.GV(k, a, 1 / ron, zener);
    },
    /** current anode → cathode (negative in breakdown) */
    i(m: Mna) {
      if (st.s === 1) return (m.v(a) - m.v(k) - vf) / ron;
      if (st.s === -1) return -(m.v(k) - m.v(a) - zener) / ron;
      return 0;
    },
    update(m: Mna, lazy = false) {
      const va = m.v(a), vk = m.v(k);
      if (Number.isNaN(va) || Number.isNaN(vk)) return false;
      let s = st.s;
      if (st.s === 1) { if (dev.i(m) < (lazy ? 1e-9 : -1e-9)) s = 0; }
      else if (st.s === -1) { if (dev.i(m) > (lazy ? -1e-9 : 1e-9)) s = 0; }
      else if (va - vk > vf + 1e-9) s = 1;
      else if (zener > 0 && vk - va > zener + 1e-9) s = -1;
      if (s === st.s) return false;
      st.s = s; return true;
    },
  };
  return dev;
}

/**
 * Bipolar transistor (or optocoupler output): a control junction (p→n, vbe) whose current, times beta, flows c→e.
 * States: cut off / active (current source) / saturated (vce(sat) in series with a small resistance).
 * pnp = true mirrors the directions (control e→b, current e→c).
 */
export function bjt(p: number, n: number, c: number, e: number, beta: () => number, opts: { vbe?: number; rbe?: number; vsat?: number; rsat?: number; pnp?: boolean } = {}) {
  const vbe = opts.vbe ?? 0.65, rbe = opts.rbe ?? 10, vsat = opts.vsat ?? 0.15, rsat = opts.rsat ?? 0.5, pnp = !!opts.pnp;
  const st = { be: true, ce: 2 as 0 | 1 | 2 };        // ce: 0 off, 1 active, 2 saturated
  // for a PNP swap terminals so the maths is the NPN one
  const [P, N, C, E] = pnp ? [n, p, e, c] : [p, n, c, e];
  const ib = (m: Mna) => (st.be ? (m.v(P) - m.v(N) - vbe) / rbe : 0);
  const ic = (m: Mna) => (st.ce === 2 ? (m.v(C) - m.v(E) - vsat) / rsat : st.ce === 1 ? beta() * ib(m) : 0);
  return {
    st,
    on: () => st.be && st.ce !== 0,
    ib, ic,
    pins: [P, N, C, E],
    edges(): [number, number][] {
      const out: [number, number][] = [];
      if (st.be) out.push([P, N]);
      if (st.be && st.ce === 2) out.push([C, E]);
      return out;
    },
    stamp(m: Mna) {
      if (!st.be) return;
      m.GV(P, N, 1 / rbe, vbe);
      if (st.ce === 2) m.GV(C, E, 1 / rsat, vsat);
      else if (st.ce === 1 && m.known(C) && m.known(E)) m.VCCS(C, E, P, N, beta() / rbe, vbe);
    },
    update(m: Mna) {
      const before = `${st.be}${st.ce}`;
      const vp = m.v(P), vn = m.v(N);
      if (Number.isNaN(vp) || Number.isNaN(vn)) return false;
      if (st.be) { if (ib(m) < 1e-9) st.be = false; }
      else if (vp - vn > vbe + 1e-9) st.be = true;
      if (!st.be) st.ce = 0;
      else {
        const vc = m.v(C), ve = m.v(E);
        if (Number.isNaN(vc) || Number.isNaN(ve)) st.ce = 2;           // nothing on the collector: no collector current
        else if (st.ce === 0) st.ce = 2;
        else if (st.ce === 1 && vc - ve < vsat) st.ce = 2;
        else if (st.ce === 2 && ic(m) > beta() * ib(m) + 1e-9) st.ce = 1;
      }
      return before !== `${st.be}${st.ce}`;
    },
  };
}

/** capacitor (backward Euler). vPrev is the voltage at the last committed step. */
export function capacitor(a: number, b: number, farads: () => number, st: { v: number }) {
  return {
    edges: (): [number, number][] => [[a, b]],
    stamp(m: Mna) { const g = Math.max(1e-15, farads()) / m.dt; m.GV(a, b, g, st.v); },
    i(m: Mna) { return (Math.max(1e-15, farads()) / m.dt) * (m.v(a) - m.v(b) - st.v); },
  };
}

/** inductor (backward Euler) with a small series resistance folded into the step conductance */
export function inductor(a: number, b: number, henry: () => number, st: { i: number }) {
  const g = (m: Mna) => m.dt / Math.max(1e-12, henry());
  return {
    edges: (): [number, number][] => [[a, b]],
    stamp(m: Mna) { m.G(a, b, g(m)); m.I(a, b, st.i); },
    i(m: Mna) { return st.i + g(m) * (m.v(a) - m.v(b)); },
  };
}

/** ideal voltage source a(+) b(−) */
export function vsource(a: number, b: number, volts: () => number, active: () => boolean = () => true) {
  let k = -1;
  return {
    edges: (): [number, number, boolean?][] => (active() ? [[a, b, true]] : []),
    stamp(m: Mna) { k = active() ? m.V(a, b, volts()) : -1; },
    /** current delivered out of the + terminal */
    i(m: Mna) { return k >= 0 ? -m.branch(k) : 0; },
  };
}

/** ideal current source pushing amps from a to b through itself (out of b into the circuit) */
export function isource(a: number, b: number, amps: () => number) {
  return {
    edges: (): [number, number][] => [],
    stamp(m: Mna) { if (m.known(a) && m.known(b)) m.I(a, b, amps()); },
  };
}
