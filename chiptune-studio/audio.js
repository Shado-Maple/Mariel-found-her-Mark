/* shado-chip — the sound engine.
 *
 * Everything is synthesised with the Web Audio API: no samples, no audio files.
 *   - lead / harmony / bass: pulse waves (12.5%, 25%, 50%), saw, or a fat triangle
 *   - drums: kick (sine drop), snare (noise + tone), closed and open hats (filtered noise)
 *
 * The same graph and the same step scheduler run in a live AudioContext (playback)
 * and in an OfflineAudioContext (WAV export), so a download sounds exactly like
 * what you hear.
 *
 * Loads as window.ChipAudio in the browser and as a CommonJS module in Node.
 */
(function (root, factory) {
  var api = typeof module === 'object' && module.exports ? factory(require('./song.js'), root) : factory(root.Chip, root);
  root.ChipAudio = api;
  if (typeof module === 'object' && module.exports) module.exports = api;
})(typeof globalThis !== 'undefined' ? globalThis : this, function (Chip, root) {
  'use strict';

  var TRACK_NAMES = ['lead', 'harm', 'bass', 'drums'];

  /* Per-track loudness trim, so a volume of 50 on every track gives a balanced mix.
     The bass is a square wave, which is far louder to the ear than a triangle at the same
     peak level, so it gets less gain; the compressor only catches drum hits. */
  var LEVEL = { lead: 0.5, harm: 0.4, bass: 0.38, drums: 0.85 };
  var LOOKAHEAD = 0.14;   // seconds scheduled ahead of the audio clock
  var TICK_MS = 25;

  /* ---------- building blocks ---------- */

  function makeNoise(ctx) {
    var len = Math.floor(ctx.sampleRate), buf = ctx.createBuffer(1, len, ctx.sampleRate), d = buf.getChannelData(0);
    var s = 0x9E3779B9;
    for (var i = 0; i < len; i++) {
      s ^= s << 13; s >>>= 0;
      s ^= s >>> 17;
      s ^= s << 5;  s >>>= 0;
      d[i] = (s / 4294967296) * 2 - 1;
    }
    return buf;
  }

  /* A pulse wave with the given duty cycle, as a Fourier series. */
  function pulseWave(ctx, duty) {
    var n = 40, re = new Float32Array(n), im = new Float32Array(n);
    for (var k = 1; k < n; k++) re[k] = (2 / (k * Math.PI)) * Math.sin(k * Math.PI * duty);
    return ctx.createPeriodicWave(re, im);
  }

  /* Triangle with extra odd harmonics so the bass survives small speakers. */
  function triWave(ctx) {
    var n = 20, re = new Float32Array(n), im = new Float32Array(n);
    for (var k = 1; k < n; k += 2) {
      var sign = ((k - 1) / 2) % 2 ? -1 : 1;
      re[k] = sign * (1 / (k * k) + 0.16 / k);
    }
    return ctx.createPeriodicWave(re, im);
  }

  function waveFor(g, name) {
    if (name in g.waves) return g.waves[name];
    var w;
    if (name === 'pulse12') w = pulseWave(g.ctx, 0.125);
    else if (name === 'pulse25') w = pulseWave(g.ctx, 0.25);
    else if (name === 'tri') w = triWave(g.ctx);
    else w = name === 'saw' ? 'sawtooth' : 'square';
    g.waves[name] = w;
    return w;
  }

  function softClipCurve() {
    var n = 1025, c = new Float32Array(n), k = 1.4;
    for (var i = 0; i < n; i++) c[i] = Math.tanh(k * (i / (n - 1) * 2 - 1)) / Math.tanh(k);
    return c;
  }

  /* sum -> compressor -> master -> soft clip. Each track has its own gain into `sum`. */
  function buildGraph(ctx) {
    var sum = ctx.createGain();
    var comp = ctx.createDynamicsCompressor();
    comp.threshold.value = -10; comp.knee.value = 8; comp.ratio.value = 4;
    comp.attack.value = 0.003; comp.release.value = 0.12;
    var master = ctx.createGain();
    master.gain.value = 0.9;
    var clip = ctx.createWaveShaper();
    clip.curve = softClipCurve();
    clip.oversample = '2x';
    sum.connect(comp); comp.connect(master); master.connect(clip);

    var g = { ctx: ctx, sum: sum, out: clip, noise: makeNoise(ctx), waves: {}, gain: {}, voices: [] };
    TRACK_NAMES.forEach(function (name) {
      var n = ctx.createGain();
      n.gain.value = 0;
      n.connect(sum);
      g.gain[name] = n;
    });
    g.preview = ctx.createGain();
    g.preview.gain.value = 0.5;
    g.preview.connect(sum);
    return g;
  }

  function applyMix(g, song, smooth) {
    TRACK_NAMES.forEach(function (name) {
      var tr = song.tracks[name], v = tr.mute ? 0 : LEVEL[name] * tr.vol / 100, p = g.gain[name].gain;
      if (smooth && p.setTargetAtTime) p.setTargetAtTime(v, g.ctx.currentTime, 0.015);
      else p.value = v;
    });
  }

  /* ---------- instruments ---------- */

  function tone(g, dest, waveName, freq, t, dur, peak) {
    var ctx = g.ctx, osc = ctx.createOscillator(), wave = waveFor(g, waveName);
    if (typeof wave === 'string') osc.type = wave; else osc.setPeriodicWave(wave);
    osc.frequency.setValueAtTime(freq, t);

    // attack, decay to a sustain level, then a short release. All times stay ordered for any dur.
    var a = Math.min(0.006, dur * 0.2), d = Math.max(a, Math.min(0.07, dur * 0.5)), r = Math.min(0.035, dur * 0.3);
    var env = ctx.createGain();
    env.gain.setValueAtTime(0, t);
    env.gain.linearRampToValueAtTime(peak, t + a);
    env.gain.linearRampToValueAtTime(peak * 0.7, t + d);
    env.gain.setValueAtTime(peak * 0.7, t + dur - r);
    env.gain.linearRampToValueAtTime(0, t + dur);

    osc.connect(env); env.connect(dest);
    osc.start(t); osc.stop(t + dur + 0.02);
    g.voices.push({ osc: osc, env: env, start: t, end: t + dur + 0.02 });
  }

  function noiseHit(g, t, dur, type, freq, peak, offset) {
    var ctx = g.ctx, src = ctx.createBufferSource(), f = ctx.createBiquadFilter(), env = ctx.createGain();
    src.buffer = g.noise;
    f.type = type; f.frequency.value = freq;
    env.gain.setValueAtTime(peak, t);
    env.gain.exponentialRampToValueAtTime(0.001, t + dur);
    src.connect(f); f.connect(env); env.connect(g.gain.drums);
    src.start(t, offset % 0.5);
    src.stop(t + dur + 0.02);
  }

  function kick(g, t, peak) {
    var ctx = g.ctx, osc = ctx.createOscillator(), env = ctx.createGain();
    osc.type = 'sine';
    osc.frequency.setValueAtTime(170, t);
    osc.frequency.exponentialRampToValueAtTime(45, t + 0.12);
    env.gain.setValueAtTime(peak, t);
    env.gain.exponentialRampToValueAtTime(0.001, t + 0.24);
    osc.connect(env); env.connect(g.gain.drums);
    osc.start(t); osc.stop(t + 0.26);
  }

  function snare(g, t, peak) {
    var ctx = g.ctx, osc = ctx.createOscillator(), env = ctx.createGain();
    noiseHit(g, t, 0.17, 'highpass', 1500, peak * 0.8, t * 7.3);
    osc.type = 'triangle';
    osc.frequency.setValueAtTime(210, t);
    osc.frequency.exponentialRampToValueAtTime(130, t + 0.08);
    env.gain.setValueAtTime(peak * 0.42, t);
    env.gain.exponentialRampToValueAtTime(0.001, t + 0.1);
    osc.connect(env); env.connect(g.gain.drums);
    osc.start(t); osc.stop(t + 0.12);
  }

  function hat(g, t, peak, open) {
    if (open) noiseHit(g, t, 0.3, 'highpass', 6000, peak * 0.4, t * 3.1);
    else noiseHit(g, t, 0.04, 'highpass', 7500, peak * 0.4, t * 5.7);
  }

  /* Schedules everything that sounds on one step of one bar. */
  function scheduleStep(g, song, bar, step, t, stepDur) {
    Chip.NOTE_TRACKS.forEach(function (name) {
      var tr = song.tracks[name], row = tr.bars[bar][step];
      if (row < 0) return;
      var len = Chip.noteLen(tr.bars[bar], step, tr.len);
      tone(g, g.gain[name], tr.wave, Chip.freqFor(song, name, row), t, len * stepDur * 0.94, 1);
    });
    var d = song.tracks.drums.bars[bar];
    if (d.kick[step]) kick(g, t, 1);
    if (d.snare[step]) snare(g, t, 1);
    if (d.hat[step]) hat(g, t, 1, false);
    if (d.open[step]) hat(g, t, 1, true);
  }

  function swingAt(song, step, stepDur) {
    return step % 2 ? song.swing / 100 * stepDur : 0;
  }

  /* Cuts notes that are sounding or already queued (used when playback stops). */
  function silence(g, now) {
    g.voices.forEach(function (v) {
      try {
        if (v.start > now) v.osc.stop();
        else v.env.gain.setTargetAtTime(0, now, 0.012);
      } catch (e) { /* already stopped */ }
    });
    g.voices = [];
  }

  /* ---------- live playback ---------- */

  function Engine() {
    this.ctx = null;
    this.g = null;
    this.analyser = null;
    this.freq = null;
    this.song = null;
    this.playing = false;
    this.timer = null;
    this.n = 0;
    this.nextTime = 0;
    this.queue = [];
  }

  Engine.prototype.init = function () {
    if (this.ctx) return true;
    var AC = root.AudioContext || root.webkitAudioContext;
    if (!AC) return false;
    this.ctx = new AC();
    this.g = buildGraph(this.ctx);
    this.analyser = this.ctx.createAnalyser();
    this.analyser.fftSize = 1024;
    this.analyser.smoothingTimeConstant = 0.72;
    this.analyser.minDecibels = -78;   // default -100..-30 saturates on anything this loud
    this.analyser.maxDecibels = -18;
    this.g.out.connect(this.analyser);
    this.analyser.connect(this.ctx.destination);
    this.freq = new Uint8Array(this.analyser.frequencyBinCount);
    return true;
  };

  /* Starts playing `song` (kept by reference, so edits are heard as they happen). */
  Engine.prototype.play = function (song, fromStep) {
    if (!this.init()) return false;
    var ctx = this.ctx;
    if (ctx.state === 'suspended' && ctx.resume) ctx.resume();
    this.song = song;
    applyMix(this.g, song, false);
    this.n = fromStep || 0;
    this.nextTime = ctx.currentTime + 0.05;
    this.queue = [];
    this.playing = true;
    var self = this;
    if (this.timer) clearInterval(this.timer);
    this.timer = setInterval(function () { self.tick(); }, TICK_MS);
    this.tick();
    return true;
  };

  Engine.prototype.stop = function () {
    if (this.timer) clearInterval(this.timer);
    this.timer = null;
    if (this.g) silence(this.g, this.ctx.currentTime);
    this.queue = [];
    this.playing = false;
  };

  Engine.prototype.tick = function () {
    if (!this.playing) return;
    var ctx = this.ctx, now = ctx.currentTime, stepDur = 60 / this.song.bpm / 4;

    // A throttled background tab can leave us behind the audio clock: skip ahead, don't burst.
    if (this.nextTime < now - 0.03) {
      var skip = Math.ceil((now + 0.02 - this.nextTime) / stepDur);
      this.n += skip;
      this.nextTime += skip * stepDur;
      this.queue = this.queue.filter(function (q) { return q.time >= now; });
    }

    // When the tab is hidden, timers fire about once a second: schedule further ahead.
    var horizon = now + (root.document && root.document.hidden ? 1.3 : LOOKAHEAD);
    while (this.nextTime < horizon) {
      var pos = Chip.positionOf(this.song, this.n);
      var t = this.nextTime + swingAt(this.song, pos.step, stepDur);
      scheduleStep(this.g, this.song, pos.bar, pos.step, t, stepDur);
      this.queue.push({ n: this.n, time: t });
      this.n++;
      this.nextTime += stepDur;
    }
    if (this.g.voices.length > 64) {
      this.g.voices = this.g.voices.filter(function (v) { return v.end > now; });
    }
  };

  /* Returns the step that is sounding right now (or null). Call once per frame. */
  Engine.prototype.display = function () {
    if (!this.playing) return null;
    var now = this.ctx.currentTime, last = null;
    while (this.queue.length && this.queue[0].time <= now) last = this.queue.shift();
    return last;
  };

  /* `bars` loudness values (0..1) spread over the spectrum, low to high.
     Music is much quieter up high than down low, so each band gets a lift of TILT_DB per
     octave above 200 Hz. Without it the top two thirds of the display would sit near zero. */
  var TILT_DB = 1.5;
  Engine.prototype.levels = function (bars) {
    var out = [];
    for (var i = 0; i < bars; i++) out.push(0);
    if (!this.analyser) return out;
    this.analyser.getByteFrequencyData(this.freq);
    var bins = this.freq.length, nyq = this.ctx.sampleRate / 2, lo = 40, hi = Math.min(14000, nyq);
    var dbRange = this.analyser.maxDecibels - this.analyser.minDecibels, perDb = 255 / dbRange;
    for (var b = 0; b < bars; b++) {
      var f0 = lo * Math.pow(hi / lo, b / bars), f1 = lo * Math.pow(hi / lo, (b + 1) / bars);
      var k0 = Math.max(1, Math.floor(f0 / nyq * bins)), k1 = Math.min(bins - 1, Math.max(k0, Math.ceil(f1 / nyq * bins) - 1));
      var m = 0;
      for (var k = k0; k <= k1; k++) if (this.freq[k] > m) m = this.freq[k];
      if (m === 0) continue;                 // silence stays silence, lift or no lift
      var lift = TILT_DB * Math.log(Math.sqrt(f0 * f1) / 200) / Math.LN2 * perDb;
      out[b] = Math.max(0, Math.min(1, (m + lift) / 255));
    }
    return out;
  };

  /* Call after changing a volume or mute while playing. */
  Engine.prototype.setMix = function (song) {
    if (this.g) applyMix(this.g, song, true);
  };

  /* Plays one short note so you can hear what you just placed. */
  Engine.prototype.preview = function (song, track, row) {
    if (!this.init()) return;
    var ctx = this.ctx;
    if (ctx.state !== 'running') { if (ctx.resume) ctx.resume(); return; }   // not unlocked yet
    var tr = song.tracks[track];
    tone(this.g, this.g.preview, tr.wave, Chip.freqFor(song, track, row), ctx.currentTime + 0.005, 0.16, 1);
  };

  /* ---------- WAV export ---------- */

  function encodeWav(samples, sampleRate) {
    var n = samples.length, buf = new ArrayBuffer(44 + n * 2), v = new DataView(buf);
    function str(o, s) { for (var i = 0; i < s.length; i++) v.setUint8(o + i, s.charCodeAt(i)); }
    str(0, 'RIFF'); v.setUint32(4, 36 + n * 2, true);
    str(8, 'WAVE'); str(12, 'fmt ');
    v.setUint32(16, 16, true); v.setUint16(20, 1, true); v.setUint16(22, 1, true);
    v.setUint32(24, sampleRate, true); v.setUint32(28, sampleRate * 2, true);
    v.setUint16(32, 2, true); v.setUint16(34, 16, true);
    str(36, 'data'); v.setUint32(40, n * 2, true);
    for (var i = 0; i < n; i++) {
      var s = Math.max(-1, Math.min(1, samples[i]));
      v.setInt16(44 + i * 2, Math.round(s * 32767), true);
    }
    return new Uint8Array(buf);
  }

  /* Renders `loops` passes of the song and resolves with the WAV file as a Uint8Array. */
  function renderWav(song, loops, sampleRate) {
    var OC = root.OfflineAudioContext || root.webkitOfflineAudioContext;
    if (!OC) return Promise.reject(new Error('offline rendering is not supported in this browser'));
    sampleRate = sampleRate || 44100;
    var stepDur = 60 / song.bpm / 4, total = loops * Chip.chainOf(song).length * Chip.STEPS;
    var frames = Math.ceil((total * stepDur + 0.5) * sampleRate);
    var ctx = new OC(1, frames, sampleRate), g = buildGraph(ctx);
    g.out.connect(ctx.destination);
    applyMix(g, song, false);
    for (var n = 0; n < total; n++) {
      var pos = Chip.positionOf(song, n);
      scheduleStep(g, song, pos.bar, pos.step, 0.01 + n * stepDur + swingAt(song, pos.step, stepDur), stepDur);
    }
    return new Promise(function (resolve, reject) {
      function done(buf) { resolve(encodeWav(buf.getChannelData(0), sampleRate)); }
      ctx.oncomplete = function (e) { done(e.renderedBuffer); };
      var p = ctx.startRendering();
      if (p && typeof p.then === 'function') p.then(done, reject);
    });
  }

  return {
    Engine: Engine, buildGraph: buildGraph, applyMix: applyMix, scheduleStep: scheduleStep,
    silence: silence, encodeWav: encodeWav, renderWav: renderWav, LEVEL: LEVEL
  };
});
