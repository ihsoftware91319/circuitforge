import { PARTS } from './parts';
import { pinKey, type Project } from './model';
import { plugLinks, shortedInStrip, staticLinks } from './breadboard';

export interface Problem {
  id: string;
  severity: 'error' | 'warning' | 'info';
  message: string;
  partId?: string;
  /** 'hardware' = fine in simulation but would fail or cause damage on a real board */
  kind?: 'hardware';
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
  // breadboards: strips inside the board, and parts plugged into its holes
  for (const [x, y] of staticLinks(project)) {
    const a = pinKey(x), b = pinKey(y);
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
  for (const [a] of plugLinks(project)) wired.add(pinKey(a));   // plugged into a breadboard hole counts as connected
  for (const s of shortedInStrip(project)) {
    const p = byId.get(s.part)!, d = PARTS[p.type];
    const nm = (id: string) => d.pins.find(q => q.id === id)?.name ?? id;
    out.push({ id: `strip-${s.part}`, severity: 'warning', message: `${p.ref}: pins ${nm(s.a)} and ${nm(s.b)} are in the same breadboard strip, so the part is shorted out. Rotate it (R) or move one pin to another column.`, partId: s.part });
  }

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
    if (!def.board && !def.holes) {
      const opt = new Set(def.optional ?? []);
      const floating = def.pins.filter(pn => !opt.has(pn.id) && !wired.has(`${p.id}.${pn.id}`));
      if (floating.length) out.push({ id: `float-${p.id}`, severity: def.sim ? 'warning' : 'info', message: `${p.ref}: ${floating.length === 1 ? 'pin' : 'pins'} ${floating.map(f => f.name).join(', ')} not connected.`, partId: p.id });
    }
  }

  // a transistor whose control pin can only reach GND (through resistors) never switches on
  const THROUGH = new Set(['resistor', 'pot', 'slidepot', 'photores', 'ntc', 'ammeter', 'fuse', 'inductor', 'junction']);
  const INSTR = new Set(['voltmeter', 'scope', 'probe']);
  const groundLike = (k: string) => isGnd(k) || (['battery', 'dcsource'].includes(defOf(k)?.type ?? '') && pinOf(k) === 'n');
  for (const p of project.parts) {
    const ctl = p.type === 'npn' || p.type === 'tip120' ? 'b' : p.type === 'nmos' ? 'g' : null;
    if (!ctl) continue;
    const start = netOf.get(`${p.id}.${ctl}`);
    if (!start || (members.get(start)?.length ?? 0) < 2) continue;
    const seen = new Set([start]), queue = [start], via: string[] = [];
    let ground = false, drive = false;
    while (queue.length && !drive) {
      for (const k of members.get(queue.shift()!)!) {
        const d = defOf(k), part = byId.get(k.split('.')[0]);
        if (!d || !part || d.holes || part.id === p.id || INSTR.has(d.type)) continue;
        if (groundLike(k)) { ground = true; continue; }
        if (THROUGH.has(d.type)) {
          if (d.type !== 'junction' && !via.includes(part.ref)) via.push(part.ref);
          for (const q of d.pins) { const n = netOf.get(`${part.id}.${q.id}`); if (n && !seen.has(n)) { seen.add(n); queue.push(n); } }
          continue;
        }
        drive = true; break;
      }
    }
    if (ground && !drive) {
      const what = ctl === 'b' ? 'base' : 'gate';
      out.push({ id: `offctl-${p.id}`, severity: 'warning', partId: p.id,
        message: `${p.ref}: its ${what} only connects to GND${via.length ? ` (through ${via.join(', ')})` : ''}, so it never turns on and whatever it switches stays off. Connect the ${what} resistor to the + supply, a switch or a microcontroller pin instead.` });
    }
  }

  out.push(...hardwareChecks(project, netOf, members));
  return out;
}

// ======================================================================= hardware readiness
const ESP_GPIO: Record<string, number> = { VP: 36, VN: 39, TX0: 1, RX0: 3, TX2: 17, RX2: 16 };
export const espGpio = (pin: string) => { const d = /^D(\d+)$/.exec(pin); return d ? +d[1] : ESP_GPIO[pin]; };
const gpioName = (pin: string) => { const g = espGpio(pin); return g === undefined ? pin : `GPIO${g}`; };
const POWER_IN = /^(VCC|VDD|VS|V\+|\+Vs|\+)$/;

/** Static checks for things that simulate fine but go wrong (or break parts) on real hardware. */
export function hardwareChecks(project: Project, netOf: Map<string, string>, members: Map<string, string[]>): Problem[] {
  const out: Problem[] = [];
  const byId = new Map(project.parts.map(p => [p.id, p]));
  const partOf = (k: string) => byId.get(k.split('.')[0]);
  const defOf = (k: string) => PARTS[partOf(k)?.type ?? ''];
  const pinOf = (k: string) => k.split('.')[1];
  const pinName = (k: string) => defOf(k)?.pins.find(p => p.id === pinOf(k))?.name ?? pinOf(k);
  const net = (k: string) => members.get(netOf.get(k) ?? '') ?? [];
  const hw = (id: string, severity: Problem['severity'], message: string, partId?: string) => out.push({ id: `hw-${id}`, severity, message, partId, kind: 'hardware' });

  /** voltage a pin supplies (if it is a supply), else undefined */
  const supplyV = (k: string): number | undefined => {
    const part = partOf(k), d = defOf(k); if (!part || !d) return undefined;
    if (d.type === 'vcc') return 5;
    if (d.type === 'vcc33') return 3.3;
    if ((d.type === 'battery' || d.type === 'dcsource') && pinOf(k) === 'p') return parseFloat(part.props.volts) || 0;
    if (d.type === 'rail') return parseFloat(part.props.volts) || 0;
    // a generator's or AC source's peak voltage counts as well
    if (d.type === 'funcgen' && pinOf(k) === 'out') return Math.abs(parseFloat(part.props.offset) || 0) + Math.abs(parseFloat(part.props.amp) || 0);
    if (d.type === 'acsource') return (parseFloat(part.props.vrms) || 0) * Math.SQRT2;
    return d.board?.power[pinOf(k)];
  };
  const netMaxV = (k: string) => Math.max(0, ...net(k).map(supplyV).filter((v): v is number => v !== undefined));
  const isGnd = (k: string) => { const d = defOf(k); return !!d && (d.type === 'gnd' || !!d.board?.gnd.includes(pinOf(k))); };
  const netHasGnd = (k: string) => net(k).some(isGnd);

  const mcus = project.parts.filter(p => PARTS[p.type]?.board?.mcu);
  const esps = mcus.filter(p => PARTS[p.type].board!.mcu === 'esp32');

  for (const esp of esps) {
    const def = PARTS[esp.type];
    for (const pn of def.pins) {
      const g = espGpio(pn.id);
      if (g === undefined) continue;
      const k = `${esp.id}.${pn.id}`, mem = net(k);
      if (mem.length < 2) continue;
      // 1. 5 V straight onto a 3.3 V pin
      if (netMaxV(k) > 3.6) hw(`esp5v-${k}`, 'error', `${esp.ref} ${gpioName(pn.id)} is wired directly to ${netMaxV(k)} V. ESP32 pins are 3.3 V only (absolute max 3.6 V) – this can destroy the chip.`, esp.id);
      // 2. a part powered from 5 V whose signal pin drives this GPIO
      for (const m of mem) {
        const part = partOf(m), d = defOf(m);
        if (!part || !d || d.board || d.holes || m === k || POWER_IN.test(pinName(m)) || isGnd(m)) continue;
        if (['resistor', 'pot', 'slidepot', 'led', 'rgbled', 'diode', 'button', 'switch', 'tilt', 'dip4', 'keypad', 'spdt', 'probe', 'voltmeter', 'scope', 'npn', 'pnp', 'nmos', 'servo',
          'schottky', 'zener', 'capacitor', 'elcap', 'inductor', 'fuse', 'ntc', 'photores', 'buttonnc', 'ammeter', 'bridge', 'pmos', 'tip120', 'logicstate', 'logictoggle'].includes(d.type)) continue;
        const vin = d.pins.find(q => POWER_IN.test(q.name) || q.id === 'VCC' || q.id === 'VDD');
        if (!vin) continue;
        const v = netMaxV(`${part.id}.${vin.id}`);
        if (v > 3.6) hw(`esp5vdev-${m}-${k}`, 'warning', `${part.ref} (${d.name}) is powered from ${v} V, so its ${pinName(m)} pin can put ${v} V on ${esp.ref} ${gpioName(pn.id)}. Power it from 3V3 if it supports 3.3 V, or add a level shifter / divider.`, part.id);
      }
      // 3. boot-strapping pins
      const pulledUp = mem.some(m => supplyV(m) !== undefined && (supplyV(m) ?? 0) > 1) ||
        mem.some(m => defOf(m)?.type === 'resistor' && (() => { const other = `${partOf(m)!.id}.${pinOf(m) === 'a' ? 'b' : 'a'}`; return netMaxV(other) > 1; })());
      if (g === 12 && pulledUp) hw(`esp12-${esp.id}`, 'warning', `${esp.ref} GPIO12 is pulled high. GPIO12 must be LOW at power-up (it selects the flash voltage) – the board may not boot. Use another pin.`, esp.id);
      if (g === 2 && pulledUp) hw(`esp2-${esp.id}`, 'warning', `${esp.ref} GPIO2 is pulled high. It must be low or floating to enter upload mode – uploading may fail.`, esp.id);
      if (g === 1 || g === 3) hw(`espuart-${esp.id}-${g}`, 'info', `${esp.ref} ${pn.name} (GPIO${g}) is the USB serial port. Anything wired here can disturb uploads and the Serial Monitor.`, esp.id);
      if (g >= 34 && mem.some(m => ['led', 'rgbled', 'buzzer', 'relay', 'servo', 'dcmotor'].includes(defOf(m)?.type ?? '') || (defOf(m)?.type === 'resistor' && net(`${partOf(m)!.id}.${pinOf(m) === 'a' ? 'b' : 'a'}`).some(x => defOf(x)?.type === 'led'))))
        hw(`espin-${k}`, 'error', `${esp.ref} GPIO${g} is input-only on the ESP32 – it cannot drive ${mem.map(m => partOf(m)?.ref).filter((r, i, a) => r && r !== esp.ref && a.indexOf(r) === i).join(', ')}. Use an output-capable pin (e.g. GPIO4, 5, 13–33).`, esp.id);
    }
    // 6. loads on the 3.3 V regulator
    const v33 = net(`${esp.id}.3V3`);
    for (const m of v33) {
      const d = defOf(m);
      if (d && ['servo', 'stepper', 'dcmotor', 'relay'].includes(d.type)) hw(`esp33load-${m}`, 'warning', `${partOf(m)!.ref} (${d.name}) is powered from the ESP32's 3V3 pin. It needs 5 V and more current than the regulator gives – use VIN (USB 5 V) or an external supply with a common GND.`, partOf(m)!.id);
    }
  }

  for (const mcu of mcus.filter(p => PARTS[p.type].board!.mcu === 'atmega328p')) {
    for (const pin of ['D0', 'D1']) if (net(`${mcu.id}.${pin}`).length > 1) hw(`avruart-${mcu.id}-${pin}`, 'info', `${mcu.ref} ${pin} is the USB serial port (${pin === 'D0' ? 'RX' : 'TX'}). Disconnect it while uploading, and don't combine it with Serial.`, mcu.id);
    for (const m of net(`${mcu.id}.5V`)) if (defOf(m)?.type === 'servo') hw(`servo5v-${m}`, 'info', `${partOf(m)!.ref} runs from the board's 5V pin: fine for one small servo. For more (or bigger ones) use an external 5 V supply with a common GND.`, partOf(m)!.id);
  }

  // 7. I2C address conflicts
  for (const mcu of mcus) {
    const bus = PARTS[mcu.type].board!.i2c ?? { sda: 'A4', scl: 'A5' };
    const sdaNet = netOf.get(`${mcu.id}.${bus.sda}`);
    const seen = new Map<string, string>();
    for (const p of project.parts) {
      const d = PARTS[p.type];
      if (!d?.i2c || netOf.get(`${p.id}.SDA`) !== sdaNet) continue;
      const addr = String(p.props.address ?? '').toUpperCase().replace('0X', '0x');
      if (seen.has(addr)) hw(`i2caddr-${addr}-${p.id}`, 'error', `I²C address conflict: ${seen.get(addr)} and ${p.ref} both use ${addr}. Change one module's address (jumper / AD0 pin).`, p.id);
      else seen.set(addr, p.ref);
    }
  }

  // 8. a separate supply without a common ground
  if (mcus.length) for (const p of project.parts) {
    if (p.type !== 'battery' && p.type !== 'dcsource' && p.type !== 'isource') continue;
    if (net(`${p.id}.p`).length > 1 && !netHasGnd(`${p.id}.n`)) hw(`gnd-${p.id}`, 'warning', `${p.ref}'s − terminal is not connected to the board's GND. Everything it powers needs a common ground with the microcontroller, or signals between them won't work.`, p.id);
  }
  return out;
}
