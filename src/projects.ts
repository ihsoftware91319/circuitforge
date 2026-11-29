/**
 * Saved projects.
 *  - Hosted on claude.ai: stored in the viewer's private area of the artifact database
 *    (data/users/<id>/…), so they follow the person across devices and nobody else can read them.
 *  - Running locally (npm run dev) or when the viewer is signed out: stored in this browser.
 */
import type { Project } from './model';
import { PARTS } from './parts';

export interface ProjectMeta { id: string; name: string; updatedAt: number; parts: number; board: string }
export interface Storage {
  kind: 'cloud' | 'browser';
  list(): Promise<ProjectMeta[]>;
  load(id: string): Promise<Project | null>;
  save(id: string, project: Project): Promise<void>;
  remove(id: string): Promise<void>;
}

export const newProjectId = () => `p${Date.now().toString(36)}${Math.random().toString(36).slice(2, 6)}`;

const metaOf = (id: string, p: Project, updatedAt: number): ProjectMeta => ({
  id, name: p.name || 'Untitled', updatedAt, parts: p.parts.length,
  board: PARTS[p.parts.find(x => PARTS[x.type]?.board)?.type ?? '']?.name ?? 'No board',
});

export function isValidProject(p: any): p is Project {
  return !!p && typeof p === 'object' && Array.isArray(p.parts) && Array.isArray(p.wires)
    && p.parts.every((x: any) => x && typeof x.id === 'string' && PARTS[x.type]);
}
export const normalizeProject = (p: Project): Project => ({
  name: typeof p.name === 'string' && p.name.trim() ? p.name.slice(0, 120) : 'Untitled',
  parts: p.parts, wires: p.wires,
  firmware: { source: String(p.firmware?.source ?? ''), hex: String(p.firmware?.hex ?? ''), built: p.firmware?.built },
});

// ---------------------------------------------------------------- browser storage
const LS_INDEX = 'cf.projects.index';
const lsGet = <T,>(k: string, d: T): T => { try { const v = localStorage.getItem(k); return v ? (JSON.parse(v) as T) : d; } catch { return d; } };
const lsSet = (k: string, v: unknown) => { localStorage.setItem(k, JSON.stringify(v)); };

const browserStorage: Storage = {
  kind: 'browser',
  async list() { return lsGet<ProjectMeta[]>(LS_INDEX, []).sort((a, b) => b.updatedAt - a.updatedAt); },
  async load(id) { const p = lsGet<Project | null>(`cf.projects.${id}`, null); return isValidProject(p) ? normalizeProject(p) : null; },
  async save(id, project) {
    try { lsSet(`cf.projects.${id}`, project); }
    catch { throw new Error('This browser is out of storage space for projects. Delete some, or download the project as a file.'); }
    const idx = lsGet<ProjectMeta[]>(LS_INDEX, []).filter(m => m.id !== id);
    idx.push(metaOf(id, project, Date.now()));
    lsSet(LS_INDEX, idx);
  },
  async remove(id) {
    try { localStorage.removeItem(`cf.projects.${id}`); lsSet(LS_INDEX, lsGet<ProjectMeta[]>(LS_INDEX, []).filter(m => m.id !== id)); } catch { /* ignore */ }
  },
};

// ---------------------------------------------------------------- claude.ai account storage
type Use = (name: string) => Promise<any>;
const claudeUse = (): Use | null => {
  const c = (window as any).claude;
  return c && typeof c.use === 'function' ? (n: string) => c.use(n) : null;
};

async function cloudStorage(): Promise<Storage | null> {
  const use = claudeUse();
  if (!use) return null;
  const [db, user] = await Promise.all([use('db'), use('user')]);
  if (!db || !user) return null;
  const uid: string | null = await user.id();
  if (!uid) return null;
  const col = db.collection(`data/users/${uid}`);
  const ref = (id: string) => col.doc(`proj_${id}`);
  return {
    kind: 'cloud',
    async list() {
      const snap = await col.get();
      return snap.docs.filter((d: any) => d.exists && d.id.startsWith('proj_')).map((d: any) => {
        const b = d.data() as any;
        return { id: d.id.slice(5), name: String(b.name ?? 'Untitled'), updatedAt: Number(b.updatedAt ?? 0), parts: Number(b.parts ?? 0), board: String(b.board ?? '') };
      }).sort((a: ProjectMeta, b: ProjectMeta) => b.updatedAt - a.updatedAt);
    },
    async load(id) {
      const d = await ref(id).get();
      if (!d.exists) return null;
      const p = (d.data() as any).project;
      return isValidProject(p) ? normalizeProject(p) : null;
    },
    async save(id, project) {
      const m = metaOf(id, project, Date.now());
      try { await ref(id).set({ ...m, project: JSON.parse(JSON.stringify(project)) }); }
      catch (e: any) {
        if (e?.code === 'quota_exceeded') throw new Error('Your project storage is full. Delete some projects and try again.');
        if (e?.code === 'invalid_argument') throw new Error('This project could not be saved to your account (it may be too large, or you only have view access). Download it as a file instead.');
        throw new Error(e?.message ?? 'Saving failed. Check your connection and try again.');
      }
    },
    async remove(id) { await ref(id).delete(); },
  };
}

let storagePromise: Promise<Storage> | null = null;
/** The storage to use in this view: account storage when the claude.ai viewer offers it, else the browser. */
export function getStorage(): Promise<Storage> {
  if (!storagePromise) storagePromise = cloudStorage().then(s => s ?? browserStorage).catch(() => browserStorage);
  return storagePromise;
}

// ---------------------------------------------------------------- files
/** Offer a file to the viewer: the claude.ai download prompt when hosted, a normal download locally. */
export async function downloadFile(filename: string, text: string): Promise<'saved' | 'declined' | 'failed'> {
  const use = claudeUse();
  if (use) {
    const dl = await use('downloads').catch(() => null);
    if (dl) {
      try { await dl.save({ filename, data: text }); return 'saved'; }
      catch (e: any) { return e?.code === 'declined' ? 'declined' : 'failed'; }
    }
    return 'failed';
  }
  const a = document.createElement('a');
  a.href = URL.createObjectURL(new Blob([text], { type: 'application/octet-stream' }));
  a.download = filename;
  a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 1000);
  return 'saved';
}
/** Hosted pages may only offer common file types, so a sketch goes out as .txt there. */
export const sketchFilename = (name: string) => `${safeName(name)}.${claudeUse() ? 'ino.txt' : 'ino'}`;
export const projectFilename = (name: string) => `${safeName(name)}.protosim.json`;
const safeName = (n: string) => (n.trim() || 'project').replace(/[^\w\- ]+/g, '').replace(/\s+/g, '-').toLowerCase().slice(0, 60) || 'project';
