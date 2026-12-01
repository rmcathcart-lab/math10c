// The ledger skips events it already has (2026-12-01), tested on the real backend (tests/gas_emu.js).
// node tests/resend_server_test.js
// A student's page now sends again whatever Google turned away and what a closing page sent, so the same check-in can
// arrive twice. Checked: a check-in sent twice writes its answers, events, time and day counts once; one that failed
// halfway is written in full when it comes again; old pages (events without ids) work as before; the saved work merges.
var E = require('./gas_emu.js'), ctx = E.ctx, book = function () { return E.BOOKS.ledger1.sheets; };
var fails = 0; function ok(c, m) { if (!c) { fails++; console.log('FAIL', m); } }
ctx.setRoster_('b', 'Block B', 'Ann One\nBen Two', 'replace');
var tok = ctx.setPin_('b', 'Ann One', '1234', 'dev1').token, tok2 = ctx.setPin_('b', 'Ben Two', '1234', 'dev2').token;
ok(tok && tok2, 'test students signed in');
E.NOW.t = Date.parse('2026-12-01T13:30:00-06:00');
function post(b) { return JSON.parse(ctx.doPost({ postData: { contents: JSON.stringify(b) } }).t); }
function rows(n) { return book()[n].getLastRow() - 1; }
var t = E.NOW.t, evs = [
  { t: 'attempt', id: 'a1', at: t - 9000, lesson: 'u5l3', item: 'q1', verdict: 'correct', tryNo: 1 },
  { t: 'attempt', id: 'a2', at: t - 8000, lesson: 'u5l3', item: 'q2', verdict: 'wrong', tryNo: 1 },
  { t: 'event', id: 'e1', at: t - 7000, lesson: 'u5l3', item: 'q2', type: 'open' },
  { t: 'tick', id: 't1', at: t - 6000, lesson: 'u5l3', secs: 30 }];
var prog = { u5l3: { summary: { reqDone: 1, req: 8 }, state: { items: { q1: { s: 'done', wrong: 0, v: 1 } }, secs: 30 } } };
var body = { 'class': 'b', name: 'Ann One', token: tok, device: 'dev1', events: evs, status: { view: 'lesson' }, progress: prog };
ok(post(body).ok, 'first send ok');
var a0 = rows('Attempts'), e0 = rows('Events'), d0 = JSON.stringify(book().Days.data);
ok(a0 === 2 && e0 === 1, 'first send: 2 answers and 1 event written (' + a0 + ', ' + e0 + ')');
E.NOW.t += 20000; ok(post(body).ok, 'the same send again: ok');
ok(rows('Attempts') === a0 && rows('Events') === e0, 'the same send again: nothing written twice');
ok(JSON.stringify(book().Days.data) === d0, 'the same send again: time and day counts unchanged');
/* a resend mixed with new events: only the new ones are written */
var more = evs.concat([{ t: 'attempt', id: 'a3', at: E.NOW.t - 1000, lesson: 'u5l3', item: 'q3', verdict: 'correct', tryNo: 2 }]);
post(Object.assign({}, body, { events: more }));
ok(rows('Attempts') === a0 + 1, 'old and new together: only the new answer is written');
/* a check-in that fails halfway (the spreadsheet errors after the answers are in) is written in full when it comes again */
var real = ctx.upsertDays_, once = true;
ctx.upsertDays_ = function () { if (once) { once = false; throw new Error('Service Spreadsheets timed out'); } return real.apply(this, arguments); };
var b2 = { 'class': 'b', name: 'Ben Two', token: tok2, device: 'dev2', events: [{ t: 'attempt', id: 'b1', at: E.NOW.t - 500, lesson: 'u5l3', item: 'q1', verdict: 'correct', tryNo: 1 }] };
var aB = rows('Attempts'), r1 = post(b2);
ok(r1.ok === true && rows('Attempts') === aB + 1, 'the day counts failed to write: the answer is in, the counts wait in the cache');
var r2 = post(b2); ok(r2.ok === true && rows('Attempts') === aB + 1, 'sent again: the answer is not written twice');
E.NOW.t += 61000; post({ 'class': 'b', name: 'Ben Two', token: tok2, events: [{ t: 'tick', id: 'bt1', at: E.NOW.t - 100, lesson: 'u5l3', secs: 15 }] });
var benDays = book().Days.data.filter(function (r) { return r[3] === 'Ben Two'; });
ok(benDays.length === 1 && benDays[0][7] === 1 && benDays[0][8] === 1 && benDays[0][5] === 15, 'the waiting day counts go in with the next check-in (answers 1, right 1, 15 s): ' + JSON.stringify(benDays[0]));
/* an Events write that fails after the answers went in: the answers are not written again */
ctx.upsertDays_ = real; var realApp = ctx.appendRows_, once2 = true;
ctx.appendRows_ = function (n) { if (n === 'Events' && once2) { once2 = false; throw new Error('Service Spreadsheets timed out'); } return realApp.apply(this, arguments); };
var b3 = { 'class': 'b', name: 'Ben Two', token: tok2, events: [{ t: 'attempt', id: 'b2', at: E.NOW.t, lesson: 'u5l3', item: 'q2', verdict: 'wrong', tryNo: 1 }, { t: 'event', id: 'be1', at: E.NOW.t, lesson: 'u5l3', item: 'q2', type: 'open' }] };
var aC = rows('Attempts'), eC = rows('Events'), r3 = post(b3);
ok(r3.ok === false, 'the Events write failed: not ok, so the page sends it again');
var dBen = function () { return book().Days.data.filter(function (r) { return r[3] === 'Ben Two'; })[0]; }, dWas = dBen().slice();
post(b3); ok(rows('Attempts') === aC + 1 && rows('Events') === eC + 1, 'sent again: the answer once, the event once');
ok(dBen()[7] === dWas[7] && dWas[7] === 2, 'and its day count once (answers ' + dBen()[7] + ')');
ctx.appendRows_ = realApp;
/* old pages: events without ids are written every time, as before */
var old = { 'class': 'b', name: 'Ben Two', token: tok2, events: [{ t: 'attempt', at: E.NOW.t, lesson: 'u5l4', item: 'q9', verdict: 'wrong', tryNo: 1 }] };
var before = rows('Attempts'); post(old); post(old); ok(rows('Attempts') === before + 2, 'events without ids (an old page) are written each time, as before');
/* saved work sent twice merges (no shrinking, no duplicate row) */
var p0 = rows('Progress'); post(Object.assign({}, body, { events: [] })); ok(rows('Progress') === p0, 'saved work sent again: same row');
console.log(fails ? fails + ' failed' : 'PASS'); process.exit(fails ? 1 : 0);
