// Tempo - Electron main process (ESM).
// The main process hosts the SmartSpectra engine: bindSmartSpectraIpc owns
// one SDK instance per renderer connection (koffi/FFI runs HERE, never in
// the sandboxed renderer). The renderer talks to it through the bundled
// preload bridge (window.__smartspectraBridge).
import { app, BrowserWindow, session } from 'electron';
import { bindSmartSpectraIpc } from '@smartspectra/node-sdk/main';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));

function createWindow() {
  const win = new BrowserWindow({
    width: 1280,
    height: 840,
    minWidth: 1024,
    minHeight: 700,
    backgroundColor: '#0e1116',
    title: 'Tempo',
    webPreferences: {
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
      preload: path.join(__dirname, 'dist', 'preload.cjs'),
    },
  });
  win.loadFile(path.join(__dirname, 'dist', 'index.html'));
  // Surface renderer errors in the terminal (and verify the preload bridge
  // landed) — makes launch problems debuggable without opening DevTools.
  win.webContents.on('console-message', (event, level, message, line, sourceId) => {
    if (level >= 2) console.error(`[renderer] ${message} (${sourceId}:${line})`);
  });
  win.webContents.on('did-finish-load', () => {
    win.webContents
      .executeJavaScript('String(typeof window.__smartspectraBridge)')
      .then((t) => console.log(`[tempo] preload bridge: ${t}`))
      .catch(() => {});
  });
}

app.whenReady().then(() => {
  // Allow only camera/microphone permission requests (the SDK acquires the
  // camera itself and hands the renderer a MediaStream via 'streamAvailable').
  session.defaultSession.setPermissionRequestHandler((wc, permission, callback) => {
    callback(permission === 'media');
  });
  createWindow();
  const win = BrowserWindow.getAllWindows()[0];
  if (win) bindSmartSpectraIpc(win);
  app.on('activate', () => {
    if (BrowserWindow.getAllWindows().length === 0) createWindow();
  });
});

app.on('window-all-closed', () => {
  if (process.platform !== 'darwin') app.quit();
});
