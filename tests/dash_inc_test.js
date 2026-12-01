// The teacher dashboard's "only what's new" answers (2026-11-30), tested against the real backend/Code.gs.
// node tests/dash_inc_test.js
//
// Code.gs runs here on a small in-memory stand-in for Apps Script (spreadsheet, properties, cache, lock). A school
// year of made-up work is written with the backend's own writers (appendRows_, upsertDays_, upsertProgress_), with the
// clock moving forward. Then a class period is played in 2-minute steps: the "device" asks for the class with its
// cursor, merges the answer with teacher/fast.js's F.mergeDash, and the merged copy must equal a full answer read at
// the same moment. Also checked: a device copy several days old, a cursor from another spreadsheet, rows deleted by
// hand, and an old page that sends no cursor. Cells read per answer are counted as a stand-in for Apps Script time.
var fs = require('fs'), vm = require('vm'), path = require('path');
var ROOT = path.join(__dirname, '..');

var E = require('./gas_emu.js'), ctx = E.ctx, READ = E.READ, BOOKS = E.BOOKS, NOW = E.NOW, props = E.props;
var win = { localStorage: { getItem: function () { return null; } }, performance: { timeOrigin: 0 } };
vm.createContext(win); win.window = win;
vm.runInContext(fs.readFileSync(path.join(ROOT, 'teacher/fast.js'), 'utf8'), win, { filename: 'fast.js' });
var F = win.HW_FAST;

/* ---------------- a school year of made-up work ---------------- */
var fails = 0; function ok(c, m) { if (!c) { fails++; console.log('FAIL', m); } }
function rnd(n) { rnd.s = (rnd.s * 1103515245 + 12345) % 2147483648; return Math.floor(rnd.s / 2147483648 * n); } rnd.s = 7;
var CLASSES = ['b', 'd', 'x'], STU = {};
CLASSES.forEach(function (c) { var names = []; for (var i = 0; i < 28; i++) names.push('Student ' + c.toUpperCase() + i); STU[c] = names; ctx.setRoster_(c, 'Block ' + c.toUpperCase(), names.join('\n'), 'replace'); });
var LESSON = 0;
function lessonOn(day) { return 'u' + (1 + Math.floor(day / 9)) + 'l' + (1 + day % 9); }
/* one student working for a stretch: answers, events, their day row and their progress row */
function work(c, name, lesson, n, now) {
  var att = [], evs = [];
  for (var i = 0; i < n; i++) {
    var t = new Date(now - (n - i) * 20000), right = rnd(3) > 0;
    att.push([t, c, name, lesson, 'q' + (1 + rnd(12)), 'Q', 'O' + (1 + rnd(5)), 1 + rnd(4), rnd(5) ? '' : 'Y', '', 1, right ? 'right' : 'wrong', '', 1 + rnd(2), 'x=' + rnd(40), 'Solve something long enough to look like a real prompt for question ' + i, 'Y', 'dev']);
    if (!rnd(4)) evs.push([t, c, name, lesson, 'q' + (1 + rnd(12)), ['hint', 'reveal', 'open', 'leave'][rnd(4)], rnd(90), 'Y']);
  }
  ctx.appendRows_('Attempts', att); if (evs.length) ctx.appendRows_('Events', evs);
  var date = ctx.Utilities.formatDate(new Date(now), 'x', 'yyyy-MM-dd');
  ctx.upsertDays_(c, name, [{ key: ctx.norm_(c) + '|' + ctx.norm_(name) + '|' + date + '|' + lesson, date: date, lesson: lesson, secs: n * 20, secsIn: n * 20, answers: n, right: Math.round(n * .6), first: Math.round(n * .4) }]);
  var items = {}; for (var j = 1; j <= 12; j++) if (rnd(3)) items['q' + j] = { s: rnd(2) ? 'done' : 'tried', credit: '', wrong: rnd(3), secs: rnd(300) };
  var prog = {}; prog[lesson] = { summary: { reqDone: rnd(10), req: 10, reqFirst: rnd(8), extraDone: rnd(4), extra: 4, secs: n * 20 }, state: { items: items } };
  ctx.upsertProgress_(c, name, prog, now);
}
var DAY = 86400000, start = NOW.t;
function schoolDay(d, perStudent) {
  NOW.t = start + d * DAY;
  CLASSES.forEach(function (c) { var lesson = lessonOn(d); STU[c].forEach(function (s, i) { if (rnd(5)) { NOW.t += 1000; work(c, s, lesson, perStudent || (5 + rnd(20)), NOW.t); if (!rnd(6)) work(c, s, lessonOn(Math.max(0, d - 1 - rnd(5))), 3, NOW.t); } }); });
}
var DAYS = Number(process.env.DAYS || 150);
var t0 = Date.now();
for (var d = 0; d < DAYS; d++) schoolDay(d);
var book = BOOKS.ledger1;
console.log('made a year:', DAYS, 'days;', ['Attempts', 'Events', 'Days', 'Progress'].map(function (n) { return n + ' ' + (book.sheets[n].getLastRow() - 1); }).join(', '), '(' + (Date.now() - t0) + ' ms)');

/* ---------------- helpers ---------------- */
function dash(c, cur) { READ.cells = 0; READ.calls = 0; var d = ctx.dash_(c, cur ? JSON.stringify(cur) : undefined); d.read = { cells: READ.cells, calls: READ.calls }; return JSON.parse(JSON.stringify(d)); }
function strip(d) { var o = JSON.parse(JSON.stringify(d)); ['cur', 'now', 'live', 'ms', 'read', 'inc', 'from'].forEach(function (k) { delete o[k]; }); return o; }
function keyed(list, key) { var m = {}; list.forEach(function (x) { m[key(x)] = x; }); return m; }
function same(merged, full, label) {
  var a = strip(merged), b = strip(full);
  var pk = function (p) { return p.row + '|' + p.name + '|' + p.lesson; }, dk = function (r) { return r[8] + '|' + r[0] + '|' + r[1] + '|' + r[2]; };   // by sheet row: duplicates count
  ok(JSON.stringify(keyed(a.progress, pk)) === JSON.stringify(keyed(b.progress, pk)), label + ': progress');
  ok(a.progress.length === b.progress.length, label + ': progress count ' + a.progress.length + ' vs ' + b.progress.length);
  ok(JSON.stringify(keyed(a.days, dk)) === JSON.stringify(keyed(b.days, dk)) && a.days.length === b.days.length, label + ': days');
  ok(JSON.stringify(a.attempts) === JSON.stringify(b.attempts), label + ': attempts (' + a.attempts.length + ' vs ' + b.attempts.length + ')');
  ok(JSON.stringify(a.events) === JSON.stringify(b.events), label + ': events');
  ['progress', 'days', 'attempts', 'events'].forEach(function (k) { delete a[k]; delete b[k]; });
  ok(JSON.stringify(a) === JSON.stringify(b), label + ': everything else');
}
function cont(copy, c) {   // what the teacher page does: ask with the copy's cursor, merge the answer
  var d = dash(c, copy.cur);
  if (!d.inc) return { d: d, inc: false, read: d.read };
  ok(JSON.stringify(d.from) === JSON.stringify(copy.cur), 'answer continues the copy it was asked for');
  var m = F.mergeDash(copy, d); m.read = d.read; return { d: JSON.parse(JSON.stringify(m)), inc: true, read: d.read };
}

/* ---------------- 1. a class period, refreshed every 2 minutes ---------------- */
var day = DAYS, c = 'b';
NOW.t = start + day * DAY + 3600000;
var copy = dash(c), fullRead = copy.read;
ok(copy.cur && copy.cur.v === 2 && !copy.inc, 'a full answer carries a cursor');
ok(copy.progress.every(function (p) { return p.row >= 2; }) && copy.days.every(function (r) { return r[8] >= 2; }), 'progress and day rows carry their sheet row');
var incReads = [];
for (var step = 0; step < 40; step++) {
  NOW.t += 120000;
  CLASSES.forEach(function (k) { STU[k].forEach(function (s) { if (!rnd(3)) work(k, s, lessonOn(day), 1 + rnd(4), NOW.t - rnd(60000)); }); });
  if (step === 20) ctx.setRoster_(c, 'Block B', STU[c].concat(['New Student']).join('\n'), 'add');
  if (step === 5 || step === 25) {   // two check-ins at once can each add the same row: a duplicate Days and Progress row
    var nm0 = STU[c][step], dt = ctx.Utilities.formatDate(new Date(NOW.t), 'x', 'yyyy-MM-dd'), ls0 = lessonOn(day);
    book.sheets.Days.appendRow([ctx.norm_(c) + '|' + ctx.norm_(nm0) + '|' + dt + '|' + ls0, dt, c, nm0, ls0, 40, 40, 3, 2, 1]);
    book.sheets.Progress.appendRow([ctx.norm_(c) + '|' + ctx.norm_(nm0) + '|' + ls0, c, nm0, ls0, 1, 10, 1, 0, 4, 40, new Date(NOW.t), '{"items":{}}']);
    work(c, nm0, ls0, 2, NOW.t);
  }
  var r = cont(copy, c), full = dash(c);
  ok(r.inc, 'step ' + step + ' is an only-what\'s-new answer');
  same(r.d, full, 'step ' + step);
  incReads.push(r.read.cells); copy = r.d; if (step % 10 === 0) console.log('  step ' + step + ': ' + r.read.calls + ' reads, ' + r.read.cells + ' cells, ' + r.d.progress.length + ' progress rows');
}
var avg = Math.round(incReads.reduce(function (a, b) { return a + b; }, 0) / incReads.length);
console.log('cells read: full answer ' + fullRead.cells + ' (' + fullRead.calls + ' reads); only what\'s new, every 2 min in class: ' + avg + ' on average (' + Math.round(100 * avg / fullRead.cells) + '%)');

/* ---------------- 2. a copy from last week, then a few school days ---------------- */
var old = copy;
for (var dd = day + 1; dd < day + 5; dd++) schoolDay(dd);
NOW.t += 3600000;
var r2 = cont(old, c); ok(r2.inc, 'a copy from days ago continues'); same(r2.d, dash(c), 'copy from days ago');
console.log('cells read after 4 school days away: ' + r2.read.cells + ' (' + Math.round(100 * r2.read.cells / dash(c).read.cells) + '% of a full answer)');

/* ---------------- 3. the other class, and an unchanged class ---------------- */
var dcopy = dash('d'); NOW.t += 60000; var r3 = cont(dcopy, 'd'); ok(r3.inc && !r3.d.attempts.length === false, 'class d continues'); same(r3.d, dash('d'), 'class d, nothing new');

/* ---------------- 4. cursors the ledger must not trust ---------------- */
var cur = JSON.parse(JSON.stringify(r2.d.cur));
ok(!dash(c, Object.assign({}, cur, { s: 'another' })).inc, 'another spreadsheet: full answer');
ok(!dash(c, Object.assign({}, cur, { v: 3 })).inc, 'unknown cursor version: full answer');
ok(!dash(c, Object.assign({}, cur, { v: 1 })).inc, 'a version-1 copy (no row numbers) gets one full answer');
ok(!dash(c, Object.assign({}, cur, { a: cur.a + 50 })).inc, 'cursor past the end of Attempts: full answer');
ok(!dash(c, Object.assign({}, cur, { at: cur.at + 1 })).inc, 'last Attempts row changed: full answer');
ok(!dash(c, Object.assign({}, cur, { et: cur.et - 5 })).inc, 'last Events row changed: full answer');
ok(!dash(c, Object.assign({}, cur, { d: cur.d + 9 })).inc, 'Days shorter than the cursor: full answer');
var nocur = ctx.dash_(c); ok(nocur.ok && !nocur.inc && nocur.cur, 'an old page (no cursor) gets the full answer');
ok(!ctx.dash_(c, '{not json').inc, 'a broken cursor gets the full answer');
book.sheets.Attempts.deleteRow(book.sheets.Attempts.getLastRow() - 3);   // someone deletes a row by hand
var r4 = cont(r2.d, c); ok(!r4.inc, 'a row deleted by hand: full answer'); same(r4.d, dash(c), 'after a row deleted by hand');

/* ---------------- 5. teacher/fast.js: dashCall ---------------- */
var store = {}, sent = [];
F.get = function (a, p) { return Promise.resolve(store[F.k(a, p)] || null); };
function send(more) { sent.push(more); return Promise.resolve(JSON.parse(JSON.stringify(ctx.dash_(c, more.cur)))); }
store[F.k('dash', { 'class': c })] = { d: r4.d, at: 0 };
NOW.t += 120000; work(c, STU[c][0], lessonOn(day), 3, NOW.t);
F.dashCall({ 'class': c }, 'k', send).then(function (d) {
  ok(sent.length === 1 && sent[0].cur, 'dashCall sends the saved copy\'s cursor');
  same(d, dash(c), 'dashCall result'); ok(d.inc === false && !d.from, 'dashCall hands dash.js a whole class');
  sent = []; store = {};
  return F.dashCall({ 'class': c }, 'k', send);
}).then(function (d) {
  ok(sent.length === 1 && !sent[0].cur, 'no saved copy: no cursor'); same(d, dash(c), 'no saved copy');
  sent = []; store[F.k('dash', { 'class': c })] = { d: Object.assign({}, r4.d, { cur: Object.assign({}, r4.d.cur, { a: 3 }) }), at: 0 };
  var real = send; send = function (more) { return real(more).then(function (x) { if (more.cur) { x.inc = true; x.from = { v: 2, other: 1 }; } return x; }); };
  return F.dashCall({ 'class': c }, 'k', send);
}).then(function (d) {
  ok(sent.length === 2 && !sent[1].cur, 'an answer for some other copy: asks again for everything'); same(d, dash(c), 'after a mismatched answer');
  console.log(fails ? fails + ' failed' : 'PASS');
  process.exit(fails ? 1 : 0);
}).catch(function (e) { console.log('FAIL', e && e.stack || e); process.exit(1); });
