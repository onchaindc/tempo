// BreathBoard — session metrics + event log (pure, dependency-free).
// WPM, selections, holds, and a timestamped event log exportable as JSON.
export class Metrics {
  constructor() {
    this.reset();
  }

  reset() {
    this.startedAt = Date.now();
    this.holds = 0;
    this.selections = 0;
    this.words = 0;
    this.chars = 0;
    this.sentences = 0;
    this.events = [];
  }

  log(type, detail = '') {
    this.events.push({ t: new Date().toISOString(), type, detail });
    if (this.events.length > 2000) this.events.shift();
  }

  holdConfirmed(durationMs, confidence) {
    this.holds += 1;
    this.log('hold_confirm', `duration=${durationMs.toFixed(0)}ms confidence=${confidence.toFixed(2)}`);
  }

  selection(kind, value) {
    this.selections += 1;
    if (kind === 'word') this.words += value.trim().split(/\s+/).length;
    if (kind === 'char') this.chars += 1;
    this.log('selection', `${kind}:${value}`);
  }

  sentenceSent(message) {
    this.sentences += 1;
    const words = message.trim() ? message.trim().split(/\s+/).length : 0;
    this.words += words;
    this.log('sent', message);
    return { words };
  }

  wpm() {
    const minutes = Math.max(0.1, (Date.now() - this.startedAt) / 60000);
    return this.words / minutes;
  }

  summary() {
    return {
      startedAt: new Date(this.startedAt).toISOString(),
      durationMs: Date.now() - this.startedAt,
      holds: this.holds,
      selections: this.selections,
      words: this.words,
      chars: this.chars,
      sentences: this.sentences,
      wpm: Number(this.wpm().toFixed(2)),
      events: this.events,
    };
  }

  exportJson() {
    const blob = new Blob([JSON.stringify(this.summary(), null, 2)], { type: 'application/json' });
    const a = document.createElement('a');
    a.href = URL.createObjectURL(blob);
    a.download = `breathboard-session-${Date.now()}.json`;
    a.click();
    URL.revokeObjectURL(a.href);
  }
}
