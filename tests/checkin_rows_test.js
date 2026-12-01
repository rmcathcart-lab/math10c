// Check-ins remember where each student's Days and Progress rows are (2026-12-01), tested against the real backend.
// node tests/checkin_rows_test.js
//
// The same made-up stream of check-ins is written by two copies of Code.gs on the in-memory Apps Script (tests/gas_emu.js):
// the one before remembered rows (found with git log, or $OLD_REV / $OLD_GAS) and this one. The Days and Progress sheets they end up with must be
// identical, also when the cache forgets rows and when a teacher deletes a Days or Progress row by hand. Reads per
// check-in are counted: a remembered row must not read the key column again.
var fs = require('fs'), path = require('path'), cp = require('child_process'), os = require('os');
var ROOT = path.join(__dirname, '..');
var oldSrc = process.env.OLD_GAS || path.join(os.tmpdir(), 'old_code_' + process.pid + '.gs');
// the old copy: the commit before the one that added remembered rows (or $OLD_REV)
var oldRev = process.env.OLD_REV || (String(cp.execSync("git log -S 'function rowsAt_' --format=%H -- backend/Code.gs", { cwd: ROOT })).trim().split('\n').pop() || 'HEAD') + '~1';
if (!process.env.OLD_GAS) fs.writeFileSync(oldSrc, cp.execSync('git show ' + oldRev + ':backend/Code.gs', { cwd: ROOT }));
function load(file) {
  Object.keys(require.cache).forEach(function (k) { if (/gas_emu\.js$/.test(k)) delete require.cache[k]; });
  process.env.GAS_CODE = file || ''; var E = require('./gas_emu.js'); delete process.env.GAS_CODE; return E;
}
var A = load(oldSrc), B = load(path.join(ROOT, 'backend/Code.gs'));
var fails = 0; function ok(c, m) { if (!c) { fails++; console.log('FAIL', m); } }
ok(typeof B.ctx.rowsAt_ === 'function' && typeof A.ctx.rowsAt_ !== 'function', 'the two copies are the old and the new backend');
function rnd(n) { rnd.s = (rnd.s * 1103515245 + 12345) % 2147483648; return Math.floor(rnd.s / 2147483648 * n); } rnd.s = 11;
var NAMES = []; for (var i = 0; i < 30; i++) NAMES.push('Student ' + i);
[A, B].forEach(function (E) { E.ctx.setRoster_('b', 'Block B', NAMES.join('\n'), 'replace'); });
function both(fn) { [A, B].forEach(function (E) { fn(E); }); }
function checkin(E, name, lesson, date, now, seed) {
  var r0 = rnd.s; rnd.s = seed;
  E.ctx.upsertDays_('b', name, [{ key: 'b|' + name.toLowerCase() + '|' + date + '|' + lesson, date: date, lesson: lesson, secs: 5 + rnd(60), secsIn: rnd(60), answers: rnd(4), right: rnd(3), first: rnd(2) }]);
  if (rnd(2)) { var items = {}; for (var j = 1; j <= 8; j++) if (rnd(2)) items['q' + j] = { s: ['open', 'shown', 'done'][rnd(3)], wrong: rnd(3), v: rnd(3) }; var pr = {}; pr[lesson] = { summary: { reqDone: rnd(8), req: 8, reqFirst: rnd(6), extraDone: rnd(3), extra: 3, secs: rnd(900) }, state: { items: items, secs: rnd(900), updated: now } }; E.ctx.upsertProgress_('b', name, pr, now); }
  rnd.s = r0;
}
function sheetJSON(E, n) { return JSON.stringify(E.BOOKS.ledger1.sheets[n].data); }
var t = Date.parse('2026-11-02T09:00:00-06:00'), seedN = 1;
for (var day = 0; day < 20; day++) {
  var date = '2026-11-' + String(2 + day).padStart(2, '0');
  for (var k = 0; k < 400; k++) {
    var name = NAMES[rnd(30)], lesson = 'u' + (1 + (day >> 2)) + 'l' + (1 + rnd(3)), seed = ++seedN * 7919; t += 1500;
    both(function (E) { E.NOW.t = t; checkin(E, name, lesson, date, t, seed); });
    if (day === 6 && k === 200) both(function (E) { Object.keys(E.cache).forEach(function (x) { delete E.cache[x]; }); });   // the cache forgets
    if (day === 9 && k === 100) both(function (E) { E.BOOKS.ledger1.sheets.Days.deleteRow(E.BOOKS.ledger1.sheets.Days.getLastRow() - 40); });   // hand-deleted rows
    if (day === 12 && k === 50) both(function (E) { E.BOOKS.ledger1.sheets.Progress.deleteRow(20); });
  }
}
ok(sheetJSON(A, 'Days') === sheetJSON(B, 'Days'), 'Days: the same rows and numbers as before');
ok(sheetJSON(A, 'Progress') === sheetJSON(B, 'Progress'), 'Progress: the same rows and saved work as before');
console.log('rows: Days ' + (B.BOOKS.ledger1.sheets.Days.getLastRow() - 1) + ', Progress ' + (B.BOOKS.ledger1.sheets.Progress.getLastRow() - 1));
/* reads for one check-in on a student's existing rows */
function cost(E) { var nm = NAMES[3], d = '2026-11-21', l = 'u5l1'; E.NOW.t = t + 1000; checkin(E, nm, l, d, t, 4242); E.READ.cells = 0; E.READ.calls = 0; E.READ.writes = 0; E.NOW.t = t + 2000; checkin(E, nm, l, d, t + 2000, 4243); return { calls: E.READ.calls, cells: E.READ.cells, writes: E.READ.writes }; }
var ca = cost(A), cb = cost(B);
console.log('one check-in on existing rows: before ' + JSON.stringify(ca) + ', now ' + JSON.stringify(cb));
ok(cb.calls < ca.calls && cb.cells < 100, 'a remembered row reads no key column');
ok(sheetJSON(A, 'Days') === sheetJSON(B, 'Days') && sheetJSON(A, 'Progress') === sheetJSON(B, 'Progress'), 'still identical after the cost check');
if (!process.env.OLD_GAS) try { fs.unlinkSync(oldSrc); } catch (e) {}
console.log(fails ? fails + ' failed' : 'PASS'); process.exit(fails ? 1 : 0);
