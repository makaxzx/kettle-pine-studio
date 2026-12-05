/*
 * Glowjar Sort - Quietkite Games
 * Sort glowing fireflies so every jar holds a single color.
 * Original presentation: night meadow, glass jars, fireflies with color + symbol (color-blind friendly).
 * All art is drawn in code; all sound is WebAudio synth.
 */
(function () {
  'use strict';

  var CAP = 4;
  var FIREFLIES = [
    { c: '#ffd23f', sym: 'dot' },     { c: '#ff5e7e', sym: 'ring' },   { c: '#4fd1ff', sym: 'x' },
    { c: '#7cff6b', sym: 'tri' },     { c: '#b47cff', sym: 'diamond' },{ c: '#ff9a3c', sym: 'hbar' },
    { c: '#f4f1e8', sym: 'star' },    { c: '#2ee6b6', sym: 'square' }, { c: '#ff6bd6', sym: 'plus' },
    { c: '#3d7bff', sym: 'vbar' },    { c: '#ff3b30', sym: 'twodots' },{ c: '#c9c9d6', sym: 'moon' }
  ];
  var JAR_COST = 40, GLOW_PER_LEVEL = 10;

  var canvas = document.getElementById('game');
  var view = QK.setupCanvas(canvas, onResize);
  var ctx = view.ctx;
  var ui = new QK.UI(view);
  var audio = new QK.Audio(function () { return save.muted || Portal.sdkMuted || Portal.adActive; });

  var save = { level: 1, current: 1, glow: 0, hints: 3, muted: false, symbols: true, tut: {} };
  var scene = 'loading';
  var modal = null;          // {type, ...}
  var L = null;              // current level state
  var adsAvailable = false;
  var toast = null;
  var time = 0, last = 0;
  var bgCache = null;
  var ambient = [];
  var particles = [];
  var orbCache = {};
  var showKeys = false;
  var levelsPage = 0;
  var pausedByAd = false;

  /* ================= persistence ================= */
  function loadSave() {
    var s = Portal.load('save', null);
    if (s && typeof s === 'object') for (var k in save) if (s[k] !== undefined) save[k] = s[k];
    save.tut = save.tut || {};
  }
  function persist() { if (!QK.attract) Portal.save('save', save); }

  /* ================= puzzle logic ================= */
  function isSealed(j, cap) {
    if (j.length !== cap) return false;
    for (var i = 1; i < j.length; i++) if (j[i] !== j[0]) return false;
    return true;
  }
  function isUniform(j) { for (var i = 1; i < j.length; i++) if (j[i] !== j[0]) return false; return true; }
  function topRun(j) {
    if (!j.length) return 0;
    var c = j[j.length - 1], k = 0;
    for (var i = j.length - 1; i >= 0 && j[i] === c; i--) k++;
    return k;
  }
  function canPour(jars, a, b, cap) {
    if (a === b) return false;
    var A = jars[a], B = jars[b];
    if (!A.length || B.length >= cap || isSealed(A, cap)) return false;
    if (B.length && B[B.length - 1] !== A[A.length - 1]) return false;
    return true;
  }
  function pourCount(jars, a, b, cap) { return Math.min(topRun(jars[a]), cap - jars[b].length); }
  function solved(jars, cap) {
    for (var i = 0; i < jars.length; i++) if (jars[i].length && !isSealed(jars[i], cap)) return false;
    return true;
  }
  function key(jars) { return jars.map(function (j) { return j.join(','); }).sort().join('|'); }

  /** Depth-first solver with memo. Returns list of [from,to] or null (unsolvable / limit). */
  function solve(start, cap, limit) {
    var visited = new Set(), nodes = 0, path = [];
    function dfs(jars) {
      if (solved(jars, cap)) return true;
      if (++nodes > limit) throw new Error('limit');
      var k = key(jars);
      if (visited.has(k)) return false;
      visited.add(k);
      var moves = [];
      for (var a = 0; a < jars.length; a++) {
        var A = jars[a];
        if (!A.length || isSealed(A, cap)) continue;
        var firstEmptyTried = false;
        for (var b = 0; b < jars.length; b++) {
          if (!canPour(jars, a, b, cap)) continue;
          var B = jars[b];
          if (!B.length) {
            if (isUniform(A) || firstEmptyTried) continue; // pointless or symmetric
            firstEmptyTried = true;
            moves.push([a, b, 0]);
          } else {
            // prefer moves that complete more of a column
            moves.push([a, b, 2 + (topRun(A) === A.length ? 1 : 0)]);
          }
        }
      }
      moves.sort(function (m, n) { return n[2] - m[2]; });
      for (var i = 0; i < moves.length; i++) {
        var m = moves[i];
        var next = jars.slice();
        next[m[0]] = jars[m[0]].slice(); next[m[1]] = jars[m[1]].slice();
        var n = pourCount(next, m[0], m[1], cap);
        for (var q = 0; q < n; q++) next[m[1]].push(next[m[0]].pop());
        path.push([m[0], m[1]]);
        if (dfs(next)) return true;
        path.pop();
      }
      return false;
    }
    try { return dfs(start.map(function (j) { return j.slice(); })) ? path.slice() : null; }
    catch (e) { return null; }
  }

  function colorsFor(n) {
    if (n <= 1) return 2; if (n === 2) return 3; if (n <= 5) return 4; if (n <= 10) return 5;
    if (n <= 18) return 6; if (n <= 28) return 7; if (n <= 40) return 8; if (n <= 55) return 9;
    if (n <= 75) return 10; if (n <= 100) return 11; return 12;
  }

  var levelCache = {};
  function generateLevel(n) {
    if (levelCache[n]) return levelCache[n].map(function (j) { return j.slice(); });
    var jars;
    if (n === 1) {
      jars = [[0, 0, 1, 1], [1, 1, 0, 0], [], []];
    } else {
      var colors = colorsFor(n);
      var palette = [];
      var pr = QK.rng(QK.hash(n * 7919 + 17));
      for (var c = 0; c < FIREFLIES.length; c++) palette.push(c);
      for (var i = palette.length - 1; i > 0; i--) { var r = Math.floor(pr() * (i + 1)); var t = palette[i]; palette[i] = palette[r]; palette[r] = t; }
      palette = palette.slice(0, colors);
      for (var attempt = 0; attempt < 40; attempt++) {
        var rnd = QK.rng(QK.hash(n * 1000003 + attempt * 101 + 5));
        var pool = [];
        palette.forEach(function (p) { for (var k = 0; k < CAP; k++) pool.push(p); });
        for (var x = pool.length - 1; x > 0; x--) { var y = Math.floor(rnd() * (x + 1)); var tt = pool[x]; pool[x] = pool[y]; pool[y] = tt; }
        jars = [];
        for (var jn = 0; jn < colors; jn++) jars.push(pool.slice(jn * CAP, jn * CAP + CAP));
        jars.push([]); jars.push([]);
        var full = jars.filter(function (j) { return isSealed(j, CAP); }).length;
        var runs = jars.filter(function (j) { return j.length && topRun(j) >= 3; }).length;
        if (full > 0 || runs > 1) continue;
        if (solve(jars, CAP, 25000 + colors * 4000)) break;
      }
    }
    levelCache[n] = jars.map(function (j) { return j.slice(); });
    return jars;
  }

  /* ================= level state ================= */
  function startLevel(n) {
    var jars = generateLevel(n);
    L = {
      num: n, jars: jars, cap: CAP,
      sealed: jars.map(function () { return false; }), sealT: jars.map(function () { return 0; }),
      shake: jars.map(function () { return 0; }), pendingIn: jars.map(function () { return 0; }),
      selected: -1, selT: 0, history: [], undos: 5, extraUsed: false, moves: 0,
      flying: [], won: false, wonT: 0, hint: null, layout: null, intro: 0
    };
    save.current = n; persist();
    scene = 'play'; modal = null;
    relayout();
    Portal.gameplayStart();
    if (n === 1 && !save.tut.l1) L.hint = (solve(L.jars, CAP, 5000) || [null])[0];
  }

  function relayout() { if (L) L.layout = layoutJars(L.jars.length); }

  function hudH() { return Math.max(58, Math.min(76, view.h * 0.09)); }
  function barH() { return Math.max(72, Math.min(96, view.h * 0.12)); }

  function layoutJars(n) {
    var top = hudH() + (needsTutorialText() ? 46 : 14), bottom = view.h - barH() - 12;
    var availW = view.w - 24, availH = Math.max(100, bottom - top);
    var best = null;
    for (var r = 1; r <= 3; r++) {
      var per = Math.ceil(n / r);
      var jwW = availW / per * 0.72;
      var jwH = availH / r / (0.8 * (CAP + 2.6));
      var jw = Math.min(jwW, jwH, 96);
      if (!best || jw > best.jw + 0.5) best = { r: r, per: per, jw: jw };
    }
    var res = [], jw = best.jw, s = jw * 0.8, jh = s * CAP + s * 1.05;
    var rowH = availH / best.r;
    var idx = 0;
    for (var row = 0; row < best.r; row++) {
      var count = Math.min(best.per, n - idx);
      var spacing = Math.min(availW / best.per, jw * 1.75);
      var x0 = view.w / 2 - spacing * (count - 1) / 2;
      var yb = top + rowH * row + rowH / 2 + jh / 2 + s * 0.45;
      for (var c = 0; c < count; c++, idx++) res.push({ x: x0 + spacing * c, y: yb, w: jw, h: jh, s: s });
    }
    return res;
  }

  function slotPos(i, k) {
    var J = L.layout[i];
    return { x: J.x, y: J.y - J.s * 0.12 - J.s * (k + 0.5) };
  }
  function liftedPos(i, k) { // k = slot index, lifted when selected
    var J = L.layout[i], p = slotPos(i, k);
    return { x: p.x, y: p.y - J.s * 1.05 };
  }

  function jarAt(px, py) {
    if (!L || !L.layout) return -1;
    for (var i = 0; i < L.layout.length; i++) {
      var J = L.layout[i];
      if (px > J.x - J.w * 0.85 && px < J.x + J.w * 0.85 && py > J.y - J.h - J.s * 1.6 && py < J.y + J.s * 0.4) return i;
    }
    return -1;
  }

  function busy() { return !L || L.won || L.flying.length > 0 || modal || Portal.adPending || Portal.adActive; }

  function tapJar(i) {
    if (busy() || i < 0 || i >= L.jars.length) return;
    audio.unlock();
    var sel = L.selected;
    if (sel === -1) {
      if (!L.jars[i].length || L.sealed[i]) { L.shake[i] = 0.35; sfx('bump'); return; }
      L.selected = i; L.selT = 0; sfx('lift');
      return;
    }
    if (sel === i) { L.selected = -1; sfx('drop'); return; }
    if (canPour(L.jars, sel, i, CAP)) {
      doPour(sel, i);
    } else {
      L.shake[i] = 0.35; sfx('bump');
      if (L.jars[i].length && !L.sealed[i]) { L.selected = i; L.selT = 0; }
    }
  }

  function doPour(a, b) {
    L.history.push(L.jars.map(function (j) { return j.slice(); }));
    if (L.history.length > 60) L.history.shift();
    var n = pourCount(L.jars, a, b, CAP);
    var J = L.layout[a];
    for (var m = 0; m < n; m++) {
      var fromSlot = L.jars[a].length - 1;
      var from = liftedPos(a, fromSlot);
      var color = L.jars[a].pop();
      var toSlot = L.jars[b].length;
      L.jars[b].push(color);
      L.flying.push({ color: color, fx: from.x, fy: from.y, to: b, slot: toSlot, t: -m * 0.07, d: 0.36, s: J.s });
    }
    L.pendingIn[b] += n;
    L.selected = -1; L.moves++;
    sfx('whoosh');
    if (L.num === 1 && !save.tut.l1) L.hint = null;
    else L.hint = null;
  }

  function landed(f) {
    L.pendingIn[f.to]--;
    sfx('land', f.slot);
    if (L.pendingIn[f.to] === 0) {
      var b = f.to;
      if (!L.sealed[b] && isSealed(L.jars[b], CAP)) {
        L.sealed[b] = true; L.sealT[b] = 0; sfx('seal');
        var p = slotPos(b, CAP - 1);
        burst(p.x, p.y - L.layout[b].s, FIREFLIES[L.jars[b][0]].c, 18);
      }
    }
    if (L.flying.length === 0) {
      if (solved(L.jars, CAP)) win();
      else if (L.num === 1 && !save.tut.l1) L.hint = (solve(L.jars, CAP, 5000) || [null])[0];
    }
  }

  function win() {
    L.won = true; L.wonT = 0;
    Portal.gameplayStop();
    sfx('win');
    if (L.num === 1) save.tut.l1 = true;
    if (L.num === 2) save.tut.l2 = true;
    if (L.num === 3) save.tut.l3 = true;
    var earned = GLOW_PER_LEVEL + Math.min(10, Math.floor(L.num / 10) * 2);
    L.earned = earned;
    save.glow += earned;
    save.level = Math.max(save.level, L.num + 1);
    if (L.num % 5 === 0) save.hints++;
    save.current = L.num + 1;
    persist();
    if (L.num % 10 === 0) Portal.happytime();
    // release fireflies from every jar
    L.jars.forEach(function (j, i) {
      if (!j.length) return;
      var p = slotPos(i, CAP - 1);
      for (var k = 0; k < 6; k++) particles.push({ x: p.x, y: p.y + k * 4, vx: (Math.random() - 0.5) * 60, vy: -80 - Math.random() * 120, life: 2.4, max: 2.4, c: FIREFLIES[j[0]].c, r: 3 + Math.random() * 3, fly: true });
    });
    var num = L.num;
    setTimeout(function () {
      if (!L || L.num !== num) return;
      var after = function () { if (L && L.num === num) modal = { type: 'complete', t: 0 }; };
      // Natural break: midgame ad after the celebration, never on a button, never on the first levels.
      if (QK.attract) { setTimeout(function () { if (L && L.num === num) startLevel(num + 1); }, 900); return; }
      if (num >= 3) Portal.midgame().then(after); else after();
    }, 1500);
  }

  function undo() {
    if (busy() || !L.history.length) return;
    if (L.undos <= 0) { openOffer('undo'); return; }
    L.jars = L.history.pop();
    L.undos--;
    L.selected = -1; L.hint = null;
    L.sealed = L.jars.map(function (j) { return isSealed(j, CAP); });
    sfx('undo');
  }
  function restart() {
    if (!L) return;
    var n = L.num;
    modal = null;
    startLevel(n);
    sfx('drop');
  }
  function hint() {
    if (busy()) return;
    if (save.hints <= 0) { openOffer('hint'); return; }
    var path = solve(L.jars, CAP, 60000);
    if (!path || !path.length) { showToast('No way forward from here - try Undo or Restart'); return; }
    save.hints--; persist();
    L.hint = path[0]; L.selected = -1;
    sfx('hint');
  }
  function addJar() {
    if (busy()) return;
    if (L.extraUsed) { showToast('Only one extra jar per level'); return; }
    openOffer('jar');
  }
  function grantJar() {
    L.extraUsed = true;
    L.jars.push([]); L.sealed.push(false); L.sealT.push(0); L.shake.push(0); L.pendingIn.push(0);
    L.history = L.history.map(function (h) { var c = h.slice(); c.push([]); return c; });
    relayout(); sfx('seal');
  }

  function openOffer(kind) {
    modal = { type: 'offer', kind: kind, t: 0 };
    Portal.gameplayStop();
  }
  function closeModal() {
    modal = null;
    if (scene === 'play' && L && !L.won) Portal.gameplayStart();
  }
  function watchAd(kind) {
    Portal.rewarded().then(function (ok) {
      if (!ok) { showToast('No ad available right now. Please try again later.'); return; }
      if (kind === 'undo') { L.undos += 5; showToast('Reward: +5 undos'); }
      if (kind === 'hint') { save.hints += 2; persist(); showToast('Reward: +2 hints'); }
      if (kind === 'jar') { grantJar(); showToast('Reward: extra jar added'); }
      sfx('reward');
      closeModal();
    });
  }

  function showToast(msg) { toast = { msg: msg, t: 0 }; }

  /* ================= audio ================= */
  var SCALE = [261.6, 293.7, 329.6, 392.0, 440.0, 523.3, 587.3, 659.3];
  function sfx(name, arg) {
    switch (name) {
      case 'lift': audio.tone({ f: 520, f2: 760, d: 0.12, type: 'triangle', v: 0.18 }); break;
      case 'drop': audio.tone({ f: 600, f2: 380, d: 0.12, type: 'triangle', v: 0.14 }); break;
      case 'bump': audio.tone({ f: 150, f2: 110, d: 0.12, type: 'square', v: 0.07 }); break;
      case 'whoosh': audio.noise({ d: 0.25, f: 2400, filter: 'bandpass', v: 0.12 }); break;
      case 'land': audio.tone({ f: SCALE[(arg || 0) % SCALE.length] * 2, d: 0.18, type: 'sine', v: 0.16 }); break;
      case 'seal':
        [0, 2, 4].forEach(function (k, i) { audio.tone({ f: SCALE[k] * 2, d: 0.35, type: 'triangle', v: 0.14, delay: i * 0.06 }); });
        break;
      case 'undo': audio.tone({ f: 700, f2: 420, d: 0.14, type: 'sine', v: 0.16 }); break;
      case 'hint': audio.tone({ f: 880, d: 0.1, v: 0.12 }); audio.tone({ f: 1320, d: 0.2, v: 0.1, delay: 0.08 }); break;
      case 'reward': [0, 2, 4, 7].forEach(function (k, i) { audio.tone({ f: SCALE[k % 8] * 2, d: 0.3, type: 'triangle', v: 0.13, delay: i * 0.07 }); }); break;
      case 'win': [0, 2, 4, 5, 7].forEach(function (k, i) { audio.tone({ f: SCALE[k] * 2, d: 0.5, type: 'triangle', v: 0.15, delay: i * 0.09 }); }); break;
      case 'click': audio.tone({ f: 660, d: 0.06, type: 'sine', v: 0.1 }); break;
    }
  }

  /* ================= art ================= */
  function onResize() {
    bgCache = null; orbCache = {};
    relayout();
  }

  function buildBackground() {
    var c = document.createElement('canvas');
    c.width = Math.round(view.w * view.dpr); c.height = Math.round(view.h * view.dpr);
    var g = c.getContext('2d');
    g.scale(view.dpr, view.dpr);
    var w = view.w, h = view.h;
    var sky = g.createLinearGradient(0, 0, 0, h);
    sky.addColorStop(0, '#0b0a24'); sky.addColorStop(0.55, '#1b1846'); sky.addColorStop(1, '#2b2350');
    g.fillStyle = sky; g.fillRect(0, 0, w, h);
    var rnd = QK.rng(42);
    for (var i = 0; i < Math.min(220, w * h / 4000); i++) {
      g.globalAlpha = 0.25 + rnd() * 0.6; g.fillStyle = '#fff';
      var sr = rnd() * 1.3 + 0.3; g.beginPath(); g.arc(rnd() * w, rnd() * h * 0.7, sr, 0, 7); g.fill();
    }
    g.globalAlpha = 1;
    // moon (soft disc with offset shadow -> crescent)
    var mx = w * 0.82, my = h * 0.13, mr = Math.min(w, h) * 0.06;
    var halo = g.createRadialGradient(mx, my, mr * 0.5, mx, my, mr * 4);
    halo.addColorStop(0, 'rgba(255,240,200,0.25)'); halo.addColorStop(1, 'rgba(255,240,200,0)');
    g.fillStyle = halo; g.fillRect(mx - mr * 4, my - mr * 4, mr * 8, mr * 8);
    g.fillStyle = '#fff3cf'; g.beginPath(); g.arc(mx, my, mr, 0, 7); g.fill();
    g.fillStyle = '#1b1846'; g.beginPath(); g.arc(mx + mr * 0.45, my - mr * 0.2, mr * 0.9, 0, 7); g.fill();
    // distant hills
    function hill(y0, amp, col, seed) {
      var r = QK.rng(seed); g.fillStyle = col; g.beginPath(); g.moveTo(0, h);
      for (var x = 0; x <= w + 20; x += 20) g.lineTo(x, y0 + Math.sin(x * 0.006 + r() * 0.3 + seed) * amp + Math.sin(x * 0.017 + seed) * amp * 0.4);
      g.lineTo(w, h); g.closePath(); g.fill();
    }
    hill(h * 0.78, h * 0.03, '#191338', 3);
    hill(h * 0.86, h * 0.025, '#120e2a', 9);
    // reeds
    var rr = QK.rng(5);
    g.strokeStyle = '#0c0a1e'; g.lineCap = 'round';
    for (var k = 0; k < w / 9; k++) {
      var x = rr() * w, hh = h * (0.05 + rr() * 0.1);
      g.lineWidth = 1.5 + rr() * 2;
      g.beginPath(); g.moveTo(x, h); g.quadraticCurveTo(x + (rr() - 0.5) * 30, h - hh * 0.6, x + (rr() - 0.5) * 40, h - hh); g.stroke();
    }
    bgCache = c;
  }

  function initAmbient() {
    ambient = [];
    for (var i = 0; i < 26; i++) ambient.push({ x: Math.random(), y: 0.3 + Math.random() * 0.7, p: Math.random() * 10, sp: 0.2 + Math.random() * 0.5, c: FIREFLIES[i % 6].c });
  }

  function drawBackground() {
    if (!bgCache) buildBackground();
    ctx.drawImage(bgCache, 0, 0, view.w, view.h);
    for (var i = 0; i < ambient.length; i++) {
      var a = ambient[i];
      var x = (a.x * view.w + Math.sin(time * a.sp + a.p) * 40 + view.w) % view.w;
      var y = a.y * view.h + Math.cos(time * a.sp * 0.8 + a.p) * 30;
      var al = 0.25 + 0.35 * (0.5 + 0.5 * Math.sin(time * 2 + a.p * 3));
      ctx.globalAlpha = al;
      var gr = ctx.createRadialGradient(x, y, 0, x, y, 10);
      gr.addColorStop(0, a.c); gr.addColorStop(1, 'rgba(0,0,0,0)');
      ctx.fillStyle = gr; ctx.fillRect(x - 10, y - 10, 20, 20);
    }
    ctx.globalAlpha = 1;
  }

  function drawSymbol(g, sym, x, y, r) {
    g.save(); g.fillStyle = 'rgba(20,10,40,0.55)'; g.strokeStyle = 'rgba(20,10,40,0.55)'; g.lineWidth = r * 0.22; g.lineCap = 'round';
    switch (sym) {
      case 'dot': g.beginPath(); g.arc(x, y, r * 0.28, 0, 7); g.fill(); break;
      case 'ring': g.beginPath(); g.arc(x, y, r * 0.36, 0, 7); g.stroke(); break;
      case 'x': g.beginPath(); g.moveTo(x - r * .32, y - r * .32); g.lineTo(x + r * .32, y + r * .32); g.moveTo(x + r * .32, y - r * .32); g.lineTo(x - r * .32, y + r * .32); g.stroke(); break;
      case 'tri': g.beginPath(); g.moveTo(x, y - r * .4); g.lineTo(x + r * .38, y + r * .3); g.lineTo(x - r * .38, y + r * .3); g.closePath(); g.fill(); break;
      case 'diamond': g.beginPath(); g.moveTo(x, y - r * .42); g.lineTo(x + r * .32, y); g.lineTo(x, y + r * .42); g.lineTo(x - r * .32, y); g.closePath(); g.fill(); break;
      case 'hbar': g.fillRect(x - r * .4, y - r * .12, r * .8, r * .24); break;
      case 'vbar': g.fillRect(x - r * .12, y - r * .4, r * .24, r * .8); break;
      case 'square': g.fillRect(x - r * .27, y - r * .27, r * .54, r * .54); break;
      case 'plus': g.fillRect(x - r * .38, y - r * .1, r * .76, r * .2); g.fillRect(x - r * .1, y - r * .38, r * .2, r * .76); break;
      case 'twodots': g.beginPath(); g.arc(x - r * .2, y, r * .17, 0, 7); g.arc(x + r * .2, y, r * .17, 0, 7); g.fill(); break;
      case 'star':
        g.beginPath();
        for (var i = 0; i < 10; i++) { var a = -Math.PI / 2 + i * Math.PI / 5, rr = i % 2 ? r * .17 : r * .42; g.lineTo(x + Math.cos(a) * rr, y + Math.sin(a) * rr); }
        g.closePath(); g.fill(); break;
      case 'moon': g.beginPath(); g.arc(x, y, r * .36, Math.PI * 0.3, Math.PI * 1.7); g.arc(x + r * .14, y, r * .26, Math.PI * 1.6, Math.PI * 0.4, true); g.closePath(); g.fill(); break;
    }
    g.restore();
  }

  function orbSprite(color, size) {
    var k = color + '_' + Math.round(size) + '_' + (save.symbols ? 1 : 0);
    if (orbCache[k]) return orbCache[k];
    var pad = size * 0.9, dim = Math.ceil((size + pad * 2) * view.dpr);
    var c = document.createElement('canvas'); c.width = dim; c.height = dim;
    var g = c.getContext('2d'); g.scale(view.dpr, view.dpr);
    var cx = size / 2 + pad, cy = cx, r = size * 0.4, col = FIREFLIES[color].c;
    var glow = g.createRadialGradient(cx, cy, r * 0.4, cx, cy, r * 2.3);
    glow.addColorStop(0, hexA(col, 0.55)); glow.addColorStop(1, hexA(col, 0));
    g.fillStyle = glow; g.beginPath(); g.arc(cx, cy, r * 2.3, 0, 7); g.fill();
    var body = g.createRadialGradient(cx - r * 0.35, cy - r * 0.35, r * 0.1, cx, cy, r);
    body.addColorStop(0, '#ffffff'); body.addColorStop(0.35, col); body.addColorStop(1, shade(col, -0.35));
    g.fillStyle = body; g.beginPath(); g.arc(cx, cy, r, 0, 7); g.fill();
    if (save.symbols) drawSymbol(g, FIREFLIES[color].sym, cx, cy + r * 0.05, r);
    orbCache[k] = { c: c, off: pad + size / 2, dim: dim / view.dpr };
    return orbCache[k];
  }

  function hexA(hex, a) {
    var n = parseInt(hex.slice(1), 16);
    return 'rgba(' + (n >> 16 & 255) + ',' + (n >> 8 & 255) + ',' + (n & 255) + ',' + a + ')';
  }
  function shade(hex, f) {
    var n = parseInt(hex.slice(1), 16), r = n >> 16 & 255, g = n >> 8 & 255, b = n & 255;
    r = Math.round(QK.clamp(r + r * f, 0, 255)); g = Math.round(QK.clamp(g + g * f, 0, 255)); b = Math.round(QK.clamp(b + b * f, 0, 255));
    return '#' + ((1 << 24) + (r << 16) + (g << 8) + b).toString(16).slice(1);
  }

  function drawOrb(color, x, y, size, phase) {
    var sp = orbSprite(color, size);
    var bob = Math.sin(time * 3 + phase) * size * 0.04;
    // wings (flutter)
    var wf = 0.6 + 0.4 * Math.abs(Math.sin(time * 18 + phase));
    ctx.fillStyle = 'rgba(220,235,255,0.35)';
    ctx.beginPath(); ctx.ellipse(x - size * 0.28, y - size * 0.3 + bob, size * 0.22 * wf, size * 0.12, -0.6, 0, 7); ctx.fill();
    ctx.beginPath(); ctx.ellipse(x + size * 0.28, y - size * 0.3 + bob, size * 0.22 * wf, size * 0.12, 0.6, 0, 7); ctx.fill();
    ctx.drawImage(sp.c, x - sp.off, y - sp.off + bob, sp.dim, sp.dim);
  }

  function jarPath(J) {
    var w = J.w, h = J.h, x = J.x - w / 2, y = J.y - h, neck = J.s * 0.55, r = w * 0.28;
    ctx.beginPath();
    ctx.moveTo(x + w * 0.16, y);
    ctx.lineTo(x + w * 0.16, y + neck * 0.6);
    ctx.quadraticCurveTo(x, y + neck * 0.7, x, y + neck * 1.3);
    ctx.lineTo(x, y + h - r);
    ctx.quadraticCurveTo(x, y + h, x + r, y + h);
    ctx.lineTo(x + w - r, y + h);
    ctx.quadraticCurveTo(x + w, y + h, x + w, y + h - r);
    ctx.lineTo(x + w, y + neck * 1.3);
    ctx.quadraticCurveTo(x + w, y + neck * 0.7, x + w * 0.84, y + neck * 0.6);
    ctx.lineTo(x + w * 0.84, y);
  }

  function drawJar(i) {
    var J = L.layout[i], jar = L.jars[i];
    var shake = L.shake[i] > 0 ? Math.sin(L.shake[i] * 60) * L.shake[i] * 14 : 0;
    ctx.save();
    ctx.translate(shake, 0);
    var sealed = L.sealed[i];
    var hinted = L.hint && (L.selected === -1 ? L.hint[0] === i : L.hint[1] === i);
    // inner glow when sealed
    if (sealed && jar.length) {
      var col = FIREFLIES[jar[0]].c;
      var gg = ctx.createRadialGradient(J.x, J.y - J.h / 2, 0, J.x, J.y - J.h / 2, J.h * 0.8);
      gg.addColorStop(0, hexA(col, 0.35)); gg.addColorStop(1, hexA(col, 0));
      ctx.fillStyle = gg; ctx.fillRect(J.x - J.h, J.y - J.h * 1.4, J.h * 2, J.h * 1.6);
    }
    jarPath(J);
    ctx.fillStyle = 'rgba(170,210,255,0.08)'; ctx.fill();
    ctx.lineWidth = Math.max(2, J.w * 0.05);
    ctx.strokeStyle = L.selected === i ? 'rgba(255,240,170,0.95)' : hinted ? 'rgba(255,240,170,' + (0.5 + 0.5 * Math.sin(time * 8)) + ')' : 'rgba(205,230,255,0.55)';
    ctx.stroke();
    // glass highlight
    ctx.strokeStyle = 'rgba(255,255,255,0.18)'; ctx.lineWidth = J.w * 0.06; ctx.lineCap = 'round';
    ctx.beginPath(); ctx.moveTo(J.x - J.w * 0.32, J.y - J.h * 0.72); ctx.lineTo(J.x - J.w * 0.32, J.y - J.h * 0.18); ctx.stroke();
    // orbs
    var visible = jar.length - L.pendingIn[i];
    var run = L.selected === i ? topRun(jar) : 0;
    for (var k = 0; k < visible; k++) {
      var lifted = L.selected === i && k >= jar.length - run;
      var p = lifted ? liftedPos(i, k) : slotPos(i, k);
      if (lifted) p.y += (1 - QK.easeOutBack(Math.min(1, L.selT * 6))) * J.s;
      drawOrb(jar[k], p.x, p.y, J.s, i * 1.7 + k);
    }
    // lid
    if (sealed) {
      var t = QK.clamp(L.sealT[i] * 4, 0, 1), dy = (1 - QK.easeOutBack(t)) * -J.s * 1.5;
      ctx.globalAlpha = t;
      QK.roundRect(ctx, J.x - J.w * 0.42, J.y - J.h - J.s * 0.18 + dy, J.w * 0.84, J.s * 0.36, J.s * 0.12);
      var lg = ctx.createLinearGradient(0, J.y - J.h - J.s * 0.2 + dy, 0, J.y - J.h + J.s * 0.2 + dy);
      lg.addColorStop(0, '#e6a65a'); lg.addColorStop(1, '#8a5326');
      ctx.fillStyle = lg; ctx.fill();
      ctx.globalAlpha = 1;
    }
    if (showKeys) QK.text(ctx, String((i + 1) % 10), J.x, J.y + J.s * 0.3, J.s * 0.3, 'rgba(255,255,255,0.45)');
    ctx.restore();
  }

  function drawFlying(dt) {
    for (var i = L.flying.length - 1; i >= 0; i--) {
      var f = L.flying[i];
      f.t += dt;
      var tt = QK.clamp(f.t / f.d, 0, 1);
      if (f.t < 0) tt = 0;
      var to = slotPos(f.to, f.slot);
      var e = QK.easeInOut(tt);
      var cx = (f.fx + to.x) / 2, cy = Math.min(f.fy, to.y) - f.s * 1.6;
      var x = (1 - e) * (1 - e) * f.fx + 2 * (1 - e) * e * cx + e * e * to.x;
      var y = (1 - e) * (1 - e) * f.fy + 2 * (1 - e) * e * cy + e * e * to.y;
      drawOrb(f.color, x, y, f.s, i);
      if (tt >= 1) { L.flying.splice(i, 1); landed(f); }
    }
  }

  function burst(x, y, c, n) {
    for (var i = 0; i < n; i++) {
      var a = Math.random() * Math.PI * 2, sp = 40 + Math.random() * 140;
      particles.push({ x: x, y: y, vx: Math.cos(a) * sp, vy: Math.sin(a) * sp - 40, life: 0.9, max: 0.9, c: c, r: 2 + Math.random() * 2.5 });
    }
  }
  function drawParticles(dt) {
    for (var i = particles.length - 1; i >= 0; i--) {
      var p = particles[i];
      p.life -= dt;
      if (p.life <= 0) { particles.splice(i, 1); continue; }
      if (p.fly) { p.vx += Math.sin(time * 4 + i) * 40 * dt; } else { p.vy += 120 * dt; }
      p.x += p.vx * dt; p.y += p.vy * dt;
      ctx.globalAlpha = Math.min(1, p.life / p.max * 1.5);
      var g = ctx.createRadialGradient(p.x, p.y, 0, p.x, p.y, p.r * 3);
      g.addColorStop(0, '#fff'); g.addColorStop(0.3, p.c); g.addColorStop(1, 'rgba(0,0,0,0)');
      ctx.fillStyle = g; ctx.fillRect(p.x - p.r * 3, p.y - p.r * 3, p.r * 6, p.r * 6);
    }
    ctx.globalAlpha = 1;
  }

  /* ================= screens ================= */
  function drawLogo(cx, cy, size) {
    var s1 = QK.fitText(ctx, 'GLOWJAR', view.w * 0.86, size);
    QK.text(ctx, 'GLOWJAR', cx, cy, s1, '#fff6d6', { glow: '#ffd23f', glowSize: s1 * 0.5, stroke: '#3a2560', strokeWidth: s1 * 0.12 });
    QK.text(ctx, 'SORT', cx, cy + s1 * 0.85, s1 * 0.55, '#ffd23f', { glow: '#ff9a3c', stroke: '#3a2560', strokeWidth: s1 * 0.07 });
  }

  function drawTitle() {
    var cx = view.w / 2, size = Math.min(view.w * 0.16, view.h * 0.11, 96);
    drawLogo(cx, view.h * 0.2, size);
    // showcase jar
    var J = { x: cx, y: view.h * 0.64, w: Math.min(80, view.h * 0.085), h: 0, s: 0 };
    J.s = J.w * 0.8; J.h = J.s * CAP + J.s * 1.05;
    ctx.save();
    jarPath(J); ctx.fillStyle = 'rgba(170,210,255,0.08)'; ctx.fill(); ctx.lineWidth = 3; ctx.strokeStyle = 'rgba(205,230,255,0.6)'; ctx.stroke();
    ctx.restore();
    for (var k = 0; k < CAP; k++) drawOrb([0, 1, 2, 3][k], J.x, J.y - J.s * 0.12 - J.s * (k + 0.5), J.s, k);
    var bw = Math.min(280, view.w * 0.7), bh = 64;
    ui.button('play', cx - bw / 2, view.h * 0.72, bw, bh, 'Play  -  Level ' + save.current, function () { sfx('click'); audio.unlock(); startMusic(); startLevel(save.current); }, { icon: QK.icons.play, size: 26 });
    ui.button('levels', cx - bw / 2, view.h * 0.72 + bh + 16, bw * 0.62, 52, 'Levels', function () { sfx('click'); scene = 'levels'; levelsPage = Math.floor((save.level - 1) / 20); }, { color: '#8fd3ff' });
    ui.button('sound', cx - bw / 2 + bw * 0.62 + 12, view.h * 0.72 + bh + 16, bw * 0.38 - 12, 52, '', toggleSound, { color: '#8fd3ff', icon: QK.icons.sound(!effectiveMuted()) });
    QK.text(ctx, 'Quietkite Games', cx, view.h - 18, 14, 'rgba(255,255,255,0.4)', { weight: 'normal' });
  }

  function drawLevels() {
    var cx = view.w / 2;
    QK.text(ctx, 'Choose a Level', cx, 50, Math.min(40, view.w * 0.08), '#fff6d6', { glow: '#ffd23f' });
    var cols = view.w > view.h ? 5 : 4, rows = 5, per = cols * rows;
    var gw = Math.min(view.w - 40, 520), cell = gw / cols;
    var size = Math.min(cell * 0.82, (view.h - 220) / rows * 0.82);
    var x0 = cx - (cols * cell) / 2, y0 = 100;
    var maxPage = Math.floor((save.level - 1) / per);
    for (var i = 0; i < per; i++) {
      var n = levelsPage * per + i + 1;
      var x = x0 + (i % cols) * cell + (cell - size) / 2, y = y0 + Math.floor(i / cols) * (size + 12);
      var locked = n > save.level;
      (function (n) {
        ui.button('lv' + n, x, y, size, size, locked ? '' : String(n), function () { sfx('click'); audio.unlock(); startMusic(); startLevel(n); },
          { color: locked ? '#4a4470' : n < save.level ? '#ffd23f' : '#7cff6b', disabled: locked, size: size * 0.38, icon: locked ? lockIcon : null });
      })(n);
    }
    var by = y0 + rows * (size + 12) + 10;
    ui.button('prev', cx - 170, by, 100, 50, '<', function () { levelsPage = Math.max(0, levelsPage - 1); }, { color: '#8fd3ff', disabled: levelsPage === 0 });
    ui.button('back', cx - 60, by, 120, 50, 'Back', function () { sfx('click'); scene = L ? 'play' : 'title'; if (scene === 'play') Portal.gameplayStart(); }, { color: '#ffcf5a' });
    ui.button('next', cx + 70, by, 100, 50, '>', function () { levelsPage = Math.min(maxPage, levelsPage + 1); }, { color: '#8fd3ff', disabled: levelsPage >= maxPage });
  }
  function lockIcon(g, x, y, s) {
    g.save(); g.fillStyle = '#2a1a3a'; g.strokeStyle = '#2a1a3a'; g.lineWidth = s * 0.12;
    g.beginPath(); g.arc(x, y - s * 0.12, s * 0.22, Math.PI, 0); g.stroke(); g.fillRect(x - s * 0.32, y - s * 0.1, s * 0.64, s * 0.5); g.restore();
  }

  function needsTutorialText() { return L && L.num <= 3 && !save.tut['l' + L.num]; }

  function drawHUD() {
    var h = hudH();
    ui.button('pause', 12, 10, h - 16, h - 16, '', function () { sfx('click'); modal = { type: 'pause', t: 0 }; Portal.gameplayStop(); }, { icon: QK.icons.pause, color: '#8fd3ff', radius: 12 });
    QK.text(ctx, 'Level ' + L.num, view.w / 2, h / 2 + 2, Math.min(30, h * 0.45), '#fff6d6', { glow: '#ffd23f' });
    // glow counter
    var gx = view.w - 16;
    QK.text(ctx, String(save.glow), gx - 26, h / 2 + 2, 22, '#ffe9a0', { align: 'right' });
    drawOrb(0, gx - 10, h / 2 + 2, 22, 0);
    // tutorial text
    if (needsTutorialText()) {
      var msg;
      if (L.num === 1) msg = L.moves === 0 ? (L.selected === -1 ? 'Tap a jar to lift its top fireflies' : 'Now tap the glowing jar to send them there') : 'Fill every jar with ONE color to close it';
      else if (L.num === 2) msg = 'Fireflies only land on their own color or in an empty jar';
      else msg = 'Stuck? Use Undo, a Hint, or an extra Jar below';
      var fs = QK.fitText(ctx, msg, view.w - 30, 20);
      QK.text(ctx, msg, view.w / 2, h + 20, fs, '#ffffff', { stroke: 'rgba(20,10,40,0.8)', strokeWidth: 5 });
    }
    // bottom bar
    var bh = barH(), y = view.h - bh + 8, n = 4, gap = 10, bw = Math.min(130, (view.w - 24 - gap * (n - 1)) / n), x0 = view.w / 2 - (bw * n + gap * (n - 1)) / 2, b = bh - 22;
    ui.button('undo', x0, y, bw, b, 'Undo', undo, { icon: QK.icons.undo, color: '#8fd3ff', badge: L.undos, disabled: !L.history.length, size: 18 });
    ui.button('restart', x0 + (bw + gap), y, bw, b, 'Retry', function () { restart(); }, { icon: QK.icons.restart, color: '#8fd3ff', size: 18 });
    ui.button('hint', x0 + (bw + gap) * 2, y, bw, b, 'Hint', hint, { icon: QK.icons.bulb, color: '#ffd23f', badge: save.hints, size: 18 });
    ui.button('jar', x0 + (bw + gap) * 3, y, bw, b, 'Jar', addJar, { icon: QK.icons.plus, color: '#7cff6b', disabled: L.extraUsed, size: 18 });
  }

  function drawHand() {
    if (!L.hint || L.num !== 1 || save.tut.l1 || L.flying.length) return;
    var target = L.selected === -1 ? L.hint[0] : L.hint[1];
    var J = L.layout[target];
    var bob = Math.sin(time * 6) * 8;
    var x = J.x + J.w * 0.3, y = J.y + J.s * 0.2 + bob;
    ctx.save();
    ctx.fillStyle = '#ffffff'; ctx.strokeStyle = '#3a2560'; ctx.lineWidth = 3;
    ctx.beginPath(); ctx.moveTo(x, y); ctx.lineTo(x + 14, y + 34); ctx.lineTo(x + 4, y + 30); ctx.lineTo(x - 2, y + 44); ctx.lineTo(x - 9, y + 41); ctx.lineTo(x - 3, y + 27); ctx.lineTo(x - 13, y + 27); ctx.closePath();
    ctx.stroke(); ctx.fill(); ctx.restore();
  }

  function panel(w, h) {
    var x = view.w / 2 - w / 2, y = view.h / 2 - h / 2;
    ctx.fillStyle = 'rgba(8,6,24,0.6)'; ctx.fillRect(0, 0, view.w, view.h);
    QK.roundRect(ctx, x, y, w, h, 24);
    var g = ctx.createLinearGradient(0, y, 0, y + h); g.addColorStop(0, '#3a2f78'); g.addColorStop(1, '#221a4e');
    ctx.fillStyle = g; ctx.fill(); ctx.lineWidth = 3; ctx.strokeStyle = 'rgba(255,230,160,0.6)'; ctx.stroke();
    return { x: x, y: y, w: w, h: h };
  }

  function drawModal() {
    if (!modal) return;
    var pw = Math.min(360, view.w - 30);
    if (modal.type === 'pause') {
      var p = panel(pw, 380), bx = p.x + 30, bw = p.w - 60;
      QK.text(ctx, 'Paused', view.w / 2, p.y + 44, 34, '#fff6d6', { glow: '#ffd23f' });
      ui.button('m_resume', bx, p.y + 80, bw, 54, 'Resume', function () { sfx('click'); closeModal(); }, { icon: QK.icons.play });
      ui.button('m_restart', bx, p.y + 146, bw, 48, 'Restart level', function () { sfx('click'); restart(); }, { color: '#8fd3ff', icon: QK.icons.restart, size: 20 });
      ui.button('m_levels', bx, p.y + 204, bw / 2 - 6, 48, 'Levels', function () { sfx('click'); modal = null; scene = 'levels'; levelsPage = Math.floor((L.num - 1) / 20); }, { color: '#8fd3ff', size: 20 });
      ui.button('m_home', bx + bw / 2 + 6, p.y + 204, bw / 2 - 6, 48, 'Home', function () { sfx('click'); modal = null; scene = 'title'; }, { color: '#8fd3ff', icon: QK.icons.home, size: 20 });
      ui.button('m_sound', bx, p.y + 262, bw / 2 - 6, 48, effectiveMuted() ? 'Sound off' : 'Sound on', toggleSound, { color: '#c9b8ff', size: 17, icon: QK.icons.sound(!effectiveMuted()) });
      ui.button('m_sym', bx + bw / 2 + 6, p.y + 262, bw / 2 - 6, 48, save.symbols ? 'Symbols on' : 'Symbols off', function () { save.symbols = !save.symbols; orbCache = {}; persist(); }, { color: '#c9b8ff', size: 17 });
      if (Portal.sdkMuted) QK.text(ctx, 'Sound is muted by the site settings', view.w / 2, p.y + 340, 13, 'rgba(255,255,255,0.6)', { weight: 'normal' });
    } else if (modal.type === 'complete') {
      modal.t += 1 / 60;
      var p2 = panel(pw, 300), s = QK.easeOutBack(Math.min(1, modal.t * 3));
      ctx.save(); ctx.translate(view.w / 2, p2.y + 60); ctx.scale(s, s);
      QK.text(ctx, 'Jars Glowing!', 0, 0, 36, '#fff6d6', { glow: '#ffd23f' });
      ctx.restore();
      QK.text(ctx, 'Level ' + L.num + ' complete in ' + L.moves + ' moves', view.w / 2, p2.y + 110, 18, '#e6dcff', { weight: 'normal' });
      QK.text(ctx, '+' + (L.earned || GLOW_PER_LEVEL) + ' glow', view.w / 2, p2.y + 145, 24, '#ffe9a0');
      ui.button('m_next', p2.x + 30, p2.y + 180, p2.w - 60, 58, 'Next level', function () { sfx('click'); startLevel(L.num + 1); }, { icon: QK.icons.play });
      ui.button('m_home2', p2.x + 30, p2.y + 248, p2.w - 60, 40, 'Home', function () { sfx('click'); modal = null; scene = 'title'; }, { color: '#8fd3ff', size: 17 });
    } else if (modal.type === 'offer') {
      var k = modal.kind;
      var title = k === 'undo' ? 'Out of undos' : k === 'hint' ? 'Out of hints' : 'Add an empty jar?';
      var body = k === 'undo' ? 'Get 5 more undos, or restart this level for free.'
        : k === 'hint' ? 'Get 2 hints now. You also earn a free hint every 5 levels.'
          : 'One extra empty jar for this level only.';
      var p3 = panel(pw, 340), bx3 = p3.x + 28, bw3 = p3.w - 56, y3 = p3.y + 150;
      QK.text(ctx, title, view.w / 2, p3.y + 44, 28, '#fff6d6', { glow: '#ffd23f' });
      QK.wrapText(ctx, body, bw3, 17, 'normal').forEach(function (line, i) { QK.text(ctx, line, view.w / 2, p3.y + 88 + i * 22, 17, '#e6dcff', { weight: 'normal' }); });
      if (adsAvailable) {
        ui.button('o_ad', bx3, y3, bw3, 52, 'Watch an ad (optional)', function () { watchAd(k); }, { icon: QK.icons.film, color: '#7cff6b', size: 18 });
        y3 += 62;
      }
      if (k === 'jar') {
        ui.button('o_glow', bx3, y3, bw3, 48, 'Use ' + JAR_COST + ' glow (you have ' + save.glow + ')', function () {
          save.glow -= JAR_COST; persist(); grantJar(); closeModal();
        }, { color: '#ffd23f', disabled: save.glow < JAR_COST, size: 17 });
        y3 += 58;
      } else if (k === 'undo') {
        ui.button('o_restart', bx3, y3, bw3, 48, 'Restart level (free)', function () { restart(); }, { color: '#ffd23f', size: 17 });
        y3 += 58;
      }
      ui.button('o_close', bx3, Math.min(y3, p3.y + p3.h - 58), bw3, 44, 'No thanks', function () { sfx('click'); closeModal(); }, { color: '#8fd3ff', size: 17 });
    }
  }

  function drawToast(dt) {
    if (!toast) return;
    toast.t += dt;
    if (toast.t > 2.6) { toast = null; return; }
    var a = Math.min(1, toast.t * 5, (2.6 - toast.t) * 3);
    ctx.globalAlpha = a;
    var fs = QK.fitText(ctx, toast.msg, view.w - 60, 18);
    ctx.font = 'bold ' + fs + 'px ' + QK.FONT;
    var w = Math.min(view.w - 30, ctx.measureText(toast.msg).width + 40);
    QK.roundRect(ctx, view.w / 2 - w / 2, view.h * 0.18 - 22, w, 44, 22);
    ctx.fillStyle = 'rgba(20,14,50,0.92)'; ctx.fill(); ctx.strokeStyle = 'rgba(255,230,160,0.6)'; ctx.lineWidth = 2; ctx.stroke();
    QK.text(ctx, toast.msg, view.w / 2, view.h * 0.18, fs, '#fff');
    ctx.globalAlpha = 1;
  }

  function drawAdBlocker() {
    if (!(Portal.adPending || Portal.adActive)) return;
    ctx.fillStyle = 'rgba(5,4,16,0.7)'; ctx.fillRect(0, 0, view.w, view.h);
    QK.text(ctx, 'Loading...', view.w / 2, view.h / 2, 22, '#fff', { weight: 'normal' });
  }

  function effectiveMuted() { return save.muted || Portal.sdkMuted; }
  function toggleSound() {
    if (Portal.sdkMuted) { showToast('Sound is muted by the site settings'); return; }
    save.muted = !save.muted; persist(); audio.unlock(); audio.apply();
    if (!save.muted) { startMusic(); sfx('click'); }
  }
  function startMusic() { audio.unlock(); audio.startMusic([261.6, 329.6, 392.0, 493.9, 523.3, 659.3], 76); }

  /* ================= loop ================= */
  function frame(ts, manual) {
    var dt = QK.clamp((ts - last) / 1000 || 0, 0, 0.05);
    last = Math.max(last, ts);
    var frozen = Portal.adActive;
    if (!frozen) time += dt; else dt = 0;
    ui.beginFrame();
    drawBackground();
    if (scene === 'loading') {
      QK.text(ctx, 'Loading...', view.w / 2, view.h / 2, 22, '#fff', { weight: 'normal' });
    } else if (scene === 'title') drawTitle();
    else if (scene === 'levels') drawLevels();
    else if (scene === 'play' && L) {
      if (!L.layout) relayout();
      L.selT += dt;
      for (var i = 0; i < L.jars.length; i++) { if (L.shake[i] > 0) L.shake[i] = Math.max(0, L.shake[i] - dt); if (L.sealed[i]) L.sealT[i] += dt; }
      if (!modal) drawHUD();
      for (var j = 0; j < L.jars.length; j++) drawJar(j);
      drawFlying(dt);
      drawHand();
    }
    drawParticles(dt);
    drawModal();
    drawToast(dt);
    drawAdBlocker();
    ui.endFrame();
    if (!manual) requestAnimationFrame(frame);
  }

  /* ================= input ================= */
  function pos(e) { var r = canvas.getBoundingClientRect(); return { x: e.clientX - r.left, y: e.clientY - r.top }; }
  canvas.addEventListener('pointerdown', function (e) {
    e.preventDefault();
    audio.unlock();
    if (Portal.adPending || Portal.adActive) return;
    var p = pos(e);
    if (ui.pointerDown(p.x, p.y)) return;
    if (scene === 'play' && !modal) tapJar(jarAt(p.x, p.y));
  });
  canvas.addEventListener('pointerup', function (e) {
    if (Portal.adPending || Portal.adActive) { ui.pressed = null; return; }
    var p = pos(e); ui.pointerUp(p.x, p.y);
  });
  canvas.addEventListener('pointermove', function (e) { var p = pos(e); ui.pointerMove(p.x, p.y); });
  canvas.addEventListener('contextmenu', function (e) { e.preventDefault(); });
  window.addEventListener('keydown', function (e) {
    if (Portal.adPending || Portal.adActive) return;
    if (['Space', 'ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight'].indexOf(e.code) >= 0) e.preventDefault();
    audio.unlock();
    if (scene !== 'play' || !L) return;
    if (e.key === 'Escape' || e.key === 'p') {
      if (modal && modal.type === 'pause') closeModal(); else if (!modal) { modal = { type: 'pause' }; Portal.gameplayStop(); }
      return;
    }
    if (modal) return;
    if (/^[0-9]$/.test(e.key)) { showKeys = true; var idx = e.key === '0' ? 9 : parseInt(e.key, 10) - 1; tapJar(idx); }
    else if (e.key === 'u' || e.key === 'z') undo();
    else if (e.key === 'r') restart();
    else if (e.key === 'h') hint();
  });

  Portal.on('pause', function () { pausedByAd = true; });
  Portal.on('resume', function () { pausedByAd = false; last = performance.now(); });
  Portal.on('mute', function () { audio.apply(); });

  /* ================= attract mode (preview videos) ================= */
  function attractLoop() {
    var path = null, forLevel = -1;
    setInterval(function () {
      if (!L || L.won || L.flying.length || modal) return;
      if (forLevel !== L.num || !path || !path.length) { path = solve(L.jars, CAP, 60000); forLevel = L.num; }
      if (!path || !path.length) return;
      if (L.selected === -1) tapJar(path[0][0]);
      else { tapJar(path[0][1]); path.shift(); }
    }, 420);
  }

  /* ================= boot ================= */
  function boot() {
    initAmbient();
    requestAnimationFrame(frame);
    Portal.init('glowjar_').then(function () {
      Portal.loadingStart();
      loadSave();
      generateLevel(save.current); // warm the first level
      Portal.loadingStop();
      Portal.hasAdblock().then(function (blocked) { adsAvailable = Portal.name !== 'none' && !blocked; });
      if (QK.attract) { save.tut = { l1: true, l2: true, l3: true }; startLevel(9); attractLoop(); if (QK.query.get('record')) QK.startRecording(canvas, +QK.query.get('record') || 20, 'glowjar-sort'); }
      else if (Portal.landInGameplay()) { startLevel(save.current); }
      else scene = 'title';
    });
  }

  // test hooks for automated QA (no gameplay effect)
  window.__glowjar = {
    state: function () { return { scene: scene, level: L && L.num, jars: L && L.jars, modal: modal && modal.type, portal: Portal.name, env: Portal.environment, save: save }; },
    solve: function () { return L ? solve(L.jars, CAP, 100000) : null; },
    tap: tapJar,
    advance: function (n) { for (var i = 0; i < (n || 60); i++) frame(last + 1000 / 60, true); },
    click: function (id) { var r = ui.regions.filter(function (q) { return q.id === id; })[0]; if (r) { r.onClick(); return true; } return false; },
    buttons: function () { return ui.regions.map(function (q) { return q.id; }); },
    start: startLevel,
    gen: function (n) { var t = performance.now(); var j = generateLevel(n); return { ms: Math.round(performance.now() - t), solvable: !!solve(j, CAP, 200000), jars: j.length }; }
  };

  boot();
})();
