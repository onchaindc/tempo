// Tempo — HUD: live waveform, breath bar, SDK quality line, event log.
export class Hud {
  constructor() {
    this.wave = document.getElementById('wave-live');
    this.wctx = this.wave.getContext('2d');
    this.calib = document.getElementById('wave-calib');
    this.cctx = this.calib ? this.calib.getContext('2d') : null;
    this.bar = document.getElementById('breath-bar');
    this.statusLine = document.getElementById('status-line');
    this.validationEl = document.getElementById('sdk-validation');
    this.logEl = document.getElementById('event-log');
    this.wpmEl = document.getElementById('m-wpm');
    this.selEl = document.getElementById('m-selects');
    this.holdsEl = document.getElementById('m-holds');
    this.qcEl = document.getElementById('m-sdk-qc');
    this.samples = []; // ring: { tUs, value }
    this.maxSamples = 240;
  }

  pushSample(s) {
    this.samples.push(s);
    if (this.samples.length > this.maxSamples) this.samples.shift();
    this.drawWave(this.wctx, this.wave, this.samples);
  }

  /** Draw the calibration window onto the calibration canvas. */
  drawCalibration(samples) {
    if (this.cctx) this.drawWave(this.cctx, this.calib, samples);
  }

  drawWave(ctx, canvas, samples) {
    if (!ctx || samples.length < 2) return;
    const w = canvas.width, h = canvas.height;
    ctx.clearRect(0, 0, w, h);
    let min = Infinity, max = -Infinity;
    for (const s of samples) {
      if (s.value < min) min = s.value;
      if (s.value > max) max = s.value;
    }
    if (max - min < 1e-6) { min -= 0.5; max += 0.5; }
    const pad = 12;
    ctx.strokeStyle = '#4ade80';
    ctx.lineWidth = 2;
    ctx.beginPath();
    samples.forEach((s, i) => {
      const x = pad + (i / (samples.length - 1)) * (w - 2 * pad);
      const y = h - pad - ((s.value - min) / (max - min)) * (h - 2 * pad);
      if (i === 0) ctx.moveTo(x, y); else ctx.lineTo(x, y);
    });
    ctx.stroke();
    ctx.fillStyle = '#8b93a1';
    ctx.font = '11px system-ui';
    ctx.fillText('breathing waveform (last ~8s)', pad, h - 2);
  }

  setProgress(p) {
    this.bar.style.height = `${Math.round(p * 100)}%`;
  }

  setStatus(text) { this.statusLine.textContent = text; }

  validation(code, hint) {
    const c = code === null || code === undefined || code === 0 ? 'ok' : String(code);
    this.validationEl.style.color = '';
    this.validationEl.textContent = `SDK validation: ${c}${hint ? ' — ' + hint : ''}`;
    this.qcEl.textContent = c === 'ok' ? 'ok' : String(c);
    this.qcEl.style.color = c === 'ok' ? 'var(--accent)' : 'var(--danger)';
  }

  processing(status) {
    if (status !== undefined && status !== null) this.qcEl.title = `processing status: ${status}`;
  }

  error(message) {
    this.validationEl.textContent = `SDK error: ${message}`;
    this.validationEl.style.color = 'var(--danger)';
    this.qcEl.textContent = 'err';
    this.qcEl.style.color = 'var(--danger)';
  }

  updateCards(metrics) {
    this.wpmEl.textContent = metrics.wpm().toFixed(1);
    this.selEl.textContent = metrics.selections;
    this.holdsEl.textContent = metrics.holds;
  }

  logLine(text) {
    const div = document.createElement('div');
    div.textContent = text;
    this.logEl.prepend(div);
    while (this.logEl.childElementCount > 40) this.logEl.lastChild.remove();
  }
}
