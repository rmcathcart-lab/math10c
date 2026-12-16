// The Missed tests actions (missed, launchfor, missedskip) and makeup marking, on the Apps Script stand-in.
//   node tests/missed_test.js
var assert = require('assert'), E = require('./gas_emu.js'), ctx = E.ctx;
function get(p) { p.key = 'k'; var o = ctx.doGet({ parameter: p }).t; return JSON.parse(o); }
var names = ['Ana Ames', 'Ben Bell', 'Cy Cole', 'Di Dunn', 'Ed Earl', 'Flo Fox'];
ctx.setRoster_('b', 'Block B', names.join('\n'), 'replace');
E.NOW.t = Date.parse('2026-12-08T10:40:00-07:00');
var def = { title: 'Unit 4 test', kind: 'test', timing: 'none', unit: 4, items: [{ l: 'u4l1', i: 'q1' }, { l: 'u4l1', i: 'q2' }] };
var shortDef = Object.assign({}, def, { title: 'Unit 4 test (short)', items: [{ l: 'u4l1', i: 'q1' }] });
assert(get({ action: 'savetest', id: 'T4', def: JSON.stringify(def) }).ok);
assert(get({ action: 'savetest', id: 'T4s', def: JSON.stringify(shortDef) }).ok);
var L = get({ action: 'launch', 'class': 'b', test: 'T4' }); assert(L.ok, JSON.stringify(L));
var sid = L.live.id;
function result(s, name, st, ans) { ctx.upsertResult_(s, 'b', name, { st: st, ans: ans || { a: { t: 'x=1' } }, started: E.NOW.t, done: E.NOW.t, used: 600000 }); }
result(sid, 'Ana Ames', 'submitted'); result(sid, 'Ben Bell', 'time'); result(sid, 'Cy Cole', 'left');
result(sid, 'Di Dunn', 'ended', {}); // was there, answered nothing: counts as missed
E.NOW.t += 80 * 60000;
assert(get({ action: 'tctl', 'class': 'b', op: 'close' }).ok);

var m = get({ action: 'missed', 'class': 'b' });
assert(m.ok, JSON.stringify(m));
assert.strictEqual(m.sessions.length, 1);
assert.strictEqual(m.roster.length, 6);
var di = m.wrote.filter(function (w) { return w.name === 'Di Dunn'; })[0];
assert.strictEqual(di.status, 'ended'); assert.strictEqual(di.n, 0);
assert.strictEqual(m.wrote.filter(function (w) { return w.name === 'Ana Ames'; })[0].n, -1);

// open the short version for Ed and Di, and for someone not in the class
E.NOW.t = Date.parse('2026-12-09T12:05:00-07:00'); // lunch
var r = get({ action: 'launchfor', 'class': 'b', items: JSON.stringify([{ name: 'ed earl', test: 'T4s', for: sid }, { name: 'Di Dunn', test: 'T4s', for: sid }, { name: 'Nobody Here', test: 'T4s', for: sid }]) });
assert(r.ok, JSON.stringify(r));
assert.deepStrictEqual(r.done, ['Ed Earl', 'Di Dunn']);       // the class list's spelling
assert.strictEqual(r.failed.length, 1); assert.strictEqual(r.failed[0].error, 'not on the class list');
var live = JSON.parse(E.props.TESTLIVE);
var ed = live['b|ed earl']; assert(ed && ed.id && ed.makeup === 1 && ed.makeupFor === sid && ed.who === 'Ed Earl', JSON.stringify(ed));
assert(!live.b, 'the class itself has nothing live');
// Ed already has one open: a second fails
var r2 = get({ action: 'launchfor', 'class': 'b', items: JSON.stringify([{ name: 'Ed Earl', test: 'T4', for: sid }]) });
assert.strictEqual(r2.failed[0].error, 'live');
// the student sees their makeup as their live test
var tl = get({ action: 'tlive', 'class': 'b', who: 'Ed Earl' }); assert(tl.ok && tl.live.id === ed.id && tl.def.title === 'Unit 4 test (short)' && tl.def.makeup === 1 && tl.names.length === 1);
assert.strictEqual(ctx.liveFor_('b', 'Ed Earl').id, ed.id);
assert.strictEqual(ctx.liveFor_('b', 'Ana Ames'), null);
// the Tests tab's sitting list labels it a makeup
var ss = get({ action: 'sessions', 'class': 'b' }).sessions, mk = ss.filter(function (s) { return s.id === ed.id; })[0];
assert(mk.makeup === true && mk.student === 'Ed Earl', JSON.stringify(mk));
assert.strictEqual(ss.filter(function (s) { return s.id === sid; })[0].makeup, false);
// Ed writes it; the teacher closes it
result(ed.id, 'Ed Earl', 'submitted');
assert(get({ action: 'tctl', 'class': 'b', op: 'close', who: 'Ed Earl' }).ok);
live = JSON.parse(E.props.TESTLIVE); assert(!live['b|ed earl'] && live['b|di dunn']);
m = get({ action: 'missed', 'class': 'b' });
var eds = m.sessions.filter(function (s) { return s.student === 'Ed Earl'; })[0];
assert(eds.def.makeup === 1 && eds.def.makeupFor === sid && eds.closed > 0);
assert(m.wrote.some(function (w) { return w.session === eds.id && w.name === 'Ed Earl' && w.status === 'submitted'; }));

// excuse Flo, then undo
var k = get({ action: 'missedskip', 'class': 'b', op: 'add', session: sid, name: 'flo fox' });
assert(k.ok); assert.deepStrictEqual(k.skip, [sid + '|flo fox']);
assert.deepStrictEqual(get({ action: 'missed', 'class': 'b' }).skip, [sid + '|flo fox']);
k = get({ action: 'missedskip', 'class': 'b', op: 'add', session: sid, name: 'Flo Fox' }); assert.strictEqual(k.skip.length, 1); // no doubles
k = get({ action: 'missedskip', 'class': 'b', op: 'remove', session: sid, name: 'Flo Fox' }); assert.deepStrictEqual(k.skip, []);
assert.strictEqual(get({ action: 'missedskip', 'class': 'b', op: 'add', session: sid, name: 'Nobody' }).error, 'unknown student');
assert.strictEqual(get({ action: 'missedskip', 'class': 'b', op: 'zap', session: sid, name: 'Flo Fox' }).error, 'bad op');
assert.strictEqual(get({ action: 'missed', 'class': 'nope' }).error, 'unknown class');
// a period-timed test opened during class gets the end of the period; at lunch, none
var pdef = Object.assign({}, def, { timing: 'period', title: 'Unit 4 test (period)' });
assert(get({ action: 'savetest', id: 'T4p', def: JSON.stringify(pdef) }).ok);
assert(get({ action: 'launchfor', 'class': 'b', items: JSON.stringify([{ name: 'Flo Fox', test: 'T4p', for: sid }]) }).ok);
assert.strictEqual(JSON.parse(E.props.TESTLIVE)['b|flo fox'].endsAt, 0);
console.log('missed tests: ok');
