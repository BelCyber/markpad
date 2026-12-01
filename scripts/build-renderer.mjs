// Bundles the renderer (JS + CSS, including Toast UI Editor) into ./dist
import { build } from 'esbuild';
import { copyFile, mkdir, rm } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import path from 'node:path';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const src = path.join(root, 'src', 'renderer');
const out = path.join(root, 'dist');
const dev = process.argv.includes('--dev');

await rm(out, { recursive: true, force: true });
await mkdir(out, { recursive: true });

const common = {
  bundle: true,
  minify: !dev,
  sourcemap: dev ? 'inline' : false,
  target: ['chrome120'],
  logLevel: 'info',
  loader: {
    '.png': 'dataurl',
    '.svg': 'dataurl',
    '.gif': 'dataurl',
    '.woff': 'dataurl',
    '.woff2': 'dataurl',
    '.ttf': 'dataurl',
  },
};

await build({
  ...common,
  entryPoints: [path.join(src, 'app.js')],
  outfile: path.join(out, 'app.js'),
  format: 'iife',
  platform: 'browser',
});

await build({
  ...common,
  entryPoints: [path.join(src, 'styles.css')],
  outfile: path.join(out, 'styles.css'),
});

await copyFile(path.join(src, 'index.html'), path.join(out, 'index.html'));
console.log('Renderer built →', path.relative(root, out));
