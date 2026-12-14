// Headless checks: run each example's real firmware through the simulator, plus circuit-only part tests.
import { readFileSync, mkdtempSync, writeFileSync } from 'node:fs';
import { execFileSync } from 'node:child_process';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { EXAMPLES } from '../src/examples/projects';
import { Simulator } from '../src/sim/engine';
import { PARTS, PART_LIST } from '../src/parts';
import { buildNets, runErc } from '../src/netlist';
import { pruneJunctions, splitWire } from '../src/junction';
import { magnet, plugLinks, pluggedInto } from '../src/breadboard';
import { MqttBridge, PacketReader, mqttPackets } from '../src/sim/bridge';
import { MqttBroker } from '../src/sim/mqtt';
import { buildSheetMarkdown, makeBuildSheet, readiness } from '../src/buildsheet';
import type { PartInst, Project } from '../src/model';

let failures = 0, passes = 0;
const check = (name: string, cond: boolean, info = '') => { console.log(`${cond ? 'PASS' : 'FAIL'}  ${name} ${info}`); cond ? passes++ : failures++; };
const hexOf = (id: string) => readFileSync(`src/examples/${id}.hex`, 'utf8');
const fw = (id: string, ext: string) => { for (const f of ext === 'ino' ? [`firmware/${id}.ino`] : [`src/examples/${id}.hex`, `src/examples/${id}.esp32`]) { try { return readFileSync(f, 'utf8'); } catch { /* next */ } } return ''; };
const load = (id: string) => EXAMPLES.find(e => e.id === id)!.make(fw(id, 'ino'), fw(id, 'hex'));
const sim = (id: string) => { const p = load(id); return { p, s: new Simulator(p, p.firmware.hex) }; };
const run = (s: Simulator, ms: number) => { for (let t = 0; t < ms; t += 10) s.advance(10); };
const live = (s: Simulator, id: string) => s.snapshot().parts[id] ?? {};
const setProp = (p: Project, s: Simulator, id: string, patch: Record<string, any>) => {
  const part = p.parts.find(x => x.id === id)!; part.props = { ...part.props, ...patch }; s.update({ ...p });
};

/** circuit-only project: parts "id:type[:k=v,...]" and wires "a.pin-b.pin" */
function circuit(parts: string[], wires: string[], hex = ''): Project {
  const ps: PartInst[] = parts.map((d, i) => {
    const [id, type, kv] = d.split(':');
    const props = { ...PARTS[type].defaults, ...Object.fromEntries((kv ?? '').split(',').filter(Boolean).map(x => x.split('='))) };
    return { id, type, ref: id.toUpperCase(), x: i * 100, y: 0, rot: 0, props };
  });
  return { name: 't', parts: ps, wires: wires.map((w, i) => { const [a, b] = w.split('-'); const [pa, na] = a.split('.'), [pb, nb] = b.split('.'); return { id: `w${i}`, a: { part: pa, pin: na }, b: { part: pb, pin: nb } }; }), firmware: { source: '', hex } };
}

// ================================================================ firmware examples
{
  const { s } = sim('blink');
  const st: number[] = [];
  for (let i = 0; i < 6; i++) { run(s, 500); st.push((live(s, 'led1').duty ?? 0) > 0.5 ? 1 : 0); }
  check('blink toggles every 500 ms', new Set(st).size === 2, JSON.stringify(st));
}
{
  const { s } = sim('button');
  run(s, 50); const off = live(s, 'led1').duty ?? 1;
  s.setInput('sw1', 'btn', true); run(s, 50); const on = live(s, 'led1').duty ?? 0;
  s.setInput('sw1', 'btn', false); run(s, 50); const off2 = live(s, 'led1').duty ?? 1;
  check('button: press lights LED, release turns it off', off < 0.1 && on > 0.9 && off2 < 0.1, `${off} ${on} ${off2}`);
}
{
  const { p, s } = sim('dimmer');
  run(s, 400); const d1 = live(s, 'led1').duty ?? 0;
  setProp(p, s, 'pot1', { position: 90 }); run(s, 400); const d2 = live(s, 'led1').duty ?? 0;
  check('dimmer: serial output', /A0=\d+/.test(s.serial));
  check('dimmer: brighter at 90% than 35%', d2 > d1 + 0.3, `${d1.toFixed(2)} -> ${d2.toFixed(2)}`);
}
{
  const { s } = sim('traffic');
  const seen = new Set<string>();
  for (let i = 0; i < 12; i++) { run(s, 500); const on = ['led1', 'led2', 'led3'].filter(k => (live(s, k).duty ?? 0) > 0.5); if (on.length === 1) seen.add(on[0]); }
  check('traffic light cycles all 3 LEDs', seen.size === 3, [...seen].join(','));
}
{
  const { s } = sim('lcd');
  run(s, 1300);
  const t = live(s, 'lcd1').text ?? [];
  check('LCD line 1 = "Hello, IoT!"', t[0]?.trimEnd() === 'Hello, IoT!', JSON.stringify(t));
  check('LCD line 2 shows uptime', /^Uptime: \d+s/.test(t[1] ?? ''), JSON.stringify(t[1]));
  check('LCD backlight on', !!live(s, 'lcd1').on);
}
{
  const { p, s } = sim('dht');
  run(s, 400);
  check('DHT22 reads 24.0 C / 55.0 %', s.serial.includes('Temp: 24.0 C  Humidity: 55.0 %'), JSON.stringify(s.serial.slice(-60)));
  setProp(p, s, 'dht1', { temp: -5.5, hum: 81 }); run(s, 2200);
  check('DHT22 reads negative temp after change', s.serial.includes('Temp: -5.5 C  Humidity: 81.0 %'), JSON.stringify(s.serial.slice(-60)));
}
{
  const { p, s } = sim('ultrasonic');
  run(s, 300);
  const m1 = /Distance: (\d+) cm/.exec(s.serial);
  setProp(p, s, 'us1', { distance: 123 }); s.serial = ''; run(s, 600);
  const all = [...s.serial.matchAll(/Distance: (\d+) cm/g)].map(m => +m[1]);
  check('HC-SR04 measures 50 cm', !!m1 && Math.abs(+m1[1] - 50) <= 1, m1?.[0]);
  check('HC-SR04 measures 123 cm after change', all.length > 0 && Math.abs(all[all.length - 1] - 123) <= 1, String(all.slice(-2)));
}
{
  const { s } = sim('servo');
  const a: number[] = [];
  for (let i = 0; i < 40; i++) { run(s, 100); a.push(live(s, 'sv1').angle ?? -1); }
  check('servo sweeps 0..180°', Math.min(...a) < 15 && Math.max(...a) > 165, `${Math.min(...a).toFixed(0)}..${Math.max(...a).toFixed(0)}`);
}
{
  const { s } = sim('shift');
  const lit: string[] = [];
  for (let i = 0; i < 14; i++) { run(s, 80); const d = live(s, 'bar1').duties ?? []; lit.push(d.map((v, j) => (v > 0.5 ? j + 1 : 0)).filter(Boolean).join('+')); }
  check('74HC595 drives one bar segment at a time', lit.every(x => x && !x.includes('+')), lit.join(' '));
  check('74HC595 scans across segments', new Set(lit).size >= 5, `${new Set(lit).size} distinct`);
}
{
  const { s } = sim('keypad');
  run(s, 50); s.setInput('kp1', 'k11', true); run(s, 60); s.setInput('kp1', 'k11', false); run(s, 40);
  s.setInput('kp1', 'k32', true); run(s, 60); s.setInput('kp1', 'k32', false); run(s, 40);
  check('keypad reports 5 then #', /Key: 5[\s\S]*Key: #/.test(s.serial), JSON.stringify(s.serial));
}
{
  const { s } = sim('counter7');
  const seg = () => (live(s, 'ds1').duties ?? []).map(v => (v > 0.5 ? 1 : 0)).join('');
  run(s, 250); const zero = seg(); run(s, 350); seg(); run(s, 300); const one = seg();
  check('7-seg shows 0 (abcdef)', zero.startsWith('1111110'), zero);
  check('7-seg shows 1 (bc)', one.startsWith('0110000'), one);
}
{
  const { s } = sim('stepper');
  run(s, 1000);
  const a = live(s, 'm1').angle ?? 0;
  check('stepper turns ≈44° per second', a > 35 && a < 50, `${a.toFixed(1)}°`);
}
{
  const { p, s } = sim('motion');
  run(s, 100); const before = [live(s, 'k1').on, (live(s, 'led1').duty ?? 0) > 0.5];
  setProp(p, s, 'pir1', { motion: 'yes' }); run(s, 100);
  const during = [live(s, 'k1').on, (live(s, 'led1').duty ?? 0) > 0.5];
  setProp(p, s, 'pir1', { motion: 'no' }); run(s, 3400); live(s, 'led1'); run(s, 100);
  const after = [live(s, 'k1').on, (live(s, 'led1').duty ?? 0) > 0.5];
  check('PIR → relay → lamp', JSON.stringify([before, during, after]) === '[[false,false],[true,true],[false,false]]', JSON.stringify([before, during, after]));
  check('motion example logs over serial', s.serial.includes('Motion! Light ON') && s.serial.includes('Light OFF'));
}
{
  const { s } = sim('motor');
  const sp: number[] = [];
  for (let i = 0; i < 25; i++) { run(s, 200); sp.push(live(s, 'm1').spin ?? 0); }
  check('PWM + NPN ramps motor speed', Math.max(...sp) > 0.8 && Math.min(...sp) < 0.2, `${Math.min(...sp).toFixed(2)}..${Math.max(...sp).toFixed(2)}`);
}

// ================================================================ circuit-only part tests (no firmware)
{
  const results: string[] = [];
  for (const g of ['and', 'or', 'nand', 'nor', 'xor']) {
    let row = '';
    for (const [a, b] of [[0, 0], [0, 1], [1, 0], [1, 1]]) {
      const p = circuit([`v:vcc`, `g:gnd`, `x:${g}`, `pr:probe`], [`${a ? 'v.v' : 'g.g'}-x.a`, `${b ? 'v.v' : 'g.g'}-x.b`, 'x.y-pr.in']);
      const s = new Simulator(p, ''); s.advance(5);
      row += live(s, 'pr').reading === 'H' ? '1' : '0';
    }
    results.push(`${g}=${row}`);
  }
  check('logic gate truth tables', results.join(' ') === 'and=0001 or=0111 nand=1110 nor=1000 xor=0110', results.join(' '));
  const p = circuit(['v:vcc', 'x:not', 'pr:probe'], ['v.v-x.a', 'x.y-pr.in']);
  const s = new Simulator(p, ''); s.advance(5);
  check('NOT gate', live(s, 'pr').reading === 'L');
}
{
  // gate feedback chain: NOT -> NOT settles
  const p = circuit(['g:gnd', 'n1:not', 'n2:not', 'pr:probe'], ['g.g-n1.a', 'n1.y-n2.a', 'n2.y-pr.in']);
  const s = new Simulator(p, ''); s.advance(5);
  check('chained gates settle (NOT·NOT = buffer)', live(s, 'pr').reading === 'L');
}
{
  // NPN low-side switch: button -> 1k -> base; 5V -> 220 -> LED -> collector; emitter -> GND
  const p = circuit(['v:vcc', 'g:gnd', 'sw:button', 'rb:resistor:ohms=1000', 'q:npn', 'r:resistor', 'l:led'],
    ['v.v-sw.a', 'sw.b-rb.a', 'rb.b-q.b', 'q.e-g.g', 'v.v-r.a', 'r.b-l.a', 'l.k-q.c']);
  const s = new Simulator(p, '');
  s.advance(20); const off = live(s, 'l').duty ?? 0;
  s.setInput('sw', 'btn', true); s.advance(20); s.advance(20); const on = live(s, 'l').duty ?? 0;
  check('NPN transistor switches an LED', off < 0.1 && on > 0.9, `${off} -> ${on.toFixed(2)}`);
}
{
  const p = circuit(['v:vcc', 'g:gnd', 'sw:switch:state=on', 'q:nmos', 'm:dcmotor'], ['v.v-sw.a', 'sw.b-q.g', 'q.s-g.g', 'v.v-m.p', 'm.n-q.d']);
  const s = new Simulator(p, ''); s.advance(20); s.advance(20);
  check('N-MOSFET drives a DC motor', (live(s, 'm').spin ?? 0) > 0.9, String(live(s, 'm').spin));
}
{
  const volts = (type: string) => {
    const p = circuit(['v:vcc', 'g:gnd', `d:${type}`, 'vm:voltmeter'], ['v.v-d.a', 'd.k-vm.p', 'vm.n-g.g']);
    const s = new Simulator(p, ''); s.advance(20); s.advance(20);
    return live(s, 'vm').reading ?? '';
  };
  const si = volts('diode'), sc = volts('schottky');
  check('Schottky diode drops ≈0.3 V (silicon ≈0.7 V)', si === '4.30 V' && sc === '4.70 V', `${si} / ${sc}`);
}
{
  const spin = (gate: 'g.g' | 'v.v') => {
    const p = circuit(['v:vcc', 'g:gnd', 'q:pmos', 'm:dcmotor'], ['v.v-q.s', `${gate}-q.g`, 'q.d-m.p', 'm.n-g.g']);
    const s = new Simulator(p, ''); s.advance(20); s.advance(20);
    return live(s, 'm').spin ?? 0;
  };
  const on = spin('g.g'), off = spin('v.v');
  check('P-MOSFET high-side switch: gate low = on, gate high = off', on > 0.9 && off < 0.1, `${on} / ${off}`);
}
{
  const duty = (rating: string) => {
    const p = circuit(['v:vcc', 'g:gnd', `l:lamp:rating=${rating}`], ['v.v-l.a', 'l.b-g.g']);
    const s = new Simulator(p, ''); s.advance(20); s.advance(20);
    return live(s, 'l').duty ?? 0;
  };
  const a = duty('5'), b = duty('12');
  check('Lamp glows at its rated voltage, stays dark far below it', a > 0.9 && b < 0.1, `${a.toFixed(2)} / ${b.toFixed(2)}`);
}
{
  const p = circuit(['v:vcc', 'g:gnd', 'sw:switch:state=off', 'ri:resistor:ohms=330', 'oc:pc817', 'rp:resistor:ohms=10000', 'pr:probe'],
    ['v.v-sw.a', 'sw.b-ri.a', 'ri.b-oc.a', 'oc.k-g.g', 'v.v-rp.a', 'rp.b-oc.c', 'oc.c-pr.in', 'oc.e-g.g']);
  const s = new Simulator(p, ''); s.advance(20); s.advance(20);
  const off = live(s, 'pr').reading;
  setProp(p, s, 'sw', { state: 'on' }); s.advance(20); s.advance(20);
  const on = live(s, 'pr').reading;
  check('PC817 optocoupler pulls its output low only while the input LED is on', off === 'H' && on === 'L', `${off} -> ${on}`);
}
// ================================================================ breadboard
const BB = (x = 0, y = 0): PartInst => ({ id: 'bb', type: 'breadboard', ref: 'BB1', x, y, rot: 0, props: {} });
const on = (id: string, type: string, x: number, y: number, rot: 0 | 90 | 180 | 270 = 0, props: Record<string, any> = {}): PartInst => ({ id, type, ref: id.toUpperCase(), x, y, rot, props: { ...PARTS[type].defaults, ...props } });
const wire = (a: string, b: string, i: number) => { const [pa, na] = a.split('.'), [pb, nb] = b.split('.'); return { id: `w${i}`, a: { part: pa, pin: na }, b: { part: pb, pin: nb } }; };
{
  // hole a3 = (80,100), a6 = (140,100); LED at 270° has its anode 20 left of x and cathode 40 right of x, at y+30
  const p: Project = {
    name: 'bb', firmware: { source: '', hex: '' },
    parts: [BB(), on('v', 'vcc', 10, 10), on('g', 'gnd', 10, 40), on('r', 'resistor', 80, 90, 0, { ohms: 330 }), on('l', 'led', 160, 90, 270)],
    wires: [wire('v.v', 'bb.tp1', 0), wire('g.g', 'bb.tn1', 1), wire('bb.c3', 'bb.tp3', 2), wire('bb.c9', 'bb.tn3', 3)],
  };
  check('breadboard: part pins that sit in holes are detected', plugLinks(p).length === 4, String(plugLinks(p).length));
  const s = new Simulator(p, ''); s.advance(20); s.advance(20);
  check('breadboard: column strip + rails carry current to an LED', (live(s, 'l').duty ?? 0) > 0.9, String(live(s, 'l').duty));
  check('breadboard: plugged parts raise no floating-pin warnings', !runErc(p).some(x => x.id.startsWith('float-')), JSON.stringify(runErc(p).filter(x => x.id.startsWith('float-')).map(x => x.message)));
  check('breadboard: the plugged parts move with the board', pluggedInto(p, 'bb').sort().join() === 'l,r', pluggedInto(p, 'bb').join());
  const bs = makeBuildSheet(p);
  check('breadboard: not listed as a part to buy or as simulator-only', !bs.bom.some(b => /breadboard/i.test(b.part)) && !bs.virtualParts.some(v => /breadboard/i.test(v)));
}
{
  // probe at e3 (80,180) vs probe at b5 (120,120); 5 V jumpered to f3 and c5. e3 and f3 are on opposite sides of the centre gap.
  const p: Project = {
    name: 'bb', firmware: { source: '', hex: '' },
    parts: [BB(), on('v', 'vcc', 10, 10), on('pe', 'probe', 80, 170), on('pb', 'probe', 120, 110)],
    wires: [wire('v.v', 'bb.f3', 0), wire('v.v', 'bb.c5', 1)],
  };
  const s = new Simulator(p, ''); s.advance(20); s.advance(20);
  check('breadboard: e3 is not joined to f3 across the centre gap, b5 is joined to c5', live(s, 'pe').reading === 'Z' && live(s, 'pb').reading === 'H', `${live(s, 'pe').reading} / ${live(s, 'pb').reading}`);
}
{
  // resistor lying along a column (rotated 90°): both leads in strip 3 -> shorted
  const p: Project = { name: 'bb', firmware: { source: '', hex: '' }, parts: [BB(), on('r', 'resistor', 50, 120, 90)], wires: [] };
  const warn = runErc(p).find(x => x.id === 'strip-r');
  check('breadboard: ERC warns when a part has two pins in the same strip', !!warn && /same breadboard strip/.test(warn.message), warn?.message ?? 'no warning');
}
{
  // dropped half a hole off: the magnet moves it so both pins land in holes
  const p: Project = { name: 'bb', firmware: { source: '', hex: '' }, parts: [BB()], wires: [] };
  const t = magnet(p, 'resistor', 0, 90, 90);
  const q: Project = { ...p, parts: [BB(), on('r', 'resistor', t.x, t.y)] };
  check('breadboard: a part dropped between holes snaps into them', plugLinks(q).length === 2, `${t.x},${t.y}`);
  const far = magnet(p, 'resistor', 0, 900, 900);
  check('breadboard: far from the board nothing is nudged', far.x === 900 && far.y === 900);
}
{
  // 7-segment / DIP style part straddling the gap: a 74HC595-sized chip with rows 60 apart bridges e and f
  const p: Project = { name: 'bb', firmware: { source: '', hex: '' }, parts: [BB(), on('u', 'hc595', 30, 180)], wires: [] };
  check('breadboard: a DIP chip straddles the centre gap with all 16 pins in holes', plugLinks(p).length === 16, String(plugLinks(p).length));
}
{
  const p = load('breadboard'); const s = new Simulator(p, p.firmware.hex); s.advance(20); s.advance(20);
  check('breadboard example: green LED is lit', (live(s, 'led1').duty ?? 0) > 0.9, String(live(s, 'led1').duty));
}

{
  const out = (reg: string, volts: string) => {
    const p = circuit(['bt:battery:volts=' + volts, 'g:gnd', `u:${reg}`, 'vm:voltmeter'], ['bt.p-u.IN', 'bt.n-g.g', 'u.GND-g.g', 'u.OUT-vm.p', 'vm.n-g.g']);
    const s = new Simulator(p, ''); s.advance(20); s.advance(20);
    return live(s, 'vm').reading ?? '';
  };
  const a = out('reg7805', '9'), b = out('reg7805', '5'), c = out('ams1117', '5');
  check('7805 gives 5 V from 9 V and drops out (IN − 2 V) from 5 V', a === '5.00 V' && b === '3.00 V', `${a} / ${b}`);
  check('AMS1117 gives 3.3 V from 5 V', c === '3.30 V', c);
}
{
  const p = circuit(['v:vcc', 'g:gnd', 'sw:switch:state=on', 'k:relay', 'r:resistor', 'l:led'],
    ['v.v-k.VCC', 'g.g-k.GND', 'v.v-sw.a', 'sw.b-k.IN', 'v.v-k.COM', 'k.NO-r.a', 'r.b-l.a', 'l.k-g.g']);
  const s = new Simulator(p, ''); s.advance(20); s.advance(20);
  check('relay closes NO and lights a lamp', !!live(s, 'k').on && (live(s, 'l').duty ?? 0) > 0.9);
}
{
  const p = circuit(['b:battery:volts=9', 'g:gnd', 'm:voltmeter'], ['b.n-g.g', 'b.p-m.p', 'g.g-m.n']);
  const s = new Simulator(p, ''); s.advance(20); s.advance(20);
  check('battery + voltmeter reads 9.00 V', live(s, 'm').reading === '9.00 V', live(s, 'm').reading);
}
{
  const p = circuit(['v:vcc', 'g:gnd', 'x:ldr:light=60', 'm:voltmeter', 't:lm35:temp=25', 'm2:voltmeter'],
    ['v.v-x.VCC', 'g.g-x.GND', 'x.AO-m.p', 'g.g-m.n', 'v.v-t.VCC', 'g.g-t.GND', 't.OUT-m2.p', 'g.g-m2.n']);
  const s = new Simulator(p, ''); s.advance(20); s.advance(20);
  check('LDR module AO = 3.00 V at 60 %', live(s, 'm').reading === '3.00 V', live(s, 'm').reading);
  check('LM35 = 0.25 V at 25 °C', live(s, 'm2').reading === '0.25 V', live(s, 'm2').reading);
}
{
  const p = circuit(['v:vcc', 'g:gnd', 'd:diode', 'r:resistor', 'l:led', 'd2:diode', 'r2:resistor', 'l2:led'],
    ['v.v-d.a', 'd.k-r.a', 'r.b-l.a', 'l.k-g.g', 'v.v-d2.k', 'd2.a-r2.a', 'r2.b-l2.a', 'l2.k-g.g']);
  const s = new Simulator(p, ''); s.advance(20); s.advance(20);
  check('diode conducts forward, blocks reverse', (live(s, 'l').duty ?? 0) > 0.9 && (live(s, 'l2').duty ?? 0) < 0.1);
}
{
  const p = circuit(['v:vcc', 'g:gnd', 'r:resistor', 'x:rgbled'], ['v.v-r.a', 'r.b-x.g', 'x.com-g.g']);
  const s = new Simulator(p, ''); s.advance(20); s.advance(20);
  check('RGB LED: only green lit', JSON.stringify((live(s, 'x').duties ?? []).map(v => Math.round(v))) === '[0,1,0]');
}
{
  const p = circuit(['v:vcc', 'g:gnd', 'r:resistor', 'x:seg4', 'm:matrix8', 'r2:resistor'], ['v.v-r.a', 'r.b-x.a', 'x.D3-g.g', 'v.v-r2.a', 'r2.b-m.R2', 'm.C5-g.g']);
  const s = new Simulator(p, ''); s.advance(20); s.advance(20);
  const d = (live(s, 'x').duties ?? []).map(v => Math.round(v));
  const md = (live(s, 'm').duties ?? []).map(v => Math.round(v));
  check('4-digit 7-seg lights only digit 3 segment a', d[16] === 1 && d.reduce((a, b) => a + b, 0) === 1);
  check('8x8 matrix lights only R2/C5', md[8 + 4] === 1 && md.reduce((a, b) => a + b, 0) === 1);
}
{
  const p = circuit(['v:vcc', 'g:gnd', 'r:resistor', 'k:keypad', 'pr:probe', 'rp:resistor:ohms=10000'], ['k.R2-g.g', 'v.v-rp.a', 'rp.b-k.C3', 'k.C3-pr.in']);
  const s = new Simulator(p, ''); s.advance(20);
  const up = live(s, 'pr').reading;
  s.setInput('k', 'k12', true); s.advance(20); const down = live(s, 'pr').reading;
  check('keypad key merges row and column', up === 'H' && down === 'L', `${up} -> ${down}`);
}
{
  const p = circuit(['v:vcc', 'g:gnd', 'x:not', 'pr:probe'], ['v.v-g.g']);
  check('ERC flags 5V-to-GND short', runErc(p).some(e => e.severity === 'error' && /short/.test(e.message)));
  const q = load('blink'); q.wires = q.wires.filter(w => w.id !== 'w1' && w.id !== 'w2'); q.wires.push({ id: 'x', a: { part: 'uno', pin: 'D13' }, b: { part: 'led1', pin: 'a' } });
  check('ERC flags LED without resistor', runErc(q).some(e => /current-limiting/.test(e.message)));
  const s = new Simulator(q, q.firmware.hex); run(s, 100);
  check('runtime burn flag on LED driven with no resistor', s.snapshot().burned.includes('led1'));
  check('examples have no ERC errors/warnings', EXAMPLES.every(e => { const pr = load(e.id); const bad = runErc(pr).filter(x => x.severity !== 'info'); if (bad.length) console.log('   ', e.id, bad.map(b => b.message)); return !bad.length; }));
}

// ================================================================ I2C devices (real firmware + bundled libraries)
{
  const font = readFileSync('arduino/libraries/Adafruit_GFX/src/cf_font5x7.h', 'utf8');
  const glyphH = font.split('\n').find(l => l.includes('// 72 H'))!.match(/0x[0-9A-F]{2}/g)!.map(x => parseInt(x, 16));
  const { s } = sim('oled');
  run(s, 400);
  const l = live(s, 'oled1');
  check('OLED: Adafruit_SSD1306 init turns display on', !!l.on);
  check('OLED: "H" glyph drawn at (0,0) in display RAM', !!l.fb && glyphH.every((b, i) => l.fb![i] === b), `${[...(l.fb ?? []).slice(0, 5)]} vs ${glyphH}`);
  const glyph = (ch: string) => font.split('\n').find(l => l.includes(`// ${ch.charCodeAt(0)} ${ch}`))!.match(/0x[0-9A-F]{2}/g)!.map(x => parseInt(x, 16));
  const word = 'Hello, OLED!'.split('').flatMap(ch => [...glyph(ch), 0]);
  check('OLED: whole "Hello, OLED!" line matches the font (lowercase too)', word.every((b, i) => l.fb![i] === b), `${[...l.fb!.slice(6, 12)]} vs ${word.slice(6, 12)}`);
  check('OLED: orientation set upright (remap + COM reverse)', l.flip === 0, String(l.flip));
  const a = Array.from(l.fb!.slice(512, 1024)).join(); run(s, 200); const b = Array.from(live(s, 'oled1').fb!.slice(512, 1024)).join();
  check('OLED: animation updates the framebuffer', a !== b);
  check('OLED: serial reports ready', s.serial.includes('OLED ready'));
}
{
  const p = load('oled'); p.parts.find(x => x.id === 'oled1')!.props.address = '0x3D';
  const s = new Simulator(p, p.firmware.hex); run(s, 200);
  check('OLED at wrong address -> sketch reports not found', s.serial.includes('SSD1306 not found'), JSON.stringify(s.serial));
}
{
  const { s } = sim('lcdi2c');
  run(s, 1800);
  const l = live(s, 'lcd1');
  check('I2C LCD line 1 = "I2C LCD ready"', l.text?.[0].trimEnd() === 'I2C LCD ready', JSON.stringify(l.text));
  check('I2C LCD line 2 counts', /^Count: \d+/.test(l.text?.[1] ?? ''), JSON.stringify(l.text?.[1]));
  check('I2C LCD backlight on', !!l.on);
}
{
  const { p, s } = sim('bmp280');
  run(s, 400);
  const m = /Temp: ([\d.-]+) C  Pressure: ([\d.]+) hPa  Altitude: ([\d.-]+) m/.exec(s.serial);
  check('BMP280 reads 22.5 C / 1013.25 hPa / ~0 m', !!m && Math.abs(+m[1] - 22.5) < 0.05 && Math.abs(+m[2] - 1013.25) < 0.1 && Math.abs(+m[3]) < 1.5, m?.[0]);
  setProp(p, s, 'bmp1', { pressure: 900, temp: -3.2 }); s.serial = ''; run(s, 1100);
  const m2 = /Temp: ([\d.-]+) C  Pressure: ([\d.]+) hPa  Altitude: ([\d.-]+) m/.exec(s.serial);
  check('BMP280 follows changes: 900 hPa -> ~988 m, -3.2 C', !!m2 && Math.abs(+m2[2] - 900) < 0.1 && Math.abs(+m2[3] - 988) < 6 && Math.abs(+m2[1] + 3.2) < 0.05, m2?.[0]);
}
{
  const { p, s } = sim('mpu6050');
  run(s, 300);
  check('MPU6050 testConnection()', s.serial.includes('MPU6050 connected'), JSON.stringify(s.serial.slice(0, 40)));
  setProp(p, s, 'imu1', { ax: 0.5, ay: 0, az: 0.866, gz: 45 }); s.serial = ''; run(s, 300);
  const m = /pitch=([\d.-]+)  roll=([\d.-]+)  gyroZ=([\d.-]+)/.exec(s.serial);
  check('MPU6050 tilt 30° pitch, gyro Z 45 °/s', !!m && Math.abs(+m[1] - 30) < 0.5 && Math.abs(+m[2]) < 0.5 && Math.abs(+m[3] - 45) < 0.5, m?.[0]);
}
{
  const { p, s } = sim('i2cscan');
  run(s, 300);
  check('I2C scanner finds 0x3C, 0x68, 0x76', ['0x3C', '0x68', '0x76'].every(a => s.serial.includes(`Found I2C device at ${a}`)) && s.serial.includes('Done: 3 device(s)'), JSON.stringify(s.serial));
  const q = { ...p, wires: p.wires.filter(w => !(w.a.part === 'bmp1' && w.a.pin === 'SDA')) };
  check('ERC warns when an I2C device is missing SDA', runErc(q).some(e => /BMP|S\d/.test(e.message) && /SDA → A4/.test(e.message)), runErc(q).map(e => e.message).join(' | '));
  const s2 = new Simulator(q, q.firmware.hex); run(s2, 300);
  check('…and the scanner no longer finds it', s2.serial.includes('Done: 2 device(s)') && !s2.serial.includes('0x76'), JSON.stringify(s2.serial));
}

{
  // DS3231 RTC + ADS1115 ADC, compiled once from scripts/fixtures/i2cparts.ino
  const hex = readFileSync('scripts/fixtures/i2cparts.hex', 'utf8');
  const p = circuit(['uno:uno', 'rtc:ds3231', 'adc:ads1115'], [
    'uno.5V-rtc.VCC', 'uno.GND1-rtc.GND', 'uno.A4-rtc.SDA', 'uno.A5-rtc.SCL',
    'uno.5V-adc.VCC', 'uno.GND1-adc.GND', 'uno.A4-adc.SDA', 'uno.A5-adc.SCL',
  ], hex);
  const s = new Simulator(p, hex); run(s, 3600);
  check('DS3231 reports 12:00:00 and ticks to 12:00:03', /RTC 12:00:00/.test(s.serial) && /T 12:00:03/.test(s.serial), JSON.stringify(s.serial.split('\n').slice(0, 8)));
  check('ADS1115 reads A0 = 1.65 V (13200) and A2 = 2.5 V (20000)', /A0=13200/.test(s.serial) && /A2=20000/.test(s.serial), s.serial.split('\n').slice(1, 4).join(' | '));
}

// ================================================================ logic tools, flip-flops, counters, drivers (no firmware)
const reading = (s: Simulator, id: string) => s.snapshot().parts[id]?.reading;
const idle = (s: Simulator, ms: number) => { for (let t = 0; t < ms; t += 5) s.advance(5); };
{
  const p = circuit(['ls:logicstate', 'pr:probe'], ['ls.out-pr.in']);
  const s = new Simulator(p, ''); idle(s, 5); const a = reading(s, 'pr');
  setProp(p, s, 'ls', { state: '1' }); idle(s, 5); const b = reading(s, 'pr');
  check('Logic State drives 0 then 1', a === 'L' && b === 'H', `${a} -> ${b}`);
  const q = circuit(['lt:logictoggle', 'pr:probe'], ['lt.out-pr.in']);
  const s2 = new Simulator(q, ''); idle(s2, 5); const c = reading(s2, 'pr');
  s2.setInput('lt', 'btn', true); idle(s2, 5); const d = reading(s2, 'pr');
  check('Logic Toggle is 1 only while held', c === 'L' && d === 'H', `${c} -> ${d}`);
}
// ================================================================ analog solver, new parts, oscilloscope
{
  const p = circuit(['v:vcc', 'g:gnd', 'r1:resistor:ohms=10000', 'r2:resistor:ohms=4700', 'm:voltmeter'], ['v.v-r1.a', 'r1.b-r2.a', 'r2.b-g.g', 'r1.b-m.p', 'm.n-g.g']);
  const s = new Simulator(p, ''); idle(s, 60);
  check('voltage divider 10k / 4.7k from 5 V reads 1.60 V', live(s, 'm').reading === '1.60 V', live(s, 'm').reading);
  setProp(p, s, 'r2', { ohms: 10000 }); idle(s, 60);
  check('changing a resistor value changes the divider (2.50 V)', live(s, 'm').reading === '2.50 V', live(s, 'm').reading);
}
{
  const p = circuit(['v:vcc', 'g:gnd', 'r:resistor:ohms=220', 'l:led', 'a:ammeter'], ['v.v-a.p', 'a.n-r.a', 'r.b-l.a', 'l.k-g.g']);
  const s = new Simulator(p, ''); idle(s, 60);
  const i = live(s, 'l').amps ?? 0;
  check('LED current = (5 − 1.8) / 230 Ω ≈ 13.9 mA', Math.abs(i - 0.0139) < 0.0005, `${(i * 1000).toFixed(2)} mA`);
  check('ammeter in series reads the same current', live(s, 'a').reading === '13.9 mA', live(s, 'a').reading);
  setProp(p, s, 'l', { color: 'blue' }); idle(s, 60);
  check('blue LED (2.7 V) draws less current', (live(s, 'l').amps ?? 1) < 0.0105, `${((live(s, 'l').amps ?? 0) * 1000).toFixed(2)} mA`);
}
{
  const p = circuit(['v:vcc', 'g:gnd', 'r:resistor:ohms=10,power=0.25'], ['v.v-r.a', 'r.b-g.g']);
  const s = new Simulator(p, ''); idle(s, 20);
  const hw = s.snapshot().hw;
  check('resistor over its power rating is reported (2.5 W > 0.25 W)', hw.some(h => /dissipates 2\.5 W/.test(h.message)), JSON.stringify(hw.map(h => h.message)));
}
{
  const p = circuit(['v:vcc', 'g:gnd', 'f:fuse:amps=0.1', 'r:resistor:ohms=10,power=5', 'l:led', 'r2:resistor:ohms=330'], ['v.v-f.a', 'f.b-r.a', 'r.b-g.g', 'f.b-r2.a', 'r2.b-l.a', 'l.k-g.g']);
  const s = new Simulator(p, ''); idle(s, 20);
  check('fuse blows at 0.5 A (> 100 mA) and the LED behind it goes dark', !!live(s, 'f').burned && (live(s, 'l').duty ?? 1) < 0.05);
}
{
  // RC charging: 10 kΩ · 10 µF = 100 ms. After one time constant ≈ 63 % of 5 V.
  const p = circuit(['v:vcc', 'g:gnd', 'sw:switch:state=off', 'r:resistor:ohms=10000', 'c:capacitor:farads=0.00001', 'm:voltmeter'], ['v.v-sw.a', 'sw.b-r.a', 'r.b-c.a', 'c.b-g.g', 'r.b-m.p', 'm.n-g.g']);
  const s = new Simulator(p, ''); idle(s, 20);
  setProp(p, s, 'sw', { state: 'on' });
  const t0 = s.cycles;
  while (s.cycles - t0 < 0.1 * 16e6) s.advance(1);
  const v = s.snapshot().volts['c.a'] ?? 0;
  check('RC charge: 63 % of 5 V after one time constant (100 ms)', Math.abs(v - 3.16) < 0.1, `${v.toFixed(3)} V`);
  idle(s, 600);
  check('RC charge settles at 5 V', Math.abs((s.snapshot().volts['c.a'] ?? 0) - 5) < 0.02, String(s.snapshot().volts['c.a']));
}
{
  // generator: 1 kHz sine, 2 V peak, no offset -> scope Vpp 4 V, 1 kHz, RMS 1.414 V
  const p = circuit(['fg:funcgen:freq=1000,amp=2,offset=0', 'g:gnd', 'sc:scope:timebase=0.5'], ['fg.com-g.g', 'fg.out-sc.A', 'g.g-sc.GND']);
  const s = new Simulator(p, ''); idle(s, 50);
  const st = s.snapshot().parts['sc'].scope![0];
  check('function generator sine: scope Vpp 4.00 V', Math.abs(st.vpp - 4) < 0.05, st.vpp.toFixed(3));
  check('function generator sine: scope 1.000 kHz', Math.abs(st.hz - 1000) < 5, st.hz.toFixed(1));
  check('function generator sine: RMS 1.41 V, mean 0 V', Math.abs(st.rms - Math.SQRT2) < 0.03 && Math.abs(st.mean) < 0.03, `${st.rms.toFixed(3)} / ${st.mean.toFixed(3)}`);
  const tr = s.snapshot().parts['sc'].traces![0];
  check('scope draws the sine smoothly (many points, no flat steps)', tr.length > 100, String(tr.length));
  const trig = s.snapshot().parts['sc'].trig!;
  check('scope is triggered on channel A at the 50 % level (0 V)', trig.triggered && Math.abs(trig.level) < 0.05, JSON.stringify(trig));
}
{
  // low-amplitude square wave: 1.5 V, 250 Hz, 25 % duty -> frequency and duty still measured (old scope needed 2.5 V)
  const p = circuit(['ck:clockgen:freq=250,duty=25,amplitude=1.5', 'sc:scope:timebase=2'], ['ck.out-sc.A']);
  const s = new Simulator(p, ''); idle(s, 200);
  const st = s.snapshot().parts['sc'].scope![0];
  check('scope measures a 1.5 V clock: 250 Hz', Math.abs(st.hz - 250) < 1, st.hz.toFixed(2));
  check('scope measures duty 25 % and time-weighted mean 0.375 V', Math.abs(st.duty - 0.25) < 0.01 && Math.abs(st.mean - 0.375) < 0.02, `${st.duty.toFixed(3)} / ${st.mean.toFixed(3)}`);
  const tr = s.snapshot().parts['sc'].traces![0];
  const xs = tr.filter((pt, i) => i && pt[1] > 0.75 && tr[i - 1][1] < 0.75).map(pt => pt[0]);
  check('scope screen = 10 divisions × 2 ms: rising edges 4 ms (0.2 screen) apart', xs.length >= 3 && Math.abs(xs[1] - xs[0] - 0.2) < 0.01, xs.map(x => x.toFixed(3)).join(','));
  check('trigger puts a rising edge at 10 % of the screen', Math.abs(xs[0] - 0.1) < 0.01, xs[0]?.toFixed(3));
}
{
  // half-wave rectifier + smoothing capacitor: 12 V RMS 50 Hz -> ≈ 16.3 V peak minus a diode drop
  const p = circuit(['ac:acsource:vrms=12,freq=50', 'g:gnd', 'd:diode', 'c:elcap:farads=0.001,vmax=25', 'r:resistor:ohms=1000,power=1', 'sc:scope:timebase=10'],
    ['ac.b-g.g', 'ac.a-d.a', 'd.k-c.p', 'c.n-g.g', 'd.k-r.a', 'r.b-g.g', 'd.k-sc.A', 'ac.a-sc.B', 'g.g-sc.GND']);
  const s = new Simulator(p, ''); idle(s, 600);
  const st = s.snapshot().parts['sc'].scope!;
  check('AC source 12 V RMS: scope shows 33.9 Vpp', Math.abs(st[1].vpp - 33.94) < 0.3, st[1].vpp.toFixed(2));
  check('rectifier + 1000 µF: DC ≈ 15.3 V with small ripple', st[0].max > 15 && st[0].max < 16.2 && st[0].vpp < 0.6, `max ${st[0].max.toFixed(2)} ripple ${st[0].vpp.toFixed(3)}`);
}
{
  // full-wave bridge from a floating AC source
  const p = circuit(['ac:acsource:vrms=9,freq=50', 'g:gnd', 'br:bridge', 'r:resistor:ohms=1000,power=1', 'sc:scope:timebase=5'],
    ['ac.a-br.ac1', 'ac.b-br.ac2', 'br.n-g.g', 'br.p-r.a', 'r.b-g.g', 'br.p-sc.A', 'g.g-sc.GND']);
  const s = new Simulator(p, ''); idle(s, 300);
  const st = s.snapshot().parts['sc'].scope![0];
  check('bridge rectifier: 100 Hz humps, peak ≈ 12.7 − 1.4 V', Math.abs(st.hz - 100) < 2 && Math.abs(st.max - 11.3) < 0.3 && st.min > -0.05, `${st.hz.toFixed(1)} Hz, ${st.min.toFixed(2)}..${st.max.toFixed(2)} V`);
}
{
  const p = circuit(['r12:rail:volts=12', 'g:gnd', 'r:resistor:ohms=1000', 'z:zener:volts=5.1', 'm:voltmeter'], ['r12.v-r.a', 'r.b-z.k', 'z.a-g.g', 'r.b-m.p', 'm.n-g.g']);
  const s = new Simulator(p, ''); idle(s, 60);
  check('Zener 5.1 V clamps a 12 V supply through 1 kΩ', /^5\.1\d V$/.test(live(s, 'm').reading ?? ''), live(s, 'm').reading);
}
{
  // LM317: R1 = 240, R2 = 720 -> 1.25 * (1 + 3) = 5.00 V
  const p = circuit(['b:battery:volts=12', 'g:gnd', 'u:lm317', 'r1:resistor:ohms=240', 'r2:resistor:ohms=720', 'm:voltmeter'], ['b.n-g.g', 'b.p-u.IN', 'u.OUT-r1.a', 'r1.b-u.ADJ', 'u.ADJ-r2.a', 'r2.b-g.g', 'u.OUT-m.p', 'm.n-g.g']);
  const s = new Simulator(p, ''); idle(s, 60);
  check('LM317 with 240 Ω / 720 Ω gives 5.00 V', live(s, 'm').reading === '5.00 V', live(s, 'm').reading);
  setProp(p, s, 'b', { volts: 6 }); idle(s, 60);
  check('LM317 drops out (IN − 1.5 V) from 6 V', live(s, 'm').reading === '4.50 V', live(s, 'm').reading);
}
{
  // op-amp non-inverting amplifier, gain 1 + 10k/10k = 2: 1 V in -> 2 V out; comparator without feedback saturates
  const p = circuit(['v:vcc', 'g:gnd', 'r12:rail:volts=12', 'u:opamp', 'ra:resistor:ohms=10000', 'rb:resistor:ohms=10000', 'pot:pot:position=20', 'm:voltmeter'],
    ['r12.v-u.vp', 'u.vn-g.g', 'v.v-pot.vcc', 'pot.gnd-g.g', 'pot.sig-u.inp', 'u.out-ra.a', 'ra.b-u.inn', 'u.inn-rb.a', 'rb.b-g.g', 'u.out-m.p', 'm.n-g.g']);
  const s = new Simulator(p, ''); idle(s, 60);
  check('op-amp non-inverting ×2: 1.00 V in -> 2.00 V out', live(s, 'm').reading === '2.00 V', live(s, 'm').reading);
  setProp(p, s, 'pot', { position: 100 }); idle(s, 60);
  check('op-amp output saturates at V+ − 1.5 V (10.5 V)', live(s, 'm').reading === '10.00 V', live(s, 'm').reading);
}
{
  // 555 astable: R1 = 1k, R2 = 10k, C = 10 µF -> f = 1.44 / (21k · 10 µF) ≈ 6.86 Hz
  const p = circuit(['v:vcc', 'g:gnd', 'u:ne555', 'r1:resistor:ohms=1000', 'r2:resistor:ohms=10000', 'c:capacitor:farads=0.00001', 'sc:scope:timebase=100'],
    ['v.v-u.VCC', 'v.v-u.RESET', 'u.GND-g.g', 'v.v-r1.a', 'r1.b-u.DIS', 'u.DIS-r2.a', 'r2.b-u.THR', 'u.THR-u.TRIG', 'u.THR-c.a', 'c.b-g.g', 'u.OUT-sc.A', 'u.THR-sc.B', 'g.g-sc.GND']);
  const s = new Simulator(p, ''); idle(s, 2500);
  const st = s.snapshot().parts['sc'].scope!;
  check('555 astable ≈ 6.9 Hz (1.44 / ((R1 + 2R2)·C))', Math.abs(st[0].hz - 6.86) < 0.35, st[0].hz.toFixed(2));
  check('555 capacitor swings between ⅓ and ⅔ VCC', Math.abs(st[1].min - 1.67) < 0.15 && Math.abs(st[1].max - 3.33) < 0.15, `${st[1].min.toFixed(2)}..${st[1].max.toFixed(2)}`);
}
{
  // NPN in its active region: Ib = (5 − 0.65) / 470k ≈ 9.3 µA, hFE 150 -> Ic ≈ 1.39 mA, Vc = 5 − 1.39 mA · 1k ≈ 3.6 V
  const p = circuit(['v:vcc', 'g:gnd', 'rb:resistor:ohms=470000', 'rc:resistor:ohms=1000', 'q:npn', 'm:voltmeter'], ['v.v-rb.a', 'rb.b-q.b', 'q.e-g.g', 'v.v-rc.a', 'rc.b-q.c', 'q.c-m.p', 'm.n-g.g']);
  const s = new Simulator(p, ''); idle(s, 60);
  const v = parseFloat(live(s, 'm').reading ?? '0');
  check('NPN active region: collector at ≈3.6 V (hFE × Ib)', Math.abs(v - 3.61) < 0.05, live(s, 'm').reading);
  setProp(p, s, 'rb', { ohms: 4700 }); idle(s, 60);
  check('NPN saturates with a strong base drive (V_CE ≈ 0.15 V)', parseFloat(live(s, 'm').reading ?? '9') < 0.2, live(s, 'm').reading);
}
{
  // two batteries in series, floating, measured across both
  const p = circuit(['b1:battery:volts=1.5', 'b2:battery:volts=1.5', 'r:resistor:ohms=100', 'm:voltmeter', 'a:ammeter'], ['b1.p-b2.n', 'b2.p-a.p', 'a.n-r.a', 'r.b-b1.n', 'b2.p-m.p', 'b1.n-m.n']);
  const s = new Simulator(p, ''); idle(s, 60);
  check('two 1.5 V cells in series (floating) give 3.00 V', live(s, 'm').reading === '3.00 V', live(s, 'm').reading);
  check('…and push 30 mA through 100 Ω', live(s, 'a').reading === '30.0 mA', live(s, 'a').reading);
}
{
  const p = circuit(['v:vcc', 'g:gnd', 'r:resistor:ohms=10000', 't:ntc:temp=25', 'm:voltmeter', 'l:photores:light=50', 'r2:resistor:ohms=10000', 'm2:voltmeter'],
    ['v.v-r.a', 'r.b-t.a', 't.b-g.g', 'r.b-m.p', 'm.n-g.g', 'v.v-l.a', 'l.b-r2.a', 'r2.b-g.g', 'l.b-m2.p', 'm2.n-g.g']);
  const s = new Simulator(p, ''); idle(s, 60);
  check('NTC 10k at 25 °C in a 10k divider = 2.50 V', live(s, 'm').reading === '2.50 V', live(s, 'm').reading);
  setProp(p, s, 't', { temp: 50 }); idle(s, 60);
  check('NTC warmer -> lower resistance -> lower voltage', parseFloat(live(s, 'm').reading ?? '9') < 1.5, live(s, 'm').reading);
  const dark = parseFloat(live(s, 'm2').reading ?? '0');
  setProp(p, s, 'l', { light: 90 }); idle(s, 60);
  check('photoresistor: brighter -> higher divider voltage', parseFloat(live(s, 'm2').reading ?? '0') > dark + 1, `${dark} -> ${live(s, 'm2').reading}`);
}
{
  const p = circuit(['g:gnd', 'i:isource:amps=0.005', 'r:resistor:ohms=470', 'm:voltmeter'], ['i.n-g.g', 'i.p-r.a', 'r.b-g.g', 'r.a-m.p', 'm.n-g.g']);
  const s = new Simulator(p, ''); idle(s, 60);
  check('current source 5 mA into 470 Ω = 2.35 V', live(s, 'm').reading === '2.35 V', live(s, 'm').reading);
}
{
  // a load on a pot wiper pulls it down (10k pot at 50 % into 10k): 5 · (5k ∥ 10k) / (5k + 5k ∥ 10k) = 2.00 V
  const p = circuit(['v:vcc', 'g:gnd', 'pot:pot', 'r:resistor:ohms=10000', 'm:voltmeter'], ['v.v-pot.vcc', 'pot.gnd-g.g', 'pot.sig-r.a', 'r.b-g.g', 'pot.sig-m.p', 'm.n-g.g']);
  const s = new Simulator(p, ''); idle(s, 60);
  check('loaded potentiometer: 2.00 V instead of 2.50 V', live(s, 'm').reading === '2.00 V', live(s, 'm').reading);
}
{
  // AC coupling removes the DC part: 0..5 V square -> mean 2.5 V; inductor RL rise
  const p = circuit(['v:vcc', 'g:gnd', 'sw:switch:state=off', 'r:resistor:ohms=100', 'l:inductor:henry=0.1', 'a:ammeter'], ['v.v-sw.a', 'sw.b-r.a', 'r.b-a.p', 'a.n-l.a', 'l.b-g.g']);
  const s = new Simulator(p, ''); idle(s, 10);
  setProp(p, s, 'sw', { state: 'on' });
  const t0 = s.cycles;
  while (s.cycles - t0 < 0.001 * 16e6) s.advance(0.05);
  const i = s.snapshot().parts['l'].amps ?? 0;
  check('RL circuit: 63 % of 50 mA after L/R = 1 ms', Math.abs(i - 0.0316) < 0.002, `${(i * 1000).toFixed(2)} mA`);
}
{
  // Run/Stop freezes the scope picture
  const p = circuit(['ck:clockgen:freq=100', 'sc:scope:timebase=5'], ['ck.out-sc.A']);
  const s = new Simulator(p, ''); idle(s, 100);
  setProp(p, s, 'sc', { run: false }); s.snapshot(); idle(s, 100);
  const a = JSON.stringify(s.snapshot().parts['sc'].traces); idle(s, 37);
  check('scope Stop freezes the screen', a === JSON.stringify(s.snapshot().parts['sc'].traces));
}
{
  // a user's LED switch: base resistor tied to GND by mistake -> transistor off, ERC explains it
  const parts = ['b:battery:volts=4.9', 'g:gnd', 'r1:resistor:ohms=330', 'l:led', 'q:npn', 'r3:resistor:ohms=10000', 'sc:scope'];
  const bad = circuit(parts, ['b.p-r1.a', 'r1.b-l.a', 'l.k-q.c', 'q.e-g.g', 'r3.a-q.b', 'r3.b-g.g', 'b.n-g.g', 'l.k-sc.A', 'sc.GND-g.g']);
  const s1 = new Simulator(bad, ''); idle(s1, 50);
  const warn = runErc(bad).find(x => x.id === 'offctl-q');
  check('NPN with its base resistor to GND stays off, LED dark', (live(s1, 'l').duty ?? 1) < 0.01);
  check('…and the checker explains the base only reaches GND', !!warn && /base only connects to GND \(through R3\)/.test(warn.message), warn?.message);
  const good = circuit(parts, ['b.p-r1.a', 'r1.b-l.a', 'l.k-q.c', 'q.e-g.g', 'r3.a-q.b', 'r3.b-b.p', 'b.n-g.g', 'l.k-sc.A', 'sc.GND-g.g']);
  const s2 = new Simulator(good, ''); idle(s2, 50);
  check('base resistor to + instead: transistor saturates, LED lights', (live(s2, 'l').duty ?? 0) > 0.9 && !runErc(good).some(x => x.id === 'offctl-q'), String(live(s2, 'l').duty));
  check('examples raise no "transistor never turns on" warning', EXAMPLES.every(e => !runErc(load(e.id)).some(x => x.id.startsWith('offctl-'))));
}
{
  // wire-to-wire: a junction on the R -> LED wire, a voltmeter connected to it
  let p = circuit(['v:vcc', 'g:gnd', 'r:resistor:ohms=220', 'l:led', 'm:voltmeter'], ['v.v-r.a', 'r.b-l.a', 'l.k-g.g', 'm.n-g.g']);
  p.parts.find(x => x.id === 'l')!.x = 300; p.parts.find(x => x.id === 'l')!.y = 100;
  const wid = p.wires[1].id;
  const r = splitWire(p, wid, { x: 200, y: 50 })!;
  check('splitting a wire puts a junction on it and makes two wires', !!r && r.project.wires.length === p.wires.length + 1 && r.project.parts.some(x => x.type === 'junction'));
  p = { ...r.project, wires: [...r.project.wires, { id: 'wm', a: { part: 'm', pin: 'p' }, b: r.junction }] };
  const { netOf } = buildNets(p);
  check('junction joins all three wires into one net', netOf.get('r.b') === netOf.get('l.a') && netOf.get('m.p') === netOf.get('l.a'));
  const s = new Simulator(p, ''); idle(s, 30);
  check('voltmeter on the junction reads the LED anode voltage', live(s, 'm').reading === `${(s.snapshot().volts['l.a'] ?? 0).toFixed(2)} V` && parseFloat(live(s, 'm').reading ?? '0') > 1.7, live(s, 'm').reading);
  check('junction is not an ERC problem and not in the parts library', !runErc(p).some(x => x.partId === r.junction.part) && !PART_LIST.some(d => d.type === 'junction'));
  const back = pruneJunctions({ ...p, wires: p.wires.filter(w => w.id !== 'wm') });
  const nb = buildNets(back).netOf;
  check('removing the branch dissolves the junction back into one wire', !back.parts.some(x => x.type === 'junction') && back.wires.length === 4 && nb.get('r.b') === nb.get('l.a'));
}
{
  // like the browser: ~60 frames/s of advance() with a snapshot every other frame
  const { s } = sim('ne555');
  for (let k = 0; k < 180; k++) { s.advance(16.6667); if (k % 2) s.snapshot(); }
  const restarts = (s as unknown as { tick: { gen: number } }).tick.gen;
  const sn = s.snapshot(), tr = sn.parts['osc1'].traces![1];
  check('frequent snapshots do not restart the analog time steps', restarts < 50, String(restarts));
  check('555 example: capacitor trace covers the scope screen', tr.length > 50 && tr.filter(p => !Number.isNaN(p[1])).length / tr.length > 0.6, `${tr.length} points`);
  check('555 example blinks at ≈1.5 Hz', Math.abs(sn.parts['osc1'].scope![0].hz - 1.5) < 0.1, sn.parts['osc1'].scope![0].hz.toFixed(2));
}
{
  const { s } = sim('rcfilter'); run(s, 300);
  const st = s.snapshot().parts['osc1'].scope!;
  check('RC filter example: 100 Hz square in, capacitor reaches ≈4.9 V', Math.abs(st[0].hz - 100) < 1 && st[1].max > 4.8 && st[1].max < 5, `${st[0].hz.toFixed(1)} Hz, ${st[1].max.toFixed(2)} V`);
}
{
  // 10 Hz clock -> scope A; D flip-flop wired as divide-by-2 (Q̄ -> D) -> scope B
  const p = circuit(['ck:clockgen:freq=10', 'ff:dff', 'sc:scope:timebase=100', 'g:gnd'], ['ck.out-ff.CLK', 'ff.nQ-ff.D', 'ck.out-sc.A', 'ff.Q-sc.B', 'g.g-sc.GND']);
  const s = new Simulator(p, ''); idle(s, 1200);
  const tr = s.snapshot().parts['sc'].traces!;
  const rises = (pts: [number, number][]) => pts.filter((x, i) => i && x[1] >= 2.5 && pts[i - 1][1] < 2.5).length;
  check('Clock generator 10 Hz (scope reads ~10 Hz)', Math.abs(parseFloat(reading(s, 'sc') ?? '0') - 10) < 0.3, reading(s, 'sc'));
  check('D flip-flop divides the clock by 2', Math.abs(rises(tr[0]) - 2 * rises(tr[1])) <= 1 && rises(tr[1]) >= 4, `${rises(tr[0])} vs ${rises(tr[1])}`);
}
{
  // amplitude -> scope Vpp; AC voltmeter reads the RMS of the PWM centroid
  const p = circuit(['ck:clockgen:freq=10,amplitude=3', 'sc:scope:timebase=100'], ['ck.out-sc.A']);
  const s = new Simulator(p, ''); idle(s, 1200);
  const st = s.snapshot().parts['sc'].scope?.[0];
  check('Clock generator amplitude 3 V -> scope Vpp 3.00 V', !!st && Math.abs(st.vpp - 3) < 0.05, String(st?.vpp));

  const vm = (mode: string) => circuit(['ck:clockgen:freq=5000,duty=25,amplitude=4', 'g:gnd', `m:voltmeter:mode=${mode}`], ['ck.out-m.p', 'm.n-g.g']);
  const d = new Simulator(vm('DC'), ''); idle(d, 300);
  const a = new Simulator(vm('AC (RMS)'), ''); idle(a, 300);
  check('Voltmeter DC reads 1.00 V (25 % of 4 V)', live(d, 'm').reading === '1.00 V', live(d, 'm').reading);
  check('Voltmeter AC reads 1.73 V RMS', String(live(a, 'm').reading).startsWith('1.73 V~'), live(a, 'm').reading);
}
{
  // 1.8 V at the probe: high for TTL (1.4 V), indeterminate for CMOS (2.5 V)
  const mk = (threshold: string) => circuit(['ds:dcsource:volts=1.8', 'g:gnd', `pr:probe:threshold=${threshold}`],
    ['ds.p-pr.in', 'ds.n-g.g']);
  const cmos = new Simulator(mk('2.5'), ''); idle(cmos, 5);
  const ttl = new Simulator(mk('1.4'), ''); idle(ttl, 5);
  check('Probe logic family: 1.8 V is H for TTL, ? for CMOS', live(ttl, 'pr').reading === 'H' && live(cmos, 'pr').reading === '?', `${live(cmos, 'pr').reading} / ${live(ttl, 'pr').reading}`);
}
{
  const p = circuit(['ck:clockgen:freq=100', 'one:logicstate:state=1', 'ff:jkff', 'pr:probe'], ['ck.out-ff.CLK', 'one.out-ff.J', 'one.out-ff.K', 'ff.Q-pr.in']);
  const s = new Simulator(p, ''); const seen = new Set<string>();
  for (let i = 0; i < 20; i++) { idle(s, 7); seen.add(reading(s, 'pr')!); }
  check('JK flip-flop toggles with J=K=1', seen.has('H') && seen.has('L'));
}
{
  const outs = Array.from({ length: 10 }, (_, i) => `p${i}:probe`);
  const p = circuit(['v:vcc', 'g:gnd', 'ck:clockgen:freq=100', 'c:cd4017', ...outs], ['v.v-c.VDD', 'g.g-c.VSS', 'ck.out-c.CLK', ...Array.from({ length: 10 }, (_, i) => `c.Q${i}-p${i}.in`)]);
  const s = new Simulator(p, ''); const order: number[] = [];
  for (let k = 0; k < 14; k++) { idle(s, 10); const snap = s.snapshot().parts; const hi = Array.from({ length: 10 }, (_, i) => snap[`p${i}`].reading).flatMap((r, i) => (r === 'H' ? [i] : [])); if (hi.length === 1 && order[order.length - 1] !== hi[0]) order.push(hi[0]); }
  check('CD4017 walks Q0→Q9 and wraps, one output at a time', order.join(',').includes('7,8,9,0,1'), order.join(','));
}
{
  const p = circuit(['v:vcc', 'g:gnd', 'd:hc138', 'a0:logicstate:state=1', 'a1:logicstate:state=0', 'a2:logicstate:state=1', ...Array.from({ length: 8 }, (_, i) => `y${i}:probe`)],
    ['v.v-d.VCC', 'g.g-d.GND', 'g.g-d.E1', 'g.g-d.E2', 'v.v-d.E3', 'a0.out-d.A0', 'a1.out-d.A1', 'a2.out-d.A2', ...Array.from({ length: 8 }, (_, i) => `d.Y${i}-y${i}.in`)]);
  const s = new Simulator(p, ''); idle(s, 5); const snap = s.snapshot().parts;
  const lows = Array.from({ length: 8 }, (_, i) => snap[`y${i}`].reading).flatMap((r, i) => (r === 'L' ? [i] : []));
  check('74HC138: A=101 pulls only Y5 low', lows.join() === '5', lows.join());
}
{
  const p = circuit(['v:vcc', 'g:gnd', 'dec:cd4511', 'ds:seg7', 'A:logicstate:state=1', 'B:logicstate:state=1', 'C:logicstate:state=1', 'D:logicstate:state=0'],
    ['v.v-dec.VDD', 'g.g-dec.VSS', 'A.out-dec.A', 'B.out-dec.B', 'C.out-dec.C', 'D.out-dec.D', 'ds.com-g.g', ...['a', 'b', 'c', 'd', 'e', 'f', 'g'].map(x => `dec.${x}-ds.${x}`)]);
  const s = new Simulator(p, ''); idle(s, 20); idle(s, 20);
  const seg = (s.snapshot().parts['ds'].duties ?? []).slice(0, 7).map(v => (v > 0.5 ? 1 : 0)).join('');
  check('CD4511 shows BCD 7 on a 7-segment (a,b,c lit)', seg === '1110000', seg);
}
{
  const p = circuit(['bat:dcsource:volts=12', 'g:gnd', 'drv:l298n', 'm:dcmotor', 'in1:logicstate:state=1', 'in2:logicstate:state=0'],
    ['bat.n-g.g', 'bat.p-drv.VS', 'g.g-drv.GND', 'in1.out-drv.IN1', 'in2.out-drv.IN2', 'drv.OUT1-m.p', 'drv.OUT2-m.n']);
  const s = new Simulator(p, ''); idle(s, 30); idle(s, 30); const fwd = s.snapshot().parts['m'].spin ?? 0;
  setProp(p, s, 'in1', { state: '0' }); setProp(p, s, 'in2', { state: '1' }); idle(s, 30); idle(s, 30); const rev = s.snapshot().parts['m'].spin ?? 0;
  check('L298N drives the motor forward and in reverse', fwd > 0.9 && rev < -0.9, `${fwd} / ${rev}`);
}
{
  const p = circuit(['v:vcc', 'g:gnd', 'sw:spdt', 'ra:resistor', 'la:led', 'rb:resistor', 'lb:led'], ['v.v-sw.com', 'sw.a-ra.a', 'ra.b-la.a', 'la.k-g.g', 'sw.b-rb.a', 'rb.b-lb.a', 'lb.k-g.g']);
  const s = new Simulator(p, ''); idle(s, 20); idle(s, 20); const a = [s.snapshot().parts['la'].duty, s.snapshot().parts['lb'].duty].map(x => Math.round(x ?? 0)).join();
  setProp(p, s, 'sw', { pos: 'B' }); idle(s, 20); idle(s, 20); const b = [s.snapshot().parts['la'].duty, s.snapshot().parts['lb'].duty].map(x => Math.round(x ?? 0)).join();
  check('SPDT switch routes COM to A then B', a === '1,0' && b === '0,1', `${a} -> ${b}`);
}
{
  const p = load('logiclab'); const s = new Simulator(p, '');
  idle(s, 30); const off = s.snapshot().parts['led1'].duty ?? 0;
  setProp(p, s, 'ls1', { state: '1' }); setProp(p, s, 'ls2', { state: '1' }); idle(s, 30); idle(s, 30); const on = s.snapshot().parts['led1'].duty ?? 0;
  check('Logic lab example: 1 AND 1 lights the LED', off < 0.1 && on > 0.9, `${off} -> ${on}`);
  idle(s, 600); check('Logic lab example: scope shows the 10 Hz clock', /Hz/.test(reading(s, 'osc1') ?? ''), reading(s, 'osc1'));
}
{
  const results: string[] = [];
  for (const g of ['xnor', 'buf']) {
    let row = '';
    for (const [a, b] of [[0, 0], [0, 1], [1, 0], [1, 1]]) {
      const pins = g === 'buf' ? [`${a ? 'v.v' : 'g.g'}-x.a`, 'x.y-pr.in'] : [`${a ? 'v.v' : 'g.g'}-x.a`, `${b ? 'v.v' : 'g.g'}-x.b`, 'x.y-pr.in'];
      const s = new Simulator(circuit(['v:vcc', 'g:gnd', `x:${g}`, 'pr:probe'], pins), ''); idle(s, 5);
      row += reading(s, 'pr') === 'H' ? '1' : '0';
    }
    results.push(`${g}=${row}`);
  }
  check('XNOR and BUF gates', results.join(' ') === 'xnor=1001 buf=0011', results.join(' '));
}
{
  const p = circuit(['v:vcc', 'g:gnd', 'r:rain:wet=75', 'm:voltmeter', 'dsrc:dcsource:volts=7.5', 'm2:voltmeter', 't:touch', 'pt:probe', 'f:flame', 'pf:probe'],
    ['v.v-r.VCC', 'g.g-r.GND', 'r.AO-m.p', 'g.g-m.n', 'dsrc.n-g.g', 'dsrc.p-m2.p', 'g.g-m2.n', 'v.v-t.VCC', 'g.g-t.GND', 't.OUT-pt.in', 'v.v-f.VCC', 'g.g-f.GND', 'f.DO-pf.in']);
  const s = new Simulator(p, ''); idle(s, 20); idle(s, 20);
  check('Rain sensor AO = 1.25 V at 75 % wet', reading(s, 'm') === '1.25 V', reading(s, 'm'));
  check('DC source 7.5 V', reading(s, 'm2') === '7.50 V', reading(s, 'm2'));
  const t0 = reading(s, 'pt'); s.setInput('t', 'btn', true); idle(s, 5); const t1 = reading(s, 'pt');
  check('Touch sensor HIGH while touched', t0 === 'L' && t1 === 'H', `${t0} -> ${t1}`);
  const f0 = reading(s, 'pf'); setProp(p, s, 'f', { flame: 'yes' }); idle(s, 5); const f1 = reading(s, 'pf');
  check('Flame sensor DO goes LOW on flame', f0 === 'H' && f1 === 'L', `${f0} -> ${f1}`);
}


// ================================================================ hardware readiness + build sheet
{
  const hwp = (p: Project) => runErc(p).filter(e => e.kind === 'hardware');
  const has = (p: Project, re: RegExp, sev?: string) => hwp(p).some(e => re.test(e.message) && (!sev || e.severity === sev));
  check('HW: 5 V wired to an ESP32 GPIO is an error', has(circuit(['u:esp32', 'v:vcc'], ['u.D4-v.v']), /3\.3 V only/, 'error'));
  check('HW: 5 V-powered module output into ESP32 warns', has(circuit(['u:esp32', 'v:vcc', 'g:gnd', 'pir:pir'], ['v.v-pir.VCC', 'g.g-pir.GND', 'pir.OUT-u.D13', 'g.g-u.GND1']), /level shifter/, 'warning'), hwp(circuit(['u:esp32', 'v:vcc', 'g:gnd', 'pir:pir'], ['v.v-pir.VCC', 'g.g-pir.GND', 'pir.OUT-u.D13', 'g.g-u.GND1'])).map(e => e.message).join('|'));
  check('HW: same module on 3V3 is fine', !has(circuit(['u:esp32', 'g:gnd', 'pir:pir'], ['u.3V3-pir.VCC', 'g.g-pir.GND', 'pir.OUT-u.D13', 'g.g-u.GND1']), /level shifter/));
  check('HW: GPIO12 pull-up warns (boot strap)', has(circuit(['u:esp32', 'r:resistor:ohms=10000'], ['u.D12-r.a', 'u.3V3-r.b']), /GPIO12/));
  check('HW: LED on input-only GPIO34 is an error', has(circuit(['u:esp32', 'r:resistor', 'l:led', 'g:gnd'], ['u.D34-r.a', 'r.b-l.a', 'l.k-g.g']), /input-only/, 'error'));
  check('HW: duplicate I2C address is an error', has(circuit(['u:uno', 'o1:oled', 'o2:oled'], ['u.A4-o1.SDA', 'u.A5-o1.SCL', 'u.A4-o2.SDA', 'u.A5-o2.SCL']), /address conflict/, 'error'));
  check('HW: different I2C addresses are fine', !has(circuit(['u:uno', 'o1:oled', 'o2:oled:address=0x3D'], ['u.A4-o1.SDA', 'u.A5-o1.SCL', 'u.A4-o2.SDA', 'u.A5-o2.SCL']), /address conflict/));
  check('HW: battery without common GND warns', has(circuit(['u:uno', 'b:battery', 'm:dcmotor'], ['b.p-m.p', 'b.n-m.n']), /common ground/));
  check('HW: servo on ESP32 3V3 warns', has(circuit(['u:esp32', 's:servo'], ['u.3V3-s.VCC', 'u.D18-s.SIG']), /3V3 pin/), hwp(circuit(['u:esp32', 's:servo'], ['u.3V3-s.VCC', 'u.D18-s.SIG'])).map(e => e.message).join('|') + ' pins:' + PARTS.servo.pins.map(x => x.id + '/' + x.name).join(','));
  check('HW: Uno D0 in use gives info', has(circuit(['u:uno', 'b:button'], ['u.D0-b.a']), /USB serial/, 'info'));
  check('HW: examples have no hardware errors', EXAMPLES.every(e => { const bad = hwp(load(e.id)).filter(x => x.severity === 'error'); if (bad.length) console.log('   ', e.id, bad.map(b => b.message)); return !bad.length; }));

  const bs = makeBuildSheet(load('blink'));
  check('Build sheet BOM lists the LED and resistor', bs.bom.some(b => /LED/.test(b.part)) && bs.bom.some(b => b.part === 'Resistor' && b.value), JSON.stringify(bs.bom));
  check('Build sheet has a GND net and board pin map', bs.connections.some(c => c.net === 'GND') && bs.boardPins.length > 0, JSON.stringify(bs.connections));
  check('Build sheet leaves out power symbols', !bs.bom.some(b => /Ground|Supply/.test(b.part)));
  const md = buildSheetMarkdown(bs);
  check('Build sheet markdown has all sections', ['Bill of materials', 'Board pin map', 'Wiring list', 'Hardware readiness'].every(h => md.includes(h)) && readiness(bs).ready, md.slice(0, 300));
}

// ================================================================ ESP32 (WebAssembly runtime)
async function espSim(id: string) { const p = load(id); const s = new Simulator(p, p.firmware.hex); await s.espReady; return { p, s }; }
{
  const { s } = await espSim('esp32blink');
  check('ESP32 runtime starts', !!s.esp && !s.esp.error, s.esp?.error ?? '');
  run(s, 50);
  check('ESP32 Serial.println works', s.serial.includes('ESP32 ready'), JSON.stringify(s.serial.slice(0, 40)));
  const leds: number[] = [], board: number[] = [];
  for (let i = 0; i < 24; i++) { run(s, 50); const snap = s.snapshot(); leds.push(snap.parts['led1'].duty ?? 0); board.push(snap.parts['esp'].duty ?? 0); }
  check('ESP32 LEDC PWM fades the LED (brightness varies)', Math.max(...leds) > 0.6 && Math.min(...leds) < 0.3 && new Set(leds.map(v => Math.round(v * 10))).size >= 4, leds.map(v => v.toFixed(1)).join(' '));
  check('ESP32 on-board LED (GPIO2) blinks', board.some(v => v > 0.5) && board.some(v => v < 0.5));
  check('ESP32 Serial.printf + millis()', /uptime \d+ ms/.test(s.serial), JSON.stringify(s.serial.slice(-30)));
}
{
  const { p, s } = await espSim('esp32mqtt');
  run(s, 1600);
  check('ESP32 Wi-Fi connects and gets an IP', s.serial.includes('connected, IP 192.168.1.42'), JSON.stringify(s.serial.slice(0, 120)));
  check('ESP32 MQTT connects', s.serial.includes('MQTT connected'));
  run(s, 2600);
  const temps = s.broker.log.filter(m => m.topic === 'home/room/temperature').map(m => m.payload);
  check('ESP32 publishes DHT22 temperature over MQTT', temps.includes('24.0'), JSON.stringify(temps));
  check('ESP32 publishes humidity', s.broker.log.some(m => m.topic === 'home/room/humidity' && m.payload === '55.0'));
  const before = s.snapshot().parts['led1'].duty ?? 0;
  s.broker.connect('test-ui', () => {}); s.broker.publish('test-ui', 'home/room/led', 'on', false, 0);
  run(s, 100); run(s, 60);
  const after = s.snapshot().parts['led1'].duty ?? 0;
  check('MQTT message from the dashboard switches the ESP32 LED', before < 0.1 && after > 0.9 && s.serial.includes('<- home/room/led: on'), `${before} -> ${after}`);
  setProp(p, s, 'esp', { wifi: 'off' }); run(s, 500);
  const down = !s.esp!.mqttUp;
  setProp(p, s, 'esp', { wifi: 'on' }); s.serial = ''; run(s, 3000);
  check('ESP32 reconnects after a Wi-Fi outage', down && s.serial.includes('MQTT connected'), JSON.stringify(s.serial.slice(0, 80)));
  setProp(p, s, 'dht1', { temp: 31.5 }); run(s, 2200);
  check('ESP32 follows a sensor change (31.5 C published)', s.broker.log.some(m => m.topic === 'home/room/temperature' && m.payload === '31.5'));
}
{
  const font = readFileSync('arduino/libraries/Adafruit_GFX/src/cf_font5x7.h', 'utf8');
  const glyph = (ch: string) => font.split('\n').find(l => l.includes(ch === ' ' ? '// 32  ' : `// ${ch.charCodeAt(0)} ${ch}`))?.match(/0x[0-9A-F]{2}/g)?.map(x => parseInt(x, 16)) ?? [0, 0, 0, 0, 0];
  const { s } = await espSim('esp32oled');
  run(s, 400);
  const l = s.snapshot().parts['oled1'];
  const word = 'ESP32 + OLED'.split('').flatMap(ch => [...glyph(ch), 0]);
  check('ESP32 drives the OLED over I2C (GPIO21/22)', !!l.on && word.every((b, i) => l.fb![i] === b), `${[...(l.fb ?? []).slice(0, 6)]} vs ${word.slice(0, 6)}`);
  const line2 = 'ADC34: 2048'.split('').flatMap(ch => [...glyph(ch), 0]);
  const got = Array.from(l.fb!.slice(128, 128 + line2.length));
  check('ESP32 12-bit ADC reads the pot at 50% as 2048 (shown on the OLED)', line2.every((b, i) => got[i] === b), `${got.slice(36, 60)} vs ${line2.slice(36, 60)}`);
}

// ================================================================ boards & encoder (compiled on the fly)
function compile(src: string): string | null {
  try {
    const d = mkdtempSync(join(tmpdir(), 'cft-'));
    writeFileSync(join(d, 'm.c'), src);
    execFileSync('avr-gcc', ['-mmcu=atmega328p', '-DF_CPU=16000000UL', '-Os', '-Iscripts/fixtures', '-o', join(d, 'm.elf'), join(d, 'm.c')]);
    execFileSync('avr-objcopy', ['-O', 'ihex', '-R', '.eeprom', join(d, 'm.elf'), join(d, 'm.hex')]);
    return readFileSync(join(d, 'm.hex'), 'utf8');
  } catch { return null; }
}
{
  const hex = compile(`#include <avr/io.h>
#include <util/delay.h>
#include <stdio.h>
#include "uart.h"
int main(void){ char b[24]; int16_t pos=0; uint8_t last; uart_init(); PORTD|=(1<<PD2)|(1<<PD3)|(1<<PD4); _delay_ms(5); last=PIND&(1<<PD2);
 for(;;){ uint8_t clk=PIND&(1<<PD2); if(clk!=last && !clk){ if(PIND&(1<<PD3)) pos++; else pos--; snprintf(b,sizeof b,"pos=%d\\r\\n",pos); uart_puts(b);} last=clk;
  if(!(PIND&(1<<PD4))){ uart_puts("click\\r\\n"); while(!(PIND&(1<<PD4))); } } }`);
  if (!hex) check('encoder test firmware compiles (avr-gcc needed)', false);
  else {
    for (const board of ['uno', 'nano', 'promini']) {
      const pw = board === 'promini' ? 'VCC' : '5V';
      const p = circuit([`u:${board}`, 'e:encoder'], [`u.${pw}-e.VCC`, 'u.GND1-e.GND', 'u.D2-e.CLK', 'u.D3-e.DT', 'u.D4-e.SW'], hex);
      const s = new Simulator(p, hex); run(s, 20);
      s.setInput('e', 'cw', true); s.setInput('e', 'cw', false); run(s, 20);
      s.setInput('e', 'cw', true); s.setInput('e', 'cw', false); run(s, 20);
      s.setInput('e', 'ccw', true); s.setInput('e', 'ccw', false); run(s, 20);
      s.setInput('e', 'sw', true); run(s, 20); s.setInput('e', 'sw', false); run(s, 20);
      check(`encoder on ${board}: cw, cw, ccw, click`, /pos=1[\s\S]*pos=2[\s\S]*pos=1[\s\S]*click/.test(s.serial), JSON.stringify(s.serial));
    }
  }
}
{
  // Nano A6/A7 are analog-only inputs: joystick on A6/A7 read via ADC
  const hex = compile(`#include <avr/io.h>
#include <util/delay.h>
#include <stdio.h>
#include "uart.h"
static uint16_t rd(uint8_t ch){ ADMUX=(1<<REFS0)|ch; ADCSRA=(1<<ADEN)|(1<<ADSC)|7; while(ADCSRA&(1<<ADSC)); return ADC; }
int main(void){ char b[32]; uart_init(); for(;;){ snprintf(b,sizeof b,"x=%u y=%u\\r\\n",rd(6),rd(7)); uart_puts(b); _delay_ms(50);} }`);
  if (hex) {
    const p = circuit(['u:nano', 'j:joystick:x=25,y=100'], ['u.5V-j.VCC', 'u.GND1-j.GND', 'u.A6-j.VRX', 'u.A7-j.VRY'], hex);
    const s = new Simulator(p, hex); run(s, 120);
    const m = /x=(\d+) y=(\d+)/.exec(s.serial);
    check('Nano A6/A7 read a joystick (25%, 100%)', !!m && Math.abs(+m[1] - 256) < 6 && +m[2] > 1015, m?.[0]);
  }
}
{
  const p = circuit(['u:uno', 'bz:buzzer'], ['u.D8-bz.p', 'u.GND1-bz.n'], compile(`#include <avr/io.h>
#include <util/delay.h>
int main(void){ DDRB|=1; for(;;){ PORTB^=1; _delay_us(500);} }`) ?? '');
  const s = new Simulator(p, p.firmware.hex); run(s, 100); run(s, 50);
  const f = live(s, 'bz').freq ?? 0;
  check('buzzer measures a 1 kHz tone', Math.abs(f - 1000) < 60, `${f.toFixed(0)} Hz`);
}

{
  // runtime hardware checks: 5 V reaching an ESP32 pin while the sketch runs
  const p = load('esp32blink');
  const s0 = new Simulator(p, p.firmware.hex); await s0.espReady; run(s0, 100);
  check('HW runtime: clean example has no runtime warnings', !s0.snapshot().hw.length, JSON.stringify(s0.snapshot().hw));
  const esp = p.parts.find(x => x.type === 'esp32')!;
  const q: Project = { ...p, parts: [...p.parts, { id: 'v5', type: 'vcc', ref: 'VCC9', x: 0, y: 0, rot: 0, props: {} }], wires: [...p.wires, { id: 'wv', a: { part: 'v5', pin: 'v' }, b: { part: esp.id, pin: 'D27' } }] };
  const s = new Simulator(q, q.firmware.hex); await s.espReady; run(s, 100);
  check('HW runtime: 5 V on an ESP32 pin is reported', s.snapshot().hw.some(h => /D27 saw 5 V/.test(h.message)), JSON.stringify(s.snapshot().hw));
}

{
  // real-broker bridge, against an in-memory fake MQTT broker (no network)
  const sent: { type: number; topic?: string; payload?: string; filters?: string[] }[] = [];
  let sock: any = null;
  class FakeWS {
    readyState = 0; binaryType = ''; onopen: any; onmessage: any; onerror: any; onclose: any;
    reader = new PacketReader();
    constructor(public url: string, public proto: string[]) { sock = this; setTimeout(() => { this.readyState = 1; this.onopen?.(); }, 0); }
    send(b: Uint8Array) {
      for (const p of this.reader.push(b)) {
        const dec = new TextDecoder();
        if (p.type === 1) { this.recv(new Uint8Array([0x20, 2, 0, 0])); sent.push({ type: 1 }); }
        else if (p.type === 3) { const tl = (p.body[0] << 8) | p.body[1]; const topic = dec.decode(p.body.slice(2, 2 + tl)), payload = dec.decode(p.body.slice(2 + tl)); sent.push({ type: 3, topic, payload }); this.recv(mqttPackets.publish(topic, payload, false)); }
        else if (p.type === 8) { const f: string[] = []; let o = 2; while (o < p.body.length) { const l = (p.body[o] << 8) | p.body[o + 1]; f.push(dec.decode(p.body.slice(o + 2, o + 2 + l))); o += 3 + l; } sent.push({ type: 8, filters: f }); }
      }
    }
    recv(b: Uint8Array) { this.onmessage?.({ data: b.slice().buffer }); }
    close() { this.readyState = 3; }
  }
  const local = new MqttBroker(); const dev: string[] = [];
  local.connect('esp', (t, p) => dev.push(`${t}=${p}`)); local.subscribe('esp', 'home/room/led');
  const br = new MqttBridge(FakeWS as any); br.attach(local, () => 1);
  br.connect({ url: 'wss://broker.example.com/mqtt', prefix: 'ps/x' });
  await new Promise(r => setTimeout(r, 10));
  check('bridge: connects with MQTT subprotocol', br.status === 'connected' && sock.proto[0] === 'mqtt', br.message);
  check('bridge: subscribes to prefix/#', sent.some(p => p.type === 8 && p.filters?.[0] === 'ps/x/#'), JSON.stringify(sent));
  local.publish('esp', 'home/room/temperature', '24.0', false, 1);
  check('bridge: forwards sim publishes with the prefix', sent.some(p => p.type === 3 && p.topic === 'ps/x/home/room/temperature' && p.payload === '24.0'));
  check('bridge: drops its own echo', !local.log.some(m => m.from === 'bridge'));
  sock.recv(mqttPackets.publish('ps/x/home/room/led', 'on', false));
  check('bridge: real broker message reaches the device', dev.includes('home/room/led=on'), dev.join());
  check('bridge: ws:// is refused on an https page', (() => { const b2 = new MqttBridge(FakeWS as any); (globalThis as any).location = { protocol: 'https:' }; b2.connect({ url: 'ws://x' }); delete (globalThis as any).location; return b2.status === 'error'; })());
  br.disconnect();
}

console.log(`\n${passes} passed, ${failures} failed`);
process.exit(failures ? 1 : 0);
