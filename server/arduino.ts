/**
 * Arduino-style build pipeline (Node side), modelled on arduino-builder:
 *   sketch (.ino) -> prototypes + #line -> compile sketch, libraries, core -> link -> Intel HEX.
 * Plain AVR C (anything with its own main()) is compiled directly.
 * Needs only avr-gcc / avr-libc; the Arduino core and libraries are vendored in ./arduino.
 */
import { execFile } from 'node:child_process';
import { createHash } from 'node:crypto';
import { accessSync, chmodSync, constants as fsConstants, existsSync, readdirSync, readFileSync, statSync } from 'node:fs';
import { cp, mkdir, mkdtemp, readFile, rm, writeFile, rename } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { basename, dirname, extname, join, relative, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { promisify } from 'node:util';

const run = promisify(execFile);
const ROOT = [process.env.CF_ARDUINO_ROOT, (() => { try { return resolve(dirname(fileURLToPath(import.meta.url)), '..', 'arduino'); } catch { return ''; } })(), resolve(process.cwd(), 'arduino')]
  .find(p => p && existsSync(join(p, 'core', 'Arduino.h'))) ?? resolve(process.cwd(), 'arduino');
const CACHE = join(tmpdir(), 'circuitforge-build-cache');
/** this file's directory; tolerant of being compiled to CommonJS, where import.meta.url is unavailable */
const HERE = (() => { try { return dirname(fileURLToPath(import.meta.url)); } catch { return resolve(process.cwd(), 'server'); } })();
/** Archives built ahead of time (scripts/prebuild.ts, run during deploys) – looked up before compiling. */
const PREBUILT = [resolve(HERE, 'prebuilt'), resolve(process.cwd(), 'server', 'prebuilt')].find(existsSync);

const onPath = (cmd: string) => (process.env.PATH ?? '').split(':').some(d => d && existsSync(join(d, cmd)));
const BUNDLED = [process.env.CF_TOOLCHAIN, resolve(HERE, '..', 'toolchain', 'bin'), resolve(process.cwd(), 'toolchain', 'bin')]
  .find(d => !!d && existsSync(join(d, 'avr-gcc')));
/** Use the system avr-gcc when installed (local dev, macOS too); else the bundled Linux toolchain (Vercel). */
let TOOLDIR = process.env.CF_TOOLCHAIN_MODE === 'bundled' ? BUNDLED : onPath('avr-gcc') ? undefined : BUNDLED;
const tool = (name: string) => (TOOLDIR ? join(TOOLDIR, name) : name);
export const toolchainInfo = () => (TOOLDIR ? `bundled (${TOOLDIR})` : 'system');
/** Compilers run with a minimal environment so nothing secret is ever visible to user code. */
const childEnv = () => ({ PATH: `${TOOLDIR ? TOOLDIR + ':' : ''}/usr/local/bin:/usr/bin:/bin`, TMPDIR: tmpdir(), LANG: 'C' });
const exec = async (cmd: string, args: string[], timeout = 60_000) => { await prepareToolchain(); return run(tool(cmd), args, { timeout, env: childEnv(), maxBuffer: 8 * 1024 * 1024 }); };

/**
 * Deployments may drop the executable bit on bundled files (and /var/task is read-only).
 * If so, copy the toolchain once to /tmp and restore the permissions there.
 */
let prepared: Promise<void> | null = null;
function prepareToolchain(): Promise<void> {
  if (!TOOLDIR) return Promise.resolve();
  return (prepared ??= (async () => {
    try { accessSync(join(TOOLDIR!, 'avr-gcc'), fsConstants.X_OK); return; } catch { /* fall through */ }
    const src = resolve(TOOLDIR!, '..'), dst = join(tmpdir(), 'cf-toolchain');
    if (!existsSync(join(dst, 'bin', 'avr-gcc'))) {
      await rm(dst, { recursive: true, force: true });
      await cp(src, dst, { recursive: true });
      const walk = (d: string) => { for (const f of readdirSync(d)) { const p = join(d, f); const st = statSync(p); if (st.isDirectory()) walk(p); else if (!/\.(h|a|o|x\w*|md|la|state|specs?)$/.test(f) && !d.includes('/include')) chmodSync(p, 0o755); } };
      walk(dst);
    }
    TOOLDIR = join(dst, 'bin');
  })());
}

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
export const SUPPORTED_BOARDS = [...Object.keys(BOARDS), 'esp32'];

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
export interface Lib { name: string; dir: string; srcDir: string; headers: Set<string> }
let libIndex: Lib[] | null = null;
export function libraries(): Lib[] {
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

export function sourcesIn(dir: string, recursive: boolean): string[] {
  const out: string[] = [];
  for (const f of readdirSync(dir)) {
    const p = join(dir, f), st = statSync(p);
    if (st.isDirectory()) { if (recursive || f === 'utility') out.push(...sourcesIn(p, true)); }
    else if (/\.(c|cpp|S)$/.test(f)) out.push(p);
  }
  return out;
}

export function resolveLibs(src: string, exclude: Set<string> = new Set()): Lib[] {
  const found = new Map<string, Lib>();
  const queue = includesOfRaw(src);
  while (queue.length) {
    const h = basename(queue.shift()!);
    const lib = libraries().find(l => l.headers.has(h) && !exclude.has(l.name));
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
  await exec(cmd, [...flags, ...COMMON(board), ...incs.map(i => `-I${i}`), file, '-o', out]);
}

async function pool<T>(items: T[], n: number, fn: (x: T) => Promise<void>) {
  let i = 0;
  await Promise.all(Array.from({ length: Math.min(n, items.length) }, async () => { while (i < items.length) await fn(items[i++]); }));
}

/** Include path for compiling one library: the core plus that library's own dependency closure (stable cache keys). */
function libIncs(board: string, lib: Lib): string[] {
  const deps = resolveLibs([...lib.headers].map(h => `#include <${h}>`).join('\n'));
  return [...coreIncs(board), ...deps.flatMap(l => [l.srcDir, join(l.srcDir, 'utility')].filter(existsSync))];
}

const coreIncs = (board: string) => [join(ROOT, 'core'), join(ROOT, 'variants', BOARDS[board].variant)];

/** Cache key for an archive: compiler, board and the CONTENT of every source and visible header (paths relative to ./arduino). */
function archiveKey(key: string, files: string[], board: string, incs: string[]): string {
  const headers = incs.filter(existsSync).flatMap(d => readdirSync(d).filter(f => /\.(h|hpp)$/.test(f)).map(f => join(d, f)));
  const h = createHash('sha1').update(`v2|${key}|${board}|`);
  for (const f of [...files, ...headers].sort()) h.update(relative(ROOT, f)).update(readFileSync(f));
  return h.digest('hex').slice(0, 16);
}

/** Build (or reuse) an archive of compiled sources. */
export async function archive(key: string, files: string[], board: string, incs: string[]): Promise<string> {
  const h = archiveKey(key, files, board, incs);
  if (PREBUILT && existsSync(join(PREBUILT, h, 'lib.a'))) return join(PREBUILT, h, 'lib.a');
  const dir = join(CACHE, h), a = join(dir, 'lib.a');
  if (existsSync(a)) return a;
  await mkdir(dir, { recursive: true });
  const objs: string[] = [];
  await pool(files, 8, async f => { const o = join(dir, `${objs.length}-${basename(f)}.o`); objs.push(o); await compileFile(f, o, board, incs); });
  const tmp = join(dir, `lib.${process.pid}.${Date.now()}.a`);
  await exec('avr-ar', ['rcs', tmp, ...objs]);
  await rename(tmp, a);
  return a;
}

/** Pre-compile the core and every bundled library for every board into `outDir/<key>/lib.a`. */
export async function prebuildAll(outDir: string): Promise<string[]> {
  const made: string[] = [];
  for (const board of Object.keys(BOARDS)) {               // AVR boards; the ESP32 compiles to WebAssembly separately
    const put = async (key: string, files: string[], incs: string[]) => {
      const h = archiveKey(key, files, board, incs);
      const a = await archive(key, files, board, incs);
      await mkdir(join(outDir, h), { recursive: true });
      await writeFile(join(outDir, h, 'lib.a'), await readFile(a));
      made.push(`${board}:${key}`);
    };
    await put('core', sourcesIn(join(ROOT, 'core'), false), coreIncs(board));
    for (const lib of libraries()) await put(`lib:${lib.name}`, sourcesIn(lib.srcDir, lib.srcDir.endsWith('src')), libIncs(board, lib));
  }
  return made;
}

export function parseDiagnostics(log: string, userFile: string): Diagnostic[] {
  const out: Diagnostic[] = [];
  for (const line of log.split('\n')) {
    const m = /^(.*?):(\d+):(?:(\d+):)?\s*(fatal error|error|warning|note):\s*(.*)$/.exec(line);
    if (!m || !m[1].endsWith(userFile)) continue;
    out.push({ line: +m[2], col: +(m[3] ?? 1), severity: m[4] === 'fatal error' ? 'error' : (m[4] as Diagnostic['severity']), message: m[5] });
  }
  return out;
}
export const tidyLog = (log: string, dir: string) => log.split(dir + '/').join('').replace(/^In file included from[^\n]*\n/gm, '');

async function sizes(elf: string): Promise<{ flash?: number; ram?: number }> {
  try {
    const { stdout } = await exec('avr-size', ['-A', elf]);
    const sec = (n: string) => +(new RegExp(`^\\${n}\\s+(\\d+)`, 'm').exec(stdout)?.[1] ?? 0);
    return { flash: sec('.text') + sec('.data'), ram: sec('.data') + sec('.bss') };
  } catch { return {}; }
}

// ------------------------------------------------------------------ source checks (the compile server is public)
/** Remove comments only (string literals are kept – include names and asm strings matter here). */
function stripCommentsOnly(src: string): string {
  let out = '';
  for (let i = 0; i < src.length; i++) {
    const c = src[i], n = src[i + 1];
    if (c === '/' && n === '/') { while (i < src.length && src[i] !== '\n') i++; out += '\n'; continue; }
    if (c === '/' && n === '*') { i += 2; while (i < src.length && !(src[i] === '*' && src[i + 1] === '/')) { if (src[i] === '\n') out += '\n'; i++; } i++; out += ' '; continue; }
    if (c === '"' || c === "'") { const q = c; out += c; i++; while (i < src.length && src[i] !== q && src[i] !== '\n') { if (src[i] === '\\') { out += src[i++]; } out += src[i++]; } out += src[i] ?? ''; continue; }
    out += c;
  }
  return out;
}
const MAX_SOURCE = 100_000;
/** Reject code that tries to read files from the server into compiler output or the firmware image. */
export function checkSource(src: string): string | null {
  if (src.length > MAX_SOURCE) return `The sketch is too large (${Math.round(src.length / 1024)} KB, limit ${MAX_SOURCE / 1000} KB).`;
  const clean = stripCommentsOnly(src);
  const lines = clean.split('\n');
  for (let i = 0; i < lines.length; i++) {
    const l = lines[i];
    if (/^\s*#\s*(include_next|import)\b/.test(l)) return `Line ${i + 1}: #include_next / #import are not allowed.`;
    const inc = /^\s*#\s*include\b(.*)$/.exec(l);
    if (inc) {
      const m = /^\s*[<"]([A-Za-z0-9_\-./+]+)[>"]\s*$/.exec(inc[1]);
      if (!m) return `Line ${i + 1}: only plain #include <file.h> or "file.h" is supported.`;
      if (m[1].startsWith('/') || m[1].split('/').includes('..')) return `Line ${i + 1}: includes must name a library header, not a file path.`;
    }
  }
  if (/incbin|\.include\b/i.test(clean)) return 'Assembler file directives (.incbin / .include) are not allowed.';
  return null;
}

export async function build(source: string, board = 'uno'): Promise<BuildResult> {
  if (board === 'esp32') { const { buildEsp32 } = await import('./esp32.js'); return buildEsp32(source); }
  if (!BOARDS[board]) board = 'uno';
  const kind = isArduinoSketch(source) ? 'arduino' : 'c';
  const blocked = checkSource(source);
  if (blocked) return { ok: false, kind, log: blocked, diagnostics: [] };
  const dir = await mkdtemp(join(tmpdir(), 'cf-build-'));
  try {
    const elf = join(dir, 'sketch.elf');
    if (kind === 'c') {
      await writeFile(join(dir, 'main.c'), source);
      try {
        const { stderr } = await exec('avr-gcc', ['-mmcu=atmega328p', '-DF_CPU=16000000UL', '-Os', '-Wall', '-o', elf, join(dir, 'main.c')]);
        await exec('avr-objcopy', ['-O', 'ihex', '-R', '.eeprom', elf, join(dir, 'sketch.hex')]);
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
      const sk = await exec('avr-g++', [...CXXFLAGS.filter(f => f !== '-w'), '-Wall', ...COMMON(board), ...incs.map(i => `-I${i}`), cpp, '-o', join(dir, 'sketch.o')]);
      const core = await archive('core', sourcesIn(join(ROOT, 'core'), false), board, coreIncs(board));
      const libArchives = await Promise.all(libs.map(l => archive(`lib:${l.name}`, sourcesIn(l.srcDir, l.srcDir.endsWith('src')), board, libIncs(board, l))));
      await exec('avr-gcc', ['-w', '-Os', '-g', '-Wl,--gc-sections', '-mmcu=atmega328p', '-o', elf, join(dir, 'sketch.o'), ...libArchives, core, `-L${dir}`, '-lm']);
      await exec('avr-objcopy', ['-O', 'ihex', '-R', '.eeprom', elf, join(dir, 'sketch.hex')]);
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
