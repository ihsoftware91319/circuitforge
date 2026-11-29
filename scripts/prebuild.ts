// Pre-compile the Arduino core and bundled libraries for every board into server/prebuilt/
// (run during deploys so the first compile on a fresh server is fast).
import { prebuildAll, toolchainInfo } from '../server/arduino';
const t = Date.now();
const made = await prebuildAll('server/prebuilt');
console.log(`prebuilt ${made.length} archives with the ${toolchainInfo()} toolchain in ${((Date.now() - t) / 1000).toFixed(1)} s`);
