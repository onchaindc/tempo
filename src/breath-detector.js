// BreathBoard — breath hold detector (pure, dependency-free).
// Runs identically in the Electron renderer and in the Node test harness.
//
// Input: samples of the SmartSpectra breathing waveform, { tUs, value }.
//
// Three ideas make this reliable (each earned through the test harness):
//  1. FLATNESS on a short window (400 ms): the local peak-to-peak range must
//     stay under a fraction of the calibrated breathing amplitude. Short
//     windows start the hold clock quickly, and the fraction is tight enough
//     that the natural flat zone at each breath extremum (peak/trough + the
//     post-exhale pause, ≈0.75 s at 12 breaths/min) can never accumulate.
//  2. HOLD CLOCK anchored at flat onset: the click fires after the signal
//     stays flat continuously for holdMs (default 1600 ms — deliberately
//     longer than the worst-case extremum plateau of slow, deep breathing;
//     total click latency ≈ 400 ms + holdMs, so a ~2 s physical hold
//     clicks once).
//  3. LEVEL-DRIFT GUARD: while a hold is accumulating, the window mean must
//     stay within driftGuardLevel of where the hold started. Slow body
//     movement looks flat over short windows but drifts — the guard resets
//     the clock. Real holds hold their level.
//
// Hysteresis: after a confirm, the detector will not re-arm until the
// waveform shows real motion again (rearmFraction is below mid-breath motion
// but above extremum plateaus). One hold = exactly one click.
export class BreathDetector {
  constructor(cfg = {}) {
    this.cfg = Object.assign({
      holdMs: 1600,          // flat duration required to confirm a click
      windowMs: 400,         // flatness test window
      flatFraction: 0.15,    // window range must be < flatFraction * calibration range
      rearmFraction: 0.20,   // must exceed this to re-arm (hysteresis) — mid-breath
                             // motion is ~0.3, so normal breathing always re-arms
      driftGuardLevel: 0.12, // max level drift (fraction of calibration range) during a hold
      minAmplitude: 0.02,    // absolute floor: below this the camera/SDK signal is dead
    }, cfg);
    this.reset();
  }

  reset() {
    this.samples = [];          // ring buffer: { tUs, value }
    this.calibrated = false;
    this.calibRange = 0;
    this.armed = true;
    this.holdStartedUs = null;
    this.holdStartMean = null;
    this.lastConfirmUs = 0;
    this.progress = 0;          // 0..1 hold progress, for the HUD breath bar
  }

  /** Calibrate from N seconds of normal breathing samples. */
  calibrate(samples) {
    if (!samples || samples.length < 10) return false;
    const vals = samples.map((s) => s.value).sort((a, b) => a - b);
    const p = (q) => vals[Math.min(vals.length - 1, Math.max(0, Math.floor(q * (vals.length - 1))))];
    const range = p(0.95) - p(0.05);
    if (range < this.cfg.minAmplitude) return false; // dead signal / camera blocked
    this.calibRange = range;
    this.calibrated = true;
    this.armed = true;
    return true;
  }

  /**
   * Push one sample. Returns one of:
   *   { event: 'hold_confirm', durationMs, confidence }
   *   { event: 'holding' }                  (ongoing, not yet confirmed)
   *   null
   */
  push(sample) {
    if (!this.calibrated) return null;
    this.samples.push(sample);
    const cutoff = sample.tUs - this.cfg.windowMs * 1000;
    while (this.samples.length && this.samples[0].tUs < cutoff) this.samples.shift();

    const win = this.samples;
    if (win.length < 4) return null;
    let min = win[0].value, max = win[0].value, sum = 0;
    for (const s of win) {
      if (s.value < min) min = s.value;
      if (s.value > max) max = s.value;
      sum += s.value;
    }
    const range = max - min;
    const mean = sum / win.length;
    const fraction = range / this.calibRange;

    if (!this.armed) {
      if (fraction > this.cfg.rearmFraction) {
        this.armed = true;
        this.holdStartedUs = null;
        this.holdStartMean = null;
      }
      this.progress = 0;
      return null;
    }

    if (fraction < this.cfg.flatFraction) {
      if (this.holdStartedUs === null) {
        this.holdStartedUs = sample.tUs;
        this.holdStartMean = mean;
      } else if (Math.abs(mean - this.holdStartMean) > this.cfg.driftGuardLevel * this.calibRange) {
        // level drifted: body movement, not a hold — restart the clock
        this.holdStartedUs = sample.tUs;
        this.holdStartMean = mean;
        this.progress = 0;
        return null;
      }
      const heldUs = sample.tUs - this.holdStartedUs;
      this.progress = Math.max(0, Math.min(1, heldUs / (this.cfg.holdMs * 1000)));
      if (heldUs >= this.cfg.holdMs * 1000) {
        this.armed = false;
        this.lastConfirmUs = sample.tUs;
        const durationMs = heldUs / 1000;
        this.holdStartedUs = null;
        this.holdStartMean = null;
        this.progress = 0;
        // Confidence: how flat the window was relative to the threshold.
        const confidence = Math.max(0, Math.min(1, 1 - fraction / this.cfg.flatFraction));
        return { event: 'hold_confirm', durationMs, confidence };
      }
      return { event: 'holding' };
    }

    this.holdStartedUs = null;
    this.holdStartMean = null;
    this.progress = 0;
    return null;
  }
}
