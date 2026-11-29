import { useRef, useState } from 'react';
import { PARTS } from '../parts';
import { useStore } from '../store';
import { reset, run, useLive } from '../sim/runtime';
import { compile, type CompileResult } from '../compile';
import { CodeEditor, type EditorApi } from './CodeEditor';
import { NEW_ESP32_SKETCH, NEW_SKETCH } from '../arduinoApi';
import { downloadSketch } from './Projects';

const ESP_LIBS = ['WiFi', 'PubSubClient', 'ESP32Servo', 'Wire', 'Adafruit_SSD1306', 'LiquidCrystal_I2C', 'Adafruit_BMP280', 'MPU6050', 'DHT', 'Keypad', 'Stepper', 'LiquidCrystal'];
const LIBS = ['Adafruit_SSD1306', 'LiquidCrystal_I2C', 'Adafruit_BMP280', 'MPU6050', 'LiquidCrystal', 'Servo', 'DHT', 'Stepper', 'Keypad', 'Wire', 'SPI', 'EEPROM', 'SoftwareSerial'];
const FLASH = 32256, RAM = 2048;
const isEsp = (t?: string) => t === 'esp32';

export function FirmwarePanel() {
  const fw = useStore(s => s.project.firmware);
  const board = useStore(s => s.targetBoard());
  const setFirmware = useStore(s => s.setFirmware);
  const status = useLive(s => s.status);
  const [busy, setBusy] = useState(false);
  const [result, setResult] = useState<CompileResult | null>(null);
  const [showLog, setShowLog] = useState(false);
  const editor = useRef<EditorApi | null>(null);
  const [copied, setCopied] = useState(false);
  const copyCode = () => {
    const done = () => { setCopied(true); setTimeout(() => setCopied(false), 1500); };
    navigator.clipboard?.writeText(fw.source).then(done).catch(() => { editor.current?.selectAll(); useStore.getState().showToast('Press Ctrl+C to copy the selected code.'); });
  };

  const def = board ? PARTS[board.type] : undefined;
  const canRun = !!def?.board?.mcu;
  const dirty = fw.source !== fw.built;
  const isC = /\bint\s+main\s*\(/.test(fw.source);

  const doBuild = async (thenRun: boolean) => {
    if (!canRun || busy) return;
    setBusy(true);
    const src = useStore.getState().project.firmware.source;
    const r = await compile(src, board!.type);
    setBusy(false);
    setResult(r);
    if (!r.ok || !r.hex) { if (r.diagnostics.length) setShowLog(false); return; }
    const same = r.hex === useStore.getState().project.firmware.hex;
    setFirmware(src, r.hex);
    if (thenRun) { if (status === 'stopped') run(); else if (same) reset(); }
  };

  const insertInclude = (lib: string) => {
    const line = `#include <${lib}.h>`;
    if (fw.source.includes(line)) return;
    setFirmware(`${line}\n${fw.source}`);
  };

  const errors = result?.diagnostics.filter(d => d.severity === 'error') ?? [];
  const warnings = result?.diagnostics.filter(d => d.severity === 'warning') ?? [];

  return (
    <div className="fw">
      <div className="fw-bar">
        <button className="btn primary" disabled={!canRun || busy} onClick={() => doBuild(true)} title="Ctrl+S">{busy ? 'Compiling…' : '▶ Compile & Run'}</button>
        <button className="btn" disabled={!canRun || busy} onClick={() => doBuild(false)} title="Compile without running">✓ Verify</button>
        <span className="spacer" />
        <button className="btn" onClick={copyCode} title="Copy the whole sketch to the clipboard">{copied ? '✓ Copied' : 'Copy code'}</button>
        <button className="btn" onClick={() => downloadSketch()} title="Download the sketch">⭳</button>
        <button className="btn" onClick={() => setFirmware(isEsp(board?.type) ? NEW_ESP32_SKETCH : NEW_SKETCH)} title="Replace the code with an empty sketch">New sketch</button>
      </div>

      <div className="fw-target">
        {def ? (
          <span className={`tag ${canRun ? "" : "warn"}`}>{def.name}{!canRun ? ' · not emulated yet' : def.board?.mcu === 'esp32' ? ' · Arduino-ESP32 API (simulated)' : ' · ATmega328P'}</span>
        ) : <span className="tag warn">No board in the design</span>}
        <span className="tag">{isC ? 'AVR C' : 'Arduino sketch (.ino)'}</span>
        <span className={`state ${dirty ? 'dirty' : 'ok'}`}>{dirty ? '● edited – compile to run it' : status !== 'stopped' ? '✔ running this code' : '✔ compiled'}</span>
      </div>
      {!canRun && (
        <div className="fw-note">
          {def ? `${def.name} can't run code yet – its emulator is planned. ` : ''}Add an Arduino Uno, Nano or Pro Mini to the canvas to compile and run this sketch.
        </div>
      )}

      <div className="fw-editor">
        <CodeEditor value={fw.source} onChange={v => setFirmware(v)} diagnostics={result?.diagnostics ?? []} onSave={() => doBuild(true)} apiRef={editor} />
      </div>

      <div className="fw-out">
        {!result && !busy && <div className="muted">Press <kbd>Ctrl</kbd>+<kbd>S</kbd> or Compile &amp; Run. Autocomplete: start typing, or <kbd>Ctrl</kbd>+<kbd>Space</kbd>.</div>}
        {busy && <div className="muted">Compiling for {def?.name}…</div>}
        {result && !busy && (
          <>
            {result.ok ? (
              <div className="okline">
                ✔ Compiled{warnings.length ? ` with ${warnings.length} warning${warnings.length > 1 ? 's' : ''}` : ''}
                {result.flash !== undefined && (isEsp(board?.type)
                  ? <> · program <b>{Math.round(result.flash / 1024)}</b> KB</>
                  : <> · flash <b>{result.flash}</b> B ({Math.round((result.flash / FLASH) * 100)}%) · RAM <b>{result.ram}</b> B ({Math.round(((result.ram ?? 0) / RAM) * 100)}%)</>)}
                {result.libraries?.length ? <> · {result.libraries.join(', ')}</> : null}
              </div>
            ) : (
              <div className="errline">{result.offline ? '⚠ Compiler unavailable' : `✖ ${errors.length || 'Build'} error${errors.length === 1 ? '' : 's'}`}</div>
            )}
            {result.diagnostics.filter(d => d.severity !== 'note').slice(0, 12).map((d, i) => (
              <button key={i} className={`diag ${d.severity}`} onClick={() => editor.current?.goto(d.line, d.col)}>
                <span className="loc">line {d.line}</span>{d.message}
              </button>
            ))}
            {(!result.ok && (!result.diagnostics.length || result.offline)) || showLog ? <pre className="log">{result.log || '(no output)'}</pre> : null}
            {result.log && result.diagnostics.length > 0 && <button className="linkbtn" onClick={() => setShowLog(!showLog)}>{showLog ? 'Hide' : 'Show'} full compiler output</button>}
          </>
        )}
      </div>

      <div className="fw-libs">
        <span className="muted">Libraries:</span>
        {(isEsp(board?.type) ? ESP_LIBS : LIBS).map(l => <button key={l} className="chip" onClick={() => insertInclude(l)} title={`Insert #include <${l}.h>`}>{l}</button>)}
      </div>
    </div>
  );
}
