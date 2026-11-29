#!/usr/bin/env bash
# Load and call api/compile.ts the way Vercel runs it: each file compiled on its own to native ESM
# (no bundler), toolchain without exec bits, no system avr-gcc. Catches import/extension mistakes.
set -euo pipefail
cd "$(dirname "$0")/.."
W=$(mktemp -d); trap 'kill $PID 2>/dev/null || true; rm -rf "$W"' EXIT
cp package.json "$W/"
npx esbuild api/compile.ts --format=esm --platform=node --outfile="$W/api/compile.js" --log-level=error
npx esbuild server/arduino.ts --format=esm --platform=node --outfile="$W/server/arduino.js" --log-level=error
npx esbuild server/esp32.ts --format=esm --platform=node --outfile="$W/server/esp32.js" --log-level=error
npx esbuild src/sim/esp32.ts --format=esm --platform=node --outfile="$W/src/sim/esp32.js" --log-level=error
cp -a toolchain arduino esp32 "$W/"; [ -d server/prebuilt ] && cp -a server/prebuilt "$W/server/"
find "$W/toolchain" -type f -exec chmod a-x {} +
cat > "$W/serve.mjs" <<'JS'
import { createServer } from 'node:http';
import handler from './api/compile.js';
createServer((req, res) => handler(req, res)).listen(Number(process.env.PORT), () => console.log('ready'));
JS
PORT=$((20000 + RANDOM % 20000))
(cd "$W" && CF_TOOLCHAIN_MODE=bundled TMPDIR="$W/tmp" PORT=$PORT node serve.mjs > "$W/log" 2>&1) & PID=$!
mkdir -p "$W/tmp"; for i in $(seq 1 50); do grep -q ready "$W/log" 2>/dev/null && break; sleep 0.2; done
grep -q ready "$W/log" || { echo "FAIL  function did not load:"; cat "$W/log"; exit 1; }
node -e "
const src = require('fs').readFileSync('firmware/lcd.ino', 'utf8'), ref = require('fs').readFileSync('src/examples/lcd.hex', 'utf8');
fetch('http://localhost:$PORT/api/compile', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ source: src }) })
  .then(r => r.json()).then(r => { const ok = r.ok && r.hex === ref; console.log((ok ? 'PASS' : 'FAIL') + '  Vercel-style function compiles lcd.ino to identical firmware'); if (!ok) { console.log(r.log); process.exit(1); } });
"
node -e "
fetch('http://localhost:$PORT/api/compile', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ source: 'void setup(){ Serial.begin(115200); }\nvoid loop(){ delay(10); }', board: 'esp32' }) })
  .then(r => r.json()).then(r => { const ok = r.ok ? r.hex.startsWith('wasm:') : /not installed/.test(r.log); console.log((ok ? 'PASS' : 'FAIL') + '  Vercel-style function handles an ESP32 request (' + (r.ok ? 'compiled' : 'compiler missing, clear message') + ')'); if (!ok) { console.log(r.log); process.exit(1); } });
"
