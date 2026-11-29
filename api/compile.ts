// Vercel serverless function: POST /api/compile {source, board} -> BuildResult.
// Uses the bundled AVR toolchain (./toolchain) because Vercel's servers have no avr-gcc.
import type { IncomingMessage, ServerResponse } from 'node:http';
import { build, SUPPORTED_BOARDS } from '../server/arduino.js';

const WINDOW_MS = 60_000, MAX_PER_WINDOW = 30;
const hits = new Map<string, number[]>();

function send(res: ServerResponse, status: number, body: unknown) {
  res.statusCode = status;
  res.setHeader('content-type', 'application/json');
  res.setHeader('cache-control', 'no-store');
  res.end(JSON.stringify(body));
}
const fail = (log: string) => ({ ok: false, log, diagnostics: [], kind: 'arduino' });

async function readBody(req: IncomingMessage & { body?: unknown }): Promise<any> {
  if (req.body && typeof req.body === 'object') return req.body;          // Vercel already parsed JSON
  if (typeof req.body === 'string') return JSON.parse(req.body);
  let raw = '';
  for await (const chunk of req) { raw += chunk; if (raw.length > 300_000) throw new Error('too large'); }
  return JSON.parse(raw || '{}');
}

export default async function handler(req: IncomingMessage & { body?: unknown }, res: ServerResponse) {
  if (req.method !== 'POST') return send(res, 405, fail('Use POST /api/compile with {"source": "...", "board": "uno"}.'));
  const ip = String(req.headers['x-forwarded-for'] ?? '').split(',')[0].trim() || 'unknown';
  const now = Date.now(), recent = (hits.get(ip) ?? []).filter(t => now - t < WINDOW_MS);
  if (recent.length >= MAX_PER_WINDOW) return send(res, 429, fail('Too many compiles in the last minute – wait a moment and try again.'));
  recent.push(now); hits.set(ip, recent);
  if (hits.size > 5000) hits.clear();

  let body: any;
  try { body = await readBody(req); } catch { return send(res, 400, fail('The request body must be JSON: {"source": "...", "board": "uno"}.')); }
  const board = SUPPORTED_BOARDS.includes(body?.board) ? body.board : 'uno';
  try {
    send(res, 200, await build(String(body?.source ?? ''), board));
  } catch (e: any) {
    send(res, 500, fail(`The compile server hit an error: ${String(e?.message ?? e)}`));
  }
}
