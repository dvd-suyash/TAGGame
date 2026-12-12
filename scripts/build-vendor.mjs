// Bundles three.js plus the few addons the game uses into one minified ES module,
// so public/ works on any static host and on a LAN without internet.
// Run: npm run vendor
import { build } from 'esbuild';
import { writeFileSync, mkdirSync, rmSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const entry = join(root, 'scripts', '.three-entry.mjs');
writeFileSync(entry, [
  "export * from 'three';",
  "export { RoundedBoxGeometry } from 'three/examples/jsm/geometries/RoundedBoxGeometry.js';",
  "export { mergeGeometries, mergeVertices } from 'three/examples/jsm/utils/BufferGeometryUtils.js';",
  ''
].join('\n'));

mkdirSync(join(root, 'public', 'vendor'), { recursive: true });
await build({
  entryPoints: [entry],
  bundle: true,
  minify: true,
  format: 'esm',
  target: ['es2020', 'safari14'],
  outfile: join(root, 'public', 'vendor', 'three.min.js'),
  legalComments: 'eof',
  logLevel: 'info'
});
rmSync(entry, { force: true });
