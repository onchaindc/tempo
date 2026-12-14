// Cross-platform build: bundles the renderer with esbuild and copies static
// files into dist/. Electron loads dist/index.html.
import { build } from 'esbuild';
import { mkdirSync, copyFileSync } from 'fs';

mkdirSync('dist', { recursive: true });

await build({
  entryPoints: ['src/app.js'],
  bundle: true,
  format: 'iife',
  platform: 'browser',
  outfile: 'dist/app.js',
  // The SmartSpectra renderer entry ships its own browser-safe bundle.
  // If esbuild ever chokes on it, this is the one place to adjust.
  logLevel: 'info',
});

copyFileSync('src/index.html', 'dist/index.html');
copyFileSync('src/styles.css', 'dist/styles.css');
console.log('build ok -> dist/');
