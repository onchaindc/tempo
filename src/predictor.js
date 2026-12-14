// Tempo — word prediction (pure, dependency-free, harness-testable).
// Uses a frequency-ranked English word list. Suggestions = prefix matches in
// frequency order. Cheap, deterministic, and it is what lifts a breath scanner
// from ~1-2 WPM to a sentence-per-minute demo.
import { WORDS, STARTERS } from './words.js';

const RANK = new Map(WORDS.map((w, i) => [w, i])); // first occurrence wins
// WORDS contains a few accidental duplicates; dedupe so suggestions never repeat.
const INDEX = [...RANK.keys()].map((w) => ({ w, i: RANK.get(w) }));

/** Returns up to n suggested words for the current fragment. */
export function suggest(fragment, n = 4) {
  const frag = (fragment || '').toLowerCase().replace(/[^a-z' ]/g, '').trim();
  if (!frag) return STARTERS.slice(0, n);
  const out = [];
  for (const { w } of INDEX) {
    if (w.startsWith(frag)) out.push(w);
    if (out.length >= n * 6) break; // small overscan, then sort
  }
  // Prefer shorter completions within the same frequency band.
  out.sort((a, b) => (a.length - b.length) || (RANK.get(a) - RANK.get(b)));
  return out.slice(0, n);
}

/** If the fragment is empty, the curated starter chips. */
export function starters(k = 4) {
  return STARTERS.slice(0, k);
}
