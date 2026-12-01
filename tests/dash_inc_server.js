// The real backend/Code.gs behind a local web address, on the Apps Script stand-in (tests/gas_emu.js), with weeks of
// made-up work. For tests/dash_inc_e2e.py and tests/student_send_e2e.py.  node tests/dash_inc_server.js PORT CLASS
var http = require('http'), url = require('url'), E = require('./gas_emu.js'), ctx = E.ctx;
var PORT = Number(process.argv[2] || 8790), CLS = process.argv[3] || 'b', LOG = [], POSTS = [], OPEN = { n: 0, max: 0 }, SLOW = 0, REFUSE = 0, REFUSED = 0;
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
  if (u.pathname === '/__posts') { res.writeHead(200, { 'Content-Type': 'application/json', 'Access-Control-Allow-Origin': '*' }); return res.end(JSON.stringify({ posts: POSTS, maxOpen: OPEN.max, refused: REFUSED })); }
  if (u.pathname === '/__refuse') { REFUSE = Number(q.n || 0); res.writeHead(200, { 'Access-Control-Allow-Origin': '*' }); return res.end('{"ok":true}'); }
  if (u.pathname === '/__dropprog') {   // the ledger never got this student's saved work (tests the page sending it again)
    var ps = E.BOOKS.ledger1.sheets.Progress, keep = ps.data.filter(function (r, i) { return i === 0 || String(r[2]) !== q.name; }); ps.data = keep;
    res.writeHead(200, { 'Access-Control-Allow-Origin': '*' }); return res.end('{"ok":true}');
  }
  if (u.pathname === '/__prog') { var pr = E.BOOKS.ledger1.sheets.Progress.data.filter(function (r) { return String(r[2]) === q.name; }); res.writeHead(200, { 'Content-Type': 'application/json', 'Access-Control-Allow-Origin': '*' }); return res.end(JSON.stringify(pr.map(function (r) { return [r[3], r[11]]; }))); }
  if (u.pathname === '/__slow') { SLOW = Number(q.ms || 0); res.writeHead(200, { 'Access-Control-Allow-Origin': '*' }); return res.end('{"ok":true}'); }
  if (req.method === 'POST') {   // a student's check-in, run by the real doPost (tests/student_send_e2e.py); __slow makes the ledger slow
    var chunks = []; req.on('data', function (c) { chunks.push(c); });
    return req.on('end', function () {
      var txt = Buffer.concat(chunks).toString('utf8'), b = {}; try { b = JSON.parse(txt); } catch (e) {}
      if (REFUSE > 0) { REFUSE--; REFUSED++; res.writeHead(500, { 'Content-Type': 'text/html' }); return res.end('<html>Too many simultaneous invocations</html>'); }   // Google turning it away: no CORS header
      OPEN.n++; OPEN.max = Math.max(OPEN.max, OPEN.n);
      setTimeout(function () {
        E.NOW.t = Date.now(); var o; try { o = ctx.doPost({ postData: { contents: txt } }).t; } catch (e) { o = JSON.stringify({ ok: false, error: String(e) }); }
        OPEN.n--; POSTS.push({ at: Date.now(), events: (b.events || []).length, attempts: (b.events || []).filter(function (e) { return e.t === 'attempt'; }).map(function (e) { return e.item; }), progress: !!b.progress, status: b.status || null, answer: o });
        res.writeHead(200, { 'Content-Type': 'application/json', 'Access-Control-Allow-Origin': '*' }); res.end(o);
      }, SLOW);
    });
  }
  var out; try { out = ctx.doGet({ parameter: q }); } catch (e) { out = { t: JSON.stringify({ ok: false, error: String(e) }) }; }
  if (q.action === 'dash') { var j = out.t.replace(/^[\w$]+\(|\);$/g, ''), d = JSON.parse(j); LOG.push({ cur: !!q.cur, inc: !!d.inc, ms: d.ms, attempts: (d.attempts || []).length, progress: (d.progress || []).length }); }
  res.writeHead(200, { 'Content-Type': q.callback ? 'application/javascript' : 'application/json', 'Access-Control-Allow-Origin': '*' }); res.end(out.t);
}).listen(PORT, function () { console.log('ready on', PORT); });
