/* shado-chip — song model, scales, demo tunes and the share-link codec.
 *
 * Pure logic: no DOM, no audio. Loads as a classic <script> in the browser
 * (window.Chip) and as a CommonJS module in Node (for the tests).
 *
 * A song is two bars (A and B) of 16 steps each:
 *
 *   {
 *     name, author,
 *     bpm,            40..240
 *     swing,          0..30  (% of a step that odd steps are delayed)
 *     key,            0..11  (C, C#, D ... B) — transposes every note track
 *     scale,          'major' | 'minor' | 'penta' | 'minpenta'
 *     loop,           'A' | 'B' | 'AB' — which bars play
 *     tracks: {
 *       lead, harm, bass: { wave, vol, len, oct, mute, bars: [[row|EMPTY x16], [..]] },
 *       drums:            { vol, mute, bars: [{kick, snare, hat, open: [0|1 x16]}, {..}] }
 *     }
 *   }
 *
 * A note is a row index into the scale grid (0 is the lowest row), or -1 for
 * "nothing here". Rows are scale degrees, so every melody stays in key.
 */
(function (root, factory) {
  var api = factory();
  root.Chip = api;
  if (typeof module === 'object' && module.exports) module.exports = api;
})(typeof globalThis !== 'undefined' ? globalThis : this, function () {
  'use strict';

  var STEPS = 16;
  var BARS = 2;
  var EMPTY = -1;
  var NOTE_NAMES = ['C', 'C#', 'D', 'D#', 'E', 'F', 'F#', 'G', 'G#', 'A', 'A#', 'B'];

  var SCALES = {
    major:    { label: 'major',       steps: [0, 2, 4, 5, 7, 9, 11], chord: [0, 2, 4] },
    minor:    { label: 'minor',       steps: [0, 2, 3, 5, 7, 8, 10], chord: [0, 2, 4] },
    penta:    { label: 'major penta', steps: [0, 2, 4, 7, 9],       chord: [0, 2, 4] },
    minpenta: { label: 'minor penta', steps: [0, 3, 5, 7, 10],      chord: [0, 1, 3] }
  };
  var SCALE_IDS = Object.keys(SCALES);

  var NOTE_TRACKS = ['lead', 'harm', 'bass'];
  var DRUM_ROWS = ['kick', 'snare', 'hat', 'open'];
  var DRUM_LABELS = { kick: 'KICK', snare: 'SNARE', hat: 'HAT', open: 'OPEN' };
  var LOOPS = ['A', 'B', 'AB'];
  var LENGTHS = [1, 2, 4, 8];

  /* base = MIDI note of row 0 when key = 0 and oct = 0 */
  var TRACKS = {
    lead:  { label: 'lead',    octaves: 2, base: 60, waves: ['pulse25', 'pulse12', 'pulse50', 'saw'] },
    harm:  { label: 'harmony', octaves: 2, base: 48, waves: ['pulse12', 'pulse25', 'pulse50', 'saw'] },
    bass:  { label: 'bass',    octaves: 1, base: 36, waves: ['pulse50', 'tri', 'pulse25'] },
    drums: { label: 'drums' }
  };
  var WAVE_LABELS = {
    pulse12: 'pulse 12.5%', pulse25: 'pulse 25%', pulse50: 'pulse 50%', saw: 'saw', tri: 'triangle'
  };

  var LIMITS = { bpmMin: 40, bpmMax: 240, swingMax: 30, volMax: 100, textMax: 40, octMin: -1, octMax: 1 };

  /* ---------- pitch helpers ---------- */

  function rowsFor(song, track) {
    return SCALES[song.scale].steps.length * TRACKS[track].octaves + 1;
  }

  function midiFor(song, track, row) {
    var tr = song.tracks[track], steps = SCALES[song.scale].steps, n = steps.length;
    var oct = Math.floor(row / n), deg = row - oct * n;
    return TRACKS[track].base + 12 * (tr.oct + oct) + song.key + steps[deg];
  }

  function freqFor(song, track, row) {
    return 440 * Math.pow(2, (midiFor(song, track, row) - 69) / 12);
  }

  function noteName(midi) {
    return NOTE_NAMES[((midi % 12) + 12) % 12] + (Math.floor(midi / 12) - 1);
  }

  function rowLabel(song, track, row) {
    return noteName(midiFor(song, track, row));
  }

  /* ---------- construction ---------- */

  function emptyNoteBar() {
    var a = [];
    for (var i = 0; i < STEPS; i++) a.push(EMPTY);
    return a;
  }

  function emptyDrumBar() {
    var b = {};
    DRUM_ROWS.forEach(function (r) {
      var a = [];
      for (var i = 0; i < STEPS; i++) a.push(0);
      b[r] = a;
    });
    return b;
  }

  function blank(name) {
    return {
      name: name || 'my tune',
      author: '',
      bpm: 120,
      swing: 0,
      key: 0,
      scale: 'major',
      loop: 'AB',
      tracks: {
        lead:  { wave: 'pulse25', vol: 55, len: 2, oct: 0, mute: false, bars: [emptyNoteBar(), emptyNoteBar()] },
        harm:  { wave: 'pulse12', vol: 30, len: 1, oct: 0, mute: false, bars: [emptyNoteBar(), emptyNoteBar()] },
        bass:  { wave: 'pulse50', vol: 80, len: 2, oct: 0, mute: false, bars: [emptyNoteBar(), emptyNoteBar()] },
        drums: { vol: 80, mute: false, bars: [emptyDrumBar(), emptyDrumBar()] }
      }
    };
  }

  function clone(song) {
    return JSON.parse(JSON.stringify(song));
  }

  function clampInt(v, lo, hi, dflt) {
    v = Math.round(Number(v));
    if (!isFinite(v)) return dflt;
    return Math.min(hi, Math.max(lo, v));
  }

  function cleanText(s, dflt) {
    s = typeof s === 'string' ? s.replace(/[\u0000-\u001f\u007f]/g, ' ').trim() : '';
    return s.slice(0, LIMITS.textMax) || dflt;
  }

  /* Turns anything (old saves, hand-edited JSON, decoded links) into a valid song. */
  function sanitize(raw) {
    var s = blank();
    if (!raw || typeof raw !== 'object') return s;
    s.name = cleanText(raw.name, s.name);
    s.author = cleanText(raw.author, '');
    s.bpm = clampInt(raw.bpm, LIMITS.bpmMin, LIMITS.bpmMax, s.bpm);
    s.swing = clampInt(raw.swing, 0, LIMITS.swingMax, 0);
    s.key = clampInt(raw.key, 0, 11, 0);
    s.scale = SCALES[raw.scale] ? raw.scale : 'major';
    s.loop = LOOPS.indexOf(raw.loop) >= 0 ? raw.loop : 'AB';

    var t = raw.tracks && typeof raw.tracks === 'object' ? raw.tracks : {};
    NOTE_TRACKS.forEach(function (name) {
      var def = TRACKS[name], src = t[name] && typeof t[name] === 'object' ? t[name] : {}, dst = s.tracks[name];
      if (def.waves.indexOf(src.wave) >= 0) dst.wave = src.wave;
      if (LENGTHS.indexOf(src.len) >= 0) dst.len = src.len;
      dst.vol = clampInt(src.vol, 0, LIMITS.volMax, dst.vol);
      dst.oct = clampInt(src.oct, LIMITS.octMin, LIMITS.octMax, 0);
      dst.mute = !!src.mute;
      var max = rowsFor(s, name) - 1;
      for (var b = 0; b < BARS; b++) {
        var bar = src.bars && src.bars[b];
        if (!Array.isArray(bar)) continue;
        for (var i = 0; i < STEPS; i++) {
          var v = bar[i];
          dst.bars[b][i] = (typeof v === 'number' && v >= 0 && v <= max && Math.floor(v) === v) ? v : EMPTY;
        }
      }
    });

    var d = t.drums && typeof t.drums === 'object' ? t.drums : {};
    s.tracks.drums.vol = clampInt(d.vol, 0, LIMITS.volMax, s.tracks.drums.vol);
    s.tracks.drums.mute = !!d.mute;
    for (var b = 0; b < BARS; b++) {
      var db = d.bars && d.bars[b];
      if (!db || typeof db !== 'object') continue;
      DRUM_ROWS.forEach(function (r) {
        var arr = db[r];
        if (!Array.isArray(arr)) return;
        for (var i = 0; i < STEPS; i++) s.tracks.drums.bars[b][r][i] = (arr[i] === 1 || arr[i] === true) ? 1 : 0;
      });
    }
    return s;
  }

  /* ---------- playback positions ---------- */

  function chainOf(song) {
    return song.loop === 'A' ? [0] : song.loop === 'B' ? [1] : [0, 1];
  }

  /* n counts steps since playback started; returns which bar and step that is. */
  function positionOf(song, n) {
    var chain = chainOf(song);
    return { bar: chain[n % chain.length], step: Math.floor(n / chain.length) % STEPS };
  }

  /* A note lasts until the next note in its track or `maxLen` steps, whichever comes first. */
  function noteLen(bar, step, maxLen) {
    var n = 1;
    while (n < maxLen && step + n < STEPS && bar[step + n] === EMPTY) n++;
    return n;
  }

  /* ---------- demo tunes (all original) ---------- */

  function notes(map) {
    var a = emptyNoteBar();
    Object.keys(map).forEach(function (k) { a[+k] = map[k]; });
    return a;
  }

  function hits(list) {
    var a = [];
    for (var i = 0; i < STEPS; i++) a.push(0);
    list.forEach(function (i) { a[i] = 1; });
    return a;
  }

  function drumBar(kick, snare, hat, open) {
    return { kick: hits(kick), snare: hits(snare), hat: hits(hat), open: hits(open) };
  }

  var EIGHTHS = [0, 2, 4, 6, 8, 10, 12, 14];

  function firstSteps() {
    var s = blank('First Steps');
    var L = s.tracks.lead, H = s.tracks.harm, B = s.tracks.bass, D = s.tracks.drums;
    L.len = 2; H.len = 1; B.len = 2;
    // bar A over C, bar B over G
    L.bars[0] = notes({ 0: 9, 2: 11, 4: 9, 6: 7, 8: 8, 10: 9, 12: 7 });
    L.bars[1] = notes({ 0: 8, 2: 11, 4: 8, 6: 6, 8: 5, 10: 6, 12: 8, 14: 4 });
    H.bars[0] = notes({ 0: 7, 2: 9, 4: 11, 6: 9, 8: 7, 10: 9, 12: 11, 14: 9 });
    H.bars[1] = notes({ 0: 6, 2: 8, 4: 11, 6: 8, 8: 6, 10: 8, 12: 11, 14: 8 });
    B.bars[0] = notes({ 0: 0, 2: 7, 4: 0, 6: 7, 8: 0, 10: 7, 12: 0, 14: 4 });
    B.bars[1] = notes({ 0: 4, 2: 6, 4: 4, 6: 6, 8: 4, 10: 6, 12: 4, 14: 6 });
    D.bars[0] = drumBar([0, 8, 10], [4, 12], EIGHTHS, [14]);
    D.bars[1] = drumBar([0, 8, 10], [4, 12], [0, 2, 4, 6, 8, 10, 12], [6, 14]);
    return s;
  }

  function midnightDrive() {
    var s = blank('Midnight Drive');
    s.bpm = 96; s.swing = 8; s.scale = 'minor';
    var L = s.tracks.lead, H = s.tracks.harm, B = s.tracks.bass, D = s.tracks.drums;
    L.len = 2; H.len = 4; B.len = 2;
    // bar A over C minor, bar B over Ab then G
    L.bars[0] = notes({ 0: 11, 3: 10, 4: 9, 6: 8, 8: 7, 11: 8, 12: 9, 14: 4 });
    L.bars[1] = notes({ 0: 12, 3: 11, 4: 10, 6: 9, 8: 8, 10: 6, 12: 4, 14: 6 });
    H.bars[0] = notes({ 0: 9, 4: 11, 8: 9, 12: 7 });
    H.bars[1] = notes({ 0: 5, 4: 7, 8: 4, 12: 6 });
    B.bars[0] = notes({ 0: 0, 3: 0, 6: 4, 8: 0, 11: 0, 14: 6 });
    B.bars[1] = notes({ 0: 5, 3: 5, 6: 2, 8: 4, 11: 4, 14: 1 });
    D.bars[0] = drumBar([0, 6, 8], [4, 12], EIGHTHS, [14]);
    D.bars[1] = drumBar([0, 6, 8, 10], [4, 12], EIGHTHS, [14]);
    return s;
  }

  function pixelPicnic() {
    var s = blank('Pixel Picnic');
    s.bpm = 140; s.key = 7; s.scale = 'penta';
    var L = s.tracks.lead, H = s.tracks.harm, B = s.tracks.bass, D = s.tracks.drums;
    L.len = 2; L.oct = -1; H.len = 1; B.len = 1;
    // G major pentatonic: bar A over G, bar B over E minor
    L.bars[0] = notes({ 0: 5, 1: 7, 2: 8, 4: 9, 6: 8, 8: 7, 10: 6, 12: 5, 14: 6 });
    L.bars[1] = notes({ 0: 7, 2: 9, 4: 10, 6: 9, 8: 8, 10: 7, 12: 6, 14: 7 });
    H.bars[0] = notes({ 0: 0, 2: 2, 4: 3, 6: 2, 8: 0, 10: 2, 12: 3, 14: 2 });
    H.bars[1] = notes({ 0: 4, 2: 5, 4: 7, 6: 5, 8: 4, 10: 5, 12: 7, 14: 5 });
    B.bars[0] = notes({ 0: 0, 2: 5, 4: 0, 6: 5, 8: 0, 10: 5, 12: 3, 14: 3 });
    B.bars[1] = notes({ 0: 4, 2: 2, 4: 4, 6: 2, 8: 4, 10: 2, 12: 4, 14: 3 });
    D.bars[0] = drumBar([0, 8, 10], [4, 12], EIGHTHS, [14]);
    D.bars[1] = drumBar([0, 6, 8], [4, 12], EIGHTHS, [6, 14]);
    return s;
  }

  var DEMOS = [firstSteps, midnightDrive, pixelPicnic];
  var DEMO_NAMES = ['First Steps', 'Midnight Drive', 'Pixel Picnic'];

  function demo(i) {
    return DEMOS[i] ? DEMOS[i]() : blank();
  }

  /* ---------- random melody ---------- */

  /* Fills one bar of the lead with a random walk that leans on chord tones. */
  function randomLead(song, bar, rng) {
    rng = rng || Math.random;
    var rows = rowsFor(song, 'lead'), n = SCALES[song.scale].steps.length, chord = SCALES[song.scale].chord;
    var out = emptyNoteBar();

    function snap(r) {
      var base = Math.floor(r / n) * n, best = r, dist = 99;
      chord.forEach(function (c) {
        [c, c + n].forEach(function (x) {
          var cand = base + x, d = Math.abs(cand - r);
          if (cand >= 0 && cand < rows && d < dist) { dist = d; best = cand; }
        });
      });
      return best;
    }

    var row = snap(Math.floor(rows / 2)), last = -1;
    var moves = [-2, -1, -1, 1, 1, 2];
    for (var i = 0; i < STEPS; i++) {
      var strong = i % 4 === 0;
      var play = i === 0 ? true : strong ? rng() < 0.85 : (i % 2 === 0 ? rng() < 0.5 : rng() < 0.18);
      if (!play) continue;
      if (last >= 0) row += moves[Math.floor(rng() * moves.length)];
      row = Math.min(rows - 1, Math.max(0, row));
      if (strong || last < 0) row = snap(row);
      out[i] = row;
      last = i;
    }
    return out;
  }

  /* ---------- share-link codec ----------
   *
   * Layout (bytes), then base64url:
   *   0      version (1)
   *   1      bpm          2  key        3  scale index
   *   4      swing        5  loop index
   *   6..20  per note track: wave, len, oct+1, vol, mute
   *   21     drums vol    22 drums mute
   *   23     name bytes   24 author bytes
   *   25..   name, author (UTF-8)
   *   then   3 note tracks x 16 bytes (two steps per byte, 4 bits each, row+1; 0 = empty)
   *   then   2 bars x 4 drum rows x 2 bytes (16 bits, one per step)
   */
  var VERSION = 1;
  var HEAD = 25;
  var NOTE_BYTES = NOTE_TRACKS.length * BARS * STEPS / 2;   // 48
  var DRUM_BYTES = BARS * DRUM_ROWS.length * 2;             // 16
  var MIN_BYTES = HEAD + NOTE_BYTES + DRUM_BYTES;           // 89

  function utf8(s) {
    var enc = new TextEncoder(), out = [];
    for (var ch of s) {                       // by code point, so a cut never splits a character
      var b = enc.encode(ch);
      if (out.length + b.length > 255) break;
      for (var i = 0; i < b.length; i++) out.push(b[i]);
    }
    return out;
  }

  function toBytes(song) {
    var out = [VERSION, song.bpm, song.key, SCALE_IDS.indexOf(song.scale), song.swing, LOOPS.indexOf(song.loop)];
    NOTE_TRACKS.forEach(function (name) {
      var t = song.tracks[name];
      out.push(TRACKS[name].waves.indexOf(t.wave), t.len, t.oct + 1, t.vol, t.mute ? 1 : 0);
    });
    out.push(song.tracks.drums.vol, song.tracks.drums.mute ? 1 : 0);
    var name = utf8(song.name), author = utf8(song.author);
    out.push(name.length, author.length);
    out = out.concat(name, author);

    NOTE_TRACKS.forEach(function (name2) {
      for (var b = 0; b < BARS; b++) {
        var bar = song.tracks[name2].bars[b];
        for (var i = 0; i < STEPS; i += 2) out.push(((bar[i] + 1) << 4) | (bar[i + 1] + 1));
      }
    });
    for (var b2 = 0; b2 < BARS; b2++) {
      DRUM_ROWS.forEach(function (r) {
        var hitsInRow = song.tracks.drums.bars[b2][r], mask = 0;
        for (var i = 0; i < STEPS; i++) if (hitsInRow[i]) mask |= 1 << i;
        out.push(mask & 255, mask >> 8);
      });
    }
    return out;
  }

  function fromBytes(a) {
    if (a.length < MIN_BYTES || a[0] !== VERSION) return null;
    var nl = a[23], al = a[24];
    var dec = new TextDecoder();
    var raw = {
      name: dec.decode(a.slice(HEAD, HEAD + nl)),
      author: dec.decode(a.slice(HEAD + nl, HEAD + nl + al)),
      bpm: a[1], key: a[2], scale: SCALE_IDS[a[3]], swing: a[4], loop: LOOPS[a[5]],
      tracks: {}
    };
    NOTE_TRACKS.forEach(function (name, k) {
      var o = 6 + k * 5;
      raw.tracks[name] = {
        wave: TRACKS[name].waves[a[o]], len: a[o + 1], oct: a[o + 2] - 1, vol: a[o + 3], mute: !!a[o + 4],
        bars: [[], []]
      };
    });
    raw.tracks.drums = { vol: a[21], mute: !!a[22], bars: [{}, {}] };

    var q = HEAD + nl + al;
    if (a.length !== q + NOTE_BYTES + DRUM_BYTES) return null;
    NOTE_TRACKS.forEach(function (name) {
      for (var b = 0; b < BARS; b++) {
        for (var i = 0; i < STEPS; i += 2) {
          var byte = a[q++];
          raw.tracks[name].bars[b][i] = (byte >> 4) - 1;
          raw.tracks[name].bars[b][i + 1] = (byte & 15) - 1;
        }
      }
    });
    for (var b2 = 0; b2 < BARS; b2++) {
      DRUM_ROWS.forEach(function (r) {
        var mask = a[q] | (a[q + 1] << 8);
        q += 2;
        var row = [];
        for (var i = 0; i < STEPS; i++) row.push((mask >> i) & 1);
        raw.tracks.drums.bars[b2][r] = row;
      });
    }
    return sanitize(raw);
  }

  function encode(song) {
    var bytes = toBytes(song), bin = '';
    for (var i = 0; i < bytes.length; i++) bin += String.fromCharCode(bytes[i]);
    return btoa(bin).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
  }

  function decode(str) {
    try {
      var b64 = String(str).replace(/-/g, '+').replace(/_/g, '/');
      while (b64.length % 4) b64 += '=';
      var bin = atob(b64), a = new Uint8Array(bin.length);
      for (var i = 0; i < bin.length; i++) a[i] = bin.charCodeAt(i);
      return fromBytes(a);
    } catch (e) {
      return null;
    }
  }

  /* Reads the song out of a URL fragment such as "#s=AbC...". Returns null if there is none. */
  function parseHash(hash) {
    var m = /(?:^|[#&])s=([A-Za-z0-9_-]+)/.exec(String(hash || ''));
    return m ? decode(m[1]) : null;
  }

  return {
    STEPS: STEPS, BARS: BARS, EMPTY: EMPTY, NOTE_NAMES: NOTE_NAMES,
    SCALES: SCALES, SCALE_IDS: SCALE_IDS, NOTE_TRACKS: NOTE_TRACKS,
    DRUM_ROWS: DRUM_ROWS, DRUM_LABELS: DRUM_LABELS, LOOPS: LOOPS, LENGTHS: LENGTHS,
    TRACKS: TRACKS, WAVE_LABELS: WAVE_LABELS, LIMITS: LIMITS, DEMO_NAMES: DEMO_NAMES,
    rowsFor: rowsFor, midiFor: midiFor, freqFor: freqFor, noteName: noteName, rowLabel: rowLabel,
    blank: blank, clone: clone, sanitize: sanitize, chainOf: chainOf, positionOf: positionOf, noteLen: noteLen,
    demo: demo, randomLead: randomLead,
    encode: encode, decode: decode, parseHash: parseHash
  };
});
