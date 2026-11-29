import { useEffect, useState } from 'react';
import { PARTS } from './parts';
import { runErc } from './netlist';
import { Canvas } from './components/Canvas';
import { PartsPanel } from './components/PartsPanel';
import { Inspector, Outline } from './components/RightPanel';
import { FirmwarePanel } from './components/Firmware';
import { BottomPanel } from './components/BottomPanel';
import { CommandPalette } from './components/CommandPalette';
import { EXAMPLE_LIST, useStore } from './store';
import { pause, reset, run, setMuted, setSpeed, stop, useLive } from './sim/runtime';
import { BuildSheetDialog } from './components/BuildSheet';
import { NameDialog, ProjectsDialog, Toast, saveProject } from './components/Projects';

function Toolbar() {
  const status = useLive(s => s.status);
  const snap = useLive(s => s.snap);
  const speed = useLive(s => s.speed);
  const realtime = useLive(s => s.realtime);
  const muted = useLive(s => s.muted);
  const theme = useStore(s => s.theme);
  const name = useStore(s => s.project.name);
  const canUndo = useStore(s => s.past.length > 0);
  const canRedo = useStore(s => s.future.length > 0);
  const st = useStore.getState();
  const dirty = useStore(s => s.project !== s.savedRef);
  const savedId = useStore(s => s.savedId);
  const [menu, setMenu] = useState(false);

  return (
    <header className="toolbar">
      <div className="logo">⚡<span className="logo-text"> ProtoSim <span className="logo-iot">IoT</span></span></div>
      <button className="projname" onClick={() => st.setProjectsOpen(true)} title={savedId ? (dirty ? 'Unsaved changes – press Ctrl+S' : 'All changes saved') : 'Not saved yet – press Ctrl+S'}>
        <span className="pn">{name}</span>
        <span className={`dot ${savedId && !dirty ? 'clean' : 'dirty'}`}>{savedId ? (dirty ? '● unsaved' : '✓ saved') : '● not saved'}</span>
      </button>
      <div className="group">
        {status !== 'running'
          ? <button className="btn primary" onClick={run} title="Ctrl+Enter">▶ {status === 'paused' ? 'Resume' : 'Run'}</button>
          : <button className="btn primary" onClick={pause} title="Ctrl+Enter">⏸ Pause</button>}
        <button className="btn" disabled={status === 'stopped'} onClick={stop}>■ Stop</button>
        <button className="btn m-hide" disabled={status === 'stopped'} onClick={reset} title="Reboot the firmware">↺ Reset</button>
        <select className="m-hide" value={speed} onChange={e => setSpeed(+e.target.value)} title="Simulation speed">
          {[0.1, 0.25, 0.5, 1, 2, 4].map(x => <option key={x} value={x}>{x}×</option>)}
        </select>
        <button className="btn m-hide" onClick={() => setMuted(!muted)} title={muted ? 'Unmute buzzers' : 'Mute buzzers'}>{muted ? '🔇' : '🔊'}</button>
        <span className={`status ${status} ${status === 'stopped' ? 'm-hide' : ''}`}>
          {status === 'stopped' ? <><span className="m-hide">Edit mode</span></> : <><span className="m-hide">{status === 'running' ? 'Running' : 'Paused'} · </span>{`t = ${(snap?.time ?? 0).toFixed(status === 'running' ? 1 : 3)} s`}<span className="m-hide">{realtime < 0.95 ? ` · ${(realtime * 100).toFixed(0)}% speed` : ''}</span></>}
        </span>
      </div>
      <div className="group m-hide">
        <button className="btn" disabled={!canUndo} onClick={st.undo} title="Ctrl+Z">↶</button>
        <button className="btn" disabled={!canRedo} onClick={st.redo} title="Ctrl+Y">↷</button>
        <button className="btn" onClick={st.fit}>⤢ Fit</button>
      </div>
      <div className="spacer" />
      <button className="btn m-only menu-btn" onClick={() => setMenu(true)} aria-label="More actions">⋯</button>
      {menu && <MobileMenu close={() => setMenu(false)} />}
      <div className="group m-hide">
        <select value="" onChange={e => { if (e.target.value) { stop(); st.loadExample(e.target.value); } }} title="Load an example project">
          <option value="">Examples…</option>
          {EXAMPLE_LIST.map(e => <option key={e.id} value={e.id}>{e.title}</option>)}
        </select>
        <button className="btn" onClick={() => st.setBuildSheetOpen(true)} title="Hardware readiness check, parts list and wiring list">🔧 Build</button>
        <button className="btn" onClick={() => saveProject()} title="Save (Ctrl+S)">💾 Save</button>
        <button className="btn" onClick={() => st.setProjectsOpen(true)} title="My projects (Ctrl+O)">📂 Projects</button>
        <button className="btn" onClick={() => st.setPaletteOpen(true)} title="Ctrl+K">⌘K</button>
        <button className="btn" onClick={() => st.setTheme(theme === 'dark' ? 'light' : 'dark')}>{theme === 'dark' ? '☀' : '☾'}</button>
      </div>
    </header>
  );
}


/** Phone: everything that doesn't fit in the toolbar. */
function MobileMenu({ close }: { close: () => void }) {
  const st = useStore.getState();
  const status = useLive(s => s.status);
  const speed = useLive(s => s.speed);
  const muted = useLive(s => s.muted);
  const theme = useStore(s => s.theme);
  const canUndo = useStore(s => s.past.length > 0);
  const canRedo = useStore(s => s.future.length > 0);
  const act = (f: () => void) => () => { close(); f(); };
  return (
    <div className="overlay msheet-overlay" onPointerDown={close}>
      <div className="msheet" onPointerDown={e => e.stopPropagation()}>
        <div className="msheet-grid">
          <button className="btn" disabled={!canUndo} onClick={() => st.undo()}>↶ Undo</button>
          <button className="btn" disabled={!canRedo} onClick={() => st.redo()}>↷ Redo</button>
          <button className="btn" onClick={act(() => { st.setMobilePane('canvas'); setTimeout(() => st.fit(), 30); })}>⤢ Fit view</button>
          <button className="btn" disabled={status === 'stopped'} onClick={act(reset)}>↺ Reset</button>
          <button className="btn" onClick={act(() => saveProject())}>💾 Save</button>
          <button className="btn" onClick={act(() => st.setNameDialog('saveAs'))}>Save as…</button>
          <button className="btn" onClick={act(() => st.setProjectsOpen(true))}>📂 Projects</button>
          <button className="btn" onClick={act(() => st.setBuildSheetOpen(true))}>🔧 Build sheet</button>
          <button className="btn" onClick={act(() => st.setPaletteOpen(true))}>🔍 Commands</button>
          <button className="btn" onClick={() => setMuted(!muted)}>{muted ? '🔇 Sound off' : '🔊 Sound on'}</button>
          <button className="btn" onClick={() => st.setTheme(theme === 'dark' ? 'light' : 'dark')}>{theme === 'dark' ? '☀ Light' : '☾ Dark'}</button>
          <label className="btn mselect">Speed
            <select value={speed} onChange={e => setSpeed(+e.target.value)}>{[0.1, 0.25, 0.5, 1, 2, 4].map(x => <option key={x} value={x}>{x}×</option>)}</select>
          </label>
        </div>
        <select className="mexamples" value="" onChange={e => { if (e.target.value) { close(); stop(); st.loadExample(e.target.value); st.setMobilePane('canvas'); } }}>
          <option value="">📚 Open an example…</option>
          {EXAMPLE_LIST.map(e => <option key={e.id} value={e.id}>{e.title}</option>)}
        </select>
        <button className="btn" onClick={close}>Close</button>
      </div>
    </div>
  );
}

/** Phone: bottom tab bar switching between full-screen panes. */
function MobileNav() {
  const pane = useStore(s => s.mobilePane);
  const set = useStore(s => s.setMobilePane);
  const project = useStore(s => s.project);
  const snap = useLive(s => s.snap);
  const issues = runErc(project).filter(p => p.severity !== 'info').length + (snap?.shorts.length ?? 0) + (snap?.burned.length ?? 0) + (snap?.hw?.length ?? 0);
  const items: [typeof pane, string, string][] = [['parts', '＋', 'Parts'], ['canvas', '◫', 'Circuit'], ['edit', '✎', 'Edit'], ['code', '</>', 'Code'], ['monitor', '▤', 'Monitor']];
  return (
    <nav className="mnav">
      {items.map(([id, icon, label]) => (
        <button key={id} className={pane === id ? 'on' : ''} onClick={() => set(pane === id && id !== 'canvas' ? 'canvas' : id)}>
          <span className="mi">{icon}{id === 'monitor' && issues > 0 && <span className="pill">{issues}</span>}</span>{label}
        </button>
      ))}
    </nav>
  );
}

/** Phone: quick actions for the selected part (no keyboard shortcuts on a phone). */
function SelectionBar() {
  const sel = useStore(s => s.selection);
  const project = useStore(s => s.project);
  const st = useStore.getState();
  if (!sel) return null;
  const part = sel.kind === 'part' ? project.parts.find(p => p.id === sel.id) : null;
  if (sel.kind === 'part' && !part) return null;
  return (
    <div className="selbar">
      <span className="selname">{part ? `${part.ref} · ${PARTS[part.type].name}` : 'Wire'}</span>
      {part && <button className="btn" onClick={() => st.rotateSelected()} aria-label="Rotate">⟳</button>}
      {part && <button className="btn" onClick={() => st.duplicateSelected()} aria-label="Duplicate">⧉</button>}
      <button className="btn danger" onClick={() => st.deleteSelected()} aria-label="Delete">🗑</button>
      {part && <button className="btn primary" onClick={() => st.setMobilePane('edit')}>Edit</button>}
    </div>
  );
}

function useIsMobile() {
  const q = '(max-width: 820px)';
  const [m, setM] = useState(() => typeof matchMedia !== 'undefined' && matchMedia(q).matches);
  useEffect(() => { const mq = matchMedia(q); const f = () => setM(mq.matches); mq.addEventListener('change', f); return () => mq.removeEventListener('change', f); }, []);
  return m;
}

function RightPanel() {
  const tab = useStore(s => s.rightTab);
  const setTab = useStore(s => s.setRightTab);
  return (
    <aside className="panel right">
      <div className="tabs">
        <button className={tab === 'props' ? 'on' : ''} onClick={() => setTab('props')}>Properties</button>
        <button className={tab === 'outline' ? 'on' : ''} onClick={() => setTab('outline')}>Outline</button>
        <button className={`m-hide ${tab === 'code' ? 'on' : ''}`} onClick={() => setTab('code')}>{'</>'} Code</button>
      </div>
      <div className={`rbody ${tab === 'code' ? 'code-tab' : ''}`}>{tab === 'props' ? <Inspector /> : tab === 'outline' ? <Outline /> : <FirmwarePanel />}</div>
    </aside>
  );
}

export default function App() {
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const t = e.target as HTMLElement;
      const typing = t.tagName === 'INPUT' || t.tagName === 'TEXTAREA' || t.tagName === 'SELECT';
      const s = useStore.getState();
      const mod = e.ctrlKey || e.metaKey;
      if (mod && e.key.toLowerCase() === 'k') { e.preventDefault(); s.setPaletteOpen(!s.paletteOpen); return; }
      if (mod && e.key.toLowerCase() === 's') {
        if (t.closest?.('.cm-editor')) return;            // the code editor uses Ctrl+S for Compile & Run
        e.preventDefault();
        if (e.shiftKey) s.setNameDialog('saveAs'); else saveProject();
        return;
      }
      if (mod && e.key.toLowerCase() === 'o') { e.preventDefault(); s.setProjectsOpen(true); return; }
      if (mod && e.key === 'Enter') { e.preventDefault(); useLive.getState().status === 'running' ? pause() : run(); return; }
      if (typing) return;
      if (mod && e.key.toLowerCase() === 'z') { e.preventDefault(); e.shiftKey ? s.redo() : s.undo(); }
      else if (mod && e.key.toLowerCase() === 'y') { e.preventDefault(); s.redo(); }
      else if (mod && e.key.toLowerCase() === 'd') { e.preventDefault(); s.duplicateSelected(); }
      else if (e.key === 'Delete' || e.key === 'Backspace') { e.preventDefault(); s.deleteSelected(); }
      else if (e.key.toLowerCase() === 'r' && !mod) s.rotateSelected();
      else if (e.key === 'Escape') s.select(null);
      else if (e.key === 'f' && !mod) s.fit();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, []);

  const mobile = useIsMobile();
  const pane = useStore(s => s.mobilePane);
  const wide = useStore(s => s.rightTab === 'code') && !mobile;
  useEffect(() => { const t = setTimeout(() => useStore.getState().fit(), 60); return () => clearTimeout(t); }, [wide, mobile]);
  return (
    <div className={`app ${wide ? 'wide' : ''} ${mobile ? `mobile pane-${pane}` : ''}`}>
      <Toolbar />
      <PartsPanel />
      <main className="center"><Canvas />{mobile && pane === 'canvas' && <SelectionBar />}<BottomPanel /></main>
      <RightPanel />
      {mobile && <MobileNav />}
      <CommandPalette />
      <ProjectsDialog />
      <NameDialog />
      <BuildSheetDialog />
      <Toast />
    </div>
  );
}
