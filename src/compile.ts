export interface Diagnostic { line: number; col: number; severity: 'error' | 'warning' | 'note'; message: string }
export interface CompileResult {
  ok: boolean;
  hex?: string;
  log: string;
  diagnostics: Diagnostic[];
  kind: 'arduino' | 'c';
  flash?: number;
  ram?: number;
  libraries?: string[];
  offline?: boolean;
}

export async function compile(source: string, board: string): Promise<CompileResult> {
  const offline = (log: string): CompileResult => ({ ok: false, offline: true, log, diagnostics: [], kind: 'arduino' });
  const HELP = 'This copy of ProtoSim IoT cannot reach a compile server, so it can run the bundled examples but not build your own code. Open the app from its own website (for example your Vercel deployment), which compiles online, or run it locally:  npm install && npm run dev';
  try {
    const res = await fetch('/api/compile', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ source, board }) });
    const json = (res.headers.get('content-type') ?? '').includes('json');
    if (json && (res.ok || res.status === 429 || res.status === 400 || res.status === 500)) return (await res.json()) as CompileResult;
    if (res.status === 504 || res.status === 502 || res.status === 503) return offline('The compile server took too long or is restarting. Try again in a few seconds.');
    if (!res.ok || !json) return offline(HELP);
    return (await res.json()) as CompileResult;
  } catch (e) {
    return offline(`${HELP}\n\n(${String(e)})`);
  }
}
