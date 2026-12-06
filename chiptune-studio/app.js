/* shado-chip — the page: grids, controls, transport, sharing and export. */
(function () {
  'use strict';

  var Chip = window.Chip, Sound = window.ChipAudio;
  var STEPS = Chip.STEPS, EMPTY = Chip.EMPTY, DRUM_ROWS = Chip.DRUM_ROWS;
  var ALL_TRACKS = ['lead', 'harm', 'bass', 'drums'];
  var KEY_SONG = 'shado-chip.song.v1', KEY_THEME = 'shado-chip.theme', KEY_FOLD = 'shado-chip.folded.v1';
  var SPEC_COLS = 48, SPEC_ROWS = 6, RAMP = '▁▂▃▄▅▆▇█';
  var THEME_BG = { green: '#050a08', amber: '#0a0805', cyan: '#050a0e' };

  function $(id) { return document.getElementById(id); }
  function el(tag, cls, text) {
    var e = document.createElement(tag);
    if (cls) e.className = cls;
    if (text != null) e.textContent = text;
    return e;
  }
  function pad2(n) { return (n < 10 ? '0' : '') + n; }

  var raf = window.requestAnimationFrame ? window.requestAnimationFrame.bind(window) : function (f) { return setTimeout(f, 33); };
  var caf = window.cancelAnimationFrame ? window.cancelAnimationFrame.bind(window) : clearTimeout;

  /* Storage can be blocked (private windows, sandboxed frames): fall back to memory. */
  var mem = {};
  var store = {
    get: function (k) { try { return window.localStorage.getItem(k); } catch (e) { return mem[k] || null; } },
    set: function (k, v) { try { window.localStorage.setItem(k, v); } catch (e) { mem[k] = v; } }
  };

  var state = { song: null, bar: 0, playing: false, head: null, nowCol: -1, undo: [], redo: [], raf: 0 };
  var engine = new Sound.Engine();
  var ui = {};
  var pending = new WeakMap();   // input -> snapshot taken before the edit
  var spectrum = null;

  /* ================= model helpers ================= */

  function snapshot() { return JSON.stringify(state.song); }

  function setSong(song) {
    state.song = song;
    if (engine.playing) engine.song = song;
  }

  function save() { store.set(KEY_SONG, snapshot()); }

  /* Call after any edit: persist, refresh the share box, refresh buttons. */
  function changed() {
    save();
    dropStaleHash();
    updateTitle();
    refreshShare();
    updateUndoButtons();
    if (!state.playing) updateStatus();
  }

  /* Once a tune opened from a link is edited, the address bar would still carry the old one. */
  function dropStaleHash() {
    if (!/[#&]s=/.test(window.location.hash)) return;
    try { window.history.replaceState(null, '', window.location.pathname + window.location.search); }
    catch (e) { /* not allowed in this frame: leave the address alone */ }
  }

  var lastTitle = '';
  function updateTitle() {
    var t = (state.song.name || 'untitled') + ' — shado-chip';
    if (t !== lastTitle) { lastTitle = t; document.title = t; }
  }

  function pushUndo(snap) {
    state.undo.push(snap || snapshot());
    if (state.undo.length > 200) state.undo.shift();
    state.redo.length = 0;
    updateUndoButtons();
  }

  function undo() {
    if (!state.undo.length) return;
    state.redo.push(snapshot());
    setSong(JSON.parse(state.undo.pop()));
    afterLoad();
  }

  function redo() {
    if (!state.redo.length) return;
    state.undo.push(snapshot());
    setSong(JSON.parse(state.redo.pop()));
    afterLoad();
  }

  function updateUndoButtons() {
    $('undo').disabled = !state.undo.length;
    $('redo').disabled = !state.redo.length;
  }

  /* ================= grids ================= */

  function rowsOf(name) { return name === 'drums' ? DRUM_ROWS.length : Chip.rowsFor(state.song, name); }
  function rowOf(name, d) { return name === 'drums' ? d : rowsOf(name) - 1 - d; }   // display row -> model row

  function isOn(name, row, step) {
    if (name === 'drums') return !!state.song.tracks.drums.bars[state.bar][DRUM_ROWS[row]][step];
    return state.song.tracks[name].bars[state.bar][step] === row;
  }

  function buildGrid(name) {
    var u = ui[name], grid = u.grid, rows = rowsOf(name);
    grid.textContent = '';
    u.cells = []; u.labels = []; u.ticks = [];
    for (var d = 0; d < rows; d++) {
      var lbl = el('span', 'lbl');
      lbl.setAttribute('aria-hidden', 'true');
      grid.appendChild(lbl);
      u.labels.push(lbl);
      var line = [];
      for (var s = 0; s < STEPS; s++) {
        var c = el('button', 'cell' + ((s >> 2) % 2 ? ' alt' : ''));
        c.type = 'button';
        c.tabIndex = -1;
        c.dataset.row = rowOf(name, d);
        c.dataset.step = s;
        grid.appendChild(c);
        line.push(c);
      }
      u.cells.push(line);
    }
    grid.appendChild(el('span', 'lbl'));
    for (var t = 0; t < STEPS; t++) {
      var tick = el('span', 'tick' + (t % 4 === 0 ? ' beat' : ''), t % 4 === 0 ? String(t / 4 + 1) : '·');
      tick.setAttribute('aria-hidden', 'true');
      grid.appendChild(tick);
      u.ticks.push(tick);
    }
    if (!u.cursorPlaced) { u.cursor.d = name === 'drums' ? 0 : Math.floor(rows / 2); u.cursorPlaced = true; }
    if (u.cursor.d >= rows) u.cursor.d = rows - 1;
    paintLabels(name);
    paintGrid(name);
    paintCursor(name, true);
  }

  function paintLabels(name) {
    var u = ui[name];
    for (var d = 0; d < u.labels.length; d++) {
      u.labels[d].textContent = name === 'drums' ? Chip.DRUM_LABELS[DRUM_ROWS[d]] : Chip.rowLabel(state.song, name, rowOf(name, d));
    }
  }

  function paintGrid(name) {
    var u = ui[name], def = Chip.TRACKS[name];
    for (var d = 0; d < u.cells.length; d++) {
      var row = rowOf(name, d);
      for (var s = 0; s < STEPS; s++) {
        var c = u.cells[d][s], on = isOn(name, row, s);
        c.classList.toggle('on', on);
        c.setAttribute('aria-pressed', String(on));
        c.setAttribute('aria-label', def.label + ' ' + u.labels[d].textContent + ', step ' + (s + 1));
      }
    }
  }

  function paintCursor(name, hide) {
    var u = ui[name];
    for (var d = 0; d < u.cells.length; d++) for (var s = 0; s < STEPS; s++) u.cells[d][s].classList.remove('cursor');
    if (!hide) u.cells[u.cursor.d][u.cursor.s].classList.add('cursor');
  }

  function setCell(name, row, step, on) {
    var song = state.song, tr = song.tracks[name];
    if (name === 'drums') {
      tr.bars[state.bar][DRUM_ROWS[row]][step] = on ? 1 : 0;
    } else {
      var before = tr.bars[state.bar][step];
      tr.bars[state.bar][step] = on ? row : EMPTY;
      if (on && before !== row) engine.preview(song, name, row);
    }
    paintGrid(name);
    changed();
  }

  function toggleCell(name, row, step) {
    pushUndo();
    setCell(name, row, step, !isOn(name, row, step));
  }

  /* One bar of the grid, built once per song shape. */
  function wireGrid(name) {
    var u = ui[name], grid = u.grid, paint = null;

    function cellFrom(node) {
      var c = node && node.closest ? node.closest('.cell') : null;
      return c && grid.contains(c) ? c : null;
    }

    grid.addEventListener('pointerdown', function (e) {
      if (e.button) return;
      var c = cellFrom(e.target);
      if (!c) return;
      e.preventDefault();
      var row = +c.dataset.row, step = +c.dataset.step, on = !isOn(name, row, step);
      toggleCell(name, row, step);
      if (e.pointerType === 'mouse') {
        paint = { mode: on, row: row, step: step };
        try { grid.setPointerCapture(e.pointerId); } catch (err) { /* not capturable */ }
      }
    });

    grid.addEventListener('pointermove', function (e) {
      if (!paint) return;
      var c = cellFrom(document.elementFromPoint(e.clientX, e.clientY));
      if (!c) return;
      var row = +c.dataset.row, step = +c.dataset.step;
      if (row === paint.row && step === paint.step) return;
      paint.row = row; paint.step = step;
      if (paint.mode) { if (!isOn(name, row, step)) setCell(name, row, step, true); }
      else if (isOn(name, row, step)) setCell(name, row, step, false);
    });

    function endPaint() { paint = null; }
    grid.addEventListener('pointerup', endPaint);
    grid.addEventListener('pointercancel', endPaint);
    grid.addEventListener('lostpointercapture', endPaint);
    grid.addEventListener('contextmenu', function (e) { e.preventDefault(); });

    grid.addEventListener('keydown', function (e) {
      var cur = u.cursor, rows = u.cells.length, k = e.key, known = true;
      if (k === 'ArrowLeft') cur.s = (cur.s + STEPS - 1) % STEPS;
      else if (k === 'ArrowRight') cur.s = (cur.s + 1) % STEPS;
      else if (k === 'ArrowUp') cur.d = Math.max(0, cur.d - 1);
      else if (k === 'ArrowDown') cur.d = Math.min(rows - 1, cur.d + 1);
      else if (k === ' ' || k === 'Enter') toggleCell(name, rowOf(name, cur.d), cur.s);
      else if (k === 'Delete' || k === 'Backspace') { if (isOn(name, rowOf(name, cur.d), cur.s)) toggleCell(name, rowOf(name, cur.d), cur.s); }
      else known = false;
      if (!known) return;
      e.preventDefault();
      e.stopPropagation();
      paintCursor(name);
    });
    grid.addEventListener('focus', function () { paintCursor(name); });
    grid.addEventListener('blur', function () { paintCursor(name, true); });
  }

  /* ================= track panels ================= */

  function select(options) {
    var s = el('select');
    options.forEach(function (o) {
      var op = el('option', null, o[1]);
      op.value = o[0];
      s.appendChild(op);
    });
    return s;
  }

  function range(min, max) {
    var r = el('input');
    r.type = 'range'; r.min = min; r.max = max; r.step = 1;
    return r;
  }

  function ctl(label, input) {
    var l = el('label', 'ctl');
    l.appendChild(el('span', 'ctl-name', label));
    l.appendChild(input);
    return l;
  }

  /* Remembers the song as it was when an input is first touched, so one drag = one undo step. */
  function remember(input) {
    ['pointerdown', 'keydown', 'focus'].forEach(function (ev) {
      input.addEventListener(ev, function () { if (!pending.has(input)) pending.set(input, snapshot()); });
    });
    input.addEventListener('blur', function () { pending.delete(input); });
  }

  function commit(input) {
    var snap = pending.get(input);
    if (snap) { pending.delete(input); pushUndo(snap); }
  }

  function onSlider(input, apply) {
    input.addEventListener('input', function () { apply(+input.value); changed(); });
    input.addEventListener('change', function () { commit(input); });
    remember(input);
  }

  function onPicker(input, apply) {
    input.addEventListener('change', function () { commit(input); apply(input.value); changed(); });
    remember(input);
  }

  function onText(input, apply) {
    input.addEventListener('input', function () { apply(input.value); changed(); });
    input.addEventListener('change', function () { commit(input); });
    remember(input);
  }

  function updateSub(name) {
    var s = state.song, t = s.tracks[name], u = ui[name];
    if (name === 'drums') { u.sub.textContent = 'kick · snare · hat · open hat'; return; }
    var rows = Chip.rowsFor(s, name);
    u.sub.textContent = Chip.WAVE_LABELS[t.wave] + ' · ' + Chip.rowLabel(s, name, 0) + '–' + Chip.rowLabel(s, name, rows - 1);
  }

  function setFold(name, folded) {
    var u = ui[name];
    u.folded = folded;
    u.panel.classList.toggle('folded', folded);
    u.fold.textContent = folded ? '+' : '–';
    u.fold.setAttribute('aria-expanded', String(!folded));
    u.fold.setAttribute('aria-label', (folded ? 'show ' : 'hide ') + Chip.TRACKS[name].label);
    var map = {};
    ALL_TRACKS.forEach(function (n) { map[n] = !!ui[n].folded; });
    store.set(KEY_FOLD, JSON.stringify(map));
  }

  function buildTrack(name) {
    var def = Chip.TRACKS[name], panel = $('track-' + name), isNote = name !== 'drums';
    var u = ui[name] = { panel: panel, cells: [], labels: [], ticks: [], ctl: {}, cursor: { d: 0, s: 0 }, folded: false };

    var head = el('div', 'panel-head');
    head.appendChild(el('span', 'ph-title', '┌─[ ' + def.label + ' ]─┐'));
    u.sub = el('span', 'ph-sub');
    head.appendChild(u.sub);
    u.fold = el('button', 'fold', '–');
    u.fold.type = 'button';
    u.fold.addEventListener('click', function () { setFold(name, !u.folded); });
    head.appendChild(u.fold);
    panel.appendChild(head);

    var tools = el('div', 'tools');
    if (isNote) {
      u.ctl.wave = select(def.waves.map(function (w) { return [w, Chip.WAVE_LABELS[w]]; }));
      u.ctl.wave.dataset.ctl = 'wave';
      tools.appendChild(ctl('wave', u.ctl.wave));
      onPicker(u.ctl.wave, function (v) { state.song.tracks[name].wave = v; updateSub(name); });
    }
    u.ctl.vol = range(0, 100);
    u.ctl.vol.dataset.ctl = 'vol';
    tools.appendChild(ctl('vol', u.ctl.vol));
    onSlider(u.ctl.vol, function (v) { state.song.tracks[name].vol = v; engine.setMix(state.song); });

    if (isNote) {
      u.ctl.len = select(Chip.LENGTHS.map(function (n) { return [n, n + (n === 1 ? ' step' : ' steps')]; }));
      u.ctl.len.dataset.ctl = 'len';
      tools.appendChild(ctl('len', u.ctl.len));
      onPicker(u.ctl.len, function (v) { state.song.tracks[name].len = +v; });
      u.ctl.oct = select([[-1, '−1'], [0, '0'], [1, '+1']]);
      u.ctl.oct.dataset.ctl = 'oct';
      tools.appendChild(ctl('oct', u.ctl.oct));
      onPicker(u.ctl.oct, function (v) { state.song.tracks[name].oct = +v; paintLabels(name); paintGrid(name); updateSub(name); });
    }

    u.ctl.mute = el('button', 'btn mini', 'mute');
    u.ctl.mute.type = 'button';
    u.ctl.mute.dataset.ctl = 'mute';
    u.ctl.mute.addEventListener('click', function () {
      pushUndo();
      state.song.tracks[name].mute = !state.song.tracks[name].mute;
      engine.setMix(state.song);
      syncTrack(name);
      changed();
    });
    tools.appendChild(u.ctl.mute);

    var clear = el('button', 'btn mini', 'clear');
    clear.type = 'button';
    clear.dataset.ctl = 'clear';
    clear.setAttribute('aria-label', 'clear ' + def.label + ' in this bar');
    clear.addEventListener('click', function () {
      pushUndo();
      var tr = state.song.tracks[name], bar = tr.bars[state.bar];
      if (isNote) { for (var i = 0; i < STEPS; i++) bar[i] = EMPTY; }
      else DRUM_ROWS.forEach(function (r) { for (var j = 0; j < STEPS; j++) bar[r][j] = 0; });
      paintGrid(name);
      changed();
    });
    tools.appendChild(clear);

    if (name === 'lead') {
      var rnd = el('button', 'btn mini', 'random');
      rnd.type = 'button';
      rnd.dataset.ctl = 'random';
      rnd.setAttribute('aria-label', 'random melody for this bar');
      rnd.addEventListener('click', function () {
        pushUndo();
        state.song.tracks.lead.bars[state.bar] = Chip.randomLead(state.song, state.bar);
        paintGrid('lead');
        changed();
        toast('new melody on bar ' + 'AB'[state.bar]);
      });
      tools.appendChild(rnd);
    }
    panel.appendChild(tools);

    u.grid = el('div', 'grid');
    u.grid.tabIndex = 0;
    u.grid.setAttribute('role', 'group');
    u.grid.setAttribute('aria-label', def.label + ' grid: arrow keys move, enter toggles');
    panel.appendChild(u.grid);
    wireGrid(name);
  }

  function syncTrack(name) {
    var u = ui[name], t = state.song.tracks[name];
    if (u.ctl.wave) u.ctl.wave.value = t.wave;
    u.ctl.vol.value = t.vol;
    if (u.ctl.len) u.ctl.len.value = t.len;
    if (u.ctl.oct) u.ctl.oct.value = t.oct;
    u.ctl.mute.setAttribute('aria-pressed', String(!!t.mute));
    u.ctl.mute.textContent = t.mute ? 'muted' : 'mute';
    updateSub(name);
  }

  function rebuildGrids() {
    var focused = ALL_TRACKS.filter(function (n) { return ui[n].grid === document.activeElement; })[0];
    ALL_TRACKS.forEach(function (name) { buildGrid(name); });
    state.nowCol = -1;
    paintHead();
    if (focused) ui[focused].grid.focus();
  }

  /* ================= global controls ================= */

  function syncControls() {
    var s = state.song;
    $('bpm').value = s.bpm; $('bpm-out').textContent = s.bpm;
    $('swing').value = s.swing; $('swing-out').textContent = s.swing + '%';
    $('key').value = s.key; $('scale').value = s.scale; $('loop').value = s.loop;
    $('name').value = s.name; $('author').value = s.author;
    ALL_TRACKS.forEach(syncTrack);
  }

  /* After the whole song was replaced (undo, redo, preset, link): redraw everything. */
  function afterLoad() {
    rebuildGrids();
    syncControls();
    engine.setMix(state.song);
    changed();
  }

  function wireControls() {
    var key = $('key'), scale = $('scale'), loop = $('loop');
    Chip.NOTE_NAMES.forEach(function (n, i) { var o = el('option', null, n); o.value = i; key.appendChild(o); });
    Chip.SCALE_IDS.forEach(function (id) { var o = el('option', null, Chip.SCALES[id].label); o.value = id; scale.appendChild(o); });
    Chip.LOOPS.forEach(function (l) { var o = el('option', null, l === 'AB' ? 'A + B' : 'bar ' + l); o.value = l; loop.appendChild(o); });

    onSlider($('bpm'), function (v) { state.song.bpm = v; $('bpm-out').textContent = v; });
    onSlider($('swing'), function (v) { state.song.swing = v; $('swing-out').textContent = v + '%'; });
    onPicker(key, function (v) {
      state.song.key = +v;
      Chip.NOTE_TRACKS.forEach(function (n) { paintLabels(n); paintGrid(n); updateSub(n); });
    });
    onPicker(scale, function (v) {
      // A different scale has a different number of rows: drop notes that no longer fit.
      state.song.scale = v;
      setSong(Chip.sanitize(state.song));
      afterLoad();
    });
    onPicker(loop, function (v) { state.song.loop = v; });
    onText($('name'), function (v) { state.song.name = v; });
    onText($('author'), function (v) { state.song.author = v; });

    $('play').addEventListener('click', function () { if (state.playing) stop(); else play(); });
    document.querySelectorAll('[data-bar]').forEach(function (b) {
      b.addEventListener('click', function () { setBar(+b.dataset.bar); });
    });

    document.querySelectorAll('[data-preset]').forEach(function (b) {
      b.addEventListener('click', function () {
        pushUndo();
        setSong(b.dataset.preset === 'blank' ? Chip.blank() : Chip.demo(+b.dataset.preset));
        afterLoad();
        toast('loaded "' + state.song.name + '" — undo brings your tune back');
      });
    });

    $('undo').addEventListener('click', undo);
    $('redo').addEventListener('click', redo);

    var clearAll = $('clear-all'), armed = false, armTimer = 0;
    function disarm() { armed = false; clearTimeout(armTimer); clearAll.textContent = 'clear all'; clearAll.classList.remove('armed'); }
    clearAll.addEventListener('click', function () {
      if (!armed) {
        armed = true; clearAll.textContent = 'sure? tap again'; clearAll.classList.add('armed');
        armTimer = setTimeout(disarm, 2600);
        return;
      }
      disarm();
      var old = state.song, s = Chip.blank(old.name);
      s.author = old.author; s.bpm = old.bpm; s.swing = old.swing; s.key = old.key; s.scale = old.scale; s.loop = old.loop;
      pushUndo();
      setSong(s);
      afterLoad();
      toast('cleared — undo brings it back');
    });

    $('share').addEventListener('click', share);
    $('copy').addEventListener('click', function () { copyShare(); });
    $('download').addEventListener('click', download);

    document.querySelectorAll('[data-theme-btn]').forEach(function (b) {
      b.addEventListener('click', function () { setTheme(b.dataset.themeBtn); });
    });
  }

  function setTheme(name) {
    if (!THEME_BG[name]) name = 'green';
    document.documentElement.setAttribute('data-theme', name);
    document.querySelectorAll('[data-theme-btn]').forEach(function (b) {
      b.setAttribute('aria-pressed', String(b.dataset.themeBtn === name));
    });
    var meta = document.querySelector('meta[name="theme-color"]');
    if (meta) meta.setAttribute('content', THEME_BG[name]);
    store.set(KEY_THEME, name);
  }

  /* ================= transport ================= */

  function setBar(bar) {
    state.bar = bar;
    document.querySelectorAll('[data-bar]').forEach(function (b) {
      b.setAttribute('aria-pressed', String(+b.dataset.bar === bar));
    });
    ALL_TRACKS.forEach(paintGrid);
    paintHead();
    updateStatus();
  }

  /* Lights the step that is sounding. When it is the other bar that plays, the column is
     shown dimmed, so the beat stays visible without pretending the notes on screen are heard. */
  function paintHead() {
    var h = state.head, col = h ? h.step : -1, other = !!h && h.bar !== state.bar;
    ALL_TRACKS.forEach(function (name) {
      var u = ui[name], d;
      if (state.nowCol >= 0) {
        for (d = 0; d < u.cells.length; d++) {
          u.cells[d][state.nowCol].classList.remove('now');
          u.cells[d][state.nowCol].classList.remove('other');
        }
        u.ticks[state.nowCol].classList.remove('now');
      }
      if (col >= 0) {
        for (d = 0; d < u.cells.length; d++) {
          u.cells[d][col].classList.add('now');
          u.cells[d][col].classList.toggle('other', other);
        }
        u.ticks[col].classList.add('now');
      }
    });
    state.nowCol = col;
  }

  function updateStatus() {
    var s = state.song, out = $('status');
    if (!state.playing) {
      out.textContent = '■ stopped · bar ' + 'AB'[state.bar] + ' · ' + s.bpm + ' bpm';
      return;
    }
    var h = state.head;
    if (!h) { out.textContent = '▶ starting…'; return; }
    var text = '▶ bar ' + 'AB'[h.bar] + ' · step ' + pad2(h.step + 1) + '/16', names = [];
    Chip.NOTE_TRACKS.forEach(function (name) {
      var tr = s.tracks[name], row = tr.bars[h.bar][h.step];
      if (row >= 0 && !tr.mute) names.push(Chip.rowLabel(s, name, row));
    });
    if (names.length) text += ' · ' + names.join(' ');
    out.textContent = text;
  }

  function drawSpectrum(levels) {
    var lines = [];
    for (var r = SPEC_ROWS - 1; r >= 0; r--) {
      var line = '';
      for (var i = 0; i < SPEC_COLS; i++) {
        var v = levels[i] * SPEC_ROWS, full = Math.floor(v);
        line += r < full ? '█' : r === full ? RAMP[Math.min(7, Math.floor((v - full) * 8))] : ' ';
      }
      lines.push(line);
    }
    spectrum.textContent = lines.join('\n');
  }

  /* The spectrum is plain text: size the font so the columns exactly fill the panel. */
  function fitSpectrum() {
    var w = spectrum.parentNode.clientWidth;
    spectrum.style.fontSize = Math.max(7, Math.min(18, Math.floor(w / SPEC_COLS / 0.6))) + 'px';
  }

  function drawIdle() {
    var flat = [];
    for (var i = 0; i < SPEC_COLS; i++) flat.push(0);
    drawSpectrum(flat);
  }

  function frame() {
    if (!state.playing) return;
    var d = engine.display();
    if (d) {
      state.head = Chip.positionOf(state.song, d.n);
      paintHead();
      updateStatus();
    }
    drawSpectrum(engine.levels(SPEC_COLS));
    state.raf = raf(frame);
  }

  function play() {
    if (state.playing) return;
    var at = Chip.chainOf(state.song).indexOf(state.bar);
    if (!engine.play(state.song, at >= 0 ? at : 0)) { toast('this browser cannot play Web Audio'); return; }
    state.playing = true;
    state.head = null;
    $('play').textContent = '■ stop';
    $('play').setAttribute('aria-pressed', 'true');
    updateStatus();
    caf(state.raf);
    state.raf = raf(frame);
  }

  function stop() {
    if (state.playing) engine.stop();
    state.playing = false;
    caf(state.raf);
    state.head = null;
    paintHead();
    drawIdle();
    updateStatus();
    $('play').textContent = '▶ play';
    $('play').setAttribute('aria-pressed', 'false');
  }

  /* ================= share and export ================= */

  var toastTimer = 0;
  function toast(msg) {
    var t = $('toast');
    t.textContent = msg;
    t.classList.add('show');
    clearTimeout(toastTimer);
    toastTimer = setTimeout(function () { t.classList.remove('show'); }, 2600);
  }

  function shareUrl() { return window.location.href.split('#')[0] + '#s=' + Chip.encode(state.song); }

  function refreshShare() {
    if (!$('share-row').hidden) $('share-url').value = shareUrl();
  }

  function copyText(text) {
    if (navigator.clipboard && navigator.clipboard.writeText) {
      return navigator.clipboard.writeText(text).then(function () { return true; }, function () { return legacyCopy(text); });
    }
    return Promise.resolve(legacyCopy(text));
  }

  function legacyCopy(text) {
    var f = $('share-url');
    f.value = text;
    f.focus();
    f.select();
    try { return document.execCommand('copy'); } catch (e) { return false; }
  }

  function copyShare() {
    var url = shareUrl();
    $('share-row').hidden = false;
    $('share-url').value = url;
    return copyText(url).then(function (ok) {
      toast(ok ? 'link copied — paste it anywhere' : 'link ready — copy it from the box');
    });
  }

  function share() { copyShare(); }

  function download() {
    var btn = $('download'), label = btn.textContent, loops = +$('loops').value || 4;
    btn.disabled = true;
    btn.textContent = 'rendering…';
    function restore() { btn.disabled = false; btn.textContent = label; }
    Sound.renderWav(state.song, loops).then(function (bytes) {
      var blob = new Blob([bytes], { type: 'audio/wav' }), url = URL.createObjectURL(blob);
      var a = el('a');
      a.href = url;
      a.download = (state.song.name.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '') || 'tune') + '.wav';
      document.body.appendChild(a);
      a.click();
      a.remove();
      setTimeout(function () { URL.revokeObjectURL(url); }, 5000);
      toast('saved ' + a.download + ' (' + Math.round(bytes.length / 1024) + ' KB)');
    }, function (err) {
      toast('could not render: ' + (err && err.message ? err.message : err));
    }).then(restore, restore);
  }

  /* ================= keyboard ================= */

  function wireKeys() {
    // Some browsers only unlock audio on pointerup / touchend, not on pointerdown.
    function unlock() { if (engine.ctx && engine.ctx.state === 'suspended') engine.ctx.resume(); }
    ['pointerup', 'touchend', 'click', 'keydown'].forEach(function (ev) {
      document.addEventListener(ev, unlock, true);
    });

    document.addEventListener('keydown', function (e) {
      var t = e.target, tag = t && t.tagName;
      var typing = tag === 'INPUT' || tag === 'SELECT' || tag === 'TEXTAREA' || (t && t.isContentEditable);
      if ((e.ctrlKey || e.metaKey) && !e.altKey) {
        var k = (e.key || '').toLowerCase();
        if (k === 'z') { e.preventDefault(); if (e.shiftKey) redo(); else undo(); }
        else if (k === 'y') { e.preventDefault(); redo(); }
        return;
      }
      if (typing || e.repeat || e.altKey) return;
      if (e.key === ' ' && !(t && t.closest && t.closest('button, a, .grid'))) {
        e.preventDefault();
        if (state.playing) stop(); else play();
      }
    });
  }

  /* ================= start ================= */

  function loadInitial() {
    var saved = null;
    try { saved = JSON.parse(store.get(KEY_SONG) || 'null'); } catch (e) { saved = null; }
    if (saved && typeof saved !== 'object') saved = null;
    var own = saved ? Chip.sanitize(saved) : null;

    var shared = Chip.parseHash(window.location.hash);
    if (shared) {
      // A link wins over the saved tune, but the saved one stays one undo away.
      if (own) state.undo.push(JSON.stringify(own));
      setSong(shared);
      toast('loaded a shared tune: ' + shared.name + (own ? ' — undo returns to your own' : ''));
      return;
    }
    if (/[#&]s=/.test(window.location.hash)) toast('that share link is damaged — showing your own tune');
    setSong(own || Chip.demo(0));
  }

  function init() {
    spectrum = $('spectrum');
    fitSpectrum();
    window.addEventListener('resize', fitSpectrum);
    if (document.fonts && document.fonts.ready) document.fonts.ready.then(fitSpectrum);
    setTheme(store.get(KEY_THEME) || 'green');
    ALL_TRACKS.forEach(buildTrack);
    wireControls();
    wireKeys();

    var folded = {};
    try { folded = JSON.parse(store.get(KEY_FOLD) || '{}') || {}; } catch (e) { folded = {}; }
    ALL_TRACKS.forEach(function (n) { if (folded[n]) setFold(n, true); });

    loadInitial();
    rebuildGrids();
    syncControls();
    drawIdle();
    updateStatus();
    updateUndoButtons();
    updateTitle();

    // Someone pasted a different share link into the same tab.
    window.addEventListener('hashchange', function () {
      var shared = Chip.parseHash(window.location.hash);
      if (!shared) return;
      pushUndo();
      setSong(shared);
      afterLoad();
      toast('loaded a shared tune: ' + shared.name);
    });
  }

  init();
})();
