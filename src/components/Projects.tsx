import { useEffect, useRef, useState } from 'react';
import { useStore } from '../store';
import { stop } from '../sim/runtime';
import { downloadFile, getStorage, isValidProject, newProjectId, normalizeProject, projectFilename, sketchFilename, type ProjectMeta, type Storage } from '../projects';
import type { Project } from '../model';

const where = (s: Storage) => (s.kind === 'cloud' ? 'your Claude account' : 'this browser');

// ------------------------------------------------------------------ actions (used by toolbar, shortcuts, dialogs)
export async function saveProject(): Promise<void> {
  const st = useStore.getState();
  if (!st.savedId) { st.setNameDialog('save'); return; }
  await writeProject(st.savedId);
}

async function writeProject(id: string) {
  const storage = await getStorage();
  const st = useStore.getState();
  const snapshot = st.project;
  try {
    await storage.save(id, snapshot);
    if (useStore.getState().project === snapshot) useStore.getState().markSaved(id);
    else useStore.setState({ savedId: id });
    st.showToast(`Saved “${snapshot.name}” to ${where(storage)}`);
  } catch (e: any) {
    st.showToast(e?.message ?? 'Saving failed.', 'error');
  }
}

export async function saveProjectAs(name: string) {
  useStore.getState().setName(name);
  await writeProject(newProjectId());
}

export async function downloadProject(p: Project = useStore.getState().project) {
  const r = await downloadFile(projectFilename(p.name), JSON.stringify(p, null, 2));
  if (r === 'failed') useStore.getState().showToast('This view cannot save files. Use “Save” to keep the project in your list instead.', 'error');
}

export async function downloadSketch() {
  const p = useStore.getState().project;
  const r = await downloadFile(sketchFilename(p.name), p.firmware.source);
  if (r === 'failed') useStore.getState().showToast('This view cannot save files. Use “Copy code” in the Code tab instead.', 'error');
}

export function openProjectFile(file: File) {
  file.text().then(t => {
    const p = JSON.parse(t);
    if (!isValidProject(p)) throw new Error();
    stop();
    useStore.getState().loadProject(normalizeProject(p));
    useStore.getState().showToast(`Opened “${p.name ?? file.name}” – press Save to keep it in your projects`);
  }).catch(() => useStore.getState().showToast('That file is not a ProtoSim IoT project (.protosim.json).', 'error'));
}

const ago = (t: number) => {
  const s = (Date.now() - t) / 1000;
  if (s < 60) return 'just now';
  if (s < 3600) return `${Math.floor(s / 60)} min ago`;
  if (s < 86400) return `${Math.floor(s / 3600)} h ago`;
  return new Date(t).toLocaleDateString(undefined, { year: 'numeric', month: 'short', day: 'numeric' });
};

// ------------------------------------------------------------------ name dialog
export function NameDialog() {
  const mode = useStore(s => s.nameDialog);
  const name = useStore(s => s.project.name);
  const close = () => useStore.getState().setNameDialog(null);
  const [value, setValue] = useState('');
  useEffect(() => { if (mode) setValue(mode === 'saveAs' ? `${name} copy` : name === 'Untitled' ? '' : name); }, [mode]);
  if (!mode) return null;
  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    const n = value.trim();
    if (!n) return;
    close();
    await saveProjectAs(n);
  };
  return (
    <div className="overlay" onPointerDown={close}>
      <form className="dialog small" onPointerDown={e => e.stopPropagation()} onSubmit={submit}>
        <h3>{mode === 'saveAs' ? 'Save a copy as' : 'Save project'}</h3>
        <label className="field"><span>Project name</span>
          <input id="project-name" autoFocus value={value} placeholder="e.g. Greenhouse monitor" maxLength={120}
            onChange={e => setValue(e.target.value)} onKeyDown={e => { if (e.key === 'Escape') close(); }} />
        </label>
        <div className="btnrow end">
          <button type="button" className="btn" onClick={close}>Cancel</button>
          <button type="submit" className="btn primary" disabled={!value.trim()}>Save</button>
        </div>
      </form>
    </div>
  );
}

// ------------------------------------------------------------------ projects dialog
export function ProjectsDialog() {
  const open = useStore(s => s.projectsOpen);
  const savedId = useStore(s => s.savedId);
  const dirty = useStore(s => s.project !== s.savedRef);
  const current = useStore(s => s.project.name);
  const [storage, setStorage] = useState<Storage | null>(null);
  const [items, setItems] = useState<ProjectMeta[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [renaming, setRenaming] = useState<string | null>(null);
  const [renameValue, setRenameValue] = useState('');
  const [confirm, setConfirm] = useState<{ kind: 'delete' | 'open' | 'new'; id?: string } | null>(null);
  const fileRef = useRef<HTMLInputElement>(null);
  const close = () => { setConfirm(null); setRenaming(null); useStore.getState().setProjectsOpen(false); };

  const refresh = async () => {
    setError(null);
    try {
      const s = await getStorage(); setStorage(s);
      const t = setTimeout(() => setError('Your saved projects can’t be reached yet – check your connection.'), 10_000);
      const list = await s.list(); clearTimeout(t); setItems(list); setError(null);
    } catch (e: any) { setError(e?.message ?? 'Could not load your projects.'); setItems([]); }
  };
  useEffect(() => { if (open) { setItems(null); refresh(); } }, [open]);
  if (!open) return null;

  const openProject = async (id: string) => {
    if (!storage) return;
    const p = await storage.load(id).catch(() => null);
    if (!p) { setError('That project could not be opened.'); return; }
    stop();
    useStore.getState().loadProject(p, id);
    close();
    useStore.getState().showToast(`Opened “${p.name}”`);
  };
  const guarded = (kind: 'open' | 'new', id?: string) => {
    if (dirty && useStore.getState().project.parts.length) setConfirm({ kind, id });
    else if (kind === 'open') openProject(id!); else { stop(); useStore.getState().newProject(); close(); }
  };
  const rename = async (m: ProjectMeta) => {
    const name = renameValue.trim();
    setRenaming(null);
    if (!storage || !name || name === m.name) return;
    const p = await storage.load(m.id);
    if (!p) return;
    await storage.save(m.id, { ...p, name });
    if (m.id === savedId) { useStore.getState().setName(name); useStore.getState().markSaved(m.id); }
    refresh();
  };
  const duplicate = async (m: ProjectMeta) => {
    if (!storage) return;
    const p = await storage.load(m.id);
    if (!p) return;
    await storage.save(newProjectId(), { ...p, name: `${p.name} copy` });
    refresh();
  };
  const remove = async (id: string) => {
    setConfirm(null);
    if (!storage) return;
    await storage.remove(id);
    if (id === useStore.getState().savedId) useStore.setState({ savedId: null, savedRef: null });
    refresh();
  };
  const dl = async (m: ProjectMeta) => { const p = await storage?.load(m.id); if (p) downloadProject(p); };

  return (
    <div className="overlay" onPointerDown={close}>
      <div className="dialog" onPointerDown={e => e.stopPropagation()} role="dialog" aria-label="My projects">
        <div className="dlg-head">
          <h3>My projects</h3>
          <span className="muted">{storage ? `Saved in ${where(storage)}${storage.kind === 'cloud' ? ' · private to you' : ''}` : ''}</span>
          <span className="spacer" />
          <button className="btn icon" onClick={close} aria-label="Close">✕</button>
        </div>

        <div className="dlg-actions">
          <button className="btn primary" onClick={() => { close(); saveProject(); }}>💾 Save “{current}”{dirty ? ' •' : ''}</button>
          <button className="btn" onClick={() => { close(); useStore.getState().setNameDialog('saveAs'); }}>Save as…</button>
          <button className="btn" onClick={() => guarded('new')}>＋ New project</button>
          <span className="spacer" />
          <button className="btn" onClick={() => fileRef.current?.click()}>Open file…</button>
          <button className="btn" onClick={() => downloadProject()}>⭳ Download project</button>
          <button className="btn" onClick={() => downloadSketch()}>⭳ Download sketch</button>
          <input ref={fileRef} type="file" accept=".json,application/json" hidden onChange={e => { const f = e.target.files?.[0]; if (f) { openProjectFile(f); close(); } e.target.value = ''; }} />
        </div>

        {confirm && (
          <div className="confirm">
            {confirm.kind === 'delete'
              ? <>Delete “{items?.find(i => i.id === confirm.id)?.name}”? This can’t be undone.</>
              : <>“{current}” has unsaved changes. {confirm.kind === 'open' ? 'Open the other project anyway?' : 'Start a new project anyway?'}</>}
            <span className="spacer" />
            <button className="btn" onClick={() => setConfirm(null)}>Cancel</button>
            {confirm.kind !== 'delete' && <button className="btn" onClick={async () => { const c = confirm; setConfirm(null); await saveProject(); if (useStore.getState().savedId) { if (c.kind === 'open') openProject(c.id!); else { stop(); useStore.getState().newProject(); close(); } } }}>Save first</button>}
            <button className="btn danger solid" onClick={() => confirm.kind === 'delete' ? remove(confirm.id!) : confirm.kind === 'open' ? openProject(confirm.id!) : (stop(), useStore.getState().newProject(), close())}>
              {confirm.kind === 'delete' ? 'Delete' : 'Discard changes'}
            </button>
          </div>
        )}
        {error && <div className="confirm err">{error}</div>}

        <div className="plist3">
          {items === null && <div className="muted pad">Loading your projects…</div>}
          {items?.length === 0 && (
            <div className="empty-list">
              <b>No saved projects yet</b>
              <span className="muted">Press <kbd>Ctrl</kbd>+<kbd>S</kbd> or “Save” to keep the current design here. Saved projects stay in {storage ? where(storage) : 'your list'}.</span>
            </div>
          )}
          {items?.map(m => (
            <div key={m.id} className={`prj ${m.id === savedId ? 'current' : ''}`}>
              <div className="prj-main">
                {renaming === m.id ? (
                  <input id={`rename-${m.id}`} autoFocus value={renameValue} maxLength={120} onChange={e => setRenameValue(e.target.value)}
                    onBlur={() => rename(m)} onKeyDown={e => { if (e.key === 'Enter') rename(m); if (e.key === 'Escape') setRenaming(null); }} />
                ) : (
                  <button className="prj-name" onClick={() => (m.id === savedId ? close() : guarded('open', m.id))}>{m.name}</button>
                )}
                <span className="muted">{m.board} · {m.parts} part{m.parts === 1 ? '' : 's'} · {ago(m.updatedAt)}{m.id === savedId ? ' · open now' : ''}</span>
              </div>
              <div className="prj-btns">
                <button className="btn" onClick={() => (m.id === savedId ? close() : guarded('open', m.id))}>Open</button>
                <button className="btn" onClick={() => { setRenaming(m.id); setRenameValue(m.name); }}>Rename</button>
                <button className="btn" onClick={() => duplicate(m)}>Duplicate</button>
                <button className="btn" onClick={() => dl(m)} title="Download as a file">⭳</button>
                <button className="btn danger" onClick={() => setConfirm({ kind: 'delete', id: m.id })} title="Delete">🗑</button>
              </div>
            </div>
          ))}
        </div>
      </div>
    </div>
  );
}

export function Toast() {
  const toast = useStore(s => s.toast);
  if (!toast) return null;
  return <div className={`toast ${toast.kind}`} role="status">{toast.text}</div>;
}
