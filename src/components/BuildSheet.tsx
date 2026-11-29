import { useMemo, useState } from 'react';
import { useStore } from '../store';
import { useLive } from '../sim/runtime';
import { buildSheetMarkdown, makeBuildSheet, readiness } from '../buildsheet';
import { downloadFile } from '../projects';

export function BuildSheetDialog() {
  const open = useStore(s => s.buildSheetOpen);
  const project = useStore(s => s.project);
  const hw = useLive(s => s.snap?.hw);
  const [tab, setTab] = useState<'check' | 'bom' | 'pins' | 'wiring'>('check');
  const sheet = useMemo(() => open ? makeBuildSheet(project, (hw ?? []).map(h => ({ ...h, message: `${h.message} (seen while running)`, kind: 'hardware' as const }))) : null, [open, project, hw?.length]);
  if (!open || !sheet) return null;
  const close = () => useStore.getState().setBuildSheetOpen(false);
  const r = readiness(sheet);
  const md = () => buildSheetMarkdown(sheet);
  const toast = useStore.getState().showToast;
  const copy = async () => { try { await navigator.clipboard.writeText(md()); toast('Build sheet copied'); } catch { toast('Copy is blocked here – use Download instead', 'error'); } };
  const download = async () => {
    const name = `${(project.name || 'project').replace(/[^\w\- ]+/g, '').replace(/\s+/g, '-').toLowerCase() || 'project'}-build-sheet.md`;
    const res = await downloadFile(name, md());
    if (res === 'failed') toast('Download failed', 'error');
  };
  const canPrint = window.self === window.top;
  const hardwareOnly = sheet.problems.filter(p => p.kind === 'hardware');

  return (
    <div className="overlay" onPointerDown={close}>
      <div className="dialog buildsheet" onPointerDown={e => e.stopPropagation()} onKeyDown={e => { if (e.key === 'Escape') close(); }} tabIndex={-1}>
        <div className="dlg-head">
          <h3>🔧 Build sheet – {project.name}</h3>
          <div className="spacer" />
          <button className="btn" onClick={copy}>Copy</button>
          <button className="btn" onClick={download}>Download .md</button>
          {canPrint && <button className="btn" onClick={() => window.print()}>Print</button>}
          <button className="btn icon" onClick={close} aria-label="Close">✕</button>
        </div>
        <div className={`verdict ${r.errors ? 'bad' : r.warnings ? 'warn' : 'good'}`}>
          <strong>{r.errors ? '✖' : r.warnings ? '▲' : '✔'} {r.verdict}</strong>
          <span>{r.errors} error{r.errors === 1 ? '' : 's'} · {r.warnings} warning{r.warnings === 1 ? '' : 's'} · {hardwareOnly.length} real-hardware note{hardwareOnly.length === 1 ? '' : 's'}</span>
        </div>
        <div className="tabs inline">
          <button className={tab === 'check' ? 'on' : ''} onClick={() => setTab('check')}>Readiness check</button>
          <button className={tab === 'bom' ? 'on' : ''} onClick={() => setTab('bom')}>Parts list ({sheet.bom.reduce((a, b) => a + b.qty, 0)})</button>
          <button className={tab === 'pins' ? 'on' : ''} onClick={() => setTab('pins')}>Board pins</button>
          <button className={tab === 'wiring' ? 'on' : ''} onClick={() => setTab('wiring')}>Wiring list ({sheet.connections.length})</button>
        </div>
        <div className="bs-body">
          {tab === 'check' && (
            <div className="problems">
              {!sheet.problems.length && <div className="muted pad">No problems found. Run the simulation once too – some checks (pin voltages, pin modes, ADC use) only show up while the sketch runs.</div>}
              {sheet.problems.map(p => (
                <div key={p.id} className={`prob ${p.severity}`} onClick={() => { if (p.partId) { useStore.getState().focusPart(p.partId); close(); } }}>
                  <span className="sev">{p.severity === 'error' ? '●' : p.severity === 'warning' ? '▲' : 'ℹ'}</span>
                  {p.kind === 'hardware' && <span className="hwtag">real HW</span>}{p.message}
                </div>
              ))}
            </div>
          )}
          {tab === 'bom' && (
            <table className="bs-table">
              <thead><tr><th>Qty</th><th>Part</th><th>Value</th><th>References</th></tr></thead>
              <tbody>{sheet.bom.map(b => <tr key={b.part + b.value}><td>{b.qty}</td><td>{b.part}</td><td>{b.value}</td><td>{b.refs.join(', ')}</td></tr>)}</tbody>
              <tfoot><tr><td colSpan={4} className="muted">Plus breadboard, jumper wires and a USB cable.{sheet.virtualParts.length ? ` Not built (simulator-only): ${sheet.virtualParts.join(', ')}.` : ''}</td></tr></tfoot>
            </table>
          )}
          {tab === 'pins' && (sheet.boardPins.length
            ? <table className="bs-table"><thead><tr><th>Board</th><th>Pin</th><th>Connects to</th></tr></thead>
              <tbody>{sheet.boardPins.map(p => <tr key={p.board + p.pin}><td>{p.board}</td><td><code>{p.pin}</code></td><td>{p.to.join(', ')}</td></tr>)}</tbody></table>
            : <div className="muted pad">No board in this circuit.</div>)}
          {tab === 'wiring' && (
            <table className="bs-table"><thead><tr><th>Net</th><th>Connect together</th></tr></thead>
              <tbody>{sheet.connections.map((c, i) => <tr key={i}><td><code>{c.net}</code></td><td>{c.pins.join(' — ')}</td></tr>)}</tbody></table>
          )}
        </div>
      </div>
    </div>
  );
}
