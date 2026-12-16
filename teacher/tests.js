/* Teacher Ledger — the Tests tab: make exit slips and tests from the practice questions (or a ready-made unit test),
 * launch one for the class, watch it live (unlock a student who left, add time, submit, end for everyone), then mark,
 * adjust and release the results. Marks are computed here from the students' saved answers with each question's own
 * checker (the same numbers the student saw, rebuilt from the seeds). See js/testcore.js and backend/Code.gs (TEST MODE). */
(function (root) {
  'use strict';
  var HW = root.HW, el = HW.el, esc = HW.esc, TC = HW.TestCore, D = HW.Dash;
  var st = D.state, LVN = HW.LEVEL_NAMES;
  var TS = { tests: null, liveAll: {}, sessions: null, view: 'home', edit: null, live: null, res: null, showMarks: false, timer: null, pick: { unit: 1, lesson: null, part: 'all' }, sel: {}, selFor: '', sending: {} };
  function api(a, p) { return D.api(a, p); }
  function cls() { return st.klass; }
  function klassLabel() { var c = (st.classes || []).filter(function (x) { return x.code === st.klass; })[0]; return c ? c.label : st.klass; }
  function button(cls2, html, fn) { var b = el('button', 'btn ' + cls2, html); b.type = 'button'; b.addEventListener('click', fn); return b; }
  function ago(ms) { if (!ms) return '—'; var s = Math.round((Date.now() - ms) / 1000); if (s < 60) return s + ' s ago'; var m = Math.round(s / 60); if (m < 60) return m + ' min ago'; var h = Math.round(m / 60); return h < 36 ? h + ' h ago' : Math.round(h / 24) + ' d ago'; }
  function mmss(ms) { var neg = ms < 0, s = Math.abs(Math.round(ms / 1000)), m = Math.floor(s / 60); return (neg ? '−' : '') + m + ':' + (s % 60 < 10 ? '0' : '') + (s % 60); }
  function kindChip(k) { return '<span class="tt-kind tt-' + (k === 'exit' ? 'exit' : 'test') + '">' + (k === 'exit' ? 'Exit slip' : 'Test') + '</span>'; }
  function partLabel(x) { return 'L' + x.lesson.num + ' ' + x.it.label; }
  function rerender() { if (st.tab === 'tests' || st.tab === 'exits') D.render(); }

  function load(force) {
    if (TS.tests && !force) return Promise.resolve();
    var k = cls();
    return Promise.all([api('tests'), api('sessions', { 'class': k })]).then(function (r) {
      if (k !== cls()) return; // the class changed while this was loading
      if (r[0].ok) { TS.tests = r[0].tests; TS.liveAll = r[0].live || {}; }
      else throw new Error(r[0].error === 'unknown action' ? 'The ledger (Apps Script) needs the new backend code for test mode: paste backend/Code.gs into the Apps Script project, then Deploy → Manage deployments → edit → New version.' : r[0].error);
      if (r[1].ok) TS.sessions = r[1].sessions;
    });
  }
  /* the first load for a class, shared: the tab opening while the background load is on its way waits for that one */
  function firstLoad() {
    if (TS.klass !== cls()) { TS.klass = cls(); TS.tests = null; TS.live = null; TS.res = null; TS.who = ''; if (TS.view !== 'edit') TS.view = 'home'; }
    if (TS.tests) return Promise.resolve();
    if (TS.loading && TS.loading.k === cls()) return TS.loading;
    var p = TS.loading = load(true).then(function () { if (TS.loading === p) TS.loading = null; }, function (e) { if (TS.loading === p) TS.loading = null; throw e; });
    p.k = cls(); return p;
  }
  TS.prefetch = function () { return firstLoad().catch(function () {}); };
  TS.atHome = function () { return TS.view === 'home' && !liveHere(); };
  /* a retest is a live test for one student (TS.who) that runs alongside the class's own */
  function norm(x) { return String(x == null ? '' : x).trim().toLowerCase().replace(/\s+/g, ' '); }
  function liveKey(who) { return who ? norm(cls()) + '|' + norm(who) : cls(); }
  function liveHere() { return TS.liveAll[liveKey(TS.who)] || null; }
  function liveRetests() { var pre = norm(cls()) + '|', out = []; Object.keys(TS.liveAll || {}).forEach(function (k) { var l = TS.liveAll[k]; if (k.indexOf(pre) === 0 && l && l.id) out.push(l); }); return out; }
  /* a one-student sitting is a retest, or a makeup for a test the student missed (opened from the Missed tests tab) */
  function isMakeup(x, def) { return !!((x && x.makeup) || (def && def.makeup)); }
  function oneChip(x, def) { return isMakeup(x, def) ? '<span class="tt-kind tt-makeup">Makeup</span>' : '<span class="tt-kind tt-retest">Retest</span>'; }
  /* open the live monitor for one student's retest (from the Retests tab) or makeup (from the Missed tests tab) */
  TS.watch = function (who) { TS.klass = cls(); TS.who = who; TS.view = 'home'; TS.live = null; TS.res = null; TS.tests = null; goTab('test'); };
  /* a session's results (a tresults reply) marked the same way the Results view marks them: each row gets final (marks),
     sum (exit slip: highest level right per outcome) and, for a test, g (indicator per outcome and the unit grade) */
  TS.grade = function (d) { return computeMarks(d); };
  TS.openResults = function (sid) { TS.klass = cls(); st.tab = 'tests'; try { localStorage.setItem('hw:ttab', 'tests'); } catch (e) {} return openResults(sid); };

  /* ================= render ================= */
  /* two tabs share this code: Exit slips (kind 'exit', organised by unit) and Tests (kind 'test') */
  TS.render = function (body, kind) {
    TS.kind = kind === 'exit' ? 'exit' : 'test';
    if (TS.klass !== cls()) { TS.klass = cls(); TS.tests = null; TS.live = null; TS.res = null; TS.who = ''; if (TS.view !== 'edit') TS.view = 'home'; }
    if (TS.who && TS.tests && !liveHere() && TS.view !== 'results') TS.who = ''; // that retest has been closed
    if (!TS.tests) { body.appendChild(el('div', 'loading', 'Loading…')); firstLoad().then(rerender, function (e) { body.innerHTML = '<div class="panel"><h3>Test mode isn’t set up yet</h3><p>' + esc(e.message) + '</p></div>'; }); return; }
    // results or an editor belong to their own tab: switching tabs leaves them (the editor asks first if there's work in it)
    var kOf = function (k) { return k === 'exit' ? 'exit' : 'test'; };
    if (TS.view === 'results' && TS.res && kOf(TS.res.session.kind) !== TS.kind) { TS.view = 'home'; TS.res = null; }
    if (TS.view === 'edit' && TS.edit && kOf(TS.edit.kind) !== TS.kind) {
      if (!TS.edit.items.length || confirm('Leave the ' + kindWord(kOf(TS.edit.kind)) + ' you’re making? Changes you haven’t saved are lost.')) TS.view = 'home';
      else return goTab(TS.edit.kind);
    }
    if (TS.view !== 'results') closeDetail();
    if (TS.view === 'edit') return renderEditor(body);
    if (TS.view === 'results' && TS.res) return renderResults(body);
    var lv = liveHere();
    if (lv && (lv.kind === 'exit' ? 'exit' : 'test') === TS.kind) return renderLive(body);
    liveRetests().forEach(function (r) { // a student's retest running alongside: open its monitor
      var ban = el('div', 'tt-live-banner tt-live-test', '<span class="tag live-tag">LIVE</span> ' + oneChip(r) + ' <b>' + esc(r.who || '') + '</b> is writing <b>' + esc(r.title) + '</b>.');
      ban.appendChild(button('btn-small', 'Watch', function () { TS.watch(r.who); })); body.appendChild(ban);
    });
    if (lv) { // the other kind is live: say so at the top
      var other = lv.kind === 'exit' ? 'exit' : 'test', ban = el('div', 'tt-live-banner tt-live-' + other, '<span class="tag live-tag">LIVE</span> ' + kindChip(other) + ' <b>' + esc(lv.title) + '</b> is live in ' + esc(klassLabel()) + '.');
      ban.appendChild(button('btn-small', 'Open it', function () { goTab(other); })); body.appendChild(ban);
    }
    renderHome(body);
  };
  function goTab(kind) { st.tab = kind === 'exit' ? 'exits' : 'tests'; try { localStorage.setItem('hw:ttab', st.tab); } catch (e) {} D.render(); }
  TS.goTab = goTab;
  function kindWord(k, plural) { return k === 'exit' ? (plural ? 'exit slips' : 'exit slip') : (plural ? 'tests' : 'test'); }
  /* which unit (and lesson) a test belongs to: its saved unit, else the first question's lesson */
  function unitOf(def) { if (def && def.unit) return Number(def.unit); var x = TC.items(def)[0]; return x ? x.lesson.unit : 0; }
  function lessonOf(def) { var x = TC.items(def)[0]; return !x ? '' : x.lesson.forLesson || (x.lesson.test ? '' : x.lesson.id); }
  function lessonRank(def) { var id = lessonOf(def); if (!id) return 1e9; var r = 0, found = -1; HW.CATALOG.forEach(function (u) { u.lessons.forEach(function (c) { if (c.id === id) found = r; r++; }); }); return found < 0 ? 1e8 : found; }
  function catLesson(id) { var out = null; HW.CATALOG.forEach(function (u) { u.lessons.forEach(function (c) { if (c.id === id) out = { unit: u.unit, num: c.num, title: c.title }; }); }); return out; }
  function lessonTag(def) { var c = catLesson(lessonOf(def)); return c ? 'Lesson ' + c.unit + '.' + c.num : ''; }

  /* ready to launch: a unit test for every unit (js/lessons/uNtest.js) and an exit slip for every lesson (js/exits/uN.js),
     each with id 'B-<lesson id>'. Until one is edited it isn't in the ledger's Tests sheet: Launch saves it there first
     (under the same id), and Edit saves the edited copy under that id. Deleting the edited copy brings back the original. */
  function builtinDef(l) {
    return { title: l.title, kind: l.exit ? 'exit' : 'test', unit: l.unit, minutes: l.exit ? 10 : l.shortOf ? 40 : 75, timing: 'period', calc: l.calc !== false, shuffle: false, levels: true,
      items: l.items.filter(function (it) { return !TC.NO_TEST[inputType(l, it)]; }).map(function (it) { return { l: l.id, i: it.id }; }) };
  }
  function builtins() { return Object.keys(HW.lessons).map(function (k) { return HW.lessons[k]; }).filter(function (l) { return l.test && l.items.length; }).map(function (l) { return { id: 'B-' + l.id, def: builtinDef(l), updated: 0, virtual: true, builtin: l.id }; }); }
  TS.builtin = function (lessonId) { var l = HW.lessons[lessonId]; return l && l.test ? { id: 'B-' + l.id, def: builtinDef(l), updated: 0, virtual: true, builtin: l.id } : null; };
  /* every test and exit slip: the saved ones, plus each ready-made one that hasn't been saved (edited or launched) yet */
  function allTests() {
    var saved = TS.tests || [], have = {}; saved.forEach(function (t) { have[t.id] = 1; });
    return saved.map(function (t) { var m = /^B-(.+)$/.exec(t.id || ''); if (m && HW.lessons[m[1]]) { t.builtin = m[1]; } return t; }).concat(builtins().filter(function (b) { return !have[b.id]; }));
  }
  TS.all = allTests;
  TS.load = load;
  function previewDef(def) {
    try { localStorage.setItem('hw:tmpreview', JSON.stringify({ def: def, at: Date.now() })); } catch (e) { alert('Can’t open the preview on this browser.'); return; }
    var w = root.open('../#/preview', 'tmpreview'); if (w) { try { w.focus(); } catch (e) {} }
  }
  TS.previewDef = previewDef;
  /* ---- the Exit slips and Tests tabs: one list per unit (folded, like the student home's units), a row per exit slip
     or test: its lesson, what's in it, where its lesson is on the class calendar, when it was last given, and its buttons ---- */
  function givenOf(t) { return (TS.sessions || []).filter(function (s) { return s.test === t.id && !s.student; }); } // newest first
  function niceDay(ms) { return new Date(ms).toLocaleDateString([], { month: 'short', day: 'numeric' }); }
  function testCard(t) {
    var d = t.def || {}, n = (d.items || []).length, isExit = d.kind === 'exit', lid = isExit ? lessonOf(d) : '', cl = lid ? catLesson(lid) : null, q = TC.pages(d).length;
    var when = isExit && lid && HW.DashCal && HW.DashCal.lessonWhen ? HW.DashCal.lessonWhen(lid) : null, given = givenOf(t);
    var row = el('div', 'tt-card tt-card-' + (isExit ? 'exit' : 'test') + (t.builtin ? ' tt-card-ready' : '') + (when && when.k === 'today' ? ' is-today' : '') + (given.length ? ' is-given' : ''));
    var badge = cl ? '<span class="tt-bk">Lesson</span><span class="tt-bn">' + cl.unit + '.' + esc(cl.num) + '</span>'
      : d.unit ? '<span class="tt-bk">' + (isExit ? 'Unit' : 'Test') + '</span><span class="tt-bn">' + (isExit ? Number(d.unit) : 'U' + Number(d.unit)) + '</span>' : '<span class="tt-bn">—</span>';
    var meta = q + ' question' + (q === 1 ? '' : 's') + (q !== n ? ' · ' + n + ' parts' : '') + ' · ' + TC.timingText(d) + ' · ' + (d.calc ? 'calculator' : 'no calculator') + (d.shuffle ? ' · shuffled' : '');
    row.innerHTML = '<div class="tt-badge">' + badge + '</div>' +
      '<div class="tt-main"><div class="tt-title">' + esc(d.title) + (t.builtin && !t.virtual ? ' <span class="tt-edited" title="You edited this one. Edit → Undo all edits goes back to the original.">Edited</span>' : '') + (!t.builtin && TS.kind !== 'exit' ? ' <span class="tt-mine">Made by you</span>' : '') + '</div>' +
      (cl ? '<div class="tt-sub">' + esc(String(cl.title).replace(/<[^>]*>/g, '')) + '</div>' : '') + '<div class="tt-meta">' + meta + '</div></div>' +
      '<div class="tt-when"></div><div class="tt-card-acts"></div>';
    var wn = row.querySelector('.tt-when');
    if (when) wn.appendChild(el('span', 'tt-day is-' + when.k, when.k === 'today' ? 'Today’s lesson' : when.k === 'past' ? 'Taught ' + esc(when.nice) : when.k === 'next' ? 'Lesson on ' + esc(when.nice) : 'Skipped on the calendar'));
    if (given.length) {
      var g = given[0], gb = el('button', 'tt-given', 'Given ' + niceDay(g.launched) + (given.length > 1 ? ' <span class="muted">(' + given.length + '×)</span>' : '') + ' · ' + g.results + ' wrote' + (g.released ? '' : ' · <b>not released</b>'));
      gb.type = 'button'; gb.title = 'Open the results of ' + niceDay(g.launched); gb.addEventListener('click', function () { openResults(g.id); }); wn.appendChild(gb);
    } else if (!when) wn.appendChild(el('span', 'tt-day', 'Not given yet'));
    var a = row.querySelector('.tt-card-acts');
    var go = button('btn-primary btn-small tt-launch', 'Launch', function () { doLaunch(t); }); go.title = 'Launch “' + d.title + '” for ' + klassLabel(); a.appendChild(go);
    a.appendChild(button('btn-small tt-preview', 'Preview', function () { previewDef(t.def); }));
    a.appendChild(button('btn-small', 'Edit', function () { openEditor(t.id, t.def); }));
    a.appendChild(button('btn-small', 'Copy', function () { var c = JSON.parse(JSON.stringify(t.def)); c.title = c.title + ' (copy)'; openEditor(null, c); }));
    if (!t.virtual && !t.builtin) a.appendChild(button('btn-small btn-ghost', 'Delete', function () { // a ready-made one's "Undo all edits" is in its editor
      if (!confirm('Delete “' + d.title + '”? Results already written stay.')) return;
      api('deltest', { id: t.id }).then(function () { return load(true); }).then(rerender);
    }));
    return row;
  }
  /* which units start open: the one with today's lesson (else the latest lesson taught, else the latest one given);
     a unit the teacher opened or closed stays that way (hw:ttopen-exit / hw:ttopen-test) */
  function openState(K) { try { return JSON.parse(localStorage.getItem('hw:ttopen-' + K) || '{}') || {}; } catch (e) { return {}; } }
  function saveOpen(K, o) { try { localStorage.setItem('hw:ttopen-' + K, JSON.stringify(o)); } catch (e) {} }
  function curUnit(mine) {
    var tk = HW.DashCal && HW.DashCal.todayKeys ? HW.DashCal.todayKeys() : [], m = tk.length && /^u(\d+)l/.exec(tk[0]);
    if (m) return Number(m[1]);
    var best = 0, bestD = '';
    mine.forEach(function (t) { var lid = lessonOf(t.def), w = lid && HW.DashCal && HW.DashCal.lessonWhen ? HW.DashCal.lessonWhen(lid) : null; if (w && w.k === 'past' && w.date > bestD) { bestD = w.date; best = unitOf(t.def); } });
    if (best) return best;
    var s = (TS.sessions || [])[0], hit = s && mine.filter(function (t) { return t.id === s.test; })[0];
    return hit ? unitOf(hit.def) : 1;
  }
  function renderHome(body) {
    var K = TS.kind, mine = allTests().filter(function (t) { return ((t.def && t.def.kind) === 'exit' ? 'exit' : 'test') === K; });
    var top = el('div', 'tt-top');
    top.appendChild(el('div', 'tt-intro', '<h2 class="tt-h">' + (K === 'exit' ? 'Exit slips' : 'Tests') + '</h2><p class="small muted">Launch one and it pops up, full screen, on every signed-in student’s screen in <b>' + esc(klassLabel()) + '</b>. Leaving the window ends a student’s ' + kindWord(K) + '; you can unlock it.</p>'));
    var acts = el('div', 'tt-acts'), list = el('div', 'tt-units');
    var allBtn = button('btn-small btn-ghost tt-expand', '', function () { var o = openState(K), shut = units.some(function (u) { return isOpen(u); }); units.forEach(function (u) { o[u] = !shut; }); saveOpen(K, o); rerender(); });
    acts.appendChild(allBtn);
    acts.appendChild(K === 'exit' ? button('btn-small tt-new-exit', '+ New exit slip', function () { openEditor(null, { kind: 'exit', minutes: 10 }); })
      : button('btn-small tt-new-test', '+ New test', function () { openEditor(null, { kind: 'test', minutes: 60 }); }));
    top.appendChild(acts); body.appendChild(top);
    if (!mine.length) body.appendChild(el('div', 'panel muted', K === 'exit' ? 'No exit slips yet. Make one from a lesson’s practice questions.' : 'No tests yet. Make one from the practice questions.'));
    // organised by unit (exit slips in lesson order; tests: the ready-made unit test first, then the newest)
    var byUnit = {}; mine.forEach(function (t) { var u = unitOf(t.def); (byUnit[u] = byUnit[u] || []).push(t); });
    var units = Object.keys(byUnit).map(Number).sort(function (a, b) { return (a || 99) - (b || 99); });
    var saved = openState(K), cur = curUnit(mine);
    function isOpen(u) { return u in saved ? !!saved[u] : u === cur || units.length === 1; }
    allBtn.textContent = units.some(isOpen) ? 'Collapse all' : 'Expand all';
    if (K === 'test') { // a few tests per unit at most: one list, each row in its unit's colours
      allBtn.remove();
      var one = el('section', 'tt-unit tt-flat'), rows1 = el('div', 'tt-list');
      units.forEach(function (u) {
        byUnit[u].sort(function (a, b) { return (b.builtin ? 1 : 0) - (a.builtin ? 1 : 0) || String(a.builtin || '').length - String(b.builtin || '').length || b.updated - a.updated; }).forEach(function (t) { var r = testCard(t); if (u && HW.unitStyle) r.setAttribute('style', HW.unitStyle(u)); rows1.appendChild(r); });
      });
      one.appendChild(rows1); list.appendChild(one); units = [];
    }
    units.forEach(function (u) {
      var cat = HW.CATALOG.filter(function (c) { return c.unit === u; })[0], ts = byUnit[u];
      ts.sort(K === 'exit' ? function (a, b) { return lessonRank(a.def) - lessonRank(b.def) || String(a.def.title).localeCompare(String(b.def.title), undefined, { numeric: true }); } : function (a, b) { return (b.builtin ? 1 : 0) - (a.builtin ? 1 : 0) || b.updated - a.updated; });
      var nGiven = ts.filter(function (t) { return givenOf(t).length; }).length, open = isOpen(u);
      var sec = el('section', 'tt-unit' + (open ? '' : ' closed') + (u === cur && K === 'exit' ? ' is-cur' : '')); if (cat && HW.unitStyle) sec.setAttribute('style', HW.unitStyle(u));
      var segs = K === 'exit' ? '<span class="tt-segs" aria-hidden="true">' + ts.map(function (t) { var w = HW.DashCal && HW.DashCal.lessonWhen ? HW.DashCal.lessonWhen(lessonOf(t.def)) : null; return '<i class="' + (givenOf(t).length ? 'full' : w && w.k === 'today' ? 'is-today' : '') + '"></i>'; }).join('') + '</span>' : '';
      var h = el('h3', 'tt-unit-h', '<span class="tt-unum">' + (cat ? u : '·') + '</span><span class="tt-uname"><b>' + (cat ? esc(cat.title) : 'Other') + '</b><span class="tt-ucount">' + ts.length + ' ' + kindWord(K, ts.length !== 1) + (nGiven ? ' · ' + nGiven + ' given' : '') + '</span></span>' + segs + '<svg class="tt-chev" viewBox="0 0 20 20" aria-hidden="true"><path d="M5 8l5 5 5-5" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"/></svg>');
      h.tabIndex = 0; h.setAttribute('role', 'button'); h.setAttribute('aria-expanded', open ? 'true' : 'false');
      function toggle() { var o = openState(K), now = sec.classList.toggle('closed'); o[u] = !now; saveOpen(K, o); h.setAttribute('aria-expanded', now ? 'false' : 'true'); allBtn.textContent = body.querySelector('.tt-unit:not(.closed)') ? 'Collapse all' : 'Expand all'; }
      h.addEventListener('click', toggle); h.addEventListener('keydown', function (e) { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); toggle(); } });
      sec.appendChild(h);
      var rows = el('div', 'tt-list'); ts.forEach(function (t) { rows.appendChild(testCard(t)); });
      sec.appendChild(rows); list.appendChild(sec);
    });
    body.appendChild(list);
    // past launches of this kind
    var past = (TS.sessions || []).filter(function (s) { return (s.kind === 'exit' ? 'exit' : 'test') === K; });
    var ps = el('div', 'panel tt-past'); ps.appendChild(el('h3', '', 'Past ' + kindWord(K, true) + ' in ' + esc(klassLabel())));
    if (!past.length) ps.appendChild(el('p', 'small muted', 'None yet.'));
    else {
      var t = el('table', 'tbl'); t.innerHTML = '<thead><tr><th>Launched</th><th>Title</th><th>Written</th><th>Results</th><th></th></tr></thead>';
      var tb = el('tbody'), showN = TS.pastAll ? past.length : 8;
      past.slice(0, showN).forEach(function (s) {
        var tr = el('tr'); tr.innerHTML = '<td class="nowrap">' + new Date(s.launched).toLocaleString([], { month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' }) + '</td><td>' + (s.student ? oneChip(s) + ' <b>' + esc(s.student) + '</b> · ' : '') + esc(s.title) + '</td><td>' + s.results + '</td><td>' + (s.released ? '<span class="tag good">Released</span>' : '<span class="tag">Not released</span>') + '</td><td class="c-act"></td>';
        tr.lastChild.appendChild(button('btn-small', 'Results', function () { openResults(s.id); }));
        tb.appendChild(tr);
      });
      t.appendChild(tb); var w = el('div', 'tbl-wrap'); w.appendChild(t); ps.appendChild(w);
      if (past.length > showN) ps.appendChild(button('btn-small btn-ghost', 'Show all ' + past.length, function () { TS.pastAll = true; rerender(); }));
    }
    body.appendChild(ps);
  }
  /* a ready-made test that isn't in the Tests sheet yet is saved there (under its own id) before it is launched */
  function ensureSaved(t) {
    if (!t.virtual || (HW.DashDemo && cls() === HW.DashDemo.CODE)) return Promise.resolve({ ok: true });
    return api('savetest', { id: t.id, def: JSON.stringify(t.def) });
  }
  TS.launchTest = function (t, ask) { return doLaunch(t, ask); };
  function doLaunch(t, ask) {
    if (TS.who) TS.who = '';
    if (liveHere()) { alert('A test is already live in this class.'); return; }
    if (!confirm(ask || 'Launch “' + t.def.title + '” for ' + klassLabel() + ' now?\n\nIt pops up on every signed-in student’s screen within about 10 seconds.')) return;
    return ensureSaved(t).then(function (d) {
      if (!d.ok) { alert('Couldn’t save it before launching: ' + d.error); return { ok: true }; }
      return api('launch', { 'class': cls(), test: t.id });
    }).then(function (d) {
      if (!d.ok) { alert(d.error === 'live' ? 'A test is already live in this class.' : 'Couldn’t launch: ' + d.error); }
      return load(true);
    }).then(function () { TS.live = null; rerender(); });
  }

  /* ================= editor ================= */
  function openEditor(id, def) {
    def = def || {};
    TS.edit = { id: id, unit: def.unit || 0, title: def.title || '', kind: def.kind || TS.kind || 'test', minutes: def.minutes || (def.kind === 'exit' ? 10 : 60), timing: TC.timing(def), calc: def.calc !== false, shuffle: !!def.shuffle, levels: def.levels !== false, items: (def.items || []).slice() };
    TS.view = 'edit'; rerender();
  }
  var typeCache = {};
  function inputType(lesson, it) { var k = lesson.id + ':' + it.id; if (!(k in typeCache)) typeCache[k] = TC.inputType(lesson, it); return typeCache[k]; }
  function sample(lesson, it) {
    try { var inst = HW.makeInstance(lesson, it, 12345, 678); return (inst.stem ? '<div class="tt-stem">' + HW.tex(inst.stem) + '</div>' : '') + HW.tex(inst.prompt); } catch (e) { return '<span class="muted">(can’t preview)</span>'; }
  }
  function renderEditor(body) {
    var E = TS.edit;
    var head = el('div', 'tt-top');
    head.appendChild(el('h2', 'tt-h', (E.id ? 'Edit ' : 'New ') + (E.kind === 'exit' ? 'exit slip' : 'test')));
    var acts = el('div', 'tt-acts');
    acts.appendChild(button('btn-ghost btn-small', 'Cancel', function () { TS.view = 'home'; rerender(); }));
    var orig = E.id && /^B-(.+)$/.exec(E.id), edited = orig && HW.lessons[orig[1]] && (TS.tests || []).some(function (x) { return x.id === E.id; });
    if (edited) acts.appendChild(button('btn-ghost btn-small tt-undo', 'Undo all edits', function () {
      if (!confirm('Go back to the original “' + (HW.DashTests.builtin(orig[1]) || { def: { title: E.title } }).def.title + '”? All your edits to it are lost; results already written stay.')) return;
      api('deltest', { id: E.id }).then(function (d) { if (d && d.ok === false) { alert('Couldn’t undo the edits: ' + d.error); return; } TS.view = 'home'; return load(true).then(rerender); });
    }));
    acts.appendChild(button('btn-small tt-preview', 'Preview', function () { if (!E.items.length) { alert('Pick at least one question first.'); return; } previewDef({ title: E.title.trim() || 'Untitled', kind: E.kind, minutes: E.minutes, timing: E.timing, calc: E.calc, shuffle: E.shuffle, levels: E.levels, items: E.items }); }));
    var save = button('btn-primary btn-small', 'Save', function () {
      if (!E.title.trim()) { alert('Give it a title.'); return; }
      if (!E.items.length) { alert('Pick at least one question.'); return; }
      save.disabled = true;
      api('savetest', { id: E.id || '', def: JSON.stringify({ title: E.title.trim(), kind: E.kind, unit: E.unit || 0, minutes: E.minutes, timing: E.timing, calc: E.calc, shuffle: E.shuffle, levels: E.levels, items: E.items }) }).then(function (d) {
        if (!d.ok) { alert('Couldn’t save: ' + d.error); save.disabled = false; return; }
        TS.view = 'home'; if (E.kind !== TS.kind) goTab(E.kind); return load(true).then(rerender);
      });
    });
    acts.appendChild(save); head.appendChild(acts); body.appendChild(head);
    // settings
    var p = el('div', 'panel tt-settings');
    var title = el('input', 'field'); title.placeholder = 'Title, e.g. Exit slip 1.3 or Unit 1 Test'; title.value = E.title; title.addEventListener('input', function () { E.title = title.value; });
    p.appendChild(el('label', 'tt-lbl', 'Title')); p.appendChild(title);
    var row = el('div', 'tt-row');
    var kind = el('div', 'seg'); [['exit', 'Exit slip (yellow)'], ['test', 'Test (orange)']].forEach(function (k) { var b = button(E.kind === k[0] ? 'on' : '', k[1], function () { E.kind = k[0]; goTab(k[0]); }); b.className = E.kind === k[0] ? 'on' : ''; kind.appendChild(b); });
    row.appendChild(kind);
    // when it ends: at the end of the class period (the default), after a set time, or never
    var tsel = el('select', 'field tt-timing'); [['period', 'Ends at the end of class'], ['minutes', 'Time limit'], ['none', 'No time limit']].forEach(function (o) { var x = el('option', '', o[1]); x.value = o[0]; if (E.timing === o[0]) x.selected = true; tsel.appendChild(x); });
    tsel.title = 'Ends at the end of class: it closes when this class’s period ends on the bell schedule (Settings → Class times). Launched outside class time, it has no time limit.';
    var mins = el('input', 'field tt-mins'); mins.type = 'number'; mins.min = 1; mins.max = 240; mins.value = E.minutes; mins.addEventListener('input', function () { E.minutes = Math.max(1, Math.round(Number(mins.value) || 0)); });
    var ml = el('label', 'tt-inline tt-timing-l', ''); ml.appendChild(tsel);
    var mw = el('span', 'tt-mins-w'); mw.appendChild(mins); mw.appendChild(document.createTextNode(' min')); ml.appendChild(mw);
    mw.hidden = E.timing !== 'minutes'; tsel.addEventListener('change', function () { E.timing = tsel.value; mw.hidden = E.timing !== 'minutes'; });
    row.appendChild(ml);
    function check(lbl, key, tip) { var l = el('label', 'tt-inline'), c = el('input'); c.type = 'checkbox'; c.checked = !!E[key]; c.addEventListener('change', function () { E[key] = c.checked; }); l.appendChild(c); l.appendChild(document.createTextNode(' ' + lbl)); if (tip) l.title = tip; return l; }
    row.appendChild(check('Calculator allowed', 'calc', 'Shows the on-screen TI-30XIIS on the test. Untick for a no-calculator test.'));
    row.appendChild(check('Shuffle question order', 'shuffle', 'Every student gets the questions in a different order (their numbers are always their own).'));
    row.appendChild(check('Show outcome and level on each question', 'levels'));
    p.appendChild(row); body.appendChild(p);
    // picker + chosen
    var grid = el('div', 'tt-edit-grid'), left = el('div', 'panel tt-picker'), right = el('div', 'panel tt-chosen');
    grid.appendChild(left); grid.appendChild(right); body.appendChild(grid);
    drawPicker(left, right); drawChosen(right, left);
  }
  function chosenIndex(l, i) { var E = TS.edit; for (var k = 0; k < E.items.length; k++) if (E.items[k].l === l && E.items[k].i === i) return k; return -1; }
  function drawPicker(left, right) {
    var P = TS.pick; left.innerHTML = '';
    left.appendChild(el('h3', '', 'Pick questions'));
    var bar = el('div', 'tt-row');
    var us = el('select', 'field tt-sel'); HW.CATALOG.forEach(function (u) { if (!u.lessons.some(function (c) { return HW.lessons[c.id]; })) return; var o = el('option', '', 'Unit ' + u.unit + ' · ' + esc(u.title)); o.value = u.unit; if (u.unit === P.unit) o.selected = true; us.appendChild(o); });
    us.addEventListener('change', function () { P.unit = Number(us.value); P.lesson = null; drawPicker(left, right); });
    var unit = HW.CATALOG.filter(function (u) { return u.unit === P.unit; })[0] || HW.CATALOG[0];
    var lessons = unit.lessons.filter(function (c) { return HW.lessons[c.id]; });
    if (!P.lesson || !lessons.some(function (c) { return c.id === P.lesson; })) P.lesson = lessons.length ? lessons[0].id : null;
    var lsel = el('select', 'field tt-sel'); lessons.forEach(function (c) { var o = el('option', '', 'Lesson ' + esc(c.num) + ' · ' + esc(c.title)); o.value = c.id; if (c.id === P.lesson) o.selected = true; lsel.appendChild(o); });
    lsel.addEventListener('change', function () { P.lesson = lsel.value; drawPicker(left, right); });
    var part = el('div', 'seg'); [['all', 'All'], ['req', 'Assignment'], ['extra', 'Extra practice']].forEach(function (x) { var b = button('', x[1], function () { P.part = x[0]; drawPicker(left, right); }); b.className = P.part === x[0] ? 'on' : ''; part.appendChild(b); });
    bar.appendChild(us); bar.appendChild(lsel); bar.appendChild(part); left.appendChild(bar);
    var lesson = HW.lessons[P.lesson]; if (!lesson) return;
    var list = el('div', 'tt-parts');
    lesson.items.forEach(function (it) {
      if (P.part === 'req' && it.extra) return; if (P.part === 'extra' && !it.extra) return;
      var type = inputType(lesson, it), no = TC.NO_TEST[type], on = chosenIndex(lesson.id, it.id) >= 0;
      var r = el('div', 'tt-part' + (on ? ' on' : '') + (no ? ' no' : ''));
      var cb = el('input'); cb.type = 'checkbox'; cb.checked = on; cb.disabled = !!no;
      cb.addEventListener('change', function () { var k = chosenIndex(lesson.id, it.id); if (cb.checked && k < 0) TS.edit.items.push({ l: lesson.id, i: it.id }); if (!cb.checked && k >= 0) TS.edit.items.splice(k, 1); r.classList.toggle('on', cb.checked); drawChosen(right, left); });
      var meta = el('div', 'tt-part-meta', '<b>' + esc(it.label) + '</b> <span class="tt-out">' + esc(it.outcome) + '</span> <span class="lvl lvl-' + it.level + '">' + LVN[it.level] + '</span>' + (no ? ' <span class="tag">step-by-step input: not for tests</span>' : ''));
      var lab = el('label', 'tt-part-head'); lab.appendChild(cb); lab.appendChild(meta); r.appendChild(lab);
      r.appendChild(el('div', 'tt-part-q', sample(lesson, it)));
      list.appendChild(r);
    });
    left.appendChild(list);
    left.appendChild(el('p', 'small muted', 'The preview shows one version; each student gets their own numbers.'));
  }
  function drawChosen(right, left) {
    var E = TS.edit; right.innerHTML = '';
    right.appendChild(el('h3', '', 'In this ' + (E.kind === 'exit' ? 'exit slip' : 'test') + ' (' + E.items.length + ')'));
    var by = {}; E.items.forEach(function (x) { var it = HW.lessons[x.l] && HW.lessons[x.l].byId[x.i]; if (!it) return; var k = it.outcome; by[k] = by[k] || {}; by[k][it.level] = (by[k][it.level] || 0) + 1; });
    if (E.items.length) right.appendChild(el('div', 'small muted tt-mix', Object.keys(by).map(function (o) { return '<b>' + esc(o) + '</b> ' + HW.LEVELS.filter(function (lv) { return by[o][lv]; }).map(function (lv) { return by[o][lv] + ' ' + lv; }).join(', '); }).join(' · ')));
    var ol = el('ol', 'tt-chosen-list');
    E.items.forEach(function (x, i) {
      var lesson = HW.lessons[x.l], it = lesson && lesson.byId[x.i];
      var li = el('li', '', it ? '<span><b>L' + esc(lesson.num) + ' ' + esc(it.label) + '</b> <span class="lvl lvl-' + it.level + '">' + it.level + '</span> <span class="tt-out">' + esc(it.outcome) + '</span></span>' : '<span class="muted">' + esc(x.l + ' ' + x.i) + ' (missing)</span>');
      var a = el('span', 'tt-mv');
      a.appendChild(button('btn-ghost btn-xs', '↑', function () { if (i) { E.items.splice(i - 1, 0, E.items.splice(i, 1)[0]); drawChosen(right, left); } }));
      a.appendChild(button('btn-ghost btn-xs', '↓', function () { if (i < E.items.length - 1) { E.items.splice(i + 1, 0, E.items.splice(i, 1)[0]); drawChosen(right, left); } }));
      a.appendChild(button('btn-ghost btn-xs', '✕', function () { E.items.splice(i, 1); drawChosen(right, left); drawPicker(left, right); }));
      li.appendChild(a); ol.appendChild(li);
    });
    right.appendChild(ol);
    if (!E.items.length) right.appendChild(el('p', 'small muted', 'Tick questions on the left. Each part is one question on the test.'));
  }

  /* ================= live monitor ================= */
  function pollLive() {
    if ((st.tab !== 'tests' && st.tab !== 'exits') || TS.view === 'edit' || document.visibilityState !== 'visible') return;
    if (!liveHere() && TS.view !== 'live') return;
    var who = TS.who || '', lk = liveKey(who);
    api('tlive', { 'class': cls(), who: who }).then(function (d) {
      if (!d.ok || (TS.who || '') !== who) return;
      if (!d.live) { if (liveHere()) { delete TS.liveAll[lk]; load(true).then(rerender); } return; }
      TS.liveAll[lk] = d.live; TS.live = d; if ((st.tab === 'tests' || st.tab === 'exits') && TS.view !== 'edit' && TS.view !== 'results') rerender();
    }).catch(function () {});
  }
  setInterval(pollLive, 5000);
  var gradeCache = {}, hashCache = {}, codeCache = {};
  function qhashOf(name, sid, x) { var k = name + '|' + sid + '|' + x.key; if (!(k in hashCache)) { try { hashCache[k] = TC.qhash(TC.instance(TC.skey(cls(), name), sid, x.lesson, x.it)); } catch (e) { hashCache[k] = ''; } } return hashCache[k]; }
  function gradeOne(name, sid, x, ans) {
    var k = name + '|' + sid + '|' + x.key + '|' + JSON.stringify(ans && ans.r); if (k in gradeCache) return gradeCache[k];
    var m = 'b', code = ''; if (ans && ans.r != null) { try { var inst = TC.instance(TC.skey(cls(), name), sid, x.lesson, x.it), g = TC.grade(inst, ans.r); m = g.m; code = g.code || ''; } catch (e) { m = 'w'; code = 'unreadable'; } }
    codeCache[name + '|' + sid + '|' + x.key] = code;
    return (gradeCache[k] = m);
  }
  function pageNum(def, order, cur) { try { var pg = TC.pages(def, order)[cur || 0]; return pg ? pg.num : String((cur || 0) + 1); } catch (e) { return String((cur || 0) + 1); } }
  function statusOf(rec, now) {
    if (!rec) return { k: 'none', t: 'Not started' };
    if (rec.st === 'writing') return now - rec.at > 45000 ? { k: 'quiet', t: 'Writing — no signal for ' + Math.round((now - rec.at) / 1000) + ' s' } : { k: 'writing', t: 'Writing' };
    if (rec.st === 'left') return { k: 'left', t: 'Locked: ' + (rec.why || 'left the test') };
    return { k: 'done', t: { submitted: 'Submitted', time: 'Out of time', ended: 'Ended', forced: 'Submitted by you' }[rec.st] || rec.st };
  }
  function renderLive(body) {
    var live = liveHere();
    if (!TS.live || !TS.live.live || TS.live.live.id !== live.id) { body.appendChild(el('div', 'loading', 'Loading the live test…')); TS.view = 'live'; pollLive(); return; }
    TS.view = 'live';
    var d = TS.live, def = d.def || {}, items = TC.items(def), now = d.now || Date.now(), names = d.names.slice().sort(function (a, b) { return a.localeCompare(b); });
    var counts = { none: 0, writing: 0, quiet: 0, left: 0, unl: 0, done: 0 }, unl = live.unlock || {};
    // unlocked (or reopened) but the student hasn't pressed Continue yet: the ledger has a newer unlock than their device used
    var rows = names.map(function (n) {
      var rec = d.recs[n], s = statusOf(rec, now);
      if (TS.sending[n]) s = { k: 'unl', t: 'Unlocking…' };
      else if (rec && rec.st !== 'writing' && (Number(unl[norm(n)]) || 0) > (Number(rec.unlockN) || 0)) s = { k: 'unl', t: (rec.st === 'left' ? 'Unlocked' : 'Reopened') + ': waiting for them to press Continue' };
      counts[s.k]++; return { name: n, rec: rec, s: s };
    });
    var ord = { left: 0, unl: 1, quiet: 2, writing: 3, none: 4, done: 5 };
    if (TS.selFor !== live.id) { TS.sel = {}; TS.selFor = live.id; }
    var lockedNames = rows.filter(function (x) { return x.s.k === 'left'; }).map(function (x) { return x.name; });
    Object.keys(TS.sel).forEach(function (n) { if (lockedNames.indexOf(n) < 0) delete TS.sel[n]; }); // ticked students who are no longer locked
    rows.sort(function (a, b) { return ord[a.s.k] - ord[b.s.k] || a.name.localeCompare(b.name); });
    if (!live.endsAt && d.live && d.live.endsAt) live.endsAt = d.live.endsAt;
    var timed = TC.timing(def) === 'minutes' ? !!def.minutes : TC.timing(def) === 'period' ? !!live.endsAt : false;
    var head = el('div', 'tt-live-head tt-live-' + (def.kind === 'exit' ? 'exit' : 'test'));
    head.innerHTML = '<div>' + (TS.who ? '<button class="btn btn-ghost btn-small tt-back-rt" type="button">← ' + (isMakeup(live, def) ? 'Missed tests' : 'Retests') + '</button> ' + oneChip(live, def) + ' <b>' + esc(TS.who) + '</b> · ' : '') + kindChip(def.kind) + ' <b class="tt-live-title">' + esc(def.title) + '</b> <span class="tag live-tag">LIVE</span><div class="small muted">Launched ' + ago(live.launched) + ' · ' + (function () { var q = TC.pages(def).length; return q + ' question' + (q === 1 ? '' : 's') + (q !== items.length ? ' (' + items.length + ' parts)' : ''); })() + ' · ' + TC.timingText(def, live) + (timed && (live.extra || {})['*'] ? ' + ' + live.extra['*'] + ' min for everyone' : '') + ' · ' + (def.calc ? 'calculator' : 'no calculator') + (live.ending ? ' · <b class="tt-ending">Ending: tests submit at their next check-in (≈10 s)</b>' : '') + '</div></div>';
    var acts = el('div', 'tt-acts');
    if (timed && !TS.who) acts.appendChild(button('btn-small', '+5 min for everyone', function () { ctl('time', '', 5); }));
    if (!TS.who) {
      if (!live.ending) acts.appendChild(button('btn-small', 'End for everyone', function () { if (confirm('End the test for everyone? Every test still open is submitted as it is.')) ctl('end'); }));
      else acts.appendChild(button('btn-small', 'Undo end', function () { ctl('resume'); }));
    }
    acts.appendChild(button('btn-primary btn-small', 'Close and mark', function () {
      if (counts.writing + counts.quiet && !confirm((counts.writing + counts.quiet) + ' student(s) are still writing. Close anyway? What they have so far is kept.')) return;
      var who = TS.who || '';
      closeLive(who, def.kind === 'exit' && !who, true);
    }));
    head.appendChild(acts); body.appendChild(head);
    var bk = head.querySelector('.tt-back-rt'); if (bk) bk.addEventListener('click', function () { var to = isMakeup(live, def) ? 'missed' : 'retests'; TS.who = ''; TS.live = null; st.tab = to; try { localStorage.setItem('hw:ttab', to); } catch (e) {} D.render(); });
    body.appendChild(el('div', 'live-chips tt-chips', '<span class="lchip"><b>' + counts.none + '</b> not started</span><span class="lchip work"><b>' + (counts.writing + counts.quiet) + '</b> writing</span><span class="lchip away"><b>' + counts.left + '</b> locked (left the test)</span>' + (counts.unl ? '<span class="lchip unl"><b>' + counts.unl + '</b> unlocked, waiting for Continue</span>' : '') + '<span class="lchip"><b>' + counts.done + '</b> finished</span>' +
      '<label class="tt-inline small"><input type="checkbox" class="tt-showmarks"' + (TS.showMarks ? ' checked' : '') + '> Show right/wrong as they write</label>'));
    body.querySelector('.tt-showmarks').addEventListener('change', function (e) { TS.showMarks = e.target.checked; rerender(); });
    /* unlock several at once: tick the locked students (or all of them), then one Unlock sends them together */
    var bulkBtn = null, allBox = null;
    function selCount() { return Object.keys(TS.sel).length; }
    function syncBulk() {
      var k = selCount();
      if (bulkBtn) { bulkBtn.disabled = !k; bulkBtn.textContent = k ? 'Unlock ' + k + ' selected' : 'Unlock selected'; }
      if (allBox) { allBox.checked = !!k && k === lockedNames.length; allBox.indeterminate = !!k && k < lockedNames.length; }
    }
    if (lockedNames.length) {
      var bulk = el('div', 'tt-bulk');
      bulk.appendChild(el('span', 'tt-bulk-txt', '<b>' + lockedNames.length + '</b> locked. Tick the ones to let back in, then unlock them together.'));
      bulk.appendChild(button('btn-small btn-ghost', lockedNames.length === 1 ? 'Select the locked student' : 'Select all ' + lockedNames.length + ' locked', function () { lockedNames.forEach(function (n) { TS.sel[n] = 1; }); syncCks(); syncBulk(); }));
      bulkBtn = button('btn-small btn-primary tt-bulk-go', 'Unlock selected', function () {
        var list = lockedNames.filter(function (n) { return TS.sel[n]; }); if (!list.length) return;
        startUnlock(list.map(function (n) { return { name: n, mins: 0 }; }), '');
      });
      bulk.appendChild(bulkBtn); body.appendChild(bulk);
    }
    var t = el('table', 'tbl tt-live');
    t.innerHTML = '<thead><tr><th class="tt-ck">' + (lockedNames.length ? '<input type="checkbox" class="tt-ckall" title="Select every locked student" aria-label="Select every locked student">' : '') + '</th><th>Student</th><th>Status</th><th>Answered</th><th>Questions</th><th>On</th><th>Time left</th><th>Last check-in</th><th></th></tr></thead>';
    allBox = t.querySelector('.tt-ckall');
    if (allBox) allBox.addEventListener('change', function () { if (allBox.checked) lockedNames.forEach(function (n) { TS.sel[n] = 1; }); else TS.sel = {}; syncCks(); syncBulk(); });
    function syncCks() { Array.prototype.forEach.call(t.querySelectorAll('.tt-ckone'), function (c) { c.checked = !!TS.sel[c.dataset.name]; }); }
    var tb = el('tbody');
    rows.forEach(function (x) {
      var rec = x.rec, tr = el('tr', 'tt-st-' + x.s.k), ans = rec ? rec.ans || {} : {}, order = rec && rec.order ? rec.order : items.map(function (y) { return y.key; });
      var byKey = {}; items.forEach(function (y) { byKey[y.key] = y; });
      var pgs = TC.pages(def, order), dots = pgs.map(function (pg, pi) { return '<span class="tt-dgrp" title="Question ' + esc(pg.num) + '">' + pg.parts.map(function (q) { var y = byKey[q.key]; if (!y) return ''; var a = ans[q.key], m = a && a.t ? (TS.showMarks ? gradeOne(x.name, live.id, y, a) : 'a') : 'b'; return '<i class="tt-dot m-' + m + (rec && rec.cur === pi && rec.st === 'writing' ? ' cur' : '') + '" title="' + esc(q.label) + (a && a.t ? ': ' + esc(a.t) : ': not answered') + '"></i>'; }).join('') + '</span>'; }).join('');
      var left = '—';
      var ex = ((Number((live.extra || {})['*']) || 0) + (Number((live.extra || {})[x.name.toLowerCase().replace(/\s+/g, ' ').trim()]) || 0)) * 60000;
      if (rec && timed && TC.timing(def) === 'minutes') left = mmss(def.minutes * 60000 + ex - (rec.used || 0) - (rec.st === 'writing' ? Math.max(0, now - rec.at) : 0));
      else if (timed && TC.timing(def) === 'period' && (!rec || rec.st === 'writing' || rec.st === 'left')) left = mmss(TC.endsAt(def, live) + ex - now);
      tr.innerHTML = '<td class="tt-ck">' + (x.s.k === 'left' ? '<input type="checkbox" class="tt-ckone" aria-label="Select ' + esc(x.name) + '"' + (TS.sel[x.name] ? ' checked' : '') + '>' : '') + '</td><td><b>' + esc(x.name) + '</b></td><td><span class="dot ' + x.s.k + '"></span>' + esc(x.s.t) + (rec && rec.st === 'writing' && !rec.fs ? ' <span class="tag">not full screen</span>' : '') + (rec && rec.leaves ? ' <span class="warnnum" title="Times locked for leaving">' + rec.leaves + '</span>' : '') + '</td>' +
        '<td>' + (rec ? (rec.n || 0) + ' / ' + items.length : '—') + '</td><td class="tt-dots">' + (rec ? dots : '') + '</td><td>' + (rec && rec.st === 'writing' ? 'Q' + esc(pageNum(def, order, rec.cur)) : '—') + '</td><td>' + left + '</td><td>' + (rec ? ago(rec.at) : '—') + '</td><td class="acts"></td>';
      var a = tr.lastChild, ck = tr.querySelector('.tt-ckone');
      if (ck) { ck.dataset.name = x.name; ck.addEventListener('change', function () { if (ck.checked) TS.sel[x.name] = 1; else delete TS.sel[x.name]; syncBulk(); }); }
      function reopen(msg) { startUnlock([{ name: x.name, mins: rec.st === 'time' ? 5 : 0 }], msg); }
      if (x.s.k === 'unl') { tb.appendChild(tr); return; } // on its way: no buttons until the student is back in (or the unlock fails)
      if (rec && rec.st === 'left') a.appendChild(button('btn-small btn-primary', 'Unlock', function () { reopen(''); }));
      if (rec && rec.st !== 'writing' && rec.st !== 'left') a.appendChild(button('btn-small btn-ghost', rec.st === 'time' ? 'Reopen +5 min' : 'Reopen', function () { reopen('Let ' + x.name + ' reopen their test and keep working?' + (rec.st === 'time' ? ' They get 5 more minutes.' : '')); }));
      if (rec && rec.st === 'writing' && x.s.k === 'quiet') a.appendChild(button('btn-small btn-primary', 'Move to another device', function () { reopen(x.name + '’s device has gone quiet. Let them carry on from another device (same answers and numbers)? Their first device stops.'); }));
      if (rec && timed) a.appendChild(button('btn-small btn-ghost', '+5 min', function () { ctl('time', x.name, 5); }));
      if (rec && rec.st === 'writing') a.appendChild(button('btn-small btn-ghost', 'Submit now', function () { if (confirm('Submit ' + x.name + '’s test now?')) ctl('submit', x.name); }));
      tb.appendChild(tr);
    });
    t.appendChild(tb); var w = el('div', 'tbl-wrap'); w.appendChild(t); body.appendChild(w); syncBulk();
    body.appendChild(el('p', 'small muted', 'Refreshes every 5 s. A student who leaves the window, switches tabs or leaves full screen is submitted and locked; <b>Unlock</b> lets them carry on with the same numbers and answers (the time they were locked doesn’t count). To let several back in, tick them and press <b>Unlock selected</b>: they go in one request. An unlocked student shows “waiting for them to press Continue” until they do. Dots: grey = not answered, blue = answered' + (TS.showMarks ? ', green = right, red = wrong, amber = not in the right form' : '') + '.'));
  }
  function ctl(op, name, mins) {
    var who = TS.who || '';
    return tctlTry({ 'class': cls(), op: op, name: name || '', mins: mins || 0, who: who }).then(function (d) { if (!d.ok) alert(d.error); else if (d.live) TS.liveAll[liveKey(who)] = d.live; pollLive(); });
  }
  function pause(ms) { return new Promise(function (res) { setTimeout(res, ms); }); }
  /* a tctl request that tries again by itself: when the ledger is busy (another request holds its lock) or an answer is lost */
  function tctlTry(params, n) {
    n = n || 0;
    return api('tctl', params).then(function (d) {
      if (d && d.error === 'busy' && n < 4) return pause(1200 + Math.random() * 1600).then(function () { return tctlTry(params, n + 1); });
      return d || { ok: false, error: 'no answer from the ledger' };
    }, function (e) {
      if (n < 1) return pause(1000).then(function () { return tctlTry(params, n + 1); });
      return { ok: false, error: 'no answer from the ledger (' + ((e && e.message) || e) + ')' };
    });
  }
  /* Unlocking. Every unlock goes through one queue: one request at a time, and students waiting together in the queue
     (ticked together, or Unlock pressed on several rows in a row) go in the same request. Each shows "Unlocking…" at once. */
  var UQ = [], uBusy = false;
  function startUnlock(list, msg) { // list: [{ name, mins }]
    if (!list.length || (msg && !confirm(msg))) return;
    var live = liveHere(), who = list.length === 1 ? list[0].name + ' would' : 'they would';
    var p0 = live && live.ending ? (confirm('“End for everyone” is on, so ' + who + ' be ended again right away. Turn it off?') ? ctl('resume') : null) : null;
    Promise.resolve(p0).then(function () { queueUnlock(list); });
  }
  function queueUnlock(list) {
    var who = TS.who || '', k = cls();
    list.forEach(function (x) { if (TS.sending[x.name]) return; TS.sending[x.name] = 1; delete TS.sel[x.name]; UQ.push({ name: x.name, mins: Number(x.mins) || 0, who: who, klass: k }); });
    rerender(); flushUnlocks();
  }
  function flushUnlocks() {
    if (uBusy || !UQ.length) return;
    var f = UQ[0], batch = UQ.filter(function (x) { return x.who === f.who && x.klass === f.klass && x.mins === f.mins; });
    UQ = UQ.filter(function (x) { return batch.indexOf(x) < 0; });
    var names = batch.map(function (x) { return x.name; });
    uBusy = true;
    sendUnlock(f.klass, f.who, names, f.mins).then(function (d) {
      uBusy = false;
      names.forEach(function (n) { delete TS.sending[n]; });
      if (d.ok && d.live && f.klass === cls()) TS.liveAll[f.who ? norm(f.klass) + '|' + norm(f.who) : f.klass] = d.live;
      if (!d.ok) alert('Couldn’t unlock ' + names.join(', ') + ': ' + d.error + '. Try again.');
      rerender(); pollLive(); flushUnlocks();
    });
  }
  function sendUnlock(klass, who, names, mins) {
    var base = { 'class': klass, op: 'unlock', mins: mins, who: who };
    if (names.length === 1) return tctlTry(Object.assign({ name: names[0] }, base));
    return tctlTry(Object.assign({ name: '', names: JSON.stringify(names) }, base)).then(function (d) {
      if (d.ok || d.error !== 'no student') return d;
      // a ledger backend from before many-at-once unlocking: the same students, one request each, in turn
      var out = d, bad = [];
      return names.reduce(function (p, n) { return p.then(function () { return tctlTry(Object.assign({ name: n }, base)).then(function (r) { if (r.ok) out = r; else bad.push(n + ' (' + r.error + ')'); }); }); }, Promise.resolve())
        .then(function () { return bad.length ? { ok: false, error: 'these didn’t go through: ' + bad.join(', '), live: out.live } : out; });
    });
  }

  /* ================= results ================= */
  /* close the live test. Exit slips (not retests) are then marked and released to the students right away, so a student
     still on the "Submitted" screen can go straight to how they did; tests wait for the teacher to release them. */
  function closeLive(who, release, show) {
    TS.closing = true;
    return api('tctl', { 'class': cls(), op: 'close', who: who }).then(function (r) {
      delete TS.liveAll[liveKey(who)]; TS.live = null;
      var sid = r && r.closed;
      return (release && sid ? markAndRelease(sid) : Promise.resolve(null)).then(function (R) { return R; }, function (e) { alert('The exit slip closed, but it couldn’t be released automatically (' + (e && e.message || e) + '). Open it and press Release.'); return null; })
        .then(function (R) { return load(true).then(function () { TS.closing = false; if (R) D.flash(document.querySelector('.tab-body') || document.body, 'Exit slip closed, marked and released to students.'); if (show && sid) return openResults(sid); rerender(); }); });
    }, function () { TS.closing = false; });
  }
  function markAndRelease(sid) {
    return api('tresults', { session: sid }).then(function (d) {
      if (!d.ok) throw new Error(d.error);
      var R = computeMarks(d);
      return saveMarks(R).then(function () { return api('release', { session: sid, on: 1 }); }).then(function (x) { if (!x || !x.ok) throw new Error((x && x.error) || 'release failed'); return R; });
    });
  }
  /* exit slips close themselves: once the end time (2 min before the bell) has passed and everyone's time is up, or
     after "End for everyone" once nobody is still writing. Checked every 10 s while the ledger is open, on any tab. */
  function watchExit() {
    if (TS.closing || !TS.tests || TS.klass !== cls() || !st.klass) return;
    var live = TS.liveAll[cls()], now = Date.now();
    if (!live || !live.id || live.kind !== 'exit') return;
    var end = TC.endsAt({ kind: 'exit' }, live), star = (Number((live.extra || {})['*']) || 0) * 60000;
    if (!live.ending && !(end && now > end + star + 15000)) return;
    if (TS.watchAt && now - TS.watchAt < 9000) return; TS.watchAt = now;
    api('tlive', { 'class': cls(), who: '' }).then(function (d) {
      if (!d.ok || !d.live || d.live.id !== live.id || TS.closing) return;
      var def = d.def || {}; if (def.kind !== 'exit') return;
      var t = d.now || Date.now(), ex = d.live.extra || {}, e2 = TC.timing(def) === 'period' ? TC.endsAt(def, d.live) : 0, st2 = (Number(ex['*']) || 0) * 60000;
      var stillWriting = (d.names || []).some(function (n) {
        var r = d.recs[n]; if (!r || r.st !== 'writing') return false;
        if (d.live.ending) return t - (r.at || 0) < 45000; // "End for everyone": wait for it to reach them (a device that's gone quiet doesn't hold it up)
        var own = (Number(ex[norm(n)]) || 0) * 60000; return !e2 || t < e2 + st2 + own + 15000;
      });
      if (stillWriting) return;
      if (!d.live.ending && !(e2 && t > e2 + st2 + 15000)) return;
      closeLive('', true, st.tab === 'exits' || st.tab === 'tests');
    }).catch(function () {});
  }
  setInterval(watchExit, 10000);
  TS.markAndRelease = markAndRelease;
  /* was an exit slip given to this class today (or is one live)? for the header's reminder */
  TS.exitToday = function () {
    var live = TS.liveAll && TS.liveAll[cls()]; if (live && live.id && live.kind === 'exit') return true;
    var d0 = new Date(); d0.setHours(0, 0, 0, 0);
    return (TS.sessions || []).some(function (x) { return x.kind === 'exit' && !x.student && x.launched >= d0.getTime(); });
  };
  TS.loaded = function () { return !!TS.tests && TS.klass === cls(); };
  TS.refresh = function () { if (TS.view === 'edit' || TS.closing) return Promise.resolve(); return load(true); };
  function openResults(sid) {
    TS.view = 'results'; TS.res = null; rerender();
    return api('tresults', { session: sid }).then(function (d) {
      if (!d.ok) { alert(d.error); TS.view = 'home'; rerender(); return; }
      TS.res = d; computeMarks(); rerender();
    });
  }
  function computeMarks(R) {
    R = R || TS.res; var def = R.session.def, items = TC.items(def), isTest = R.session.kind !== 'exit';
    R.items = items; R.labels = TC.labels(def); R.isTest = isTest;
    var byPos = {}; items.forEach(function (x) { byPos[x.pos] = x; });
    R.rows.forEach(function (r) {
      var saved = TC.parseMarks(r.marks), n = (def.items || []).length, auto = '', fin = '';
      r.changed = {}; r.fin = saved.fin;
      for (var pos = 0; pos < n; pos++) {
        var x = byPos[pos], a = x ? r.answers[x.key] : null, m = x ? gradeOne(r.name, R.session.id, x, a) : 'b';
        if (x && a && a.h && a.h !== qhashOf(r.name, R.session.id, x)) r.changed[pos] = 1;
        auto += m; var sv = saved.m.charAt(pos); fin += TC.over(sv) ? sv : m;
      }
      r.auto = auto; r.final = fin;
      // a run of blanks at the end of the student's own order: maybe they ran out of time
      var order = TC.order(def, TC.skey(R.session['class'], r.name), R.session.id), tail = 0, posOf = {};
      items.forEach(function (x) { posOf[x.key] = x.pos; });
      for (var j = order.length - 1; j >= 0 && fin.charAt(posOf[order[j]]) === 'b'; j--) tail++;
      r.tailBlank = tail >= 3 ? tail : 0;
      regrade(r, R);
    });
    return R;
  }
  function regrade(r, R) {
    R = R || TS.res; var def = R.session.def;
    r.sum = TC.summary(def, r.final);
    if (R.isTest) r.g = TC.outcomeGrades(def, TC.packMarks(r.final, r.fin));
    r.dirty = TC.packMarks(r.final, r.fin) !== (r.marks || '');
  }
  function indName(lv) { return LVN[lv] || (lv === 'NM' ? 'Not meeting' : lv); }
  function boxText(b) { return b.total ? TC.fmtPoints(b.earned) + '/' + b.total : '—'; }
  function renderResults(body) {
    var R = TS.res, s = R.session, items = R.items, def = s.def;
    var head = el('div', 'tt-top');
    head.appendChild(el('div', '', '<button class="btn btn-ghost btn-small tt-back">← All ' + (s.kind === 'exit' ? 'exit slips' : 'tests') + '</button><h2 class="tt-h">' + (s.student ? oneChip(s, def) + ' ' + esc(s.student) + ' · ' : '') + kindChip(s.kind) + ' ' + esc(s.title) + '</h2><div class="small muted">Launched ' + new Date(s.launched).toLocaleString() + (s.closed ? ' · closed ' + new Date(s.closed).toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' }) : '') + ' · ' + (s.released ? '<b>Released to students</b>' : 'Not released yet') + '</div>'));
    head.querySelector('.tt-back').addEventListener('click', function () { TS.view = 'home'; TS.res = null; load(true).then(rerender); });
    var acts = el('div', 'tt-acts');
    var dirty = R.rows.some(function (r) { return r.dirty; });
    acts.appendChild(button('btn-small', dirty ? 'Save marks' : 'Marks saved', function () { saveMarks().then(rerender, function () {}); }));
    acts.appendChild(button('btn-small btn-primary', s.released ? 'Hide results from students' : 'Release results to students', function () {
      var on = !s.released;
      if (on && !confirm('Release the results? Each student will see ' + (R.isTest ? 'their indicator on each outcome, their unit grade, ' : 'their score, ') + 'their answers, the correct answers and worked solutions on their home page.')) return;
      saveMarks().then(function () { return api('release', { session: s.id, on: on ? 1 : 0 }); }).then(function (d) { if (d && d.ok) s.released = on ? Date.now() : 0; else alert('Couldn’t change the release.'); rerender(); }, function () {});
    }));
    acts.appendChild(button('btn-small btn-ghost', 'Download CSV', function () { csv(); }));
    head.appendChild(acts); body.appendChild(head);
    var outs = []; items.forEach(function (x) { if (outs.indexOf(x.it.outcome) < 0) outs.push(x.it.outcome); });
    var t = el('table', 'tbl tt-res');
    /* sorting (click a heading; again to flip): name and status A→Z first, numbers highest first; students who didn't
       write stay at the bottom unless sorting by name. The first 3 + outcome columns stay put when scrolling sideways. */
    var SK = TS.resSort && TS.resSort.sid === s.id ? TS.resSort : { sid: s.id, k: 'name', d: 1 }, nStick = 3 + outs.length;
    function th(k, cls, inner, c, title) { var on = SK.k === k; return '<th class="sortable' + (cls ? ' ' + cls : '') + (c != null ? ' tt-stk' + (c === nStick - 1 ? ' tt-stk-last' : '') : '') + (on ? ' is-sorted' : '') + '" data-s="' + esc(k) + '"' + (c != null ? ' data-c="' + c + '"' : '') + (title ? ' title="' + title + '"' : '') + '>' + inner.replace(/(<div class="th-sub">|$)/, (on ? '<span class="sarrow">' + (SK.d > 0 ? '▲' : '▼') + '</span>' : '') + '$1') + '</th>'; }
    var h = '<thead><tr>' + th('name', '', 'Student', 0) + th('status', '', 'Status', 1) + (R.isTest ? th('unit', '', 'Unit grade', 2) + outs.map(function (o, k) { return th('o:' + o, 'tt-oh', esc(o) + '<div class="th-sub">B · P · M boxes</div>', 3 + k); }).join('')
      : th('unit', '', 'Score', 2) + outs.map(function (o, k) { return th('o:' + o, '', esc(o) + '<div class="th-sub">highest right</div>', 3 + k); }).join(''));
    items.forEach(function (x, i) { h += th('q:' + i, 'tt-qh', esc(R.labels[x.key] || '') + '<div class="th-sub">' + x.it.level + '</div>', null, esc(partLabel(x)) + ' · ' + esc(x.it.outcome) + ' ' + x.it.level); });
    t.innerHTML = h + '</tr></thead>';
    var tb = el('tbody'), byName = {}; R.rows.forEach(function (r) { byName[r.name] = r; });
    var names = R.names.slice(); R.rows.forEach(function (r) { if (names.indexOf(r.name) < 0) names.push(r.name); });
    var STT = { submitted: 'Submitted', left: 'Left the test', time: 'Out of time', ended: 'Ended', forced: 'Submitted by you' };
    function sval(r) {
      var k = SK.k;
      if (k === 'status') return STT[r.status] || r.status || '';
      if (k === 'unit') return R.isTest ? r.g.unit : r.sum.score / Math.max(1, r.sum.total);
      if (k.indexOf('o:') === 0) { var o = k.slice(2); if (!R.isTest) return HW.LEVELS.indexOf(r.sum.levels[o]); var g = r.g.outcomes.filter(function (x) { return x.outcome === o; })[0]; return g ? g.pct : -1; }
      if (k.indexOf('q:') === 0) { var x = items[Number(k.slice(2))]; return x ? TC.credit(r.final.charAt(x.pos)) : 0; }
      return r.name;
    }
    if (SK.k === 'name') names.sort(function (a, b) { return SK.d * a.localeCompare(b); });
    else {
      var w0 = names.filter(function (n) { return byName[n]; }), w1 = names.filter(function (n) { return !byName[n]; }).sort(function (a, b) { return a.localeCompare(b); });
      w0.sort(function (a, b) { var va = sval(byName[a]), vb = sval(byName[b]), c = typeof va === 'string' ? String(va).localeCompare(String(vb)) : va - vb; return SK.d * c || a.localeCompare(b); });
      names = w0.concat(w1);
    }
    var credit = items.map(function () { return 0; }), wrote = 0; R.rowIndex = {}; names.forEach(function (n, k) { R.rowIndex[n] = k + 1; });
    names.forEach(function (n) {
      var r = byName[n], tr = el('tr');
      if (!r) { tr.innerHTML = '<td class="tt-stk" data-c="0">' + esc(n) + '</td><td class="muted tt-stk" data-c="1">Didn’t write</td><td colspan="' + (1 + outs.length + items.length) + '"></td>'; tb.appendChild(tr); return; }
      wrote++;
      var stt = STT[r.status] || r.status;
      var html = '<td class="tt-stk" data-c="0"><b>' + esc(n) + '</b></td><td class="tt-stk" data-c="1">' + esc(stt) + (r.leaves ? ' <span class="warnnum" title="Times locked for leaving">' + r.leaves + '</span>' : '') + (r.tailBlank ? ' <span class="tag warn" title="The last ' + r.tailBlank + ' parts in their order are blank">Ran out of time?</span>' : '') + '</td>';
      if (R.isTest) html += '<td class="tt-unitg tt-stk" data-c="2"><b>' + r.g.unit + '%</b><div class="small muted">' + TC.fmtPoints(r.g.points) + ' / ' + r.g.total + ' points</div></td>';
      else html += '<td class="tt-stk" data-c="2"><b>' + r.sum.score + '</b> / ' + r.sum.total + ' <span class="muted small">' + Math.round(100 * r.sum.score / Math.max(1, r.sum.total)) + '%</span></td>';
      tr.innerHTML = html;
      outs.forEach(function (o, k) {
        var td = el('td', 'tt-ocell tt-stk' + (3 + k === nStick - 1 ? ' tt-stk-last' : '')); td.dataset.c = 3 + k;
        if (!R.isTest) { var lv = r.sum.levels[o], nt = r.sum.notes && r.sum.notes[o]; td.innerHTML = (lv ? '<span class="lvl lvl-' + lv + '">' + LVN[lv] + '</span>' : '<span class="muted small">—</span>') + (nt ? ' <span class="tt-flag" title="' + esc(nt) + '">⚑ Check</span>' : ''); tr.appendChild(td); return; }
        var g = r.g.outcomes.filter(function (x) { return x.outcome === o; })[0], bx = g.boxes;
        td.innerHTML = '<div class="tt-oline"><span class="lvl lvl-' + g.ind + '">' + indName(g.ind) + '</span> <b>' + g.pct + '</b>' + (g.note && !g.set ? ' <span class="tt-flag" title="' + esc(g.note) + '">⚑ Check</span>' : '') + (g.set ? ' <span class="tag" title="You set this. The rule says ' + g.auto + ' ' + g.autoPct + '">set</span>' : '') + '</div>' +
          '<div class="small muted">B ' + boxText(bx.B) + ' · P ' + boxText(bx.P) + ' · M ' + boxText(bx.M) + (g.mcHalved ? ' <span title="Mastery multiple choice counted half: less than half of the box’s other points">(MC ½)</span>' : '') + '</div>' +
          (g.unitPct > g.pct ? '<div class="small tt-lift" title="This test has no Mastery questions for ' + esc(o) + ', so for the unit grade the Mastery box takes the Progressing box’s score. The outcome’s own indicator stays ' + esc(indName(g.ind)) + '.">Unit grade uses ' + g.unitPct + '</div>' : '');
        var sel = el('select', 'tt-osel'); sel.title = 'Set the final indicator for ' + o;
        sel.appendChild(new Option('Rule: ' + g.auto + ' ' + g.autoPct, ''));
        TC.LADDER.slice().reverse().forEach(function (lv) { sel.appendChild(new Option(indName(lv) + ' (' + TC.midPct(lv) + ')', lv)); });
        sel.value = r.fin[o] || '';
        sel.addEventListener('change', function () { if (sel.value) r.fin[o] = sel.value; else delete r.fin[o]; regrade(r); rerender(); });
        td.appendChild(sel); tr.appendChild(td);
      });
      items.forEach(function (x, i) {
        var m = r.final.charAt(x.pos); credit[i] += TC.credit(m);
        var td = el('td', 'tt-m m-' + m + (TC.over(m) ? ' over' : '') + (r.changed[x.pos] ? ' chg' : ''), (TC.SYMBOL[m] || '?') + (r.changed[x.pos] ? '!' : ''));
        td.title = TC.MARK_NAMES[m] + (r.changed[x.pos] ? ' — this question has changed since the student answered it: check it' : '') + ' — click to see the answer and change the mark';
        td.dataset.i = i; td.addEventListener('click', function () { detail(r, i); });
        tr.appendChild(td);
      });
      tb.appendChild(tr);
    });
    var fr = el('tr', 'tt-foot'); fr.innerHTML = '<td colspan="' + (3 + outs.length) + '" class="small muted tt-stk tt-stk-last" data-c="0">Average credit (of ' + wrote + ' who wrote)</td>' + items.map(function (x, i) { return '<td class="small">' + (wrote ? Math.round(100 * credit[i] / wrote) + '%' : '—') + '</td>'; }).join('');
    tb.appendChild(fr);
    t.appendChild(tb); var w = el('div', 'tbl-wrap tt-res-wrap'); w.appendChild(t); body.appendChild(w);
    t.querySelectorAll('th.sortable').forEach(function (h) {
      h.tabIndex = 0;
      function go() { var k = h.dataset.s; TS.resSort = { sid: s.id, k: k, d: SK.k === k ? -SK.d : (k === 'name' || k === 'status' ? 1 : -1) }; var x = w.scrollLeft; rerender(); var w2 = document.querySelector('.tt-res-wrap'); if (w2) w2.scrollLeft = x; }
      h.addEventListener('click', go); h.addEventListener('keydown', function (e) { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); go(); } });
    });
    stick(t); requestAnimationFrame(function () { stick(t); });
    body.appendChild(el('p', 'small muted', R.isTest
      ? '✓ right · ⅔ a small recognized mistake, or the right value in the wrong form · ⅓ a bigger but reasonable mistake · ✗ wrong · – blank. Each outcome: Beginning, Progressing and Mastery box points; a box is secure at ¾ and partial at ½; the indicator and percent follow your grading rule. <b>⚑ Check</b> = a harder box done well over a hole in an easier one. Pick an indicator to set it yourself. Click a mark to see the answer and change its credit.'
      : '✓ right · ⅔ / ⅓ partly right · ✗ wrong · – blank. Exit slips: the score counts right answers, and each outcome shows the hardest level answered correctly. Click a mark to see the answer and change it.'));
    R.order = names.filter(function (n) { return byName[n]; }).map(function (n) { return byName[n]; }); // students who wrote, in table order (for the pop-up's arrows)
  }
  /* the frozen columns: each one's left edge is the width of the columns before it (measured from the header) */
  function stick(t) {
    if (!t || !t.isConnected) return;
    var cells = t.querySelectorAll('.tt-stk'), x0, lefts = [];
    cells.forEach(function (c) { c.style.left = ''; }); x0 = t.getBoundingClientRect().left;
    t.querySelectorAll('thead th.tt-stk').forEach(function (h) { lefts[Number(h.dataset.c)] = Math.round(h.getBoundingClientRect().left - x0); });
    cells.forEach(function (c) { var v = lefts[Number(c.dataset.c)]; if (v != null) c.style.left = v + 'px'; });
  }
  root.addEventListener('resize', function () { stick(document.querySelector('.tt-res')); });
  /* one student's answer to one question, in a pop-up: the question with their numbers, their answer as they wrote it
     (typeset math, or the graph / number line they drew), the correct answer, and buttons to change the mark.
     ← → move between questions, ↑ ↓ between students, Esc closes. */
  function detail(r, i) {
    var R = TS.res; if (!R) return;
    var x = R.items[i], ov = document.getElementById('tt-detail');
    if (!ov) {
      ov = el('div', 'tt-dmodal'); ov.id = 'tt-detail'; ov.setAttribute('role', 'dialog'); ov.setAttribute('aria-modal', 'true');
      ov.addEventListener('click', function (e) { if (e.target === ov) closeDetail(); });
      document.body.appendChild(ov); document.addEventListener('keydown', detailKeys);
    }
    TS.det = { r: r, i: i };
    var inst; try { inst = TC.instance(TC.skey(R.session['class'], r.name), R.session.id, x.lesson, x.it); } catch (e) { inst = null; }
    var a = r.answers[x.key], p = x.pos, m = r.final.charAt(p), am = r.auto.charAt(p), code = codeCache[r.name + '|' + R.session.id + '|' + x.key] || '';
    var ah = '<span class="muted">blank</span>';
    if (a && a.r != null && !TC.blank(a.r)) { try { ah = inst ? HW.answerHtml(inst, a.r) : esc(a.t || ''); } catch (e) { ah = esc(a.t || ''); } if (!ah) ah = esc(a.t || ''); }
    ov.innerHTML = '';
    var box = el('div', 'tt-dbox panel'); ov.appendChild(box);
    var top = el('div', 'tt-dtop');
    top.appendChild(el('h3', '', esc(r.name) + ' · Question ' + esc(R.labels[x.key] || '') + ' <span class="muted small">(' + esc(partLabel(x)) + ' · ' + esc(x.it.outcome) + ' ' + x.it.level + ')</span>'));
    var nav = el('div', 'tt-dnav'), ri = R.order.indexOf(r);
    function navB(txt, title, ok, fn) { var b = button('btn-small btn-ghost', txt, fn); b.title = title; b.disabled = !ok; nav.appendChild(b); }
    navB('←', 'Previous question (←)', i > 0, function () { detail(r, i - 1); });
    navB('→', 'Next question (→)', i < R.items.length - 1, function () { detail(r, i + 1); });
    navB('↑', 'Previous student (↑)', ri > 0, function () { detail(R.order[ri - 1], i); });
    navB('↓', 'Next student (↓)', ri >= 0 && ri < R.order.length - 1, function () { detail(R.order[ri + 1], i); });
    var cl = button('btn-small btn-ghost tt-dclose', '×', closeDetail); cl.title = 'Close (Esc)'; cl.setAttribute('aria-label', 'Close'); nav.appendChild(cl);
    top.appendChild(nav); box.appendChild(top);
    if (inst) { if (inst.stem) box.appendChild(el('div', 'qstem', HW.tex(inst.stem))); box.appendChild(el('div', 'qprompt', HW.tex(inst.prompt))); }
    var g = el('div', 'tt-dgrid');
    g.appendChild(el('div', 'tt-ans tt-their m-' + m, '<div class="dlabel">Their answer</div><div class="tt-aval">' + ah + '</div>'));
    if (inst) g.appendChild(el('div', 'tt-ans', '<div class="dlabel">Correct answer</div><div class="tt-aval">' + HW.tex(inst.answer) + '</div>'));
    box.appendChild(g);
    box.appendChild(el('div', 'tt-ans', '<div class="dlabel">Mark</div><div><b>' + esc(TC.MARK_NAMES[m] || m) + '</b>' + (am !== m ? ' <span class="muted small">(checker said: ' + esc(TC.MARK_NAMES[am]) + ')</span>' : '') +
      (code && am !== 'c' ? '<div class="small muted">Checker: ' + esc((HW.CODES && HW.CODES[code]) || code) + '</div>' : '') +
      (r.changed[p] ? '<div class="notice warn small">This question has been edited since the test, so the version shown may not be exactly what the student saw. Check the mark.</div>' : '') + '</div>'));
    var acts = el('div', 'tt-acts');
    function setM(v) { r.final = r.final.slice(0, p) + v + r.final.slice(p + 1); regrade(r); rerender(); detail(r, i); }
    [['C', '✓ Right'], ['T', '⅔ Small mistake'], ['O', '⅓ Bigger mistake'], ['W', '✗ Wrong']].forEach(function (b) { var bt = button('btn-small' + (m === b[0] ? ' on' : ''), b[1], function () { setM(b[0]); }); acts.appendChild(bt); });
    acts.appendChild(button('btn-small btn-ghost', 'Use the checker’s mark', function () { setM(am); }));
    box.appendChild(acts);
    HW.texIn && HW.texIn(box);
    document.querySelectorAll('.tt-m.sel').forEach(function (n) { n.classList.remove('sel'); });
    var cell = document.querySelector('.tt-res tbody tr:nth-child(' + (R.rowIndex ? R.rowIndex[r.name] : 0) + ') .tt-m[data-i="' + i + '"]'); if (cell) cell.classList.add('sel');
  }
  function closeDetail() { var ov = document.getElementById('tt-detail'); if (ov) ov.remove(); document.removeEventListener('keydown', detailKeys); TS.det = null; document.querySelectorAll('.tt-m.sel').forEach(function (n) { n.classList.remove('sel'); }); }
  function detailKeys(e) {
    var d = TS.det, R = TS.res; if (!d || !R) return;
    if (e.target && /^(INPUT|SELECT|TEXTAREA)$/.test(e.target.tagName)) return;
    var ri = R.order.indexOf(d.r);
    if (e.key === 'Escape') closeDetail();
    else if (e.key === 'ArrowLeft' && d.i > 0) detail(d.r, d.i - 1);
    else if (e.key === 'ArrowRight' && d.i < R.items.length - 1) detail(d.r, d.i + 1);
    else if (e.key === 'ArrowUp' && ri > 0) detail(R.order[ri - 1], d.i);
    else if (e.key === 'ArrowDown' && ri >= 0 && ri < R.order.length - 1) detail(R.order[ri + 1], d.i);
    else return;
    e.preventDefault();
  }
  function saveMarks(R) {
    R = R || TS.res; var data = {};
    R.rows.forEach(function (r) { data[r.name] = R.isTest ? { m: TC.packMarks(r.final, r.fin), s: r.g.points, t: r.g.total } : { m: TC.packMarks(r.final, r.fin), s: r.sum.score, t: r.sum.total }; });
    return api('setmarks', { session: R.session.id, data: JSON.stringify(data) }).then(function (d) {
      if (!d.ok) { alert('Couldn’t save the marks: ' + d.error + '. Nothing was released.'); throw new Error(d.error); }
      R.rows.forEach(function (r) { r.marks = TC.packMarks(r.final, r.fin); r.dirty = false; });
      if (HW.DashReports) HW.DashReports.cache = {}; // the PowerSchool tab re-marks with these
    });
  }
  function csv() {
    var R = TS.res, items = R.items, outs = []; items.forEach(function (x) { if (outs.indexOf(x.it.outcome) < 0) outs.push(x.it.outcome); });
    var head = ['Student', 'Status'];
    if (R.isTest) { head.push('Unit grade %', 'Points', 'Total'); outs.forEach(function (o) { head.push(o + ' indicator', o + ' %', o + ' rule', o + ' BEG box', o + ' PRG box', o + ' MAS box', o + ' note'); }); }
    else { head.push('Score', 'Total', 'Percent'); outs.forEach(function (o) { head.push(o + ' highest level'); }); }
    var rows = [head.concat(items.map(function (x) { return 'Q' + (R.labels[x.key] || '') + ' ' + partLabel(x) + ' ' + x.it.level; }))];
    var byName = {}; R.rows.forEach(function (r) { byName[r.name] = r; });
    var names = R.names.slice(); R.rows.forEach(function (r) { if (names.indexOf(r.name) < 0) names.push(r.name); }); names.sort(function (a, b) { return a.localeCompare(b); });
    names.forEach(function (n) {
      var r = byName[n]; if (!r) { rows.push([n, 'did not write']); return; }
      var row = [r.name, r.status];
      if (R.isTest) { row.push(r.g.unit, r.g.points, r.g.total); r.g.outcomes.forEach(function (g) { row.push(g.ind, g.pct, g.auto + ' ' + g.autoPct, boxText(g.boxes.B), boxText(g.boxes.P), boxText(g.boxes.M), g.note); }); }
      else { row.push(r.sum.score, r.sum.total, Math.round(100 * r.sum.score / Math.max(1, r.sum.total))); outs.forEach(function (o) { row.push(r.sum.levels[o] || ''); }); }
      rows.push(row.concat(items.map(function (x) { return Math.round(100 * TC.credit(r.final.charAt(x.pos))) / 100; })));
    });
    D.download(R.session.title.replace(/[^\w\- ]+/g, '') + ' results.csv', rows);
  }

  HW.DashTests = TS;
})(window);
