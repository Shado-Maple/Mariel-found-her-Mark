/* Run with: node --test tests/ */
import test from 'node:test';
import assert from 'node:assert/strict';
import '../song.js';

const Chip = globalThis.Chip;

test('rows: two octaves of the scale plus the top note', () => {
  const s = Chip.blank();
  assert.equal(Chip.rowsFor(s, 'lead'), 15);
  assert.equal(Chip.rowsFor(s, 'harm'), 15);
  assert.equal(Chip.rowsFor(s, 'bass'), 8);
  s.scale = 'penta';
  assert.equal(Chip.rowsFor(s, 'lead'), 11);
  assert.equal(Chip.rowsFor(s, 'bass'), 6);
});

test('pitch: C major lead runs C4..C6 and A is 440 Hz', () => {
  const s = Chip.blank();
  assert.equal(Chip.rowLabel(s, 'lead', 0), 'C4');
  assert.equal(Chip.rowLabel(s, 'lead', 5), 'A4');
  assert.ok(Math.abs(Chip.freqFor(s, 'lead', 5) - 440) < 1e-9);
  assert.equal(Chip.rowLabel(s, 'lead', 7), 'C5');
  assert.equal(Chip.rowLabel(s, 'lead', 14), 'C6');
  assert.equal(Chip.rowLabel(s, 'harm', 0), 'C3');
  assert.equal(Chip.rowLabel(s, 'bass', 0), 'C2');
  assert.equal(Chip.rowLabel(s, 'bass', 7), 'C3');
});

test('pitch: key, octave and scale move the notes', () => {
  const s = Chip.blank();
  s.key = 7;
  assert.equal(Chip.rowLabel(s, 'lead', 0), 'G4');
  s.tracks.lead.oct = -1;
  assert.equal(Chip.rowLabel(s, 'lead', 0), 'G3');
  s.tracks.lead.oct = 0;
  s.key = 0;
  s.scale = 'minor';
  assert.equal(Chip.rowLabel(s, 'lead', 2), 'D#4');
  s.scale = 'penta';
  assert.equal(Chip.rowLabel(s, 'lead', 3), 'G4');   // pentatonic skips F: C D E G A
  assert.equal(Chip.rowLabel(s, 'lead', 5), 'C5');
});

test('sanitize: garbage becomes a valid blank song', () => {
  for (const junk of [null, undefined, 42, 'x', [], {}, { tracks: 7 }, { tracks: { lead: { bars: 'no' } } }]) {
    const s = Chip.sanitize(junk);
    assert.deepEqual(s, Chip.blank());
  }
});

test('sanitize: clamps numbers and drops notes outside the grid', () => {
  const s = Chip.sanitize({
    name: '  hello\u0000world  ', author: 'x'.repeat(100), bpm: 9999, swing: -4, key: 40, scale: 'bogus', loop: 'C',
    tracks: {
      lead: { wave: 'nope', len: 3, oct: 9, vol: 500, mute: 1, bars: [[0, 14, 15, -1, 2.5, 'x', null, NaN], 'bad'] },
      drums: { vol: -1, bars: [{ kick: [1, 0, 'x'], snare: 'no' }, null] }
    }
  });
  assert.equal(s.name, 'hello world');
  assert.equal(s.author.length, 40);
  assert.equal(s.bpm, 240);
  assert.equal(s.swing, 0);
  assert.equal(s.key, 11);
  assert.equal(s.scale, 'major');
  assert.equal(s.loop, 'AB');
  assert.equal(s.tracks.lead.wave, 'pulse25');
  assert.equal(s.tracks.lead.len, 2);
  assert.equal(s.tracks.lead.oct, 1);
  assert.equal(s.tracks.lead.vol, 100);
  assert.equal(s.tracks.lead.mute, true);
  assert.deepEqual(s.tracks.lead.bars[0].slice(0, 8), [0, 14, -1, -1, -1, -1, -1, -1]);
  assert.deepEqual(s.tracks.lead.bars[1], Chip.blank().tracks.lead.bars[1]);
  assert.equal(s.tracks.drums.vol, 0);
  assert.deepEqual(s.tracks.drums.bars[0].kick.slice(0, 3), [1, 0, 0]);
  assert.deepEqual(s.tracks.drums.bars[0].hat, new Array(16).fill(0));
});

test('sanitize: a pentatonic song keeps rows that fit', () => {
  const s = Chip.sanitize({ scale: 'penta', tracks: { lead: { bars: [[10, 11, 0], []] } } });
  assert.deepEqual(s.tracks.lead.bars[0].slice(0, 3), [10, -1, 0]);
});

test('positions: loop mode picks the bars', () => {
  const s = Chip.blank();
  assert.deepEqual(Chip.chainOf(s), [0, 1]);
  assert.deepEqual(Chip.positionOf(s, 0), { bar: 0, step: 0 });
  assert.deepEqual(Chip.positionOf(s, 1), { bar: 1, step: 0 });
  assert.deepEqual(Chip.positionOf(s, 16), { bar: 0, step: 8 });
  assert.deepEqual(Chip.positionOf(s, 31), { bar: 1, step: 15 });
  assert.deepEqual(Chip.positionOf(s, 32), { bar: 0, step: 0 });
  s.loop = 'A';
  assert.deepEqual(Chip.chainOf(s), [0]);
  assert.deepEqual(Chip.positionOf(s, 17), { bar: 0, step: 1 });
  s.loop = 'B';
  assert.deepEqual(Chip.chainOf(s), [1]);
  assert.deepEqual(Chip.positionOf(s, 17), { bar: 1, step: 1 });
});

test('note length: until the next note, the limit, or the bar end', () => {
  const bar = [0, -1, -1, -1, 5, -1, -1, -1, -1, -1, -1, -1, -1, -1, -1, 3];
  assert.equal(Chip.noteLen(bar, 0, 1), 1);
  assert.equal(Chip.noteLen(bar, 0, 2), 2);
  assert.equal(Chip.noteLen(bar, 0, 4), 4);
  assert.equal(Chip.noteLen(bar, 0, 8), 4);   // stopped by the note on step 4
  assert.equal(Chip.noteLen(bar, 5, 8), 8);
  assert.equal(Chip.noteLen(bar, 14, 8), 1);  // the next step has a note
  assert.equal(Chip.noteLen(bar, 15, 8), 1);
  const open = bar.slice(); open[15] = -1;
  assert.equal(Chip.noteLen(open, 14, 8), 2);  // nothing after it: stops at the bar end
  assert.equal(Chip.noteLen(open, 15, 8), 1);
});

test('demos are valid songs with every note inside its grid', () => {
  for (let i = 0; i < Chip.DEMO_NAMES.length; i++) {
    const d = Chip.demo(i);
    assert.deepEqual(Chip.sanitize(d), d, Chip.DEMO_NAMES[i]);
    assert.equal(d.name, Chip.DEMO_NAMES[i]);
    assert.equal(d.loop, 'AB');
    for (const name of Chip.NOTE_TRACKS) {
      const max = Chip.rowsFor(d, name) - 1;
      for (const bar of d.tracks[name].bars) {
        assert.ok(bar.every((r) => r === -1 || (r >= 0 && r <= max)));
        assert.ok(bar.some((r) => r >= 0), name + ' is not empty');
      }
    }
    assert.ok(Chip.demo(i) !== d, 'demo() returns a fresh object');
  }
});

test('codec: every demo and the blank song survive a round trip', () => {
  const songs = [Chip.blank(), ...Chip.DEMO_NAMES.map((_, i) => Chip.demo(i))];
  for (const s of songs) {
    const code = Chip.encode(s);
    assert.match(code, /^[A-Za-z0-9_-]+$/);
    assert.deepEqual(Chip.decode(code), s);
    assert.deepEqual(Chip.parseHash('#s=' + code), s);
  }
  assert.ok(Chip.encode(Chip.demo(0)).length < 160, 'links stay short');
});

test('codec: all switches and edge values round trip', () => {
  const s = Chip.blank('Ünïcødé tune ♪');
  s.author = 'by me';
  s.bpm = 40; s.swing = 30; s.key = 11; s.scale = 'minpenta'; s.loop = 'B';
  s.tracks.lead = { wave: 'saw', vol: 0, len: 8, oct: -1, mute: true, bars: [[0, 10, -1, 5, -1, -1, 10, 0, -1, -1, -1, -1, -1, -1, -1, 10], new Array(16).fill(-1)] };
  s.tracks.harm = { wave: 'pulse50', vol: 100, len: 4, oct: 1, mute: false, bars: [new Array(16).fill(10), new Array(16).fill(0)] };
  s.tracks.bass = { wave: 'pulse25', vol: 33, len: 1, oct: 0, mute: false, bars: [new Array(16).fill(5), new Array(16).fill(-1)] };
  s.tracks.drums = { vol: 77, mute: true, bars: [
    { kick: [1, 0, 0, 0, 0, 0, 0, 0, 1, 0, 0, 0, 0, 0, 0, 0], snare: [0, 0, 0, 0, 1, 0, 0, 0, 0, 0, 0, 0, 1, 0, 0, 0], hat: [1, 1, 1, 1, 1, 1, 1, 1, 1, 1, 1, 1, 1, 1, 1, 1], open: [0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 1, 1] },
    { kick: new Array(16).fill(1), snare: new Array(16).fill(0), hat: new Array(16).fill(0), open: new Array(16).fill(1) }
  ] };
  assert.deepEqual(Chip.decode(Chip.encode(s)), s);
});

test('codec: random songs round trip', () => {
  let seed = 12345;
  const rnd = () => { seed = (seed * 1103515245 + 12345) & 0x7fffffff; return seed / 0x7fffffff; };
  const pick = (a) => a[Math.floor(rnd() * a.length)];
  for (let n = 0; n < 300; n++) {
    const s = Chip.blank();
    s.bpm = 40 + Math.floor(rnd() * 201);
    s.swing = Math.floor(rnd() * 31);
    s.key = Math.floor(rnd() * 12);
    s.scale = pick(Chip.SCALE_IDS);
    s.loop = pick(Chip.LOOPS);
    for (const name of Chip.NOTE_TRACKS) {
      const tr = s.tracks[name], max = Chip.rowsFor(s, name) - 1;
      tr.wave = pick(Chip.TRACKS[name].waves);
      tr.len = pick(Chip.LENGTHS);
      tr.oct = pick([-1, 0, 1]);
      tr.vol = Math.floor(rnd() * 101);
      tr.mute = rnd() < 0.2;
      tr.bars = tr.bars.map(() => Array.from({ length: 16 }, () => (rnd() < 0.4 ? Math.floor(rnd() * (max + 1)) : -1)));
    }
    s.tracks.drums.vol = Math.floor(rnd() * 101);
    s.tracks.drums.mute = rnd() < 0.2;
    s.tracks.drums.bars = s.tracks.drums.bars.map(() => {
      const b = {};
      for (const r of Chip.DRUM_ROWS) b[r] = Array.from({ length: 16 }, () => (rnd() < 0.3 ? 1 : 0));
      return b;
    });
    assert.deepEqual(Chip.decode(Chip.encode(s)), s);
  }
});

test('codec: damaged or foreign input is rejected, not half-loaded', () => {
  const good = Chip.encode(Chip.demo(1));
  for (const bad of ['', '!!!', 'AAAA', good.slice(0, 20), good.slice(0, good.length - 8), good + 'AAAA', good.slice(1), 's=' + good]) {
    assert.equal(Chip.decode(bad), null, JSON.stringify(bad));
  }
  assert.equal(Chip.parseHash(''), null);
  assert.equal(Chip.parseHash('#other=1'), null);
  assert.equal(Chip.parseHash('#s=%%%'), null);
  assert.equal(Chip.decode('Ag'), null);   // a future version byte
});

test('codec: long text is cut to the limit and control characters are removed', () => {
  const s = Chip.blank('a'.repeat(300));
  s.author = 'b\nc';
  const back = Chip.decode(Chip.encode(s));
  assert.equal(back.name.length, 40);
  assert.equal(back.author, 'b c');
});

test('random melody: deterministic for a given generator, in range, starts on a chord tone', () => {
  const mulberry = (a) => () => {
    a |= 0; a = (a + 0x6D2B79F5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
  const s = Chip.blank();
  const rows = Chip.rowsFor(s, 'lead');
  for (let seed = 1; seed <= 50; seed++) {
    const a = Chip.randomLead(s, 0, mulberry(seed)), b = Chip.randomLead(s, 0, mulberry(seed));
    assert.deepEqual(a, b);
    assert.equal(a.length, 16);
    assert.ok(a[0] >= 0, 'always starts with a note');
    assert.ok(a.every((r) => r === -1 || (r >= 0 && r < rows)));
    for (let i = 0; i < 16; i += 4) {
      if (a[i] >= 0) assert.ok([0, 2, 4].includes(a[i] % 7), 'beat ' + i + ' is a chord tone');
    }
  }
  const p = Chip.blank();
  p.scale = 'penta';
  assert.ok(Chip.randomLead(p, 1, mulberry(7)).every((r) => r === -1 || r < Chip.rowsFor(p, 'lead')));
});
