/* Run with: node --test tests/ */
import test from 'node:test';
import assert from 'node:assert/strict';
import '../song.js';

const Chip = globalThis.Chip;

/* ---- a small stand-in for the Web Audio API that records what was scheduled ---- */

function param(v) {
  const p = {
    value: v, events: [],
    setValueAtTime(x, t) { p.value = x; p.events.push(['set', x, t]); return p; },
    linearRampToValueAtTime(x, t) { p.value = x; p.events.push(['lin', x, t]); return p; },
    exponentialRampToValueAtTime(x, t) { p.value = x; p.events.push(['exp', x, t]); return p; },
    setTargetAtTime(x, t, c) { p.value = x; p.events.push(['target', x, t, c]); return p; },
    cancelScheduledValues(t) { p.events.push(['cancel', t]); return p; }
  };
  return p;
}

const wire = () => ({ links: [], connect(d) { this.links.push(d); return d; }, disconnect() {} });

class FakeCtx {
  constructor(channels, length, sampleRate) {
    this.sampleRate = sampleRate || 44100;
    this.currentTime = 0;
    this.state = 'running';
    this.destination = wire();
    this.oscillators = [];
    this.sources = [];
    this.gains = [];
    this.shapers = [];
  }
  resume() { this.state = 'running'; return Promise.resolve(); }
  createGain() { const n = Object.assign({ gain: param(1) }, wire()); this.gains.push(n); return n; }
  createOscillator() {
    const o = Object.assign({
      type: 'sine', frequency: param(440), wave: null, started: null, stopped: null,
      setPeriodicWave(w) { this.wave = w; }, start(t) { this.started = t; }, stop(t) { this.stopped = t === undefined ? -1 : t; }
    }, wire());
    this.oscillators.push(o);
    return o;
  }
  createBuffer(channels, length, sampleRate) {
    const data = new Float32Array(length);
    return { length, sampleRate, getChannelData() { return data; } };
  }
  createBufferSource() {
    const s = Object.assign({ buffer: null, started: null, offset: null, stopped: null, start(t, off) { this.started = t; this.offset = off; }, stop(t) { this.stopped = t; } }, wire());
    this.sources.push(s);
    return s;
  }
  createBiquadFilter() { return Object.assign({ type: 'lowpass', frequency: param(350) }, wire()); }
  createDynamicsCompressor() {
    return Object.assign({ threshold: param(-24), knee: param(30), ratio: param(12), attack: param(0.003), release: param(0.25) }, wire());
  }
  createWaveShaper() { const n = Object.assign({ curve: null, oversample: 'none' }, wire()); this.shapers.push(n); return n; }
  createPeriodicWave(real, imag) { return { real, imag }; }
  createAnalyser() {
    return Object.assign({
      fftSize: 2048, smoothingTimeConstant: 0.8, level: 0,
      get frequencyBinCount() { return this.fftSize / 2; },
      getByteFrequencyData(a) { a.fill(this.level); }
    }, wire());
  }
}

class FakeOffline extends FakeCtx {
  constructor(channels, length, sampleRate) { super(channels, length, sampleRate); this.length = length; FakeOffline.last = this; }
  startRendering() {
    const data = new Float32Array(this.length);
    for (let i = 0; i < data.length; i++) data[i] = Math.sin(i * 0.05) * 0.5;
    return Promise.resolve({ length: this.length, getChannelData() { return data; } });
  }
}

globalThis.AudioContext = FakeCtx;
globalThis.OfflineAudioContext = FakeOffline;
await import('../audio.js');          // loaded after the stubs, so it sees them
const Sound = globalThis.ChipAudio;

/* A song with exactly one thing per step, so counts are easy to check. */
function probe() {
  const s = Chip.blank('probe');
  s.tracks.lead.len = 4;
  s.tracks.bass.len = 1;
  s.tracks.lead.bars[0][0] = 5;      // A4, followed by three empty steps
  s.tracks.bass.bars[0][0] = 0;      // C2
  s.tracks.drums.bars[0].kick[0] = 1;
  s.tracks.drums.bars[0].hat[2] = 1;
  s.tracks.drums.bars[0].open[3] = 1;
  s.tracks.drums.bars[0].snare[4] = 1;
  return s;
}

const near = (a, b, eps = 1e-6) => Math.abs(a - b) < eps;

/* Runs a test body with a fresh engine and always stops it, so no timer is left behind. */
function using(body) {
  const engine = new Sound.Engine();
  try { return body(engine); } finally { engine.stop(); }
}

test('graph: every track starts silent and the mix follows volume and mute', () => {
  const g = Sound.buildGraph(new FakeCtx());
  const s = Chip.blank();
  for (const name of ['lead', 'harm', 'bass', 'drums']) assert.equal(g.gain[name].gain.value, 0);
  Sound.applyMix(g, s, false);
  for (const name of ['lead', 'harm', 'bass', 'drums']) {
    assert.ok(near(g.gain[name].gain.value, Sound.LEVEL[name] * s.tracks[name].vol / 100));
  }
  s.tracks.lead.mute = true;
  s.tracks.bass.vol = 0;
  Sound.applyMix(g, s, false);
  assert.equal(g.gain.lead.gain.value, 0);
  assert.equal(g.gain.bass.gain.value, 0);
  assert.ok(g.gain.drums.gain.value > 0);
});

test('graph: the master chain ends in a soft clipper', () => {
  const ctx = new FakeCtx();
  const g = Sound.buildGraph(ctx);
  assert.ok(g.out.curve instanceof Float32Array);
  assert.equal(g.out.curve[0], -1);
  assert.equal(g.out.curve[1024], 1);
  assert.equal(g.out.curve[512], 0);
  assert.ok(g.noise.getChannelData(0).some((v) => v > 0.5), 'noise is not silent');
  assert.ok(g.noise.getChannelData(0).every((v) => v >= -1 && v <= 1));
});

test('step: notes become oscillators at the right pitch and time', () => {
  const ctx = new FakeCtx(), g = Sound.buildGraph(ctx), s = probe(), stepDur = 0.125;
  Sound.applyMix(g, s, false);
  Sound.scheduleStep(g, s, 0, 0, 1.5, stepDur);
  assert.equal(ctx.oscillators.length, 3);                 // lead, bass, kick
  const [lead, bass, kick] = ctx.oscillators;
  assert.ok(near(lead.frequency.events[0][1], 440));       // A4
  assert.equal(lead.started, 1.5);
  assert.ok(near(lead.stopped, 1.5 + 4 * stepDur * 0.94 + 0.02));   // len 4, nothing after it
  assert.ok(near(bass.frequency.events[0][1], Chip.freqFor(s, 'bass', 0)));
  assert.ok(near(bass.stopped, 1.5 + 1 * stepDur * 0.94 + 0.02));
  assert.equal(kick.type, 'sine');
  assert.ok(kick.frequency.events[0][1] > kick.frequency.events[1][1], 'kick pitch drops');
  assert.equal(ctx.sources.length, 0);
});

test('step: a note is cut short by the next note in its track', () => {
  const ctx = new FakeCtx(), g = Sound.buildGraph(ctx), s = probe(), stepDur = 0.125;
  s.tracks.lead.bars[0][2] = 7;
  Sound.scheduleStep(g, s, 0, 0, 0, stepDur);
  assert.ok(near(ctx.oscillators[0].stopped, 2 * stepDur * 0.94 + 0.02));
});

test('step: drums use noise bursts and the right envelopes', () => {
  const ctx = new FakeCtx(), g = Sound.buildGraph(ctx), s = probe();
  Sound.scheduleStep(g, s, 0, 2, 0, 0.125);   // closed hat
  assert.equal(ctx.sources.length, 1);
  assert.equal(ctx.oscillators.length, 0);
  Sound.scheduleStep(g, s, 0, 3, 0.25, 0.125); // open hat
  const open = ctx.sources[1];
  assert.ok(open.stopped - open.started > ctx.sources[0].stopped - ctx.sources[0].started, 'open hat rings longer');
  Sound.scheduleStep(g, s, 0, 4, 0.5, 0.125);  // snare: noise + tone
  assert.equal(ctx.sources.length, 3);
  assert.equal(ctx.oscillators.length, 1);
  assert.equal(ctx.oscillators[0].type, 'triangle');
});

test('step: an empty step schedules nothing', () => {
  const ctx = new FakeCtx(), g = Sound.buildGraph(ctx), s = probe();
  Sound.scheduleStep(g, s, 0, 15, 0, 0.125);
  Sound.scheduleStep(g, s, 1, 0, 0, 0.125);
  assert.equal(ctx.oscillators.length + ctx.sources.length, 0);
});

test('step: note envelopes stay in order even for very short notes', () => {
  const ctx = new FakeCtx(), g = Sound.buildGraph(ctx), s = probe();
  s.tracks.lead.bars[0][1] = 5;
  Sound.scheduleStep(g, s, 0, 0, 0, 60 / 240 / 4);   // 62 ms steps
  const env = g.voices[0].env.gain.events.filter((e) => e[0] === 'set' || e[0] === 'lin').map((e) => e[2]);
  for (let i = 1; i < env.length; i++) assert.ok(env[i] > env[i - 1], 'times increase: ' + env.join(','));
});

test('engine: plays through the loop, reports the current step, stops cleanly', () => using((engine) => {
  const s = Chip.demo(0);
  assert.equal(engine.playing, false);
  assert.equal(engine.play(s, 0), true);
  assert.equal(engine.playing, true);
  const ctx = engine.ctx;
  const scheduled = () => ctx.oscillators.length + ctx.sources.length;
  const afterStart = scheduled();
  assert.ok(afterStart > 0, 'the first tick scheduled the opening steps');

  // Move the audio clock forward in small steps and collect what display() reports.
  const seen = [];
  for (let t = 0.05; t < 1.3; t += 0.05) {
    ctx.currentTime = t;
    engine.tick();
    const d = engine.display();
    if (d) seen.push(d.n);
  }
  assert.deepEqual(seen.slice(0, 8), [0, 1, 2, 3, 4, 5, 6, 7]);
  assert.ok(seen.every((n, i) => i === 0 || n > seen[i - 1]), 'steps never repeat or go backwards');
  assert.ok(scheduled() > afterStart, 'more steps were scheduled as time went on');

  engine.stop();
  assert.equal(engine.playing, false);
  assert.equal(engine.timer, null);
  assert.equal(engine.display(), null);
  const frozen = scheduled();
  ctx.currentTime += 5;
  engine.tick();                       // a tick after stop must do nothing
  assert.equal(scheduled(), frozen);
}));

test('engine: starts on the chosen bar and honours the loop mode', () => {
  const s = Chip.blank();
  s.tracks.lead.bars[0][0] = 0;
  s.tracks.lead.bars[1][0] = 4;
  s.tracks.lead.bars[1][1] = 7;
  const f = (row) => Chip.freqFor(s, 'lead', row);
  const firstNotes = (e) => e.ctx.oscillators.map((o) => o.frequency.events[0][1]);

  s.loop = 'B';
  using((engine) => {
    engine.play(s, 0);
    assert.deepEqual(firstNotes(engine), [f(4)], 'loop B starts on bar B, step 1');
  });

  s.loop = 'AB';
  using((both) => {
    both.play(s, 1);                   // step index 1 is the first step of bar B
    assert.deepEqual(firstNotes(both), [f(4)]);
  });

  s.loop = 'A';
  using((onlyA) => {
    onlyA.play(s, 1);                  // step index 1 is step 2 of bar A, which is empty
    assert.deepEqual(firstNotes(onlyA), []);
  });
});

test('engine: swing delays every second step', () => using((engine) => {
  const s = Chip.blank();
  s.bpm = 120; s.swing = 20; s.loop = 'A';   // one bar, so step index and step number agree
  for (let i = 0; i < 16; i++) { s.tracks.lead.bars[0][i] = 0; s.tracks.lead.bars[1][i] = 0; }
  engine.play(s, 0);
  engine.ctx.currentTime = 0.2;
  engine.tick();
  const starts = engine.queue.map((q) => q.time), stepDur = 60 / 120 / 4;
  assert.equal(starts.length, 3);
  assert.ok(near(starts[1] - starts[0], stepDur * 1.2));
  assert.ok(near(starts[2] - starts[1], stepDur * 0.8));
}));

test('engine: after a long stall it skips ahead instead of bursting', () => using((engine) => {
  const s = Chip.demo(0);
  engine.play(s, 0);
  const ctx = engine.ctx, before = ctx.oscillators.length + ctx.sources.length;
  ctx.currentTime = 10;                // the tab was asleep for ten seconds
  engine.tick();
  const after = ctx.oscillators.length + ctx.sources.length;
  assert.ok(after - before < 40, 'only the next few steps were scheduled, got ' + (after - before));
  assert.ok(engine.queue.every((q) => q.time >= 10), 'nothing is left in the past');
  assert.ok(engine.queue[0].n >= 79, 'playback position jumped forward');
}));

test('engine: stop silences sounding notes and cancels queued ones', () => using((engine) => {
  const s = Chip.blank();
  s.tracks.lead.len = 8;
  for (let i = 0; i < 16; i++) s.tracks.lead.bars[0][i] = i % 15;
  engine.play(s, 0);
  const ctx = engine.ctx;
  ctx.currentTime = 0.2;
  engine.tick();
  const voices = engine.g.voices.slice();
  assert.ok(voices.length >= 2);
  const future = voices.filter((v) => v.start > ctx.currentTime), sounding = voices.filter((v) => v.start <= ctx.currentTime);
  assert.ok(future.length > 0 && sounding.length > 0);
  engine.stop();
  for (const v of future) assert.equal(v.osc.stopped, -1, 'queued oscillator cancelled');
  for (const v of sounding) assert.equal(v.env.gain.events[v.env.gain.events.length - 1][0], 'target', 'sounding note faded');
}));

test('engine: setMix, levels and preview', () => using((engine) => {
  const s = Chip.blank();
  assert.deepEqual(engine.levels(8), new Array(8).fill(0));   // before init
  engine.play(s, 0);
  engine.setMix(s);
  assert.equal(engine.g.gain.lead.gain.events[engine.g.gain.lead.gain.events.length - 1][0], 'target');
  assert.deepEqual(engine.levels(8), new Array(8).fill(0));
  engine.analyser.level = 255;              // a flat spectrum, as loud as the analyser goes
  const hot = engine.levels(48);
  assert.ok(hot.every((v) => v > 0.9 && v <= 1), 'flat and loud: ' + hot.join(','));
  engine.analyser.level = 128;
  const mid = engine.levels(48);
  assert.ok(mid.every((v) => v > 0.3 && v < 0.75), 'flat and medium: ' + mid.join(','));
  assert.ok(mid[47] > mid[0] + 0.1, 'high bands are lifted: ' + mid[0] + ' -> ' + mid[47]);
  engine.analyser.level = 0;
  assert.deepEqual(engine.levels(48), new Array(48).fill(0));

  const before = engine.ctx.oscillators.length;
  engine.preview(s, 'lead', 5);
  assert.equal(engine.ctx.oscillators.length, before + 1);
  assert.ok(near(engine.ctx.oscillators[before].frequency.events[0][1], 440));
}));

test('engine: preview waits until audio is unlocked', () => using((engine) => {
  const s = Chip.blank();
  engine.init();
  engine.ctx.state = 'suspended';
  engine.preview(s, 'lead', 5);
  assert.equal(engine.ctx.oscillators.length, 0);
  assert.equal(engine.ctx.state, 'running');
}));

test('engine: the live graph runs through the analyser to the speakers', () => using((engine) => {
  engine.play(Chip.blank(), 0);
  const ctx = engine.ctx;
  assert.ok(engine.g.out.links.includes(engine.analyser), 'output feeds the analyser');
  assert.ok(engine.analyser.links.includes(ctx.destination), 'analyser feeds the destination');
  assert.ok(engine.g.gain.drums.links.includes(engine.g.sum), 'tracks feed the mix bus');
  assert.equal(engine.analyser.fftSize, 1024);
  assert.equal(engine.freq.length, 512);
}));

test('engine: reports missing Web Audio instead of throwing', () => {
  const saved = globalThis.AudioContext, savedWebkit = globalThis.webkitAudioContext;
  globalThis.AudioContext = undefined; globalThis.webkitAudioContext = undefined;
  try {
    const engine = new Sound.Engine();
    assert.equal(engine.play(Chip.blank(), 0), false);
    assert.equal(engine.preview(Chip.blank(), 'lead', 0), undefined);
  } finally {
    globalThis.AudioContext = saved; globalThis.webkitAudioContext = savedWebkit;
  }
});

test('wav: header and samples', () => {
  const samples = new Float32Array([0, 0.5, -0.5, 1, -1, 2, -2]);
  const bytes = Sound.encodeWav(samples, 22050), v = new DataView(bytes.buffer);
  const text = (o, n) => String.fromCharCode(...bytes.slice(o, o + n));
  assert.equal(bytes.length, 44 + 14);
  assert.equal(text(0, 4), 'RIFF');
  assert.equal(v.getUint32(4, true), 36 + 14);
  assert.equal(text(8, 4), 'WAVE');
  assert.equal(text(12, 4), 'fmt ');
  assert.equal(v.getUint32(16, true), 16);
  assert.equal(v.getUint16(20, true), 1);        // PCM
  assert.equal(v.getUint16(22, true), 1);        // mono
  assert.equal(v.getUint32(24, true), 22050);
  assert.equal(v.getUint32(28, true), 22050 * 2);
  assert.equal(v.getUint16(32, true), 2);
  assert.equal(v.getUint16(34, true), 16);
  assert.equal(text(36, 4), 'data');
  assert.equal(v.getUint32(40, true), 14);
  const pcm = [];
  for (let i = 0; i < 7; i++) pcm.push(v.getInt16(44 + i * 2, true));
  assert.deepEqual(pcm, [0, 16384, -16383, 32767, -32767, 32767, -32767]);   // round(-16383.5) = -16383
});

test('export: renders every step of every loop and returns a WAV of the right length', async () => {
  const s = probe();
  s.bpm = 120;
  const loops = 3, stepDur = 60 / 120 / 4, steps = loops * 2 * 16;
  const bytes = await Sound.renderWav(s, loops, 8000);
  const frames = Math.ceil((steps * stepDur + 0.5) * 8000);
  assert.equal(bytes.length, 44 + frames * 2);
  assert.equal(String.fromCharCode(...bytes.slice(0, 4)), 'RIFF');
  assert.equal(new DataView(bytes.buffer).getUint32(24, true), 8000);

  const ctx = FakeOffline.last;
  // The rendered graph must reach the output, otherwise the file is silence.
  // buildGraph creates: sum (gain 0), master (gain 1), lead/harm/bass/drums (gains 2..5), preview (gain 6).
  assert.ok(ctx.shapers[0].links.includes(ctx.destination), 'graph output is connected to the destination');
  assert.ok(ctx.gains.slice(2, 6).every((n) => n.links.includes(ctx.gains[0])), 'every track feeds the mix bus');
  assert.equal(ctx.gains[0].links.length, 1, 'the mix bus feeds the compressor only');
  assert.equal(ctx.gains[2].gain.value, Sound.LEVEL.lead * s.tracks.lead.vol / 100);
  // one lead, one bass, one kick, one hat, one open hat, one snare per loop
  assert.equal(ctx.oscillators.length, loops * 4);
  assert.equal(ctx.sources.length, loops * 3);
  assert.ok(ctx.oscillators.every((o) => o.started >= 0.01));
  // In A + B the two bars interleave, so bar A step s of the last loop is step index 64 + 2s.
  // The last thing in that bar is the snare on step 4 (index 72): one noise burst and one tone.
  assert.ok(near(Math.max(...ctx.oscillators.map((o) => o.started)), 0.01 + 72 * stepDur, 1e-9));
  assert.ok(near(Math.max(...ctx.sources.map((o) => o.started)), 0.01 + 72 * stepDur, 1e-9));
  // the open hat on step 3 (index 70) rings longer than the closed hat on step 2 (index 68)
  const hats = ctx.sources.filter((o) => o.started >= 0.01 + 66 * stepDur);
  assert.equal(hats.length, 3);
  assert.ok(hats[1].stopped - hats[1].started > hats[0].stopped - hats[0].started);
  assert.ok(near(Math.min(...ctx.oscillators.map((o) => o.started)), 0.01, 1e-9));
  assert.equal(steps, 96);
});

test('export: a single-bar loop renders half as many steps', async () => {
  const s = probe();
  s.loop = 'A';
  const a = await Sound.renderWav(s, 2, 8000), b = await Sound.renderWav(s, 2, 8000);
  assert.equal(a.length, b.length);
  const half = await Sound.renderWav(s, 1, 8000);
  assert.ok(half.length < a.length);
  assert.equal(FakeOffline.last.oscillators.length, 4);   // lead, bass, kick, snare tone
});

test('export: rejects when the browser cannot render offline', async () => {
  const saved = globalThis.OfflineAudioContext, savedWebkit = globalThis.webkitOfflineAudioContext;
  globalThis.OfflineAudioContext = undefined; globalThis.webkitOfflineAudioContext = undefined;
  try {
    await assert.rejects(Sound.renderWav(Chip.blank(), 1), /not supported/);
  } finally {
    globalThis.OfflineAudioContext = saved; globalThis.webkitOfflineAudioContext = savedWebkit;
  }
});
