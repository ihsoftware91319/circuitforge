/**
 * Arduino-style build pipeline (Node side), modelled on arduino-builder:
 *   sketch (.ino) -> prototypes + #line -> compile sketch, libraries, core -> link -> Intel HEX.
 * Plain AVR C (anything with its own main()) is compiled directly.
 * Needs only avr-gcc / avr-libc; the Arduino core and libraries are vendored in ./arduino.
 */
import { execFile } from 'node:child_process';
import { createHash } from 'node:crypto';
import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs';
import { mkdir, mkdtemp, readFile, rm, writeFile, rename } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { basename, dirname, extname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { promisify } from 'node:util';

const run = promisify(execFile);
const ROOT = [process.env.CF_ARDUINO_ROOT, resolve(dirname(fileURLToPath(import.meta.url)), '..', 'arduino'), resolve(process.cwd(), 'arduino')]
  .find(p => p && existsSync(join(p, 'core', 'Arduino.h'))) ?? resolve(process.cwd(), 'arduino');
const CACHE = join(tmpdir(), 'circuitforge-build-cache');

export interface Diagnostic { line: number; col: number; severity: 'error' | 'warning' | 'note'; message: string }
export interface BuildResult {
  ok: boolean;
  hex?: string;
  log: string;
  diagnostics: Diagnostic[];
  kind: 'arduino' | 'c';
  flash?: number;
  ram?: number;
  libraries?: string[];
}

const BOARDS: Record<string, { variant: string; define: string; name: string }> = {
  uno: { variant: 'standard', define: 'AVR_UNO', name: 'Arduino Uno' },
  nano: { variant: 'eightanaloginputs', define: 'AVR_NANO', name: 'Arduino Nano' },
  promini: { variant: 'eightanaloginputs', define: 'AVR_PRO', name: 'Arduino Pro Mini' },
};
export const SUPPORTED_BOARDS = Object.keys(BOARDS);

const COMMON = (board: string) => ['-mmcu=atmega328p', '-DF_CPU=16000000L', '-DARDUINO=10806', `-DARDUINO_${BOARDS[board].define}`, '-DARDUINO_ARCH_AVR'];
const CFLAGS = ['-c', '-g', '-Os', '-w', '-std=gnu11', '-ffunction-sections', '-fdata-sections'];
const CXXFLAGS = ['-c', '-g', '-Os', '-w', '-std=gnu++11', '-fpermissive', '-fno-exceptions', '-ffunction-sections', '-fdata-sections', '-fno-threadsafe-statics', '-Wno-error=narrowing'];

export const isArduinoSketch = (src: string) => !/\bint\s+main\s*\(/.test(stripComments(src));

// ------------------------------------------------------------------ sketch preprocessing
/** Replace comments and string/char literals with spaces (keeps offsets and newlines). */
function stripComments(src: string): string {
  let out = '';
  for (let i = 0; i < src.length; i++) {
    const c = src[i], n = src[i + 1];
    if (c === '/' && n === '/') { while (i < src.length && src[i] !== '\n') { out += ' '; i++; } out += src[i] ?? ''; continue; }
    if (c === '/' && n === '*') { out += '  '; i += 2; while (i < src.length && !(src[i] === '*' && src[i + 1] === '/')) { out += src[i] === '\n' ? '\n' : ' '; i++; } out += '  '; i++; continue; }
    if (c === '"' || c === "'") {
      out += ' '; i++;
      while (i < src.length && src[i] !== c) { if (src[i] === '\\') { out += ' '; i++; } out += src[i] === '\n' ? '\n' : ' '; i++; }
      out += ' '; continue;
    }
    out += c;
  }
  return out;
}

/** Find top-level function definitions and build prototypes, like arduino-builder's ctags step. */
export function sketchToCpp(src: string): string {
  const clean = stripComments(src);
  const depthAt: number[] = new Array(clean.length);
  let d = 0;
  for (let i = 0; i < clean.length; i++) { depthAt[i] = d; if (clean[i] === '{') d++; else if (clean[i] === '}') d = Math.max(0, d - 1); }
  const re = /(^|[;}\n])\s*((?:[A-Za-z_][\w]*[\s*&]+)+?)([A-Za-z_]\w*)\s*\(([^()]*)\)\s*(?:const\s*)?\{/g;
  const protos: string[] = [];
  let firstLine = -1;
  const skipNames = new Set(['if', 'for', 'while', 'switch', 'return', 'else', 'do', 'sizeof']);
  for (let m; (m = re.exec(clean));) {
    const start = m.index + m[1].length;
    if (depthAt[start] !== 0) continue;
    const ret = m[2].trim(), name = m[3], args = m[4];
    if (skipNames.has(name) || /\b(else|return|new|delete|struct|class|enum|union|typedef)\b/.test(ret) || ret.includes('::')) continue;
    if (args.includes('=')) continue; // default arguments: let the user declare these
    const line = clean.slice(0, start).split('\n').length + (clean.slice(start).match(/^\s*/)?.[0].split('\n').length ?? 1) - 1;
    if (firstLine < 0 || line < firstLine) firstLine = line;
    protos.push(`${ret} ${name}(${args.replace(/\s+/g, ' ').trim()});`);
  }
  const lines = src.split('\n');
  if (firstLine < 0) return `#include <Arduino.h>\n#line 1 "sketch.ino"\n${src}\n`;
  // insert prototypes before the first function definition (after includes / globals / types)
  const head = lines.slice(0, firstLine - 1).join('\n');
  const tail = lines.slice(firstLine - 1).join('\n');
  return `#include <Arduino.h>\n#line 1 "sketch.ino"\n${head}\n${protos.join('\n')}\n#line ${firstLine} "sketch.ino"\n${tail}\n`;
}

// ------------------------------------------------------------------ libraries
interface Lib { name: string; dir: string; srcDir: string; headers: Set<string> }
let libIndex: Lib[] | null = null;
function libraries(): Lib[] {
  if (libIndex) return libIndex;
  const base = join(ROOT, 'libraries');
  libIndex = readdirSync(base).filter(n => statSync(join(base, n)).isDirectory()).map(name => {
    const dir = join(base, name);
    const srcDir = existsSync(join(dir, 'src')) ? join(dir, 'src') : dir;
    const headers = new Set(readdirSync(srcDir).filter(f => /\.(h|hpp)$/.test(f)));
    return { name, dir, srcDir, headers };
  });
  return libIndex;
}
export const libraryNames = () => libraries().map(l => l.name);

const includesOfRaw = (src: string) => [...src.matchAll(/^\s*#\s*include\s*[<"]([^>"]+)[>"]/gm)].map(m => m[1]);

function sourcesIn(dir: string, recursive: boolean): string[] {
  const out: string[] = [];
  for (const f of readdirSync(dir)) {
    const p = join(dir, f), st = statSync(p);
    if (st.isDirectory()) { if (recursive || f === 'utility') out.push(...sourcesIn(p, true)); }
    else if (/\.(c|cpp|S)$/.test(f)) out.push(p);
  }
  return out;
}

function resolveLibs(src: string): Lib[] {
  const found = new Map<string, Lib>();
  const queue = includesOfRaw(src);
  while (queue.length) {
    const h = basename(queue.shift()!);
    const lib = libraries().find(l => l.headers.has(h));
    if (!lib || found.has(lib.name)) continue;
    found.set(lib.name, lib);
    for (const f of sourcesIn(lib.srcDir, lib.srcDir.endsWith('src')).concat([...lib.headers].map(x => join(lib.srcDir, x))))
      queue.push(...includesOfRaw(readFileSync(f, 'utf8')));
  }
  return [...found.values()];
}

// ------------------------------------------------------------------ compile helpers
async function compileFile(file: string, out: string, board: string, incs: string[]) {
  const ext = extname(file);
  const cmd = ext === '.cpp' ? 'avr-g++' : 'avr-gcc';
  const flags = ext === '.cpp' ? CXXFLAGS : ext === '.S' ? ['-c', '-g', '-x', 'assembler-with-cpp'] : CFLAGS;
  await run(cmd, [...flags, ...COMMON(board), ...incs.map(i => `-I${i}`), file, '-o', out], { timeout: 60_000 });
}

async function pool<T>(items: T[], n: number, fn: (x: T) => Promise<void>) {
  let i = 0;
  await Promise.all(Array.from({ length: Math.min(n, items.length) }, async () => { while (i < items.length) await fn(items[i++]); }));
}

const coreIncs = (board: string) => [join(ROOT, 'core'), join(ROOT, 'variants', BOARDS[board].variant)];

/** Build (or reuse) an archive of compiled sources; cached by content hash. */
async function archive(key: string, files: string[], board: string, incs: string[]): Promise<string> {
  // key on every source AND header the archive can see, so editing a .h also rebuilds it
  const headers = incs.filter(existsSync).flatMap(d => readdirSync(d).filter(f => /\.(h|hpp)$/.test(f)).map(f => join(d, f)));
  const stamp = (f: string) => { const st = statSync(f); return `${f}:${st.mtimeMs}:${st.size}`; };
  const h = createHash('sha1').update(key + board + incs.join() + files.map(stamp).join() + headers.map(stamp).join()).digest('hex').slice(0, 16);
  const dir = join(CACHE, h), a = join(dir, 'lib.a');
  if (existsSync(a)) return a;
  await mkdir(dir, { recursive: true });
  const objs: string[] = [];
  await pool(files, 8, async f => { const o = join(dir, `${objs.length}-${basename(f)}.o`); objs.push(o); await compileFile(f, o, board, incs); });
  const tmp = join(dir, `lib.${process.pid}.${Date.now()}.a`);
  await run('avr-ar', ['rcs', tmp, ...objs]);
  await rename(tmp, a);
  return a;
}

function parseDiagnostics(log: string, userFile: string): Diagnostic[] {
  const out: Diagnostic[] = [];
  for (const line of log.split('\n')) {
    const m = /^(.*?):(\d+):(?:(\d+):)?\s*(fatal error|error|warning|note):\s*(.*)$/.exec(line);
    if (!m || !m[1].endsWith(userFile)) continue;
    out.push({ line: +m[2], col: +(m[3] ?? 1), severity: m[4] === 'fatal error' ? 'error' : (m[4] as Diagnostic['severity']), message: m[5] });
  }
  return out;
}
const tidyLog = (log: string, dir: string) => log.split(dir + '/').join('').replace(/^In file included from[^\n]*\n/gm, '');

async function sizes(elf: string): Promise<{ flash?: number; ram?: number }> {
  try {
    const { stdout } = await run('avr-size', ['-A', elf]);
    const sec = (n: string) => +(new RegExp(`^\\${n}\\s+(\\d+)`, 'm').exec(stdout)?.[1] ?? 0);
    return { flash: sec('.text') + sec('.data'), ram: sec('.data') + sec('.bss') };
  } catch { return {}; }
}

// ------------------------------------------------------------------ public entry
export async function build(source: string, board = 'uno'): Promise<BuildResult> {
  if (!BOARDS[board]) board = 'uno';
  const kind = isArduinoSketch(source) ? 'arduino' : 'c';
  const dir = await mkdtemp(join(tmpdir(), 'cf-build-'));
  try {
    const elf = join(dir, 'sketch.elf');
    if (kind === 'c') {
      await writeFile(join(dir, 'main.c'), source);
      try {
        const { stderr } = await run('avr-gcc', ['-mmcu=atmega328p', '-DF_CPU=16000000UL', '-Os', '-Wall', '-o', elf, join(dir, 'main.c')], { timeout: 60_000 });
        await run('avr-objcopy', ['-O', 'ihex', '-R', '.eeprom', elf, join(dir, 'sketch.hex')]);
        return { ok: true, kind, hex: await readFile(join(dir, 'sketch.hex'), 'utf8'), log: tidyLog(stderr, dir), diagnostics: parseDiagnostics(stderr, 'main.c'), ...(await sizes(elf)) };
      } catch (e: any) {
        const log = tidyLog(String(e?.stderr || e?.message || e), dir);
        return { ok: false, kind, log: e?.code === 'ENOENT' ? missingToolchain : log, diagnostics: parseDiagnostics(log, 'main.c') };
      }
    }
    const libs = resolveLibs(source);
    const incs = [...coreIncs(board), ...libs.flatMap(l => [l.srcDir, join(l.srcDir, 'utility')].filter(existsSync))];
    const cpp = join(dir, 'sketch.ino.cpp');
    await writeFile(cpp, sketchToCpp(source));
    try {
      // the sketch itself gets warnings so the editor can show them
      const sk = await run('avr-g++', [...CXXFLAGS.filter(f => f !== '-w'), '-Wall', ...COMMON(board), ...incs.map(i => `-I${i}`), cpp, '-o', join(dir, 'sketch.o')], { timeout: 60_000 });
      const core = await archive('core', sourcesIn(join(ROOT, 'core'), false), board, coreIncs(board));
      const libArchives = await Promise.all(libs.map(l => archive(`lib:${l.name}`, sourcesIn(l.srcDir, l.srcDir.endsWith('src')), board, incs)));
      await run('avr-gcc', ['-w', '-Os', '-g', '-Wl,--gc-sections', '-mmcu=atmega328p', '-o', elf, join(dir, 'sketch.o'), ...libArchives, core, `-L${dir}`, '-lm'], { timeout: 60_000 });
      await run('avr-objcopy', ['-O', 'ihex', '-R', '.eeprom', elf, join(dir, 'sketch.hex')]);
      const log = tidyLog(sk.stderr, dir);
      return { ok: true, kind, hex: await readFile(join(dir, 'sketch.hex'), 'utf8'), log, diagnostics: parseDiagnostics(log, 'sketch.ino'), libraries: libs.map(l => l.name), ...(await sizes(elf)) };
    } catch (e: any) {
      const raw = String(e?.stderr || e?.message || e);
      const log = tidyLog(raw, dir);
      const diags = parseDiagnostics(log, 'sketch.ino');
      const missing = /fatal error: ([\w./]+\.h): No such file/.exec(raw);
      const hint = missing ? `\n\nLibrary for "${missing[1]}" is not available. Installed: ${libraryNames().join(', ')}.` : '';
      return { ok: false, kind, log: e?.code === 'ENOENT' ? missingToolchain : log + hint, diagnostics: diags, libraries: libs.map(l => l.name) };
    }
  } finally {
    rm(dir, { recursive: true, force: true }).catch(() => {});
  }
}

const missingToolchain = 'avr-gcc is not installed on the machine running the dev server.\nInstall it with:  sudo apt install gcc-avr avr-libc   (macOS: brew tap osx-cross/avr && brew install avr-gcc)';
