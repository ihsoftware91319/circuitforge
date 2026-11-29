import { PARTS } from './parts';
import { pinKey, type Project } from './model';

export interface Problem {
  id: string;
  severity: 'error' | 'warning' | 'info';
  message: string;
  partId?: string;
}

/** Union-find over every pin; wires merge pins into nets. */
export function buildNets(project: Project) {
  const parent = new Map<string, string>();
  const find = (k: string): string => {
    let r = k;
    while (parent.get(r) !== r) r = parent.get(r)!;
    while (parent.get(k) !== r) { const n = parent.get(k)!; parent.set(k, r); k = n; }
    return r;
  };
  for (const p of project.parts) for (const pn of PARTS[p.type]?.pins ?? []) parent.set(`${p.id}.${pn.id}`, `${p.id}.${pn.id}`);
  for (const w of project.wires) {
    const a = pinKey(w.a), b = pinKey(w.b);
    if (parent.has(a) && parent.has(b)) parent.set(find(a), find(b));
  }
  const netOf = new Map<string, string>();
  const members = new Map<string, string[]>();
  for (const k of parent.keys()) {
    const r = find(k);
    netOf.set(k, r);
    (members.get(r) ?? members.set(r, []).get(r)!).push(k);
  }
  return { netOf, members };
}

/** Static electrical rule check – runs on every edit. */
export function runErc(project: Project): Problem[] {
  const out: Problem[] = [];
  const { netOf, members } = buildNets(project);
  const byId = new Map(project.parts.map(p => [p.id, p]));
  const defOf = (k: string) => PARTS[byId.get(k.split('.')[0])?.type ?? ''];
  const pinOf = (k: string) => k.split('.')[1];
  const isSupply = (k: string) => { const d = defOf(k); return !!d && (d.type === 'vcc' || d.type === 'vcc33' || !!d.board?.power[pinOf(k)]); };
  const isGnd = (k: string) => { const d = defOf(k); return !!d && (d.type === 'gnd' || !!d.board?.gnd.includes(pinOf(k))); };
  const isMcuIo = (k: string) => { const d = defOf(k); return !!d?.board && /^[DA]\d+$/.test(pinOf(k)); };
  const wired = new Set<string>();
  for (const w of project.wires) { wired.add(pinKey(w.a)); wired.add(pinKey(w.b)); }

  for (const [net, mem] of members) {
    if (mem.some(isSupply) && mem.some(isGnd)) out.push({ id: `short-${net}`, severity: 'error', message: 'A supply pin is wired directly to GND (short circuit).', partId: mem[0].split('.')[0] });
    const supplies = new Set(mem.filter(isSupply).map(k => (defOf(k).type === 'vcc33' || pinOf(k) === '3V3' ? 3.3 : 5)));
    if (supplies.size > 1) out.push({ id: `mix-${net}`, severity: 'error', message: '3.3 V and 5 V supplies are tied together.', partId: mem[0].split('.')[0] });
  }

  const boards = project.parts.filter(p => PARTS[p.type]?.board);
  const simBoards = boards.filter(p => PARTS[p.type].board!.mcu);
  if (!simBoards.length) out.push({ id: 'no-mcu', severity: 'info', message: boards.length ? 'This board has no emulator yet – only the circuit around it is simulated.' : 'No microcontroller on the canvas – only the circuit itself is simulated.' });
  if (simBoards.length > 1) out.push({ id: 'multi-mcu', severity: 'info', message: `Only ${simBoards[0].ref} runs firmware; other boards are passive.`, partId: simBoards[1].id });

  for (const p of project.parts) {
    const def = PARTS[p.type];
    if (!def) continue;
    if (!def.sim) out.push({ id: `nosim-${p.id}`, severity: 'info', message: `${p.ref} (${def.name}) has no simulation model yet – it is ignored while running.`, partId: p.id });

    if (p.type === 'led') {
      const a = netOf.get(`${p.id}.a`)!, k = netOf.get(`${p.id}.k`)!;
      const drivenA = members.get(a)!.some(m => isSupply(m) || isMcuIo(m));
      if (drivenA && members.get(k)!.some(isGnd)) out.push({ id: `led-${p.id}`, severity: 'warning', message: `${p.ref} has no current-limiting resistor in series – it would burn out.`, partId: p.id });
    }
    if (def.i2c) {
      const mcu = project.parts.find(q => PARTS[q.type]?.board?.mcu);
      if (mcu) {
        const onNet = (pin: string, target: string) => members.get(netOf.get(`${p.id}.${pin}`)!)!.includes(`${mcu.id}.${target}`);
        const bus = PARTS[mcu.type].board!.i2c ?? { sda: 'A4', scl: 'A5' };
        const nice = (id: string) => id.replace(/^D(\d+)$/, 'GPIO$1');
        const bad = [!onNet('SDA', bus.sda) && `SDA → ${nice(bus.sda)}`, !onNet('SCL', bus.scl) && `SCL → ${nice(bus.scl)}`].filter(Boolean);
        if (bad.length) out.push({ id: `i2c-${p.id}`, severity: 'warning', message: `${p.ref} is an I²C device: connect ${bad.join(' and ')} on ${mcu.ref}.`, partId: p.id });
      }
    }
    if (p.type === 'dcmotor') {
      const pm = members.get(netOf.get(`${p.id}.p`)!)!;
      if (pm.some(isMcuIo)) out.push({ id: `motor-${p.id}`, severity: 'warning', message: `${p.ref} is driven straight from a GPIO pin – real pins can't supply a motor. Use a transistor or driver.`, partId: p.id });
    }
    if (!def.board) {
      const opt = new Set(def.optional ?? []);
      const floating = def.pins.filter(pn => !opt.has(pn.id) && !wired.has(`${p.id}.${pn.id}`));
      if (floating.length) out.push({ id: `float-${p.id}`, severity: def.sim ? 'warning' : 'info', message: `${p.ref}: ${floating.length === 1 ? 'pin' : 'pins'} ${floating.map(f => f.name).join(', ')} not connected.`, partId: p.id });
    }
  }
  return out;
}
