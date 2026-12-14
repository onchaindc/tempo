// BreathBoard - Electron main process (ESM).
// Deliberately minimal: the SmartSpectra SDK runs in the RENDERER process
// via its official Electron entry (@smartspectra/node-sdk/renderer), exactly
// as documented. This file only creates the window and grants camera access.
import { app, BrowserWindow, session } from 'electron';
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
    title: 'BreathBoard',
    webPreferences: {
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
    },
  });
  win.loadFile(path.join(__dirname, 'dist', 'index.html'));
}

app.whenReady().then(() => {
  // Allow only camera/microphone permission requests (the SDK acquires the
  // camera itself and hands the renderer a MediaStream via 'streamAvailable').
  session.defaultSession.setPermissionRequestHandler((wc, permission, callback) => {
    callback(permission === 'media');
  });
  createWindow();
  app.on('activate', () => {
    if (BrowserWindow.getAllWindows().length === 0) createWindow();
  });
});

app.on('window-all-closed', () => {
  if (process.platform !== 'darwin') app.quit();
});
