import { defineConfig, type Plugin } from 'vite';
import react from '@vitejs/plugin-react';
import { build, SUPPORTED_BOARDS } from './server/arduino';

/** Dev-server only: POST /api/compile {source, board} -> BuildResult (uses the local avr-gcc toolchain). */
function compileApi(): Plugin {
  return {
    name: 'circuitforge-compile',
    configureServer(server) {
      server.middlewares.use('/api/compile', async (req, res) => {
        res.setHeader('content-type', 'application/json');
        if (req.method !== 'POST') { res.statusCode = 405; return res.end('{}'); }
        let body = '';
        for await (const chunk of req) { body += chunk; if (body.length > 300_000) { res.statusCode = 413; return res.end('{}'); } }
        try {
          const { source, board } = JSON.parse(body) as { source: string; board?: string };
          res.end(JSON.stringify(await build(String(source ?? ''), SUPPORTED_BOARDS.includes(board ?? '') ? board : 'uno')));
        } catch (e: any) {
          res.statusCode = 400;
          res.end(JSON.stringify({ ok: false, log: String(e?.message || e), diagnostics: [], kind: 'arduino' }));
        }
      });
    },
  };
}

export default defineConfig({ plugins: [react(), compileApi()], server: { port: 5173 } });
