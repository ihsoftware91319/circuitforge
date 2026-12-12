import { useEffect, useRef, useState } from 'react';
import { EXAMPLE_LIST, useStore } from '../store';
import { stop } from '../sim/runtime';

/** Searchable example picker (replaces the old 24-entry native <select>). */
export function ExamplesDialog() {
  const open = useStore(s => s.examplesOpen);
  const [q, setQ] = useState('');
  const input = useRef<HTMLInputElement>(null);
  const close = () => useStore.getState().setExamplesOpen(false);
  useEffect(() => { if (open) { setQ(''); setTimeout(() => input.current?.focus(), 30); } }, [open]);
  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => { if (e.key === 'Escape') close(); };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [open]);
  if (!open) return null;
  const list = EXAMPLE_LIST.filter(e => `${e.title} ${e.blurb}`.toLowerCase().includes(q.trim().toLowerCase()));
  const openExample = (id: string) => { close(); stop(); useStore.getState().loadExample(id); useStore.getState().setMobilePane('canvas'); };
  return (
    <div className="overlay" onPointerDown={e => { if (e.target === e.currentTarget) close(); }}>
      <div className="dialog examplesdlg" role="dialog" aria-modal="true" aria-label="Examples">
        <div className="dlg-head">
          <h3>📚 Examples</h3>
          <span className="spacer" />
          <button className="btn icon" onClick={close} aria-label="Close">✕</button>
        </div>
        <input className="search" ref={input} aria-label="Search examples" placeholder="Search examples by name or function…" value={q} onChange={e => setQ(e.target.value)} onKeyDown={e => { if (e.key === 'Escape') close(); if (e.key === 'Enter' && list[0]) openExample(list[0].id); }} />
        <div className="exlist">
          {list.map(e => (
            <button className="exitem" key={e.id} onClick={() => openExample(e.id)}>
              <b>{e.title}</b>
              <span>{e.blurb}</span>
            </button>
          ))}
          {!list.length && <p className="muted">No examples match “{q}”.</p>}
        </div>
      </div>
    </div>
  );
}
