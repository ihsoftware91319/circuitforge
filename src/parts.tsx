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
function drawDiode({ w, h }: DrawCtx): ReactNode {
  return (
    <g>
      {lead(0, h / 2, w, h / 2)}
      <rect x={14} y={4} width={w - 28} height={h - 8} rx={3} fill="#222" />
      <rect x={w - 22} y={4} width={4} height={h - 8} fill="#ccc" />
    </g>
  );
}

// ---------------------------------------------------------------- semiconductors
function drawBjt(pnp: boolean) {
  return ({ w, h }: DrawCtx): ReactNode => (
    <g stroke={STROKE} strokeWidth={1.6} fill="none">
      <circle cx={22} cy={20} r={15} fill="var(--canvas)" />
      <line x1={0} y1={20} x2={16} y2={20} />
      <line x1={16} y1={10} x2={16} y2={30} strokeWidth={2.5} />
      <line x1={16} y1={15} x2={30} y2={6} /><line x1={30} y1={6} x2={30} y2={0} />
      <line x1={16} y1={25} x2={30} y2={34} /><line x1={30} y1={34} x2={30} y2={h} />
      {pnp ? <path d="M19 23 l3 -5 l2 5 Z" fill={STROKE} /> : <path d="M27 32 l-6 -1 l3 -4 Z" fill={STROKE} />}
      <text x={w - 2} y={10} fontSize={6} fill={TEXT} stroke="none" textAnchor="end">C</text>
      <text x={w - 2} y={36} fontSize={6} fill={TEXT} stroke="none" textAnchor="end">E</text>
    </g>
  );
}
function drawMosfet({ w, h }: DrawCtx): ReactNode {
  return (
    <g stroke={STROKE} strokeWidth={1.6} fill="none">
      <circle cx={22} cy={20} r={15} fill="var(--canvas)" />
      <line x1={0} y1={20} x2={13} y2={20} /><line x1={13} y1={11} x2={13} y2={29} />
      <line x1={17} y1={10} x2={17} y2={30} strokeDasharray="5 2.5" strokeWidth={2.2} />
      <line x1={17} y1={12} x2={30} y2={12} /><line x1={30} y1={12} x2={30} y2={0} />
      <line x1={17} y1={28} x2={30} y2={28} /><line x1={30} y1={28} x2={30} y2={h} />
      <path d="M18 20 l5 -3 v6 Z" fill={STROKE} /><line x1={23} y1={20} x2={30} y2={20} /><line x1={30} y1={20} x2={30} y2={28} />
      <text x={w - 2} y={10} fontSize={6} fill={TEXT} stroke="none" textAnchor="end">D</text>
      <text x={w - 2} y={36} fontSize={6} fill={TEXT} stroke="none" textAnchor="end">S</text>
    </g>
  );
}

// ---------------------------------------------------------------- outputs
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
    const inv = kind.startsWith('n') && kind !== 'not' || kind === 'not';
    const base = kind.replace(/^n(?!ot)/, '');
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

const SENS = 'Sensors', ACT = 'Actuators', DISP = 'Displays', OUT = 'Output', IN = 'Input', PASS = 'Passive', SEMI = 'Semiconductors', LOGIC = 'Logic ICs', PWR = 'Power', INST = 'Instruments', BOARDS = 'Boards';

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
    type: 'esp32', name: 'ESP32 DevKit V1', prefix: 'U', category: BOARDS, sim: false,
    tags: ['esp32', 'wifi', 'bluetooth', 'iot', 'espressif', 'mcu'],
    description: 'Drawing only for now – ESP32 emulation needs a QEMU/Renode backend (planned).',
    w: 300, h: 120,
    pins: [...row(['EN', 'VP', 'VN', 'D34', 'D35', 'D32', 'D33', 'D25', 'D26', 'D27', 'D14', 'D12', 'D13', 'GND1:GND', 'VIN'], 0),
      ...row(['D23', 'D22', 'TX0', 'RX0', 'D21', 'D19', 'D18', 'D5', 'TX2', 'RX2', 'D4', 'D2', 'D15', 'GND2:GND', '3V3:3V3'], 120)],
    props: [], defaults: {}, draw: board('ESP32 DEVKIT', '#1e1e1e', 'ESP-WROOM-32'),
    board: { mcu: null, power: { '3V3': 3.3 }, gnd: ['GND1', 'GND2'] },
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
    w: 40, h: 40, pins: [pin('b', 'B', 0, 20), pin('c', 'C', 30, 0, 'passive'), pin('e', 'E', 30, 40, 'passive')],
    props: [], defaults: {}, draw: drawBjt(false),
  },
  {
    type: 'pnp', name: 'PNP Transistor 2N2907', prefix: 'Q', category: SEMI, sim: true,
    tags: ['bjt', 'switch', 'high side', 'bc557', '2n3906'],
    description: 'Switch model: E–C conducts when the base is ≥0.6 V below the emitter.',
    w: 40, h: 40, pins: [pin('b', 'B', 0, 20), pin('c', 'C', 30, 0, 'passive'), pin('e', 'E', 30, 40, 'passive')],
    props: [], defaults: {}, draw: drawBjt(true),
  },
  {
    type: 'nmos', name: 'N-MOSFET IRLZ44N', prefix: 'Q', category: SEMI, sim: true,
    tags: ['mosfet', 'transistor', 'fet', 'logic level', 'switch', 'irf520', '2n7000', 'power'],
    description: 'Switch model: D–S conducts when the gate is ≥2 V above the source.',
    w: 40, h: 40, pins: [pin('g', 'G', 0, 20), pin('d', 'D', 30, 0, 'passive'), pin('s', 'S', 30, 40, 'passive')],
    props: [], defaults: {}, draw: drawMosfet,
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
    w: 200, h: 60, pins: [...row(['A1', 'A2', 'A3', 'A4', 'A5', 'A6', 'A7', 'A8', 'A9', 'A10'], 0), pin('k', 'K', 100, 60, 'gnd')],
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

  // ------------------------------------------------ actuators
  {
    type: 'servo', name: 'Servo Motor SG90', prefix: 'M', category: ACT, sim: true,
    tags: ['motor', 'sg90', 'pwm', 'actuator', 'arm', 'angle', 'mg996r'],
    description: 'Reads the SIG pulse width (0.5–2.5 ms → 0–180°).',
    w: 80, h: 60, pins: row(['GND', 'VCC:V+', 'SIG'], 60, 10, 30), props: [], defaults: {}, draw: drawServo,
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
  ...(['and', 'or', 'not', 'nand', 'nor', 'xor'] as const).map(g => ({
    type: g, name: `${g.toUpperCase()} Gate`, prefix: 'U', category: LOGIC, sim: true,
    tags: ['logic', 'gate', 'boolean', 'digital', '74hc', g === 'not' ? 'inverter' : '7400'],
    description: `Ideal ${g.toUpperCase()} gate (floating inputs read LOW).`,
    w: 60, h: 40, pins: g === 'not' ? [pin('a', 'A', 0, 20), pin('y', 'Y', 60, 20)] : [pin('a', 'A', 0, 10), pin('b', 'B', 0, 30), pin('y', 'Y', 60, 20)],
    props: [], defaults: {}, draw: drawGate(g),
  } satisfies PartDef)),
  {
    type: 'hc595', name: '74HC595 Shift Register', prefix: 'U', category: LOGIC, sim: true,
    tags: ['shift register', 'serial to parallel', 'output expander', 'shiftOut', 'sipo'],
    description: '8-bit serial-in / parallel-out. Shifts DS on SHCP↑, latches on STCP↑. Tie OE low, MR high.',
    w: 160, h: 60, pins: [...row(['VCC', 'Q0', 'DS', 'OE', 'STCP', 'SHCP', 'MR', 'Q7S'], 0), ...row(['Q1', 'Q2', 'Q3', 'Q4', 'Q5', 'Q6', 'Q7', 'GND'], 60)],
    optional: ['Q0', 'Q1', 'Q2', 'Q3', 'Q4', 'Q5', 'Q6', 'Q7', 'Q7S'], props: [], defaults: {}, draw: drawDip16('74HC595'),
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

  // ------------------------------------------------ instruments
  {
    type: 'voltmeter', name: 'Voltmeter', prefix: 'VM', category: INST, sim: true,
    tags: ['multimeter', 'measure', 'voltage', 'dmm', 'probe'],
    description: 'Shows the (PWM-averaged) voltage between + and COM.',
    w: 80, h: 60, pins: [pin('p', '+', 20, 60), pin('n', 'COM', 60, 60)], props: [], defaults: {}, draw: drawMeter,
  },
  {
    type: 'probe', name: 'Logic Probe', prefix: 'LP', category: INST, sim: true,
    tags: ['logic', 'probe', 'high low', 'debug', 'test'],
    description: 'Shows H, L or Z (floating) for the net it touches.',
    w: 60, h: 20, pins: [pin('in', 'IN', 0, 10)], props: [], defaults: {}, draw: drawProbe,
  },
];

export const PARTS: Record<string, PartDef> = Object.fromEntries(PART_LIST.map(p => [p.type, p]));
export const CATEGORIES = [...new Set(PART_LIST.map(p => p.category))];
