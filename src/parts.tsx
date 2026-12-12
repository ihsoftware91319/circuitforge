import type { ReactNode } from 'react';
import { formatSI, type DrawCtx, type PartDef, type PinDef, type PropDef } from './model';

const STROKE = 'var(--part-stroke)';
const TEXT = 'var(--part-text)';
const MONO = 'ui-monospace, Menlo, monospace';

const pin = (id: string, name: string, x: number, y: number, kind: PinDef['kind'] = 'io'): PinDef => ({ id, name, x, y, kind });
/** a row of pins spaced 20 apart; "id:Name" lets the id differ from the label */
function row(specs: string[], y: number, x0 = 10, step = 20): PinDef[] {
  return specs.map((s, i) => {
    const [id, name] = s.includes(':') ? s.split(':') : [s, s];
    const kind: PinDef['kind'] = /^GND|VSS|^K$/.test(name) ? 'gnd' : /^(VCC|VDD|5V|3V3|3\.3V|VIN|V\+|RAW|VBUS|VSYS)$/.test(name) ? 'power' : 'io';
    return pin(id, name, x0 + i * step, y, kind);
  });
}

// ---------------------------------------------------------------- shared drawing helpers
/** keep text readable on parts rotated 180° */
const up = (c: { rot?: number }, x: number, y: number) => (c.rot === 180 ? `rotate(180 ${x} ${y - 3})` : undefined);
function pinLabels(c: DrawCtx, color = 'rgba(255,255,255,.85)', size = 6.5): ReactNode {
  const { pins, w, h } = c;
  return pins.map(p => {
    const [x, y, a] = p.y === h ? [p.x, h - 5, 'middle'] : p.y === 0 ? [p.x, 11, 'middle'] : p.x === 0 ? [4, p.y + 2, 'start'] : [w - 4, p.y + 2, 'end'];
    return <text key={p.id} x={x} y={y} textAnchor={a as any} fontSize={size} fill={color} fontFamily={MONO} transform={up(c, x as number, y as number)}>{p.name}</text>;
  });
}
/** a generic breakout-board module: coloured PCB, title, pin labels, optional extra artwork */
function module(title: string, color: string, sub?: string, extra?: (c: DrawCtx) => ReactNode, ink = '#fff') {
  return (c: DrawCtx): ReactNode => (
    <g>
      <rect width={c.w} height={c.h} rx={4} fill={color} stroke="rgba(0,0,0,.45)" strokeWidth={1.5} />
      {extra?.(c)}
      <text x={c.w / 2} y={c.h / 2 - (sub ? 2 : -3)} textAnchor="middle" fontSize={9.5} fontWeight={700} fill={ink} transform={up(c, c.w / 2, c.h / 2)}>{title}</text>
      {sub && <text x={c.w / 2} y={c.h / 2 + 9} textAnchor="middle" fontSize={6.5} fill={ink} opacity={0.75}>{sub}</text>}
      {pinLabels(c, ink === '#fff' ? 'rgba(255,255,255,.85)' : ink)}
    </g>
  );
}
function board(title: string, color: string, chip: string) {
  return (c: DrawCtx): ReactNode => (
    <g>
      <rect width={c.w} height={c.h} rx={6} fill={color} stroke="rgba(0,0,0,.5)" strokeWidth={2} />
      <rect x={4} y={4} width={c.w - 8} height={14} rx={2} fill="rgba(0,0,0,.35)" />
      <rect x={4} y={c.h - 18} width={c.w - 8} height={14} rx={2} fill="rgba(0,0,0,.35)" />
      <rect x={c.w / 2 - 30} y={c.h / 2 - 12} width={60} height={24} rx={2} fill="#1d1d22" stroke="#444" />
      <text x={c.w / 2} y={c.h / 2 + 3} textAnchor="middle" fontSize={6.5} fill="#aaa" fontFamily={MONO}>{chip}</text>
      <text x={c.w / 2} y={c.h / 2 - 18} textAnchor="middle" fontSize={9} fontWeight={700} fill="#fff" letterSpacing={1}>{title}</text>
      {c.pins.map(p => (
        <text key={p.id} x={p.x} y={p.y === 0 ? 14 : c.h - 8} textAnchor="middle" fontSize={5.5} fill="#e6f3f7" fontFamily={MONO}>{p.name}</text>
      ))}
    </g>
  );
}
const lead = (x1: number, y1: number, x2: number, y2: number) => <line key={`${x1},${y1},${x2},${y2}`} x1={x1} y1={y1} x2={x2} y2={y2} stroke="#999" strokeWidth={2} />;
const glow = (on: number, color: string) => (on > 0.02 ? { filter: `drop-shadow(0 0 ${2 + 6 * on}px ${color})` } : undefined);

// ---------------------------------------------------------------- boards
const unoPins: PinDef[] = [];
for (let i = 0; i <= 13; i++) unoPins.push(pin(`D${i}`, `D${i}`, 20 + i * 20, 0));
unoPins.push(pin('GND3', 'GND', 320, 0, 'gnd'));
unoPins.push(pin('5V', '5V', 20, 160, 'power'), pin('3V3', '3.3V', 40, 160, 'power'));
unoPins.push(pin('GND1', 'GND', 60, 160, 'gnd'), pin('GND2', 'GND', 80, 160, 'gnd'), pin('VIN', 'VIN', 100, 160, 'power'));
for (let i = 0; i <= 5; i++) unoPins.push(pin(`A${i}`, `A${i}`, 140 + i * 20, 160, 'analog'));

function drawUno({ w, h }: DrawCtx): ReactNode {
  return (
    <g>
      <rect width={w} height={h} rx={8} fill="#0f6e86" stroke="#0a4b5c" strokeWidth={2} />
      <rect x={6} y={10} width={w - 12} height={14} rx={2} fill="#0a2b33" />
      <rect x={6} y={h - 24} width={w - 12} height={14} rx={2} fill="#0a2b33" />
      <rect x={120} y={60} width={70} height={30} rx={2} fill="#1d1d22" stroke="#444" />
      <text x={155} y={79} textAnchor="middle" fontSize={8} fill="#aaa" fontFamily={MONO}>ATmega328P</text>
      <rect x={14} y={58} width={30} height={34} rx={2} fill="#cfd3d8" stroke="#888" />
      <text x={w / 2} y={50} textAnchor="middle" fontSize={11} fontWeight={700} fill="#e8f7fb" letterSpacing={2}>ARDUINO UNO</text>
      {unoPins.map(p => (
        <text key={p.id} x={p.x} y={p.y === 0 ? 20 : h - 14} textAnchor="middle" fontSize={7} fill="#cfeaf1" fontFamily={MONO}>{p.name}</text>
      ))}
      <circle cx={260} cy={110} r={3} fill="#2a2" opacity={0.9} />
      <text x={270} y={113} fontSize={6} fill="#cfeaf1">PWR</text>
    </g>
  );
}
const AVR_BOARD = { mcu: 'atmega328p' as const };

// ---------------------------------------------------------------- breadboard
// 30 columns x (a-e | f-j) plus four power rails, on the same 20-unit pitch as every DIP chip and module in the library.
// Holes in one column half (a-e or f-j) are connected; each rail row is one net. A part whose pins sit in the holes is wired in.
const BB_COLS = 30, BB_X0 = 40, BB_TOP = ['a', 'b', 'c', 'd', 'e'], BB_BOT = ['f', 'g', 'h', 'i', 'j'];
const BB_Y_TOP = 100, BB_Y_BOT = 240;
const BB_RAILS: { id: string; label: string; y: number; color: string; line: number }[] = [
  { id: 'tp', label: 'T+', y: 20, color: '#d64545', line: 10 }, { id: 'tn', label: 'T−', y: 40, color: '#3b78d8', line: 50 },
  { id: 'bp', label: 'B+', y: 380, color: '#d64545', line: 370 }, { id: 'bn', label: 'B−', y: 400, color: '#3b78d8', line: 410 },
];
/** rail holes come in groups of five with a gap between groups */
const railCols = Array.from({ length: BB_COLS }, (_, c) => c).filter(c => c % 6 !== 5);
const bbPins: PinDef[] = [];
for (let c = 1; c <= BB_COLS; c++) {
  const x = BB_X0 + (c - 1) * 20;
  BB_TOP.forEach((r, i) => bbPins.push({ id: `${r}${c}`, name: `${r}${c}`, x, y: BB_Y_TOP + i * 20, kind: 'passive', net: `t${c}` }));
  BB_BOT.forEach((r, i) => bbPins.push({ id: `${r}${c}`, name: `${r}${c}`, x, y: BB_Y_BOT + i * 20, kind: 'passive', net: `b${c}` }));
}
for (const r of BB_RAILS) railCols.forEach((c, i) => bbPins.push({ id: `${r.id}${i + 1}`, name: `${r.label} ${i + 1}`, x: BB_X0 + c * 20, y: r.y, kind: 'passive', net: r.id }));

function drawBreadboard({ w, h, pins }: DrawCtx): ReactNode {
  const label = { fontSize: 7, fill: '#8d8672', fontFamily: MONO } as const;
  return (
    <g>
      <rect width={w} height={h} rx={8} fill="#ebe7da" stroke="#b5ae95" strokeWidth={1.5} />
      <rect x={10} y={200} width={w - 20} height={20} rx={3} fill="#d6d0bb" />
      {BB_RAILS.map(r => <line key={r.id} x1={BB_X0 - 12} x2={w - BB_X0 + 12} y1={r.line} y2={r.line} stroke={r.color} strokeWidth={1.4} opacity={0.8} />)}
      {BB_RAILS.map(r => <text key={`l${r.id}`} x={14} y={r.y + 3} {...label} fontWeight={700} fill={r.color}>{r.label.endsWith('+') ? '+' : '−'}</text>)}
      {Array.from({ length: BB_COLS }, (_, i) => i + 1).filter(c => c === 1 || c % 5 === 0).map(c => (
        <g key={c}>
          <text x={BB_X0 + (c - 1) * 20} y={90} textAnchor="middle" {...label}>{c}</text>
          <text x={BB_X0 + (c - 1) * 20} y={BB_Y_BOT + 100} textAnchor="middle" {...label}>{c}</text>
        </g>
      ))}
      {[...BB_TOP.map((r, i) => [r, BB_Y_TOP + i * 20] as const), ...BB_BOT.map((r, i) => [r, BB_Y_BOT + i * 20] as const)].map(([r, y]) => (
        <g key={r}><text x={22} y={y + 2.5} textAnchor="middle" {...label}>{r}</text><text x={w - 22} y={y + 2.5} textAnchor="middle" {...label}>{r}</text></g>
      ))}
      {pins.map(p => <rect key={p.id} x={p.x - 3.5} y={p.y - 3.5} width={7} height={7} rx={1} fill="#3b3a36" />)}
    </g>
  );
}

// ---------------------------------------------------------------- passives
const BAND = ['#000', '#7b3f00', '#e11', '#f80', '#fd0', '#2a2', '#26f', '#a4f', '#888', '#fff'];
function bands(ohms: number): string[] {
  if (!(ohms > 0)) return [BAND[0], BAND[0], BAND[0]];
  let e = Math.floor(Math.log10(ohms));
  let m = Math.round(ohms / 10 ** (e - 1));
  if (m >= 100) { m = Math.round(m / 10); e++; }
  const mult = e - 1;
  const mc = mult >= 0 ? BAND[Math.min(9, mult)] : mult === -1 ? '#c9a227' : '#c0c0c0';
  return [BAND[Math.floor(m / 10) % 10], BAND[m % 10], mc];
}
function drawResistor({ props, w, h }: DrawCtx): ReactNode {
  return (
    <g>
      {lead(0, h / 2, w, h / 2)}
      <rect x={12} y={3} width={w - 24} height={h - 6} rx={5} fill="#d9c7a0" stroke="#8a7a55" />
      {bands(+props.ohms).map((c, i) => <rect key={i} x={20 + i * 8} y={3} width={4} height={h - 6} fill={c} />)}
      <rect x={w - 22} y={3} width={3} height={h - 6} fill="#c9a227" />
    </g>
  );
}
function drawPot({ props, w, h }: DrawCtx): ReactNode {
  const a = -135 + (Math.max(0, Math.min(100, +props.position)) / 100) * 270;
  const r = (a * Math.PI) / 180;
  return (
    <g>
      <rect width={w} height={h} rx={4} fill="#1f5fa8" stroke="#123c6b" strokeWidth={1.5} />
      <circle cx={w / 2} cy={h / 2 - 3} r={13} fill="#d8dde3" stroke="#6b7480" strokeWidth={1.5} />
      <line x1={w / 2} y1={h / 2 - 3} x2={w / 2 + 11 * Math.sin(r)} y2={h / 2 - 3 - 11 * Math.cos(r)} stroke="#222" strokeWidth={2.5} strokeLinecap="round" />
    </g>
  );
}
function drawSlidePot({ props, w, h }: DrawCtx): ReactNode {
  const x = 14 + (Math.max(0, Math.min(100, +props.position)) / 100) * (w - 28);
  return (
    <g>
      <rect width={w} height={h} rx={4} fill="#2b2f36" stroke="#111" strokeWidth={1.5} />
      <rect x={12} y={h / 2 - 6} width={w - 24} height={4} rx={2} fill="#111" />
      <rect x={x - 6} y={h / 2 - 14} width={12} height={20} rx={2} fill="#e6e9ee" stroke="#666" />
      {pinLabels({ props, w, h, live: {}, pins: [] })}
    </g>
  );
}
function drawCap({ w, h }: DrawCtx): ReactNode {
  return <g>{lead(0, h / 2, w, h / 2)}<rect x={12} y={2} width={16} height={h - 4} rx={3} fill="#e0a526" stroke="#8a6410" /></g>;
}
function drawInductor({ w, h }: DrawCtx): ReactNode {
  return <g>{lead(0, h / 2, 10, h / 2)}{lead(w - 10, h / 2, w, h / 2)}<path d={`M10 ${h / 2} ${[0, 1, 2, 3].map(i => `a5 5 0 0 1 10 0`).join(' ')}`} fill="none" stroke={STROKE} strokeWidth={2} /></g>;
}
function drawCrystal({ w, h }: DrawCtx): ReactNode {
  return <g>{lead(0, h / 2, w, h / 2)}<rect x={10} y={2} width={w - 20} height={h - 4} rx={8} fill="#c7ccd4" stroke="#7d848f" /></g>;
}
const drawDiodeBody = (body: string, band = '#ccc') => ({ w, h }: DrawCtx): ReactNode => (
  <g>
    {lead(0, h / 2, w, h / 2)}
    <rect x={14} y={4} width={w - 28} height={h - 8} rx={3} fill={body} />
    <rect x={w - 22} y={4} width={4} height={h - 8} fill={band} />
  </g>
);
const drawDiode = drawDiodeBody('#222');
function drawElcap({ w, h }: DrawCtx): ReactNode {
  return (
    <g>
      {lead(0, h / 2, w, h / 2)}
      <rect x={8} y={1} width={w - 16} height={h - 2} rx={3} fill="#1d3b6e" stroke="#0e2244" />
      <rect x={w - 16} y={1} width={6} height={h - 2} fill="#cfd6df" />
      <text x={14} y={h / 2 + 3} textAnchor="middle" fontSize={9} fontWeight={700} fill="#fff">+</text>
    </g>
  );
}
function drawFuse({ w, h }: DrawCtx): ReactNode {
  return (
    <g>
      {lead(0, h / 2, w, h / 2)}
      <rect x={10} y={3} width={w - 20} height={h - 6} rx={4} fill="rgba(190,225,255,.45)" stroke="#8aa0b5" />
      <line x1={14} y1={h / 2} x2={w - 14} y2={h / 2} stroke="#555" strokeWidth={1.2} />
      <rect x={8} y={3} width={5} height={h - 6} fill="#c9a227" /><rect x={w - 13} y={3} width={5} height={h - 6} fill="#c9a227" />
    </g>
  );
}
function drawNtc({ w, h }: DrawCtx): ReactNode {
  return (
    <g>
      {lead(0, h / 2, w, h / 2)}
      <rect x={12} y={2} width={w - 24} height={h - 4} rx={3} fill="#e9ecef" stroke="#6b7480" />
      <polyline points={`${16},${h - 4} ${w / 2 - 2},${h - 4} ${w / 2 + 6},4 ${w - 16},4`} fill="none" stroke="#222" strokeWidth={1.4} />
    </g>
  );
}

// ---------------------------------------------------------------- semiconductors
/** TO-92 transistor: three in-line legs on the 20-unit hole pitch, so it plugs straight into a breadboard */
const drawTo92 = (tag: string) => ({ w, h }: DrawCtx): ReactNode => (
  <g>
    {[10, 30, 50].map(x => lead(x, 22, x, h))}
    <path d="M8 24 A22 22 0 0 1 52 24 Z" fill="#26262c" stroke="#000" strokeWidth={1.2} />
    <text x={w / 2} y={13} textAnchor="middle" fontSize={5.5} fill="#bbb" fontFamily={MONO}>{tag}</text>
    {['E', 'B', 'C'].map((l, i) => <text key={l} x={10 + i * 20} y={21} textAnchor="middle" fontSize={6} fill="#e8e8e8" fontFamily={MONO}>{l}</text>)}
  </g>
);
/** TO-220 MOSFET: metal tab, plastic body, three legs (G D S) on the hole pitch */
const drawTo220 = (tag: string) => ({ w, h }: DrawCtx): ReactNode => (
  <g>
    {[10, 30, 50].map(x => lead(x, 24, x, h))}
    <rect x={6} y={0} width={48} height={9} rx={1.5} fill="#aab1ba" stroke="#6b7480" />
    <circle cx={w / 2} cy={4.5} r={2.2} fill="var(--canvas)" stroke="#6b7480" />
    <rect x={6} y={9} width={48} height={15} fill="#26262c" stroke="#000" strokeWidth={1.2} />
    <text x={w / 2} y={16} textAnchor="middle" fontSize={5.5} fill="#bbb" fontFamily={MONO}>{tag}</text>
    {['G', 'D', 'S'].map((l, i) => <text key={l} x={10 + i * 20} y={22} textAnchor="middle" fontSize={6} fill="#e8e8e8" fontFamily={MONO}>{l}</text>)}
  </g>
);

// ---------------------------------------------------------------- outputs
function drawLamp({ live, w, h }: DrawCtx): ReactNode {
  const on = live.duty ?? 0;
  return (
    <g style={glow(on, '#ffd60a')}>
      {lead(10, h - 24, 10, h)}{lead(w - 10, h - 24, w - 10, h)}
      <circle cx={w / 2} cy={22} r={19} fill={on > 0.02 ? `rgba(255,214,10,${0.25 + 0.7 * on})` : 'rgba(210,222,235,.25)'} stroke="#8a8f98" strokeWidth={1.5} />
      <path d={`M10 ${h - 24} V34 L15 20 L${w / 2} 34 L${w - 15} 20 L${w - 10} 34 V${h - 24}`} fill="none" stroke={on > 0.02 ? '#ff9500' : '#666'} strokeWidth={1.6} />
    </g>
  );
}
const LED_COLORS: Record<string, string> = { red: '#ff3b30', green: '#34c759', blue: '#0a84ff', yellow: '#ffd60a', white: '#f2f2f7', orange: '#ff9500' };
function drawLed({ props, live, w, h }: DrawCtx): ReactNode {
  const c = LED_COLORS[props.color] ?? LED_COLORS.red;
  const d = live.duty ?? 0;
  return (
    <g>
      {lead(w / 2, 0, w / 2, h)}
      {d > 0.02 && <circle cx={w / 2} cy={22} r={9 + 12 * d} fill={c} opacity={0.35 * d} style={{ filter: 'blur(4px)' }} />}
      <path d="M2 28 V16 a8 8 0 0 1 16 0 V28 Z" fill={c} opacity={0.35 + 0.65 * d} stroke={live.burned ? '#ff0' : STROKE} strokeWidth={live.burned ? 2 : 1} />
      <rect x={0} y={28} width={20} height={4} rx={1} fill={c} opacity={0.6} stroke={STROKE} strokeWidth={0.5} />
    </g>
  );
}
function drawRgb({ live, w, h }: DrawCtx): ReactNode {
  const [r, g, b] = live.duties ?? [0, 0, 0];
  const lit = Math.max(r, g, b);
  const col = `rgb(${Math.round(80 + 175 * r)},${Math.round(80 + 175 * g)},${Math.round(80 + 175 * b)})`;
  return (
    <g>
      {[10, 30, 50, 70].map(x => lead(x, 36, x, h))}
      <path d={`M${w / 2 - 16} 40 V22 a16 16 0 0 1 32 0 V40 Z`} fill={lit > 0.02 ? col : '#d8dbe0'} opacity={0.5 + 0.5 * lit} stroke={STROKE} style={glow(lit, col)} />
      {pinLabels({ live, w, h, props: {}, pins: [] })}
    </g>
  );
}
function drawBuzzer({ live, w, h }: DrawCtx): ReactNode {
  return (
    <g>
      <circle cx={w / 2} cy={h / 2 - 2} r={17} fill="#17171a" stroke="#000" strokeWidth={2} />
      <circle cx={w / 2} cy={h / 2 - 2} r={4} fill="#444" />
      {live.buzz && [22, 27].map(r => <circle key={r} cx={w / 2} cy={h / 2 - 2} r={r} fill="none" stroke="#f1c40f" strokeWidth={1.5} opacity={0.6} strokeDasharray="4 4" />)}
      <text x={10} y={h - 6} fontSize={8} fill="#aaa">+</text>
    </g>
  );
}

// ---------------------------------------------------------------- displays
const SEG_PATHS = ['M4 2 h16 l-2 3 h-12 Z', 'M21 3 v16 l-3 -2 v-12 Z', 'M21 21 v16 l-3 -3 v-11 Z', 'M4 38 h16 l-2 -3 h-12 Z', 'M3 21 v16 l3 -3 v-11 Z', 'M3 3 v16 l3 -2 v-12 Z', 'M5 20 h14 l-2 2 h-10 Z'];
function digit(x: number, y: number, duties: number[], s = 1, key = 0): ReactNode {
  const on = '#ff3b30', off = 'rgba(255,59,48,.12)';
  return (
    <g key={key} transform={`translate(${x} ${y}) scale(${s}) skewX(-6)`}>
      {SEG_PATHS.map((d, i) => <path key={i} d={d} fill={duties[i] > 0.05 ? on : off} opacity={duties[i] > 0.05 ? 0.4 + 0.6 * duties[i] : 1} />)}
      <circle cx={25} cy={37} r={2} fill={duties[7] > 0.05 ? on : off} />
    </g>
  );
}
function draw7seg(c: DrawCtx): ReactNode {
  return (
    <g>
      <rect width={c.w} height={c.h} rx={3} fill="#1a1a1a" stroke="#000" />
      {digit(c.w / 2 - 20, 26, c.live.duties ?? [], 1.8)}
      {pinLabels(c, '#bbb')}
    </g>
  );
}
function draw4dig(c: DrawCtx): ReactNode {
  const d = c.live.duties ?? [];
  return (
    <g>
      <rect width={c.w} height={c.h} rx={3} fill="#1a1a1a" stroke="#000" />
      {[0, 1, 2, 3].map(i => digit(22 + i * 52, 26, d.slice(i * 8, i * 8 + 8), 1.5, i))}
      {pinLabels(c, '#bbb')}
    </g>
  );
}
function drawBar(c: DrawCtx): ReactNode {
  const d = c.live.duties ?? [];
  return (
    <g>
      <rect width={c.w} height={c.h} rx={3} fill="#222" stroke="#000" />
      {Array.from({ length: 10 }, (_, i) => <rect key={i} x={4 + i * 20} y={16} width={12} height={c.h - 32} rx={1} fill={(d[i] ?? 0) > 0.05 ? '#ff3b30' : 'rgba(255,59,48,.14)'} opacity={(d[i] ?? 0) > 0.05 ? 0.4 + 0.6 * d[i] : 1} />)}
      {pinLabels(c, '#bbb', 6)}
    </g>
  );
}
function drawMatrix(c: DrawCtx): ReactNode {
  const d = c.live.duties ?? [];
  return (
    <g>
      <rect width={c.w} height={c.h} rx={3} fill="#151515" stroke="#000" />
      {Array.from({ length: 64 }, (_, i) => {
        const r = i >> 3, col = i & 7, v = d[i] ?? 0;
        return <circle key={i} cx={10 + col * 20} cy={30 + r * 17} r={6} fill={v > 0.05 ? '#ff3b30' : 'rgba(255,59,48,.12)'} opacity={v > 0.05 ? 0.4 + 0.6 * v : 1} />;
      })}
      {pinLabels(c, '#bbb', 6)}
    </g>
  );
}
function drawLcd(c: DrawCtx): ReactNode {
  const lines = c.live.text ?? ['', ''];
  const lit = c.live.on;
  return (
    <g>
      <rect width={c.w} height={c.h} rx={4} fill="#1d5c2e" stroke="#0f3519" strokeWidth={1.5} />
      <rect x={12} y={18} width={c.w - 24} height={66} rx={3} fill="#111" />
      <rect x={18} y={24} width={c.w - 36} height={54} fill={lit ? '#9fd14b' : '#6f8f3a'} />
      {[0, 1].map(r => Array.from({ length: 16 }, (_, i) => {
        const ch = (lines[r] ?? '')[i] ?? ' ';
        return (
          <g key={`${r}-${i}`}>
            <rect x={22 + i * 17} y={28 + r * 25} width={15} height={21} fill="rgba(0,0,0,.06)" />
            <text x={29.5 + i * 17} y={44 + r * 25} textAnchor="middle" fontSize={16} fontFamily={MONO} fill="#14240a">{ch}</text>
          </g>
        );
      }))}
      {pinLabels(c, '#d9f2c4', 5.5)}
    </g>
  );
}

// ---------------------------------------------------------------- OLED framebuffer -> image
const fbCache = new WeakMap<Uint8Array, { key: string; url: string }>();
function oledUrl(fb: Uint8Array, ver: number, inv: boolean, flip: number): string | null {
  if (typeof document === 'undefined') return null;
  const key = `${ver}:${inv}:${flip}`;
  const hit = fbCache.get(fb);
  if (hit?.key === key) return hit.url;
  const cv = document.createElement('canvas');
  cv.width = 128; cv.height = 64;
  const ctx = cv.getContext('2d')!;
  const img = ctx.createImageData(128, 64);
  for (let page = 0; page < 8; page++) for (let col = 0; col < 128; col++) {
    const byte = fb[page * 128 + col];
    for (let bit = 0; bit < 8; bit++) {
      let on = (byte >> bit) & 1;
      if (inv) on ^= 1;
      const x = flip & 1 ? 127 - col : col, y = flip & 2 ? 63 - (page * 8 + bit) : page * 8 + bit;
      const o = (y * 128 + x) * 4;
      img.data[o] = on ? 150 : 2; img.data[o + 1] = on ? 220 : 6; img.data[o + 2] = on ? 255 : 12; img.data[o + 3] = 255;
    }
  }
  ctx.putImageData(img, 0, 0);
  const url = cv.toDataURL();
  fbCache.set(fb, { key, url });
  return url;
}
function drawOled(c: DrawCtx): ReactNode {
  const sx = 8, sy = 18, sw = c.w - 16, sh = sw / 2;
  const url = c.live.fb && c.live.on ? oledUrl(c.live.fb, c.live.fbVer ?? 0, !!c.live.inv, c.live.flip ?? 0) : null;
  return (
    <g>
      <rect width={c.w} height={c.h} rx={4} fill="#1d3a6b" stroke="rgba(0,0,0,.5)" strokeWidth={1.5} />
      <rect x={sx - 2} y={sy - 2} width={sw + 4} height={sh + 4} rx={2} fill="#111" />
      <rect x={sx} y={sy} width={sw} height={sh} fill="#02060c" />
      {url && <image href={url} x={sx} y={sy} width={sw} height={sh} style={{ imageRendering: 'pixelated' }} transform={up(c, sx + sw / 2, sy + sh / 2 + 3)} />}
      {!url && <text x={sx + sw / 2} y={sy + sh / 2 + 3} textAnchor="middle" fontSize={7} fill="#2c3e57" fontFamily={MONO} transform={up(c, sx + sw / 2, sy + sh / 2 + 3)}>128×64 · off</text>}
      {pinLabels(c)}
    </g>
  );
}

// ---------------------------------------------------------------- inputs
function drawButton({ live, w, h }: DrawCtx): ReactNode {
  return (
    <g>
      <rect width={w} height={h} rx={4} fill="#3a3f4b" stroke="#22252c" strokeWidth={2} />
      {lead(0, h / 2, 8, h / 2)}{lead(w - 8, h / 2, w, h / 2)}
      <circle cx={w / 2} cy={h / 2} r={live.pressed ? 10 : 12} fill={live.pressed ? '#c0392b' : '#e74c3c'} stroke="#7b241c" strokeWidth={2} />
    </g>
  );
}
function drawSwitch({ props, w, h }: DrawCtx): ReactNode {
  const on = props.state === 'on';
  return (
    <g>
      <rect width={w} height={h} rx={3} fill="#2c3e50" stroke="#1b2631" strokeWidth={1.5} />
      <rect x={on ? w / 2 : 4} y={3} width={w / 2 - 4} height={h - 6} rx={2} fill={on ? '#2ecc71' : '#95a5a6'} />
    </g>
  );
}
function drawTilt({ props, w, h }: DrawCtx): ReactNode {
  const on = props.state === 'on';
  return (
    <g>
      {lead(0, h / 2, w, h / 2)}
      <rect x={8} y={2} width={w - 16} height={h - 4} rx={8} fill="#b7bcc4" stroke="#6b717b" />
      <circle cx={on ? w - 15 : 15} cy={h / 2} r={4} fill="#555" />
    </g>
  );
}
function drawDip(c: DrawCtx): ReactNode {
  return (
    <g>
      <rect width={c.w} height={c.h} rx={3} fill="#c0392b" stroke="#7b241c" />
      {[1, 2, 3, 4].map(i => {
        const on = c.props[`s${i}`] === 'on', x = 10 + (i - 1) * 20;
        return <g key={i}><rect x={x - 6} y={16} width={12} height={28} rx={1} fill="#fff" /><rect x={x - 5} y={on ? 17 : 31} width={10} height={12} rx={1} fill="#333" /></g>;
      })}
      <text x={4} y={c.h - 4} fontSize={6} fill="#fff">ON ↑</text>
    </g>
  );
}
const KEYS = ['123A', '456B', '789C', '*0#D'];
function drawKeypad(c: DrawCtx): ReactNode {
  const held = new Set(c.live.pressedKeys ?? []);
  return (
    <g>
      <rect width={c.w} height={c.h} rx={6} fill="#1f2a44" stroke="#0e1424" strokeWidth={1.5} />
      {KEYS.map((rowS, r) => [...rowS].map((k, col) => {
        const on = held.has(`k${r}${col}`);
        return (
          <g key={`${r}${col}`}>
            <rect x={8 + col * 37} y={8 + r * 40} width={32} height={34} rx={5} fill={on ? '#4dabf7' : /[A-D]/.test(k) ? '#e8590c' : '#e9ecef'} />
            <text x={24 + col * 37} y={30 + r * 40} textAnchor="middle" fontSize={14} fontWeight={700} fill={/[A-D]/.test(k) && !on ? '#fff' : '#222'}>{k}</text>
          </g>
        );
      }))}
      {pinLabels(c, '#cfd8ea', 6)}
    </g>
  );
}
function drawJoystick(c: DrawCtx): ReactNode {
  const x = (+c.props.x - 50) / 50, y = (+c.props.y - 50) / 50;
  const held = (c.live.pressedKeys ?? []).includes('sw');
  return (
    <g>
      <rect width={c.w} height={c.h} rx={4} fill="#1e2a38" stroke="#000" />
      <circle cx={50} cy={42} r={30} fill="#111" stroke="#444" />
      <circle cx={50 + x * 16} cy={42 - y * 16} r={held ? 14 : 16} fill="#2b2b2b" stroke="#666" strokeWidth={2} />
      {pinLabels(c)}
    </g>
  );
}
function drawEncoder(c: DrawCtx): ReactNode {
  return (
    <g>
      <rect width={c.w} height={c.h} rx={4} fill="#1e3a5f" stroke="#000" />
      <circle cx={50} cy={34} r={20} fill="#cfd3d8" stroke="#666" strokeWidth={2} />
      <circle cx={50} cy={34} r={8} fill="#999" />
      <text x={14} y={38} fontSize={14} fill="#fff" textAnchor="middle">⟲</text>
      <text x={86} y={38} fontSize={14} fill="#fff" textAnchor="middle">⟳</text>
      {pinLabels(c)}
    </g>
  );
}

// ---------------------------------------------------------------- sensors & actuators
const grille = (x: number, y: number, w: number, h: number) => (
  <g>{Array.from({ length: Math.floor(h / 6) }, (_, i) => <rect key={i} x={x} y={y + i * 6} width={w} height={3} rx={1} fill="rgba(0,0,0,.18)" />)}</g>
);
const valueText = (c: DrawCtx, s: string, y = c.h / 2 + 18, fill = '#fff') => <text x={c.w / 2} y={y} textAnchor="middle" fontSize={8} fill={fill} fontFamily={MONO} transform={up(c, c.w / 2, y)}>{s}</text>;

function drawServo(c: DrawCtx): ReactNode {
  const a = c.live.angle ?? 90;
  return (
    <g>
      <rect y={10} width={c.w} height={c.h - 10} rx={4} fill="#1f4e8c" stroke="#0d2747" />
      <circle cx={28} cy={28} r={11} fill="#e8e8e8" />
      <g transform={`rotate(${a - 90} 28 28)`}><path d="M28 22 L60 26 L60 30 L28 34 Z" fill="#fafafa" stroke="#999" /><circle cx={28} cy={28} r={5} fill="#ccc" /></g>
      <text x={c.w - 6} y={24} textAnchor="end" fontSize={8} fill="#fff" fontFamily={MONO}>{Math.round(a)}°</text>
      {pinLabels(c)}
    </g>
  );
}
function drawMotor(c: DrawCtx): ReactNode {
  const s = c.live.spin ?? 0;
  const style = Math.abs(s) > 0.05 ? { transformBox: 'fill-box' as const, transformOrigin: 'center', animation: `cf-spin ${(0.25 / Math.abs(s)).toFixed(2)}s linear infinite ${s < 0 ? 'reverse' : 'normal'}` } : undefined;
  return (
    <g>
      <circle cx={c.w / 2} cy={26} r={24} fill="#b8bec7" stroke="#5c636e" strokeWidth={2} />
      <g style={style}><circle cx={c.w / 2} cy={26} r={10} fill="#5c636e" />{[0, 120, 240].map(a => <line key={a} x1={c.w / 2} y1={26} x2={c.w / 2 + 9 * Math.cos((a * Math.PI) / 180)} y2={26 + 9 * Math.sin((a * Math.PI) / 180)} stroke="#ddd" strokeWidth={2} />)}</g>
      {lead(10, 50, 10, c.h)}{lead(50, 50, 50, c.h)}
      <text x={4} y={56} fontSize={7} fill={TEXT}>+</text>
    </g>
  );
}
function drawStepper(c: DrawCtx): ReactNode {
  const a = c.live.angle ?? 0;
  return (
    <g>
      <rect y={50} width={c.w} height={c.h - 50} rx={3} fill="#1b6b3a" stroke="#0b3a1e" />
      <circle cx={c.w / 2} cy={30} r={28} fill="#c9ced6" stroke="#6b7280" strokeWidth={2} />
      <g transform={`rotate(${a} ${c.w / 2} 30)`}><rect x={c.w / 2 - 3} y={8} width={6} height={22} rx={2} fill="#333" /></g>
      <text x={c.w / 2} y={66} textAnchor="middle" fontSize={7} fill="#fff">ULN2003 · {Math.round(((a % 360) + 360) % 360)}°</text>
      {pinLabels(c)}
    </g>
  );
}
function drawRelay(c: DrawCtx): ReactNode {
  const on = !!c.live.on;
  return (
    <g>
      <rect width={c.w} height={c.h} rx={4} fill="#1d63b5" stroke="#0b2c55" />
      <rect x={20} y={16} width={44} height={28} rx={2} fill="#2b5fd9" stroke="#123" />
      <text x={42} y={33} textAnchor="middle" fontSize={7} fill="#fff">SRD-05V</text>
      <circle cx={82} cy={30} r={4} fill={on ? '#ff3b30' : '#3a1210'} style={glow(on ? 1 : 0, '#ff3b30')} />
      {pinLabels(c)}
    </g>
  );
}
function drawGate(kind: string) {
  return ({ w, h }: DrawCtx): ReactNode => {
    const inv = (kind.startsWith('n') && kind !== 'not') || kind === 'not' || kind === 'xnor';
    const base = kind === 'xnor' ? 'xor' : kind === 'buf' ? 'not' : kind.replace(/^n(?!ot)/, '');
    const body = base === 'not' ? 'M12 4 L44 20 L12 36 Z'
      : base === 'and' ? 'M12 4 H28 A16 16 0 0 1 28 36 H12 Z'
      : 'M10 4 Q30 4 44 20 Q30 36 10 36 Q18 20 10 4 Z';
    return (
      <g stroke={STROKE} strokeWidth={1.6} fill="var(--canvas)">
        {base === 'not' ? <line x1={0} y1={20} x2={12} y2={20} /> : <><line x1={0} y1={10} x2={14} y2={10} /><line x1={0} y1={30} x2={14} y2={30} /></>}
        {base === 'xor' && <path d="M5 4 Q13 20 5 36" fill="none" />}
        <path d={body} />
        {inv ? <><circle cx={48} cy={20} r={3.5} /><line x1={52} y1={20} x2={w} y2={20} /></> : <line x1={44} y1={20} x2={w} y2={20} />}
        <text x={26} y={h + 9} textAnchor="middle" fontSize={7} fill={TEXT} stroke="none">{kind.toUpperCase()}</text>
      </g>
    );
  };
}
function drawDip16(title: string) {
  return (c: DrawCtx): ReactNode => (
    <g>
      <rect y={8} width={c.w} height={c.h - 16} rx={3} fill="#222" stroke="#000" />
      <circle cx={8} cy={c.h / 2} r={4} fill="#111" stroke="#444" />
      <text x={c.w / 2} y={c.h / 2 + 3} textAnchor="middle" fontSize={9} fill="#ddd" fontFamily={MONO} transform={up(c, c.w / 2, c.h / 2 + 3)}>{title}</text>
      {pinLabels({ ...c, h: c.h - 6 }, '#bbb', 5.5)}
      {c.pins.map(p => <rect key={p.id} x={p.x - 3} y={p.y === 0 ? 0 : c.h - 8} width={6} height={8} fill="#bbb" />)}
    </g>
  );
}
function drawMeter(c: DrawCtx): ReactNode {
  return (
    <g>
      <rect width={c.w} height={c.h} rx={6} fill="#f1c40f" stroke="#9a7d0a" />
      <rect x={8} y={8} width={c.w - 16} height={22} rx={2} fill="#c6d8b6" stroke="#556" />
      <text x={c.w - 12} y={24} textAnchor="end" fontSize={11} fontFamily={MONO} fill="#111">{c.live.reading ?? '— V'}</text>
      <text x={20} y={c.h - 4} textAnchor="middle" fontSize={7} fill="#c00">+</text>
      <text x={60} y={c.h - 4} textAnchor="middle" fontSize={7} fill="#111">COM</text>
    </g>
  );
}
function drawProbe(c: DrawCtx): ReactNode {
  const r = c.live.reading ?? 'Z';
  const col = r === 'H' ? '#51cf66' : r === 'L' ? '#4dabf7' : '#888';
  return (
    <g>
      {lead(0, c.h / 2, 10, c.h / 2)}
      <rect x={10} y={0} width={c.w - 10} height={c.h} rx={4} fill="#333" stroke="#000" />
      <circle cx={22} cy={c.h / 2} r={5} fill={col} style={glow(r === 'Z' ? 0 : 1, col)} />
      <text x={c.w - 8} y={c.h / 2 + 3.5} textAnchor="end" fontSize={10} fontWeight={700} fill="#fff" fontFamily={MONO}>{r}</text>
    </g>
  );
}


// ---------------------------------------------------------------- logic tools & instruments
function drawLogicState(c: DrawCtx): ReactNode {
  const one = c.live.reading === '1' || (c.live.reading === undefined && c.props.state === '1');
  return (
    <g>
      {lead(30, 20, 40, 20)}
      <rect x={2} y={4} width={30} height={32} rx={3} fill={one ? '#e03131' : '#1c7ed6'} stroke="rgba(0,0,0,.5)" strokeWidth={1.5} />
      <text x={17} y={27} textAnchor="middle" fontSize={18} fontWeight={800} fill="#fff" fontFamily={MONO} transform={up(c, 17, 27)}>{one ? '1' : '0'}</text>
    </g>
  );
}
function drawClock(c: DrawCtx): ReactNode {
  const on = !!c.live.on;
  return (
    <g>
      {lead(50, 20, 60, 20)}
      <rect x={2} y={2} width={48} height={36} rx={4} fill="#2b2f36" stroke="#000" />
      <path d="M8 26 h7 v-12 h8 v12 h8 v-12 h8 v12 h5" fill="none" stroke={on ? '#51cf66' : '#8ce99a'} strokeWidth={1.6} />
      <circle cx={44} cy={8} r={2.5} fill={on ? '#51cf66' : '#1b3a1f'} />
    </g>
  );
}
const SCOPE_COLORS = ['#ffd43b', '#4dabf7', '#ff6b6b', '#69db7c'];
const SCOPE_CH = ['A', 'B', 'C', 'D'];
const fmtHz = (hz: number) => (hz >= 1000 ? `${(hz / 1000).toFixed(2)} kHz` : `${hz.toFixed(hz < 10 ? 2 : 1)} Hz`);
function drawScope(c: DrawCtx): ReactNode {
  const sx = 28, sy = 8, sw = c.w - 34, sh = c.h - 26, lane = sh / 4;
  const tr = c.live.traces ?? [];
  const stats = c.live.scope ?? [];
  const tb = parseFloat(c.props.timebase) || 10;
  const trig = String(c.props.trigger ?? 'A');
  return (
    <g>
      <rect width={c.w} height={c.h} rx={6} fill="#3a3f47" stroke="#111" strokeWidth={1.5} />
      <rect x={sx} y={sy} width={sw} height={sh} fill="#071a12" stroke="#000" />
      {SCOPE_CH.map((ch, i) => {
        const y0 = sy + lane * i, mid = y0 + lane / 2;
        return (
          <g key={ch}>
            {Array.from({ length: 5 }, (_, k) => <line key={k} x1={sx + (k * sw) / 4} y1={y0} x2={sx + (k * sw) / 4} y2={y0 + lane} stroke="#102e21" strokeWidth={0.5} />)}
            <line x1={sx} y1={mid} x2={sx + sw} y2={mid} stroke="#14382a" strokeWidth={0.6} />
            <line x1={sx} y1={i ? y0 : y0} x2={sx + sw} y2={y0} stroke="#1d4d39" strokeWidth={0.9} />
          </g>
        );
      })}
      {tr.map((pts, ch) => {
        const name = SCOPE_CH[ch];
        if (c.props[`ch${name}`] === false) return null;
        if (!pts.length) return null;
        const vdiv = parseFloat(c.props[`vdiv${name}`]) || 2;
        const ac = c.props[`coup${name}`] === 'AC';
        const y0 = sy + lane * ch, mid = y0 + lane / 2, bottom = y0 + lane - 2;
        const pxPerV = (lane - 8) / (2.5 * vdiv);
        const mean = stats[ch]?.mean ?? 0;
        const y = (v: number) => {
          const val = ac ? v - mean : v;
          const py = ac ? mid - val * pxPerV : bottom - val * pxPerV;
          return Math.max(y0 + 1.5, Math.min(y0 + lane - 1, py));
        };
        // floating (unconnected) stretches are left blank instead of being drawn as 0 V
        let d = '', prevOk = false;
        pts.forEach(([x, v]) => {
          const px = sx + x * sw;
          if (Number.isNaN(v)) { prevOk = false; return; }
          const py = y(v);
          d += prevOk ? ` H${px.toFixed(1)} V${py.toFixed(1)}` : ` M${px.toFixed(1)} ${py.toFixed(1)}`;
          prevOk = true;
        });
        return d ? <path key={ch} d={d} fill="none" stroke={SCOPE_COLORS[ch]} strokeWidth={1.4} /> : null;
      })}
      {SCOPE_CH.map((ch, i) => {
        const on = c.props[`ch${ch}`] !== false;
        const y0 = sy + lane * i;
        const vdiv = parseFloat(c.props[`vdiv${ch}`]) || 2;
        const ac = c.props[`coup${ch}`] === 'AC';
        const st = stats[i];
        const info = on ? `${ac ? 'AC ' : ''}${vdiv} V/div${st && st.vpp > 0.01 ? ` · ${st.vpp.toFixed(2)} Vpp` : ''}${st && st.hz > 0 ? ` · ${fmtHz(st.hz)}` : ''}` : 'off';
        return (
          <g key={ch} opacity={on ? 1 : 0.4}>
            <text x={sx + 4} y={y0 + lane / 2 + 2.5} fontSize={8} fontWeight={700} fill={SCOPE_COLORS[i]} fontFamily={MONO}>{ch}</text>
            <text x={sx + sw - 3} y={y0 + lane - 3.5} textAnchor="end" fontSize={6.2} fill={on ? SCOPE_COLORS[i] : '#868e96'} fontFamily={MONO}>{info}</text>
          </g>
        );
      })}
      <text x={sx} y={c.h - 6} fontSize={7.5} fill="#ced4da" fontFamily={MONO}>{tb} ms/div</text>
      <text x={sx + sw} y={c.h - 6} textAnchor="end" fontSize={7.5} fill="#adb5bd" fontFamily={MONO}>trig {trig}{trig === 'Auto' ? '' : ' ↑'}</text>
      <text x={11} y={c.h - 6} fontSize={6.5} fill="#adb5bd">GND</text>
      <text x={sx + sw / 2} y={c.h - 6} textAnchor="middle" fontSize={7} fill="#ffd43b" fontFamily={MONO}>{c.live.reading ?? ''}</text>
    </g>
  );
}
function drawFF(title: string) {
  return (c: DrawCtx): ReactNode => (
    <g>
      <rect x={10} y={8} width={c.w - 20} height={c.h - 16} rx={2} fill="var(--canvas)" stroke={STROKE} strokeWidth={1.6} />
      <text x={c.w / 2} y={c.h / 2 + 3} textAnchor="middle" fontSize={9} fontWeight={700} fill={TEXT} transform={up(c, c.w / 2, c.h / 2 + 3)}>{title}</text>
      {c.pins.map(p => {
        const lx = p.x === 0 ? 14 : p.x === c.w ? c.w - 14 : p.x, ly = p.y === 0 ? 18 : p.y === c.h ? c.h - 12 : p.y + 3;
        return <text key={p.id} x={lx} y={ly} textAnchor={p.x === 0 ? 'start' : p.x === c.w ? 'end' : 'middle'} fontSize={7} fill={TEXT} fontFamily={MONO} transform={up(c, lx, ly)}>{p.name}</text>;
      })}
      {c.pins.map(p => p.x === 0 ? lead(0, p.y, 10, p.y) : p.x === c.w ? lead(c.w - 10, p.y, c.w, p.y) : p.y === 0 ? lead(p.x, 0, p.x, 8) : lead(p.x, c.h - 8, p.x, c.h))}
      {c.pins.some(p => p.id === 'CLK') && (() => { const p = c.pins.find(q => q.id === 'CLK')!; return <path d={`M10 ${p.y - 4} l5 4 l-5 4`} fill="none" stroke={STROKE} strokeWidth={1.2} />; })()}
      <circle cx={c.w - 6} cy={c.h - 6} r={3} fill={c.live.on ? '#51cf66' : 'transparent'} />
    </g>
  );
}
function drawSpdt(c: DrawCtx): ReactNode {
  const toB = c.props.pos === 'B';
  return (
    <g stroke={STROKE} strokeWidth={1.8} fill="none" strokeLinecap="round">
      <line x1={0} y1={20} x2={14} y2={20} />
      <line x1={14} y1={20} x2={44} y2={toB ? 30 : 10} strokeWidth={2.4} />
      <line x1={46} y1={10} x2={60} y2={10} /><line x1={46} y1={30} x2={60} y2={30} />
      <circle cx={14} cy={20} r={2.5} fill={STROKE} />
      <text x={52} y={7} fontSize={7} fill={TEXT} stroke="none">A</text><text x={52} y={40} fontSize={7} fill={TEXT} stroke="none">B</text>
    </g>
  );
}
function drawL298(c: DrawCtx): ReactNode {
  return (
    <g>
      <rect width={c.w} height={c.h} rx={4} fill="#b71c1c" stroke="#4a0b0b" strokeWidth={1.5} />
      <rect x={c.w / 2 - 22} y={14} width={44} height={40} rx={2} fill="#111" stroke="#333" />
      {Array.from({ length: 7 }, (_, i) => <rect key={i} x={c.w / 2 - 20 + i * 6} y={10} width={3} height={6} fill="#999" />)}
      <text x={c.w / 2} y={38} textAnchor="middle" fontSize={8} fill="#ddd" fontFamily={MONO} transform={up(c, c.w / 2, 38)}>L298N</text>
      {pinLabels(c)}
    </g>
  );
}

// ---------------------------------------------------------------- power symbols
function drawGnd({ w }: DrawCtx): ReactNode {
  const x = w / 2;
  return (
    <g stroke={STROKE} strokeWidth={2} strokeLinecap="round">
      <line x1={x} y1={0} x2={x} y2={8} /><line x1={2} y1={8} x2={w - 2} y2={8} /><line x1={5} y1={13} x2={w - 5} y2={13} /><line x1={8} y1={18} x2={w - 8} y2={18} />
    </g>
  );
}
function drawVcc(c: DrawCtx): ReactNode {
  const { w, h } = c;
  return (
    <g stroke={STROKE} strokeWidth={2} strokeLinecap="round">
      <line x1={w / 2} y1={h} x2={w / 2} y2={8} /><line x1={3} y1={8} x2={w - 3} y2={8} />
      <text x={w / 2} y={c.rot === 180 ? 2 : 4} textAnchor="middle" fontSize={7.5} fill={TEXT} stroke="none" fontWeight={600} transform={up(c, w / 2, c.rot === 180 ? 2 : 4)} dominantBaseline={c.rot === 180 ? 'auto' : 'auto'}>{c.pins[0].name}</text>
    </g>
  );
}
function drawBattery({ props, w, h }: DrawCtx): ReactNode {
  return (
    <g>
      {lead(w / 2, 0, w / 2, 10)}{lead(w / 2, h - 10, w / 2, h)}
      <rect x={4} y={10} width={w - 8} height={h - 20} rx={3} fill="#222" stroke="#000" />
      <rect x={4} y={10} width={w - 8} height={12} rx={3} fill="#e8590c" />
      <text x={w / 2} y={h / 2 + 6} textAnchor="middle" fontSize={9} fontWeight={700} fill="#fff">{props.volts}V</text>
      <text x={w - 2} y={8} fontSize={8} fill={TEXT} textAnchor="end">+</text>
    </g>
  );
}

// ---------------------------------------------------------------- props
const RES_PROP: PropDef = { key: 'ohms', label: 'Resistance', type: 'si', unit: 'Ω', help: 'Accepts 220, 4.7k, 1M …' };
const range = (key: string, label: string, min: number, max: number, unit = '', step = 1): PropDef => ({ key, label, type: 'range', min, max, step, unit });
const pct = (key: string, label: string) => range(key, label, 0, 100, '%');
const pctLabel = (k: string) => (p: Record<string, any>) => `${Math.round(+p[k])}%`;

const TOOLS = 'Logic tools', SENS = 'Sensors', ACT = 'Actuators', DISP = 'Displays', OUT = 'Output', IN = 'Input', PASS = 'Passive', SEMI = 'Semiconductors', LOGIC = 'Logic ICs', PWR = 'Power', INST = 'Instruments', BOARDS = 'Boards', PROTO = 'Prototyping';

export const PART_LIST: PartDef[] = [
  // ------------------------------------------------ boards
  {
    type: 'uno', name: 'Arduino Uno R3', prefix: 'U', category: BOARDS, sim: true,
    tags: ['arduino', 'atmega328', 'mcu', 'microcontroller', 'board', 'avr'],
    description: 'ATmega328P @ 16 MHz. Runs your compiled firmware (GPIO, PWM, ADC, UART).',
    w: 340, h: 160, pins: unoPins, props: [], defaults: {}, draw: drawUno,
    board: { ...AVR_BOARD, power: { '5V': 5, '3V3': 3.3 }, gnd: ['GND1', 'GND2', 'GND3'] },
  },
  {
    type: 'nano', name: 'Arduino Nano', prefix: 'U', category: BOARDS, sim: true,
    tags: ['arduino', 'atmega328', 'mcu', 'microcontroller', 'small', 'breadboard'],
    description: 'Breadboard-friendly ATmega328P @ 16 MHz. Same firmware as the Uno; adds analog-only A6/A7.',
    w: 300, h: 100,
    pins: [...row(['D13', '3V3:3V3', 'AREF:REF', 'A0', 'A1', 'A2', 'A3', 'A4', 'A5', 'A6', 'A7', '5V', 'RST:RST', 'GND1:GND', 'VIN'], 0),
      ...row(['D12', 'D11', 'D10', 'D9', 'D8', 'D7', 'D6', 'D5', 'D4', 'D3', 'D2', 'GND2:GND', 'RST2:RST', 'D0:RX0', 'D1:TX1'], 100)],
    props: [], defaults: {}, draw: board('ARDUINO NANO', '#0f6e86', 'ATmega328P'), optional: ['AREF', 'RST', 'RST2', 'VIN'],
    board: { ...AVR_BOARD, power: { '5V': 5, '3V3': 3.3 }, gnd: ['GND1', 'GND2'] },
  },
  {
    type: 'promini', name: 'Arduino Pro Mini 5V', prefix: 'U', category: BOARDS, sim: true,
    tags: ['arduino', 'atmega328', 'mcu', 'microcontroller', 'small', 'low power'],
    description: 'Minimal ATmega328P board (5 V / 16 MHz version). Same firmware as the Uno.',
    w: 280, h: 100,
    pins: [...row(['RAW', 'GND1:GND', 'RST', 'VCC', 'A3', 'A2', 'A1', 'A0', 'D13', 'D12', 'D11', 'D10', 'A4', 'A5'], 0),
      ...row(['D1:TXO', 'D0:RXI', 'RST2:RST', 'GND2:GND', 'D2', 'D3', 'D4', 'D5', 'D6', 'D7', 'D8', 'D9'], 100)],
    props: [], defaults: {}, draw: board('PRO MINI', '#c0392b', 'ATmega328P'), optional: ['RAW', 'RST', 'RST2'],
    board: { ...AVR_BOARD, power: { VCC: 5 }, gnd: ['GND1', 'GND2'] },
  },
  {
    type: 'esp32', name: 'ESP32 DevKit V1', prefix: 'U', category: BOARDS, sim: true,
    tags: ['esp32', 'wifi', 'bluetooth', 'iot', 'espressif', 'mcu', 'mqtt'],
    description: 'Runs Arduino-ESP32 sketches (GPIO at 3.3 V, 12-bit ADC, LEDC PWM, I²C on 21/22, Serial, simulated Wi-Fi + MQTT). Behavioural model of the Arduino API – not instruction-level.',
    w: 300, h: 120,
    pins: [...row(['EN', 'VP', 'VN', 'D34', 'D35', 'D32', 'D33', 'D25', 'D26', 'D27', 'D14', 'D12', 'D13', 'GND1:GND', 'VIN'], 0),
      ...row(['D23', 'D22', 'TX0', 'RX0', 'D21', 'D19', 'D18', 'D5', 'TX2', 'RX2', 'D4', 'D2', 'D15', 'GND2:GND', '3V3:3V3'], 120)],
    props: [{ key: 'wifi', label: 'Wi-Fi network', type: 'select', options: ['on', 'off'] }], defaults: { wifi: 'on' },
    draw: c => (
      <g>
        {board('ESP32 DEVKIT', '#1e1e1e', 'ESP-WROOM-32')(c)}
        <circle cx={c.w - 40} cy={c.h / 2 + 18} r={4} fill={(c.live.duty ?? 0) > 0.02 ? '#4dabf7' : '#102a43'} style={glow(c.live.duty ?? 0, '#4dabf7')} />
        <text x={c.w - 32} y={c.h / 2 + 21} fontSize={6} fill="#cfd8dc">GPIO2</text>
        {c.live.reading && <text x={30} y={c.h / 2 + 21} fontSize={6.5} fill="#69db7c" fontFamily={MONO}>{c.live.reading === 'wifi+mqtt' ? '● Wi-Fi ● MQTT' : '● Wi-Fi'}</text>}
      </g>
    ),
    board: { mcu: 'esp32', power: { '3V3': 3.3, VIN: 5 }, gnd: ['GND1', 'GND2'], i2c: { sda: 'D21', scl: 'D22' } }, optional: ['EN'],
  },
  {
    type: 'pico', name: 'Raspberry Pi Pico', prefix: 'U', category: BOARDS, sim: false,
    tags: ['rp2040', 'raspberry', 'pico', 'mcu', 'micropython'],
    description: 'Drawing only for now – RP2040 emulation (rp2040js) is planned.',
    w: 400, h: 100,
    pins: [...row(['GP0', 'GP1', 'GND1:GND', 'GP2', 'GP3', 'GP4', 'GP5', 'GND2:GND', 'GP6', 'GP7', 'GP8', 'GP9', 'GND3:GND', 'GP10', 'GP11', 'GP12', 'GP13', 'GND4:GND', 'GP14', 'GP15'], 0),
      ...row(['VBUS', 'VSYS', 'GND5:GND', '3V3EN:3V3_EN', '3V3:3V3', 'VREF:VREF', 'GP28', 'AGND:AGND', 'GP27', 'GP26', 'RUN', 'GP22', 'GND6:GND', 'GP21', 'GP20', 'GP19', 'GP18', 'GND7:GND', 'GP17', 'GP16'], 100)],
    props: [], defaults: {}, draw: board('RASPBERRY PI PICO', '#1e7b34', 'RP2040'),
    board: { mcu: null, power: { '3V3': 3.3, VBUS: 5 }, gnd: ['GND1', 'GND2', 'GND3', 'GND4', 'GND5', 'GND6', 'GND7'] },
  },

  // ------------------------------------------------ prototyping
  {
    type: 'breadboard', name: 'Breadboard (30 columns)', prefix: 'BB', category: PROTO, sim: true, holes: true,
    tags: ['protoboard', 'prototype', 'solderless', 'perfboard', 'strip', 'rails', 'jumper', 'prototyping'],
    description: 'Solderless breadboard. Push a part so its pins sit in the holes and it is wired in: holes a–e (and f–j) of a column are connected, each power rail is one net. Chips straddle the centre gap. Click a hole to run a jumper wire.',
    w: 660, h: 420, pins: bbPins, props: [], defaults: {}, draw: drawBreadboard,
  },

  // ------------------------------------------------ passive
  {
    type: 'resistor', name: 'Resistor', prefix: 'R', category: PASS, sim: true,
    tags: ['ohm', 'pullup', 'pull-down', 'current limit', 'resistance'],
    description: 'Fixed resistor. Limits current; also works as a pull-up / pull-down.',
    w: 60, h: 20, pins: [pin('a', '1', 0, 10, 'passive'), pin('b', '2', 60, 10, 'passive')],
    props: [RES_PROP], defaults: { ohms: 220 }, label: p => formatSI(+p.ohms, 'Ω'), draw: drawResistor,
  },
  {
    type: 'pot', name: 'Potentiometer', prefix: 'POT', category: PASS, sim: true,
    tags: ['analog', 'knob', 'variable resistor', 'trimmer', 'dial', 'adc'],
    description: '3-terminal variable resistor. The wiper voltage follows the position.',
    w: 60, h: 40, pins: [pin('gnd', 'GND', 10, 40, 'passive'), pin('sig', 'SIG', 30, 40, 'analog'), pin('vcc', 'VCC', 50, 40, 'passive')],
    props: [pct('position', 'Position')], defaults: { position: 50 }, label: pctLabel('position'), draw: drawPot,
  },
  {
    type: 'slidepot', name: 'Slide Potentiometer', prefix: 'POT', category: PASS, sim: true,
    tags: ['fader', 'slider', 'analog', 'linear', 'variable resistor'],
    description: 'Linear fader. Wiper voltage follows the slider position.',
    w: 100, h: 40, pins: [pin('gnd', 'GND', 10, 40, 'passive'), pin('sig', 'SIG', 50, 40, 'analog'), pin('vcc', 'VCC', 90, 40, 'passive')],
    props: [pct('position', 'Position')], defaults: { position: 50 }, label: pctLabel('position'), draw: drawSlidePot,
  },
  {
    type: 'diode', name: 'Diode 1N4148', prefix: 'D', category: PASS, sim: true,
    tags: ['rectifier', 'flyback', '1n4007', 'one way', 'protection'],
    description: 'Conducts anode → cathode only (≈0.7 V drop).',
    w: 60, h: 20, pins: [pin('a', 'A', 0, 10, 'passive'), pin('k', 'K', 60, 10, 'passive')],
    props: [], defaults: {}, draw: drawDiode,
  },
  {
    type: 'schottky', name: 'Schottky Diode 1N5819', prefix: 'D', category: PASS, sim: true,
    tags: ['rectifier', 'low drop', 'flyback', 'protection', 'reverse polarity', 'sb140'],
    description: 'Conducts anode → cathode only, with a low ≈0.3 V drop.',
    w: 60, h: 20, pins: [pin('a', 'A', 0, 10, 'passive'), pin('k', 'K', 60, 10, 'passive')],
    props: [], defaults: {}, draw: drawDiodeBody('#2b4a7a', '#e5e5e5'),
  },
  {
    type: 'zener', name: 'Zener Diode', prefix: 'D', category: PASS, sim: false,
    tags: ['voltage reference', 'regulator', 'clamp', '1n4733', 'breakdown', 'shunt'],
    description: 'Drawing only – the reverse breakdown clamp needs the analog (SPICE) solver, planned.',
    w: 60, h: 20, pins: [pin('a', 'A', 0, 10, 'passive'), pin('k', 'K', 60, 10, 'passive')],
    props: [{ key: 'volts', label: 'Zener voltage', type: 'select', options: ['3.3', '5.1', '6.2', '9.1', '12'] }], defaults: { volts: '5.1' },
    label: p => `${p.volts} V`, draw: drawDiodeBody('#8a3a2e', '#222'),
  },
  {
    type: 'elcap', name: 'Electrolytic Capacitor', prefix: 'C', category: PASS, sim: false,
    tags: ['polarized', 'bulk', 'smoothing', 'filter', 'farad', 'cap', 'microfarad'],
    description: 'Drawing only – polarized (long lead / + side to the higher voltage). Needs the analog solver, planned.',
    w: 40, h: 20, pins: [pin('p', '+', 0, 10, 'passive'), pin('n', '−', 40, 10, 'passive')],
    props: [{ key: 'farads', label: 'Capacitance', type: 'si', unit: 'F' }], defaults: { farads: 1e-4 }, label: p => formatSI(+p.farads, 'F'), draw: drawElcap,
  },
  {
    type: 'fuse', name: 'Fuse', prefix: 'F', category: PASS, sim: false,
    tags: ['protection', 'overcurrent', 'glass fuse', 'ptc', 'polyfuse', 'safety'],
    description: 'Drawing only – current limiting is not modelled.',
    w: 60, h: 20, pins: [pin('a', '1', 0, 10, 'passive'), pin('b', '2', 60, 10, 'passive')],
    props: [{ key: 'amps', label: 'Rating', type: 'si', unit: 'A' }], defaults: { amps: 1 }, label: p => formatSI(+p.amps, 'A'), draw: drawFuse,
  },
  {
    type: 'ntc', name: 'NTC Thermistor', prefix: 'RT', category: PASS, sim: false,
    tags: ['temperature', 'thermistor', 'sensor', 'ntc', '10k', 'heat', 'resistance'],
    description: 'Drawing only – its resistance-vs-temperature divider needs the analog solver, planned. Use the LM35 or DHT22 for temperature in the simulator today.',
    w: 60, h: 20, pins: [pin('a', '1', 0, 10, 'passive'), pin('b', '2', 60, 10, 'passive')],
    props: [{ key: 'ohms', label: 'R at 25 °C', type: 'si', unit: 'Ω' }], defaults: { ohms: 10000 }, label: p => formatSI(+p.ohms, 'Ω'), draw: drawNtc,
  },
  {
    type: 'capacitor', name: 'Capacitor', prefix: 'C', category: PASS, sim: false,
    tags: ['decoupling', 'filter', 'farad', 'cap', 'electrolytic', 'ceramic'],
    description: 'Drawing only – needs the analog (SPICE) solver, planned.',
    w: 40, h: 20, pins: [pin('a', '1', 0, 10, 'passive'), pin('b', '2', 40, 10, 'passive')],
    props: [{ key: 'farads', label: 'Capacitance', type: 'si', unit: 'F' }], defaults: { farads: 1e-7 }, label: p => formatSI(+p.farads, 'F'), draw: drawCap,
  },
  {
    type: 'inductor', name: 'Inductor', prefix: 'L', category: PASS, sim: false,
    tags: ['coil', 'choke', 'henry'], description: 'Drawing only – needs the analog (SPICE) solver, planned.',
    w: 60, h: 20, pins: [pin('a', '1', 0, 10, 'passive'), pin('b', '2', 60, 10, 'passive')],
    props: [{ key: 'henry', label: 'Inductance', type: 'si', unit: 'H' }], defaults: { henry: 1e-5 }, label: p => formatSI(+p.henry, 'H'), draw: drawInductor,
  },
  {
    type: 'crystal', name: 'Crystal', prefix: 'Y', category: PASS, sim: false,
    tags: ['oscillator', 'quartz', 'clock', '16mhz', 'xtal'], description: 'Drawing only.',
    w: 40, h: 20, pins: [pin('a', '1', 0, 10, 'passive'), pin('b', '2', 40, 10, 'passive')],
    props: [{ key: 'hz', label: 'Frequency', type: 'si', unit: 'Hz' }], defaults: { hz: 16e6 }, label: p => formatSI(+p.hz, 'Hz'), draw: drawCrystal,
  },

  // ------------------------------------------------ semiconductors
  {
    type: 'npn', name: 'NPN Transistor 2N2222', prefix: 'Q', category: SEMI, sim: true,
    tags: ['bjt', 'switch', 'driver', 'bc547', '2n3904', 'amplifier'],
    description: 'Switch model: C–E conducts when the base is ≥0.6 V above the emitter. Use a base resistor.',
    w: 60, h: 40, pins: [pin('e', 'E', 10, 40, 'passive'), pin('b', 'B', 30, 40), pin('c', 'C', 50, 40, 'passive')],
    props: [], defaults: {}, draw: drawTo92('2N2222'),
  },
  {
    type: 'pnp', name: 'PNP Transistor 2N2907', prefix: 'Q', category: SEMI, sim: true,
    tags: ['bjt', 'switch', 'high side', 'bc557', '2n3906'],
    description: 'Switch model: E–C conducts when the base is ≥0.6 V below the emitter.',
    w: 60, h: 40, pins: [pin('e', 'E', 10, 40, 'passive'), pin('b', 'B', 30, 40), pin('c', 'C', 50, 40, 'passive')],
    props: [], defaults: {}, draw: drawTo92('2N2907'),
  },
  {
    type: 'nmos', name: 'N-MOSFET IRLZ44N', prefix: 'Q', category: SEMI, sim: true,
    tags: ['mosfet', 'transistor', 'fet', 'logic level', 'switch', 'irf520', '2n7000', 'power'],
    description: 'Switch model: D–S conducts when the gate is ≥2 V above the source.',
    w: 60, h: 40, pins: [pin('g', 'G', 10, 40), pin('d', 'D', 30, 40, 'passive'), pin('s', 'S', 50, 40, 'passive')],
    props: [], defaults: {}, draw: drawTo220('IRLZ44N'),
  },
  {
    type: 'pmos', name: 'P-MOSFET IRF9540', prefix: 'Q', category: SEMI, sim: true,
    tags: ['mosfet', 'transistor', 'fet', 'high side', 'switch', 'p-channel', 'irf4905', 'load switch'],
    description: 'Switch model: S–D conducts when the gate is ≥2 V below the source. Source goes to the supply (high-side switch). Legs left to right: G, D, S.',
    w: 60, h: 40, pins: [pin('g', 'G', 10, 40), pin('d', 'D', 30, 40, 'passive'), pin('s', 'S', 50, 40, 'passive')],
    props: [], defaults: {}, draw: drawTo220('IRF9540'),
  },
  {
    type: 'pc817', name: 'Optocoupler PC817', prefix: 'U', category: SEMI, sim: true,
    tags: ['opto', 'optoisolator', 'isolation', 'galvanic', '4n25', 'photocoupler', 'ac817'],
    description: 'Input LED (lights at ≥1.2 V, use a resistor) switches the output transistor: C–E conducts while the LED is on.',
    w: 40, h: 60, pins: [pin('a', 'A', 10, 0, 'passive'), pin('k', 'K', 30, 0, 'passive'), pin('c', 'C', 10, 60, 'passive'), pin('e', 'E', 30, 60, 'passive')],
    props: [], defaults: {}, draw: module('PC817', '#2d3748', 'Opto'),
  },

  // ------------------------------------------------ output
  {
    type: 'led', name: 'LED', prefix: 'LED', category: OUT, sim: true,
    tags: ['light', 'indicator', 'diode', 'lamp'],
    description: 'Lights when the anode is ≥1.6 V above the cathode. PWM-averaged brightness. Needs a series resistor!',
    w: 20, h: 60, pins: [pin('a', 'Anode', 10, 0, 'passive'), pin('k', 'Cathode', 10, 60, 'passive')],
    props: [{ key: 'color', label: 'Color', type: 'select', options: Object.keys(LED_COLORS) }],
    defaults: { color: 'red' }, draw: drawLed,
  },
  {
    type: 'rgbled', name: 'RGB LED', prefix: 'LED', category: OUT, sim: true,
    tags: ['color', 'light', 'rgb', 'common cathode', 'common anode', 'pwm'],
    description: 'Three LEDs in one package. Colours mix from the PWM duty of each channel.',
    w: 80, h: 60, pins: row(['r:R', 'com:COM', 'g:G', 'b:B'], 60),
    props: [{ key: 'common', label: 'Common pin', type: 'select', options: ['cathode', 'anode'] }], defaults: { common: 'cathode' }, draw: drawRgb,
  },
  {
    type: 'buzzer', name: 'Buzzer', prefix: 'BZ', category: OUT, sim: true,
    tags: ['speaker', 'sound', 'beep', 'piezo', 'alarm', 'tone'],
    description: 'Plays sound in your browser: a steady tone on DC, or the pin\'s frequency when you toggle it (tone()).',
    w: 40, h: 40, pins: [pin('p', '+', 10, 40, 'passive'), pin('n', '−', 30, 40, 'passive')],
    props: [], defaults: {}, draw: drawBuzzer,
  },
  {
    type: 'lamp', name: 'Lamp', prefix: 'LP', category: OUT, sim: true,
    tags: ['bulb', 'incandescent', 'light', 'filament', 'indicator', 'load'],
    description: 'Incandescent bulb, either polarity. Glows from ≈60 % of its rated voltage, brightness follows the voltage / PWM. Drive it from a transistor or relay, not a GPIO pin.',
    w: 40, h: 60, pins: [pin('a', '1', 10, 60, 'passive'), pin('b', '2', 30, 60, 'passive')],
    props: [{ key: 'rating', label: 'Rated voltage', type: 'select', options: ['5', '9', '12'] }], defaults: { rating: '5' }, label: p => `${p.rating} V`, draw: drawLamp,
  },

  // ------------------------------------------------ displays
  {
    type: 'lcd1602', name: 'LCD 16×2 (HD44780)', prefix: 'LCD', category: DISP, sim: true,
    tags: ['lcd', 'character display', '1602', 'hd44780', 'liquidcrystal', 'screen', 'text'],
    description: 'Character LCD, parallel 4- or 8-bit mode (LiquidCrystal wiring). I²C backpack version coming with I²C support.',
    w: 320, h: 120, pins: row(['VSS', 'VDD', 'V0', 'RS', 'RW', 'E', 'D0', 'D1', 'D2', 'D3', 'D4', 'D5', 'D6', 'D7', 'A', 'K'], 120),
    optional: ['V0', 'D0', 'D1', 'D2', 'D3', 'A', 'K'], props: [], defaults: {}, draw: drawLcd,
  },
  {
    type: 'seg7', name: '7-Segment Display', prefix: 'DS', category: DISP, sim: true,
    tags: ['seven segment', 'digit', 'number', 'counter', 'numeric'],
    description: 'Single digit. Segments a–g + dp; choose common cathode or common anode.',
    w: 100, h: 140, pins: [...row(['g', 'f', 'com:COM', 'a', 'b'], 0), ...row(['e', 'd', 'com2:COM', 'c', 'dp:DP'], 140)],
    optional: ['com', 'com2', 'dp'],
    props: [{ key: 'common', label: 'Type', type: 'select', options: ['cathode', 'anode'] }], defaults: { common: 'cathode' }, draw: draw7seg,
  },
  {
    type: 'seg4', name: '4-Digit 7-Segment', prefix: 'DS', category: DISP, sim: true,
    tags: ['seven segment', 'multiplexed', 'clock', 'counter', '5641as', 'tm1637'],
    description: 'Multiplexed 4-digit display (common cathode digits D1–D4). Persistence of vision is simulated.',
    w: 240, h: 120, pins: [...row(['D1', 'a', 'f', 'D2', 'D3', 'b'], 0, 20, 40), ...row(['e', 'd', 'dp:DP', 'c', 'g', 'D4'], 120, 20, 40)],
    optional: ['dp'], props: [], defaults: {}, draw: draw4dig,
  },
  {
    type: 'bargraph', name: 'LED Bar Graph (10)', prefix: 'DS', category: DISP, sim: true,
    tags: ['bar', 'level meter', 'vu', 'led array'],
    description: '10 LEDs, separate anodes A1–A10 and a common cathode K.',
    w: 200, h: 60, pins: [...row(['A1', 'A2', 'A3', 'A4', 'A5', 'A6', 'A7', 'A8', 'A9', 'A10'], 0), pin('k', 'K', 110, 60, 'gnd')],
    optional: ['A1', 'A2', 'A3', 'A4', 'A5', 'A6', 'A7', 'A8', 'A9', 'A10'], props: [], defaults: {}, draw: drawBar,
  },
  {
    type: 'matrix8', name: 'LED Matrix 8×8', prefix: 'DS', category: DISP, sim: true,
    tags: ['dot matrix', 'max7219', '1088as', 'pixels', 'scrolling text'],
    description: 'Rows R1–R8 are anodes, columns C1–C8 are cathodes. Scan it from the MCU.',
    w: 160, h: 180, pins: [...row(['C1', 'C2', 'C3', 'C4', 'C5', 'C6', 'C7', 'C8'], 0), ...row(['R1', 'R2', 'R3', 'R4', 'R5', 'R6', 'R7', 'R8'], 180)],
    props: [], defaults: {}, draw: drawMatrix,
  },
  {
    type: 'oled', name: 'OLED 128×64 (SSD1306)', prefix: 'DS', category: DISP, sim: true, i2c: true,
    tags: ['display', 'screen', 'ssd1306', 'i2c', 'graphics', 'adafruit_ssd1306', '0.96'],
    description: 'Real SSD1306 command set over I²C. Wire SDA → A4, SCL → A5. Use Adafruit_SSD1306 + Adafruit_GFX.',
    w: 120, h: 80, pins: row(['GND', 'VCC', 'SCL', 'SDA'], 0, 30),
    props: [{ key: 'address', label: 'I²C address', type: 'select', options: ['0x3C', '0x3D'] }], defaults: { address: '0x3C' }, draw: drawOled,
  },
  {
    type: 'lcd1602i2c', name: 'LCD 16×2 I²C', prefix: 'LCD', category: DISP, sim: true, i2c: true,
    tags: ['lcd', 'i2c', 'pcf8574', 'liquidcrystal_i2c', 'character display', '1602', 'backpack'],
    description: 'HD44780 LCD with a PCF8574 I²C backpack – only 4 wires. Use LiquidCrystal_I2C.',
    w: 320, h: 120, pins: row(['GND', 'VCC', 'SDA', 'SCL'], 0),
    props: [{ key: 'address', label: 'I²C address', type: 'select', options: ['0x27', '0x3F'] }], defaults: { address: '0x27' }, draw: drawLcd,
  },

  // ------------------------------------------------ input
  {
    type: 'button', name: 'Push Button', prefix: 'SW', category: IN, sim: true,
    tags: ['switch', 'momentary', 'tactile', 'press'],
    description: 'Momentary switch. Hold the mouse on it while the simulation runs.',
    w: 40, h: 40, pins: [pin('a', '1', 0, 20, 'passive'), pin('b', '2', 40, 20, 'passive')],
    props: [], defaults: {}, draw: drawButton, input: () => ({ momentary: 'btn' }),
  },
  {
    type: 'switch', name: 'Slide Switch', prefix: 'SW', category: IN, sim: true,
    tags: ['toggle', 'on off', 'latching', 'spst'],
    description: 'Latching switch. Click it during simulation to toggle.',
    w: 40, h: 20, pins: [pin('a', '1', 0, 10, 'passive'), pin('b', '2', 40, 10, 'passive')],
    props: [{ key: 'state', label: 'State', type: 'select', options: ['off', 'on'] }], defaults: { state: 'off' },
    label: p => String(p.state).toUpperCase(), draw: drawSwitch, input: (_, p) => ({ toggle: { state: p.state === 'on' ? 'off' : 'on' } }),
  },
  {
    type: 'dip4', name: 'DIP Switch ×4', prefix: 'SW', category: IN, sim: true,
    tags: ['dip', 'config', 'address', 'switch bank'],
    description: 'Four independent switches (top pin ↔ bottom pin). Click a lever to flip it.',
    w: 80, h: 60, pins: [...row(['a1:1', 'a2:2', 'a3:3', 'a4:4'], 0), ...row(['b1:1', 'b2:2', 'b3:3', 'b4:4'], 60)],
    optional: ['a1', 'a2', 'a3', 'a4', 'b1', 'b2', 'b3', 'b4'],
    props: [1, 2, 3, 4].map(i => ({ key: `s${i}`, label: `Switch ${i}`, type: 'select' as const, options: ['off', 'on'] })),
    defaults: { s1: 'off', s2: 'off', s3: 'off', s4: 'off' }, draw: drawDip,
    input: (pt, p) => { const i = Math.min(4, Math.max(1, Math.floor(pt.x / 20) + 1)); return { toggle: { [`s${i}`]: p[`s${i}`] === 'on' ? 'off' : 'on' } }; },
  },
  {
    type: 'keypad', name: 'Keypad 4×4', prefix: 'KP', category: IN, sim: true,
    tags: ['membrane', 'matrix keypad', 'password', 'numeric', 'keyboard'],
    description: 'Each key connects one row (R1–R4) to one column (C1–C4). Hold a key while running.',
    w: 160, h: 180, pins: row(['R1', 'R2', 'R3', 'R4', 'C1', 'C2', 'C3', 'C4'], 180),
    props: [], defaults: {}, draw: drawKeypad,
    input: pt => { const col = Math.floor((pt.x - 6) / 37), r = Math.floor((pt.y - 6) / 40); return col >= 0 && col < 4 && r >= 0 && r < 4 ? { momentary: `k${r}${col}` } : null; },
  },
  {
    type: 'joystick', name: 'Analog Joystick', prefix: 'J', category: IN, sim: true,
    tags: ['thumbstick', 'xy', 'gamepad', 'ky-023', 'analog'],
    description: 'VRx / VRy follow the X and Y sliders; click the knob to press SW (connects SW to GND).',
    w: 100, h: 100, pins: row(['GND', 'VCC', 'VRX:VRx', 'VRY:VRy', 'SW'], 100),
    optional: ['SW'], props: [pct('x', 'X'), pct('y', 'Y')], defaults: { x: 50, y: 50 }, draw: drawJoystick,
    input: () => ({ momentary: 'sw' }),
  },
  {
    type: 'encoder', name: 'Rotary Encoder KY-040', prefix: 'ENC', category: IN, sim: true,
    tags: ['rotary', 'knob', 'quadrature', 'menu', 'incremental'],
    description: 'Click ⟳ / ⟲ to turn one detent; click the knob to press. Module has CLK/DT pull-ups.',
    w: 100, h: 80, pins: row(['GND', 'VCC:+', 'SW', 'DT', 'CLK'], 80), optional: ['SW'], props: [], defaults: {}, draw: drawEncoder,
    input: pt => ({ momentary: pt.x < 30 ? 'ccw' : pt.x > 70 ? 'cw' : 'sw' }),
  },
  {
    type: 'tilt', name: 'Tilt / Reed Switch', prefix: 'SW', category: IN, sim: true,
    tags: ['ball switch', 'magnet', 'reed', 'orientation', 'door sensor'],
    description: 'Two-pin contact that closes when tilted (or near a magnet). Click to toggle.',
    w: 40, h: 20, pins: [pin('a', '1', 0, 10, 'passive'), pin('b', '2', 40, 10, 'passive')],
    props: [{ key: 'state', label: 'Closed', type: 'select', options: ['off', 'on'] }], defaults: { state: 'off' },
    label: p => (p.state === 'on' ? 'closed' : 'open'), draw: drawTilt, input: (_, p) => ({ toggle: { state: p.state === 'on' ? 'off' : 'on' } }),
  },

  // ------------------------------------------------ sensors
  {
    type: 'dht22', name: 'DHT22 Temp & Humidity', prefix: 'S', category: SENS, sim: true,
    tags: ['temperature', 'humidity', 'climate', 'am2302', 'dht11', 'weather'],
    description: 'Real single-wire protocol. Module includes the DATA pull-up. Set temperature and humidity live.',
    w: 60, h: 80, pins: row(['VCC', 'DATA', 'GND'], 80),
    props: [range('temp', 'Temperature', -40, 80, ' °C', 0.5), pct('hum', 'Humidity')], defaults: { temp: 24, hum: 55 },
    draw: module('', '#e8ecef', undefined, c => <g>{grille(8, 6, c.w - 16, 36)}<text x={c.w / 2} y={52} textAnchor="middle" fontSize={8} fontWeight={700} fill="#343a40" transform={up(c, c.w / 2, 52)}>DHT22</text>{valueText(c, `${c.props.temp}°C ${c.props.hum}%`, 63, '#343a40')}</g>, '#343a40'),
  },
  {
    type: 'hcsr04', name: 'Ultrasonic HC-SR04', prefix: 'S', category: SENS, sim: true,
    tags: ['distance', 'sonar', 'range', 'ultrasound', 'proximity', 'parking'],
    description: 'Real trigger/echo timing: a 10 µs TRIG pulse returns an ECHO pulse of 58 µs per cm.',
    w: 120, h: 60, pins: row(['VCC', 'TRIG:Trig', 'ECHO:Echo', 'GND'], 60, 30),
    props: [range('distance', 'Distance', 2, 400, ' cm')], defaults: { distance: 50 },
    draw: module('', '#1c5aa6', undefined, c => <g>{[28, 92].map(x => <g key={x}><circle cx={x} cy={24} r={18} fill="#c9ced6" stroke="#777" /><circle cx={x} cy={24} r={11} fill="#333" /></g>)}{valueText(c, `${c.props.distance} cm`, 28)}</g>),
  },
  {
    type: 'pir', name: 'PIR Motion HC-SR501', prefix: 'S', category: SENS, sim: true,
    tags: ['motion', 'presence', 'infrared', 'occupancy', 'security', 'alarm'],
    description: 'OUT goes HIGH while motion is detected. Click the dome to toggle motion.',
    w: 80, h: 80, pins: row(['VCC', 'OUT', 'GND'], 80, 20),
    props: [{ key: 'motion', label: 'Motion', type: 'select', options: ['no', 'yes'] }], defaults: { motion: 'no' },
    draw: module('', '#2e7d32', undefined, c => <g><circle cx={40} cy={32} r={24} fill={c.props.motion === 'yes' ? '#fff3bf' : '#f1f3f5'} stroke="#adb5bd" />{valueText(c, c.props.motion === 'yes' ? 'MOTION' : 'idle', 36, '#495057')}</g>),
    input: (_, p) => ({ toggle: { motion: p.motion === 'yes' ? 'no' : 'yes' } }),
  },
  {
    type: 'irobstacle', name: 'IR Obstacle Sensor', prefix: 'S', category: SENS, sim: true,
    tags: ['infrared', 'proximity', 'line', 'avoidance', 'robot', 'tcrt5000'],
    description: 'OUT goes LOW when an obstacle is detected (like the real module). Click to toggle.',
    w: 60, h: 60, pins: row(['VCC', 'GND', 'OUT'], 60),
    props: [{ key: 'obstacle', label: 'Obstacle', type: 'select', options: ['no', 'yes'] }], defaults: { obstacle: 'no' },
    draw: module('IR', '#1b3a6b', undefined, c => <g><circle cx={18} cy={14} r={6} fill="#111" /><circle cx={42} cy={14} r={6} fill="#ddd" />{valueText(c, c.props.obstacle === 'yes' ? 'BLOCKED' : 'clear', 44)}</g>),
    input: (_, p) => ({ toggle: { obstacle: p.obstacle === 'yes' ? 'no' : 'yes' } }),
  },
  {
    type: 'ldr', name: 'Light Sensor (LDR module)', prefix: 'S', category: SENS, sim: true,
    tags: ['light', 'photoresistor', 'brightness', 'lux', 'day night', 'ldr'],
    description: 'AO rises with light (0–VCC). DO goes LOW when light ≥ threshold.',
    w: 80, h: 60, pins: row(['VCC', 'GND', 'DO', 'AO'], 60), optional: ['DO', 'AO'],
    props: [pct('light', 'Light level'), pct('threshold', 'DO threshold')], defaults: { light: 60, threshold: 50 }, label: pctLabel('light'),
    draw: module('LDR', '#1c4e80', undefined, c => <circle cx={c.w / 2} cy={14} r={8} fill="#e9b949" stroke="#8a6a1a" />),
  },
  {
    type: 'lm35', name: 'Temperature LM35', prefix: 'S', category: SENS, sim: true,
    tags: ['temperature', 'thermometer', 'analog', 'tmp36', 'celsius'],
    description: 'Analog output: 10 mV per °C.',
    w: 60, h: 60, pins: row(['VCC:+Vs', 'OUT:Vout', 'GND'], 60),
    props: [range('temp', 'Temperature', 0, 150, ' °C', 0.5)], defaults: { temp: 25 }, label: p => `${p.temp} °C`,
    draw: c => <g><path d={`M8 34 V18 a22 18 0 0 1 44 0 V34 Z`} fill="#222" />{[10, 30, 50].map(x => lead(x, 34, x, c.h))}<text x={30} y={26} textAnchor="middle" fontSize={8} fill="#ccc">LM35</text>{pinLabels({ ...c, pins: [] })}</g>,
  },
  {
    type: 'soil', name: 'Soil Moisture Sensor', prefix: 'S', category: SENS, sim: true,
    tags: ['moisture', 'plant', 'garden', 'irrigation', 'water', 'humidity', 'agriculture'],
    description: 'AO = VCC × moisture %.',
    w: 60, h: 100, pins: row(['VCC', 'GND', 'AO'], 100),
    props: [pct('moisture', 'Moisture')], defaults: { moisture: 40 }, label: pctLabel('moisture'),
    draw: module('SOIL', '#8a6d3b', undefined, c => <g><rect x={12} y={4} width={12} height={50} rx={6} fill="#c9a227" /><rect x={36} y={4} width={12} height={50} rx={6} fill="#c9a227" /></g>),
  },
  {
    type: 'mq2', name: 'Gas Sensor MQ-2', prefix: 'S', category: SENS, sim: true,
    tags: ['gas', 'smoke', 'lpg', 'air quality', 'mq-135', 'co2', 'alarm'],
    description: 'AO = VCC × gas level %. DO goes LOW when gas ≥ threshold.',
    w: 80, h: 80, pins: row(['VCC', 'GND', 'DO', 'AO'], 80), optional: ['DO', 'AO'],
    props: [pct('gas', 'Gas level'), pct('threshold', 'DO threshold')], defaults: { gas: 10, threshold: 50 }, label: pctLabel('gas'),
    draw: module('MQ-2', '#2c3e50', undefined, c => <g><circle cx={40} cy={24} r={18} fill="#b0b5bd" stroke="#555" /><circle cx={40} cy={24} r={12} fill="none" stroke="#777" strokeDasharray="2 2" /></g>),
  },

  {
    type: 'bmp280', name: 'BMP280 Pressure & Temp', prefix: 'S', category: SENS, sim: true, i2c: true,
    tags: ['pressure', 'barometer', 'altitude', 'temperature', 'weather', 'i2c', 'bme280', 'bosch'],
    description: 'Bosch BMP280 over I²C with real calibration data. Use Adafruit_BMP280.',
    w: 80, h: 60, pins: row(['VCC', 'GND', 'SCL', 'SDA'], 0),
    props: [range('temp', 'Temperature', -40, 85, ' °C', 0.1), range('pressure', 'Pressure', 300, 1100, ' hPa', 0.25),
      { key: 'address', label: 'I²C address', type: 'select', options: ['0x76', '0x77'] }],
    defaults: { temp: 22.5, pressure: 1013.25, address: '0x76' },
    draw: module('BMP280', '#5b2c83', undefined, c => <rect x={c.w / 2 - 7} y={c.h - 22} width={14} height={10} rx={1} fill="#c9ced6" />),
  },
  {
    type: 'mpu6050', name: 'MPU-6050 Accel & Gyro', prefix: 'S', category: SENS, sim: true, i2c: true,
    tags: ['accelerometer', 'gyroscope', 'imu', 'tilt', 'motion', 'gy-521', 'i2c', 'orientation'],
    description: '6-axis IMU over I²C. Set acceleration (g) and rotation (°/s) live. Use the MPU6050 library or Wire.',
    w: 100, h: 60, pins: row(['VCC', 'GND', 'SCL', 'SDA', 'INT'], 0), optional: ['INT'],
    props: [range('ax', 'Accel X', -2, 2, ' g', 0.01), range('ay', 'Accel Y', -2, 2, ' g', 0.01), range('az', 'Accel Z', -2, 2, ' g', 0.01),
      range('gx', 'Gyro X', -250, 250, ' °/s'), range('gy', 'Gyro Y', -250, 250, ' °/s'), range('gz', 'Gyro Z', -250, 250, ' °/s'),
      range('temp', 'Temperature', -40, 85, ' °C', 0.5), { key: 'address', label: 'I²C address', type: 'select', options: ['0x68', '0x69'] }],
    defaults: { ax: 0, ay: 0, az: 1, gx: 0, gy: 0, gz: 0, temp: 25, address: '0x68' },
    draw: module('MPU-6050', '#1565c0', 'GY-521', c => <rect x={c.w / 2 - 9} y={c.h - 24} width={18} height={12} rx={1} fill="#111" />),
  },
  {
    type: 'ds3231', name: 'DS3231 RTC', prefix: 'RTC', category: SENS, sim: true, i2c: true,
    tags: ['rtc', 'real time clock', 'time', 'date', 'ds1307', 'ds3231', 'i2c', 'clock', 'alarm', 'temperature'],
    description: 'Real-time clock over I²C (0x68). Time registers 0x00–0x06 in BCD, refreshed as the simulation runs. Read it with Wire.',
    w: 90, h: 60, pins: row(['VCC', 'GND', 'SCL', 'SDA'], 0),
    props: [
      { key: 'start', label: 'Start time', type: 'text', help: 'HH:MM:SS, 24-hour clock' },
      { key: 'date', label: 'Start date', type: 'text', help: 'YYYY-MM-DD' },
    ],
    defaults: { start: '12:00:00', date: '2026-01-01', address: '0x68' },
    draw: module('DS3231', '#1e3a8a', 'RTC', c => valueText(c, String(c.props.start ?? '12:00:00'), c.h - 20, '#dbe4ff')),
  },
  {
    type: 'ads1115', name: 'ADS1115 16-bit ADC', prefix: 'ADC', category: SENS, sim: true, i2c: true,
    tags: ['adc', 'analog', 'i2c', 'ads1115', 'ads1015', '16-bit', 'measure', 'voltage', 'converter'],
    description: '4-channel 16-bit I²C ADC (0x48–0x4B). Single-ended A0–A3 and differential inputs with the usual PGA settings; read the conversion register with Wire.',
    w: 90, h: 60, pins: row(['VCC', 'GND', 'SCL', 'SDA'], 0),
    props: [
      range('a0', 'A0 voltage', 0, 5, ' V', 0.01), range('a1', 'A1 voltage', 0, 5, ' V', 0.01),
      range('a2', 'A2 voltage', 0, 5, ' V', 0.01), range('a3', 'A3 voltage', 0, 5, ' V', 0.01),
      { key: 'address', label: 'I²C address', type: 'select', options: ['0x48', '0x49', '0x4a', '0x4b'] },
    ],
    defaults: { a0: 1.65, a1: 0.8, a2: 2.5, a3: 0, address: '0x48' },
    draw: module('ADS1115', '#0f766e', '16-bit ADC', c => valueText(c, `${(+c.props.a0).toFixed(2)} V`, c.h - 20)),
  },

  {
    type: 'touch', name: 'Touch Sensor TTP223', prefix: 'S', category: SENS, sim: true,
    tags: ['capacitive', 'touch', 'button', 'ttp223', 'pad'], description: 'OUT is HIGH while touched. Hold the mouse on it while running.',
    w: 60, h: 60, pins: row(['VCC', 'GND', 'OUT:SIG'], 60), props: [], defaults: {},
    draw: module('', '#c62828', undefined, c => <g><circle cx={30} cy={24} r={16} fill={(c.live.pressedKeys ?? []).includes('btn') ? '#ffc9c9' : '#e9ecef'} stroke="#999" />{valueText(c, 'TOUCH', 27, '#495057')}</g>),
    input: () => ({ momentary: 'btn' }),
  },
  {
    type: 'soundsensor', name: 'Sound Sensor (KY-038)', prefix: 'S', category: SENS, sim: true,
    tags: ['microphone', 'sound', 'clap', 'noise', 'ky-038', 'audio'], description: 'DO goes HIGH while a loud sound is detected. Click to toggle.',
    w: 80, h: 60, pins: row(['VCC', 'GND', 'DO'], 60, 20), props: [{ key: 'loud', label: 'Loud sound', type: 'select', options: ['no', 'yes'] }], defaults: { loud: 'no' },
    draw: module('', '#1565c0', undefined, c => <g><circle cx={22} cy={22} r={13} fill="#adb5bd" stroke="#555" /><circle cx={22} cy={22} r={8} fill="#222" />{valueText(c, c.props.loud === 'yes' ? 'LOUD' : 'quiet', 26)}</g>),
    input: (_, p) => ({ toggle: { loud: p.loud === 'yes' ? 'no' : 'yes' } }),
  },
  {
    type: 'flame', name: 'Flame Sensor', prefix: 'S', category: SENS, sim: true,
    tags: ['fire', 'flame', 'ir', 'safety', 'alarm'], description: 'DO goes LOW when a flame is detected (like the real module). Click to toggle.',
    w: 60, h: 60, pins: row(['VCC', 'GND', 'DO'], 60), props: [{ key: 'flame', label: 'Flame', type: 'select', options: ['no', 'yes'] }], defaults: { flame: 'no' },
    draw: module('', '#283593', undefined, c => <g><ellipse cx={30} cy={18} rx={6} ry={9} fill="#111" />{c.props.flame === 'yes' && <path d="M30 4 q6 8 0 14 q-6 -6 0 -14" fill="#ff922b" />}{valueText(c, c.props.flame === 'yes' ? 'FLAME' : 'none', 40)}</g>),
    input: (_, p) => ({ toggle: { flame: p.flame === 'yes' ? 'no' : 'yes' } }),
  },
  {
    type: 'hall', name: 'Hall Sensor (KY-003)', prefix: 'S', category: SENS, sim: true,
    tags: ['magnet', 'hall effect', 'a3144', 'rpm', 'position'], description: 'OUT goes LOW near a magnet. Click to toggle the magnet.',
    w: 60, h: 60, pins: row(['VCC', 'GND', 'OUT'], 60), props: [{ key: 'magnet', label: 'Magnet near', type: 'select', options: ['no', 'yes'] }], defaults: { magnet: 'no' },
    draw: module('HALL', '#37474f', undefined, c => valueText(c, c.props.magnet === 'yes' ? 'MAGNET' : '—', 40)),
    input: (_, p) => ({ toggle: { magnet: p.magnet === 'yes' ? 'no' : 'yes' } }),
  },
  {
    type: 'rain', name: 'Rain Sensor', prefix: 'S', category: SENS, sim: true,
    tags: ['rain', 'water', 'weather', 'drop', 'leak'], description: 'AO falls as it gets wetter; DO goes LOW above the threshold.',
    w: 80, h: 60, pins: row(['VCC', 'GND', 'DO', 'AO'], 60), optional: ['DO', 'AO'],
    props: [pct('wet', 'Wetness'), pct('threshold', 'DO threshold')], defaults: { wet: 0, threshold: 40 }, label: pctLabel('wet'),
    draw: module('RAIN', '#00695c', undefined, c => <g>{[0, 1, 2, 3].map(i => <rect key={i} x={10} y={8 + i * 6} width={60} height={2} fill="#c9a227" />)}</g>),
  },

  // ------------------------------------------------ actuators
  {
    type: 'servo', name: 'Servo Motor SG90', prefix: 'M', category: ACT, sim: true,
    tags: ['motor', 'sg90', 'pwm', 'actuator', 'arm', 'angle', 'mg996r'],
    description: 'Reads the SIG pulse width (0.5–2.5 ms → 0–180°).',
    w: 80, h: 60, pins: row(['GND', 'VCC:V+', 'SIG'], 60, 10, 20), props: [], defaults: {}, draw: drawServo,
  },
  {
    type: 'dcmotor', name: 'DC Motor', prefix: 'M', category: ACT, sim: true,
    tags: ['motor', 'fan', 'wheel', 'robot', 'pwm', 'spin'],
    description: 'Spins with speed and direction from the average voltage across it. Drive it through a transistor!',
    w: 60, h: 60, pins: [pin('p', '+', 10, 60, 'passive'), pin('n', '−', 50, 60, 'passive')], props: [], defaults: {}, draw: drawMotor,
  },
  {
    type: 'stepper', name: 'Stepper 28BYJ-48 + ULN2003', prefix: 'M', category: ACT, sim: true,
    tags: ['stepper', 'motor', 'uln2003', 'position', '28byj'],
    description: 'Counts half/full/wave steps on IN1–IN4 (4096 half-steps per turn).',
    w: 120, h: 100, pins: row(['IN1', 'IN2', 'IN3', 'IN4', 'VCC:+', 'GND:−'], 100), props: [], defaults: {}, draw: drawStepper,
  },
  {
    type: 'relay', name: 'Relay Module', prefix: 'K', category: ACT, sim: true,
    tags: ['switch', 'mains', 'load', 'driver', 'srd-05vdc', 'lamp', 'pump'],
    description: 'IN switches COM between NC (off) and NO (on). Trigger level selectable.',
    w: 100, h: 60, pins: [...row(['VCC', 'GND', 'IN'], 60), ...row(['NO', 'COM', 'NC'], 0, 30)], optional: ['NO', 'COM', 'NC'],
    props: [{ key: 'trigger', label: 'Active level', type: 'select', options: ['high', 'low'] }], defaults: { trigger: 'high' }, draw: drawRelay,
  },

  // ------------------------------------------------ logic
  ...(['and', 'or', 'not', 'nand', 'nor', 'xor', 'xnor', 'buf'] as const).map(g => ({
    type: g, name: `${g.toUpperCase()} Gate`, prefix: 'U', category: LOGIC, sim: true,
    tags: ['logic', 'gate', 'boolean', 'digital', '74hc', g === 'not' ? 'inverter' : g === 'buf' ? 'buffer' : '7400'],
    description: `Ideal ${g.toUpperCase()} gate (floating inputs read LOW).`,
    w: 60, h: 40, pins: g === 'not' || g === 'buf' ? [pin('a', 'A', 0, 20), pin('y', 'Y', 60, 20)] : [pin('a', 'A', 0, 10), pin('b', 'B', 0, 30), pin('y', 'Y', 60, 20)],
    props: [], defaults: {}, draw: drawGate(g),
  } satisfies PartDef)),
  {
    type: 'hc595', name: '74HC595 Shift Register', prefix: 'U', category: LOGIC, sim: true,
    tags: ['shift register', 'serial to parallel', 'output expander', 'shiftOut', 'sipo'],
    description: '8-bit serial-in / parallel-out. Shifts DS on SHCP↑, latches on STCP↑. Tie OE low, MR high.',
    w: 160, h: 60, pins: [...row(['VCC', 'Q0', 'DS', 'OE', 'STCP', 'SHCP', 'MR', 'Q7S'], 0), ...row(['Q1', 'Q2', 'Q3', 'Q4', 'Q5', 'Q6', 'Q7', 'GND'], 60)],
    optional: ['Q0', 'Q1', 'Q2', 'Q3', 'Q4', 'Q5', 'Q6', 'Q7', 'Q7S'], props: [], defaults: {}, draw: drawDip16('74HC595'),
  },


  // ------------------------------------------------ logic tools (Proteus-style)
  {
    type: 'logicstate', name: 'Logic State', prefix: 'L', category: TOOLS, sim: true,
    tags: ['logicstate', 'toggle', 'source', 'input', '0 1', 'high low', 'proteus', 'digital'],
    description: 'Drives its pin to a steady 1 (5 V) or 0 (0 V). Click it while running to flip it.',
    w: 40, h: 40, pins: [pin('out', 'OUT', 40, 20)],
    props: [{ key: 'state', label: 'State', type: 'select', options: ['0', '1'] }], defaults: { state: '0' },
    draw: drawLogicState, input: (_, p) => ({ toggle: { state: p.state === '1' ? '0' : '1' } }),
  },
  {
    type: 'logictoggle', name: 'Logic Toggle (momentary)', prefix: 'L', category: TOOLS, sim: true,
    tags: ['logictoggle', 'momentary', 'pulse', 'source', 'push', 'proteus', 'digital'],
    description: 'Outputs 1 only while you hold the mouse on it, 0 otherwise.',
    w: 40, h: 40, pins: [pin('out', 'OUT', 40, 20)], props: [], defaults: {},
    draw: drawLogicState, input: () => ({ momentary: 'btn' }),
  },
  {
    type: 'clockgen', name: 'Clock Generator', prefix: 'CLK', category: TOOLS, sim: true,
    tags: ['clock', 'square wave', 'oscillator', 'pulse', 'frequency', 'signal generator', 'dclock'],
    description: 'Square wave (0 / 5 V) at the chosen frequency and duty cycle. Works with or without a microcontroller.',
    w: 60, h: 40, pins: [pin('out', 'OUT', 60, 20)],
    props: [{ key: 'freq', label: 'Frequency', type: 'select', options: ['0.5', '1', '2', '5', '10', '50', '100', '500', '1000', '5000', '10000'], unit: 'Hz' }, range('duty', 'Duty cycle', 5, 95, '%'), range('amplitude', 'Amplitude', 1, 5, ' V', 0.1)],
    defaults: { freq: '1', duty: 50, amplitude: 5 }, label: p => `${+p.freq >= 1000 ? +p.freq / 1000 + ' kHz' : p.freq + ' Hz'}`, draw: drawClock,
  },
  {
    type: 'scope', name: 'Oscilloscope (4 ch)', prefix: 'OSC', category: INST, sim: true,
    tags: ['oscilloscope', 'scope', 'waveform', 'signal', 'measure', 'frequency', 'virtual instrument', 'volts div', 'time div', 'coupling', 'trigger'],
    description: 'Four live channels (A–D) referenced to GND. Per channel: on/off, DC/AC coupling and volts/div. Time/div and an edge trigger set the window; Vpp and frequency are measured for every channel.',
    w: 240, h: 150, pins: [pin('A', 'A', 0, 30), pin('B', 'B', 0, 60), pin('C', 'C', 0, 90), pin('D', 'D', 0, 120), pin('GND', 'GND', 120, 150, 'gnd')],
    optional: ['B', 'C', 'D', 'GND'],
    props: [
      { key: 'timebase', label: 'Time / div', type: 'select', options: ['0.05', '0.1', '0.2', '0.5', '1', '2', '5', '10', '20', '50', '100', '200', '500'], unit: 'ms' },
      { key: 'trigger', label: 'Trigger source', type: 'select', options: ['A', 'B', 'C', 'D', 'Auto'], help: 'Rising edge at 2.5 V; Auto = free running' },
      ...SCOPE_CH.flatMap(ch => ([
        { key: `ch${ch}`, label: `Channel ${ch}`, type: 'bool' as const },
        { key: `coup${ch}`, label: `Channel ${ch} coupling`, type: 'select' as const, options: ['DC', 'AC'] },
        { key: `vdiv${ch}`, label: `Channel ${ch} volts / div`, type: 'select' as const, options: ['0.1', '0.2', '0.5', '1', '2', '5'] },
      ])),
    ],
    defaults: {
      timebase: '10', trigger: 'A', chA: true, chB: true, chC: true, chD: true,
      coupA: 'DC', coupB: 'DC', coupC: 'DC', coupD: 'DC',
      vdivA: '2', vdivB: '2', vdivC: '2', vdivD: '2',
    }, draw: drawScope,
  },
  {
    type: 'dcsource', name: 'DC Voltage Source', prefix: 'V', category: PWR, sim: true,
    tags: ['power supply', 'bench supply', 'voltage', 'adjustable', 'source', 'vdc'],
    description: 'Adjustable ideal DC source (0–30 V) between + and −.',
    w: 40, h: 60, pins: [pin('p', '+', 20, 0, 'power'), pin('n', '−', 20, 60, 'gnd')],
    props: [range('volts', 'Voltage', 0, 30, ' V', 0.1)], defaults: { volts: 12 }, label: p => `${p.volts} V`, draw: c => drawBattery({ ...c, props: { volts: c.props.volts } }),
  },
  {
    type: 'spdt', name: 'SPDT Toggle Switch', prefix: 'SW', category: IN, sim: true,
    tags: ['changeover', 'selector', 'toggle', 'two way', 'switch'],
    description: 'COM connects to A or B. Click to flip while running.',
    w: 60, h: 40, pins: [pin('com', 'COM', 0, 20, 'passive'), pin('a', 'A', 60, 10, 'passive'), pin('b', 'B', 60, 30, 'passive')], optional: ['a', 'b'],
    props: [{ key: 'pos', label: 'Position', type: 'select', options: ['A', 'B'] }], defaults: { pos: 'A' }, draw: drawSpdt,
    input: (_, p) => ({ toggle: { pos: p.pos === 'B' ? 'A' : 'B' } }),
  },
  {
    type: 'dff', name: 'D Flip-Flop', prefix: 'U', category: LOGIC, sim: true,
    tags: ['flip flop', 'latch', 'register', '74hc74', 'memory', 'sequential', 'edge triggered'],
    description: 'Q takes D on each rising CLK edge. S̄ / R̄ are active-low async set / reset (leave open if unused).',
    w: 80, h: 80, pins: [pin('D', 'D', 0, 20), pin('CLK', 'CLK', 0, 60), pin('Q', 'Q', 80, 20), pin('nQ', 'Q̄', 80, 60), pin('S', 'S̄', 40, 0), pin('R', 'R̄', 40, 80)],
    optional: ['nQ', 'S', 'R', 'Q'], props: [], defaults: {}, draw: drawFF('D FF'),
  },
  {
    type: 'jkff', name: 'JK Flip-Flop', prefix: 'U', category: LOGIC, sim: true,
    tags: ['flip flop', 'toggle', 't flip flop', 'counter', '74hc107', 'sequential'],
    description: 'On a rising CLK: J K = 1 0 set, 0 1 reset, 1 1 toggle, 0 0 hold.',
    w: 80, h: 80, pins: [pin('J', 'J', 0, 20), pin('CLK', 'CLK', 0, 40), pin('K', 'K', 0, 60), pin('Q', 'Q', 80, 20), pin('nQ', 'Q̄', 80, 60), pin('S', 'S̄', 40, 0), pin('R', 'R̄', 40, 80)],
    optional: ['nQ', 'S', 'R', 'Q'], props: [], defaults: {}, draw: drawFF('JK FF'),
  },
  {
    type: 'cd4017', name: 'CD4017 Decade Counter', prefix: 'U', category: LOGIC, sim: true,
    tags: ['counter', 'decade', 'johnson', 'led chaser', 'sequencer', '4017'],
    description: 'One of Q0–Q9 is high; each rising CLK moves to the next. RST high → Q0. EN (clock inhibit) high pauses.',
    w: 160, h: 60, pins: [...row(['VDD', 'RST', 'CLK', 'EN:EN̄', 'CO', 'Q9', 'Q4', 'Q8'], 0), ...row(['Q5', 'Q1', 'Q0', 'Q2', 'Q6', 'Q7', 'Q3', 'VSS:VSS'], 60)],
    optional: ['RST', 'EN', 'CO', 'Q0', 'Q1', 'Q2', 'Q3', 'Q4', 'Q5', 'Q6', 'Q7', 'Q8', 'Q9'], props: [], defaults: {}, draw: drawDip16('CD4017'),
  },
  {
    type: 'hc138', name: '74HC138 3-to-8 Decoder', prefix: 'U', category: LOGIC, sim: true,
    tags: ['decoder', 'demultiplexer', 'demux', 'address', '3 to 8', 'chip select'],
    description: 'Y0̄–Y7̄ active low: the output picked by A2 A1 A0 goes low when Ē1, Ē2 are low and E3 high.',
    w: 160, h: 60, pins: [...row(['VCC', 'Y0', 'Y1', 'Y2', 'Y3', 'Y4', 'Y5', 'Y6'], 0), ...row(['A0', 'A1', 'A2', 'E1:Ē1', 'E2:Ē2', 'E3', 'Y7', 'GND'], 60)],
    optional: ['Y0', 'Y1', 'Y2', 'Y3', 'Y4', 'Y5', 'Y6', 'Y7', 'E3'], props: [], defaults: {}, draw: drawDip16('74HC138'),
  },
  {
    type: 'cd4511', name: 'CD4511 BCD → 7-Segment', prefix: 'U', category: LOGIC, sim: true,
    tags: ['bcd', 'seven segment driver', 'decoder', 'display driver', '4511', '7447'],
    description: 'Drives a common-cathode display from a BCD digit on D C B A. LT̄ lamp test, BL̄ blank, LE latch (leave open if unused).',
    w: 160, h: 60, pins: [...row(['VDD', 'f', 'g', 'a', 'b', 'c', 'd', 'e'], 0), ...row(['B', 'C', 'LT:LT̄', 'BL:BL̄', 'LE', 'D', 'A', 'VSS'], 60)],
    optional: ['a', 'b', 'c', 'd', 'e', 'f', 'g', 'LT', 'BL', 'LE'], props: [], defaults: {}, draw: drawDip16('CD4511'),
  },
  {
    type: 'l298n', name: 'L298N Motor Driver', prefix: 'U', category: ACT, sim: true,
    tags: ['h bridge', 'motor driver', 'dc motor', 'robot', 'l293d', 'direction', 'pwm'],
    description: 'Dual H-bridge. IN1/IN2 set OUT1/OUT2 (and IN3/IN4 → OUT3/OUT4) from VS; ENA/ENB PWM speed (open = jumper on).',
    w: 160, h: 100, pins: [...row(['OUT1', 'OUT2'], 0, 20), ...row(['OUT3', 'OUT4'], 0, 120), ...row(['VS:12V', 'GND', 'ENA', 'IN1', 'IN2', 'IN3', 'IN4', 'ENB'], 100)],
    optional: ['OUT1', 'OUT2', 'OUT3', 'OUT4', 'ENA', 'ENB', 'IN1', 'IN2', 'IN3', 'IN4'], props: [], defaults: {}, draw: drawL298,
  },

  // ------------------------------------------------ power
  {
    type: 'gnd', hideRef: true, name: 'Ground', prefix: 'GND', category: PWR, sim: true,
    tags: ['0v', 'earth', 'reference', 'power'], description: '0 V reference.',
    w: 20, h: 20, pins: [pin('g', 'GND', 10, 0, 'gnd')], props: [], defaults: {}, draw: drawGnd,
  },
  {
    type: 'vcc', hideRef: true, name: '5V Supply', prefix: 'VCC', category: PWR, sim: true,
    tags: ['power', 'supply', 'rail', 'vcc', '5v'], description: 'Ideal 5 V source.',
    w: 20, h: 20, pins: [pin('v', '5V', 10, 20, 'power')], props: [], defaults: {}, draw: drawVcc,
  },
  {
    type: 'vcc33', hideRef: true, name: '3.3V Supply', prefix: 'VCC', category: PWR, sim: true,
    tags: ['power', 'supply', 'rail', '3v3', '3.3v'], description: 'Ideal 3.3 V source.',
    w: 20, h: 20, pins: [pin('v', '3.3V', 10, 20, 'power')], props: [], defaults: {}, draw: drawVcc,
  },
  {
    type: 'battery', name: 'Battery', prefix: 'BT', category: PWR, sim: true,
    tags: ['cell', '9v', 'aa', 'lipo', '18650', 'power', 'source'],
    description: 'Ideal DC source between + and −. If − floats it is taken as 0 V.',
    w: 40, h: 60, pins: [pin('p', '+', 20, 0, 'power'), pin('n', '−', 20, 60, 'gnd')],
    props: [{ key: 'volts', label: 'Voltage', type: 'select', options: ['1.5', '3', '3.7', '5', '9', '12'] }], defaults: { volts: '9' }, draw: drawBattery,
  },
  {
    type: 'reg7805', name: 'Regulator 7805 (5 V)', prefix: 'U', category: PWR, sim: true,
    tags: ['voltage regulator', 'lm7805', 'l7805', 'linear', 'ldo', 'supply', '5v', 'power'],
    description: 'Fixed +5 V linear regulator. OUT = 5 V once IN is ≥7 V above GND (≈2 V dropout). Add 0.33 µF / 0.1 µF capacitors on real hardware.',
    w: 60, h: 40, pins: [pin('IN', 'IN', 10, 40, 'power'), pin('GND', 'GND', 30, 40, 'gnd'), pin('OUT', 'OUT', 50, 40, 'power')],
    props: [], defaults: {}, draw: module('7805', '#2b2b30', '5 V', c => <rect x={6} y={4} width={c.w - 12} height={10} rx={2} fill="rgba(255,255,255,.25)" />),
  },
  {
    type: 'ams1117', name: 'Regulator AMS1117 (3.3 V)', prefix: 'U', category: PWR, sim: true,
    tags: ['voltage regulator', 'ldo', 'lm1117', '3v3', '3.3v', 'linear', 'supply', 'power'],
    description: 'Fixed +3.3 V low-dropout regulator. OUT = 3.3 V once IN is ≥4.4 V above GND (≈1.1 V dropout).',
    w: 60, h: 40, pins: [pin('IN', 'IN', 10, 40, 'power'), pin('GND', 'GND', 30, 40, 'gnd'), pin('OUT', 'OUT', 50, 40, 'power')],
    props: [], defaults: {}, draw: module('AMS1117', '#1f4d3a', '3.3 V', c => <rect x={6} y={4} width={c.w - 12} height={10} rx={2} fill="rgba(255,255,255,.25)" />),
  },

  // ------------------------------------------------ instruments
  {
    type: 'voltmeter', name: 'Voltmeter', prefix: 'VM', category: INST, sim: true,
    tags: ['multimeter', 'measure', 'voltage', 'dmm', 'probe'],
    description: 'Measures between + and COM. DC mode shows the PWM-averaged voltage, AC mode the true RMS of the fluctuating part.',
    w: 80, h: 60, pins: [pin('p', '+', 20, 60), pin('n', 'COM', 60, 60)],
    props: [{ key: 'mode', label: 'Mode', type: 'select', options: ['DC', 'AC (RMS)'] }], defaults: { mode: 'DC' }, draw: drawMeter,
  },
  {
    type: 'probe', name: 'Logic Probe', prefix: 'LP', category: INST, sim: true,
    tags: ['logic', 'probe', 'high low', 'debug', 'test'],
    description: 'Shows H, L or Z (floating) for the net it touches.',
    w: 60, h: 20, pins: [pin('in', 'IN', 0, 10)],
    props: [{ key: 'threshold', label: 'Logic family', type: 'select', options: ['2.5', '1.4'], help: '2.5 V = CMOS, 1.4 V = TTL' }],
    defaults: { threshold: '2.5' }, draw: drawProbe,
  },
];

export const PARTS: Record<string, PartDef> = Object.fromEntries(PART_LIST.map(p => [p.type, p]));
export const CATEGORIES = [...new Set(PART_LIST.map(p => p.category))];
