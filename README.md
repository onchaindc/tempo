# Tempo

**Write with your breath.** A webcam breath switch: hold your breath to click, an auto-scanning keyboard steps itself, word prediction does the fast work — nothing but the camera you already own.

Entry for the **Presage SmartSpectra SDK Challenge — Round Two** (Best Accessibility or Wellbeing Use category). Built on the [`@smartspectra/node-sdk`](https://presagetech.com/docs/smartspectra-sdk/nodejs) running in its documented Electron renderer mode.

## Why

A sip-and-puff switch — the standard breath-controlled input for people with very limited movement — costs roughly **$180–$800** and straps a tube to the face. A normal camera can already measure breathing. Tempo asks the same physical gesture (a deliberate breath hold) and replaces the hardware with a $0 webcam.

## How it works

- The **SmartSpectra SDK** reads the real-time breathing waveform from the camera (plus its own quality checks, shown on screen verbatim).
- A **breath hold detector** turns the waveform into clicks: 400 ms flatness windows, a hold clock anchored at flat onset, a level-drift guard against body movement, and hysteresis so one hold fires exactly one click.
- An **auto-scanning keyboard** (row → column) needs only that one click. A word-prediction row (frequency-ranked chips that commit whole words) is the single biggest speed win — a 5-word sentence costs ~8 selections instead of ~25.

The demo: sit down, 12 s calibration, then write and send a real sentence using only breath holds.

## Run it

```bash
npm install
npm start
```

- Node 20+. First run downloads Electron and the SmartSpectra native runtime.
- **No API key yet?** Click **Try the demo signal** on the start screen. A synthetic breath waveform drives the full detector → scanner → HUD pipeline; press and hold SPACE to simulate a deliberate breath hold. This exercises the real detection logic — no shortcut, no key, no camera.
- You need a SmartSpectra API key ([physiology.presagetech.com](https://physiology.presagetech.com)) for the camera path. It is stored in localStorage on your machine and sent only to Presage's endpoints by the SDK itself.
- Sit at arm's length from the camera, face lit, then paste your key and press **Calibrate & start**. Breathe normally during calibration; hold your breath ~2 s to click.
- Settings (gear icon): scan speed, hold time, word prediction on/off, session JSON export.

## Detector test harness

`npm run harness` feeds scripted synthetic breathing streams — including noise, speech, body movement, and slow deep breathing — through the **same detector the app uses**, and gates the results — CI-ready (copy `docs/ci.yml` to `.github/workflows/` to gate every push). Deterministic (seeded), zero dependencies.

Latest results (`node harness/run.mjs`, detector config: hold 1600 ms, window 400 ms):

| scenario | intentional holds | detected | rate | false triggers | mean latency |
|---|---|---|---|---|---|
| S1 clean holds | 13 | 13 | 100% | 0 | 1979 ms |
| S2 noisy room | 13 | 13 | 100% | 0 | 1955 ms |
| S3 talking, no holds | 0 | — | — | 0 | — |
| S4 movement, no holds | 0 | — | — | 2 | — |
| S5 quiet rest, no holds | 0 | — | — | 0 | — |
| S5b slow deep breath (8/min), no holds | 0 | — | — | 1 | — |
| S6 short holds 1000 ms (below spec) | 12 | 0 | 0% | 0 | — |
| S7 holds with talking between | 12 | 12 | 100% | 0 | 2020 ms |

**Honest scope of this table:** these numbers verify the *detector logic* against synthetic signals. They are not live trials on the real SmartSpectra waveform, and not trials with users who have disabilities — both are listed as next steps below. Scenario details and gates live in [`harness/run.mjs`](harness/run.mjs).

## Honest limits

- **Alternative input method, not a medical device.** No diagnosis or treatment claims; makes no medical decisions.
- **Not yet tested with users who have disabilities.** Every design choice targets that use, but no such trial has happened yet.
- **~2 s hold to click.** Reliability was chosen over speed: the hold threshold must sit above the natural flat zone of slow deep breathing, or normal breaths fake clicks. Sip-and-puff hardware clicks in ~0.3 s; we cannot, honestly, match that today.
- **Body movement is the hardest case** (S4). Mitigations: the level-drift guard, the SDK's own quality flags shown on screen, and recalibration after posture changes. Talking and quiet rest are clean (0 false triggers).
- **Single-switch input only in v1.** No puff-equivalent yet; wrong-row selections cost one extra scan cycle. A hold-Morse mode (dot/dash) is the planned expert path.
- **Demo mode for keyless testing.** The start screen's demo signal runs the same pipeline as live data, so scanner, HUD and detector behavior can be verified before an API key is available.

## Architecture

```
main.js            Electron shell: window, camera permission, SDK engine host (bindSmartSpectraIpc)
src/app.js         orchestration: SDK lifecycle, calibration, state machine
src/breath-extract.js   INTEGRATION SEAM — the only file with SDK data-shape assumptions
src/breath-detector.js  pure hold detector (shared with the harness, zero deps)
src/scanner.js     auto-scanning keyboard (row/column, word chips, SEND)
src/predictor.js   word prediction (pure, harness-testable)
src/words.js       frequency-ranked communication-first word list
src/hud.js         waveform strip, breath bar, SDK quality line, event log
src/metrics.js     WPM / selections / holds + JSON session export
harness/run.mjs    synthetic-signal detector harness (CI-ready gate, see docs/ci.yml)
```

The SDK integration follows the official Electron pattern: `main.js` calls `bindSmartSpectraIpc(window)` so the native engine (koffi/FFI) runs **only in the main process**; the bundled preload bridge (`dist/preload.cjs`, sandbox-safe) exposes `window.__smartspectraBridge`; the renderer imports `SmartSpectraSDK` from `@smartspectra/node-sdk/renderer` (plus `decodeMetrics` from `@smartspectra/node-sdk/messages`) — never the core entry, which would drag koffi into the renderer bundle. API key and requested metrics pass from the renderer constructor options to the main-side SDK over that bridge. `metrics` → `decodeMetrics` → breathing waveform, `validationStatus` → on-screen quality line, `error` → surfaced in the UI. If an SDK update changes the decoded metrics shape, the fix belongs in `src/breath-extract.js` and nowhere else.

## Next steps

1. Live verification on the real SmartSpectra signal (the extract seam is the only expected adjustment).
2. Publish live-trial metrics in the table above — same columns, real sessions.
3. Hold-Morse expert mode (dot = short hold, dash = long hold) for ~3× throughput.
4. Usability sessions with users who have disabilities, with consent and published results.

## Credits

- [Presage SmartSpectra SDK](https://presagetech.com/smartspectra-sdk) — pulse and breathing from any camera.
- Sip-and-puff pricing from public assistive-tech retailers (Enabling Devices, TheraFin, GlassOuse, Adaptive Tech Solutions).

MIT License. Built by dc for the Presage SmartSpectra SDK Challenge, Round Two.
