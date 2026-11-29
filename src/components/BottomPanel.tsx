import { useEffect, useMemo, useRef, useState } from 'react';
import { useStore } from '../store';
import { getSim, sendSerial, useLive } from '../sim/runtime';
import { F_CPU } from '../sim/engine';
import { runErc } from '../netlist';

const WINDOWS: [string, number][] = [['1 ms', 0.001], ['10 ms', 0.01], ['100 ms', 0.1], ['1 s', 1], ['5 s', 5]];

function LogicAnalyzer() {
  const ref = useRef<HTMLCanvasElement>(null);
  const [win, setWin] = useState(2);
  const status = useLive(s => s.status);
  const winRef = useRef(win); winRef.current = win;

  useEffect(() => {
    const cv = ref.current!;
    let raf = 0;
    const draw = () => {
      raf = requestAnimationFrame(draw);
      const dpr = window.devicePixelRatio || 1;
      const w = cv.clientWidth, h = cv.clientHeight;
      if (cv.width !== w * dpr || cv.height !== h * dpr) { cv.width = w * dpr; cv.height = h * dpr; }
      const ctx = cv.getContext('2d')!;
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
      const css = getComputedStyle(cv);
      const fg = css.getPropertyValue('--text').trim() || '#ccc', dim = css.getPropertyValue('--muted').trim() || '#888', grid = css.getPropertyValue('--border').trim() || '#333', hi = css.getPropertyValue('--accent').trim() || '#4af';
      ctx.clearRect(0, 0, w, h);
      const sim = getSim();
      if (!sim || !sim.hasProgram) { ctx.fillStyle = dim; ctx.font = '12px system-ui'; ctx.fillText(sim ? 'This design has no firmware – nothing to trace.' : 'Press Run to capture digital activity.', 14, 24); return; }
      const now = sim.cycles, span = WINDOWS[winRef.current][1] * F_CPU, t0 = now - span;
      const pinNo = (k: string) => parseInt(k.replace(/\D/g, '')) || 0;
      const active = Object.keys(sim.trace).sort((a, b) => pinNo(a) - pinNo(b)).filter(p => sim.trace[p].t.length > 1 || (sim.trace[p].v[0] ?? 0) > 0).slice(0, 16);
      if (!active.length) { ctx.fillStyle = dim; ctx.font = '12px system-ui'; ctx.fillText('No digital activity yet.', 14, 24); return; }
      const labelW = 38, rowH = Math.min(26, (h - 6) / active.length), x = (t: number) => labelW + ((t - t0) / span) * (w - labelW - 6);
      ctx.strokeStyle = grid; ctx.lineWidth = 1;
      for (let i = 0; i <= 10; i++) { const gx = labelW + (i / 10) * (w - labelW - 6); ctx.beginPath(); ctx.moveTo(gx, 0); ctx.lineTo(gx, h); ctx.stroke(); }
      active.forEach((p, i) => {
        const y0 = 4 + i * rowH, yh = y0 + 3, yl = y0 + rowH - 6;
        ctx.fillStyle = fg; ctx.font = '11px ui-monospace, monospace'; ctx.fillText(p, 6, yl - 2);
        const tr = sim.trace[p];
        let lo = 0, hiI = tr.t.length;
        while (lo < hiI) { const m = (lo + hiI) >> 1; if (tr.t[m] < t0) lo = m + 1; else hiI = m; }
        let level = lo > 0 ? tr.v[lo - 1] : (tr.v[0] ?? 0);
        ctx.beginPath(); ctx.strokeStyle = hi; ctx.lineWidth = 1.5;
        let cx = labelW; ctx.moveTo(cx, level ? yh : yl);
        for (let j = lo; j < tr.t.length; j++) {
          const px = Math.max(labelW, x(tr.t[j]));
          ctx.lineTo(px, level ? yh : yl); level = tr.v[j]; ctx.lineTo(px, level ? yh : yl); cx = px;
        }
        ctx.lineTo(w - 6, level ? yh : yl); ctx.stroke();
      });
      ctx.fillStyle = dim; ctx.font = '10px system-ui'; ctx.textAlign = 'right';
      ctx.fillText(`${WINDOWS[winRef.current][0]} window · grid = ${(WINDOWS[winRef.current][1] / 10 * 1000).toPrecision(2)} ms`, w - 8, h - 4); ctx.textAlign = 'left';
    };
    draw();
    return () => cancelAnimationFrame(raf);
  }, []);

  return (
    <div className="logic">
      <div className="logic-bar">
        <span className="muted">Logic analyzer · board pins with activity</span>
        <span className="spacer" />
        {WINDOWS.map(([l], i) => <button key={l} className={`chip ${win === i ? 'on' : ''}`} onClick={() => setWin(i)}>{l}</button>)}
        <span className="muted">{status === 'stopped' ? '' : status}</span>
      </div>
      <canvas ref={ref} />
    </div>
  );
}

function Serial() {
  const serial = useLive(s => s.serial);
  const status = useLive(s => s.status);
  const [skip, setSkip] = useState(0);
  const [line, setLine] = useState('');
  const pre = useRef<HTMLPreElement>(null);
  useEffect(() => { if (pre.current) pre.current.scrollTop = pre.current.scrollHeight; }, [serial]);
  const text = serial.slice(skip);
  return (
    <div className="serial">
      <div className="logic-bar">
        <span className="muted">Serial monitor · UART0 · 9600 8N1 assumed</span><span className="spacer" />
        <button className="chip" onClick={() => setSkip(serial.length)}>Clear</button>
      </div>
      <pre ref={pre}>{text || (status === 'stopped' ? 'Run the simulation to see UART output.' : 'Waiting for data…')}</pre>
      <form onSubmit={e => { e.preventDefault(); sendSerial(line + '\n'); setLine(''); }}>
        <input placeholder="Send to RX (Enter)" value={line} onChange={e => setLine(e.target.value)} disabled={status === 'stopped'} />
      </form>
    </div>
  );
}

function Iot() {
  const status = useLive(s => s.status);
  useLive(s => s.snap);   // re-render with the simulation (Wi-Fi status)
  const [, force] = useState(0);
  const [topic, setTopic] = useState('home/room/led');
  const [payload, setPayload] = useState('on');
  const [retain, setRetain] = useState(false);
  const logRef = useRef<HTMLDivElement>(null);
  const sim = getSim();
  const broker = sim?.broker;
  useEffect(() => {
    if (!broker) return;
    const l = () => force(n => n + 1);
    broker.listeners.add(l);
    if (!broker.clients.has('dashboard')) broker.connect('dashboard', () => {});
    broker.subscribe('dashboard', '#');
    return () => { broker.listeners.delete(l); };
  }, [broker]);
  useEffect(() => { if (logRef.current) logRef.current.scrollTop = logRef.current.scrollHeight; });
  if (!sim || !broker) return <div className="muted pad">Run a design with an ESP32 to use Wi-Fi and the built-in MQTT broker. Try Examples → “ESP32 IoT: Wi-Fi + MQTT”.</div>;
  const esp = sim.esp;
  const wifi = esp ? (esp.wifi.status === 3 ? `connected to “${esp.wifi.ssid}” · 192.168.1.42` : esp.wifi.connectAt >= 0 ? 'connecting…' : 'not started') : sim.mcuKind === 'esp32' ? 'starting…' : 'no ESP32 in this design';
  const send = (e: React.FormEvent) => { e.preventDefault(); if (topic.trim()) broker.publish('dashboard', topic.trim(), payload, retain, (sim.cycles ?? 0) / F_CPU); };
  const devices = [...broker.clients.keys()].filter(k => k !== 'dashboard');
  return (
    <div className="iot">
      <div className="iot-side">
        <div className="kv"><span>Wi-Fi</span><b className={esp?.wifi.status === 3 ? 'okc' : ''}>{wifi}</b></div>
        <div className="kv"><span>Broker</span><b>built-in · {devices.length ? devices.join(', ') : 'no devices'}</b></div>
        <div className="group">Latest values</div>
        <div className="iot-latest">
          {broker.latest().map(v => <div key={v.topic} className="kvv"><span className="mono">{v.topic}</span><b className="mono">{v.payload}</b></div>)}
          {!broker.latest().length && <div className="muted">Nothing published yet.</div>}
        </div>
        <form className="iot-pub" onSubmit={send}>
          <input id="mqtt-topic" value={topic} onChange={e => setTopic(e.target.value)} placeholder="topic" disabled={status === 'stopped'} />
          <input id="mqtt-payload" value={payload} onChange={e => setPayload(e.target.value)} placeholder="message" disabled={status === 'stopped'} />
          <label className="check"><input type="checkbox" checked={retain} onChange={e => setRetain(e.target.checked)} /> retain</label>
          <button className="btn primary" disabled={status === 'stopped'}>Publish</button>
        </form>
      </div>
      <div className="iot-log" ref={logRef}>
        {broker.log.map((m, i) => (
          <div key={i} className={`mrow ${m.from === 'dashboard' ? 'out' : 'in'}`}>
            <span className="muted mono">{m.t.toFixed(2)}s</span><span className="mono">{m.from === 'dashboard' ? '→' : '←'} {m.topic}</span><b className="mono">{m.payload}</b>{m.retained && <span className="muted">retained</span>}
          </div>
        ))}
        {!broker.log.length && <div className="muted pad">MQTT messages will appear here.</div>}
      </div>
    </div>
  );
}

function Problems() {
  const project = useStore(s => s.project);
  const snap = useLive(s => s.snap);
  const select = useStore(s => s.focusPart);
  const items = useMemo(() => runErc(project), [project]);
  const runtime = [
    ...(snap?.shorts ?? []).map((m, i) => ({ id: `rs${i}`, severity: 'error' as const, message: m, partId: undefined as string | undefined })),
    ...(snap?.hw ?? []).map(h => ({ ...h, message: `${h.message} (seen while running)`, kind: 'hardware' as const })),
    ...(snap?.burned ?? []).map(id => ({ id: `rb${id}`, severity: 'error' as const, message: `${project.parts.find(p => p.id === id)?.ref ?? 'LED'} is conducting with no series resistance – it would burn out (runtime).`, partId: id })),
  ];
  const all = [...runtime, ...items].sort((a, b) => 'ewi'.indexOf(a.severity[0]) - 'ewi'.indexOf(b.severity[0]));
  return (
    <div className="problems">
      {!all.length && <div className="muted pad">No problems found. ✔</div>}
      <div className="prob-actions"><button className="btn" onClick={() => useStore.getState().setBuildSheetOpen(true)}>🔧 Open build sheet</button></div>
      {all.map(p => (
        <div key={p.id} className={`prob ${p.severity}`} onClick={() => p.partId && select(p.partId)}>
          <span className="sev">{p.severity === 'error' ? '●' : p.severity === 'warning' ? '▲' : 'ℹ'}</span>{(p as any).kind === 'hardware' && <span className="hwtag" title="Works in the simulator, but would fail or cause damage on a real board">real HW</span>}{p.message}
        </div>
      ))}
    </div>
  );
}

export function BottomPanel() {
  const tab = useStore(s => s.bottomTab);
  const setTab = useStore(s => s.setBottomTab);
  const project = useStore(s => s.project);
  const snap = useLive(s => s.snap);
  const count = useMemo(() => runErc(project).filter(p => p.severity !== 'info').length + (snap?.shorts.length ?? 0) + (snap?.burned.length ?? 0) + (snap?.hw?.length ?? 0), [project, snap?.shorts.length, snap?.burned.length, snap?.hw?.length]);
  return (
    <section className="bottom">
      <div className="tabs">
        <button className={tab === 'logic' ? 'on' : ''} onClick={() => setTab('logic')}>Logic analyzer</button>
        <button className={tab === 'serial' ? 'on' : ''} onClick={() => setTab('serial')}>Serial monitor</button>
        <button className={tab === 'iot' ? 'on' : ''} onClick={() => setTab('iot')}>IoT / MQTT</button>
        <button className={tab === 'problems' ? 'on' : ''} onClick={() => setTab('problems')}>Problems {count > 0 && <span className="pill">{count}</span>}</button>
      </div>
      <div className="tabbody">
        {tab === 'logic' && <LogicAnalyzer />}
        {tab === 'serial' && <Serial />}
        {tab === 'iot' && <Iot />}
        {tab === 'problems' && <Problems />}
      </div>
    </section>
  );
}
