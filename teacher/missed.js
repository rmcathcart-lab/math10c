/* Teacher Ledger — the Missed tests tab (Ryan, 2026-12-16).
 * For every test opened for the whole class (not exit slips), the students on the class list who didn't write it: no
 * result at all, or the test closed on them with nothing answered. Each row has the versions of that unit's test to
 * choose from (the one the class wrote first, then the other saved ones, e.g. a short version for a lunch sitting) and a
 * button that opens it for just that student, like a retest: live alongside whatever the class is doing, with their own
 * numbers. Tick several (across tests) and open them in one go. A student drops off a test's list once they write a
 * makeup for it, a retest of that unit, or the same test again later; Excuse takes them off by hand (Restore undoes it).
 * A sitting only counts as a class test day if enough of the class wrote it (so a test launched by mistake and closed
 * isn't listed), and a student who joined the class after the test isn't listed for it.
 * Backend: backend/Code.gs MISSED TESTS (missed, launchfor, missedskip) and TEST MODE. */
(function (root) {
  'use strict';
  var HW = root.HW, el = HW.el, esc = HW.esc, TC = HW.TestCore, D = HW.Dash, st = D.state;
  var M = { klass: '', data: null, tests: null, pick: {}, sel: {}, busy: null, at: 0, launching: false, showDone: false, showSkip: false, skipBusy: {} };
  function api(a, p) { return D.api(a, p); }
  function cls() { return st.klass; }
  function isDemo() { return !!(HW.DashDemo && cls() === HW.DashDemo.CODE); }
  function button(c, html, fn) { var b = el('button', 'btn ' + c, html); b.type = 'button'; b.addEventListener('click', fn); return b; }
  function norm(x) { return String(x == null ? '' : x).trim().toLowerCase().replace(/\s+/g, ' '); }
  function day(ms) { return ms ? new Date(ms).toLocaleDateString([], { weekday: 'short', month: 'short', day: 'numeric' }) : '—'; }
  function ago(ms) { if (!ms) return ''; var m = Math.round((Date.now() - ms) / 60000); if (m < 1) return 'just now'; if (m < 60) return m + ' min ago'; var h = Math.round(m / 60); return h < 36 ? h + ' h ago' : Math.round(h / 24) + ' days ago'; }
  function unitOf(def) { if (def && def.unit) return Number(def.unit); var x = null; try { x = def ? TC.items(def)[0] : null; } catch (e) { x = null; } return x ? x.lesson.unit : 0; }
  function unitCat(u) { return HW.CATALOG.filter(function (c) { return c.unit === u; })[0]; }
  function rerender() { if (st.tab === 'missed') D.render(); }
  function first(name) { return String(name).split(' ')[0]; }

  function load() {
    if (M.busy) return M.busy;
    var k = cls();
    return M.busy = Promise.all([api('missed', { 'class': k }), M.tests && M.klass === k ? Promise.resolve(null) : api('tests')]).then(function (r) {
      M.busy = null;
      if (k !== cls()) return;
      if (!r[0].ok) throw new Error(r[0].error === 'unknown action' ? 'The ledger (Apps Script) needs the new backend code for missed tests: paste backend/Code.gs into the Apps Script project, then Deploy → Manage deployments → edit → New version.' : r[0].error);
      M.data = r[0]; M.at = Date.now(); M.klass = k;
      if (r[1] && r[1].ok && HW.DashTests.fixSaved) HW.DashTests.fixSaved(r[1].tests);
      if (r[1] && r[1].ok) { // the saved tests, plus the ready-made unit tests not saved yet (saved when one is opened)
        var have = {}; r[1].tests.forEach(function (t) { have[t.id] = 1; });
        M.tests = r[1].tests.concat(Object.keys(HW.lessons).filter(function (x) { return HW.lessons[x].test && !HW.lessons[x].exit && !have['B-' + x]; }).map(function (x) { return HW.DashTests.builtin(x); }).filter(Boolean));
      }
      D.missedCount = build().missing.filter(function (x) { return !x.live; }).length;
    }, function (e) { M.busy = null; throw e; });
  }
  /* every 20 s while the tab is open: a makeup finishing, a test closing */
  setInterval(function () { if (st.tab === 'missed' && document.visibilityState === 'visible' && st.klass && !M.busy) load().then(rerender, function () {}); }, 20000);

  /* ---- who missed what ----
     → { groups: [{ s: class sitting, wrote: n, rows: [student rows] }], missing: [rows], skipped: [rows], done: [makeups written] } */
  function wroteIt(r) { return r && (r.status !== 'ended' || r.n > 0); }
  function build() {
    var Dd = M.data, by = {}, res = {}, roster = Dd.roster || [];
    (Dd.sessions || []).forEach(function (s) { by[s.id] = s; res[s.id] = {}; });
    (Dd.wrote || []).forEach(function (r) { if (res[r.session]) res[r.session][norm(r.name)] = r; });
    var code = norm(cls()), live = Dd.live || {}, classLive = live[code] && live[code].id, skip = {};
    (Dd.skip || []).forEach(function (x) { skip[x] = 1; });
    var minWrote = Math.max(2, Math.ceil(roster.length * 0.25));
    var classS = (Dd.sessions || []).filter(function (s) { return !s.student && s.id !== classLive; });
    var oneS = (Dd.sessions || []).filter(function (s) { return s.student; });
    var groups = [], missing = [], skipped = [], done = [];
    classS.sort(function (a, b) { return b.launched - a.launched; }).forEach(function (s) {
      var n = Object.keys(res[s.id]).filter(function (k) { return wroteIt(res[s.id][k]); }).length;
      if (n < minWrote) return; // not a class test day (launched by mistake, a try-out): nobody "missed" it
      var u = unitOf(s.def), g = { s: s, u: u, wrote: n, rows: [] }, end = s.closed || s.launched;
      roster.forEach(function (p) {
        var key = norm(p.name);
        if (wroteIt(res[s.id][key])) return;
        if (p.first && p.first > end) return; // joined the class after this test
        // written since: a makeup for this sitting, a retest of this unit, or this same test with the class again
        var since = oneS.filter(function (o) { return norm(o.student) === key && o.launched > s.launched && wroteIt(res[o.id][key]) && (o.def && o.def.makeup ? o.def.makeupFor === s.id : u && unitOf(o.def) === u); })
          .concat(classS.filter(function (o) { return o.launched > s.launched && o.test === s.test && wroteIt(res[o.id][key]); }));
        if (since.length) return;
        var row = { name: p.name, s: s, u: u, key: s.id + '|' + key, ended: res[s.id][key], last: p.last };
        var lv = live[code + '|' + key];
        if (lv && lv.id) row.live = lv.makeup && lv.makeupFor === s.id ? 'this' : 'other';
        row.tries = oneS.filter(function (o) { return norm(o.student) === key && o.def && o.def.makeup && o.def.makeupFor === s.id && !(lv && lv.id === o.id); }); // opened for this, nothing written
        if (skip[row.key]) { skipped.push(row); return; }
        g.rows.push(row); missing.push(row);
      });
      if (g.rows.length) groups.push(g);
    });
    oneS.forEach(function (o) { // makeups written, newest first (for marking)
      if (!(o.def && o.def.makeup)) return;
      var r = res[o.id][norm(o.student)]; if (!wroteIt(r)) return;
      done.push({ s: o, name: o.student, of: by[o.def.makeupFor], status: r.status });
    });
    done.sort(function (a, b) { return b.s.launched - a.s.launched; });
    return { groups: groups, missing: missing, skipped: skipped, done: done };
  }
  /* the versions to choose from: every saved test (not an exit slip) for that unit, the one the class wrote first */
  function choicesFor(row) {
    var list = (M.tests || []).filter(function (t) { return t.def && t.def.kind !== 'exit' && (row.u ? unitOf(t.def) === row.u : t.id === row.s.test); });
    list.sort(function (a, b) { var ia = a.id === row.s.test, ib = b.id === row.s.test; if (ia !== ib) return ia ? -1 : 1; return String(a.def.title).localeCompare(String(b.def.title)); });
    return list;
  }
  function testFor(row) { var ch = choicesFor(row), p = M.pick[row.key]; return p && ch.some(function (t) { return t.id === p; }) ? p : (ch[0] ? ch[0].id : ''); }
  function qCount(def) { try { return TC.pages(def).length; } catch (e) { return 0; } }
  function optLabel(t, row) { var q = qCount(t.def); return t.def.title + (q ? ' · ' + q + ' q' : '') + (t.id === row.s.test ? ' (the class wrote this)' : ''); }
  function launchable(row) { return !row.live && choicesFor(row).length > 0; }

  /* ---- the tab ---- */
  function render(body) {
    if (M.klass !== cls()) { M.data = null; M.klass = cls(); M.pick = {}; M.sel = {}; M.tests = null; }
    if (!M.data) { body.appendChild(el('div', 'loading', 'Loading…')); load().then(function () { if (M.data) rerender(); }, function (e) { body.innerHTML = '<div class="panel"><h3>Missed tests aren’t set up yet</h3><p>' + esc(e.message) + '</p></div>'; }); return; }
    if (Date.now() - M.at > 20000 && !M.busy) load().then(rerender, function () {});
    var B = build();
    D.missedCount = B.missing.filter(function (x) { return !x.live; }).length;
    var top = el('div', 'tt-top');
    top.appendChild(el('div', '', '<h2 class="tt-h">Missed tests</h2><div class="small muted">Everyone on the class list who didn’t write a test the class wrote. Pick the version (a shorter one for a lunch sitting, say) and open it for just that student: it pops up on their screen with their own numbers and runs alongside anything the class is doing. A student comes off the list once they write a makeup for it or a retest of that unit. Their best grade for a unit is the one that counts.</div>'));
    body.appendChild(top);
    if (!B.groups.length) body.appendChild(el('div', 'panel ms-empty', '<h3>Nobody has a test to make up</h3><p class="small muted">When a student misses a test the class writes, they show up here.</p>'));
    else {
      var p = el('div', 'panel ms-list');
      p.appendChild(bulkBar(B.missing));
      B.groups.forEach(function (g) { p.appendChild(groupBlock(g)); });
      body.appendChild(p);
    }
    if (B.done.length) body.appendChild(fold('Made up', B.done.length, 'showDone', function () { return doneTable(B.done); }));
    if (B.skipped.length) body.appendChild(fold('Excused', B.skipped.length, 'showSkip', function () { return skipTable(B.skipped); }));
  }
  function fold(title, n, flag, make) {
    var p = el('div', 'panel rt-old'), h = el('h3', '', title + ' <span class="muted small">(' + n + ')</span> ');
    h.appendChild(button('btn-ghost btn-small', M[flag] ? 'Hide' : 'Show', function () { M[flag] = !M[flag]; rerender(); }));
    p.appendChild(h); if (M[flag]) p.appendChild(make()); return p;
  }
  function bulkBar(list) {
    var ok = list.filter(launchable);
    Object.keys(M.sel).forEach(function (k) { if (!ok.some(function (x) { return x.key === k; })) delete M.sel[k]; });
    var bar = el('div', 'rt-bulk'), k = Object.keys(M.sel).length;
    if (ok.length > 1) bar.appendChild(button('btn-ghost btn-small ms-selall', k === ok.length ? 'Clear the ticks' : 'Select all ' + ok.length, function () {
      if (k === ok.length) M.sel = {}; else ok.forEach(function (x) { M.sel[x.key] = 1; }); rerender();
    }));
    var go = button('btn-primary btn-small ms-bulk-go', M.launching ? 'Opening…' : k ? 'Open ' + k + ' selected test' + (k === 1 ? '' : 's') : 'Open selected tests', function () { launch(list.filter(function (x) { return M.sel[x.key]; }), go); });
    go.disabled = !k || M.launching; bar.appendChild(go);
    if (ok.length) bar.appendChild(el('span', 'small muted', 'Tick students (from any test) to open their tests together, each with the version picked on its row.'));
    return bar;
  }
  function groupBlock(g) {
    var cat = unitCat(g.u), box = el('div', 'ms-group');
    if (cat && HW.unitStyle) box.setAttribute('style', HW.unitStyle(g.u));
    var h = el('div', 'ms-ghead');
    h.innerHTML = '<div><b class="ms-gt">' + esc(g.s.title) + '</b>' + (g.u && !new RegExp('unit\\s*' + g.u + '\\b', 'i').test(g.s.title) ? ' <span class="rt-unit">Unit ' + g.u + '</span>' : '') + '<div class="small muted">' + day(g.s.launched) + ' · ' + g.wrote + ' wrote it · ' + g.rows.length + ' didn’t</div></div>';
    var rb = button('btn-ghost btn-small', 'Class results', function () { HW.DashTests.openResults(g.s.id); }); h.appendChild(rb);
    box.appendChild(h);
    var t = el('table', 'tbl rt-tbl ms-tbl');
    t.innerHTML = '<thead><tr><th class="rt-ck"></th><th>Student</th><th>Last on the site</th><th>Version</th><th></th></tr></thead>';
    var tb = el('tbody');
    g.rows.forEach(function (x) { tb.appendChild(row(x)); });
    t.appendChild(tb); var w = el('div', 'tbl-wrap'); w.appendChild(t); box.appendChild(w);
    return box;
  }
  function row(x) {
    var tr = el('tr'), ch = choicesFor(x);
    var notes = [];
    if (x.ended) notes.push('The test closed on them with nothing answered');
    x.tries.forEach(function (o) { notes.push('A makeup was opened ' + day(o.launched) + '; nothing was written'); });
    if (x.live === 'other') notes.push('Has another test open right now');
    tr.innerHTML = '<td class="rt-ck">' + (launchable(x) ? '<input type="checkbox" class="ms-ck" aria-label="Select ' + esc(x.name) + '"' + (M.sel[x.key] ? ' checked' : '') + '>' : '') + '</td>' +
      '<td><b>' + esc(x.name) + '</b>' + notes.map(function (n) { return '<div class="small ms-note">' + esc(n) + '</div>'; }).join('') + '</td>' +
      '<td class="small">' + (x.last ? ago(x.last) : '<span class="muted">never</span>') + '</td><td class="ms-ver"></td><td class="rt-acts"></td>';
    var ck = tr.querySelector('.ms-ck'); if (ck) ck.addEventListener('change', function () { if (ck.checked) M.sel[x.key] = 1; else delete M.sel[x.key]; rerender(); });
    var v = tr.querySelector('.ms-ver'), a = tr.lastChild;
    if (x.live === 'this') { v.innerHTML = '<span class="tag live-tag">LIVE</span> <span class="small ms-wr">Writing a makeup now</span>'; a.appendChild(button('btn-primary btn-small ms-watch', 'Watch', function () { HW.DashTests.watch(x.name); })); return tr; }
    if (!ch.length) v.appendChild(el('div', 'small muted rt-nochoice', 'No test for this unit is saved. Make one in the Tests tab first.'));
    else {
      var sel = el('select', 'field rt-sel ms-sel'); sel.setAttribute('aria-label', 'Version for ' + x.name);
      ch.forEach(function (t) { var o = el('option', '', esc(optLabel(t, x))); o.value = t.id; sel.appendChild(o); });
      sel.value = testFor(x); sel.addEventListener('change', function () { M.pick[x.key] = sel.value; });
      v.appendChild(sel);
      var open = button('btn-primary btn-small ms-open', 'Open test', function () { launch([x], open); }); open.disabled = !!x.live || M.launching;
      if (x.live) open.title = x.name + ' has another test open: close it first';
      a.appendChild(open);
    }
    a.appendChild(button('btn-ghost btn-small ms-skip', 'Excuse', function (e) { setSkip(x, 'add', e.target); }));
    return tr;
  }
  function doneTable(list) {
    var t = el('table', 'tbl rt-tbl ms-done');
    t.innerHTML = '<thead><tr><th>Student</th><th>Wrote</th><th>Makeup for</th><th></th></tr></thead>';
    var tb = el('tbody');
    list.forEach(function (x) {
      var tr = el('tr'); tr.innerHTML = '<td><b>' + esc(x.name) + '</b></td><td>' + esc(x.s.title) + '<div class="small muted">' + day(x.s.launched) + '</div></td><td>' + (x.of ? esc(x.of.title) + '<div class="small muted">' + day(x.of.launched) + '</div>' : '—') + '</td><td class="rt-acts"></td>';
      tr.lastChild.appendChild(button('btn-small', 'Results', function () { HW.DashTests.openResults(x.s.id); }));
      tb.appendChild(tr);
    });
    t.appendChild(tb); var w = el('div', 'tbl-wrap'); w.appendChild(t); return w;
  }
  function skipTable(list) {
    var t = el('table', 'tbl rt-tbl ms-skipped');
    t.innerHTML = '<thead><tr><th>Student</th><th>Test</th><th></th></tr></thead>';
    var tb = el('tbody');
    list.forEach(function (x) {
      var tr = el('tr'); tr.innerHTML = '<td><b>' + esc(x.name) + '</b></td><td>' + esc(x.s.title) + '<div class="small muted">' + day(x.s.launched) + '</div></td><td class="rt-acts"></td>';
      tr.lastChild.appendChild(button('btn-ghost btn-small', 'Restore', function (e) { setSkip(x, 'remove', e.target); }));
      tb.appendChild(tr);
    });
    t.appendChild(tb); var w = el('div', 'tbl-wrap'); w.appendChild(t); return w;
  }

  /* ---- doing things ---- */
  function launch(list, btn) {
    list = list.filter(launchable);
    if (!list.length || M.launching) return;
    var items = list.map(function (x) { return { name: x.name, test: testFor(x), 'for': x.s.id }; });
    var title = function (id) { var t = (M.tests || []).filter(function (q) { return q.id === id; })[0]; return t ? t.def.title : id; };
    var msg = list.length === 1 ? 'Open “' + title(items[0].test) + '” for ' + list[0].name + ' now?\n\nIt pops up on ' + first(list[0].name) + '’s screen within about 10 seconds, with their own numbers. The rest of the class isn’t affected.'
      : 'Open tests for ' + list.length + ' students now?\n\n' + (list.length <= 8 ? items.map(function (it) { return it.name + ': ' + title(it.test); }).join('\n') + '\n\n' : '') + 'Each one pops up on the student’s screen within about 10 seconds, with their own numbers.';
    if (!confirm(msg)) return;
    M.launching = true; if (btn) { btn.disabled = true; btn.textContent = 'Opening…'; }
    var need = {};
    items.forEach(function (it) { var t = (M.tests || []).filter(function (q) { return q.id === it.test; })[0]; if (t && t.virtual && !isDemo()) need[t.id] = t; });
    Object.keys(need).reduce(function (pr, id) { return pr.then(function (d) { return d.ok ? api('savetest', { id: id, def: JSON.stringify(need[id].def) }) : d; }); }, Promise.resolve({ ok: true })).then(function (d) {
      return d.ok ? api('launchfor', { 'class': cls(), items: JSON.stringify(items) }) : d;
    }).then(function (d) {
      M.launching = false;
      if (!d.ok) { alert(d.error === 'unknown action' ? 'The ledger (Apps Script) needs the new backend code for missed tests: paste backend/Code.gs into the Apps Script project and deploy a new version.' : 'Couldn’t open: ' + d.error); rerender(); return; }
      list.forEach(function (x) { delete M.sel[x.key]; });
      if ((d.failed || []).length) alert('Opened ' + (d.done || []).length + '. These didn’t open: ' + d.failed.map(function (f) { return f.name + (f.error === 'live' ? ' (already has a test open)' : ' (' + f.error + ')'); }).join(', '));
      if (Object.keys(need).length) M.tests = null; // a ready-made test was just saved: list the saved copy from now on
      return load().then(function () { if ((d.done || []).length === 1 && list.length === 1) HW.DashTests.watch(d.done[0]); else rerender(); });
    }, function (e) { M.launching = false; alert('Couldn’t reach the ledger: ' + e.message); rerender(); });
  }
  function setSkip(x, op, btn) {
    if (btn) btn.disabled = true;
    api('missedskip', { 'class': cls(), op: op, session: x.s.id, name: x.name }).then(function (d) {
      if (!d.ok) { alert(d.error === 'unknown action' ? 'The ledger (Apps Script) needs the new backend code for missed tests: paste backend/Code.gs into the Apps Script project and deploy a new version.' : 'Couldn’t do that: ' + d.error); if (btn) btn.disabled = false; return; }
      M.data.skip = d.skip || []; delete M.sel[x.key]; rerender();
    }, function (e) { if (btn) btn.disabled = false; alert('Couldn’t reach the ledger: ' + e.message); });
  }

  HW.DashMissed = { render: render, load: load, _build: function () { return M.data ? build() : null; } };
})(window);
