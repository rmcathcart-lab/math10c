/* Talking to the teacher's ledger (Google Apps Script web app, see backend/Code.gs).
 * Reads:  GET  <backend>?action=…  (fetch without cookies; JSONP fallback)
 * Writes: POST <backend>  text/plain JSON { class, name, token, events, status, progress } (no-cors; with sendBeacon when
 *         the page is hidden or closed). Since 2026-12-01: one send at a time, answers and events at most every 15 s,
 *         saved work at most every 60 s, and longer gaps while the ledger is slow (see L.flush).
 * With no backend configured, everything stays on the device. */
(function (root) {
  'use strict';
  var HW = root.HW, cfg = root.HW_CONFIG || {}, URL = cfg.backend || '';
  var L = HW.Ledger = { enabled: !!URL, session: null, queue: [], status: null, progress: {}, lastPost: 0, ok: null, listeners: [] };
  var cbN = 0;
  function qs(params) { return Object.keys(params).filter(function (k) { return params[k] != null; }).map(function (k) { return encodeURIComponent(k) + '=' + encodeURIComponent(params[k]); }).join('&'); }
  function jsonp(params, timeout) {
    return new Promise(function (resolve, reject) {
      var name = '__hwcb' + (++cbN) + '_' + Date.now(), s = document.createElement('script'), done = false;
      root[name] = function (data) { done = true; cleanup(); resolve(data); };
      function cleanup() { try { delete root[name]; } catch (e) { root[name] = undefined; } if (s.parentNode) s.parentNode.removeChild(s); }
      s.src = URL + '?' + qs(Object.assign({}, params, { callback: name }));
      s.onerror = function () { if (!done) { cleanup(); reject(new Error('network')); } };
      setTimeout(function () { if (!done) { cleanup(); reject(new Error('timeout')); } }, timeout || 15000);
      document.head.appendChild(s);
    });
  }
  /* A read that ran out of time is NOT sent again as JSONP: when the server is slow because it's busy, a second copy of the
   * request only makes the line longer. JSONP is the fallback for a fetch that fails outright (blocked, offline). */
  L.get = function (action, params, timeout) {
    if (!URL) return Promise.reject(new Error('no backend'));
    var p = Object.assign({ action: action }, params || {}), timedOut = false;
    var ctl = root.AbortController ? new AbortController() : null, tm = setTimeout(function () { timedOut = true; if (ctl) ctl.abort(); }, timeout || 15000);
    return fetch(URL + '?' + qs(p), { credentials: 'omit', redirect: 'follow', signal: ctl ? ctl.signal : undefined })
      .then(function (r) { clearTimeout(tm); if (!r.ok) throw new Error('http ' + r.status); return r.json(); })
      .catch(function (e) { clearTimeout(tm); if (timedOut) throw new Error('timeout'); return jsonp(p, timeout); })
      .then(function (d) { setOk(true); return d; }, function (e) { setOk(false); throw e; });
  };
  /* L.call: a read that tries again by itself when the server is busy (a whole class signing in at once) or slow:
   * up to `tries` attempts, waiting a few seconds (a bit random, so 30 devices don't come back at the same moment)
   * between them. opts.onRetry(n) is told before each new try, so the page can say "Busy, trying again…". */
  L.call = function (action, params, opts) {
    opts = opts || {};
    var tries = opts.tries || 3, n = 0;
    function once() {
      n++;
      return L.get(action, params, opts.timeout || 30000).then(function (d) {
        if (d && d.error === 'busy' && n < tries) return again();
        return d;
      }, function (e) { if (n < tries && String(e && e.message) !== 'no backend') return again(); throw e; });
    }
    function again() {
      if (opts.onRetry) { try { opts.onRetry(n); } catch (e) {} }
      return new Promise(function (res) { setTimeout(res, 1500 + Math.random() * 2500 * n); }).then(once);
    }
    return once();
  };
  function setOk(v) { if (L.ok !== v) { L.ok = v; L.listeners.forEach(function (fn) { try { fn(v); } catch (e) {} }); } }
  L.onStatus = function (fn) { L.listeners.push(fn); };

  L.push = function (ev, urgent) { if (!L.session) return; ev.at = ev.at || Date.now(); L.queue.push(ev); if (urgent) L.flushSoon(400); };
  L.setStatus = function (st, urgent) { L.status = Object.assign({ at: Date.now() }, st); if (urgent) { L.statusDirty = true; L.flushSoon(300); } };
  L.setProgress = function (lessonId, summary, state) { L.progress[lessonId] = { summary: summary, state: state }; };
  var soon = null;
  L.flushSoon = function (ms) { if (soon) return; soon = setTimeout(function () { soon = null; L.flush(false, 'soon'); }, ms || 1500); };
  /* How often a student's page writes to the ledger (2026-12-01). Every answer, event and 20 s of saved work used to go
   * within 5 s, and a new send went out even while the last one was still waiting. With a class answering at once the
   * spreadsheet fell behind, each page piled up sends that waited minutes, and Google turned requests away (at most 30
   * can run at once), the teacher's ledger included. Now:
   *   - one send at a time (a send that never comes back is let go after 6 minutes, Apps Script's limit);
   *   - answers and events go at most every DATA_GAP, the lesson's saved work at most every PROG_GAP;
   *   - a new "where I am" (the teacher's Live view, which looks every 10 s) goes within STATUS_GAP, on its own: the
   *     ledger keeps it in its cache without touching the spreadsheet;
   *   - a send that took long makes the page wait about as long again before the next (at most a minute);
   *   - closing or hiding the page still sends everything (sendBeacon). */
  var DATA_GAP = 15000, PROG_GAP = 60000, STATUS_GAP = 5000, STUCK = 360000;
  L.lastData = 0; L.lastProg = 0; L.inFlight = 0;
  L.busy = function () { return !!L.inFlight && Date.now() - L.inFlight < STUCK; };
  function payload(mode) {
    var s = L.session; if (!s) return null;
    var now = Date.now(), all = mode === 'beacon' || mode === 'all';
    var data = all || mode === 'due' || now - L.lastData >= DATA_GAP, prog = all || (data && now - L.lastProg >= PROG_GAP);
    var body = { 'class': s.klass, name: s.name, token: s.token, device: s.device, events: data ? L.queue.splice(0, 200) : [], status: L.status, sent: now };
    if (data) L.lastData = now;
    var keys = Object.keys(L.progress); if (prog && keys.length) { body.progress = L.progress; L.progress = {}; L.lastProg = now; }
    L.statusDirty = false;
    return body;
  }
  /* mode: 'beacon' (page closing: everything, now), 'due' (the timer found something due), 'soon' (a quick status);
     L.flush() with no mode sends everything now (not used by the site itself) */
  L.flush = function (beacon, mode) {
    if (!URL || !L.session) { L.queue = []; L.progress = {}; return; }
    if (beacon === true) mode = 'beacon';
    else if (!mode) mode = 'all';
    else if (mode !== 'all' && (L.busy() || (L.waitUntil && Date.now() < L.waitUntil) || (mode === 'soon' && Date.now() - L.lastPost < STATUS_GAP))) { if (mode === 'soon') L.statusDirty = true; return; }   // it goes with the next send
    var body = payload(mode); if (!body) return;
    var txt = JSON.stringify(body), t0 = Date.now(); L.lastPost = t0;
    if (mode === 'beacon' && navigator.sendBeacon) { try { if (navigator.sendBeacon(URL, new Blob([txt], { type: 'text/plain;charset=utf-8' }))) return; } catch (e) {} }
    var mine = L.inFlight = t0;
    function done(okay) {
      if (L.inFlight === mine) L.inFlight = 0;
      var took = Date.now() - t0;
      if (okay && took > 4000) L.waitUntil = Math.max(L.waitUntil || 0, Date.now() + Math.min(60000, took));   // slow ledger: give it room
    }
    try { // no-cors, as before 2026-10-29 (the server no longer waits for a lock, so there is no 'busy' answer to read)
      fetch(URL, { method: 'POST', mode: 'no-cors', credentials: 'omit', keepalive: txt.length < 60000, headers: { 'Content-Type': 'text/plain;charset=utf-8' }, body: txt })
        .then(function () { done(true); setOk(true); }, function () { done(false); setOk(false); requeue(body); L.waitUntil = Date.now() + 10000 + Math.random() * 10000; });
    } catch (e) { if (L.inFlight === mine) L.inFlight = 0; requeue(body); }
  };
  function requeue(body) { L.queue = (body.events || []).concat(L.queue).slice(-500); if (body.progress) Object.keys(body.progress).forEach(function (k) { if (!L.progress[k]) L.progress[k] = body.progress[k]; }); }
  L.start = function () {
    if (L.timer) return;
    L.timer = setInterval(function () {
      if (!L.session || L.busy()) return;
      if (L.waitUntil && Date.now() < L.waitUntil) return; // the ledger was slow or unreachable: give it a moment
      /* Every signed-in student checks in with the server. Time-on-task ticks wait for the next check-in (at most every
       * 45 s while working, 60 s otherwise); answers and events within DATA_GAP, saved progress within PROG_GAP, a new
       * "where I am" right away. A whole class checking in every 15 s kept the server too busy to sign students in
       * (2026-10-29); answers every 5 s and overlapping sends did the same with a class answering (2026-12-01). */
      var now = Date.now(), age = now - L.lastPost, live = L.status && (L.status.view === 'lesson' || L.status.view === 'drill') && !L.status.away;
      var real = L.queue.some(function (ev) { return ev.t !== 'tick'; });
      if ((real && now - L.lastData >= DATA_GAP) || (Object.keys(L.progress).length && now - L.lastProg >= PROG_GAP) || age > (live ? 45000 : 60000)) L.flush(false, 'due');
      else if (L.statusDirty) L.flush(false, 'soon');
    }, 5000);
    document.addEventListener('visibilitychange', function () { if (document.visibilityState === 'hidden') L.flush(true); });
    root.addEventListener('pagehide', function () { L.flush(true); });
  };
})(window);
