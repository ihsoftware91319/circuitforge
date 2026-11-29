// Compile every firmware/*.ino with the Arduino build pipeline -> src/examples/<name>.hex
import { readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { build } from '../server/arduino';

let failed = 0;
for (const f of readdirSync('firmware').filter(f => f.endsWith('.ino')).sort()) {
  const name = f.replace(/\.ino$/, '');
  const t = Date.now();
  const r = await build(readFileSync(`firmware/${f}`, 'utf8'), 'uno');
  if (!r.ok) { failed++; console.log(`FAILED ${name}\n${r.log}`); continue; }
  writeFileSync(`src/examples/${name}.hex`, r.hex!);
  console.log(`built ${name.padEnd(11)} ${String(r.flash).padStart(5)} B flash ${String(r.ram).padStart(4)} B RAM  libs: ${r.libraries?.join(', ') || '-'}  (${Date.now() - t} ms)`);
}
process.exit(failed ? 1 : 0);
