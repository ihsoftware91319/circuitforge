// Breadboard connectivity: strips inside a board, and parts plugged into its holes.
import { PARTS } from './parts';
import { pinWorld, snap, type PartInst, type PinRef, type Project, type Pt, type Rot } from './model';

/** hole pitch in canvas units (0.1"), the same as the pin pitch of the DIP chips and modules in the library */
export const PITCH = 20;

const at = (p: Pt) => `${Math.round(p.x)},${Math.round(p.y)}`;
const ref = (part: string, pin: string): PinRef => ({ part, pin });

/** [part pin, hole] for every pin of an ordinary part that sits exactly in a hole of a breadboard */
export function plugLinks(project: Project): [PinRef, PinRef][] {
  const boards = project.parts.filter(p => PARTS[p.type]?.holes);
  if (!boards.length) return [];
  const holes = new Map<string, PinRef>();
  for (const b of boards) {
    const d = PARTS[b.type];
    for (const pn of d.pins) holes.set(at(pinWorld(b, d, pn)), ref(b.id, pn.id));
  }
  const out: [PinRef, PinRef][] = [];
  for (const p of project.parts) {
    const d = PARTS[p.type];
    if (!d || d.holes) continue;
    for (const pn of d.pins) {
      const h = holes.get(at(pinWorld(p, d, pn)));
      if (h) out.push([ref(p.id, pn.id), h]);
    }
  }
  return out;
}

/** holes that share a strip or rail inside the same board (chained pairs) */
export function stripLinks(project: Project): [PinRef, PinRef][] {
  const out: [PinRef, PinRef][] = [];
  for (const p of project.parts) {
    const d = PARTS[p.type];
    if (!d?.holes) continue;
    const last = new Map<string, string>();
    for (const pn of d.pins) {
      if (!pn.net) continue;
      const prev = last.get(pn.net);
      if (prev) out.push([ref(p.id, prev), ref(p.id, pn.id)]);
      last.set(pn.net, pn.id);
    }
  }
  return out;
}

/** everything that is connected without a wire */
export const staticLinks = (project: Project): [PinRef, PinRef][] => [...stripLinks(project), ...plugLinks(project)];

/** ids of the parts plugged into a board (they travel with it when it is dragged) */
export function pluggedInto(project: Project, boardId: string): string[] {
  const ids = new Set<string>();
  for (const [a, h] of plugLinks(project)) if (h.part === boardId) ids.add(a.part);
  return [...ids];
}

/**
 * Parts with two pins in the same strip are shorted out (a resistor lying along a column, an LED standing up in one).
 * Returns [part id, pin A name, pin B name, strip label] for the first such pair of each part.
 */
export function shortedInStrip(project: Project): { part: string; a: string; b: string }[] {
  const strip = new Map<string, string>(); // "board.pin" -> "board.net"
  for (const p of project.parts) {
    const d = PARTS[p.type];
    if (d?.holes) for (const pn of d.pins) if (pn.net) strip.set(`${p.id}.${pn.id}`, `${p.id}.${pn.net}`);
  }
  const per = new Map<string, { net: string; pin: string }[]>();
  for (const [a, h] of plugLinks(project)) {
    const net = strip.get(`${h.part}.${h.pin}`);
    if (!net) continue;
    (per.get(a.part) ?? per.set(a.part, []).get(a.part)!).push({ net, pin: a.pin });
  }
  const out: { part: string; a: string; b: string }[] = [];
  for (const [part, list] of per) {
    const seen = new Map<string, string>();
    for (const { net, pin } of list) {
      if (seen.has(net)) { out.push({ part, a: seen.get(net)!, b: pin }); break; }
      seen.set(net, pin);
    }
  }
  return out;
}

/**
 * Parts are placed on a 10-unit grid but holes are 20 apart, so half of all positions miss the holes.
 * Given where a part is about to land, nudge it (by at most one grid step) so its pins fall into the nearest holes.
 */
export function magnet(project: Project, type: string, rot: Rot, x: number, y: number): Pt {
  const def = PARTS[type];
  const boards = project.parts.filter(p => PARTS[p.type]?.holes);
  x = snap(x); y = snap(y);
  if (!def || def.holes || !boards.length) return { x, y };
  const holes: Pt[] = [];
  for (const b of boards) {
    const d = PARTS[b.type];
    for (const pn of d.pins) holes.push(pinWorld(b, d, pn));
  }
  const probe: PartInst = { id: '', type, ref: '', x, y, rot, props: {} };
  let best: Pt | null = null, bd = 14;
  for (const pn of def.pins) {
    const w = pinWorld(probe, def, pn);
    for (const h of holes) {
      const d = Math.hypot(h.x - w.x, h.y - w.y);
      if (d < bd) { bd = d; best = { x: h.x - w.x, y: h.y - w.y }; }
    }
  }
  return best && Math.abs(best.x) <= 10 && Math.abs(best.y) <= 10 ? { x: x + best.x, y: y + best.y } : { x, y };
}
