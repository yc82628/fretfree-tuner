// The Songwriting screen: the notes and chords you play, the key they suggest, and a way to
// overrule it. It suggests and explains; the player decides.

import { chromaWindow, soundingNotes } from './chroma.js';
import { SongListener } from './songlistener.js';
import { ChordPanel } from './chordpanel.js';
import { ALL_KEYS, isInKey, keyId, keyName, makeKey, mod12, prettyName, relativeKey, scaleNotes, SCALES } from './theory.js';
import { midiToName } from './notes.js';

const SLICE_MS = 100;          // look for chords ten times a second
const KEY_HOLD_MS = 1000;      // a new answer must last this long before the screen changes
const SHOWN = 16;              // most recent notes and chords on screen
const $ = (id) => document.getElementById(id);
const title = (key) => prettyName(keyName(key));

const LEAD = { clear: 'Sounds like', maybe: 'Maybe', unsure: 'Hard to tell, but closest to' };

export class SongwritingScreen {
  /** @param {{ a4: () => number, guitarShapes: () => boolean }} settings  `guitarShapes`: guitar in standard tuning? */
  constructor({ a4, guitarShapes }) {
    this.a4 = a4;
    this.panel = new ChordPanel({ shapes: guitarShapes });
    this.chosen = null;        // a key picked by hand, which beats whatever is heard
    this.listening = false;
    this.analyser = null;
    this.reset();

    $('songReset').addEventListener('click', () => this.reset());
    $('songChange').addEventListener('click', () => { this.#renderPicker(); $('keySheet').showModal(); });
    $('songRelative').addEventListener('click', () => this.choose(relativeKey(this.shown)));
    $('keyList').addEventListener('click', (e) => {
      const b = e.target.closest('[data-key]');
      if (!b) return;
      this.choose(ALL_KEYS.find((k) => keyId(k) === b.dataset.key) || null);
      $('keySheet').close();
    });
  }

  reset() {
    this.listener = new SongListener({ a4: this.a4() });
    this.chosen = null;
    this.lastSlice = 0;
    this.found = this.listener.key();
    this.rival = null;
    this.message = '';
    this.render();
  }

  /** Pick a key by hand; null goes back to the one that's heard. */
  choose(key) {
    this.chosen = key;
    this.render();
  }

  /** The microphone (or a test sound) started. */
  attach(node) {
    const ac = node.context;
    this.analyser = ac.createAnalyser();
    this.analyser.fftSize = chromaWindow(ac.sampleRate);
    this.slice = new Float32Array(this.analyser.fftSize);
    node.connect(this.analyser);
    this.listening = true;
    this.message = '';
    // Keep the song so far, unless the reference pitch was changed in between
    if (this.listener.a4 !== this.a4()) this.listener = new SongListener({ a4: this.a4() });
    this.render();
  }

  detach() {
    this.analyser?.disconnect();
    this.analyser = null;
    this.listening = false;
    this.render();
  }

  /** Why listening couldn't start. */
  fail(message) { this.message = message; this.render(); }

  /** One reading from the tuner's microphone loop, ~60 a second. `loud` = louder than the room. */
  hear({ freq, onset, rms, loud, t }) {
    this.listener.pitch(freq, t, onset, loud ? rms : 0);
    if (t - this.lastSlice < SLICE_MS) return;
    this.lastSlice = t;
    let sound = null;
    if (loud) {
      this.analyser.getFloatTimeDomainData(this.slice);
      sound = soundingNotes(this.slice, this.analyser.context.sampleRate, { a4: this.a4() });
    }
    this.listener.sound(sound, t);
    this.#hearKey(t);
    this.render();
  }

  /** Update the best guess, but don't jump to another key (and other chords) on one stray strum. */
  #hearKey(t) {
    const found = this.listener.key();
    const id = found.best && keyId(found.best.key), was = this.found.best && keyId(this.found.best.key);
    if (!was || id === was) { this.found = found; this.rival = null; return; }
    if (this.rival?.id !== id) this.rival = { id, since: t };
    if (t - this.rival.since >= KEY_HOLD_MS) { this.found = found; this.rival = null; }
  }

  /** The key everything on screen is about: the player's choice, else the best guess. */
  get shown() { return this.chosen || this.found.best?.key || null; }

  /** "F♯" or "G♭", whichever suits the key. */
  #noteName(pc) {
    const key = this.shown;
    if (key) {
      const step = SCALES[key.mode].findIndex((iv) => mod12(key.tonic + iv) === pc);
      if (step >= 0) return prettyName(scaleNotes(key)[step]);
    }
    const flats = !!key && scaleNotes(key).some((n) => n.includes('b'));
    return prettyName(midiToName(60 + pc, flats).letter);
  }

  render() {
    const key = this.shown, { played } = this.listener;

    // Redraw a part only when it changes, so nothing flickers and screen readers stay quiet
    const put = (id, html) => { const el = $(id); if (el.dataset.was !== html) { el.innerHTML = html; el.dataset.was = html; return true; } return false; };

    const hint = this.message || (this.listening
      ? (played.length ? 'Listening…' : 'Listening… strum some chords or play a riff')
      : played.length ? 'Paused. Tap the mic to carry on' : 'Tap the mic, then strum some chords or play a riff');
    put('songStatus', hint);
    $('songStatus').classList.toggle('err', !!this.message);

    const chips = played.slice(-SHOWN).map((p) => {
      const notes = p.pcs.map((pc) => {
        const out = key && !isInKey(key, pc);
        return `<span class="${out ? 'outside' : ''}"${out ? ` title="Outside ${title(key)}"` : ''}>${this.#noteName(pc)}</span>`;
      }).join('');
      return `<li class="played${p.pcs.length > 1 ? ' chord' : ''}">${notes}</li>`;
    }).join('');
    if (put('songNotes', chips)) $('songNotes').scrollLeft = $('songNotes').scrollWidth;
    $('songNotes').hidden = !played.length;
    const outside = key && played.slice(-SHOWN).some((p) => p.pcs.some((pc) => !isInKey(key, pc)));
    $('songOutside').hidden = !outside;

    $('songKey').classList.toggle('empty', !key);
    if (key) {
      const rel = relativeKey(key);
      put('songLead', this.chosen ? 'You chose' : LEAD[this.found.confidence]);
      put('songKeyName', title(key));
      put('songRelative', `or ${title(rel)} <small>(same notes)</small>`);
      put('songScale', scaleNotes(key).map((n, i) => `<li class="${i === 0 ? 'home' : ''}">${prettyName(n)}</li>`).join(''));
      put('songWhy', this.chosen
        ? (this.found.best && keyId(this.found.best.key) !== keyId(key) ? `Your playing sounded more like ${title(this.found.best.key)}.` : 'These are the notes of this key.')
        : `Most of what you played fits these notes. ${prettyName(key.tonicName)} is home, where the music feels finished.`);
    } else {
      put('songLead', 'Key');
      put('songKeyName', '–');
      const n = this.found.distinct;
      put('songWhy', n ? `Keep playing. Heard ${n} different note${n === 1 ? '' : 's'} so far; five is usually enough.`
        : 'Play for a few seconds and the likely key shows up here.');
    }
    $('songRelative').hidden = $('songScale').hidden = !key;
    $('songReset').disabled = !played.length && !this.chosen;
    this.panel.show(key);
  }

  #renderPicker() {
    const now = this.shown && keyId(this.shown);
    const group = (mode) => ALL_KEYS.filter((k) => k.mode === mode).map((k) =>
      `<button type="button" data-key="${keyId(k)}" aria-pressed="${!!this.chosen && keyId(k) === now}">${prettyName(k.tonicName)}</button>`).join('');
    const best = this.found.best && makeKey(this.found.best.key.tonic, this.found.best.key.mode);
    $('keyList').innerHTML =
      `<button type="button" class="key-auto" data-key="auto" aria-pressed="${!this.chosen}">Work it out from my playing${best ? ` <small>${title(best)}</small>` : ''}</button>
      <h3>Major <small>often brighter</small></h3><div class="key-grid">${group('major')}</div>
      <h3>Minor <small>often darker</small></h3><div class="key-grid">${group('minor')}</div>`;
  }
}
