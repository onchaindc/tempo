// BreathBoard — SmartSpectra metrics adapter.
//
// INTEGRATION SEAM (the only place SDK data-shape assumptions live):
// The SDK emits ('metrics', buf, tsUs); decodeMetrics(buf) turns the buffer
// into a JS object. The documented SDK features include a real-time breathing
// waveform, breathing rate, and talking detection, but the exact decoded key
// layout can change between SDK versions. This module extracts, tolerantly,
// in priority order. If a future SDK version renames fields, fix it HERE and
// nowhere else.
//
//   extractBreathing(decoded, tsUs) -> { samples: [{tUs, value}], rate, talking }

function pickArray(obj, keys) {
  for (const k of keys) {
    if (obj && Array.isArray(obj[k]) && obj[k].length) return obj[k];
  }
  return null;
}

function pickNumber(obj, keys) {
  for (const k of keys) {
    const v = obj && typeof obj[k] === 'number' ? obj[k] : null;
    if (v !== null && Number.isFinite(v)) return v;
  }
  return null;
}

function findBreathingObject(decoded) {
  // Common layouts: decoded.breathing, decoded.breath, decoded.respiration,
  // or a metrics bag: decoded.metrics.breathing / decoded.outputs.breathing.
  const bags = [decoded, decoded && decoded.metrics, decoded && decoded.outputs];
  for (const bag of bags) {
    const direct = pickArray(bag, ['breathing_waveform', 'breathingWaveform', 'breathing', 'breath', 'respiration', 'resp']);
    if (direct) return { array: direct, bag };
  }
  return null;
}

export function extractBreathing(decoded, tsUs) {
  const found = findBreathingObject(decoded);
  if (!found) return { samples: [], rate: null, talking: null };

  let raw = found.array;
  let bag = found.bag;

  // The waveform may be nested (e.g. breathing: { waveform: [...] }).
  if (raw.length && typeof raw[0] === 'object') {
    const nested = pickArray(raw[0], ['waveform', 'samples', 'values', 'data', 'y']);
    if (nested) raw = nested;
  }

  // Values may be numbers or { value | y | amplitude, tUs | ts | timestamp }.
  const samples = [];
  let prevT = null;
  for (const item of raw) {
    if (typeof item === 'number') {
      samples.push({ tUs: tsUs, value: item });
      continue;
    }
    if (item && typeof item === 'object') {
      const value = pickNumber(item, ['value', 'y', 'amplitude', 'flow', 'level']);
      const t = pickNumber(item, ['tUs', 'ts', 'timestamp', 't', 'timeUs', 'time_us']);
      if (value !== null) samples.push({ tUs: t !== null ? t : tsUs, value });
    }
  }
  // Number-array waveforms arrive as a block; spread them across the elapsed
  // interval ending at tsUs so the detector sees a realistic sample clock.
  if (samples.length > 1 && samples.every((s) => s.tUs === tsUs)) {
    const rateHz = 20; // breathing waveform is roughly 15-30 Hz in real-time SDKs
    const spanUs = 1e6 / rateHz * (samples.length - 1);
    let t0 = tsUs - spanUs;
    if (prevT) t0 = Math.max(t0, prevT);
    const stepUs = spanUs / (samples.length - 1);
    samples.forEach((s, i) => { s.tUs = Math.round(t0 + i * stepUs); });
  }

  const rate = pickNumber(bag, ['breathing_rate', 'breathingRate', 'resp_rate', 'respirationRate', 'bpm']);
  const talking = pickNumber(bag, ['talking', 'talk_score', 'talkScore', 'speaking']);
  return { samples, rate, talking: talking === null ? null : talking > 0.5 };
}
