import { create } from 'zustand';
import { PARTS } from './parts';
import { partBox, snap, type PartInst, type PinRef, type Project, type Pt, type Rot } from './model';
import { EXAMPLE_LIST, loadExample } from './examples';
import { pruneJunctions, splitWire } from './junction';
import { NEW_SKETCH } from './arduinoApi';

export type Selection = { kind: 'part' | 'wire'; id: string } | null;
export interface View { x: number; y: number; k: number }

const LS = {
  get<T>(k: string, d: T): T { try { const v = localStorage.getItem(k); return v ? (JSON.parse(v) as T) : d; } catch { return d; } },
  set(k: string, v: unknown) { try { localStorage.setItem(k, JSON.stringify(v)); } catch { /* ignore */ } },
};

const uid = (p: string) => `${p}${Math.random().toString(36).slice(2, 7)}`;

function validProject(p: any): p is Project {
  return p && Array.isArray(p.parts) && Array.isArray(p.wires) && p.parts.every((x: PartInst) => PARTS[x.type]);
}

const INITIAL = initialProject();
const INITIAL_SAVED = LS.get<{ id: string | null; clean: boolean }>('cf.session', { id: null, clean: false });

function initialProject(): Project {
  const saved = LS.get<Project | null>('cf.project', null);
  if (validProject(saved) && saved.parts.length) return { ...saved, firmware: saved.firmware ?? { source: '', hex: '' } };
  return loadExample('traffic');
}

interface State {
  project: Project;
  selection: Selection;
  past: Project[];
  future: Project[];
  view: View;
  canvasSize: { w: number; h: number };
  favorites: string[];
  recents: string[];
  theme: 'dark' | 'light';
  paletteOpen: boolean;
  /** id of the saved project this design came from (null = never saved) */
  savedId: string | null;
  /** the project object as last saved/opened – unsaved changes = project !== savedRef */
  savedRef: Project | null;
  projectsOpen: boolean;
  examplesOpen: boolean;
  setExamplesOpen(o: boolean): void;
  buildSheetOpen: boolean;
  /** phone layout: which full-screen pane is showing */
  mobilePane: 'canvas' | 'parts' | 'edit' | 'code' | 'monitor';
  setMobilePane(p: 'canvas' | 'parts' | 'edit' | 'code' | 'monitor'): void;
  setBuildSheetOpen(o: boolean): void;
  /** 'save' asks for a name before the first save, 'saveAs' always */
  nameDialog: null | 'save' | 'saveAs';
  toast: { text: string; kind: 'ok' | 'error' } | null;
  setName(name: string): void;
  markSaved(id: string): void;
  setProjectsOpen(o: boolean): void;
  setNameDialog(d: State['nameDialog']): void;
  showToast(text: string, kind?: 'ok' | 'error'): void;
  rightTab: 'props' | 'outline' | 'code';
  bottomTab: 'logic' | 'scope' | 'serial' | 'iot' | 'problems';

  checkpoint(): void;
  undo(): void;
  redo(): void;
  select(s: Selection): void;
  addPart(type: string, x?: number, y?: number): string;
  movePart(id: string, x: number, y: number): void;
  moveParts(moves: { id: string; x: number; y: number }[]): void;
  rotateSelected(): void;
  deleteSelected(): void;
  duplicateSelected(): void;
  addWire(a: PinRef, b: PinRef, via?: Pt[]): void;
  /** put a junction on a wire at `at` (and connect `from` to it, if given); returns the junction pin */
  joinWire(wireId: string, at: Pt, from?: PinRef, via?: Pt[]): PinRef | null;
  setProps(id: string, patch: Record<string, any>, record?: boolean): void;
  setRef(id: string, ref: string): void;
  setFirmware(source: string, hex?: string): void;
  /** first board that has an emulator, else first board of any kind */
  targetBoard(): PartInst | undefined;
  loadProject(p: Project, savedId?: string | null): void;
  newProject(): void;
  loadExample(id: string): void;
  clearAll(): void;
  setView(v: View): void;
  setCanvasSize(w: number, h: number): void;
  fit(): void;
  focusPart(id: string): void;
  toggleFavorite(type: string): void;
  setTheme(t: 'dark' | 'light'): void;
  setPaletteOpen(o: boolean): void;
  setRightTab(t: State['rightTab']): void;
  setBottomTab(t: State['bottomTab']): void;
}

export const useStore = create<State>((set, get) => ({
  project: INITIAL,
  savedId: INITIAL_SAVED.id,
  savedRef: INITIAL_SAVED.clean ? INITIAL : null,
  projectsOpen: false,
  examplesOpen: false,
  setExamplesOpen(examplesOpen) { set({ examplesOpen }); },
  buildSheetOpen: false,
  mobilePane: 'canvas',
  nameDialog: null,
  toast: null,
  selection: null,
  past: [],
  future: [],
  view: { x: 40, y: 20, k: 1 },
  canvasSize: { w: 900, h: 600 },
  favorites: LS.get('cf.favs', ['led', 'resistor', 'uno']),
  recents: LS.get('cf.recents', []),
  theme: LS.get('cf.theme', 'dark'),
  paletteOpen: false,
  rightTab: 'props',
  bottomTab: 'logic',

  checkpoint() {
    const { project, past } = get();
    set({ past: [...past.slice(-80), project], future: [] });
  },
  undo() {
    const { past, project, future } = get();
    if (!past.length) return;
    set({ project: past[past.length - 1], past: past.slice(0, -1), future: [project, ...future], selection: null });
  },
  redo() {
    const { past, project, future } = get();
    if (!future.length) return;
    set({ project: future[0], future: future.slice(1), past: [...past, project], selection: null });
  },
  select(selection) { set({ selection }); },

  addPart(type, x, y) {
    const def = PARTS[type];
    const { project, view, canvasSize, recents } = get();
    get().checkpoint();
    let max = 0;
    for (const p of project.parts) if (PARTS[p.type].prefix === def.prefix) max = Math.max(max, parseInt(p.ref.slice(def.prefix.length)) || 0);
    const id = uid('p');
    const cx = x ?? (canvasSize.w / 2 - view.x) / view.k - def.w / 2;
    const cy = y ?? (canvasSize.h / 2 - view.y) / view.k - def.h / 2;
    const part: PartInst = { id, type, ref: `${def.prefix}${max + 1}`, x: snap(cx), y: snap(cy), rot: 0, props: { ...def.defaults } };
    set({ project: { ...project, parts: [...project.parts, part] }, selection: { kind: 'part', id }, recents: [type, ...recents.filter(r => r !== type)].slice(0, 6) });
    return id;
  },
  movePart(id, x, y) {
    const { project } = get();
    set({ project: { ...project, parts: project.parts.map(p => (p.id === id ? { ...p, x: snap(x), y: snap(y) } : p)) } });
  },
  moveParts(moves) {
    const { project } = get();
    const at = new Map(moves.map(m => [m.id, m]));
    set({ project: { ...project, parts: project.parts.map(p => { const m = at.get(p.id); return m ? { ...p, x: snap(m.x), y: snap(m.y) } : p; }) } });
  },
  rotateSelected() {
    const { selection, project } = get();
    if (selection?.kind !== 'part') return;
    get().checkpoint();
    set({ project: { ...project, parts: project.parts.map(p => (p.id === selection.id ? { ...p, rot: (((p.rot + 90) % 360) as Rot) } : p)) } });
  },
  deleteSelected() {
    const { selection, project } = get();
    if (!selection) return;
    get().checkpoint();
    if (selection.kind === 'wire') set({ project: pruneJunctions({ ...project, wires: project.wires.filter(w => w.id !== selection.id) }), selection: null });
    else set({
      project: pruneJunctions({ ...project, parts: project.parts.filter(p => p.id !== selection.id), wires: project.wires.filter(w => w.a.part !== selection.id && w.b.part !== selection.id) }),
      selection: null,
    });
  },
  duplicateSelected() {
    const { selection, project } = get();
    if (selection?.kind !== 'part') return;
    const src = project.parts.find(p => p.id === selection.id);
    if (src) { const id = get().addPart(src.type, src.x + 20, src.y + 20); get().setProps(id, src.props, false); }
  },
  joinWire(wireId, at, from, via) {
    const { project } = get();
    const r = splitWire(project, wireId, at);
    if (!r) return null;
    if (from && from.part === r.junction.part) return null;
    get().checkpoint();
    let wires = r.project.wires;
    if (from) {
      const dup = wires.some(w => (same(w.a, from) && same(w.b, r.junction)) || (same(w.a, r.junction) && same(w.b, from)));
      if (!dup) wires = [...wires, { id: uid('w'), a: from, b: r.junction, ...(via?.length ? { via } : {}) }];
    }
    set({ project: { ...r.project, wires } });
    return r.junction;
  },
  addWire(a, b, via) {
    const { project } = get();
    if (a.part === b.part && a.pin === b.pin) return;
    const dup = project.wires.some(w => (same(w.a, a) && same(w.b, b)) || (same(w.a, b) && same(w.b, a)));
    if (dup) return;
    get().checkpoint();
    set({ project: { ...project, wires: [...project.wires, { id: uid('w'), a, b, ...(via?.length ? { via } : {}) }] } });
  },
  setProps(id, patch, record = true) {
    if (record) get().checkpoint();
    const { project } = get();
    set({ project: { ...project, parts: project.parts.map(p => (p.id === id ? { ...p, props: { ...p.props, ...patch } } : p)) } });
  },
  setRef(id, ref) {
    get().checkpoint();
    const { project } = get();
    set({ project: { ...project, parts: project.parts.map(p => (p.id === id ? { ...p, ref } : p)) } });
  },
  setFirmware(source, hex) {
    const { project } = get();
    const fw = project.firmware;
    set({ project: { ...project, firmware: hex === undefined ? { ...fw, source } : { source, hex, built: source } } });
  },
  targetBoard() {
    const parts = get().project.parts;
    return parts.find(p => PARTS[p.type]?.board?.mcu) ?? parts.find(p => PARTS[p.type]?.board);
  },
  loadProject(p, savedId = null) {
    set({ project: p, selection: null, past: [], future: [], savedId, savedRef: savedId ? p : null });
    setTimeout(() => get().fit(), 0);
  },
  newProject() {
    get().loadProject({
      name: 'Untitled',
      parts: [{ id: 'uno', type: 'uno', ref: 'U1', x: 100, y: 200, rot: 0, props: {} }],
      wires: [],
      firmware: { source: NEW_SKETCH, hex: '', built: '' },
    });
  },
  setName(name) {
    const { project } = get();
    set({ project: { ...project, name: name.trim().slice(0, 120) || 'Untitled' } });
  },
  markSaved(id) { set({ savedId: id, savedRef: get().project }); },
  setProjectsOpen(projectsOpen) { set({ projectsOpen }); },
  setBuildSheetOpen(buildSheetOpen) { set({ buildSheetOpen }); },
  setMobilePane(mobilePane) { set(mobilePane === 'code' ? { mobilePane, rightTab: 'code' } : mobilePane === 'edit' ? { mobilePane, rightTab: get().rightTab === 'code' ? 'props' : get().rightTab } : { mobilePane }); },
  setNameDialog(nameDialog) { set({ nameDialog }); },
  showToast(text, kind = 'ok') {
    set({ toast: { text, kind } });
    clearTimeout(toastTimer);
    toastTimer = setTimeout(() => set({ toast: null }), kind === 'error' ? 6000 : 2500);
  },
  loadExample(id) { get().loadProject(loadExample(id)); },
  clearAll() {
    get().checkpoint();
    set({ project: { name: 'Untitled', parts: [], wires: [], firmware: get().project.firmware }, selection: null });
  },
  setView(view) { set({ view }); },
  setCanvasSize(w, h) { set({ canvasSize: { w, h } }); },
  fit() {
    const { project, canvasSize } = get();
    if (!project.parts.length) { set({ view: { x: 40, y: 20, k: 1 } }); return; }
    let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
    for (const p of project.parts) { const b = partBox(p, PARTS[p.type]); x0 = Math.min(x0, b.x); y0 = Math.min(y0, b.y - 14); x1 = Math.max(x1, b.x + b.w); y1 = Math.max(y1, b.y + b.h + 12); }
    const pad = 50;
    const k = Math.max(0.3, Math.min(1.8, Math.min((canvasSize.w - pad * 2) / (x1 - x0), (canvasSize.h - pad * 2) / (y1 - y0))));
    set({ view: { k, x: canvasSize.w / 2 - ((x0 + x1) / 2) * k, y: canvasSize.h / 2 - ((y0 + y1) / 2) * k } });
  },
  focusPart(id) {
    const { project, canvasSize, view } = get();
    const p = project.parts.find(q => q.id === id);
    if (!p) return;
    const b = partBox(p, PARTS[p.type]);
    set({ selection: { kind: 'part', id }, view: { ...view, x: canvasSize.w / 2 - b.cx * view.k, y: canvasSize.h / 2 - b.cy * view.k } });
  },
  toggleFavorite(type) {
    const { favorites } = get();
    set({ favorites: favorites.includes(type) ? favorites.filter(f => f !== type) : [...favorites, type] });
  },
  setTheme(theme) { set({ theme }); },
  setPaletteOpen(paletteOpen) { set({ paletteOpen }); },
  setRightTab(rightTab) { set({ rightTab }); },
  setBottomTab(bottomTab) { set({ bottomTab }); },
}));

let toastTimer: ReturnType<typeof setTimeout> | undefined;
const same = (a: PinRef, b: PinRef) => a.part === b.part && a.pin === b.pin;

// ---- persistence (debounced)
let timer: ReturnType<typeof setTimeout> | undefined;
useStore.subscribe((s, prev) => {
  if (s.theme !== prev.theme) { LS.set('cf.theme', s.theme); document.documentElement.dataset.theme = s.theme; }
  if (s.favorites !== prev.favorites) LS.set('cf.favs', s.favorites);
  if (s.recents !== prev.recents) LS.set('cf.recents', s.recents);
  if (s.project !== prev.project || s.savedRef !== prev.savedRef || s.savedId !== prev.savedId) {
    clearTimeout(timer);
    timer = setTimeout(() => { const st = useStore.getState(); LS.set('cf.project', st.project); LS.set('cf.session', { id: st.savedId, clean: st.project === st.savedRef }); }, 400);
  }
});
if (typeof document !== 'undefined') document.documentElement.dataset.theme = useStore.getState().theme;

export { EXAMPLE_LIST };
