import { useState } from 'react';
import { PARTS, SCOPE_CH, SCOPE_COLORS, SCOPE_POS, SCOPE_VDIVS, fmtDiv, fmtHz, fmtV } from '../parts';
import { formatSI, parseSI, pinKey, type PartInst, type PropDef } from '../model';
import { useStore } from '../store';
import { useLive } from '../sim/runtime';
import { buildNets } from '../netlist';

/** decimals that show a value at the slider's step resolution (step 0.01 -> 2) */
function stepDecimals(step = 1) {
  const t = String(step);
  return t.includes('.') ? Math.min(4, t.split('.')[1].length) : 0;
}

/** typed number box next to a slider: accepts any value in range, commits on Enter / blur */
function NumberBox({ value, def, onCommit }: { value: number; def: PropDef; onCommit: (v: number) => void }) {
  const [draft, setDraft] = useState<string | null>(null);
  const dec = stepDecimals(def.step);
  const shown = Number.isFinite(value) ? value.toFixed(dec) : '';
  const commit = () => {
    if (draft === null) return;
    const t = draft.trim().replace(/[^\d.eE+\-kmuµnp]/g, '');
    const v = t.startsWith('-') ? -(parseSI(t.slice(1)) ?? NaN) : parseSI(t) ?? Number(t);
    if (v !== null && Number.isFinite(v)) onCommit(Math.max(def.min ?? -Infinity, Math.min(def.max ?? Infinity, v)));
    setDraft(null);
  };
  return (
    <span className="numbox">
      <input className="mono" inputMode="decimal" value={draft ?? shown} onFocus={e => { setDraft(shown); e.target.select(); }} onChange={e => setDraft(e.target.value)}
        onBlur={commit} onKeyDown={e => { if (e.key === 'Enter') (e.target as HTMLInputElement).blur(); if (e.key === 'Escape') setDraft(null); }} />
      {def.unit && <em>{def.unit.trim()}</em>}
    </span>
  );
}

function PropEditor({ part, def }: { part: PartInst; def: PropDef }) {
  const setProps = useStore(s => s.setProps);
  const val = part.props[def.key];
  const [draft, setDraft] = useState<string | null>(null);
  if (def.type === 'select') {
    return (
      <select value={val} onChange={e => setProps(part.id, { [def.key]: e.target.value })}>
        {def.options!.map(o => <option key={o} value={o}>{def.unit === 'ms' ? fmtDiv(+o) : def.unit ? `${o} ${def.unit.trim()}` : o}</option>)}
      </select>
    );
  }
  if (def.type === 'bool') {
    return <input type="checkbox" checked={!!val} onChange={e => setProps(part.id, { [def.key]: e.target.checked })} />;
  }
  if (def.type === 'range') {
    const n = Number(val);
    return (
      <div className="rangerow">
        <input type="range" min={def.min} max={def.max} step={def.step} value={Number.isFinite(n) ? n : 0} onPointerDown={() => useStore.getState().checkpoint()} onChange={e => setProps(part.id, { [def.key]: +e.target.value }, false)} />
        <NumberBox value={n} def={def} onCommit={v => setProps(part.id, { [def.key]: v })} />
      </div>
    );
  }
  if (def.type === 'si') {
    const commit = () => {
      if (draft === null) return;
      const v = parseSI(draft);
      if (v !== null && v > 0) setProps(part.id, { [def.key]: v });
      setDraft(null);
    };
    return <input className="mono" value={draft ?? formatSI(+val, def.unit)} onFocus={e => { setDraft(formatSI(+val)); e.target.select(); }} onChange={e => setDraft(e.target.value)} onBlur={commit} onKeyDown={e => { if (e.key === 'Enter') (e.target as HTMLInputElement).blur(); if (e.key === 'Escape') setDraft(null); }} />;
  }
  return <input value={val ?? ''} onChange={e => setProps(part.id, { [def.key]: e.target.value })} />;
}

/** a setting with `when` is shown only while the setting it depends on has one of the listed values */
function visible(part: PartInst, pd: PropDef) {
  if (!pd.when) return true;
  const cur = part.props[pd.when.key] ?? PARTS[part.type].defaults[pd.when.key];
  return pd.when.is.some(x => String(x) === String(cur));
}

const SCOPE_CH_KEYS = new Set(SCOPE_CH.flatMap(ch => [`ch${ch}`, `coup${ch}`, `vdiv${ch}`, `pos${ch}`]));

/** Oscilloscope channel strip: on/off, coupling, volts per division and vertical position per channel. */
function ScopeChannels({ part }: { part: PartInst }) {
  const setProps = useStore(s => s.setProps);
  return (
    <div className="scopech">
      <div className="insp-h sm">Channels</div>
      <div className="chr head"><span>CH</span><span>On</span><span>Coupling</span><span>Volts / div</span></div>
      {SCOPE_CH.map((ch, i) => {
        const pos = Number(part.props[`pos${ch}`] ?? SCOPE_POS[i]);
        return (
          <div key={ch} className="chgroup">
            <div className="chr">
              <b style={{ color: SCOPE_COLORS[i] }}>{ch}</b>
              <input type="checkbox" checked={part.props[`ch${ch}`] !== false} onChange={e => setProps(part.id, { [`ch${ch}`]: e.target.checked })} />
              <select value={part.props[`coup${ch}`] ?? 'DC'} onChange={e => setProps(part.id, { [`coup${ch}`]: e.target.value })}>
                {['DC', 'AC'].map(v => <option key={v}>{v}</option>)}
              </select>
              <select value={String(part.props[`vdiv${ch}`] ?? '2')} onChange={e => setProps(part.id, { [`vdiv${ch}`]: e.target.value })}>
                {SCOPE_VDIVS.map(v => <option key={v} value={v}>{+v >= 1 ? `${v} V` : `${+(+v * 1000).toFixed(0)} mV`}</option>)}
              </select>
            </div>
            {part.props[`ch${ch}`] !== false && (
              <div className="chpos" title="Vertical position of this channel's 0 V line, in divisions from the centre">
                <span>Position</span>
                <input type="range" min={-4} max={4} step={0.1} value={pos} onPointerDown={() => useStore.getState().checkpoint()} onChange={e => setProps(part.id, { [`pos${ch}`]: +e.target.value }, false)} />
                <span className="mono">{pos > 0 ? '+' : ''}{pos.toFixed(1)} div</span>
                <button className="mini" onClick={() => setProps(part.id, { [`pos${ch}`]: 0 })} title="Centre">0</button>
              </div>
            )}
          </div>
        );
      })}
    </div>
  );
}

/** what the simulator measures on the selected part right now (current, power, reading, scope figures) */
function LiveReadout({ part }: { part: PartInst }) {
  const live = useLive(s => s.snap?.parts[part.id]);
  if (!live) return null;
  const rows: [string, string][] = [];
  if (live.reading && part.type !== 'scope') rows.push(['Reading', live.reading]);
  if (live.amps !== undefined && Number.isFinite(live.amps)) rows.push(['Current', formatSI(Math.abs(live.amps), 'A')]);
  if (live.watts !== undefined && Number.isFinite(live.watts) && live.watts > 0) rows.push(['Power', formatSI(live.watts, 'W')]);
  if (live.burned) rows.push(['State', 'burned out — press Reset to replace']);
  if (part.type === 'scope' && live.scope) {
    live.scope.forEach((st, i) => {
      if (!st.on) return;
      rows.push([`CH ${SCOPE_CH[i]}`, `${fmtV(st.vpp)} pp · ${fmtV(st.mean)} avg · ${st.hz > 0 ? fmtHz(st.hz) : '—'}`]);
    });
  }
  if (!rows.length) return null;
  return (
    <div className="livebox">
      <div className="insp-h sm">Live</div>
      {rows.map(([k, v]) => <div className="kv" key={k}><span>{k}</span><b className="mono">{v}</b></div>)}
    </div>
  );
}

export function Inspector() {
  const project = useStore(s => s.project);
  const selection = useStore(s => s.selection);
  const { setRef, rotateSelected, deleteSelected, duplicateSelected } = useStore.getState();
  const snap = useLive(s => s.snap);
  const part = selection?.kind === 'part' ? project.parts.find(p => p.id === selection.id) : undefined;

  if (selection?.kind === 'wire') {
    const w = project.wires.find(x => x.id === selection.id);
    if (!w) return null;
    const ref = (id: string) => project.parts.find(p => p.id === id)?.ref;
    return (
      <div className="insp">
        <div className="insp-h">Wire</div>
        <div className="kv"><span>From</span><b>{ref(w.a.part)}.{w.a.pin}</b></div>
        <div className="kv"><span>To</span><b>{ref(w.b.part)}.{w.b.pin}</b></div>
        <button className="btn danger" onClick={deleteSelected}>Delete wire</button>
      </div>
    );
  }
  if (!part) {
    const { members } = buildNets(project);
    const nets = [...members.values()].filter(m => m.length > 1).length;
    return (
      <div className="insp">
        <div className="insp-h">Project</div>
        <div className="kv"><span>Parts</span><b>{project.parts.length}</b></div>
        <div className="kv"><span>Wires</span><b>{project.wires.length}</b></div>
        <div className="kv"><span>Nets</span><b>{nets}</b></div>
        <p className="muted">Select a part to edit its properties. Hover a pin to highlight its whole net.</p>
        <div className="tips">
          <b>Shortcuts</b>
          <div><kbd>Ctrl</kbd>+<kbd>K</kbd> command palette</div>
          <div><kbd>R</kbd> rotate · <kbd>Del</kbd> delete · <kbd>Ctrl</kbd>+<kbd>D</kbd> duplicate</div>
          <div><kbd>Ctrl</kbd>+<kbd>Z</kbd> / <kbd>Y</kbd> undo / redo</div>
          <div><kbd>Ctrl</kbd>+<kbd>Enter</kbd> run / pause</div>
          <div>Scroll = zoom · drag background = pan</div>
        </div>
      </div>
    );
  }
  const def = PARTS[part.type];
  return (
    <div className="insp">
      <div className="insp-h">{def.name} {def.sim ? <span className="badge ok">sim</span> : <span className="badge no">visual</span>}</div>
      <p className="muted">{def.description}</p>
      <label className="field"><span>Reference</span><input value={part.ref} onChange={e => setRef(part.id, e.target.value)} /></label>
      {def.props.filter(pd => !(part.type === 'scope' && SCOPE_CH_KEYS.has(pd.key)) && visible(part, pd)).map(pd => (
        <label key={pd.key} className="field"><span>{pd.label}</span><PropEditor part={part} def={pd} />{pd.help && <small>{pd.help}</small>}</label>
      ))}
      {part.type === 'scope' && <ScopeChannels part={part} />}
      <LiveReadout part={part} />
      <div className="btnrow">
        <button className="btn" onClick={rotateSelected}>⟳ Rotate</button>
        <button className="btn" onClick={duplicateSelected}>⧉ Duplicate</button>
        <button className="btn danger" onClick={deleteSelected}>🗑 Delete</button>
      </div>
      {def.holes && <p className="muted">Push parts into the holes to connect them. Holes a–e / f–j of a column and each rail are joined inside the board.</p>}
      {!def.holes && <div className="insp-h sm">Pins</div>}
      {!def.holes && <table className="pins">
        <tbody>
          {def.pins.map(pn => {
            const wired = project.wires.filter(w => pinKey(w.a) === `${part.id}.${pn.id}` || pinKey(w.b) === `${part.id}.${pn.id}`).length;
            const v = snap?.volts[`${part.id}.${pn.id}`];
            return (
              <tr key={pn.id}>
                <td>{pn.name}</td><td className="muted">{wired ? `${wired} wire${wired > 1 ? 's' : ''}` : '—'}</td>
                <td className="mono r">{snap ? (v === undefined ? '' : v === null ? 'float' : `${v.toFixed(2)} V`) : ''}</td>
              </tr>
            );
          })}
        </tbody>
      </table>}
    </div>
  );
}

export function Outline() {
  const project = useStore(s => s.project);
  const selection = useStore(s => s.selection);
  const focusPart = useStore(s => s.focusPart);
  const [q, setQ] = useState('');
  const rows = project.parts.filter(p => (p.ref + PARTS[p.type].name).toLowerCase().includes(q.toLowerCase()));
  return (
    <div className="insp">
      <input className="search" placeholder="Filter parts in this design…" value={q} onChange={e => setQ(e.target.value)} />
      {rows.map(p => {
        const n = project.wires.filter(w => w.a.part === p.id || w.b.part === p.id).length;
        return (
          <div key={p.id} className={`orow ${selection?.kind === 'part' && selection.id === p.id ? 'on' : ''}`} onClick={() => focusPart(p.id)}>
            <b>{p.ref}</b><span>{PARTS[p.type].name}</span><span className="muted r">{n} wire{n === 1 ? '' : 's'}</span>
          </div>
        );
      })}
      {!rows.length && <p className="muted">No parts.</p>}
    </div>
  );
}
