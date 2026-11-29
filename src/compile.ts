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
  const HELP = 'This online version cannot compile code: compiling needs the AVR compiler (avr-gcc), which only the local app runs. You can still edit code, run the bundled examples and save projects here.\nTo compile your own sketches, run CircuitForge on your computer:  git clone https://github.com/ihsoftware91319/circuitforge && cd circuitforge && npm install && npm run dev';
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
