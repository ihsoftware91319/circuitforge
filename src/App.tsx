import { useEffect } from 'react';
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

  return (
    <header className="toolbar">
      <div className="logo">⚡ ProtoSim <span className="logo-iot">IoT</span></div>
      <button className="projname" onClick={() => st.setProjectsOpen(true)} title={savedId ? (dirty ? 'Unsaved changes – press Ctrl+S' : 'All changes saved') : 'Not saved yet – press Ctrl+S'}>
        <span className="pn">{name}</span>
        <span className={`dot ${savedId && !dirty ? 'clean' : 'dirty'}`}>{savedId ? (dirty ? '● unsaved' : '✓ saved') : '● not saved'}</span>
      </button>
      <div className="group">
        {status !== 'running'
          ? <button className="btn primary" onClick={run} title="Ctrl+Enter">▶ {status === 'paused' ? 'Resume' : 'Run'}</button>
          : <button className="btn primary" onClick={pause} title="Ctrl+Enter">⏸ Pause</button>}
        <button className="btn" disabled={status === 'stopped'} onClick={stop}>■ Stop</button>
        <button className="btn" disabled={status === 'stopped'} onClick={reset} title="Reboot the firmware">↺ Reset</button>
        <select value={speed} onChange={e => setSpeed(+e.target.value)} title="Simulation speed">
          {[0.1, 0.25, 0.5, 1, 2, 4].map(x => <option key={x} value={x}>{x}×</option>)}
        </select>
        <button className="btn" onClick={() => setMuted(!muted)} title={muted ? 'Unmute buzzers' : 'Mute buzzers'}>{muted ? '🔇' : '🔊'}</button>
        <span className={`status ${status}`}>
          {status === 'stopped' ? 'Edit mode' : `${status === 'running' ? 'Running' : 'Paused'} · t = ${(snap?.time ?? 0).toFixed(3)} s${realtime < 0.95 ? ` · ${(realtime * 100).toFixed(0)}% speed` : ''}`}
        </span>
      </div>
      <div className="group">
        <button className="btn" disabled={!canUndo} onClick={st.undo} title="Ctrl+Z">↶</button>
        <button className="btn" disabled={!canRedo} onClick={st.redo} title="Ctrl+Y">↷</button>
        <button className="btn" onClick={st.fit}>⤢ Fit</button>
      </div>
      <div className="spacer" />
      <div className="group">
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

function RightPanel() {
  const tab = useStore(s => s.rightTab);
  const setTab = useStore(s => s.setRightTab);
  return (
    <aside className="panel right">
      <div className="tabs">
        <button className={tab === 'props' ? 'on' : ''} onClick={() => setTab('props')}>Properties</button>
        <button className={tab === 'outline' ? 'on' : ''} onClick={() => setTab('outline')}>Outline</button>
        <button className={tab === 'code' ? 'on' : ''} onClick={() => setTab('code')}>{'</>'} Code</button>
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

  const wide = useStore(s => s.rightTab === 'code');
  useEffect(() => { const t = setTimeout(() => useStore.getState().fit(), 60); return () => clearTimeout(t); }, [wide]);
  return (
    <div className={`app ${wide ? 'wide' : ''}`}>
      <Toolbar />
      <PartsPanel />
      <main className="center"><Canvas /><BottomPanel /></main>
      <RightPanel />
      <CommandPalette />
      <ProjectsDialog />
      <NameDialog />
      <BuildSheetDialog />
      <Toast />
    </div>
  );
}
