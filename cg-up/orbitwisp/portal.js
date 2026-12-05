/*
 * portal.js - Quietkite Games portal abstraction (shared by every game).
 *
 * Supports:
 *   - CrazyGames HTML5 SDK v3  (window.CrazyGames.SDK, loaded from sdk.crazygames.com)
 *   - GameDistribution SDK     (window.GD_OPTIONS + gdsdk, loaded from html5.api.gamedistribution.com)
 *   - none                     (local dev, SDK blocked, adblock, or unknown host)
 *
 * The game only talks to `Portal`. Every call is safe when no SDK is present:
 * ads resolve immediately with "no reward", storage falls back to localStorage.
 *
 * Verified CrazyGames v3 API (docs.crazygames.com, checked 2026-12-05):
 *   await SDK.init(); SDK.environment ('local'|'crazygames'|'disabled')
 *   SDK.game.loadingStart()/loadingStop()/gameplayStart()/gameplayStop()/happytime()
 *   SDK.game.settings.muteAudio ; SDK.game.addSettingsChangeListener(fn)
 *   SDK.ad.requestAd('midgame'|'rewarded', {adStarted, adFinished, adError})
 *   SDK.ad.hasAdblock() ; SDK.data.getItem/setItem/removeItem/clear
 */
(function () {
  'use strict';

  var query = new URLSearchParams(location.search);
  var listeners = { pause: [], resume: [], mute: [] };

  function emit(name, arg) {
    (listeners[name] || []).forEach(function (fn) {
      try { fn(arg); } catch (e) { console.warn('[portal] listener error', e); }
    });
  }

  function withTimeout(promise, ms) {
    return new Promise(function (resolve, reject) {
      var done = false;
      var t = setTimeout(function () { if (!done) { done = true; reject(new Error('timeout')); } }, ms);
      Promise.resolve(promise).then(function (v) { if (!done) { done = true; clearTimeout(t); resolve(v); } },
        function (e) { if (!done) { done = true; clearTimeout(t); reject(e); } });
    });
  }

  var Portal = {
    name: 'none',          // 'crazygames' | 'gamedistribution' | 'none'
    environment: 'none',   // CrazyGames environment string when available
    sdk: null,
    adActive: false,       // true while an ad is actually playing -> game must be paused + muted
    adPending: false,      // true while an ad is requested -> UI must be blocked
    sdkMuted: false,       // portal-level mute setting (CrazyGames settings.muteAudio)
    inGameplay: false,
    prefix: 'qk_',

    on: function (name, fn) { (listeners[name] = listeners[name] || []).push(fn); },

    init: function (storagePrefix) {
      var self = this;
      if (storagePrefix) self.prefix = storagePrefix;
      if (query.has('nosdk')) return Promise.resolve(self);

      // --- CrazyGames ---
      if (window.CrazyGames && window.CrazyGames.SDK) {
        var sdk = window.CrazyGames.SDK;
        return withTimeout(sdk.init(), 6000).then(function () {
          self.environment = sdk.environment;
          if (sdk.environment === 'disabled') { return self; }
          self.sdk = sdk;
          self.name = 'crazygames';
          try {
            self.sdkMuted = !!(sdk.game.settings && sdk.game.settings.muteAudio);
            sdk.game.addSettingsChangeListener(function (s) {
              self.sdkMuted = !!(s && s.muteAudio);
              emit('mute');
            });
          } catch (e) { console.warn('[portal] settings unavailable', e); }
          return self;
        }).catch(function (e) {
          console.warn('[portal] CrazyGames SDK init failed, running standalone', e && e.message);
          return self;
        });
      }

      // --- GameDistribution --- (GD_OPTIONS is injected by tools/build.py for the GD build)
      if (window.GD_OPTIONS) {
        self.name = 'gamedistribution';
        window.__qkGDEvent = function (event) {
          switch (event && event.name) {
            case 'SDK_GAME_PAUSE': self._adBegin(); break;
            case 'SDK_GAME_START': self._adEnd(); break;
            case 'SDK_REWARDED_WATCH_COMPLETE': self._gdRewardEarned = true; break;
          }
        };
        // Events that fired before the game booted (e.g. GD pre-roll) were queued by the build snippet.
        (window.__qkGDQueue || []).splice(0).forEach(window.__qkGDEvent);
        return Promise.resolve(self);
      }
      return Promise.resolve(self);
    },

    _adBegin: function () {
      if (this.adActive) return;
      this.adActive = true;
      emit('pause', 'ad');
      emit('mute');
    },
    _adEnd: function () {
      if (!this.adActive) return;
      this.adActive = false;
      emit('resume', 'ad');
      emit('mute');
    },

    loadingStart: function () { this._cg(function (s) { s.game.loadingStart(); }); },
    loadingStop: function () { this._cg(function (s) { s.game.loadingStop(); }); },
    // gameplayStart/Stop are coalesced: the SDK throttles calls closer than ~1 s apart
    // ("gameplayStart() call throttled"), so we only send the latest wanted state.
    gameplayStart: function () { this.inGameplay = true; this._syncGameplay(false); },
    gameplayStop: function () { this.inGameplay = false; this._syncGameplay(false); },
    _sdkPlaying: false, _lastSync: 0, _syncTimer: null,
    _syncGameplay: function (force) {
      var self = this;
      clearTimeout(self._syncTimer);
      var want = self.inGameplay;
      if (want === self._sdkPlaying) return;
      var wait = self._lastSync + 1100 - Date.now();
      if (wait > 0 && !force) { self._syncTimer = setTimeout(function () { self._syncGameplay(false); }, wait); return; }
      self._sdkPlaying = want; self._lastSync = Date.now();
      self._cg(function (s) { if (want) s.game.gameplayStart(); else s.game.gameplayStop(); });
    },
    happytime: function () { this._cg(function (s) { s.game.happytime(); }); },

    _cg: function (fn) {
      if (this.name !== 'crazygames' || !this.sdk) return;
      try { fn(this.sdk); } catch (e) { console.warn('[portal] sdk call failed', e); }
    },

    /** Midgame (interstitial). Resolves when the game may continue. Never rejects. */
    midgame: function () { return this._requestAd('midgame'); },

    /** Rewarded. Resolves true only if the ad finished. Never rejects. */
    rewarded: function () { return this._requestAd('rewarded'); },

    _requestAd: function (type) {
      var self = this;
      if (self.adPending) return Promise.resolve(false);
      if (self.name === 'none') return Promise.resolve(false);
      self.adPending = true;
      if (self.inGameplay) self.inGameplay = false;
      self._syncGameplay(true); // make sure the portal knows gameplay is stopped before the ad

      var p;
      if (self.name === 'crazygames') {
        p = new Promise(function (resolve) {
          try {
            self.sdk.ad.requestAd(type, {
              adStarted: function () { self._adBegin(); },          // mute + pause only when the ad really starts
              adFinished: function () { self._adEnd(); resolve(true); },
              adError: function (err) {
                // adCooldown / unfilled / adblock are normal; the game simply continues.
                console.info('[portal] ' + type + ' ad not shown:', err && (err.code || err.message || err));
                self._adEnd(); resolve(false);
              }
            });
          } catch (e) { self._adEnd(); resolve(false); }
        });
      } else { // gamedistribution
        p = new Promise(function (resolve) {
          if (typeof window.gdsdk === 'undefined' || !window.gdsdk.showAd) { resolve(false); return; }
          self._gdRewardEarned = false;
          var rewardedType = (window.gdsdk.AdType && window.gdsdk.AdType.Rewarded) || 'rewarded'; // UNVERIFIED: GD rewarded call shape
          var call = type === 'rewarded' ? window.gdsdk.showAd(rewardedType) : window.gdsdk.showAd();
          Promise.resolve(call).then(function () {
            self._adEnd(); resolve(type === 'rewarded' ? !!self._gdRewardEarned : true);
          }, function () { self._adEnd(); resolve(false); });
        });
      }
      // Safety net: never leave the game blocked forever.
      return withTimeout(p, 90000).catch(function () { self._adEnd(); return false; }).then(function (ok) {
        self.adPending = false;
        return ok;
      });
    },

    hasAdblock: function () {
      if (this.name !== 'crazygames') return Promise.resolve(false);
      try { return withTimeout(this.sdk.ad.hasAdblock(), 3000).catch(function () { return false; }); }
      catch (e) { return Promise.resolve(false); }
    },

    /* ---------- storage: CrazyGames data module (cloud for logged-in users) + localStorage mirror ---------- */
    load: function (key, fallback) {
      var k = this.prefix + key, raw = null;
      if (this.name === 'crazygames') {
        try { raw = this.sdk.data.getItem(k); } catch (e) { raw = null; }
      }
      if (raw == null) { try { raw = localStorage.getItem(k); } catch (e) { raw = null; } }
      if (raw == null) return fallback;
      try { return JSON.parse(raw); } catch (e) { return fallback; }
    },
    save: function (key, value) {
      var k = this.prefix + key, raw = JSON.stringify(value);
      try { localStorage.setItem(k, raw); } catch (e) { /* private mode */ }
      if (this.name === 'crazygames') {
        try { this.sdk.data.setItem(k, raw); } catch (e) { /* data module disabled */ }
      }
    },

    /** True when CrazyGames wants players to land directly in gameplay (Full Launch QA rule). */
    landInGameplay: function () {
      return (this.name === 'crazygames' && this.environment === 'crazygames') || query.has('direct');
    }
  };

  window.Portal = Portal;
})();
