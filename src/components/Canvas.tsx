import { useEffect, useMemo, useRef, useState } from 'react';
import { PARTS } from '../parts';
import { buildNets } from '../netlist';
import { magnet, pluggedInto } from '../breadboard';
import { pinDir, pinKey, pinWorld, partBox, routeWire, snap, toLocal, type Dir, type PartLive, type PinRef, type Pt } from '../model';
import { useStore } from '../store';
import { press, useLive } from '../sim/runtime';

interface PinGeo { ref: PinRef; key: string; pt: Pt; dir: Dir; name: string; partRef: string; fine: boolean }

export function Canvas() {
  const project = useStore(s => s.project);
  const selection = useStore(s => s.selection);
  const view = useStore(s => s.view);
  const { select, setView, setCanvasSize, movePart, moveParts, checkpoint, addWire, addPart, setProps, joinWire } = useStore.getState();
  const status = useLive(s => s.status);
  const snapShot = useLive(s => s.snap);
  const pressed = useLive(s => s.pressed);

  const svgRef = useRef<SVGSVGElement>(null);
  const [wiring, setWiring] = useState<{ from: PinRef; at: Pt; via: Pt[] } | null>(null);
  const [hoverNet, setHoverNet] = useState<string | null>(null);
  const [hoverPin, setHoverPin] = useState<string | null>(null);
  const viewRef = useRef(view); viewRef.current = view;
  const coarse = useMemo(() => typeof matchMedia !== 'undefined' && matchMedia('(pointer: coarse)').matches, []);
  // ---- touch: two-finger pinch zoom / pan
  const touches = useRef(new Map<number, { x: number; y: number }>());
  const pinch = useRef<{ d0: number; m0: Pt; v0: { x: number; y: number; k: number } } | null>(null);
  useEffect(() => {
    const geom = () => { const [a, b] = [...touches.current.values()]; return { d: Math.hypot(a.x - b.x, a.y - b.y), m: { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 } }; };
    const move = (e: PointerEvent) => {
      if (!touches.current.has(e.pointerId)) return;
      touches.current.set(e.pointerId, { x: e.clientX, y: e.clientY });
      const p = pinch.current;
      if (!p || touches.current.size < 2) return;
      const r = svgRef.current!.getBoundingClientRect(), { d, m } = geom();
      const k = Math.max(0.25, Math.min(3, p.v0.k * (d / Math.max(1, p.d0))));
      const wx = (p.m0.x - r.left - p.v0.x) / p.v0.k, wy = (p.m0.y - r.top - p.v0.y) / p.v0.k;
      setView({ k, x: m.x - r.left - wx * k, y: m.y - r.top - wy * k });
    };
    const up = (e: PointerEvent) => { touches.current.delete(e.pointerId); if (touches.current.size < 2) pinch.current = null; };
    window.addEventListener('pointermove', move); window.addEventListener('pointerup', up); window.addEventListener('pointercancel', up);
    return () => { window.removeEventListener('pointermove', move); window.removeEventListener('pointerup', up); window.removeEventListener('pointercancel', up); };
  }, []);
  const onAnyDown = (e: React.PointerEvent) => {
    if (e.pointerType !== 'touch') return;
    touches.current.set(e.pointerId, { x: e.clientX, y: e.clientY });
    if (touches.current.size === 2) {
      const [a, b] = [...touches.current.values()];
      pinch.current = { d0: Math.hypot(a.x - b.x, a.y - b.y), m0: { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 }, v0: { ...viewRef.current } };
      setWiring(null);
    }
  };
  const running = status !== 'stopped';

  useEffect(() => {
    const k = (e: KeyboardEvent) => { if (e.key === 'Escape') setWiring(null); };
    window.addEventListener('keydown', k);
    return () => window.removeEventListener('keydown', k);
  }, []);

  const { netOf } = useMemo(() => buildNets(project), [project]);

  /** breadboards go underneath everything else, so parts sit on top of them and win clicks on their own pins */
  const ordered = useMemo(() => [...project.parts].sort((a, b) => Number(!!PARTS[b.type].holes) - Number(!!PARTS[a.type].holes)), [project.parts]);

  const geo = useMemo(() => {
    const m = new Map<string, PinGeo>();
    for (const p of ordered) {
      const def = PARTS[p.type];
      for (const pn of def.pins) {
        const key = `${p.id}.${pn.id}`;
        m.set(key, { ref: { part: p.id, pin: pn.id }, key, pt: pinWorld(p, def, pn), dir: pinDir(def, pn, p.rot), name: pn.name, partRef: p.ref, fine: !!def.holes });
      }
    }
    return m;
  }, [ordered]);

  // ---- size observer
  useEffect(() => {
    const el = svgRef.current!;
    const ro = new ResizeObserver(() => setCanvasSize(el.clientWidth, el.clientHeight));
    ro.observe(el); setCanvasSize(el.clientWidth, el.clientHeight);
    return () => ro.disconnect();
  }, []);

  // ---- wheel zoom (non-passive)
  useEffect(() => {
    const el = svgRef.current!;
    const onWheel = (e: WheelEvent) => {
      e.preventDefault();
      const v = viewRef.current, r = el.getBoundingClientRect();
      const mx = e.clientX - r.left, my = e.clientY - r.top;
      const k = Math.max(0.25, Math.min(3, v.k * Math.exp(-e.deltaY * 0.0015)));
      setView({ k, x: mx - ((mx - v.x) / v.k) * k, y: my - ((my - v.y) / v.k) * k });
    };
    el.addEventListener('wheel', onWheel, { passive: false });
    return () => el.removeEventListener('wheel', onWheel);
  }, []);

  const toWorld = (e: { clientX: number; clientY: number }): Pt => {
    const r = svgRef.current!.getBoundingClientRect(), v = viewRef.current;
    return { x: (e.clientX - r.left - v.x) / v.k, y: (e.clientY - r.top - v.y) / v.k };
  };

  const track = (onMove: (e: PointerEvent) => void, onUp?: (e: PointerEvent) => void) => {
    const up = (e: PointerEvent) => { window.removeEventListener('pointermove', guarded); window.removeEventListener('pointercancel', up); window.removeEventListener('pointerup', up); onUp?.(e); };
    const guarded = (e: PointerEvent) => { if (!pinch.current) onMove(e); };   // a second finger turns any drag into a pinch
    window.addEventListener('pointermove', guarded);
    window.addEventListener('pointerup', up);
    window.addEventListener('pointercancel', up);
  };

  const onBgDown = (e: React.PointerEvent) => {
    if (pinch.current) return;
    if (wiring) { const w = toWorld(e); setWiring({ ...wiring, via: [...wiring.via, { x: snap(w.x), y: snap(w.y) }] }); return; }
    select(null);
    const sx = e.clientX, sy = e.clientY, v0 = { ...viewRef.current };
    track(ev => setView({ ...v0, x: v0.x + ev.clientX - sx, y: v0.y + ev.clientY - sy }));
  };

  const onPartDown = (e: React.PointerEvent, id: string) => {
    e.stopPropagation();
    if (wiring || pinch.current) return;
    const p = project.parts.find(q => q.id === id)!;
    const def = PARTS[p.type];
    if (running && def.input) {
      const hit = def.input(toLocal(p, def, toWorld(e)), p.props);
      if (hit?.momentary) { const sub = hit.momentary; press(id, sub, true); track(() => {}, () => press(id, sub, false)); return; }
      if (hit?.toggle) { setProps(id, hit.toggle, false); return; }
    }
    select({ kind: 'part', id });
    const w0 = toWorld(e), ox = p.x - w0.x, oy = p.y - w0.y;
    // a breadboard carries the parts plugged into it
    const carried = def.holes ? pluggedInto(project, id).map(pid => { const q = project.parts.find(x => x.id === pid)!; return { id: pid, dx: q.x - p.x, dy: q.y - p.y }; }) : [];
    let started = false;
    track(ev => {
      const w = toWorld(ev);
      if (!started) { started = true; checkpoint(); }
      // parts dropped near a breadboard snap their pins into the holes
      const t = def.holes ? { x: snap(w.x + ox), y: snap(w.y + oy) } : magnet(useStore.getState().project, p.type, p.rot, w.x + ox, w.y + oy);
      if (carried.length) moveParts([{ id, x: t.x, y: t.y }, ...carried.map(c => ({ id: c.id, x: t.x + c.dx, y: t.y + c.dy }))]);
      else movePart(id, t.x, t.y);
    });
  };

  const onPinDown = (e: React.PointerEvent, g: PinGeo) => {
    e.stopPropagation();
    if (pinch.current) return;
    if (wiring) {
      if (wiring.from.part !== g.ref.part || wiring.from.pin !== g.ref.pin) addWire(wiring.from, g.ref, wiring.via);
      setWiring(null);
    } else {
      setWiring({ from: g.ref, at: g.pt, via: [] });
    }
  };
  const onPinUp = (e: React.PointerEvent, g: PinGeo) => {
    if (wiring && (wiring.from.part !== g.ref.part || wiring.from.pin !== g.ref.pin)) { e.stopPropagation(); addWire(wiring.from, g.ref, wiring.via); setWiring(null); }
  };

  // ---- wires connect to wires: a junction dot is placed where they meet
  const onWireDown = (e: React.PointerEvent, wireId: string) => {
    e.stopPropagation();
    if (pinch.current) return;
    const at = toWorld(e);
    if (wiring) {
      // finishing a wire on another wire joins them there
      if (joinWire(wireId, at, wiring.from, wiring.via)) setWiring(null);
      return;
    }
    // a click selects the wire; dragging out of it starts a new wire from that point
    const sx = e.clientX, sy = e.clientY;
    let started = false;
    track(ev => {
      if (started || Math.hypot(ev.clientX - sx, ev.clientY - sy) < 6) return;
      started = true;
      const j = joinWire(wireId, at);
      if (j) setWiring({ from: j, at: toWorld(ev), via: [] });
    }, () => { if (!started) select({ kind: 'wire', id: wireId }); });
  };
  const onWireUp = (e: React.PointerEvent, wireId: string, ends: string[]) => {
    // releasing a drag on a wire (not the one it started from) connects there
    if (!wiring || ends.includes(wiring.from.part)) return;
    e.stopPropagation();
    if (joinWire(wireId, toWorld(e), wiring.from, wiring.via)) setWiring(null);
  };

  const onDrop = (e: React.DragEvent) => {
    const type = e.dataTransfer.getData('application/x-part');
    if (!type || !PARTS[type]) return;
    e.preventDefault();
    const w = toWorld(e), def = PARTS[type];
    const t = magnet(project, type, 0, w.x - def.w / 2, w.y - def.h / 2);
    addPart(type, t.x, t.y);
  };

  // ---- wire geometry
  const wirePaths = project.wires.map(w => {
    const a = geo.get(pinKey(w.a)), b = geo.get(pinKey(w.b));
    if (!a || !b) return null;
    const pts = routeWire(a.pt, a.dir, b.pt, b.dir, w.via);
    const net = netOf.get(pinKey(w.a));
    const v = snapShot ? (snapShot.volts[pinKey(w.a)] ?? snapShot.volts[pinKey(w.b)] ?? null) : undefined;
    return { w, pts, net, v };
  });

  const wireColor = (v: number | null | undefined, hl: boolean) => {
    if (hl) return 'var(--accent)';
    if (v === undefined || !running) return 'var(--wire)';
    if (v === null) return 'var(--wire-float)';
    return v >= 2.5 ? 'var(--wire-high)' : 'var(--wire-low)';
  };

  const gridStep = (view.k < 0.6 ? 20 : 10) * view.k;

  return (
    <svg
      ref={svgRef}
      className={`canvas${wiring ? ' wiring' : ''}`}
      onPointerDownCapture={onAnyDown}
      onPointerDown={onBgDown}
      onPointerMove={e => { if (wiring) setWiring({ ...wiring, at: toWorld(e) }); }}
      onDragOver={e => e.preventDefault()}
      onDrop={onDrop}
    >
      <defs>
        <pattern id="grid" width={gridStep} height={gridStep} patternUnits="userSpaceOnUse" x={view.x} y={view.y}>
          <circle cx={0} cy={0} r={0.9} fill="var(--grid)" />
        </pattern>
      </defs>
      <rect width="100%" height="100%" fill="url(#grid)" />
      <g transform={`translate(${view.x} ${view.y}) scale(${view.k})`}>
        {/* parts */}
        {ordered.map(p => {
          const def = PARTS[p.type];
          const box = partBox(p, def);
          const sel = selection?.kind === 'part' && selection.id === p.id;
          const held = Object.keys(pressed).filter(k => pressed[k] && k.startsWith(`${p.id}:`)).map(k => k.slice(p.id.length + 1));
          const live: PartLive = { ...(snapShot?.parts[p.id] ?? {}), pressed: held.includes('btn'), pressedKeys: held };
          const interactive = running && !!def.input;
          return (
            <g key={p.id} onPointerDown={e => onPartDown(e, p.id)} style={{ cursor: interactive ? 'pointer' : 'move' }}>
              <g transform={`translate(${p.x} ${p.y}) rotate(${p.rot} ${def.w / 2} ${def.h / 2})`}>
                <rect x={-6} y={-6} width={def.w + 12} height={def.h + 12} fill="transparent" />
                {def.draw({ props: p.props, live, w: def.w, h: def.h, pins: def.pins, rot: p.rot })}
              </g>
              {sel && <rect x={box.x - 6} y={box.y - 6} width={box.w + 12} height={box.h + 12} rx={6} className="selbox" />}
              {(() => {
                const dirs = def.pins.map(pn => pinDir(def, pn, p.rot)), tall = dirs.includes('up') || dirs.includes('down'), val = def.label?.(p.props);
                return tall ? (
                  <g pointerEvents="none">
                    {!def.hideRef && <text x={box.x + box.w + 9} y={box.cy - (val ? 3 : -3)} className="reflabel">{p.ref}</text>}
                    {val && <text x={box.x + box.w + 9} y={def.hideRef ? box.cy + 3 : box.cy + 9} className="vallabel">{val}</text>}
                  </g>
                ) : (
                  <g pointerEvents="none">
                    {!def.hideRef && <text x={box.cx} y={box.y - 8} textAnchor="middle" className="reflabel">{p.ref}</text>}
                    {val && <text x={box.cx} y={box.y + box.h + 13} textAnchor="middle" className="vallabel">{val}</text>}
                    {!def.sim && <text x={box.cx} y={box.y + box.h + 15} textAnchor="middle" className="nosim">visual only</text>}
                  </g>
                );
              })()}
            </g>
          );
        })}

        {/* wires */}
        {wirePaths.map(wp => {
          if (!wp) return null;
          const d = wp.pts.map((q, i) => `${i ? 'L' : 'M'}${q.x} ${q.y}`).join(' ');
          const sel = selection?.kind === 'wire' && selection.id === wp.w.id;
          const hl = hoverNet !== null && wp.net === hoverNet;
          return (
            <g key={wp.w.id} className="wiregrp" onPointerDown={e => onWireDown(e, wp.w.id)} onPointerUp={e => onWireUp(e, wp.w.id, [wp.w.a.part, wp.w.b.part])} style={{ cursor: wiring ? 'crosshair' : 'pointer' }}>
              <path d={d} className="wire-hit" />
              {sel && <path d={d} className="wire-sel" />}
              <path d={d} className="wire" style={{ stroke: wireColor(wp.v, hl) }} />
            </g>
          );
        })}

        {/* wire being drawn */}
        {wiring && (() => {
          const a = geo.get(pinKey(wiring.from));
          if (!a) return null;
          const pts = routeWire(a.pt, a.dir, { x: snap(wiring.at.x), y: snap(wiring.at.y) }, null, wiring.via);
          return <path d={pts.map((q, i) => `${i ? 'L' : 'M'}${q.x} ${q.y}`).join(' ')} className="wire preview" />;
        })()}

        {/* pins */}
        {[...geo.values()].map(g => {
          const connected = project.wires.some(w => pinKey(w.a) === g.key || pinKey(w.b) === g.key);
          const v = snapShot?.volts[g.key];
          const hot = hoverNet !== null && netOf.get(g.key) === hoverNet;
          return (
            <g key={g.key}
              onPointerDown={e => onPinDown(e, g)} onPointerUp={e => onPinUp(e, g)}
              onPointerEnter={() => { setHoverNet(netOf.get(g.key) ?? null); setHoverPin(g.key); }}
              onPointerLeave={() => { setHoverNet(null); setHoverPin(null); }}
              style={{ cursor: 'crosshair' }}>
              <circle cx={g.pt.x} cy={g.pt.y} r={g.fine ? (coarse ? 9 : 6.5) : coarse ? 11 : 8} fill="transparent" />
              {(!g.fine || connected || hot) && <circle cx={g.pt.x} cy={g.pt.y} r={hot ? 4.5 : g.fine ? 2.6 : 3.2} className={`pin ${connected ? 'on' : ''} ${hot ? 'hot' : ''}`} />}
              {hoverPin === g.key && (
                <g pointerEvents="none">
                  <rect x={g.pt.x + 8} y={g.pt.y - 22} rx={3} width={(g.partRef.length + g.name.length) * 5.6 + (running && v !== undefined ? 40 : 14)} height={16} className="tip" />
                  <text x={g.pt.x + 13} y={g.pt.y - 10} className="tiptext">{g.partRef}.{g.name}{running && v !== undefined ? `  ${v === null ? 'float' : v.toFixed(2) + ' V'}` : ''}</text>
                </g>
              )}
            </g>
          );
        })}
      </g>
      {wiring && <text x={12} y={22} className="hint">{coarse ? 'Tap a pin or a wire to finish · tap empty space to bend · tap the first pin to cancel' : 'Click a pin or anywhere on a wire to finish · click empty space to add a bend · Esc to cancel'}</text>}
      {!project.parts.length && <text x="50%" y="50%" textAnchor="middle" className="empty">{coarse ? 'Tap “Parts” below to add components' : 'Drag parts from the library, or press Ctrl+K'}</text>}
    </svg>
  );
}
