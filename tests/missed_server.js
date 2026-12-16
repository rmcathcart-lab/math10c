// backend/Code.gs behind a local web address (tests/gas_emu.js) with a class that wrote a Unit 4 test that three
// students missed, for tests/missed_e2e.py.   node tests/missed_server.js PORT
var http = require('http'), url = require('url'), E = require('./gas_emu.js'), ctx = E.ctx;
var PORT = Number(process.argv[2] || 8791);
var names = ['Ana Ames', 'Ben Bell', 'Cy Cole', 'Di Dunn', 'Ed Earl', 'Flo Fox', 'Gus Gray', 'Hal Hart'];
E.NOW.t = Date.now() - 3 * 86400000;
ctx.setRoster_('b', 'Block B', names.join('\n'), 'replace');
names.forEach(function (s, i) {
  var now = E.NOW.t + i * 1000, date = ctx.Utilities.formatDate(new Date(now), 'x', 'yyyy-MM-dd');
  ctx.appendRows_('Attempts', [[new Date(now), 'b', s, 'u4l1', 'a', 'Q', 'O1', 1, '', '', 1, 'right', '', 1, 'x=1', 'Prompt', 'Y', 'dev']]);
  ctx.upsertDays_('b', s, [{ key: 'b|' + ctx.norm_(s) + '|' + date + '|u4l1', date: date, lesson: 'u4l1', secs: 60, secsIn: 60, answers: 1, right: 1, first: 1 }]);
});
function get(p) { p.key = 'k'; return JSON.parse(ctx.doGet({ parameter: p }).t); }
var items = [{ l: 'u4l1', i: 'a' }, { l: 'u4l1', i: 'b' }, { l: 'u4l2', i: 'a' }];
get({ action: 'savetest', id: 'T4', def: JSON.stringify({ title: 'Unit 4 test', kind: 'test', timing: 'none', unit: 4, items: items }) });
get({ action: 'savetest', id: 'T4s', def: JSON.stringify({ title: 'Unit 4 test (short)', kind: 'test', timing: 'none', unit: 4, items: items.slice(0, 1) }) });
get({ action: 'savetest', id: 'T3', def: JSON.stringify({ title: 'Unit 3 test', kind: 'test', timing: 'none', unit: 3, items: [{ l: 'u3l1', i: 'a' }] }) });
function sitting(test, who, st) {
  var L = get({ action: 'launch', 'class': 'b', test: test }), sid = L.live.id;
  who.forEach(function (n) { ctx.upsertResult_(sid, 'b', n, { st: st[n] || 'submitted', ans: st[n] === 'ended' ? {} : { 'u4l1|a': { t: 'x=1' } }, started: E.NOW.t, done: E.NOW.t, used: 60000 }); });
  E.NOW.t += 3600000; get({ action: 'tctl', 'class': 'b', op: 'close' }); E.NOW.t += 3600000;
  return sid;
}
sitting('T3', ['Ana Ames'], {});                                  // launched by mistake: one wrote it, not a test day
E.NOW.t += 86400000;
var s4 = sitting('T4', ['Ana Ames', 'Ben Bell', 'Cy Cole', 'Di Dunn', 'Gus Gray'], { 'Di Dunn': 'ended' }); // Di: nothing answered
console.error('unit 4 sitting', s4);
http.createServer(function (req, res) {
  var u = url.parse(req.url, true), q = u.query; E.NOW.t = Date.now();
  if (u.pathname === '/__write') { // a student writes their open makeup
    var lv = JSON.parse(E.props.TESTLIVE || '{}'), l = lv['b|' + ctx.norm_(q.name)];
    if (l) ctx.upsertResult_(l.id, 'b', q.name, { st: 'submitted', ans: { 'u4l1|a': { t: 'x=1' } }, started: Date.now(), done: Date.now(), used: 60000 });
    res.writeHead(200, { 'Access-Control-Allow-Origin': '*' }); return res.end(JSON.stringify({ ok: !!l, live: Object.keys(lv) }));
  }
  var out; try { out = ctx.doGet({ parameter: q }); } catch (e) { out = { t: JSON.stringify({ ok: false, error: String(e) }) }; }
  res.writeHead(200, { 'Content-Type': q.callback ? 'application/javascript' : 'application/json', 'Access-Control-Allow-Origin': '*' }); res.end(out.t);
}).listen(PORT, function () { console.log('ready on', PORT); });
