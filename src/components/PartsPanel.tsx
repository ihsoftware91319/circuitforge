import { useMemo, useState } from 'react';
import Fuse from 'fuse.js';
import { CATEGORIES, PART_LIST, PARTS } from '../parts';
import type { PartDef } from '../model';
import { useStore } from '../store';

export const partFuse = new Fuse(PART_LIST, {
  keys: [{ name: 'name', weight: 3 }, { name: 'tags', weight: 2 }, { name: 'category', weight: 1 }, { name: 'description', weight: 0.5 }],
  threshold: 0.38, ignoreLocation: true, includeScore: true,
});

/** fuzzy search, minus the long tail of weak matches when a strong one exists */
export function searchParts(q: string): PartDef[] {
  const r = partFuse.search(q);
  if (!r.length) return [];
  const best = r[0].score ?? 0;
  return r.filter(x => (x.score ?? 0) <= best + 0.35).map(x => x.item);
}

export function PartThumb({ def }: { def: PartDef }) {
  const pad = 8;
  return (
    <svg className="thumb" viewBox={`${-pad} ${-pad} ${def.w + pad * 2} ${def.h + pad * 2}`} preserveAspectRatio="xMidYMid meet">
      {def.draw({ props: def.defaults, live: {}, w: def.w, h: def.h, pins: def.pins })}
    </svg>
  );
}

function Row({ def }: { def: PartDef }) {
  const addPart = useStore(s => s.addPart);
  const fav = useStore(s => s.favorites.includes(def.type));
  const toggle = useStore(s => s.toggleFavorite);
  return (
    <div className="prow" draggable onDragStart={e => { e.dataTransfer.setData('application/x-part', def.type); e.dataTransfer.effectAllowed = 'copy'; }}
      onClick={() => { addPart(def.type); useStore.getState().setMobilePane('canvas'); }} title={def.description}>
      <PartThumb def={def} />
      <div className="pinfo">
        <div className="pname">{def.name} {def.sim ? <span className="badge ok" title="Has a simulation model">sim</span> : <span className="badge no" title="Drawn on the canvas but ignored by the simulator">visual</span>}</div>
        <div className="pmeta">{def.category} · {def.tags.slice(0, 3).join(', ')}</div>
      </div>
      <button className={`star ${fav ? 'on' : ''}`} onClick={e => { e.stopPropagation(); toggle(def.type); }} title={fav ? 'Remove from favorites' : 'Add to favorites'}>{fav ? '★' : '☆'}</button>
    </div>
  );
}

export function PartsPanel() {
  const [q, setQ] = useState('');
  const [cat, setCat] = useState<string>('All');
  const [simOnly, setSimOnly] = useState(false);
  const favorites = useStore(s => s.favorites);
  const recents = useStore(s => s.recents);

  const results = useMemo(() => {
    let list = q.trim() ? searchParts(q.trim()) : PART_LIST;
    if (cat === '★ Favorites') list = list.filter(p => favorites.includes(p.type));
    else if (cat !== 'All') list = list.filter(p => p.category === cat);
    if (simOnly) list = list.filter(p => p.sim);
    return list;
  }, [q, cat, simOnly, favorites]);

  const grouped = !q.trim() && cat === 'All';
  const chips = ['All', '★ Favorites', ...CATEGORIES];

  return (
    <aside className="panel left">
      <div className="panel-title">Parts library <span className="count">{PART_LIST.length}</span></div>
      <input className="search" placeholder="Search parts, tags, functions…" value={q} onChange={e => setQ(e.target.value)} />
      <div className="chips">
        {chips.map(c => <button key={c} className={`chip ${cat === c ? 'on' : ''}`} onClick={() => setCat(c)}>{c}</button>)}
      </div>
      <label className="check"><input type="checkbox" checked={simOnly} onChange={e => setSimOnly(e.target.checked)} /> Simulation-ready only</label>
      <div className="plist">
        {grouped && recents.length > 0 && (
          <>
            <div className="group">Recently used</div>
            {recents.map(t => PARTS[t] && <Row key={`r-${t}`} def={PARTS[t]} />)}
          </>
        )}
        {grouped
          ? CATEGORIES.map(c => {
              const items = results.filter(p => p.category === c);
              return items.length ? <div key={c}><div className="group">{c}</div>{items.map(d => <Row key={d.type} def={d} />)}</div> : null;
            })
          : results.map(d => <Row key={d.type} def={d} />)}
        {!results.length && <div className="none">No parts match “{q}”.<br />Try a function, e.g. “temperature” or “motor”.</div>}
      </div>
    </aside>
  );
}
