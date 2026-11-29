import { useEffect, useMemo, useRef, useState } from 'react';
import Fuse from 'fuse.js';
import { PART_LIST } from '../parts';
import { EXAMPLE_LIST, useStore } from '../store';
import { pause, reset, run, stop, useLive } from '../sim/runtime';
import { downloadProject, downloadSketch, saveProject } from './Projects';

interface Cmd { id: string; label: string; hint: string; keywords: string; run: () => void }

export function useCommands(): Cmd[] {
  return useMemo(() => {
    const s = () => useStore.getState();
    const cmds: Cmd[] = [
      { id: 'save', label: 'Save project', hint: 'Ctrl+S', keywords: 'store keep', run: () => { saveProject(); } },
      { id: 'saveas', label: 'Save project as…', hint: 'Ctrl+Shift+S', keywords: 'copy duplicate rename', run: () => s().setNameDialog('saveAs') },
      { id: 'projects', label: 'My projects', hint: 'Ctrl+O', keywords: 'open load saved list', run: () => s().setProjectsOpen(true) },
      { id: 'newproj', label: 'New project', hint: '', keywords: 'blank empty start', run: () => s().setProjectsOpen(true) },
      { id: 'dlproj', label: 'Download project file', hint: '.protosim.json', keywords: 'export backup file', run: () => { downloadProject(); } },
      { id: 'dlino', label: 'Download sketch', hint: '.ino', keywords: 'export code arduino file', run: () => { downloadSketch(); } },
      { id: 'run', label: 'Run / pause simulation', hint: 'Ctrl+Enter', keywords: 'start play simulate', run: () => (useLive.getState().status === 'running' ? pause() : run()) },
      { id: 'stop', label: 'Stop simulation', hint: '', keywords: 'halt end', run: stop },
      { id: 'reset', label: 'Reset firmware', hint: '', keywords: 'restart reboot', run: reset },
      { id: 'rotate', label: 'Rotate selection', hint: 'R', keywords: 'turn', run: () => s().rotateSelected() },
      { id: 'delete', label: 'Delete selection', hint: 'Del', keywords: 'remove', run: () => s().deleteSelected() },
      { id: 'dup', label: 'Duplicate selection', hint: 'Ctrl+D', keywords: 'copy clone', run: () => s().duplicateSelected() },
      { id: 'undo', label: 'Undo', hint: 'Ctrl+Z', keywords: '', run: () => s().undo() },
      { id: 'redo', label: 'Redo', hint: 'Ctrl+Y', keywords: '', run: () => s().redo() },
      { id: 'fit', label: 'Fit design to view', hint: '', keywords: 'zoom all center', run: () => s().fit() },
      { id: 'clear', label: 'Clear canvas', hint: '', keywords: 'new empty', run: () => s().clearAll() },
      { id: 'theme', label: 'Toggle light / dark theme', hint: '', keywords: 'appearance', run: () => s().setTheme(s().theme === 'dark' ? 'light' : 'dark') },
      { id: 'code', label: 'Open firmware editor', hint: '', keywords: 'compile c source', run: () => s().setRightTab('code') },
      { id: 'logic', label: 'Show logic analyzer', hint: '', keywords: 'scope waveform', run: () => s().setBottomTab('logic') },
      { id: 'serial', label: 'Show serial monitor', hint: '', keywords: 'uart console', run: () => s().setBottomTab('serial') },
      ...EXAMPLE_LIST.map(e => ({ id: `ex-${e.id}`, label: `Open example: ${e.title}`, hint: e.blurb, keywords: 'example demo sample load', run: () => { stop(); s().loadExample(e.id); } })),
      ...PART_LIST.map(p => ({ id: `add-${p.type}`, label: `Add ${p.name}`, hint: p.category, keywords: `${p.tags.join(' ')} part component place`, run: () => { s().addPart(p.type); } })),
    ];
    return cmds;
  }, []);
}

export function CommandPalette() {
  const open = useStore(s => s.paletteOpen);
  const setOpen = useStore(s => s.setPaletteOpen);
  const cmds = useCommands();
  const [q, setQ] = useState('');
  const [i, setI] = useState(0);
  const input = useRef<HTMLInputElement>(null);
  const fuse = useMemo(() => new Fuse(cmds, { keys: [{ name: 'label', weight: 3 }, { name: 'keywords', weight: 1.5 }, 'hint'], threshold: 0.35, ignoreLocation: true }), [cmds]);
  const list = q.trim() ? fuse.search(q.trim()).map(r => r.item).slice(0, 12) : cmds.filter(c => !c.id.startsWith('add-') && !c.id.startsWith('ex-')).slice(0, 10);

  useEffect(() => { if (open) { setQ(''); setI(0); } }, [open]);
  useEffect(() => setI(0), [q]);
  if (!open) return null;
  const exec = (c?: Cmd) => { if (!c) return; setOpen(false); c.run(); };
  return (
    <div className="overlay" onPointerDown={() => setOpen(false)}>
      <div className="palette" onPointerDown={e => e.stopPropagation()}>
        <input ref={input} autoFocus placeholder="Type a command, or a part name — “temperature”, “led”, “add pot”…" value={q} onChange={e => setQ(e.target.value)}
          onKeyDown={e => {
            if (e.key === 'ArrowDown') { e.preventDefault(); setI(Math.min(list.length - 1, i + 1)); }
            else if (e.key === 'ArrowUp') { e.preventDefault(); setI(Math.max(0, i - 1)); }
            else if (e.key === 'Enter') exec(list[i]);
            else if (e.key === 'Escape') setOpen(false);
          }} />
        <div className="plist2">
          {list.map((c, n) => (
            <div key={c.id} className={`item ${n === i ? 'on' : ''}`} onMouseEnter={() => setI(n)} onClick={() => exec(c)}>
              <span>{c.label}</span><span className="muted">{c.hint}</span>
            </div>
          ))}
          {!list.length && <div className="item muted">No matches</div>}
        </div>
      </div>
    </div>
  );
}
