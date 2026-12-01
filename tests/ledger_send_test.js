// How a student's page sends to the ledger (js/ledger.js, 2026-12-01), on a simulated clock.
// node tests/ledger_send_test.js
// A student answers every few seconds for a while; the ledger answers quickly, slowly (90 s a send, as on 2026-12-01)
// or not at all. Checked: never two sends at once, answers batched (DATA_GAP) and saved work batched (PROG_GAP), a new
// "where I am" still goes out quickly on its own, every answer arrives exactly once and in order, a slow ledger gets
// fewer sends, and closing the page sends everything.
var fs = require('fs'), vm = require('vm'), path = require('path');
var SRC = fs.readFileSync(process.env.LEDGER_SRC || path.join(__dirname, '..', 'js', 'ledger.js'), 'utf8');   // LEDGER_SRC: compare another copy
var fails = 0; function ok(c, m) { if (!c) { fails++; console.log('FAIL', m); } }
function world(serverMs) {
  var W = { now: 0, timers: [], seq: 0, posts: [], open: 0, maxOpen: 0, beacons: [], down: false, serverMs: serverMs };
  function addT(fn, ms, rep) { var t = { id: ++W.seq, at: W.now + Math.max(0, ms || 0), fn: fn, rep: rep ? Math.max(1, ms) : 0 }; W.timers.push(t); return t.id; }
  var win = {
    HW: {}, HW_CONFIG: { backend: 'https://ledger.example/exec' }, console: console, JSON: JSON, Math: Math, Object: Object, String: String, Number: Number, Array: Array, Promise: Promise,
    setTimeout: function (f, ms) { return addT(f, ms, false); }, clearTimeout: function (id) { W.timers = W.timers.filter(function (t) { return t.id !== id; }); },
    setInterval: function (f, ms) { return addT(f, ms, true); }, clearInterval: function (id) { W.timers = W.timers.filter(function (t) { return t.id !== id; }); },
    document: { addEventListener: function (n, f) { W['on_' + n] = f; }, createElement: function () { return {}; }, head: { appendChild: function () {} }, visibilityState: 'visible' },
    addEventListener: function (n, f) { W['on_' + n] = f; },
    navigator: { sendBeacon: function (u, blob) { W.beacons.push(JSON.parse(blob.txt)); return true; } },
    Blob: function (parts) { this.txt = parts.join(''); },
    fetch: function (url, opt) {
      var body = JSON.parse(opt.body); W.open++; W.maxOpen = Math.max(W.maxOpen, W.open);
      return new Promise(function (res, rej) {
        addT(function () { W.open--; if (W.down) rej(new Error('network')); else { W.posts.push({ at: W.now, body: body }); res({}); } }, typeof W.serverMs === 'function' ? W.serverMs(W) : W.serverMs, false);
      });
    }
  };
  win.window = win; vm.createContext(win);
  vm.runInContext('Date.now = function () { return __W.now; };', Object.assign(win, { __W: W }));
  vm.runInContext(SRC, win, { filename: 'ledger.js' });
  W.L = win.HW.Ledger; W.win = win;
  W.L.session = { klass: 'b', name: 'Ava', token: 't', device: 'd' }; W.L.start();
  W.run = async function (ms, every) {
    var end = W.now + ms;
    while (W.now < end) {
      W.now += 100;
      var due = W.timers.filter(function (t) { return t.at <= W.now; }).sort(function (a, b) { return a.at - b.at; });
      for (var i = 0; i < due.length; i++) { var t = due[i]; if (W.timers.indexOf(t) < 0) continue; if (t.rep) t.at += t.rep; else W.timers.splice(W.timers.indexOf(t), 1); t.fn(); }
      if (every) every(W);
      await new Promise(function (r) { setImmediate(r); });
    }
  };
  return W;
}
var n = 0;
function answering(W) {   // an answer every 3 s, a status change with it, saved work every 6 s
  if (W.now % 3000 !== 0) return;
  n++; W.L.push({ t: 'attempt', lesson: 'u1l1', item: 'q' + n, verdict: n % 3 ? 'correct' : 'wrong', n: n }, n % 3 !== 0);
  W.L.setStatus({ view: 'lesson', lesson: 'u1l1', item: 'q' + n }, true);
  if (W.now % 6000 === 0) W.L.setProgress('u1l1', { reqDone: n }, { n: n });
}
function delivered(W) { var a = []; W.posts.concat(W.beacons.map(function (b) { return { body: b }; })).forEach(function (p) { (p.body.events || []).forEach(function (e) { if (e.t === 'attempt') a.push(e.n); }); }); return a; }
function inOrder(a, from, to) { var want = []; for (var i = from; i <= to; i++) want.push(i); return JSON.stringify(a) === JSON.stringify(want); }

(async function () {
  /* 1. a quick ledger, a student answering for 5 minutes */
  n = 0; var A = world(300); await A.run(300000, answering); await A.run(70000);
  var dataPosts = A.posts.filter(function (p) { return p.body.events.length; }), progPosts = A.posts.filter(function (p) { return p.body.progress; });
  console.log('quick ledger, 5 min answering: ' + A.posts.length + ' sends (' + dataPosts.length + ' with answers, ' + progPosts.length + ' with saved work) (2026-11-30 code, measured here: 100 with answers, 50 with saved work)');
  ok(A.maxOpen === 1, 'quick: never two sends at once (max ' + A.maxOpen + ')');
  ok(inOrder(delivered(A), 1, n), 'quick: every answer arrives once, in order');
  for (var i = 1; i < dataPosts.length; i++) if (dataPosts[i].at - dataPosts[i - 1].at < 14000) { ok(false, 'quick: answers batched at least 15 s apart'); break; }
  for (var j = 1; j < progPosts.length; j++) if (progPosts[j].at - progPosts[j - 1].at < 59000) { ok(false, 'quick: saved work at least 60 s apart'); break; }
  ok(dataPosts.length <= 23 && progPosts.length <= 7, 'quick: far fewer writes than every 5 s');
  ok(A.posts.length <= 70, 'quick: status-only sends at most every 5 s (' + A.posts.length + ' sends)');
  var lastStatus = A.posts[A.posts.length - 1].body.status.item; ok(lastStatus === 'q' + n, 'quick: the latest "where I am" arrives (' + lastStatus + ')');
  var lastProg = progPosts[progPosts.length - 1].body.progress.u1l1.state.n; ok(lastProg === n - (n % 2), 'quick: the latest saved work arrives (' + lastProg + ')');
  /* a status change alone goes out quickly, without answers */
  var B = world(300); B.L.push({ t: 'attempt', n: 1 }); await B.run(6000); var before = B.posts.length;
  B.L.push({ t: 'attempt', n: 2 }); B.L.setStatus({ view: 'lesson', item: 'q9' }, true); await B.run(5500);
  ok(B.posts.length === before + 1 && B.posts[B.posts.length - 1].body.status.item === 'q9' && !B.posts[B.posts.length - 1].body.events.length, 'a new "where I am" goes within 5 s, on its own');
  await B.run(20000); ok(inOrder(delivered(B), 1, 2), 'and the answer follows within DATA_GAP');

  /* 2. a slow ledger: every send takes 90 s */
  n = 0; var S = world(90000); await S.run(300000, answering); var sentSlow = S.posts.length + S.open;
  S.serverMs = 300; await S.run(240000);
  console.log('slow ledger (90 s a send), 5 min answering: ' + sentSlow + ' sends started (2026-11-30 code: 99, up to 30 at once)');
  ok(S.maxOpen === 1, 'slow: never two sends at once (max ' + S.maxOpen + ')');
  ok(sentSlow <= 4, 'slow: few sends while it is slow');
  ok(inOrder(delivered(S), 1, n), 'slow: every answer still arrives once, in order, once the ledger is quick again');

  /* 3. an unreachable ledger, then back */
  n = 0; var D = world(300); D.down = true; await D.run(120000, answering); D.down = false; await D.run(120000);
  ok(D.maxOpen === 1 && inOrder(delivered(D), 1, n), 'unreachable then back: every answer arrives once, in order');

  /* 4. a send that never comes back is let go after 6 minutes */
  n = 0; var H = world(function (W) { W.fetches = (W.fetches || 0) + 1; return W.fetches === 1 ? 9e9 : 300; }); await H.run(30000, answering); await H.run(400000);
  ok(H.posts.length > 0, 'a send that never answers does not stop the page for good');

  /* 5. closing the page sends everything at once */
  n = 0; var C = world(300); await C.run(20000, answering); C.L.push({ t: 'attempt', n: ++n }); C.L.setProgress('u1l1', {}, { n: 'last' }); C.L.flush(true);
  var lb = C.beacons[C.beacons.length - 1]; ok(lb && lb.events.some(function (e) { return e.n === n; }) && lb.progress && lb.progress.u1l1.state.n === 'last', 'closing the page: everything goes with sendBeacon');
  console.log(fails ? fails + ' failed' : 'PASS'); process.exit(fails ? 1 : 0);
})().catch(function (e) { console.log('FAIL', e && e.stack || e); process.exit(1); });
