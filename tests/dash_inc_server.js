// The real backend/Code.gs behind a local web address, on the Apps Script stand-in (tests/gas_emu.js), with weeks of
// made-up work. For tests/dash_inc_e2e.py.  node tests/dash_inc_server.js PORT CLASS
var http = require('http'), url = require('url'), E = require('./gas_emu.js'), ctx = E.ctx;
var PORT = Number(process.argv[2] || 8790), CLS = process.argv[3] || 'b', LOG = [];
E.NOW.t = Date.now() - 40 * 86400000;
var names = []; for (var i = 0; i < 24; i++) names.push('Student ' + String.fromCharCode(65 + i) + ' Test');
ctx.setRoster_(CLS, 'Block B', names.join('\n'), 'replace'); ctx.setRoster_('zz', 'Other', 'Other One\nOther Two', 'replace');
var n = 0;
function work(c, name, lesson, k, now) {
  var att = [];
  for (var i = 0; i < k; i++) { n++; att.push([new Date(now - (k - i) * 15000), c, name, lesson, 'q' + (1 + n % 9), 'Q', 'O' + (1 + n % 4), 1 + n % 4, '', '', 1, n % 3 ? 'right' : 'wrong', '', 1, 'x=' + n, 'Prompt ' + n, 'Y', 'dev']); }
  ctx.appendRows_('Attempts', att); ctx.appendRows_('Events', [[new Date(now), c, name, lesson, 'q1', 'hint', 5, 'Y']]);
  var date = ctx.Utilities.formatDate(new Date(now), 'x', 'yyyy-MM-dd');
  ctx.upsertDays_(c, name, [{ key: c + '|' + ctx.norm_(name) + '|' + date + '|' + lesson, date: date, lesson: lesson, secs: k * 15, secsIn: k * 15, answers: k, right: k - 1, first: 1 }]);
  var items = {}; for (var j = 1; j <= 6; j++) items['q' + j] = { s: (n + j) % 2 ? 'done' : 'tried', wrong: j % 3, secs: 30 * j };
  var prog = {}; prog[lesson] = { summary: { reqDone: n % 7, req: 7, reqFirst: n % 5, extraDone: 0, extra: 3, secs: k * 15 }, state: { items: items } };
  ctx.upsertProgress_(c, name, prog, now);
}
function lesson(d) { return 'u' + (1 + Math.floor(d / 9)) + 'l' + (1 + d % 9); }
for (var d = 0; d < 35; d++) { E.NOW.t += 86400000; [CLS, 'zz'].forEach(function (c) { (c === CLS ? names : ['Other One', 'Other Two']).forEach(function (s, i) { if ((i + d) % 5) work(c, s, lesson(Math.min(d, 17)), 4 + (i * d) % 9, E.NOW.t + i * 1000); }); }); }
http.createServer(function (req, res) {
  var u = url.parse(req.url, true), q = u.query; E.NOW.t = Date.now();
  if (u.pathname === '/__work') { names.slice(0, Number(q.students || 8)).forEach(function (s, i) { work(CLS, s, q.lesson || lesson(17), 3, Date.now() - i * 500); }); res.writeHead(200, { 'Access-Control-Allow-Origin': '*' }); return res.end('{"ok":true}'); }
  if (u.pathname === '/__log') { res.writeHead(200, { 'Content-Type': 'application/json', 'Access-Control-Allow-Origin': '*' }); return res.end(JSON.stringify(LOG)); }
  var out; try { out = req.method === 'POST' ? { t: '{"ok":true}' } : ctx.doGet({ parameter: q }); } catch (e) { out = { t: JSON.stringify({ ok: false, error: String(e) }) }; }
  if (q.action === 'dash') { var j = out.t.replace(/^[\w$]+\(|\);$/g, ''), d = JSON.parse(j); LOG.push({ cur: !!q.cur, inc: !!d.inc, ms: d.ms, attempts: (d.attempts || []).length, progress: (d.progress || []).length }); }
  res.writeHead(200, { 'Content-Type': q.callback ? 'application/javascript' : 'application/json', 'Access-Control-Allow-Origin': '*' }); res.end(out.t);
}).listen(PORT, function () { console.log('ready on', PORT); });
