// Tempo build: two esbuild outputs + static files.
//  1) dist/app.js      — renderer bundle. Only Electron-safe SDK surfaces are
//                        imported from src/app.js (renderer entry + messages),
//                        so a browser-platform bundle is valid.
//  2) dist/preload.cjs — the SDK's preload bridge, bundled to a single CJS
//                        file (sandboxed preloads may only require 'electron'
//                        and a few builtins — never node_modules).
//  3) index.html/styles.css copied verbatim.
import { build } from 'esbuild';
import { mkdirSync, copyFileSync } from 'fs';

mkdirSync('dist', { recursive: true });

await build({
  entryPoints: ['src/app.js'],
  bundle: true,
  format: 'iife',
  platform: 'browser',
  outfile: 'dist/app.js',
  logLevel: 'info',
});

await build({
  entryPoints: ['node_modules/@smartspectra/node-sdk/js/preload/index.js'],
  bundle: true,
  format: 'cjs',
  platform: 'node',
  external: ['electron'],
  outfile: 'dist/preload.cjs',
  logLevel: 'info',
});

copyFileSync('src/index.html', 'dist/index.html');
copyFileSync('src/styles.css', 'dist/styles.css');
console.log('build ok -> dist/');
