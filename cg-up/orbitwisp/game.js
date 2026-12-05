/*
 * Orbitwisp - Quietkite Games
 * One-tap arcade: a little wisp of light circles a planet. Tap to fling it along its orbit,
 * catch the next planet's ring, climb through sectors of deep space.
 * All art drawn in code; all sound WebAudio synth.
 */
(function () {
  'use strict';

  var WW = 600;                       // world column width
  var SECTORS = [
    { name: 'Lumen Drift',  sky: ['#060a22', '#0e1a44'], neb: '#3d7bff', pl: ['#5ad1ff', '#2f6dd6'] },
    { name: 'Ember Reach',  sky: ['#170818', '#3a1230'], neb: '#ff7a4a', pl: ['#ffb36b', '#c4472f'] },
    { name: 'Tidal Veil',   sky: ['#04161a', '#0d3a3d'], neb: '#2ee6b6', pl: ['#7dffd6', '#1f9b8a'] },
    { name: 'Shard Belt',   sky: ['#120a24', '#2a1850'], neb: '#b47cff', pl: ['#d6b0ff', '#6b3fc4'] },
    { name: 'Hollow Crown', sky: ['#1a1405', '#3d2f0a'], neb: '#ffd23f', pl: ['#ffe58a', '#c49a1f'] },
    { name: 'Aurora Deep',  sky: ['#03140c', '#0a3322'], neb: '#7cff6b', pl: ['#b6ff9e', '#3a9b2f'] }
  ];
  var TRAILS = [
    { id: 'classic', name: 'Classic', cost: 0,   c: '#8fe9ff' },
    { id: 'ember',   name: 'Ember',   cost: 60,  c: '#ff9a3c' },
    { id: 'mint',    name: 'Mint',    cost: 120, c: '#7dffb0' },
    { id: 'violet',  name: 'Violet',  cost: 200, c: '#c08cff' },
    { id: 'rose',    name: 'Rose',    cost: 300, c: '#ff6b9a' },
    { id: 'prism',   name: 'Prism',   cost: 450, c: 'prism' },
    { id: 'gold',    name: 'Gold',    cost: 700, c: '#ffd23f' }
  ];
  var CONTINUE_COST = 50;

  var canvas = document.getElementById('game');
  var view = QK.setupCanvas(canvas, onResize);
  var ctx = view.ctx;
  var ui = new QK.UI(view);
  var audio = new QK.Audio(function () { return save.muted || Portal.sdkMuted || Portal.adActive; });

  var save = { best: 0, dust: 0, trail: 'classic', owned: ['classic'], muted: false, tutDone: false, runs: 0 };
  var scene = 'loading', modal = null, toast = null;
  var adsAvailable = false;
  var time = 0, last = 0;
  var R = null;                       // run state
  var stars = [];
  var particles = [];
  var titleAng = 0;

  function loadSave() {
    var s = Portal.load('save', null);
    if (s && typeof s === 'object') for (var k in save) if (s[k] !== undefined) save[k] = s[k];
    if (save.owned.indexOf('classic') < 0) save.owned.push('classic');
  }
  function persist() { if (!QK.attract) Portal.save('save', save); }

  /* ================= camera / coordinates ================= */
  function scale() { return Math.min(view.w / 540, view.h / 1000); } // portrait phones crop 30 units per side (planets stay within 125..475)
  function ox() { return (view.w - WW * scale()) / 2; }
  function visH() { return view.h / scale(); }
  function visLeft() { return -ox() / scale(); }
  function visRight() { return WW + ox() / scale(); }
  function sx(x) { return ox() + x * scale(); }
  function sy(y) { return (y - R.camY) * scale(); }

  /* ================= run ================= */
  function sectorOf(score) { return Math.floor(score / 10); }
  function sectorInfo(i) { return SECTORS[i % SECTORS.length]; }
  function sectorName(i) { return i < SECTORS.length ? SECTORS[i].name : SECTORS[i % SECTORS.length].name + ' ' + toRoman(Math.floor(i / SECTORS.length) + 1); }
  function toRoman(n) { return ['I', 'II', 'III', 'IV', 'V', 'VI', 'VII', 'VIII', 'IX', 'X'][Math.min(9, n - 1)]; }

  function newRun() {
    R = {
      planets: [], dust: [], rocks: [], seed: (Math.random() * 1e9) >>> 0,
      wisp: { state: 'orbit', p: 0, ang: Math.PI, rad: 0, x: 0, y: 0, vx: 0, vy: 0, fly: 0, trail: [], from: -1 },
      score: 0, dustRun: 0, camY: 0, decay: 0, usedContinue: false, doubled: false, banner: null, dead: false, deadT: 0,
      tutorial: !save.tutDone
    };
    R.rnd = QK.rng(R.seed);
    var p0 = { x: WW / 2, y: 0, r: 44, idx: 0, kind: 'normal', phase: 0, amp: 0, baseX: WW / 2, spin: 1, sector: 0 };
    p0.orbit = p0.r + 36;
    R.planets.push(p0);
    R.wisp.rad = p0.orbit;
    R.camY = -visH() * 0.68;
    ensurePlanets();
    placeWisp();
    scene = 'play'; modal = null;
    save.runs++; persist();
    Portal.gameplayStart();
  }

  function ensurePlanets() {
    var lastP = R.planets[R.planets.length - 1];
    while (lastP.y > R.camY - 700) {
      var idx = lastP.idx + 1, rnd = R.rnd, sec = sectorOf(idx);
      var ease = Math.min(1, idx / 40);
      var dy = 210 + rnd() * 80 + ease * 110;
      var spread = 120 + ease * 140;
      var x = QK.clamp(lastP.baseX + (rnd() - 0.5) * 2 * spread, 125, WW - 125);
      if (Math.abs(x - lastP.baseX) < 50) x = QK.clamp(lastP.baseX + (rnd() < 0.5 ? -1 : 1) * (70 + rnd() * 60), 125, WW - 125);
      var r = 24 + rnd() * 22 - ease * 6;
      var p = { x: x, baseX: x, y: lastP.y - dy, r: r, idx: idx, kind: 'normal', phase: rnd() * 6.28, amp: 0, spin: rnd() < 0.5 ? 1 : -1, sector: sec, craters: [] };
      p.orbit = r + 32 + (idx < 10 ? 6 : 0);
      if (sec >= 2 && rnd() < 0.45) { p.kind = 'moving'; p.amp = 40 + rnd() * (40 + Math.min(60, idx)); p.x = p.baseX = QK.clamp(x, 100 + p.amp, WW - 100 - p.amp); }
      for (var c = 0; c < 4; c++) p.craters.push({ a: rnd() * 6.28, d: rnd() * 0.6, s: 0.12 + rnd() * 0.15 });
      R.planets.push(p);
      // stardust between planets
      var n = 2 + Math.floor(rnd() * 3);
      for (var k = 1; k <= n; k++) {
        var t = k / (n + 1);
        R.dust.push({ x: QK.lerp(lastP.baseX, p.baseX, t) + (rnd() - 0.5) * 50, y: QK.lerp(lastP.y, p.y, t) + (rnd() - 0.5) * 30, taken: false, ph: rnd() * 6 });
      }
      // drifting rocks from sector 4
      if (sec >= 3 && rnd() < 0.3 + Math.min(0.3, (sec - 3) * 0.08)) {
        R.rocks.push({ x: rnd() * WW, y: (lastP.y + p.y) / 2, vx: (rnd() < 0.5 ? -1 : 1) * (60 + rnd() * 70 + sec * 6), r: 12 + rnd() * 8, rot: 0, pts: rockShape(rnd) });
      }
      lastP = p;
    }
    // drop entities far below
    var cut = R.camY + visH() + 400;
    R.dust = R.dust.filter(function (d) { return d.y < cut; });
    R.rocks = R.rocks.filter(function (k) { return k.y < cut; });
    R.planets = R.planets.filter(function (p) { return p.y < cut + 400 || p.idx >= Math.min(R.wisp.p, R.wisp.from < 0 ? R.wisp.p : R.wisp.from) - 1; });
  }
  function rockShape(rnd) { var pts = []; for (var i = 0; i < 8; i++) pts.push(0.7 + rnd() * 0.45); return pts; }

  function planetById(idx) { for (var i = 0; i < R.planets.length; i++) if (R.planets[i].idx === idx) return R.planets[i]; return null; }

  function placeWisp() {
    var w = R.wisp, p = planetById(w.p);
    w.x = p.x + Math.cos(w.ang) * w.rad; w.y = p.y + Math.sin(w.ang) * w.rad;
  }

  function decayLimit() { var sec = sectorOf(R.score); return sec < 1 ? Infinity : Math.max(2.6, 6.5 - sec * 0.6); }
  function orbitSpeed() { return 230 + Math.min(170, R.score * 3.2); } // tangential, units/s
  function launchSpeed() { return 600 + Math.min(220, R.score * 4); }

  function launch() {
    var w = R.wisp;
    if (!R || w.state !== 'orbit' || R.dead || modal || Portal.adPending || Portal.adActive) return;
    var p = planetById(w.p);
    var dir = p.spin;
    var tx = -Math.sin(w.ang) * dir, ty = Math.cos(w.ang) * dir;
    var sp = launchSpeed();
    w.vx = tx * sp; w.vy = ty * sp; w.state = 'fly'; w.fly = 0; w.from = w.p;
    sfx('launch');
  }

  function update(dt) {
    if (!R) return;
    var w = R.wisp;
    // planets
    R.planets.forEach(function (p) { if (p.kind === 'moving') p.x = p.baseX + Math.sin(time * 0.9 + p.phase) * p.amp; });
    R.rocks.forEach(function (k) {
      k.x += k.vx * dt; k.rot += dt * 1.5;
      var L = visLeft() - 40, Rr = visRight() + 40;
      if (k.x < L) k.x = Rr; if (k.x > Rr) k.x = L;
    });
    if (R.dead) { R.deadT += dt; return; }

    if (w.state === 'orbit') {
      var p = planetById(w.p);
      var omega = orbitSpeed() / w.rad;
      w.ang += omega * p.spin * dt;
      if (w.rad > p.orbit) w.rad = Math.max(p.orbit, w.rad - 60 * dt); else if (w.rad < p.orbit) w.rad = Math.min(p.orbit, w.rad + 60 * dt);
      R.decay += dt;
      var lim = decayLimit();
      if (R.decay > lim) { // orbit collapses: wisp spirals into planet
        w.rad -= 90 * dt;
        if (w.rad < p.r + 4) return die('Orbit collapsed');
      }
      placeWisp();
    } else if (w.state === 'fly') {
      w.fly += dt;
      // gentle gravity from nearby planets (not the one just left during the first moments)
      R.planets.forEach(function (p) {
        if (p.idx === w.from && w.fly < 0.25) return;
        var dx = p.x - w.x, dy = p.y - w.y, d2 = dx * dx + dy * dy, d = Math.sqrt(d2);
        if (d < p.orbit * 2.4 && d > 1) {
          var a = Math.min(900, 2.2e6 * (p.r / 40) / d2);
          w.vx += dx / d * a * dt; w.vy += dy / d * a * dt;
        }
      });
      w.x += w.vx * dt; w.y += w.vy * dt;
      // capture
      for (var i = 0; i < R.planets.length; i++) {
        var q = R.planets[i];
        if (q.idx === w.from && w.fly < 0.35) continue;
        var ddx = w.x - q.x, ddy = w.y - q.y, dd = Math.sqrt(ddx * ddx + ddy * ddy);
        if (dd < q.orbit + 8) {
          var cross = ddx * w.vy - ddy * w.vx;
          q.spin = cross >= 0 ? 1 : -1;
          w.state = 'orbit'; w.p = q.idx; w.ang = Math.atan2(ddy, ddx); w.rad = QK.clamp(dd, q.r + 12, q.orbit + 8);
          R.decay = 0;
          if (q.idx > R.score) {
            var prevSec = sectorOf(R.score);
            R.score = q.idx;
            sfx('catch', R.score);
            burst(q.x, q.y, sectorInfo(q.sector).pl[0], 10, q.orbit * 0.3);
            if (sectorOf(R.score) > prevSec) { R.banner = { text: 'Sector ' + (sectorOf(R.score) + 1) + ': ' + sectorName(sectorOf(R.score)), t: 0 }; sfx('sector'); }
            if (R.tutorial && R.score >= 5) { R.tutorial = false; save.tutDone = true; persist(); showToast('Nice! You are on your own now'); }
          } else sfx('catchOld');
          break;
        }
      }
      if (w.state === 'fly') {
        if (w.x < visLeft() - 30 || w.x > visRight() + 30) return die('Lost in space');
        if (w.y > R.camY + visH() + 60) return die('Lost in space');
        if (w.fly > 3.2) return die('Lost in space');
      }
    }
    // dust
    R.dust.forEach(function (d) {
      if (d.taken) return;
      var dx = d.x - w.x, dy = d.y - w.y;
      if (dx * dx + dy * dy < 26 * 26) { d.taken = true; R.dustRun++; save.dust++; sfx('dust'); burst(d.x, d.y, '#fff6c0', 5, 0); }
    });
    // rocks
    for (var k = 0; k < R.rocks.length; k++) {
      var rk = R.rocks[k], rx = rk.x - w.x, ry = rk.y - w.y;
      if (rx * rx + ry * ry < (rk.r + 7) * (rk.r + 7)) return die('Hit a space rock');
    }
    // trail
    w.trail.push({ x: w.x, y: w.y });
    if (w.trail.length > 26) w.trail.shift();
    // camera follows the current planet (or the wisp in flight)
    var focusY = w.state === 'orbit' ? planetById(w.p).y : Math.min(w.y, planetById(w.from).y);
    var target = focusY - visH() * 0.66;
    R.camY += (target - R.camY) * Math.min(1, dt * 4.5);
    ensurePlanets();
  }

  function die(reason) {
    if (R.dead) return;
    R.dead = true; R.deadT = 0; R.reason = reason;
    R.wisp.state = 'dead';
    burst(R.wisp.x, R.wisp.y, trailColor(0), 30, 0);
    sfx('die');
    Portal.gameplayStop();
    persist();
    setTimeout(function () {
      if (!R || !R.dead) return;
      if (QK.attract) { newRun(); return; }
      var canContinue = !R.usedContinue && R.score >= 3;
      if (canContinue) modal = { type: 'continue', t: 0 };
      else finishRun(true);
    }, 900);
  }

  function finishRun(withMidgame) {
    var newBest = R.score > save.best;
    R.newBest = newBest;
    if (newBest) { save.best = R.score; if (R.score >= 10) Portal.happytime(); }
    persist();
    var show = function () { modal = { type: 'results', t: 0 }; };
    // Natural break after a finished run; never on the first two runs; SDK enforces cooldown.
    if (withMidgame && save.runs > 2) Portal.midgame().then(show); else show();
  }

  function continueRun() {
    R.usedContinue = true; R.dead = false; modal = null;
    var w = R.wisp, p = planetById(R.score) || planetById(w.from) || R.planets[0];
    w.state = 'orbit'; w.p = p.idx; w.rad = p.orbit; w.ang = -Math.PI / 2; w.trail = []; R.decay = 0;
    // clear nearby rocks for a fair restart
    R.rocks = R.rocks.filter(function (k) { return Math.abs(k.y - p.y) > 260; });
    placeWisp();
    sfx('reward');
    Portal.gameplayStart();
  }

  function trailColor(i) {
    var t = TRAILS.filter(function (q) { return q.id === save.trail; })[0] || TRAILS[0];
    if (t.c === 'prism') return 'hsl(' + ((time * 120 + i * 14) % 360) + ',100%,70%)';
    return t.c;
  }

  /* ================= audio ================= */
  var PENTA = [261.6, 293.7, 329.6, 392.0, 440.0];
  function sfx(name, arg) {
    switch (name) {
      case 'launch': audio.noise({ d: 0.22, f: 1800, filter: 'bandpass', v: 0.14 }); audio.tone({ f: 300, f2: 700, d: 0.16, type: 'sine', v: 0.12 }); break;
      case 'catch':
        var n = PENTA[(arg || 0) % 5] * (1 + Math.floor(((arg || 0) % 15) / 5));
        audio.tone({ f: n * 2, d: 0.25, type: 'triangle', v: 0.16 }); audio.tone({ f: n * 3, d: 0.3, type: 'sine', v: 0.08, delay: 0.05 }); break;
      case 'catchOld': audio.tone({ f: 500, d: 0.12, type: 'sine', v: 0.1 }); break;
      case 'dust': audio.tone({ f: 1400 + Math.random() * 300, d: 0.08, type: 'sine', v: 0.07 }); break;
      case 'die': audio.noise({ d: 0.6, f: 600, v: 0.25 }); audio.tone({ f: 400, f2: 60, d: 0.6, type: 'sawtooth', v: 0.08 }); break;
      case 'sector': [0, 2, 4, 5].forEach(function (k, i) { audio.tone({ f: [261.6, 329.6, 392, 523.3, 659.3, 784][k], d: 0.4, type: 'triangle', v: 0.13, delay: i * 0.08 }); }); break;
      case 'reward': [0, 2, 4].forEach(function (k, i) { audio.tone({ f: PENTA[k] * 2, d: 0.3, type: 'triangle', v: 0.13, delay: i * 0.07 }); }); break;
      case 'click': audio.tone({ f: 660, d: 0.06, type: 'sine', v: 0.1 }); break;
      case 'buy': audio.tone({ f: 880, d: 0.12, v: 0.12 }); audio.tone({ f: 1320, d: 0.25, v: 0.1, delay: 0.08 }); break;
    }
  }
  function startMusic() { audio.unlock(); audio.startMusic([220, 261.6, 329.6, 392, 440, 523.3], 92); }

  /* ================= drawing ================= */
  function onResize() {
    stars = [];
    var rnd = QK.rng(11);
    for (var l = 0; l < 3; l++) for (var i = 0; i < 60 + l * 30; i++) stars.push({ x: rnd(), y: rnd(), l: l, r: 0.4 + rnd() * (1.4 - l * 0.3), tw: rnd() * 6 });
  }

  function currentSector() { return R ? sectorOf(R.score) : 0; }

  function drawSpace(camY) {
    var sec = sectorInfo(currentSector());
    var g = ctx.createLinearGradient(0, 0, 0, view.h);
    g.addColorStop(0, sec.sky[0]); g.addColorStop(1, sec.sky[1]);
    ctx.fillStyle = g; ctx.fillRect(0, 0, view.w, view.h);
    // nebula blobs (parallax)
    for (var i = 0; i < 3; i++) {
      var ny = ((i * 0.45 * view.h - camY * 0.08 * scale()) % (view.h * 1.4) + view.h * 1.4) % (view.h * 1.4) - view.h * 0.2;
      var nx = view.w * (0.2 + 0.3 * i);
      var rad = Math.max(view.w, view.h) * 0.35;
      var ng = ctx.createRadialGradient(nx, ny, 0, nx, ny, rad);
      ng.addColorStop(0, hexA(sec.neb, 0.16)); ng.addColorStop(1, hexA(sec.neb, 0));
      ctx.fillStyle = ng; ctx.fillRect(nx - rad, ny - rad, rad * 2, rad * 2);
    }
    for (var s = 0; s < stars.length; s++) {
      var st = stars[s], par = [0.05, 0.12, 0.25][st.l];
      var y = ((st.y * view.h - camY * par * scale()) % view.h + view.h) % view.h;
      ctx.globalAlpha = 0.35 + 0.5 * (0.5 + 0.5 * Math.sin(time * 1.5 + st.tw));
      ctx.fillStyle = '#fff';
      ctx.fillRect(st.x * view.w, y, st.r * 1.6, st.r * 1.6);
    }
    ctx.globalAlpha = 1;
  }

  function hexA(hex, a) { var n = parseInt(hex.slice(1), 16); return 'rgba(' + (n >> 16 & 255) + ',' + (n >> 8 & 255) + ',' + (n & 255) + ',' + a + ')'; }

  function drawPlanet(p, X, Y, S, current) {
    var pal = sectorInfo(p.sector).pl, r = p.r * S;
    // orbit ring
    ctx.save();
    ctx.setLineDash([4 * S, 7 * S]);
    ctx.lineDashOffset = -time * 20 * p.spin;
    ctx.strokeStyle = current ? 'rgba(255,255,255,0.5)' : 'rgba(255,255,255,0.22)';
    ctx.lineWidth = 2 * S;
    ctx.beginPath(); ctx.arc(X, Y, p.orbit * S, 0, 7); ctx.stroke();
    ctx.restore();
    // glow
    var gl = ctx.createRadialGradient(X, Y, r * 0.8, X, Y, r * 1.9);
    gl.addColorStop(0, hexA(pal[0], 0.35)); gl.addColorStop(1, hexA(pal[0], 0));
    ctx.fillStyle = gl; ctx.beginPath(); ctx.arc(X, Y, r * 1.9, 0, 7); ctx.fill();
    // body
    var b = ctx.createRadialGradient(X - r * 0.4, Y - r * 0.4, r * 0.1, X, Y, r);
    b.addColorStop(0, '#ffffff'); b.addColorStop(0.25, pal[0]); b.addColorStop(1, pal[1]);
    ctx.fillStyle = b; ctx.beginPath(); ctx.arc(X, Y, r, 0, 7); ctx.fill();
    // craters
    ctx.fillStyle = 'rgba(0,0,0,0.13)';
    (p.craters || []).forEach(function (c) { ctx.beginPath(); ctx.arc(X + Math.cos(c.a) * c.d * r, Y + Math.sin(c.a) * c.d * r, c.s * r, 0, 7); ctx.fill(); });
    // terminator shade
    var sh = ctx.createLinearGradient(X - r, Y - r, X + r, Y + r);
    sh.addColorStop(0.5, 'rgba(0,0,0,0)'); sh.addColorStop(1, 'rgba(0,0,0,0.35)');
    ctx.fillStyle = sh; ctx.beginPath(); ctx.arc(X, Y, r, 0, 7); ctx.fill();
    if (p.kind === 'moving') { ctx.strokeStyle = 'rgba(255,255,255,0.35)'; ctx.lineWidth = 1.5 * S; ctx.beginPath(); ctx.ellipse(X, Y, r * 1.45, r * 0.35, -0.3, 0, 7); ctx.stroke(); }
    // decay timer arc
    if (current && isFinite(decayLimit())) {
      var frac = QK.clamp(1 - R.decay / decayLimit(), 0, 1);
      ctx.strokeStyle = frac > 0.35 ? 'rgba(255,255,255,0.85)' : 'rgba(255,90,90,' + (0.6 + 0.4 * Math.sin(time * 20)) + ')';
      ctx.lineWidth = 4 * S; ctx.lineCap = 'round';
      ctx.beginPath(); ctx.arc(X, Y, r + 7 * S, -Math.PI / 2, -Math.PI / 2 + frac * Math.PI * 2); ctx.stroke();
    }
    QK.text(ctx, String(p.idx), X, Y + 1, Math.max(10, r * 0.55), 'rgba(255,255,255,0.55)');
  }

  function drawWisp(x, y, S, trail) {
    // trail
    for (var i = 1; i < trail.length; i++) {
      var a = trail[i - 1], b = trail[i], t = i / trail.length;
      ctx.strokeStyle = trailColor(i); ctx.globalAlpha = t * 0.8; ctx.lineWidth = 7 * S * t; ctx.lineCap = 'round';
      ctx.beginPath(); ctx.moveTo(sx(a.x), sy(a.y)); ctx.lineTo(sx(b.x), sy(b.y)); ctx.stroke();
    }
    ctx.globalAlpha = 1;
    drawWispCore(x, y, S);
  }
  function drawWispCore(x, y, S) {
    var col = trailColor(0);
    var pulse = 1 + Math.sin(time * 10) * 0.08;
    var g = ctx.createRadialGradient(x, y, 0, x, y, 22 * S * pulse);
    g.addColorStop(0, '#ffffff'); g.addColorStop(0.25, col); g.addColorStop(1, 'rgba(0,0,0,0)');
    ctx.fillStyle = g; ctx.beginPath(); ctx.arc(x, y, 22 * S * pulse, 0, 7); ctx.fill();
    ctx.fillStyle = '#fff'; ctx.beginPath(); ctx.arc(x, y, 5 * S, 0, 7); ctx.fill();
  }

  function drawDust(d, S) {
    var X = sx(d.x), Y = sy(d.y), s = (6 + Math.sin(time * 4 + d.ph) * 1.5) * S;
    ctx.save(); ctx.translate(X, Y); ctx.rotate(time + d.ph);
    var g = ctx.createRadialGradient(0, 0, 0, 0, 0, s * 2.4);
    g.addColorStop(0, 'rgba(255,246,190,0.6)'); g.addColorStop(1, 'rgba(255,246,190,0)');
    ctx.fillStyle = g; ctx.fillRect(-s * 2.4, -s * 2.4, s * 4.8, s * 4.8);
    ctx.fillStyle = '#fff6c0';
    ctx.beginPath(); ctx.moveTo(0, -s); ctx.lineTo(s * 0.28, -s * 0.28); ctx.lineTo(s, 0); ctx.lineTo(s * 0.28, s * 0.28); ctx.lineTo(0, s); ctx.lineTo(-s * 0.28, s * 0.28); ctx.lineTo(-s, 0); ctx.lineTo(-s * 0.28, -s * 0.28); ctx.closePath(); ctx.fill();
    ctx.restore();
  }

  function drawRock(k, S) {
    var X = sx(k.x), Y = sy(k.y), r = k.r * S;
    ctx.save(); ctx.translate(X, Y); ctx.rotate(k.rot);
    ctx.beginPath();
    k.pts.forEach(function (m, i) { var a = i / k.pts.length * Math.PI * 2; ctx.lineTo(Math.cos(a) * r * m, Math.sin(a) * r * m); });
    ctx.closePath();
    ctx.fillStyle = '#6b6078'; ctx.fill(); ctx.strokeStyle = '#ff6b6b'; ctx.lineWidth = 2 * S; ctx.stroke();
    ctx.fillStyle = 'rgba(0,0,0,0.25)'; ctx.beginPath(); ctx.arc(r * 0.2, r * 0.1, r * 0.25, 0, 7); ctx.fill();
    ctx.restore();
  }

  function drawAim(S) {
    var w = R.wisp; if (w.state !== 'orbit') return;
    var p = planetById(w.p), dir = p.spin;
    var tx = -Math.sin(w.ang) * dir, ty = Math.cos(w.ang) * dir;
    ctx.save(); ctx.setLineDash([6 * S, 8 * S]); ctx.strokeStyle = 'rgba(255,255,255,0.55)'; ctx.lineWidth = 2.5 * S;
    ctx.beginPath(); ctx.moveTo(sx(w.x), sy(w.y)); ctx.lineTo(sx(w.x + tx * 260), sy(w.y + ty * 260)); ctx.stroke(); ctx.restore();
  }

  function drawWorld() {
    var S = scale();
    // column edges (subtle) when the screen is wider than the play column
    if (ox() > 4) {
      ctx.fillStyle = 'rgba(255,255,255,0.03)';
      ctx.fillRect(0, 0, ox(), view.h); ctx.fillRect(view.w - ox(), 0, ox(), view.h);
    }
    R.planets.forEach(function (p) {
      var Y = sy(p.y); if (Y < -200 || Y > view.h + 200) return;
      drawPlanet(p, sx(p.x), Y, S, R.wisp.state === 'orbit' && R.wisp.p === p.idx);
    });
    R.dust.forEach(function (d) { if (!d.taken) drawDust(d, S); });
    R.rocks.forEach(function (k) { drawRock(k, S); });
    if (R.tutorial && !R.dead) drawAim(S);
    if (!R.dead) drawWisp(sx(R.wisp.x), sy(R.wisp.y), S, R.wisp.trail);
  }

  function drawHUD() {
    var top = 12, h = 46;
    ui.button('pause', 12, top, h, h, '', openPause, { icon: QK.icons.pause, color: '#8fd3ff', radius: 12 });
    QK.text(ctx, String(R.score), view.w / 2, top + 26, 44, '#ffffff', { glow: trailColor(0), glowSize: 18 });
    QK.text(ctx, 'Best ' + Math.max(save.best, R.score), view.w / 2, top + 60, 14, 'rgba(255,255,255,0.6)', { weight: 'normal' });
    QK.text(ctx, String(save.dust), view.w - 40, top + 24, 22, '#fff6c0', { align: 'right' });
    ctx.save(); ctx.translate(view.w - 24, top + 24); ctx.rotate(time);
    ctx.fillStyle = '#fff6c0'; ctx.beginPath();
    for (var i = 0; i < 8; i++) { var a = i * Math.PI / 4, rr = i % 2 ? 3 : 9; ctx.lineTo(Math.cos(a) * rr, Math.sin(a) * rr); }
    ctx.closePath(); ctx.fill(); ctx.restore();
    if (R.tutorial && !R.dead) {
      var msg = R.wisp.state === 'orbit' ? (R.score === 0 ? 'Tap anywhere to launch along the dotted line' : 'Catch the next planet\'s ring!') : '';
      if (msg) { var fs = QK.fitText(ctx, msg, view.w - 30, 20); QK.text(ctx, msg, view.w / 2, view.h - 60, fs, '#fff', { stroke: 'rgba(0,0,0,0.7)', strokeWidth: 5 }); }
    }
    if (R.banner) {
      R.banner.t += 1 / 60;
      if (R.banner.t > 2.6) R.banner = null;
      else {
        var a2 = Math.min(1, R.banner.t * 4, (2.6 - R.banner.t) * 3);
        ctx.globalAlpha = a2;
        var fs2 = QK.fitText(ctx, R.banner.text, view.w - 40, 30);
        QK.text(ctx, R.banner.text, view.w / 2, view.h * 0.3, fs2, '#fff', { glow: sectorInfo(currentSector()).neb, stroke: 'rgba(0,0,0,0.5)', strokeWidth: 5 });
        ctx.globalAlpha = 1;
      }
    }
    if (isFinite(decayLimit()) && R.score >= 10 && R.score < 13 && R.wisp.state === 'orbit') {
      QK.text(ctx, 'Orbits now fade - launch before the ring runs out!', view.w / 2, view.h - 60, QK.fitText(ctx, 'Orbits now fade - launch before the ring runs out!', view.w - 30, 17), '#ffd0d0', { stroke: 'rgba(0,0,0,0.7)', strokeWidth: 4 });
    }
  }

  function openPause() { if (R.dead) return; sfx('click'); modal = { type: 'pause' }; Portal.gameplayStop(); }
  function closeModal() { modal = null; if (scene === 'play' && R && !R.dead) Portal.gameplayStart(); }

  function burst(x, y, c, n, spread) {
    for (var i = 0; i < n; i++) {
      var a = Math.random() * 6.283, sp = 60 + Math.random() * 180;
      particles.push({ x: x + Math.cos(a) * spread, y: y + Math.sin(a) * spread, vx: Math.cos(a) * sp, vy: Math.sin(a) * sp, life: 0.8, max: 0.8, c: c });
    }
  }
  function drawParticles(dt) {
    if (!R) { particles.length = 0; return; }
    var S = scale();
    for (var i = particles.length - 1; i >= 0; i--) {
      var p = particles[i];
      p.life -= dt; if (p.life <= 0) { particles.splice(i, 1); continue; }
      p.x += p.vx * dt; p.y += p.vy * dt; p.vx *= 0.97; p.vy *= 0.97;
      ctx.globalAlpha = p.life / p.max; ctx.fillStyle = p.c;
      ctx.beginPath(); ctx.arc(sx(p.x), sy(p.y), 3 * S, 0, 7); ctx.fill();
    }
    ctx.globalAlpha = 1;
  }

  function panel(w, h) {
    var x = view.w / 2 - w / 2, y = view.h / 2 - h / 2;
    ctx.fillStyle = 'rgba(3,4,16,0.6)'; ctx.fillRect(0, 0, view.w, view.h);
    QK.roundRect(ctx, x, y, w, h, 24);
    var g = ctx.createLinearGradient(0, y, 0, y + h); g.addColorStop(0, '#22336e'); g.addColorStop(1, '#141c45');
    ctx.fillStyle = g; ctx.fill(); ctx.lineWidth = 3; ctx.strokeStyle = 'rgba(143,233,255,0.6)'; ctx.stroke();
    return { x: x, y: y, w: w, h: h };
  }

  function drawModal() {
    if (!modal) return;
    var pw = Math.min(360, view.w - 30);
    if (modal.type === 'pause') {
      var p = panel(pw, 320), bx = p.x + 30, bw = p.w - 60;
      QK.text(ctx, 'Paused', view.w / 2, p.y + 44, 34, '#fff', { glow: '#8fe9ff' });
      ui.button('m_resume', bx, p.y + 80, bw, 56, 'Resume', function () { sfx('click'); closeModal(); }, { icon: QK.icons.play });
      ui.button('m_restart', bx, p.y + 148, bw, 48, 'Restart run', function () { sfx('click'); Portal.gameplayStop(); newRun(); }, { color: '#8fd3ff', icon: QK.icons.restart, size: 20 });
      ui.button('m_home', bx, p.y + 206, bw / 2 - 6, 48, 'Home', function () { sfx('click'); goHome(); }, { color: '#8fd3ff', icon: QK.icons.home, size: 20 });
      ui.button('m_sound', bx + bw / 2 + 6, p.y + 206, bw / 2 - 6, 48, effectiveMuted() ? 'Sound off' : 'Sound on', toggleSound, { color: '#c9b8ff', size: 17, icon: QK.icons.sound(!effectiveMuted()) });
      if (Portal.sdkMuted) QK.text(ctx, 'Sound is muted by the site settings', view.w / 2, p.y + 285, 13, 'rgba(255,255,255,0.6)', { weight: 'normal' });
    } else if (modal.type === 'continue') {
      var p2 = panel(pw, 330), bx2 = p2.x + 28, bw2 = p2.w - 56, y2 = p2.y + 130;
      QK.text(ctx, R.reason || 'Lost in space', view.w / 2, p2.y + 44, 28, '#fff', { glow: '#ff6b6b' });
      QK.text(ctx, 'Keep going from planet ' + R.score + '?', view.w / 2, p2.y + 88, 18, '#dfe8ff', { weight: 'normal' });
      if (adsAvailable) {
        ui.button('c_ad', bx2, y2, bw2, 54, 'Watch an ad to continue (optional)', function () {
          Portal.rewarded().then(function (ok) { if (ok) continueRun(); else showToast('No ad available right now'); });
        }, { icon: QK.icons.film, color: '#7cff6b', size: 17 });
        y2 += 64;
      }
      ui.button('c_dust', bx2, y2, bw2, 48, 'Use ' + CONTINUE_COST + ' stardust (you have ' + save.dust + ')', function () {
        save.dust -= CONTINUE_COST; persist(); continueRun();
      }, { color: '#ffd23f', disabled: save.dust < CONTINUE_COST, size: 16 });
      y2 += 58;
      ui.button('c_no', bx2, y2, bw2, 44, 'No thanks', function () { sfx('click'); modal = null; finishRun(false); }, { color: '#8fd3ff', size: 17 });
    } else if (modal.type === 'results') {
      modal.t += 1 / 60;
      var p3 = panel(pw, 380), bx3 = p3.x + 28, bw3 = p3.w - 56;
      var s = QK.easeOutBack(Math.min(1, modal.t * 3));
      ctx.save(); ctx.translate(view.w / 2, p3.y + 70); ctx.scale(s, s);
      QK.text(ctx, String(R.score), 0, 0, 64, '#fff', { glow: trailColor(0) });
      ctx.restore();
      QK.text(ctx, R.newBest ? 'New best!' : 'Best: ' + save.best, view.w / 2, p3.y + 118, 20, R.newBest ? '#ffd23f' : '#dfe8ff');
      QK.text(ctx, 'Reached ' + sectorName(sectorOf(R.score)) + '  -  +' + R.dustRun + ' stardust', view.w / 2, p3.y + 148, QK.fitText(ctx, 'Reached ' + sectorName(sectorOf(R.score)) + '  -  +' + R.dustRun + ' stardust', bw3, 16), '#dfe8ff', { weight: 'normal' });
      ui.button('r_again', bx3, p3.y + 176, bw3, 58, 'Play again', function () { sfx('click'); newRun(); }, { icon: QK.icons.play });
      var y3 = p3.y + 246;
      if (adsAvailable && !R.doubled && R.dustRun > 0) {
        ui.button('r_double', bx3, y3, bw3, 48, 'Watch an ad: 2x stardust (optional)', function () {
          Portal.rewarded().then(function (ok) {
            if (ok) { R.doubled = true; save.dust += R.dustRun; R.dustRun *= 2; persist(); sfx('reward'); showToast('Stardust doubled!'); }
            else showToast('No ad available right now');
          });
        }, { icon: QK.icons.film, color: '#7cff6b', size: 15 });
        y3 += 58;
      }
      ui.button('r_shop', bx3, y3, bw3 / 2 - 6, 44, 'Trails', function () { sfx('click'); modal = { type: 'shop', back: 'results' }; }, { color: '#c9b8ff', size: 18 });
      ui.button('r_home', bx3 + bw3 / 2 + 6, y3, bw3 / 2 - 6, 44, 'Home', function () { sfx('click'); goHome(); }, { color: '#8fd3ff', size: 18, icon: QK.icons.home });
    } else if (modal.type === 'shop') {
      var rows = TRAILS.length, ph = 120 + rows * 50;
      var p4 = panel(pw, Math.min(ph, view.h - 20)), bx4 = p4.x + 24, bw4 = p4.w - 48;
      QK.text(ctx, 'Wisp Trails', view.w / 2, p4.y + 36, 28, '#fff', { glow: '#8fe9ff' });
      QK.text(ctx, 'Stardust: ' + save.dust, view.w / 2, p4.y + 66, 16, '#fff6c0', { weight: 'normal' });
      var rowH = Math.min(50, (p4.h - 150) / rows);
      TRAILS.forEach(function (t, i) {
        var y = p4.y + 86 + i * rowH, owned = save.owned.indexOf(t.id) >= 0, sel = save.trail === t.id;
        var col = t.c === 'prism' ? 'hsl(' + ((time * 120) % 360) + ',100%,70%)' : t.c;
        ctx.fillStyle = col; ctx.beginPath(); ctx.arc(bx4 + 14, y + rowH / 2 - 2, 9, 0, 7); ctx.fill();
        QK.text(ctx, t.name, bx4 + 34, y + rowH / 2 - 2, 17, '#fff', { align: 'left' });
        var label = sel ? 'Equipped' : owned ? 'Equip' : t.cost + ' dust';
        ui.button('t_' + t.id, bx4 + bw4 - 120, y + 3, 120, rowH - 10, label, function () {
          if (sel) return;
          if (owned) { save.trail = t.id; persist(); sfx('click'); return; }
          if (save.dust >= t.cost) { save.dust -= t.cost; save.owned.push(t.id); save.trail = t.id; persist(); sfx('buy'); }
          else showToast('Collect more stardust on your runs');
        }, { color: sel ? '#7cff6b' : owned ? '#8fd3ff' : save.dust >= t.cost ? '#ffd23f' : '#5a6290', size: 15 });
      });
      ui.button('s_back', bx4, p4.y + p4.h - 54, bw4, 42, 'Back', function () { sfx('click'); modal = modal.back === 'results' ? { type: 'results', t: 1 } : null; }, { color: '#8fd3ff', size: 18 });
    }
  }

  function goHome() { modal = null; Portal.gameplayStop(); scene = 'title'; R = null; }

  function drawTitle() {
    var cx = view.w / 2, size = Math.min(view.w * 0.13, view.h * 0.1, 84);
    var fs = QK.fitText(ctx, 'ORBITWISP', view.w * 0.9, size);
    QK.text(ctx, 'ORBITWISP', cx, view.h * 0.17, fs, '#ffffff', { glow: '#8fe9ff', glowSize: fs * 0.5, stroke: '#1a2a66', strokeWidth: fs * 0.1 });
    QK.text(ctx, 'Tap. Fling. Catch the next orbit.', cx, view.h * 0.17 + fs * 0.85, Math.min(20, view.w * 0.045), 'rgba(220,235,255,0.8)', { weight: 'normal' });
    // demo planet + orbiting wisp
    var S = Math.min(1.4, view.h / 700), py = view.h * 0.46, pr = 46;
    var pd = { r: pr, orbit: pr + 36, spin: 1, sector: 0, kind: 'normal', idx: '', craters: [{ a: 1, d: 0.4, s: 0.2 }, { a: 3, d: 0.5, s: 0.15 }] };
    drawPlanet(pd, cx, py, S, false);
    titleAng += 0.03;
    var wx = cx + Math.cos(titleAng) * pd.orbit * S, wy = py + Math.sin(titleAng) * pd.orbit * S;
    drawWispCore(wx, wy, S);
    var bw = Math.min(280, view.w * 0.72), y = view.h * 0.68;
    ui.button('play', cx - bw / 2, y, bw, 64, 'Play', function () { sfx('click'); audio.unlock(); startMusic(); newRun(); }, { icon: QK.icons.play, size: 28 });
    ui.button('shop', cx - bw / 2, y + 80, bw * 0.62, 52, 'Trails', function () { sfx('click'); modal = { type: 'shop' }; }, { color: '#c9b8ff' });
    ui.button('sound', cx - bw / 2 + bw * 0.62 + 12, y + 80, bw * 0.38 - 12, 52, '', toggleSound, { color: '#8fd3ff', icon: QK.icons.sound(!effectiveMuted()) });
    if (save.best > 0) QK.text(ctx, 'Best: ' + save.best + '   Stardust: ' + save.dust, cx, y + 160, 17, 'rgba(255,255,255,0.75)', { weight: 'normal' });
    QK.text(ctx, 'Quietkite Games', cx, view.h - 18, 14, 'rgba(255,255,255,0.4)', { weight: 'normal' });
  }

  function effectiveMuted() { return save.muted || Portal.sdkMuted; }
  function toggleSound() {
    if (Portal.sdkMuted) { showToast('Sound is muted by the site settings'); return; }
    save.muted = !save.muted; persist(); audio.unlock(); audio.apply();
    if (!save.muted) { startMusic(); sfx('click'); }
  }
  function showToast(msg) { toast = { msg: msg, t: 0 }; }
  function drawToast(dt) {
    if (!toast) return;
    toast.t += dt; if (toast.t > 2.4) { toast = null; return; }
    ctx.globalAlpha = Math.min(1, toast.t * 5, (2.4 - toast.t) * 3);
    var fs = QK.fitText(ctx, toast.msg, view.w - 60, 18);
    ctx.font = 'bold ' + fs + 'px ' + QK.FONT;
    var w = Math.min(view.w - 30, ctx.measureText(toast.msg).width + 40);
    QK.roundRect(ctx, view.w / 2 - w / 2, view.h * 0.2 - 22, w, 44, 22);
    ctx.fillStyle = 'rgba(10,14,40,0.92)'; ctx.fill(); ctx.strokeStyle = 'rgba(143,233,255,0.6)'; ctx.lineWidth = 2; ctx.stroke();
    QK.text(ctx, toast.msg, view.w / 2, view.h * 0.2, fs, '#fff');
    ctx.globalAlpha = 1;
  }

  /* ================= loop ================= */
  function frame(ts, manual) {
    var dt = QK.clamp((ts - last) / 1000 || 0, 0, 0.05);
    last = Math.max(last, ts);
    var frozen = Portal.adActive || (modal && scene === 'play');
    if (Portal.adActive) dt = 0;
    time += dt;
    ui.beginFrame();
    if (scene === 'play' && R) {
      if (!frozen) update(dt);
      drawSpace(R.camY);
      drawWorld();
      drawParticles(frozen ? 0 : dt);
      if (!modal) drawHUD();
    } else {
      drawSpace(time * -40);
      if (scene === 'loading') QK.text(ctx, 'Loading...', view.w / 2, view.h / 2, 22, '#fff', { weight: 'normal' });
      else drawTitle();
    }
    drawModal();
    drawToast(dt);
    if (Portal.adPending || Portal.adActive) {
      ctx.fillStyle = 'rgba(2,3,12,0.7)'; ctx.fillRect(0, 0, view.w, view.h);
      QK.text(ctx, 'Loading...', view.w / 2, view.h / 2, 22, '#fff', { weight: 'normal' });
    }
    ui.endFrame();
    if (!manual) requestAnimationFrame(frame);
  }

  /* ================= input ================= */
  function pos(e) { var r = canvas.getBoundingClientRect(); return { x: e.clientX - r.left, y: e.clientY - r.top }; }
  canvas.addEventListener('pointerdown', function (e) {
    e.preventDefault(); audio.unlock();
    if (Portal.adPending || Portal.adActive) return;
    var p = pos(e);
    if (ui.pointerDown(p.x, p.y)) return;
    if (scene === 'play' && !modal) launch();
  });
  canvas.addEventListener('pointerup', function (e) {
    if (Portal.adPending || Portal.adActive) { ui.pressed = null; return; }
    var p = pos(e); ui.pointerUp(p.x, p.y);
  });
  canvas.addEventListener('pointermove', function (e) { var p = pos(e); ui.pointerMove(p.x, p.y); });
  canvas.addEventListener('contextmenu', function (e) { e.preventDefault(); });
  window.addEventListener('keydown', function (e) {
    if (['Space', 'ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight'].indexOf(e.code) >= 0) e.preventDefault();
    if (Portal.adPending || Portal.adActive) return;
    audio.unlock();
    if (scene !== 'play' || !R) return;
    if (e.key === 'Escape' || e.key === 'p') { if (modal && modal.type === 'pause') closeModal(); else if (!modal) openPause(); return; }
    if (!modal && (e.code === 'Space' || e.code === 'ArrowUp' || e.code === 'Enter' || e.code === 'KeyW')) { if (!e.repeat) launch(); }
  });

  Portal.on('resume', function () { last = performance.now(); });
  Portal.on('mute', function () { audio.apply(); });

  function boot() {
    onResize();
    requestAnimationFrame(frame);
    Portal.init('orbitwisp_').then(function () {
      Portal.loadingStart();
      loadSave();
      Portal.loadingStop();
      Portal.hasAdblock().then(function (b) { adsAvailable = Portal.name !== 'none' && !b; });
      if (QK.attract) {
        save.tutDone = true; newRun();
        setInterval(function () { if (window.__orbitwisp) window.__orbitwisp.autoStep(); }, 16);
        if (QK.query.get('record')) QK.startRecording(canvas, +QK.query.get('record') || 20, 'orbitwisp');
      } else if (Portal.landInGameplay()) newRun(); else scene = 'title';
    });
  }

  // QA hooks (no gameplay effect)
  window.__orbitwisp = {
    state: function () { return { scene: scene, modal: modal && modal.type, score: R && R.score, wisp: R && R.wisp.state, dead: R && R.dead, reason: R && R.reason, save: save, portal: Portal.name }; },
    advance: function (n) { for (var i = 0; i < (n || 60); i++) frame(last + 1000 / 60, true); },
    click: function (id) { var r = ui.regions.filter(function (q) { return q.id === id; })[0]; if (r) { r.onClick(); return true; } return false; },
    buttons: function () { return ui.regions.map(function (q) { return q.id; }); },
    launch: launch,
    /** Auto-pilot for QA: launch when the tangent line points at the next planet's ring. */
    autoStep: function () {
      if (!R || R.wisp.state !== 'orbit') return false;
      var w = R.wisp, p = planetById(w.p), q = planetById(w.p + 1); if (!q) return false;
      var dir = p.spin, tx = -Math.sin(w.ang) * dir, ty = Math.cos(w.ang) * dir;
      var dx = q.x - w.x, dy = q.y - w.y, d = Math.sqrt(dx * dx + dy * dy);
      var along = dx * tx + dy * ty, perp = Math.abs(dx * ty - dy * tx);
      if (along > 0 && perp < q.orbit * 0.5 && d < 700) { launch(); return true; }
      return false;
    }
  };

  boot();
})();
