// BreathBoard — app orchestration (renderer).
//
// SDK lifecycle follows the official @smartspectra/node-sdk Electron example:
//   import { SmartSpectraSDK } from '@smartspectra/node-sdk/renderer';
//   sdk.on('streamAvailable', stream => videoEl.srcObject = stream)
//   sdk.on('metrics', (buf, ts) => decodeMetrics(buf))
//   sdk.on('validationStatus', (code, ts, hint) => ...)
//   sdk.on('error', (code, msg, retryable) => ...)
//   await sdk.start(); ... await sdk.stop(); sdk.destroy();
import { SmartSpectraSDK } from '@smartspectra/node-sdk/renderer';
import { breathingMetrics, cardioMetrics, decodeMetrics } from '@smartspectra/node-sdk';

import { BreathDetector } from './breath-detector.js';
import { extractBreathing } from './breath-extract.js';
import { Scanner } from './scanner.js';
import { Hud } from './hud.js';
import { Metrics } from './metrics.js';

const $ = (id) => document.getElementById(id);
const CALIB_MS = 12000;

const state = {
  sdk: null,
  phase: 'landing', // landing | calibrating | typing | sent
  detector: null,
  scanner: null,
  hud: new Hud(),
  metrics: new Metrics(),
  calibBuf: [],
  calibEnd: 0,
  settings: loadSettings(),
  sessionStart: 0,
};

function loadSettings() {
  try { return { scanMs: 900, holdMs: 1600, wordsEnabled: true, ...JSON.parse(localStorage.getItem('bb_settings') || '{}') }; }
  catch { return { scanMs: 900, holdMs: 1600, wordsEnabled: true }; }
}
function saveSettings() {
  localStorage.setItem('bb_settings', JSON.stringify(state.settings));
}

function show(panel) {
  for (const p of ['landing', 'calibration', 'typing', 'sent']) {
    $(`panel-${p}`).hidden = p !== panel;
  }
  state.phase = panel === 'calibration' ? 'calibrating' : panel;
}

// ---------- SDK wiring ----------
function ensureSdk(apiKey) {
  if (state.sdk) return state.sdk;
  const sdk = new SmartSpectraSDK({
    apiKey,
    requestedMetrics: [...breathingMetrics, ...cardioMetrics],
  });

  sdk.on('streamAvailable', (stream) => { $('camera').srcObject = stream; });

  sdk.on('metrics', (buf, ts) => {
    try {
      const decoded = decodeMetrics(buf);
      const { samples } = extractBreathing(decoded, ts);
      for (const s of samples) onBreathSample(s);
    } catch (e) {
      state.hud.error(`metrics decode failed: ${e && e.message}`);
    }
  });

  sdk.on('validationStatus', (code, ts, hint) => state.hud.validation(code, hint));
  sdk.on('processingStatus', (status) => state.hud.processing(status));
  sdk.on('error', (code, message, retryable) => {
    state.hud.error(`${code ?? ''} ${message ?? ''}${retryable ? ' (retryable)' : ''}`);
    state.hud.logLine(`SDK error: ${code ?? ''} ${message ?? ''}`);
    if (state.phase === 'landing') {
      const el = $('landing-error');
      el.hidden = false;
      el.textContent = `SDK error: ${code ?? ''} ${message ?? ''}`;
    }
  });

  state.sdk = sdk;
  return sdk;
}

// ---------- breath pipeline ----------
function onBreathSample(s) {
  state.hud.pushSample(s);
  if (state.phase === 'calibrating') {
    state.calibBuf.push(s);
    state.hud.drawCalibration(state.calibBuf);
    const left = Math.max(0, Math.ceil((state.calibEnd - Date.now()) / 1000));
    $('calib-count').textContent = String(left);
    if (Date.now() >= state.calibEnd) finishCalibration();
    return;
  }
  if (state.phase !== 'typing' || !state.detector) return;

  const out = state.detector.push(s);
  state.hud.setProgress(state.detector.progress);
  if (out && out.event === 'hold_confirm') {
    state.metrics.holdConfirmed(out.durationMs, out.confidence);
    state.hud.logLine(`hold ${out.durationMs.toFixed(0)}ms conf ${out.confidence.toFixed(2)}`);
    state.scanner.select();
    state.hud.updateCards(state.metrics);
  }
}

function startCalibration() {
  state.detector = new BreathDetector({ holdMs: state.settings.holdMs });
  state.calibBuf = [];
  state.calibEnd = Date.now() + CALIB_MS;
  $('calib-count').textContent = String(Math.ceil(CALIB_MS / 1000));
  show('calibration');
  state.hud.setStatus('calibrating — breathe normally, sit still');
}

function finishCalibration() {
  const ok = state.detector.calibrate(state.calibBuf);
  if (!ok) {
    state.hud.setStatus('calibration failed — signal too flat. Check lighting/face, then recalibrate.');
    state.hud.logLine('calibration failed: amplitude below floor');
    startCalibration(); // retry loop with fresh buffer
    return;
  }
  state.sessionStart = Date.now();
  state.metrics.reset();
  state.scanner.reset();
  show('typing');
  state.scanner.start();
  state.hud.setStatus(`typing — hold breath ${(state.settings.holdMs / 1000).toFixed(1)}s to click`);
  state.hud.logLine(`calibrated: breathing amplitude ${state.detector.calibRange.toFixed(3)}`);
}

// ---------- scanner ----------
function buildScanner() {
  state.scanner = new Scanner($('grid'), {
    scanMs: state.settings.scanMs,
    wordsEnabled: state.settings.wordsEnabled,
    onCommit: (value, kind) => {
      if (kind === 'send') {
        const message = state.scanner.sentenceText().trim();
        const { words } = state.metrics.sentenceSent(message);
        $('sent-message').textContent = message || '(empty)';
        const mins = Math.max(0.1, (Date.now() - state.sessionStart) / 60000);
        $('sent-stats').textContent =
          `${message.length} characters · ${words} words · ` +
          `${state.metrics.selections} selections · ${state.metrics.holds} breath holds · ` +
          `${(words / mins).toFixed(1)} words/min`;
        state.scanner.stop();
        show('sent');
        state.hud.setStatus('sent');
        return;
      }
      state.metrics.selection(kind, value);
      state.hud.updateCards(state.metrics);
      state.hud.logLine(`${kind}: ${value}`);
    },
  });
  state.scanner.bindSentence($('sentence-text'));
  state.scanner.setWordsEnabled(state.settings.wordsEnabled);
  $('sentence-text').textContent = '';
}

// ---------- debug hook (off unless ?debug=1): lets you test the scanner
// UI without the SDK. Never used for the demo; detector stays the only path.
if (new URLSearchParams(location.search).get('debug') === '1') {
  window.addEventListener('keydown', (e) => {
    if (e.key === 'Enter' && state.phase === 'typing' && state.detector) {
      state.metrics.holdConfirmed(state.settings.holdMs, 1);
      state.scanner.select();
      state.hud.updateCards(state.metrics);
    }
  });
}

// ---------- UI wiring ----------
$('start-btn').addEventListener('click', () => {
  const key = $('api-key').value.trim() || localStorage.getItem('bb_api_key') || '';
  if (!key) {
    const el = $('landing-error');
    el.hidden = false;
    el.textContent = 'Paste your SmartSpectra API key (get one at physiology.presagetech.com).';
    return;
  }
  localStorage.setItem('bb_api_key', key);
  $('landing-error').hidden = true;
  try {
    ensureSdk(key);
    Promise.resolve(state.sdk.start()).catch((e) => {
      const el = $('landing-error');
      el.hidden = false;
      el.textContent = `SDK start failed: ${e && e.message}`;
    });
    buildScanner();
    startCalibration();
  } catch (e) {
    const el = $('landing-error');
    el.hidden = false;
    el.textContent = `SDK init failed: ${e && e.message}`;
  }
});

$('again-btn').addEventListener('click', () => {
  state.scanner.reset();
  state.sessionStart = Date.now();
  state.metrics.reset();
  show('typing');
  state.scanner.start();
  state.hud.setStatus('typing');
});

// settings drawer
$('settings-btn').addEventListener('click', () => {
  $('set-scan').value = state.settings.scanMs;
  $('set-hold').value = state.settings.holdMs;
  $('set-words').checked = state.settings.wordsEnabled;
  $('settings').hidden = false;
});
$('close-settings').addEventListener('click', () => { $('settings').hidden = true; });
$('set-scan').addEventListener('change', (e) => {
  state.settings.scanMs = Math.max(500, Math.min(2500, Number(e.target.value) || 900));
  state.scanner && state.scanner.setScanMs(state.settings.scanMs);
  saveSettings();
});
$('set-hold').addEventListener('change', (e) => {
  state.settings.holdMs = Math.max(700, Math.min(3000, Number(e.target.value) || 1200));
  state.detector && (state.detector.cfg.holdMs = state.settings.holdMs);
  saveSettings();
});
$('set-words').addEventListener('change', (e) => {
  state.settings.wordsEnabled = e.target.checked;
  state.scanner && state.scanner.setWordsEnabled(state.settings.wordsEnabled);
  saveSettings();
});
$('recal-btn').addEventListener('click', () => {
  $('settings').hidden = true;
  startCalibration();
});
$('export-btn').addEventListener('click', () => state.metrics.exportJson());

// restore key if present
(() => {
  const k = localStorage.getItem('bb_api_key');
  if (k) $('api-key').value = k;
  state.hud.setStatus('waiting for API key');
})();
