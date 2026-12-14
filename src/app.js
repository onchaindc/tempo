// Tempo — app orchestration (renderer).
//
// Electron-safe SDK surfaces only: the renderer entry (class + metric
// constants — no koffi/FFI machinery) and the pure-protobuf messages module
// (decodeMetrics). The core entry '@smartspectra/node-sdk' pulls in the
// native engine and must NEVER be imported from the renderer; the engine
// runs in the main process (see main.js bindSmartSpectraIpc), and SDK
// callbacks arrive over the preload bridge.
import { SmartSpectraSDK, breathingMetrics, cardioMetrics } from '@smartspectra/node-sdk/renderer';
import { decodeMetrics } from '@smartspectra/node-sdk/messages';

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
  demo: false,
  demoTimer: null,
  demoT0: 0,
  demoLastValue: 0,
  spaceDown: false,
  sdkRunning: false,
  calibWatchdog: null,
  diagLogged: false,
  rateLogged: false,
};

function loadSettings() {
  try { return { scanMs: 900, holdMs: 1600, wordsEnabled: true, ...JSON.parse(localStorage.getItem('tempo_settings') || '{}') }; }
  catch { return { scanMs: 900, holdMs: 1600, wordsEnabled: true }; }
}
function saveSettings() {
  localStorage.setItem('tempo_settings', JSON.stringify(state.settings));
}

function show(panel) {
  for (const p of ['landing', 'calibration', 'typing', 'sent']) {
    $(`panel-${p}`).hidden = p !== panel;
  }
  state.phase = panel === 'calibration' ? 'calibrating' : panel;
}

/** Compact, loggable description of an unknown decoded-metrics shape. */
function describeDecoded(decoded) {
  try {
    if (decoded === null || typeof decoded !== 'object') return String(typeof decoded);
    const keys = Object.keys(decoded);
    if (keys.length <= 12) return `keys [${keys.join(', ')}]`;
    return `keys [${keys.slice(0, 12).join(', ')}, …+${keys.length - 12} more]`;
  } catch { return '(unprintable)'; }
}

// ---------- SDK wiring ----------
function ensureSdk(apiKey) {
  if (state.sdk) return state.sdk;
  const sdk = new SmartSpectraSDK({
    apiKey,
    requestedMetrics: [...breathingMetrics, ...cardioMetrics],
  });

  sdk.on('streamAvailable', (stream) => {
    const cam = $('camera');
    cam.srcObject = stream;
    cam.style.visibility = 'visible'; // hidden until a real stream arrives
  });

  sdk.on('metrics', (buf, ts) => {
    try {
      const decoded = decodeMetrics(buf);
      const { samples, rate } = extractBreathing(decoded, ts);
      if (samples.length === 0 && !state.diagLogged) {
        // First live-run diagnostic: if the decoded shape has no breathing
        // waveform under the keys breath-extract.js knows, log what the SDK
        // actually sent so the seam can be fixed in one edit.
        state.diagLogged = true;
        state.hud.error('no breathing waveform found in SDK metrics (see event log)');
        state.hud.logLine(`no breathing samples in decoded metrics — shape: ${describeDecoded(decoded)}`);
      }
      if (rate !== null && !state.rateLogged) {
        state.rateLogged = true;
        state.hud.logLine(`SDK breathing rate: ${Number(rate).toFixed(1)} breaths/min`);
      }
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
  // Watchdog: calibration NEEDS samples. Silence means something is wrong
  // upstream (invalid key, camera busy, face not visible, decode mismatch) —
  // never let it freeze silently.
  if (state.calibWatchdog) clearTimeout(state.calibWatchdog);
  state.calibWatchdog = setTimeout(() => {
    if (state.phase === 'calibrating' && state.calibBuf.length === 0 && !state.demo) {
      state.hud.logLine('watchdog: zero samples 6s into calibration');
      state.hud.setStatus('no breathing data arriving — see event log');
      show('landing');
      const el = $('landing-error');
      el.hidden = false;
      el.textContent = 'No breathing data arrived. Check the event log: is the API key valid? Is the camera free and your face visible? If the log says "no breathing samples … shape:", the SDK field names moved — see README, breath-extract.js.';
    }
  }, 6000);
}

function finishCalibration() {
  if (state.calibWatchdog) { clearTimeout(state.calibWatchdog); state.calibWatchdog = null; }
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

// ---------- demo mode (no camera, no API key) ----------
// Feeds a synthetic breathing waveform through the SAME detector → scanner →
// HUD pipeline that SDK data takes. Press-and-hold SPACE freezes the signal
// flat — exactly what a deliberate breath hold looks like to the detector —
// so demo mode exercises the real detection logic, not a shortcut around it.
const DEMO_SAMPLE_MS = 50; // 20 Hz, matches the harness sample rate

function demoBreath(tMs) {
  const period = 4300, pause = 350;
  const phase = tMs % period;
  const base = phase > period - pause ? 0 : 0.5 - 0.5 * Math.cos((2 * Math.PI * tMs) / period);
  return base + (Math.random() - 0.5) * 0.02;
}

function demoSample() {
  const t = Date.now() - state.demoT0;
  const value = state.spaceDown ? state.demoLastValue : demoBreath(t);
  state.demoLastValue = value;
  return { tUs: t * 1000, value };
}

function startDemo() {
  state.demo = true;
  state.demoT0 = Date.now();
  state.demoLastValue = 0;
  // Calibrate instantly on 12s of synthetic signal, then go straight to typing.
  const buf = [];
  for (let t = 0; t < 12000; t += DEMO_SAMPLE_MS) buf.push({ tUs: t * 1000, value: demoBreath(t) });
  buildScanner();
  state.detector = new BreathDetector({ holdMs: state.settings.holdMs });
  const ok = state.detector.calibrate(buf);
  state.sessionStart = Date.now();
  state.metrics.reset();
  state.scanner.reset();
  show('typing');
  state.scanner.start();
  state.demoTimer = setInterval(() => onBreathSample(demoSample()), DEMO_SAMPLE_MS);
  state.hud.setStatus(ok
    ? 'demo signal — press and hold SPACE to click (no camera needed)'
    : 'demo signal — calibration failed (unexpected)');
  state.hud.logLine(`demo mode: calibrated on synthetic signal (amplitude ${state.detector.calibRange.toFixed(3)})`);
}

window.addEventListener('keydown', (e) => {
  if (!state.demo || state.phase !== 'typing') return;
  const tag = e.target && e.target.tagName;
  if (tag === 'INPUT' || tag === 'TEXTAREA') return; // let settings fields type spaces
  if (e.code === 'Space') {
    e.preventDefault();
    if (!e.repeat) state.spaceDown = true;
  }
});
window.addEventListener('keyup', (e) => {
  if (e.code === 'Space') state.spaceDown = false;
});
$('demo-btn').addEventListener('click', () => {
  $('landing-error').hidden = true;
  startDemo();
});

// ---------- UI wiring ----------
$('start-btn').addEventListener('click', () => {
  const key = $('api-key').value.trim() || localStorage.getItem('tempo_api_key') || '';
  if (!key) {
    const el = $('landing-error');
    el.hidden = false;
    el.textContent = 'Paste your SmartSpectra API key (get one at physiology.presagetech.com).';
    return;
  }
  localStorage.setItem('tempo_api_key', key);
  $('landing-error').hidden = true;
  try {
    ensureSdk(key);
    if (!state.sdkRunning) {
      state.sdkRunning = true;
      Promise.resolve(state.sdk.start()).catch((e) => {
        state.sdkRunning = false;
        show('landing');
        const el = $('landing-error');
        el.hidden = false;
        el.textContent = `SDK start failed: ${e && e.message}`;
      });
    }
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

// Back to start: switch between demo mode and the camera path without
// restarting the app.
$('home-btn').addEventListener('click', () => {
  if (state.demoTimer) { clearInterval(state.demoTimer); state.demoTimer = null; }
  state.demo = false;
  state.spaceDown = false;
  if (state.scanner) state.scanner.stop();
  if (state.sdk && state.sdkRunning) {
    // Release the camera: back to start = engine stops, camera light off.
    state.sdkRunning = false;
    Promise.resolve(state.sdk.stop()).catch(() => {});
    const cam = $('camera');
    cam.srcObject = null;
    cam.style.visibility = 'hidden';
  }
  state.hud.setStatus('waiting for API key');
  show('landing');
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
  // Floor 1200 ms: below the natural flat plateau of slow deep breathing,
  // normal breaths start faking clicks (see harness scenario S5b).
  state.settings.holdMs = Math.max(1200, Math.min(3000, Number(e.target.value) || 1600));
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
  const k = localStorage.getItem('tempo_api_key');
  if (k) $('api-key').value = k;
  state.hud.setStatus('waiting for API key');
})();
