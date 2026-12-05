/*
 * engine.js - tiny shared runtime for Quietkite Games (no dependencies, no assets).
 * Canvas sizing, immediate-mode buttons, WebAudio synth, seeded RNG, easing, drawing helpers.
 */
(function () {
  'use strict';
  var QK = {};
  QK.FONT = '"Trebuchet MS", "Segoe UI", Verdana, Arial, sans-serif';

  /* ---------- math ---------- */
  QK.clamp = function (v, a, b) { return v < a ? a : v > b ? b : v; };
  QK.lerp = function (a, b, t) { return a + (b - a) * t; };
  QK.easeOutCubic = function (t) { return 1 - Math.pow(1 - t, 3); };
  QK.easeInOut = function (t) { return t < 0.5 ? 2 * t * t : 1 - Math.pow(-2 * t + 2, 2) / 2; };
  QK.easeOutBack = function (t) { var c1 = 1.70158, c3 = c1 + 1; return 1 + c3 * Math.pow(t - 1, 3) + c1 * Math.pow(t - 1, 2); };
  QK.rng = function (seed) { // mulberry32
    var a = seed >>> 0;
    return function () {
      a = (a + 0x6D2B79F5) >>> 0;
      var t = a;
      t = Math.imul(t ^ (t >>> 15), t | 1);
      t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
      return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
    };
  };
  QK.hash = function (n) { n = (n ^ 61) ^ (n >>> 16); n = n + (n << 3); n = n ^ (n >>> 4); n = Math.imul(n, 0x27d4eb2d); return (n ^ (n >>> 15)) >>> 0; };

  /* ---------- canvas ---------- */
  QK.setupCanvas = function (canvas, onResize) {
    var ctx = canvas.getContext('2d');
    var view = { canvas: canvas, ctx: ctx, w: 0, h: 0, dpr: 1 };
    function resize() {
      view.dpr = Math.min(window.devicePixelRatio || 1, 2);
      view.w = Math.max(1, window.innerWidth);
      view.h = Math.max(1, window.innerHeight);
      canvas.width = Math.round(view.w * view.dpr);
      canvas.height = Math.round(view.h * view.dpr);
      canvas.style.width = view.w + 'px';
      canvas.style.height = view.h + 'px';
      ctx.setTransform(view.dpr, 0, 0, view.dpr, 0, 0);
      if (onResize) onResize(view);
    }
    window.addEventListener('resize', resize);
    window.addEventListener('orientationchange', function () { setTimeout(resize, 150); });
    resize();
    return view;
  };

  /* ---------- drawing helpers ---------- */
  QK.roundRect = function (ctx, x, y, w, h, r) {
    r = Math.min(r, w / 2, h / 2);
    ctx.beginPath();
    ctx.moveTo(x + r, y);
    ctx.arcTo(x + w, y, x + w, y + h, r);
    ctx.arcTo(x + w, y + h, x, y + h, r);
    ctx.arcTo(x, y + h, x, y, r);
    ctx.arcTo(x, y, x + w, y, r);
    ctx.closePath();
  };
  QK.text = function (ctx, str, x, y, size, color, opts) {
    opts = opts || {};
    ctx.save();
    ctx.font = (opts.weight || 'bold') + ' ' + Math.round(size) + 'px ' + QK.FONT;
    ctx.textAlign = opts.align || 'center';
    ctx.textBaseline = opts.baseline || 'middle';
    if (opts.glow) { ctx.shadowColor = opts.glow; ctx.shadowBlur = opts.glowSize || size * 0.6; }
    if (opts.stroke) { ctx.lineWidth = opts.strokeWidth || size * 0.15; ctx.strokeStyle = opts.stroke; ctx.lineJoin = 'round'; ctx.strokeText(str, x, y); }
    ctx.fillStyle = color;
    ctx.fillText(str, x, y);
    ctx.restore();
  };
  QK.fitText = function (ctx, str, maxW, size, weight) {
    ctx.save();
    ctx.font = (weight || 'bold') + ' ' + Math.round(size) + 'px ' + QK.FONT;
    var w = ctx.measureText(str).width;
    ctx.restore();
    return w > maxW ? size * maxW / w : size;
  };
  QK.wrapText = function (ctx, str, maxW, size, weight) {
    ctx.save();
    ctx.font = (weight || 'bold') + ' ' + Math.round(size) + 'px ' + QK.FONT;
    var words = str.split(' '), lines = [], line = '';
    words.forEach(function (w) {
      var test = line ? line + ' ' + w : w;
      if (ctx.measureText(test).width > maxW && line) { lines.push(line); line = w; } else line = test;
    });
    if (line) lines.push(line);
    ctx.restore();
    return lines;
  };

  /* ---------- immediate-mode UI ---------- */
  QK.UI = function (view) {
    this.view = view;
    this.regions = [];
    this.next = [];
    this.hover = null;
    this.pressed = null;
    this.blocked = false;
  };
  QK.UI.prototype.beginFrame = function () { this.next = []; };
  QK.UI.prototype.endFrame = function () { this.regions = this.next; };
  /** Draw a button and register its hit area. opts: {color, textColor, size, icon(ctx,cx,cy,s), disabled, badge, radius} */
  QK.UI.prototype.button = function (id, x, y, w, h, label, onClick, opts) {
    opts = opts || {};
    var ctx = this.view.ctx;
    var down = this.pressed === id;
    var hov = this.hover === id;
    var s = down ? 0.95 : hov ? 1.03 : 1;
    ctx.save();
    ctx.translate(x + w / 2, y + h / 2);
    ctx.scale(s, s);
    var r = opts.radius != null ? opts.radius : Math.min(h / 2, 18);
    var base = opts.color || '#ffcf5a';
    ctx.globalAlpha = opts.disabled ? 0.45 : 1;
    // shadow / depth
    QK.roundRect(ctx, -w / 2, -h / 2 + 4, w, h, r); ctx.fillStyle = 'rgba(0,0,0,0.35)'; ctx.fill();
    QK.roundRect(ctx, -w / 2, -h / 2, w, h, r); ctx.fillStyle = base; ctx.fill();
    var g = ctx.createLinearGradient(0, -h / 2, 0, h / 2);
    g.addColorStop(0, 'rgba(255,255,255,0.35)'); g.addColorStop(0.5, 'rgba(255,255,255,0.05)'); g.addColorStop(1, 'rgba(0,0,0,0.12)');
    ctx.fillStyle = g; ctx.fill();
    ctx.lineWidth = 2; ctx.strokeStyle = 'rgba(255,255,255,0.35)'; ctx.stroke();
    var size = opts.size || Math.min(h * 0.42, 30);
    if (opts.icon && label && w < h * 2.1) { // narrow: icon on top, small label below
      opts.icon(ctx, 0, -h * 0.13, h * 0.42);
      var fsn = QK.fitText(ctx, label, w - 10, Math.min(size, h * 0.22));
      QK.text(ctx, label, 0, h * 0.3, fsn, opts.textColor || '#2a1a3a');
    } else if (opts.icon && label) {
      opts.icon(ctx, -w / 2 + h * 0.55, 0, h * 0.5);
      var fs = QK.fitText(ctx, label, w - h * 1.2, size);
      QK.text(ctx, label, h * 0.25, 1, fs, opts.textColor || '#2a1a3a');
    } else if (opts.icon) {
      opts.icon(ctx, 0, 0, Math.min(w, h) * 0.55);
    } else if (label) {
      var fs2 = QK.fitText(ctx, label, w - 16, size);
      QK.text(ctx, label, 0, 1, fs2, opts.textColor || '#2a1a3a');
    }
    if (opts.badge != null) {
      var bx = w / 2 - 6, by = -h / 2 + 6, br = Math.max(11, h * 0.22);
      ctx.beginPath(); ctx.arc(bx, by, br, 0, Math.PI * 2); ctx.fillStyle = opts.badgeColor || '#ff5a7a'; ctx.fill();
      ctx.lineWidth = 2; ctx.strokeStyle = '#fff'; ctx.stroke();
      QK.text(ctx, String(opts.badge), bx, by + 1, br * 1.1, '#fff');
    }
    ctx.restore();
    if (!opts.disabled || opts.clickWhenDisabled) this.next.push({ id: id, x: x, y: y, w: w, h: h, onClick: onClick });
  };
  QK.UI.prototype.hit = function (px, py) {
    for (var i = this.regions.length - 1; i >= 0; i--) {
      var r = this.regions[i];
      if (px >= r.x && px <= r.x + r.w && py >= r.y && py <= r.y + r.h) return r;
    }
    return null;
  };
  /** Returns true when the pointer landed on a button (consumed). */
  QK.UI.prototype.pointerDown = function (px, py) {
    var r = this.hit(px, py);
    this.pressed = r ? r.id : null;
    return !!r;
  };
  QK.UI.prototype.pointerUp = function (px, py) {
    var r = this.hit(px, py), was = this.pressed;
    this.pressed = null;
    if (r && r.id === was) { r.onClick(); return true; }
    return !!was;
  };
  QK.UI.prototype.pointerMove = function (px, py) { var r = this.hit(px, py); this.hover = r ? r.id : null; };

  /* ---------- icons (vector, code-drawn) ---------- */
  QK.icons = {
    pause: function (ctx, x, y, s) { ctx.fillStyle = '#2a1a3a'; ctx.fillRect(x - s * 0.35, y - s * 0.4, s * 0.25, s * 0.8); ctx.fillRect(x + s * 0.1, y - s * 0.4, s * 0.25, s * 0.8); },
    sound: function (on) {
      return function (ctx, x, y, s) {
        ctx.save(); ctx.fillStyle = '#2a1a3a'; ctx.strokeStyle = '#2a1a3a'; ctx.lineWidth = s * 0.1; ctx.lineCap = 'round';
        ctx.beginPath(); ctx.moveTo(x - s * 0.45, y - s * 0.15); ctx.lineTo(x - s * 0.2, y - s * 0.15); ctx.lineTo(x + s * 0.05, y - s * 0.4);
        ctx.lineTo(x + s * 0.05, y + s * 0.4); ctx.lineTo(x - s * 0.2, y + s * 0.15); ctx.lineTo(x - s * 0.45, y + s * 0.15); ctx.closePath(); ctx.fill();
        if (on) { ctx.beginPath(); ctx.arc(x + s * 0.1, y, s * 0.22, -0.9, 0.9); ctx.stroke(); ctx.beginPath(); ctx.arc(x + s * 0.1, y, s * 0.4, -0.9, 0.9); ctx.stroke(); }
        else { ctx.beginPath(); ctx.moveTo(x + s * 0.18, y - s * 0.18); ctx.lineTo(x + s * 0.45, y + s * 0.18); ctx.moveTo(x + s * 0.45, y - s * 0.18); ctx.lineTo(x + s * 0.18, y + s * 0.18); ctx.stroke(); }
        ctx.restore();
      };
    },
    undo: function (ctx, x, y, s) {
      ctx.save(); ctx.strokeStyle = '#2a1a3a'; ctx.fillStyle = '#2a1a3a'; ctx.lineWidth = s * 0.14; ctx.lineCap = 'round';
      ctx.beginPath(); ctx.arc(x + s * 0.05, y + s * 0.08, s * 0.3, Math.PI * 1.05, Math.PI * 2.4); ctx.stroke();
      ctx.beginPath(); ctx.moveTo(x - s * 0.45, y - s * 0.02); ctx.lineTo(x - s * 0.12, y - s * 0.06); ctx.lineTo(x - s * 0.33, y + s * 0.26); ctx.closePath(); ctx.fill();
      ctx.restore();
    },
    restart: function (ctx, x, y, s) {
      ctx.save(); ctx.strokeStyle = '#2a1a3a'; ctx.fillStyle = '#2a1a3a'; ctx.lineWidth = s * 0.14; ctx.lineCap = 'round';
      ctx.beginPath(); ctx.arc(x, y, s * 0.32, -Math.PI * 0.35, Math.PI * 1.45); ctx.stroke();
      ctx.beginPath(); ctx.moveTo(x + s * 0.1, y - s * 0.52); ctx.lineTo(x + s * 0.38, y - s * 0.28); ctx.lineTo(x + s * 0.05, y - s * 0.16); ctx.closePath(); ctx.fill();
      ctx.restore();
    },
    bulb: function (ctx, x, y, s) {
      ctx.save(); ctx.fillStyle = '#2a1a3a';
      ctx.beginPath(); ctx.arc(x, y - s * 0.1, s * 0.3, Math.PI * 0.8, Math.PI * 2.2); ctx.lineTo(x + s * 0.13, y + s * 0.3); ctx.lineTo(x - s * 0.13, y + s * 0.3); ctx.closePath(); ctx.fill();
      ctx.fillRect(x - s * 0.13, y + s * 0.34, s * 0.26, s * 0.08);
      ctx.restore();
    },
    plus: function (ctx, x, y, s) { ctx.save(); ctx.fillStyle = '#2a1a3a'; ctx.fillRect(x - s * 0.08, y - s * 0.38, s * 0.16, s * 0.76); ctx.fillRect(x - s * 0.38, y - s * 0.08, s * 0.76, s * 0.16); ctx.restore(); },
    play: function (ctx, x, y, s) { ctx.save(); ctx.fillStyle = '#2a1a3a'; ctx.beginPath(); ctx.moveTo(x - s * 0.28, y - s * 0.38); ctx.lineTo(x + s * 0.4, y); ctx.lineTo(x - s * 0.28, y + s * 0.38); ctx.closePath(); ctx.fill(); ctx.restore(); },
    home: function (ctx, x, y, s) {
      ctx.save(); ctx.fillStyle = '#2a1a3a'; ctx.beginPath(); ctx.moveTo(x, y - s * 0.42); ctx.lineTo(x + s * 0.42, y - s * 0.02); ctx.lineTo(x + s * 0.3, y - s * 0.02);
      ctx.lineTo(x + s * 0.3, y + s * 0.38); ctx.lineTo(x - s * 0.3, y + s * 0.38); ctx.lineTo(x - s * 0.3, y - s * 0.02); ctx.lineTo(x - s * 0.42, y - s * 0.02); ctx.closePath(); ctx.fill(); ctx.restore();
    },
    film: function (ctx, x, y, s) { // "ad" marker shown on rewarded offers
      ctx.save(); ctx.fillStyle = '#2a1a3a'; QK.roundRect(ctx, x - s * 0.45, y - s * 0.3, s * 0.65, s * 0.6, s * 0.1); ctx.fill();
      ctx.beginPath(); ctx.moveTo(x + s * 0.22, y - s * 0.05); ctx.lineTo(x + s * 0.48, y - s * 0.25); ctx.lineTo(x + s * 0.48, y + s * 0.25); ctx.lineTo(x + s * 0.22, y + s * 0.05); ctx.closePath(); ctx.fill(); ctx.restore();
    }
  };

  /* ---------- WebAudio synth ---------- */
  QK.Audio = function (isMuted) {
    this.ctx = null; this.master = null; this.isMuted = isMuted; this.musicNodes = null;
  };
  QK.Audio.prototype.unlock = function () {
    if (!this.ctx) {
      var AC = window.AudioContext || window.webkitAudioContext;
      if (!AC) return;
      try { this.ctx = new AC(); } catch (e) { return; }
      this.master = this.ctx.createGain();
      this.master.connect(this.ctx.destination);
      this.sfxBus = this.ctx.createGain(); this.sfxBus.gain.value = 0.7; this.sfxBus.connect(this.master);
      this.musicBus = this.ctx.createGain(); this.musicBus.gain.value = 0.22; this.musicBus.connect(this.master);
      this.apply();
    }
    if (this.ctx.state === 'suspended' && !this.isMuted()) this.ctx.resume().catch(function () {});
  };
  /** Re-evaluate mute state (user toggle, portal setting, ad playing). */
  QK.Audio.prototype.apply = function () {
    if (!this.ctx) return;
    var muted = this.isMuted();
    var t = this.ctx.currentTime;
    this.master.gain.cancelScheduledValues(t);
    this.master.gain.setTargetAtTime(muted ? 0 : 1, t, 0.03);
    if (muted) { var c = this.ctx; setTimeout(function () { if (c.state === 'running') c.suspend().catch(function () {}); }, 120); }
    else if (this.ctx.state === 'suspended') this.ctx.resume().catch(function () {});
  };
  /** tone({f, f2, d, type, v, delay, attack}) */
  QK.Audio.prototype.tone = function (o) {
    if (!this.ctx || this.isMuted()) return;
    var c = this.ctx, t = c.currentTime + (o.delay || 0), d = o.d || 0.15;
    var osc = c.createOscillator(), g = c.createGain();
    osc.type = o.type || 'sine';
    osc.frequency.setValueAtTime(o.f, t);
    if (o.f2) osc.frequency.exponentialRampToValueAtTime(o.f2, t + d);
    g.gain.setValueAtTime(0.0001, t);
    g.gain.exponentialRampToValueAtTime(o.v || 0.2, t + (o.attack || 0.01));
    g.gain.exponentialRampToValueAtTime(0.0001, t + d);
    osc.connect(g); g.connect(o.bus || this.sfxBus);
    osc.start(t); osc.stop(t + d + 0.05);
  };
  QK.Audio.prototype.noise = function (o) {
    if (!this.ctx || this.isMuted()) return;
    var c = this.ctx, t = c.currentTime + (o.delay || 0), d = o.d || 0.2;
    var len = Math.floor(c.sampleRate * d), buf = c.createBuffer(1, len, c.sampleRate), data = buf.getChannelData(0);
    for (var i = 0; i < len; i++) data[i] = (Math.random() * 2 - 1) * (1 - i / len);
    var src = c.createBufferSource(); src.buffer = buf;
    var f = c.createBiquadFilter(); f.type = o.filter || 'lowpass'; f.frequency.value = o.f || 1200;
    var g = c.createGain(); g.gain.value = o.v || 0.2;
    src.connect(f); f.connect(g); g.connect(this.sfxBus); src.start(t);
  };
  /** Gentle generative ambient pad + arpeggio. notes = array of frequencies (scale). */
  QK.Audio.prototype.startMusic = function (notes, bpm) {
    if (!this.ctx || this.musicTimer) return;
    var self = this, step = 0, beat = 60 / (bpm || 84);
    var rnd = QK.rng(7);
    this.musicTimer = setInterval(function () {
      if (!self.ctx || self.isMuted() || self.ctx.state !== 'running') return;
      var n = notes[Math.floor(rnd() * notes.length)];
      if (step % 2 === 0 || rnd() < 0.35) self.tone({ f: n, d: beat * 1.8, type: 'triangle', v: 0.12, attack: 0.04, bus: self.musicBus });
      if (step % 8 === 0) {
        self.tone({ f: notes[0] / 2, d: beat * 7.5, type: 'sine', v: 0.16, attack: 0.6, bus: self.musicBus });
        self.tone({ f: notes[2] / 2, d: beat * 7.5, type: 'sine', v: 0.1, attack: 0.8, bus: self.musicBus });
      }
      step++;
    }, beat * 1000);
  };

  /* ---------- attract / preview-video mode ----------
   * ?attract=1            autoplay demo (no saving, no ads, cursor hidden) - used for portal preview videos
   * ?attract=1&record=20  also records the canvas for N seconds with MediaRecorder and downloads a .webm
   */
  QK.query = new URLSearchParams(location.search);
  QK.attract = QK.query.has('attract');
  QK.startRecording = function (canvas, seconds, name) {
    if (!window.MediaRecorder || !canvas.captureStream) { console.warn('[record] MediaRecorder unavailable'); return; }
    var stream = canvas.captureStream(30), chunks = [];
    var mime = MediaRecorder.isTypeSupported('video/webm;codecs=vp9') ? 'video/webm;codecs=vp9' : 'video/webm';
    var rec = new MediaRecorder(stream, { mimeType: mime, videoBitsPerSecond: 8000000 });
    rec.ondataavailable = function (e) { if (e.data && e.data.size) chunks.push(e.data); };
    rec.onstop = function () {
      var blob = new Blob(chunks, { type: 'video/webm' });
      var a = document.createElement('a');
      a.href = URL.createObjectURL(blob);
      a.download = (name || 'preview') + '-' + canvas.width + 'x' + canvas.height + '.webm';
      document.body.appendChild(a); a.click();
      window.__qkRecording = { done: true, bytes: blob.size, file: a.download };
    };
    window.__qkRecording = { done: false };
    rec.start(500);
    setTimeout(function () { rec.stop(); }, seconds * 1000);
  };
  if (QK.attract) document.documentElement.style.cursor = 'none';

  window.QK = QK;
})();
