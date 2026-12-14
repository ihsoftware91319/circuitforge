import { PARTS } from './parts';
import { pinDir, pinKey, pinWorld, routeWire, snap, type PinRef, type Project, type Pt, type Wire } from './model';

/** id-maker shared with the store's style: short random ids */
const rid = (p: string) => `${p}${Math.random().toString(36).slice(2, 9)}`;

/** route of a wire in world space (pins, stubs, bends), as drawn on the canvas */
export function wireRoute(project: Project, w: Wire): Pt[] | null {
  const end = (r: PinRef) => {
    const part = project.parts.find(p => p.id === r.part); if (!part) return null;
    const def = PARTS[part.type], pin = def?.pins.find(q => q.id === r.pin); if (!pin) return null;
    return { pt: pinWorld(part, def, pin), dir: pinDir(def, pin, part.rot) };
  };
  const a = end(w.a), b = end(w.b);
  if (!a || !b) return null;
  return routeWire(a.pt, a.dir, b.pt, b.dir, w.via);
}

/** nearest point on a polyline, snapped to the grid along the segment it lies on */
export function nearestOnRoute(pts: Pt[], at: Pt): { pt: Pt; seg: number; dist: number } {
  let best = { pt: pts[0], seg: 0, dist: Infinity };
  for (let i = 0; i < pts.length - 1; i++) {
    const p = pts[i], q = pts[i + 1];
    const dx = q.x - p.x, dy = q.y - p.y, L = dx * dx + dy * dy;
    const t = L ? Math.max(0, Math.min(1, ((at.x - p.x) * dx + (at.y - p.y) * dy) / L)) : 0;
    let c = { x: p.x + t * dx, y: p.y + t * dy };
    // the router makes horizontal / vertical segments: snap along the segment, stay on it
    if (dy === 0) c = { x: Math.max(Math.min(p.x, q.x), Math.min(Math.max(p.x, q.x), snap(c.x))), y: p.y };
    else if (dx === 0) c = { x: p.x, y: Math.max(Math.min(p.y, q.y), Math.min(Math.max(p.y, q.y), snap(c.y))) };
    const d = Math.hypot(c.x - at.x, c.y - at.y);
    if (d < best.dist) best = { pt: c, seg: i, dist: d };
  }
  return best;
}

/**
 * Put a junction dot on a wire at (about) `at`: the wire becomes two wires meeting at the dot, keeping its
 * shape. Returns the new project and the junction's pin, to which more wires can connect.
 */
export function splitWire(project: Project, wireId: string, at: Pt): { project: Project; junction: PinRef } | null {
  const w = project.wires.find(x => x.id === wireId);
  if (!w) return null;
  const pts = wireRoute(project, w);
  if (!pts || pts.length < 2) return null;
  const { pt, seg } = nearestOnRoute(pts, at);
  // an existing junction at that very spot is reused
  for (const end of [w.a, w.b]) {
    const part = project.parts.find(p => p.id === end.part);
    if (part?.type === 'junction' && part.x + 10 === pt.x && part.y + 10 === pt.y) return { project, junction: end };
  }
  const jid = rid('j');
  const def = PARTS.junction;
  let n = 0;
  for (const p of project.parts) if (p.type === 'junction') n = Math.max(n, parseInt(p.ref.slice(def.prefix.length)) || 0);
  const junction: PinRef = { part: jid, pin: 'j' };
  // bends of the original route on each side of the split point become the new wires' waypoints
  const before = pts.slice(1, seg + 1).filter(p => !(p.x === pt.x && p.y === pt.y));
  const after = pts.slice(seg + 1, pts.length - 1).filter(p => !(p.x === pt.x && p.y === pt.y));
  const w1: Wire = { id: rid('w'), a: w.a, b: junction, ...(before.length ? { via: before } : {}) };
  const w2: Wire = { id: rid('w'), a: junction, b: w.b, ...(after.length ? { via: after } : {}) };
  return {
    project: {
      ...project,
      parts: [...project.parts, { id: jid, type: 'junction', ref: `${def.prefix}${n + 1}`, x: pt.x - 10, y: pt.y - 10, rot: 0, props: {} }],
      wires: project.wires.flatMap(x => (x.id === wireId ? [w1, w2] : [x])),
    },
    junction,
  };
}

/**
 * Tidy up after wires were removed: a junction with no wires disappears, and one left joining exactly two wires
 * is dissolved back into a single wire.
 */
export function pruneJunctions(project: Project): Project {
  let p = project;
  for (const j of project.parts.filter(x => x.type === 'junction')) {
    const ws = p.wires.filter(w => w.a.part === j.id || w.b.part === j.id);
    if (ws.length === 0) p = { ...p, parts: p.parts.filter(x => x.id !== j.id) };
    else if (ws.length === 2) {
      const far = (w: Wire) => (w.a.part === j.id ? w.b : w.a);
      const [w1, w2] = ws, A = far(w1), B = far(w2);
      if (pinKey(A) === pinKey(B)) continue;
      const r1 = wireRoute(p, w1), r2 = wireRoute(p, w2);
      // keep the drawn shape: route A -> junction -> B as waypoints
      const path1 = r1 ? (w1.a.part === j.id ? [...r1].reverse() : r1) : [];
      const path2 = r2 ? (w2.a.part === j.id ? r2 : [...r2].reverse()) : [];
      const via = [...path1.slice(1), ...path2.slice(1, -1)];
      const merged: Wire = { id: w1.id, a: A, b: B, ...(via.length ? { via } : {}) };
      p = { ...p, parts: p.parts.filter(x => x.id !== j.id), wires: [...p.wires.filter(w => w !== w1 && w !== w2), merged] };
    }
  }
  return p;
}
