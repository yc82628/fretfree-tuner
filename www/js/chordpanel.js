// "Chords that fit" on the Songwriting screen: the chords of a key, how to finger the one you
// tap, and where songs often go from there. Ideas only: tapping never adds anything to a song.

import { chordsInKey, keyId, keyName, nextChords, prettyName } from './theory.js';
import { barres, describeShape, firstFret, shapesFor } from './chordshapes.js';

const $ = (id) => document.getElementById(id);
const QUALITY = { major: 'major', minor: 'minor', dim: 'diminished' };
const same = (a, b) => a.pcs[0] === b.pcs[0] && a.quality === b.quality;

export class ChordPanel {
  /** @param {{ shapes: () => boolean }} options  `shapes`: do guitar finger shapes apply right now? */
  constructor({ shapes }) {
    this.shapes = shapes;
    this.key = null;
    this.chord = null;         // the chord being looked at
    this.easier = false;
    this.drawn = '';

    $('chordRow').addEventListener('click', (e) => this.#tap(e, true));
    $('chordDetail').addEventListener('click', (e) => {
      if (e.target.closest('#easierBtn')) { this.easier = !this.easier; this.render(); $('easierBtn')?.focus(); return; }
      this.#tap(e, false);
    });
  }

  #tap(e, toggle) {
    const b = e.target.closest('[data-numeral]');
    if (!b) return;
    const chord = chordsInKey(this.key).find((c) => c.numeral === b.dataset.numeral);
    this.chord = toggle && this.chord && same(this.chord, chord) ? null : chord;
    this.render();
    if (!toggle) $('chordRow').querySelector('[aria-pressed="true"]')?.focus();
  }

  /** Show the chords of `key`, or nothing (null). */
  show(key) {
    if (key && this.key && keyId(key) === keyId(this.key) && this.drawn.startsWith(String(this.shapes()))) return;
    // Keep looking at the same chord when the key changes, if it belongs to the new key too
    this.chord = (key && this.chord && chordsInKey(key).find((c) => same(c, this.chord))) || null;
    this.key = key;
    this.render();
  }

  render() {
    $('chords').hidden = !this.key;
    this.drawn = `${this.shapes()}`;
    if (!this.key) { $('chordRow').innerHTML = $('chordDetail').innerHTML = ''; return; }
    $('chordsTitle').textContent = `Chords that fit ${prettyName(keyName(this.key))}`;
    $('chordRow').innerHTML = chordsInKey(this.key).map((c) =>
      `<button type="button" data-numeral="${c.numeral}" class="${c.borrowed ? 'borrowed' : ''}" aria-pressed="${!!this.chosen(c)}">
        <span class="chord-name">${chordName(c)}</span><span class="chord-numeral">${c.numeral}</span></button>`).join('');
    $('chordHint').hidden = !!this.chord;
    $('chordDetail').hidden = !this.chord;
    if (this.chord) $('chordDetail').innerHTML = this.#detail(this.chord);
  }

  chosen(c) { return this.chord && same(this.chord, c); }

  #detail(chord) {
    const full = `${prettyName(chord.root)} ${QUALITY[chord.quality]}`;
    const shapes = this.shapes() ? shapesFor(chord.pcs[0], chord.quality) : [];
    const shape = shapes[this.easier && shapes[1] ? 1 : 0];
    const next = nextChords(this.key, chord.numeral).map(({ chord: c, reason }) =>
      `<li><button type="button" data-numeral="${c.numeral}">${chordName(c)}</button><span>${reason}</span></li>`).join('');
    return `
      <div class="chord-about">
        ${shape ? diagram(shape, full) : ''}
        <div>
          <h3>${full}</h3>
          <p>Notes: <b>${chord.notes.map(prettyName).join(' ')}</b></p>
          ${chord.borrowed ? '<p>Just outside the plain scale. Minor songs often borrow it because it pulls home harder.</p>' : ''}
          ${shapes.length > 1 ? `<button type="button" id="easierBtn" class="secondary" aria-pressed="${this.easier}">${this.easier ? 'Show the full shape' : 'Show an easier shape'}</button>` : ''}
          ${shape ? '' : '<p>Finger shapes are for a guitar in standard tuning.</p>'}
        </div>
      </div>
      <h3>From ${chordName(chord)}, songs often go to</h3>
      <ul class="chord-next">${next}</ul>
      <p class="chord-free">Habits, not rules. If something else sounds right to you, it is.</p>`;
  }
}

/** "F♯m", and "B°" for a diminished chord. */
const chordName = (c) => prettyName(c.root) + { major: '', minor: 'm', dim: '°' }[c.quality];

/** A chord diagram: strings run down, the low E on the left; numbers say which finger. */
function diagram(shape, name) {
  const first = firstFret(shape), x = (s) => 26 + s * 20, y = (f) => 26 + (f - first + 0.5) * 26;
  const lines = [0, 1, 2, 3, 4].map((f) => `<line x1="26" x2="126" y1="${26 + f * 26}" y2="${26 + f * 26}" class="${f === 0 && first === 1 ? 'nut' : ''}"/>`).join('')
    + [0, 1, 2, 3, 4, 5].map((s) => `<line x1="${x(s)}" x2="${x(s)}" y1="26" y2="130"/>`).join('');
  const bars = barres(shape).map((b) => `<rect class="dot" x="${x(b.from) - 9}" y="${y(b.fret) - 9}" width="${x(b.to) - x(b.from) + 18}" height="18" rx="9"/>
    <text class="finger" x="${x(b.from)}" y="${y(b.fret) + 4}">${b.finger}</text>`).join('');
  const barred = new Set(barres(shape).map((b) => b.finger));
  const marks = shape.frets.map((f, s) => {
    if (f === null) return `<text class="mark" x="${x(s)}" y="17">×</text>`;
    if (f === 0) return `<circle class="open" cx="${x(s)}" cy="12" r="5"/>`;
    if (barred.has(shape.fingers[s])) return '';
    return `<circle class="dot" cx="${x(s)}" cy="${y(f)}" r="9"/><text class="finger" x="${x(s)}" y="${y(f) + 4}">${shape.fingers[s]}</text>`;
  }).join('');
  return `<svg class="chord-diagram" viewBox="0 0 140 136" role="img" aria-label="${name}: ${describeShape(shape)}">
    ${lines}${first > 1 ? `<text class="fret-no" x="13" y="${y(first) + 4}">${first}</text>` : ''}${bars}${marks}</svg>`;
}
