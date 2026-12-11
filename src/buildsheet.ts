/**
 * Build sheet: everything needed to build the simulated circuit for real –
 * bill of materials, wiring list per net, board pin map and the hardware-readiness report.
 */
import type { Project } from './model';
import { PARTS } from './parts';
import { buildNets, runErc, type Problem } from './netlist';

/** parts that exist only in the simulator (power symbols, virtual instruments, logic tools) */
const VIRTUAL = new Set(['gnd', 'vcc', 'vcc33', 'breadboard']);
const isVirtual = (type: string) => VIRTUAL.has(type) || ['Logic tools', 'Instruments'].includes(PARTS[type]?.category ?? '');

export interface BomLine { qty: number; part: string; value: string; refs: string[] }
export interface Connection { net: string; pins: string[] }
export interface BuildSheet {
  name: string;
  bom: BomLine[];
  connections: Connection[];
  boardPins: { board: string; pin: string; to: string[] }[];
  problems: Problem[];
  virtualParts: string[];
}

const natural = (a: string, b: string) => a.localeCompare(b, undefined, { numeric: true });

export function makeBuildSheet(project: Project, runtime: Problem[] = []): BuildSheet {
  const byId = new Map(project.parts.map(p => [p.id, p]));
  const real = project.parts.filter(p => PARTS[p.type] && !isVirtual(p.type));

  // ---- BOM: group by part type + value
  const groups = new Map<string, BomLine>();
  for (const p of real) {
    const d = PARTS[p.type];
    const value = d.label?.({ ...d.defaults, ...p.props }) ?? (p.props.address ? `addr ${p.props.address}` : p.props.color ? String(p.props.color) : '');
    const key = `${d.name}|${value}`;
    const g = groups.get(key) ?? { qty: 0, part: d.name, value, refs: [] };
    g.qty++; g.refs.push(p.ref);
    groups.set(key, g);
  }
  const bom = [...groups.values()].map(g => ({ ...g, refs: g.refs.sort(natural) })).sort((a, b) => natural(a.refs[0], b.refs[0]));

  // ---- nets
  const { members } = buildNets(project);
  const label = (k: string) => {
    const [id, pin] = k.split('.');
    const p = byId.get(id)!, d = PARTS[p.type];
    const pn = d.pins.find(x => x.id === pin);
    return `${p.ref}.${pn?.name ?? pin}`;
  };
  const netName = (mem: string[]) => {
    for (const k of mem) {
      const p = byId.get(k.split('.')[0])!, d = PARTS[p.type];
      if (d.type === 'gnd' || d.board?.gnd.includes(k.split('.')[1])) return 'GND';
    }
    for (const k of mem) {
      const p = byId.get(k.split('.')[0])!, d = PARTS[p.type], pin = k.split('.')[1];
      if (d.type === 'vcc') return '5V';
      if (d.type === 'vcc33') return '3V3';
      if (d.board?.power[pin] !== undefined) return pin === 'VIN' ? 'VIN' : `${d.board.power[pin]}V`.replace('3.3V', '3V3');
    }
    const b = mem.find(k => PARTS[byId.get(k.split('.')[0])!.type].board);
    return b ? label(b) : '';
  };
  const connections: Connection[] = [];
  let n = 1;
  for (const mem of members.values()) {
    const pins = mem.filter(k => !isVirtual(byId.get(k.split('.')[0])!.type)).map(label).sort(natural);
    const name = netName(mem);
    // a single pin tied to a GND / supply symbol is still a connection to make
    if (pins.length < 2 && !(pins.length === 1 && ['GND', '5V', '3V3'].includes(name))) continue;
    connections.push({ net: name || `N${n++}`, pins });
  }
  // merge same-named supply nets (e.g. two separate GND symbols) for readability
  const merged = new Map<string, Connection>();
  for (const c of connections) {
    const ex = merged.get(c.net);
    if (ex && ['GND', '5V', '3V3', 'VIN'].includes(c.net)) ex.pins.push(...c.pins);
    else merged.set(merged.has(c.net) ? `${c.net}#${n++}` : c.net, c);
  }
  const order = (x: string) => x === 'GND' ? 0 : ['5V', '3V3', 'VIN'].includes(x) ? 1 : 2;
  const conns = [...merged.values()].map(c => ({ ...c, pins: [...new Set(c.pins)].sort(natural) }))
    .sort((a, b) => order(a.net) - order(b.net) || natural(a.net, b.net));

  // ---- board pin map
  const boardPins: BuildSheet['boardPins'] = [];
  for (const b of real.filter(p => PARTS[p.type].board)) {
    const d = PARTS[b.type];
    for (const pn of d.pins) {
      const mem = [...members.values()].find(m => m.includes(`${b.id}.${pn.id}`)) ?? [];
      const to = mem.filter(k => !k.startsWith(`${b.id}.`) && !isVirtual(byId.get(k.split('.')[0])!.type)).map(label).sort(natural);
      const supply = mem.some(k => ['gnd', 'vcc', 'vcc33'].includes(byId.get(k.split('.')[0])!.type));
      if (to.length || supply) boardPins.push({ board: b.ref, pin: pn.name, to: to.length ? to : [netName(mem)] });
    }
  }

  const problems = [...runtime, ...runErc(project)].sort((a, b) => 'ewi'.indexOf(a.severity[0]) - 'ewi'.indexOf(b.severity[0]));
  const virtualParts = project.parts.filter(p => PARTS[p.type] && isVirtual(p.type) && !VIRTUAL.has(p.type)).map(p => `${p.ref} (${PARTS[p.type].name})`);
  return { name: project.name, bom, connections: conns, boardPins, problems, virtualParts };
}

export function readiness(sheet: BuildSheet) {
  const errors = sheet.problems.filter(p => p.severity === 'error').length;
  const warnings = sheet.problems.filter(p => p.severity === 'warning').length;
  return { errors, warnings, ready: errors === 0 && warnings === 0, verdict: errors ? 'Not ready – fix the errors before building' : warnings ? 'Buildable, but check the warnings' : 'Ready to build' };
}

export function buildSheetMarkdown(s: BuildSheet): string {
  const r = readiness(s);
  const esc = (x: string) => x.replace(/\|/g, '\\|');
  const L: string[] = [];
  L.push(`# Build sheet – ${s.name}`, '', `Generated by ProtoSim IoT on ${new Date().toLocaleString()}.`, '');
  L.push(`## Hardware readiness: ${r.verdict}`, '');
  L.push(`${r.errors} error(s), ${r.warnings} warning(s).`, '');
  for (const p of s.problems) L.push(`- **${p.severity.toUpperCase()}**: ${p.message}`);
  if (s.problems.length) L.push('');
  L.push('## Bill of materials', '', '| Qty | Part | Value | References |', '|---:|---|---|---|');
  for (const b of s.bom) L.push(`| ${b.qty} | ${esc(b.part)} | ${esc(b.value)} | ${b.refs.join(', ')} |`);
  L.push('', 'Plus: breadboard, jumper wires, USB cable for the board.');
  if (s.virtualParts.length) L.push('', `Not built (simulator-only instruments): ${s.virtualParts.join(', ')}.`);
  L.push('', '## Board pin map', '');
  if (s.boardPins.length) { L.push('| Board | Pin | Connects to |', '|---|---|---|'); for (const p of s.boardPins) L.push(`| ${p.board} | ${p.pin} | ${p.to.join(', ')} |`); }
  else L.push('No board in this circuit.');
  L.push('', '## Wiring list (one line per net)', '');
  for (const c of s.connections) L.push(`- **${c.net}**: ${c.pins.join(' — ')}`);
  L.push('');
  return L.join('\n');
}
