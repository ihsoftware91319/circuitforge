import { useState } from 'react';
import { PARTS } from '../parts';
import { formatSI, parseSI, pinKey, type PartInst, type PropDef } from '../model';
import { useStore } from '../store';
import { useLive } from '../sim/runtime';
import { buildNets } from '../netlist';

function PropEditor({ part, def }: { part: PartInst; def: PropDef }) {
  const setProps = useStore(s => s.setProps);
  const val = part.props[def.key];
  const [draft, setDraft] = useState<string | null>(null);
  if (def.type === 'select') {
    return <select value={val} onChange={e => setProps(part.id, { [def.key]: e.target.value })}>{def.options!.map(o => <option key={o}>{o}</option>)}</select>;
  }
  if (def.type === 'range') {
    return (
      <div className="rangerow">
        <input type="range" min={def.min} max={def.max} step={def.step} value={val} onPointerDown={() => useStore.getState().checkpoint()} onChange={e => setProps(part.id, { [def.key]: +e.target.value }, false)} />
        <span className="mono">{Math.round(val)}{def.unit}</span>
      </div>
    );
  }
  if (def.type === 'si') {
    const commit = () => { if (draft === null) return; const v = parseSI(draft); if (v !== null && v > 0) setProps(part.id, { [def.key]: v }); setDraft(null); };
    return <input className="mono" value={draft ?? formatSI(+val, def.unit)} onFocus={e => { setDraft(formatSI(+val)); e.target.select(); }} onChange={e => setDraft(e.target.value)} onBlur={commit} onKeyDown={e => { if (e.key === 'Enter') (e.target as HTMLInputElement).blur(); if (e.key === 'Escape') setDraft(null); }} />;
  }
  return <input value={val ?? ''} onChange={e => setProps(part.id, { [def.key]: e.target.value })} />;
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
      {def.props.map(pd => (
        <label key={pd.key} className="field"><span>{pd.label}</span><PropEditor part={part} def={pd} />{pd.help && <small>{pd.help}</small>}</label>
      ))}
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
