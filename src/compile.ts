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
  const HELP = 'Compiling needs the CircuitForge dev server, which runs avr-gcc. This hosted copy can run the bundled examples and edit code, but cannot compile it.\nRun it locally:  npm install && npm run dev';
  try {
    const res = await fetch('/api/compile', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ source, board }) });
    if (!res.ok || !(res.headers.get('content-type') ?? '').includes('json')) {
      return offline(HELP);
    }
    return (await res.json()) as CompileResult;
  } catch (e) {
    return offline(`${HELP}\n\n(${String(e)})`);
  }
}
