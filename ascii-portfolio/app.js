/* ascii-portfolio — self-modifying ASCII engine + live git status
   by Shado-Maple. No build step, no dependencies. */
(function () {
  'use strict';

  /* ───────────── config ───────────── */
  const USER = 'Shado-Maple';
  const PROXY_URL = './api/github';        // cached server-side proxy (Vercel function)
  const SNAPSHOT_URL = './data/github.json'; // last data committed to the repo
  const SYNC_MS = 5 * 60 * 1000;   // github sync
  const MUTATE_MS = 30 * 1000;     // self-modification tick
  const CACHE_KEY = 'ascii-portfolio:gh:v2:' + USER;
  const THEME_KEY = 'ascii-portfolio:theme';
  const THEMES = ['matrix', 'amber', 'cyan'];
  const THEME_COLOR = { matrix: '#00ff88', amber: '#ffb000', cyan: '#00e5ff' };
  const SELF_REPO = 'ascii-portfolio';

  const $ = (s) => document.querySelector(s);
  const rand = (a, b) => Math.floor(Math.random() * (b - a + 1)) + a;
  const pick = (arr) => arr[Math.floor(Math.random() * arr.length)];
  const esc = (s) => String(s == null ? '' : s).replace(/[&<>"']/g, (c) => (
    { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]
  ));
  const nowStr = () => new Date().toLocaleTimeString('en-GB', { hour12: false });
  const pad = (s, n) => (String(s) + ' '.repeat(n)).slice(0, n);

  function ago(iso) {
    const s = Math.max(0, (Date.now() - new Date(iso).getTime()) / 1000);
    if (s < 60) return Math.floor(s) + 's ago';
    if (s < 3600) return Math.floor(s / 60) + 'm ago';
    if (s < 86400) return Math.floor(s / 3600) + 'h ago';
    if (s < 86400 * 30) return Math.floor(s / 86400) + 'd ago';
    if (s < 86400 * 365) return Math.floor(s / 86400 / 30) + 'mo ago';
    return Math.floor(s / 86400 / 365) + 'y ago';
  }

  /* ───────────── 5x5 ascii font ───────────── */
  const FONT = {
    A: ['.###.', '#...#', '#####', '#...#', '#...#'],
    B: ['####.', '#...#', '####.', '#...#', '####.'],
    C: ['.###.', '#....', '#....', '#....', '.###.'],
    D: ['####.', '#...#', '#...#', '#...#', '####.'],
    E: ['#####', '#....', '####.', '#....', '#####'],
    F: ['#####', '#....', '####.', '#....', '#....'],
    G: ['.###.', '#....', '#.###', '#...#', '.###.'],
    H: ['#...#', '#...#', '#####', '#...#', '#...#'],
    I: ['#####', '..#..', '..#..', '..#..', '#####'],
    J: ['..###', '...#.', '...#.', '...#.', '.###.'],
    K: ['#...#', '#..#.', '###..', '#..#.', '#...#'],
    L: ['#....', '#....', '#....', '#....', '#####'],
    M: ['#...#', '##.##', '#.#.#', '#...#', '#...#'],
    N: ['#...#', '##..#', '#.#.#', '#..##', '#...#'],
    O: ['.###.', '#...#', '#...#', '#...#', '.###.'],
    P: ['####.', '#...#', '####.', '#....', '#....'],
    Q: ['.###.', '#...#', '#.#.#', '#..#.', '.##.#'],
    R: ['####.', '#...#', '####.', '#..#.', '#...#'],
    S: ['.####', '#....', '.###.', '....#', '####.'],
    T: ['#####', '..#..', '..#..', '..#..', '..#..'],
    U: ['#...#', '#...#', '#...#', '#...#', '.###.'],
    V: ['#...#', '#...#', '#...#', '.#.#.', '..#..'],
    W: ['#...#', '#...#', '#.#.#', '##.##', '#...#'],
    X: ['#...#', '.#.#.', '..#..', '.#.#.', '#...#'],
    Y: ['#...#', '.#.#.', '..#..', '..#..', '..#..'],
    Z: ['#####', '...#.', '..#..', '.#...', '#####'],
    0: ['.###.', '#...#', '#.#.#', '#...#', '.###.'],
    1: ['..#..', '.##..', '..#..', '..#..', '.###.'],
    2: ['####.', '....#', '.###.', '#....', '#####'],
    3: ['####.', '....#', '.###.', '....#', '####.'],
    4: ['#..#.', '#..#.', '#####', '...#.', '...#.'],
    5: ['#####', '#....', '####.', '....#', '####.'],
    6: ['.###.', '#....', '####.', '#...#', '.###.'],
    7: ['#####', '....#', '...#.', '..#..', '..#..'],
    8: ['.###.', '#...#', '.###.', '#...#', '.###.'],
    9: ['.###.', '#...#', '.####', '....#', '.###.'],
    '!': ['..#..', '..#..', '..#..', '.....', '..#..'],
    '?': ['.###.', '....#', '...#.', '.....', '..#..'],
    '+': ['.....', '..#..', '.###.', '..#..', '.....'],
    '-': ['.....', '.....', '.###.', '.....', '.....'],
    '>': ['#....', '.#...', '..#..', '.#...', '#....'],
    '<': ['....#', '...#.', '..#..', '...#.', '....#'],
    ' ': ['.....', '.....', '.....', '.....', '.....']
  };
  const BLOCK = '█';
  const GLITCH = '░▒▓#%&@$*+=-<>\\/|}{01';
  const CHAR_ASPECT = 0.6; // JetBrains Mono advance width / em

  function buildWord(word) {
    let chars = word.toUpperCase().split('').map((ch) => (FONT[ch] ? ch : ' '));
    while (chars.length && chars[0] === ' ') chars.shift();
    while (chars.length && chars[chars.length - 1] === ' ') chars.pop();
    if (!chars.length) chars = ['?'];
    const rows = 10;
    const cols = chars.length * 10 + (chars.length - 1) * 2;
    const tgt = Array.from({ length: rows }, () => Array(cols).fill(' '));
    chars.forEach((ch, i) => {
      const g = FONT[ch];
      const c0 = i * 12;
      for (let r = 0; r < 5; r++) {
        for (let c = 0; c < 5; c++) {
          const v = g[r][c] === '#' ? BLOCK : ' ';
          tgt[r * 2][c0 + c * 2] = v;
          tgt[r * 2][c0 + c * 2 + 1] = v;
          tgt[r * 2 + 1][c0 + c * 2] = v;
          tgt[r * 2 + 1][c0 + c * 2 + 1] = v;
        }
      }
    });
    return { rows: rows, cols: cols, tgt: tgt };
  }

  /* ───────────── hero engine (self-modifying) ───────────── */
  // Blocks are drawn with CSS (not font glyphs) so the art stays solid on
  // every device, even before the webfont has loaded.
  const heroEl = $('#hero-ascii');
  const hero = { rows: 0, cols: 0, tgt: [], cur: [], word: '' };
  let mouseCell = null;
  let heroHoldUntil = 0;

  function renderHero() {
    let html = '';
    for (let r = 0; r < hero.rows; r++) {
      for (let c = 0; c < hero.cols; c++) {
        const ch = hero.cur[r][c];
        const settled = ch === hero.tgt[r][c];
        if (ch === BLOCK) html += settled ? '<i class="b"></i>' : '<i class="b gl"></i>';
        else if (settled) html += ch;
        else html += '<span class="gl">' + esc(ch) + '</span>';
      }
      if (r < hero.rows - 1) html += '\n';
    }
    heroEl.innerHTML = html;
  }

  function fitHero() {
    if (!hero.cols) return;
    const box = heroEl.parentElement;
    const avail = box ? box.clientWidth : heroEl.clientWidth;
    if (!avail) return;
    const size = Math.max(5, Math.min(16, avail / (hero.cols * CHAR_ASPECT)));
    heroEl.style.fontSize = size.toFixed(2) + 'px';
  }

  function setWord(word, opts) {
    opts = opts || {};
    const b = buildWord(word);
    hero.word = word;
    hero.rows = b.rows;
    hero.cols = b.cols;
    hero.tgt = b.tgt;
    hero.cur = b.tgt.map((row) => row.map(() => (opts.instant ? BLOCK : pick(GLITCH))));
    fitHero();
    renderHero();
  }

  function glitchBurst(n) {
    if (!hero.rows) return;
    for (let i = 0; i < n; i++) {
      hero.cur[rand(0, hero.rows - 1)][rand(0, hero.cols - 1)] = pick(GLITCH);
    }
    renderHero();
  }

  function stepHero() {
    if (!hero.rows) return;
    for (let i = 0; i < 60; i++) {
      const r = rand(0, hero.rows - 1);
      const c = rand(0, hero.cols - 1);
      if (hero.cur[r][c] !== hero.tgt[r][c]) {
        hero.cur[r][c] = Math.random() < 0.5 ? hero.tgt[r][c] : pick(GLITCH);
      }
    }
    if (Math.random() < 0.2) {
      hero.cur[rand(0, hero.rows - 1)][rand(0, hero.cols - 1)] = pick(GLITCH);
    }
    if (mouseCell) {
      for (let dr = -3; dr <= 3; dr++) {
        for (let dc = -4; dc <= 4; dc++) {
          const r = mouseCell.r + dr;
          const c = mouseCell.c + dc;
          if (r < 0 || c < 0 || r >= hero.rows || c >= hero.cols) continue;
          if (Math.random() < 0.35) hero.cur[r][c] = pick(GLITCH);
        }
      }
    }
    renderHero();
  }

  heroEl.addEventListener('mousemove', (e) => {
    if (!hero.rows) return;
    const rect = heroEl.getBoundingClientRect();
    const cw = rect.width / hero.cols;
    mouseCell = {
      r: Math.floor((e.clientY - rect.top) / (rect.height / hero.rows)),
      c: Math.floor((e.clientX - rect.left) / cw)
    };
  });
  heroEl.addEventListener('mouseleave', () => { mouseCell = null; });
  window.addEventListener('resize', fitHero);

  /* ───────────── themes ───────────── */
  let userPickedTheme = false;
  function setTheme(name, byUser) {
    if (!THEMES.includes(name)) return false;
    document.documentElement.dataset.theme = name;
    $('#theme-name').textContent = name;
    try { localStorage.setItem(THEME_KEY, name); } catch (e) {}
    if (byUser) userPickedTheme = true;
    return true;
  }
  function nextTheme(byUser) {
    const cur = document.documentElement.dataset.theme || 'matrix';
    const name = THEMES[(THEMES.indexOf(cur) + 1) % THEMES.length];
    setTheme(name, byUser);
    return name;
  }
  $('#theme-btn').addEventListener('click', () => {
    const n = nextTheme(true);
    selfMod('theme → ' + n + ' (manual)');
  });

  /* ───────────── background ascii rain ───────────── */
  const cv = $('#ascii-rain');
  const ctx = cv.getContext('2d');
  const rain = { cols: [], cw: 9 };
  const RAIN_CHARS = '01{}[]<>/\\|=+-*#$%&@git';
  const reduceMotion = window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches;

  function initRain() {
    cv.width = window.innerWidth;
    cv.height = window.innerHeight;
    ctx.font = '14px "JetBrains Mono", monospace';
    rain.cw = ctx.measureText('0').width || 9;
    const n = Math.ceil(cv.width / rain.cw);
    rain.cols = Array.from({ length: n }, () => ({
      y: rand(-cv.height, 0), speed: rand(2, 9)
    }));
  }
  function drawRain() {
    ctx.fillStyle = 'rgba(0,0,0,0.14)';
    ctx.fillRect(0, 0, cv.width, cv.height);
    ctx.fillStyle = THEME_COLOR[document.documentElement.dataset.theme] || '#00ff88';
    rain.cols.forEach((col, i) => {
      col.y += col.speed;
      if (col.y - 300 > cv.height) { col.y = rand(-500, 0); col.speed = rand(2, 9); }
      for (let k = 0; k < 3; k++) {
        const y = col.y - k * 14;
        if (y > -14 && y < cv.height) ctx.fillText(pick(RAIN_CHARS), i * rain.cw, y);
      }
    });
  }

  /* ───────────── github data ───────────── */
  // state.source: 'live' (proxy or api), 'snapshot' (data/github.json), 'cache' (localStorage)
  let state = null;

  const isState = (j) => !!(j && j.user && Array.isArray(j.repos) && Array.isArray(j.commits));

  // 1) cached server-side proxy: avoids GitHub's per-IP rate limit for visitors
  async function fromProxy() {
    if (!/^https?:$/.test(location.protocol)) return null;
    const r = await fetch(PROXY_URL, { headers: { Accept: 'application/json' } });
    if (!r.ok) return null;
    const j = await r.json();
    return isState(j) ? j : null;
  }

  // 2) GitHub's API straight from the browser (same module the server uses)
  async function fromApi() {
    const mod = await import('./lib/github-data.mjs');
    const s = await mod.fetchState();
    s.source = 'live';
    return s;
  }

  // 3) the snapshot committed to the repo (refreshed by a GitHub Action)
  async function fromSnapshot() {
    const r = await fetch(SNAPSHOT_URL, { cache: 'no-cache' });
    if (!r.ok) return null;
    const j = await r.json();
    return isState(j) ? j : null;
  }

  // Every commit fetched from the most recently pushed repos, newest first.
  function commits() {
    return (state && state.commits) || [];
  }

  function commitsSince(days) {
    const cutoff = Date.now() - days * 86400 * 1000;
    return commits().filter((c) => new Date(c.date).getTime() >= cutoff);
  }

  function commitsLast30d() {
    return commitsSince(30).length;
  }

  function contribGraph() {
    const weeks = 16;
    const today = new Date(); today.setHours(0, 0, 0, 0);
    const dow = (today.getDay() + 6) % 7;
    const end = new Date(today); end.setDate(today.getDate() + (6 - dow));
    const start = new Date(end); start.setDate(end.getDate() - (weeks * 7 - 1));
    const counts = {};
    commits().forEach((c) => {
      const d = new Date(c.date);
      const k = d.getFullYear() + '-' + (d.getMonth() + 1) + '-' + d.getDate();
      counts[k] = (counts[k] || 0) + 1;
    });
    const rows = [];
    for (let d = 0; d < 7; d++) {
      let line = '';
      for (let w = 0; w < weeks; w++) {
        const day = new Date(start); day.setDate(start.getDate() + w * 7 + d);
        if (day > today) { line += '·'; continue; }
        const k = day.getFullYear() + '-' + (day.getMonth() + 1) + '-' + day.getDate();
        const n = counts[k] || 0;
        line += n === 0 ? '░' : n < 3 ? '▒' : n < 6 ? '▓' : '█';
      }
      rows.push(line);
    }
    return rows.join('\n');
  }

  function gitStatusText() {
    const cs = commits();
    const last = cs[0];
    const branch = last ? last.branch : 'main';
    const lines = [];
    lines.push('On branch ' + branch);
    lines.push("Your branch is up to date with 'origin/" + branch + "'.");
    lines.push('');
    if (!state) return lines.concat(['(no github data yet)']).join('\n');
    if (last) {
      lines.push('last commit ' + pad(ago(last.date), 8) + ' ' + last.repo);
      lines.push('            "' + last.msg.slice(0, 40) + '"');
      lines.push('');
      lines.push('recent commits:');
      cs.slice(0, 5).forEach((c) => {
        lines.push('  ' + c.sha + ' ' + pad(ago(c.date), 8) + ' ' + c.repo.slice(0, 22));
      });
    } else {
      lines.push('no commits found yet');
    }
    const touched = new Set(commitsSince(7).map((c) => c.repo));
    lines.push('');
    lines.push('repos active (7d): ' + touched.size);
    lines.push('commits (30d):     ' + commitsLast30d());
    const recent = last && Date.now() - new Date(last.date).getTime() < 15 * 60 * 1000;
    lines.push('working tree: ' + (recent ? '● NEW COMMIT — syncing' : 'clean'));
    lines.push('data source:  ' + (state.source === 'live' ? 'github (live)' : state.source === 'snapshot' ? 'repo snapshot' : 'browser cache'));
    return lines.join('\n');
  }

  function languagesText() {
    const repos = (state && state.repos) || [];
    const counts = {};
    repos.forEach((r) => { if (r.language) counts[r.language] = (counts[r.language] || 0) + 1; });
    const entries = Object.keys(counts).sort((a, b) => counts[b] - counts[a]);
    if (!entries.length) return 'no languages detected yet — push some code!';
    const max = counts[entries[0]];
    return entries.map((lang) => {
      const n = counts[lang];
      const filled = Math.max(1, Math.round((n / max) * 10));
      return pad(lang, 12) + '[' + '█'.repeat(filled) + '░'.repeat(10 - filled) + '] ' + n + (n === 1 ? ' repo' : ' repos');
    }).join('\n') + '\n\n(primary language per repo · ' + repos.length + ' repos scanned)';
  }

  const bio = () => (state && state.user && state.user.bio) || 'no bio on github yet';

  function countUp(el, to) {
    const t0 = performance.now();
    const dur = 700;
    (function f(t) {
      const p = Math.min(1, (t - t0) / dur);
      el.textContent = Math.round(to * (1 - Math.pow(1 - p, 3)));
      if (p < 1) requestAnimationFrame(f);
    })(t0);
  }

  function syncLabel() {
    if (!state) return 'never synced';
    const t = new Date(state.fetchedAt || Date.now());
    const clock = t.toLocaleTimeString('en-GB', { hour12: false });
    const age = ago(t.toISOString());
    if (state.source === 'live') return 'live · synced ' + clock + ' (' + age + ')';
    if (state.source === 'snapshot') return 'repo snapshot · captured ' + clock + ' (' + age + ')';
    return 'browser cache · ' + age;
  }

  function renderAll(opts) {
    opts = opts || {};
    if (!state) return;
    const u = state.user || {};
    const repos = state.repos || [];
    const stars = repos.reduce((n, r) => n + (r.stargazers_count || 0), 0);

    if (opts.fresh) {
      countUp($('#stat-repos'), u.public_repos || repos.length);
      countUp($('#stat-stars'), stars);
      countUp($('#stat-followers'), u.followers || 0);
      countUp($('#stat-commits'), commitsLast30d());
    } else {
      $('#stat-repos').textContent = u.public_repos || repos.length;
      $('#stat-stars').textContent = stars;
      $('#stat-followers').textContent = u.followers || 0;
      $('#stat-commits').textContent = commitsLast30d();
    }

    $('#git-panel').textContent = gitStatusText();
    $('#contrib-graph').textContent = contribGraph();
    $('#lang-panel').textContent = languagesText();
    $('#about-bio').textContent = bio();

    const cs = commits();
    const last = cs[0];
    const dot = $('#git-dot');
    const txt = $('#git-status-text');
    if (state.source !== 'live') {
      dot.className = 'git-dot busy';
      txt.textContent = 'git status: github rate-limited — showing ' + (state.source === 'snapshot' ? 'repo snapshot' : 'cached data');
    } else if (last && Date.now() - new Date(last.date).getTime() < 15 * 60 * 1000) {
      dot.className = 'git-dot busy';
      txt.textContent = 'git status: new commit ' + ago(last.date) + ' — page re-synced';
    } else {
      dot.className = 'git-dot ok';
      txt.textContent = 'git status: clean — last commit ' + (last ? ago(last.date) : 'n/a');
    }

    const list = $('#project-list');
    if (!repos.length) {
      list.textContent = 'no public repos found';
    } else {
      list.innerHTML = repos.slice().sort((a, b) => new Date(b.pushed_at) - new Date(a.pushed_at))
        .slice(0, 6).map((r) => {
          const here = r.name.toLowerCase() === SELF_REPO;
          return '<div class="project">' +
            '<h3><a href="' + esc(r.html_url) + '" target="_blank" rel="noreferrer">' + esc(r.name) + '</a>' +
            (here ? ' <span class="badge">you are here</span>' : '') + '</h3>' +
            '<p>' + esc(r.description || 'no description — mysterious project') + '</p>' +
            '<div class="meta"><span>lang: ' + esc(r.language || 'n/a') + '</span>' +
            '<span>* ' + (r.stargazers_count || 0) + '</span>' +
            '<span>forks: ' + (r.forks_count || 0) + '</span>' +
            '<span>pushed ' + ago(r.pushed_at) + '</span></div></div>';
        }).join('');
    }
    $('#last-sync').textContent = syncLabel();
  }

  function readCache() {
    try { return JSON.parse(localStorage.getItem(CACHE_KEY) || 'null'); } catch (e) { return null; }
  }

  let syncing = false;
  async function sync(manual) {
    if (syncing) return;
    syncing = true;
    try {
      let next = null;
      try { next = await fromProxy(); } catch (e) { next = null; }
      if (!next) next = await fromApi();
      const prevTop = state && state.commits ? commits()[0] : null;
      const prevLast = prevTop ? prevTop.id : null;
      const live = next.source !== 'snapshot';
      state = {
        user: next.user,
        repos: next.repos,
        commits: next.commits,
        fetchedAt: live ? Date.now() : (next.fetchedAt || Date.now()),
        source: live ? 'live' : 'snapshot'
      };
      if (live) { try { localStorage.setItem(CACHE_KEY, JSON.stringify(state)); } catch (e) {} }
      renderAll({ fresh: true });
      const newTop = commits()[0];
      const newLast = newTop ? newTop.id : null;
      // Only a commit newer than the newest one already on screen counts as new.
      // A snapshot or a cached response that is ahead of the live feed would
      // otherwise look like a push and rewrite the hero art on every visit.
      if (prevLast && newLast && prevLast !== newLast && new Date(newTop.date) > new Date(prevTop.date)) {
        const p = newTop;
        const word = p.msg.toUpperCase().replace(/[^A-Z0-9!?+\-<> ]/g, '').trim().split(/\s+/)[0].slice(0, 7);
        setWord(word || 'PUSH!');
        heroHoldUntil = Date.now() + 60000;
        glitchBurst(60);
        selfMod('⚡ new commit on ' + p.repo + ' — hero rewrote itself to "' + (word || 'PUSH!') + '"');
      } else if (manual) {
        selfMod('synced with github — ' + (next.repos.length) + ' repos, ' + commitsLast30d() + ' commits in 30d');
      }
    } catch (err) {
      const cached = readCache();
      if (cached) {
        state = Object.assign(cached, { source: 'cache' });
        renderAll();
      } else {
        let snap = null;
        try { snap = await fromSnapshot(); } catch (e) { snap = null; }
        if (snap) {
          state = Object.assign(snap, { source: 'snapshot' });
          renderAll();
        } else {
          $('#git-panel').textContent = 'could not reach api.github.com\n(' + err.message + ')\n\nretrying in a few minutes...';
          $('#project-list').textContent = 'github api unreachable — try again later';
        }
      }
      if (manual) print('<span class="muted">sync failed: ' + esc(err.message) + '</span>');
    } finally {
      syncing = false;
    }
  }

  /* ───────────── terminal ───────────── */
  const out = $('#term-output');
  const input = $('#term-cmd');
  const history = [];
  let histIdx = -1;

  function print(html, cls) {
    const div = document.createElement('div');
    if (cls) div.className = cls;
    div.innerHTML = html;
    out.appendChild(div);
    while (out.children.length > 220) out.removeChild(out.firstChild);
    out.scrollTop = out.scrollHeight;
  }
  function selfMod(msg) {
    print('<span class="muted">[self-mod ' + nowStr() + '] ' + esc(msg) + '</span>');
    const el = $('#selfmod-last');
    if (el) el.textContent = '[' + nowStr() + '] ' + msg;
  }

  const FILES = {
    'about.txt': () => USER + ' — ' + bio() + '\nlikes: terminals, ascii art, self-modifying interfaces',
    'skills.txt': languagesText,
    'git.log': () => commits().slice(0, 12).map((c) =>
      c.sha + ' ' + pad(ago(c.date), 9) + c.repo + ' — ' + c.msg).join('\n') || '(no commits found)',
    'README.md': 'ascii-portfolio\n  a self-modifying ascii portfolio that shows live git status.\n  source: https://github.com/' + USER + '/' + SELF_REPO
  };

  const COMMANDS = {
    help: () => [
      'available commands:',
      '  whoami            who is this?',
      '  projects          list my github repos (live)',
      '  git | status      live git status panel',
      '  log               recent commits',
      '  skills            languages used across my repos (live)',
      '  contrib           ascii contribution graph',
      '  ls | cat <file>   browse files (about.txt, skills.txt, git.log, README.md)',
      '  theme [name]      matrix | amber | cyan',
      '  morph [word]      rewrite the hero ascii art',
      '  sync              re-fetch github right now',
      '  banner            print the hero art here',
      '  open <n>          open project #n in a new tab',
      '  date | pwd | echo | history | clear | sudo | exit'
    ].join('\n'),
    whoami: () => {
      const u = (state && state.user) || {};
      return '   /\\_/\\\n  ( o.o )   ' + (u.name || USER) + ' (' + USER + ')\n   > ^ <    ' + bio() + '\n\n  github: https://github.com/' + USER;
    },
    projects: () => {
      const repos = (state && state.repos) || [];
      if (!repos.length) return 'no repos loaded yet — try: sync';
      return repos.slice().sort((a, b) => new Date(b.pushed_at) - new Date(a.pushed_at))
        .map((r, i) => pad(i + 1, 3) + '  ' + pad(r.name, 26) + pad(r.language || '-', 12) + '* ' + r.stargazers_count)
        .join('\n') + '\n\n(open <n> to launch)';
    },
    repos: () => COMMANDS.projects(),
    git: () => gitStatusText(),
    status: () => gitStatusText(),
    log: () => FILES['git.log'](),
    skills: () => languagesText(),
    languages: () => languagesText(),
    contrib: () => contribGraph() + '\n\n(less ░ ▒ ▓ █ more)',
    ls: () => Object.keys(FILES).join('  ') + '  projects/',
    cat: (args) => {
      const f = args[0];
      if (!f) return 'usage: cat <file> — try: cat about.txt';
      if (f === 'projects') return COMMANDS.projects();
      const v = FILES[f];
      if (!v) return 'cat: ' + f + ': No such file or directory';
      return typeof v === 'function' ? v() : v;
    },
    pwd: () => '/home/shado/' + SELF_REPO,
    date: () => new Date().toString(),
    echo: (args) => args.join(' '),
    history: () => history.map((h, i) => pad(i + 1, 4) + '  ' + h).join('\n'),
    theme: (args) => {
      if (!args[0]) return 'theme → ' + (document.documentElement.dataset.theme || 'matrix') + ' (usage: theme matrix|amber|cyan)';
      return setTheme(args[0], true) ? 'theme → ' + args[0] : 'unknown theme: ' + args[0];
    },
    morph: (args) => {
      const w = (args[0] || pick(['SHADO', 'MAPLE', 'HELLO', 'ASCII', 'GIT', 'CODE'])).toUpperCase().slice(0, 8);
      setWord(w);
      return 'hero art rewritten → "' + w + '"';
    },
    banner: () => hero.tgt.map((r) => r.join('')).join('\n'),
    sync: () => { sync(true); return 'syncing with github...'; },
    refresh: () => { sync(true); return 'syncing with github...'; },
    open: (args) => {
      const n = parseInt(args[0], 10);
      const repos = ((state && state.repos) || []).slice().sort((a, b) => new Date(b.pushed_at) - new Date(a.pushed_at));
      if (!n || !repos[n - 1]) return 'usage: open <n> — see: projects';
      window.open(repos[n - 1].html_url, '_blank', 'noopener');
      return 'opening ' + repos[n - 1].name + ' ...';
    },
    clear: () => { out.innerHTML = ''; return null; },
    sudo: () => 'shado is not in the sudoers file. This incident will be reported. (just kidding)',
    exit: () => 'there is no escape from the terminal :)',
    matrix: () => { document.body.classList.toggle('rain-off'); return 'ascii rain toggled'; }
  };

  function run(raw) {
    const line = raw.trim();
    print('<span class="prompt">shado@ascii:~$</span> <span class="cmd">' + esc(line) + '</span>');
    if (!line) return;
    history.push(line);
    histIdx = history.length;
    const parts = line.split(/\s+/);
    const cmd = parts[0].toLowerCase();
    const args = parts.slice(1);
    if (COMMANDS[cmd]) {
      const res = COMMANDS[cmd](args);
      if (res != null) print('<pre>' + esc(res) + '</pre>');
    } else {
      print('command not found: ' + esc(cmd) + ' — try <span class="cmd">help</span>');
    }
  }

  $('#term-form').addEventListener('submit', (e) => {
    e.preventDefault();
    const v = input.value;
    input.value = '';
    run(v);
  });
  input.addEventListener('keydown', (e) => {
    if (e.key === 'ArrowUp') {
      if (histIdx > 0) { histIdx--; input.value = history[histIdx]; e.preventDefault(); }
    } else if (e.key === 'ArrowDown') {
      if (histIdx < history.length - 1) { histIdx++; input.value = history[histIdx]; } else { histIdx = history.length; input.value = ''; }
      e.preventDefault();
    }
  });
  document.addEventListener('keydown', (e) => {
    if (e.key === '/' && document.activeElement !== input) { e.preventDefault(); input.focus(); }
  });

  /* ───────────── self-modification loop ───────────── */
  const WORDS = ['SHADO', 'MAPLE', 'HELLO', 'ASCII', 'GIT', 'CODE', 'SYNC', 'PUSH!', 'CLEAN'];
  const MOODS = ['focused', 'caffeinated', 'shipping', 'debugging', 'in the zone', 'ascii-brained'];
  const TAGLINES = [
    'i build playful web things that feel alive',
    'this page modifies itself from my git activity',
    'ascii > gradients',
    'every push to github rewrites this page',
    'type "help" in the terminal below ↓'
  ];
  let tagIdx = 0;

  function typeTagline() {
    const el = $('#typed');
    const text = TAGLINES[tagIdx % TAGLINES.length];
    let i = 0;
    clearInterval(typeTagline.iv);
    typeTagline.iv = setInterval(() => {
      el.textContent = text.slice(0, ++i);
      if (i >= text.length) {
        clearInterval(typeTagline.iv);
        setTimeout(() => { tagIdx++; typeTagline(); }, 3800);
      }
    }, 36);
  }

  function mutate() {
    const roll = Math.random();
    if (Date.now() < heroHoldUntil) { glitchBurst(20); return; }
    if (roll < 0.4) {
      const w = pick(WORDS.filter((x) => x !== hero.word));
      setWord(w);
      selfMod('hero art → "' + w + '"');
    } else if (roll < 0.6) {
      glitchBurst(45);
      selfMod('glitched 45 glyphs in the hero art');
    } else if (roll < 0.75) {
      tagIdx++;
      typeTagline();
      selfMod('rewrote the tagline');
    } else if (roll < 0.9) {
      const m = pick(MOODS);
      $('#mood-text').textContent = m;
      selfMod('mood → ' + m);
    } else if (!userPickedTheme) {
      selfMod('theme → ' + nextTheme(false) + ' (auto)');
    }
  }

  /* ───────────── boot ───────────── */
  try {
    const saved = localStorage.getItem(THEME_KEY);
    if (saved && THEMES.includes(saved)) { setTheme(saved, false); userPickedTheme = true; }
    else setTheme('matrix', false);
  } catch (e) { setTheme('matrix', false); }

  setWord('SHADO', { instant: true });
  setTimeout(() => setWord('MAPLE'), 4000);
  typeTagline();

  initRain();
  window.addEventListener('resize', initRain);
  if (!reduceMotion) setInterval(drawRain, 60);
  setInterval(stepHero, 70);
  setInterval(() => { $('#clock').textContent = nowStr(); }, 1000);
  $('#clock').textContent = nowStr();
  setInterval(mutate, MUTATE_MS);
  setInterval(() => sync(false), SYNC_MS);
  setInterval(() => { if (state) $('#last-sync').textContent = syncLabel(); }, 15000);

  $('#morph-btn').addEventListener('click', () => {
    const w = pick(WORDS.filter((x) => x !== hero.word));
    setWord(w);
    selfMod('hero art → "' + w + '" (manual)');
  });

  print('<pre>' + esc('ascii-portfolio v1.1.0 — type "help" to begin\nself-modification engine: ON · github sync: every 5 min') + '</pre>');
  print('<span class="muted">tip: hover the ascii art — it reacts. press "/" to focus the prompt.</span>');

  (async function boot() {
    const cached = readCache();
    if (cached) { state = Object.assign(cached, { source: 'cache' }); renderAll(); }
    let snap = null;
    try { snap = await fromSnapshot(); } catch (e) { snap = null; }
    if (snap && (!state || (snap.fetchedAt || 0) > (state.fetchedAt || 0))) {
      state = Object.assign(snap, { source: 'snapshot' });
      renderAll();
    }
    if (!state || Date.now() - (state.fetchedAt || 0) > 2 * 60 * 1000) sync(false);
  })();
})();
