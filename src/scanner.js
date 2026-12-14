// BreathBoard — auto-scanning keyboard (renderer DOM + engine).
//
// Row-column scanning: the highlight cycles rows on a timer; a confirmed
// breath hold selects the row, then columns cycle; a second hold commits the
// cell. Row 0 is word-prediction chips + SEND (highest communication value
// first). No cancel key needed in v1: cycling returns, and wrong-row costs one
// extra pass — honest tradeoff, documented in the README.
import { suggest } from './predictor.js';

export const LETTER_ROWS = [
  ['Q', 'W', 'E', 'R', 'T', 'Y'],
  ['U', 'I', 'O', 'P', '-', 'DEL'],
  ['A', 'S', 'D', 'F', 'G', 'H'],
  ['J', 'K', 'L', ',', '.', "'"],
  ['Z', 'X', 'C', 'V', 'B', 'N'],
  ['M', '?', '!', 'DEL', 'SPACE', 'SEND'],
];

export class Scanner {
  constructor(rootEl, { onCommit, scanMs = 900, wordsEnabled = true }) {
    this.root = rootEl;
    this.onCommit = onCommit; // (value, kind) kind: 'char' | 'word' | 'space' | 'del' | 'send'
    this.scanMs = scanMs;
    this.wordsEnabled = wordsEnabled;
    this.sentence = '';
    this.fragment = '';
    this.rowIdx = 0;
    this.colIdx = -1; // -1 = row phase
    this.timer = null;
    this.enabled = false;
    this.selections = 0;
    this.buildDom();
  }

  buildDom() {
    this.rows = [];
    for (let r = 0; r < LETTER_ROWS.length; r++) {
      const rowEl = document.createElement('div');
      rowEl.className = 'grid-row';
      const cells = LETTER_ROWS[r].map((label) => {
        const el = document.createElement('div');
        el.className = 'cell' + (['DEL', 'SPACE', 'SEND'].includes(label) ? ' action' : '');
        el.textContent = label === 'DEL' ? '\u232B' : label === 'SPACE' ? '\u2423' : label;
        rowEl.appendChild(el);
        return { label, el };
      });
      this.root.appendChild(rowEl);
      this.rows.push(cells);
    }
    // Row 0: word chips + SEND, built on top.
    const rowEl = document.createElement('div');
    rowEl.className = 'grid-row';
    rowEl.style.gridTemplateColumns = 'repeat(5, 1fr)';
    this.wordCells = [];
    for (let i = 0; i < 4; i++) {
      const el = document.createElement('div');
      el.className = 'cell word';
      rowEl.appendChild(el);
      this.wordCells.push({ label: '', el });
    }
    const sendEl = document.createElement('div');
    sendEl.className = 'cell action';
    sendEl.textContent = 'SEND';
    rowEl.appendChild(sendEl);
    this.root.prepend(rowEl);
    this.rows.unshift([...this.wordCells, { label: 'SEND', el: sendEl }]);
    this.refreshWords();
  }

  setWordsEnabled(v) {
    this.wordsEnabled = v;
    this.rows[0].forEach((c) => { c.el.style.visibility = v ? 'visible' : 'hidden'; });
    if (!v) this.rows[0][4].el.style.visibility = 'visible'; // keep SEND
    this.refreshWords();
  }

  refreshWords() {
    const sugg = this.wordsEnabled
      ? suggest(this.fragment, 4)
      : ['', '', '', ''];
    this.wordCells.forEach((c, i) => {
      c.label = sugg[i] || '';
      c.el.textContent = c.label;
      c.el.style.visibility = this.wordsEnabled ? 'visible' : 'hidden';
    });
    this.rows[0][4].el.style.visibility = 'visible'; // SEND always
  }

  sentenceText() { return this.sentence; }

  currentFragment() { return this.fragment; }

  start() {
    this.enabled = true;
    if (!this.timer) this.timer = setInterval(() => this.step(), this.scanMs);
    this.highlight();
  }

  setScanMs(ms) {
    this.scanMs = ms;
    if (this.timer) { clearInterval(this.timer); this.timer = setInterval(() => this.step(), this.scanMs); }
  }

  stop() {
    this.enabled = false;
    if (this.timer) { clearInterval(this.timer); this.timer = null; }
    this.clearHighlight();
  }

  step() {
    if (!this.enabled) return;
    if (this.colIdx === -1) {
      this.rowIdx = (this.rowIdx + 1) % this.rows.length;
      this.highlight();
    } else {
      const cells = this.rows[this.rowIdx];
      const visible = cells.filter((c) => c.el.style.visibility !== 'hidden');
      this.colIdx = (this.colIdx + 1) % visible.length;
      this.highlightCells(visible);
    }
  }

  /** A confirmed breath hold: select current row, or commit current cell. */
  select() {
    if (!this.enabled) return;
    if (this.colIdx === -1) {
      // enter column phase for this row
      const cells = this.rows[this.rowIdx];
      const visible = cells.filter((c) => c.el.style.visibility !== 'hidden');
      this.colVisible = visible;
      this.colIdx = 0;
      this.highlightCells(this.colVisible);
    } else {
      const cell = this.colVisible[this.colIdx];
      this.commit(cell.label, cell.el);
      this.colIdx = -1;
      this.selections += 1;
      this.highlight();
    }
  }

  commit(label, cellEl) {
    if (label === 'SEND') {
      this.onCommit('send', 'send');
      return;
    }
    if (label === 'DEL') {
      if (this.fragment) {
        this.fragment = this.fragment.slice(0, -1);
      } else {
        this.sentence = this.sentence.slice(0, -1);
        while (this.sentence.endsWith(' ')) this.sentence = this.sentence.slice(0, -1);
      }
      this.onCommit('del', 'del');
    } else if (label === 'SPACE') {
      this.sentence += ' ';
      this.fragment = '';
      this.onCommit(' ', 'space');
    } else {
      const isWordChip = this.wordCells.some((c) => c.el === cellEl);
      // Word chip commits the whole word + a space (biggest speed win).
      if (isWordChip && label) {
        this.sentence += (this.sentence && !this.sentence.endsWith(' ') ? ' ' : '') + label + ' ';
        this.fragment = '';
        this.onCommit(label, 'word');
      } else {
        this.sentence += label;
        this.fragment += label;
        this.onCommit(label, 'char');
      }
    }
    this.refreshWords();
    this.render();
  }

  render() {
    if (this.renderTarget) this.renderTarget.textContent = this.sentence + this.fragment;
  }

  bindSentence(el) { this.renderTarget = el; this.render(); }

  highlight() {
    this.clearHighlight();
    this.rows[this.rowIdx].forEach((c) => {
      if (c.el.style.visibility !== 'hidden') c.el.classList.add('scan-row');
    });
  }

  highlightCells(visible) {
    this.clearHighlight();
    visible.forEach((c, i) => {
      if (i === this.colIdx) c.el.classList.add('scan-cell');
      else c.el.classList.add('scan-row');
    });
  }

  clearHighlight() {
    this.root.querySelectorAll('.cell').forEach((el) => el.classList.remove('scan-row', 'scan-cell'));
  }

  reset() {
    this.sentence = '';
    this.fragment = '';
    this.rowIdx = 0;
    this.colIdx = -1;
    this.selections = 0;
    this.refreshWords();
    this.render();
    this.highlight();
  }
}
