/**
 * ESP32 build pipeline: Arduino sketch -> WebAssembly running the CircuitForge Arduino-ESP32 runtime (esp32/).
 * clang (wasm32-wasi) + wasm-ld, then binaryen's asyncify so delay() can pause the sketch inside the simulator.
 */
import { execFile } from 'node:child_process';
import { createHash } from 'node:crypto';
import { existsSync, readFileSync } from 'node:fs';
import { mkdir, mkdtemp, readFile, rm, writeFile, rename, stat } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { basename, dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { promisify } from 'node:util';
import { checkSource, sketchToCpp, isArduinoSketch, libraries, resolveLibs, sourcesIn, parseDiagnostics, tidyLog, type BuildResult } from './arduino.js';
import { ESP32_ASYNC_IMPORTS } from '../src/sim/esp32.js';

const run = promisify(execFile);
const HERE = (() => { try { return dirname(fileURLToPath(import.meta.url)); } catch { return resolve(process.cwd(), 'server'); } })();
const ESP = [resolve(HERE, '..', 'esp32'), resolve(process.cwd(), 'esp32')].find(d => existsSync(join(d, 'include', 'Arduino.h')))!;
const CACHE = join(tmpdir(), 'circuitforge-esp32-cache');
/** core libraries of the AVR world that the ESP32 runtime replaces or does not support */
const AVR_ONLY = new Set(['Wire', 'SPI', 'SoftwareSerial', 'EEPROM', 'Servo']);
const CHILD_ENV = { PATH: '/usr/local/bin:/usr/bin:/bin', TMPDIR: tmpdir(), LANG: 'C' };
const exec = (cmd: string, args: string[]) => run(cmd, args, { timeout: 120_000, env: CHILD_ENV, maxBuffer: 16 * 1024 * 1024 });

const COMMON = ['--target=wasm32-wasi', '-O2', '-fno-exceptions', '-fno-rtti', '-ffunction-sections', '-fdata-sections', '-DCF_ESP32', '-DESP32', '-DARDUINO=10806', '-DARDUINO_ARCH_ESP32', '-DARDUINO_ESP32_DEV'];
const CXX = [...COMMON, '-std=gnu++17', '-nostdlib++', '-fno-threadsafe-statics'];
const CC = [...COMMON, '-std=gnu11'];

async function compileCached(file: string, incs: string[], quiet = true): Promise<string> {
  const isC = file.endsWith('.c');
  const args = [...(isC ? CC : CXX), ...(quiet ? ['-w'] : []), '-isystem', join(ESP, 'include'), ...incs.map(i => `-I${i}`), '-c', file];
  const h = createHash('sha1').update(args.join(' ')).update(readFileSync(file));
  for (const d of incs) h.update(d);
  const key = h.digest('hex').slice(0, 20);
  const out = join(CACHE, `${key}.o`);
  if (existsSync(out)) return out;
  await mkdir(CACHE, { recursive: true });
  const tmp = `${out}.${process.pid}.${Date.now()}`;
  await exec(isC ? 'clang' : 'clang++', [...args, '-o', tmp]);
  await rename(tmp, out);
  return out;
}

export async function buildEsp32(source: string): Promise<BuildResult> {
  const kind = isArduinoSketch(source) ? 'arduino' : 'c';
  if (kind === 'c') return { ok: false, kind, log: 'ESP32 sketches use setup() and loop() – a file with its own main() is only supported on the Arduino (AVR) boards.', diagnostics: [] };
  const blocked = checkSource(source);
  if (blocked) return { ok: false, kind, log: blocked, diagnostics: [] };
  const dir = await mkdtemp(join(tmpdir(), 'cf-esp32-'));
  try {
    const libs = resolveLibs(source, AVR_ONLY);
    const incs = libs.flatMap(l => [l.srcDir, join(l.srcDir, 'utility')].filter(existsSync));
    const cpp = join(dir, 'sketch.ino.cpp');
    await writeFile(cpp, sketchToCpp(source));
    let sketchLog = '';
    try {
      const r = await exec('clang++', [...CXX, '-Wall', '-Wno-unused-command-line-argument', '-isystem', join(ESP, 'include'), ...incs.map(i => `-I${i}`), '-c', cpp, '-o', join(dir, 'sketch.o')]);
      sketchLog = r.stderr;
      const objs = [join(dir, 'sketch.o'), await compileCached(join(ESP, 'src', 'core.cpp'), [])];
      for (const l of libs) for (const f of sourcesIn(l.srcDir, l.srcDir.endsWith('src'))) if (!f.endsWith('.S')) objs.push(await compileCached(f, incs));
      const raw = join(dir, 'raw.wasm'), out = join(dir, 'sketch.wasm');
      await exec('clang++', ['--target=wasm32-wasi', '-nostdlib++', '-mexec-model=reactor', '-Wl,--gc-sections', '-Wl,--strip-all', '-o', raw, ...objs]);
      await exec('wasm-opt', [raw, '--enable-sign-ext', '--enable-bulk-memory', '--enable-mutable-globals', '--enable-nontrapping-float-to-int', '--asyncify', `--pass-arg=asyncify-imports@${ESP32_ASYNC_IMPORTS.map(n => `env.${n}`).join(',')}`, '-Oz', '-o', out]);
      const wasm = await readFile(out);
      const log = tidyLog(sketchLog, dir);
      return { ok: true, kind, hex: `wasm:${wasm.toString('base64')}`, log, diagnostics: parseDiagnostics(log, 'sketch.ino'), libraries: libs.map(l => l.name), flash: wasm.length };
    } catch (e: any) {
      const rawLog = String(e?.stderr || e?.message || e);
      const log = tidyLog(rawLog, dir);
      if (e?.code === 'ENOENT') return { ok: false, kind, log: 'The ESP32 compiler (clang with the wasm32-wasi target, wasm-ld and wasm-opt) is not installed on this server.\nLocally: sudo apt install clang lld wasi-libc libclang-rt-18-dev-wasm32 binaryen', diagnostics: [] };
      const missing = /fatal error: '([\w./]+\.h)' file not found/.exec(rawLog);
      const hint = missing ? `\n\nLibrary for "${missing[1]}" is not available for the ESP32. Available: WiFi, PubSubClient (MQTT), Wire, ESP32Servo, ${libraries().filter(l => !AVR_ONLY.has(l.name)).map(l => l.name).join(', ')}.` : '';
      const undef = [...rawLog.matchAll(/undefined symbol: ([\w:~<>]+)/g)].map(m => m[1]);
      const undefHint = undef.length ? `\n\nThe ESP32 runtime does not provide: ${[...new Set(undef)].join(', ')}.` : '';
      return { ok: false, kind, log: log + hint + undefHint, diagnostics: parseDiagnostics(log, 'sketch.ino'), libraries: libs.map(l => l.name) };
    }
  } finally {
    rm(dir, { recursive: true, force: true }).catch(() => {});
  }
}
void stat; void basename;
