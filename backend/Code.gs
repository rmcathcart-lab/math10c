/* ============================================================
 * Math 10C Practice — teacher ledger (Google Apps Script backend)
 * ------------------------------------------------------------
 * A standalone Apps Script project deployed as a web app (Execute as: me · Who has access: Anyone).
 * It only stores data: the student site and the teacher dashboard are static pages on GitHub Pages.
 *
 * Run setup() once from the editor: it creates the "Math 10C Practice Ledger" spreadsheet and a teacher key,
 * and logs both (View → Logs / Execution log).
 *
 * Sheets (created automatically):
 *   Roster    one row per student: class, name, PIN (salted hash), first/last seen, devices, and from the class list:
 *             PowerSchool student number, pronouns (he | she | they | blank), IPP (Y or blank)
 *   Attempts  one row per answer checked (right, wrong, format nudge, ladder/tree step), tagged in class Y/N
 *   Events    question opened, left the page (new numbers), answer revealed, new version, away
 *   Progress  one row per student per lesson: counts + the lesson state (for resuming on another device)
 *   Days      one row per student per lesson per day: seconds worked (all / in class), answers, right, first try
 *
 * Script properties: SHEET_ID, TEACHER_KEY, SECRET (token signing), CLASSES (list of class codes with a roster),
 *   BLOCKS ({ class: 'A'..'D' }), NOSCHOOL (["2026-10-12", …]), CAL:<class> (the class calendar, see js/calendar.js:
 *   { v, start, items: [[lesson or test key, class-day slot]…], skipped }). Live "who is on right now" lives in the script cache.
 * In class: an answer counts as in class when the student's device stamped it inside the class's block on the bell
 * schedule AND it reached the server inside the block (+5 min for batching). A class with no block = always in class.
 * ============================================================ */

var COLS = {
  Roster: ['class', 'name', 'pin', 'pinSet', 'firstSeen', 'lastSeen', 'devices', 'fails', 'lockUntil', 'num', 'pronouns', 'ipp'],
  Attempts: ['time', 'class', 'name', 'lesson', 'item', 'label', 'outcome', 'level', 'extra', 'practice', 'ver', 'verdict', 'code', 'tryNo', 'answer', 'prompt', 'inClass', 'device'],
  Events: ['time', 'class', 'name', 'lesson', 'item', 'type', 'secs', 'inClass'],
  Progress: ['key', 'class', 'name', 'lesson', 'reqDone', 'req', 'reqFirst', 'extraDone', 'extra', 'clientSecs', 'updated', 'state'],
  Days: ['key', 'date', 'class', 'name', 'lesson', 'secs', 'secsIn', 'answers', 'right', 'firstTry']
};
var TZ = 'America/Edmonton';

/* ---------------- plumbing ---------------- */
function props_() { return PropertiesService.getScriptProperties(); }
/* The ledger spreadsheet. It is only ever CREATED by setup() (create = true). Everywhere else a failed open is retried
 * and then reported as an error: on 2026-10-30 a few busy moments made openById fail and the old fallback created a
 * new, empty spreadsheet each time and switched to it, so the class lists seemed to vanish. */
var SS_ = null;
function ss_(create) {
  if (SS_) return SS_;
  var id = props_().getProperty('SHEET_ID');
  if (id) {
    for (var i = 0; ; i++) {
      try { return (SS_ = SpreadsheetApp.openById(id)); }
      catch (e) { if (i >= 3) throw new Error('The ledger spreadsheet could not be opened just now: ' + e); Utilities.sleep(300 + 600 * i); }
    }
  }
  if (!create) throw new Error('No ledger spreadsheet yet: run setup() from the editor.');
  var ss = SpreadsheetApp.create('Math 10C Practice Ledger'); props_().setProperty('SHEET_ID', ss.getId());
  return (SS_ = ss);
}
var SHEETS_ = {};
function sheet_(name) {
  if (SHEETS_[name]) return SHEETS_[name];
  var ss = ss_(), sh = ss.getSheetByName(name), cols = COLS[name];
  if (!sh) { sh = ss.insertSheet(name); sh.appendRow(cols); sh.setFrozenRows(1); sh.getRange(1, 1, 1, cols.length).setFontWeight('bold'); }
  return (SHEETS_[name] = sh);
}
function header_(name) { // a sheet made before new columns were added: write the full header row once
  var sh = sheet_(name), cols = COLS[name];
  if (String(sh.getRange(1, cols.length).getValue()) !== cols[cols.length - 1]) sh.getRange(1, 1, 1, cols.length).setValues([cols]);
  return sh;
}
function rows_(name) { var sh = sheet_(name), n = sh.getLastRow() - 1; return n > 0 ? sh.getRange(2, 1, n, COLS[name].length).getValues() : []; }
function col_(name, c) { return COLS[name].indexOf(c); }
function json_(obj, cb) {
  var txt = JSON.stringify(obj);
  if (cb && /^[A-Za-z_$][\w$]*$/.test(cb)) return ContentService.createTextOutput(cb + '(' + txt + ');').setMimeType(ContentService.MimeType.JAVASCRIPT);
  return ContentService.createTextOutput(txt).setMimeType(ContentService.MimeType.JSON);
}
function norm_(s) { return String(s == null ? '' : s).trim().toLowerCase().replace(/\s+/g, ' '); }
function clean_(s, max) { s = String(s == null ? '' : s).replace(/[<>]/g, ' ').replace(/\s+/g, ' ').trim(); if (s.length > max) s = s.slice(0, max); return /^[=+\-@]/.test(s) ? "'" + s : s; } // a leading = + - @ would make Sheets read a formula
/* A script property holds at most 9 kB, so a big value (TESTLIVE on a retest day: one entry per student) is split:
   p = {"__parts":n} and the text in p#1 … p#n (2800 characters each, so even 3-byte characters fit). */
var PART_ = 2800;
function list_(p) {
  try {
    var P = props_(), s = P.getProperty(p);
    if (s && s.slice(0, 11) === '{"__parts":') { var n = JSON.parse(s).__parts, a = []; for (var i = 1; i <= n; i++) a.push(P.getProperty(p + '#' + i) || ''); s = a.join(''); }
    return JSON.parse(s || 'null');
  } catch (e) { return null; }
}
function save_(p, v) {
  var s = JSON.stringify(v), P = props_();
  if (s.length <= PART_) { P.setProperty(p, s); return; }
  var o = {}, n = Math.ceil(s.length / PART_);
  for (var i = 0; i < n; i++) o[p + '#' + (i + 1)] = s.slice(i * PART_, (i + 1) * PART_);
  o[p] = JSON.stringify({ __parts: n });
  P.setProperties(o);
}
function teacherKey_() { return props_().getProperty('TEACHER_KEY') || ''; }
function secret_() { var s = props_().getProperty('SECRET'); if (!s) { s = Utilities.getUuid() + Utilities.getUuid(); props_().setProperty('SECRET', s); } return s; }
function hex_(bytes) { return bytes.map(function (b) { return ('0' + (b & 255).toString(16)).slice(-2); }).join(''); }
function hashPin_(klass, name, pin) { return hex_(Utilities.computeDigest(Utilities.DigestAlgorithm.SHA_256, secret_() + '|' + norm_(klass) + '|' + norm_(name) + '|' + pin)); }
function token_(klass, name, pinHash) { return Utilities.base64EncodeWebSafe(Utilities.computeHmacSha256Signature(norm_(klass) + '|' + norm_(name) + '|' + pinHash, secret_())).slice(0, 24); }
function day_(ms) { return Utilities.formatDate(new Date(ms), TZ, 'yyyy-MM-dd'); }

function setup() {
  var ss = ss_(true); Object.keys(COLS).forEach(function (n) { sheet_(n); });
  var s1 = ss.getSheetByName('Sheet1'); if (s1 && ss.getSheets().length > 1) ss.deleteSheet(s1);
  if (!teacherKey_()) props_().setProperty('TEACHER_KEY', Utilities.getUuid().replace(/-/g, '').slice(0, 12));
  secret_();
  Logger.log('Ledger spreadsheet: ' + ss.getUrl());
  Logger.log('Teacher key: ' + teacherKey_());
}

/* ---------------- classes and rosters ---------------- */
function classes_() { var c = list_('CLASSES'); return Array.isArray(c) ? c : []; } // [{code, label}]
/* A class keeps its first code inside the spreadsheet forever (it is in every row and in the students' PINs).
 * Changing the code in Settings stores the new one as c.show: links and typing use it, and canon_ turns it back
 * into the first code. The old code keeps working too, so links and QR codes already handed out still work. */
function canon_(code) {
  var k = norm_(code); if (!k) return k; var cs = classes_(), i;
  for (i = 0; i < cs.length; i++) if (cs[i].code === k) return k;
  for (i = 0; i < cs.length; i++) if (cs[i].show && cs[i].show === k) return cs[i].code;
  return k;
}
function showOf_(c) { return c.show || c.code; }
function renameClass_(klass, label, show) {
  var lock = LockService.getScriptLock(); lock.waitLock(20000);
  try {
    var cs = classes_(), k = norm_(klass), c = null; cs.forEach(function (x) { if (x.code === k) c = x; });
    if (!c) return { ok: false, error: 'unknown class' };
    if (label != null && String(label).trim()) c.label = clean_(label, 40);
    if (show != null && String(show).trim()) {
      var s = norm_(show).replace(/[^a-z0-9\-_ ]/g, '').slice(0, 24); if (!s) return { ok: false, error: 'That class code has no letters or numbers in it.' };
      var taken = cs.some(function (x) { return x !== c && (x.code === s || x.show === s); });
      if (taken) return { ok: false, error: 'Another class already uses the code ' + s + '.' };
      if (s === c.code) delete c.show; else c.show = s;
    }
    save_('CLASSES', cs);
    return { ok: true, 'class': { code: c.code, label: c.label || c.code, show: showOf_(c) } };
  } finally { lock.releaseLock(); }
}
function classOf_(code) { var k = norm_(code), c = classes_(); for (var i = 0; i < c.length; i++) if (c[i].code === k) return c[i]; return null; }
function rosterRows_(klass) { var k = norm_(klass); return rows_('Roster').map(function (r, i) { return { row: i + 2, v: r }; }).filter(function (x) { return norm_(x.v[0]) === k; }); }
function findStudent_(klass, name) { var n = norm_(name), rs = rosterRows_(klass); for (var i = 0; i < rs.length; i++) if (norm_(rs[i].v[1]) === n) return rs[i]; return null; }

/* ---------------- reads ---------------- */
function doGet(e) {
  var p = (e && e.parameter) || {}, cb = p.callback || '';
  try {
    var a = p.action || 'ping';
    if (p['class']) p['class'] = canon_(p['class']); // a class code that was changed: the new code finds the class
    if (a === 'ping') return json_({ ok: true, t: Date.now() }, cb);
    if (a === 'roster') return json_(roster_(p['class']), cb);
    if (a === 'setpin') return json_(setPin_(p['class'], p.name, p.pin, p.device), cb);
    if (a === 'signin') return json_(signIn_(p['class'], p.name, p.pin, p.device), cb);
    if (a === 'progress') return json_(progress_(p['class'], p.name, p.token), cb);
    if (a === 'mystats') return json_(myStats_(p), cb);
    if (a === 'tcheck') return json_(tcheck_(p), cb);
    if (a === 'myresults') return json_(myResults_(p), cb);
    if (a === 'myretests') return json_(myRetests_(p), cb);
    if (a === 'reqretest') return json_(reqRetest_(p), cb);
    if (a === 'cal') return json_(cal_(p['class'] || classByBlock_(p.block)), cb);
    if (!teacherKey_() || p.key !== teacherKey_()) return json_({ ok: false, error: 'bad key' }, cb);
    if (a === 'classes') return json_(classList_(), cb);
    if (a === 'dash') return json_(dash_(p['class'], p.cur), cb);
    if (a === 'live') return json_({ ok: true, live: live_(p['class']), now: Date.now() }, cb);
    if (a === 'student') return json_(student_(p['class'], p.name), cb);
    if (a === 'setroster') return json_(setRoster_(p['class'], p.label, p.names, p.mode, p.students, p.ps), cb);
    if (a === 'delclass') return json_(delClass_(p['class']), cb);
    if (a === 'renameclass') return json_(renameClass_(p['class'], p.label, p.code), cb);
    if (a === 'resetpin') return json_(resetPin_(p['class'], p.name), cb);
    if (a === 'rename') return json_(rename_(p['class'], p.name, p.to), cb);
    if (a === 'removestudent') return json_(removeStudent_(p['class'], p.name), cb);
    if (a === 'setstudent') return json_(setStudent_(p['class'], p.name, p), cb);
    if (a === 'setblock') return json_(setBlock_(p['class'], p.block), cb);
    if (a === 'setnoschool') return json_(setNoSchool_(p.dates), cb);
    if (a === 'setbell') return json_(setBell_(p.bell), cb);
    if (a === 'setlopts') return json_(setLopts_(p['class'], p.standup), cb);
    if (a === 'setcal') return json_(setCal_(p['class'], p.cal, p.all === '1'), cb);
    if (a === 'calsync') return json_(setCalSync_(p.on === '1'), cb);
    if (a === 'tests') return json_(testsList_(), cb);
    if (a === 'savetest') return json_(saveTest_(p.id, p.def), cb);
    if (a === 'deltest') return json_(delTest_(p.id), cb);
    if (a === 'launch') return json_(launch_(p['class'], p.test), cb);
    if (a === 'tlive') return json_(tlive_(p['class'], p.who), cb);
    if (a === 'tctl') return json_(tctl_(p['class'], p.op, p.name, p.mins, p.who, p.names), cb);
    if (a === 'retests') return json_(retests_(p['class']), cb);
    if (a === 'retestset') return json_(retestSet_(p.id, p.status), cb);
    if (a === 'retestopen') return json_(retestOpen_(p['class'], p.op, p.unit, p.all === '1'), cb);
    if (a === 'launchretests') return json_(launchRetests_(p['class'], p.items), cb);
    if (a === 'launchretest') return json_(launchRetest_(p.id, p.test), cb);
    if (a === 'missed') return json_(missed_(p['class']), cb);
    if (a === 'launchfor') return json_(launchFor_(p['class'], p.items), cb);
    if (a === 'missedskip') return json_(missedSkip_(p['class'], p.op, p.session, p.name), cb);
    if (a === 'sessions') return json_(sessions_(p['class']), cb);
    if (a === 'tresults') return json_(tresults_(p.session), cb);
    if (a === 'setmarks') return json_(setMarks_(p.session, p.data), cb);
    if (a === 'release') return json_(release_(p.session, p.on === '1' || p.on === 'true'), cb);
    return json_({ ok: false, error: 'unknown action' }, cb);
  } catch (err) { return json_({ ok: false, error: String(err) }, cb); }
}

function roster_(klass) {
  var c = classOf_(klass); if (!c) return { ok: false, error: 'unknown class' };
  var names = rosterRows_(klass).map(function (x) { return { name: String(x.v[1]), pin: !!x.v[2] }; });
  names.sort(function (a, b) { return a.name.localeCompare(b.name); });
  return { ok: true, code: c.code, show: showOf_(c), label: c.label || c.code, names: names, times: { block: blockFor_(klass), noSchool: noSchool_() } };
}
function locked_(st) { var u = Number(st.v[8] || 0); return u && u > Date.now(); }
function addDevice_(st, device) {
  var d = []; try { d = JSON.parse(st.v[6] || '[]'); } catch (e) {}
  if (device && d.indexOf(String(device).slice(0, 40)) < 0) { d.push(String(device).slice(0, 40)); if (d.length > 12) d = d.slice(-12); }
  return JSON.stringify(d);
}
/* Sign-in and PIN setup read the Roster without the script lock (reading is safe) and hold the lock only for the one-row
 * write, so a whole class signing in at once doesn't queue up behind each other and behind the students' check-ins
 * (2026-10-29: on the first day with students, the queue grew past the page's 15 s wait and some saw "Can't reach the
 * server"). When the lock stays busy, the answer is { error: 'busy' } and the page tries again by itself. */
function setPin_(klass, name, pin, device) {
  if (!/^\d{4}$/.test(String(pin || ''))) return { ok: false, error: 'badpin' };
  var pre = findStudent_(klass, name); if (!pre) return { ok: false, error: 'unknown student' };
  if (pre.v[2]) return { ok: false, error: 'haspin' };
  var lock = LockService.getScriptLock(); if (!lock.tryLock(25000)) return { ok: false, error: 'busy' };
  try {
    var st = findStudent_(klass, name); if (!st) return { ok: false, error: 'unknown student' };
    if (st.v[2]) return { ok: false, error: 'haspin' };
    var h = hashPin_(klass, st.v[1], pin), now = new Date(), sh = sheet_('Roster');
    sh.getRange(st.row, 3, 1, 7).setValues([[h, now, st.v[4] || now, now, addDevice_(st, device), 0, '']]);
    seen_(klass, st.v[1]);
    return { ok: true, token: token_(klass, st.v[1], h), name: st.v[1] };
  } finally { lock.releaseLock(); }
}
function signIn_(klass, name, pin, device) {
  var st = findStudent_(klass, name); if (!st) return { ok: false, error: 'unknown student' };
  if (!st.v[2]) return { ok: false, error: 'nopin' };
  if (locked_(st)) return { ok: false, error: 'locked' };
  var good = hashPin_(klass, st.v[1], String(pin || '')) === st.v[2], lock = LockService.getScriptLock();
  if (!good) {
    var fails = Number(st.v[7] || 0) + 1;
    if (lock.tryLock(10000)) {
      try { // count the wrong try on the row as it is now (rows move when the teacher removes a student)
        var s2 = findStudent_(klass, name);
        if (s2 && s2.v[2] === st.v[2]) { fails = Number(s2.v[7] || 0) + 1; sheet_('Roster').getRange(s2.row, 8, 1, 2).setValues([[fails, fails >= 8 ? Date.now() + 10 * 60000 : '']]); }
      } finally { lock.releaseLock(); }
    }
    return { ok: false, error: fails >= 8 ? 'locked' : 'badpin' };
  }
  if (lock.tryLock(8000)) { // last seen, devices, wrong-try count back to 0: bookkeeping, skipped when the lock stays busy
    try {
      var s3 = findStudent_(klass, name);
      if (s3 && s3.v[2] === st.v[2]) { sheet_('Roster').getRange(s3.row, 6, 1, 4).setValues([[new Date(), addDevice_(s3, device), 0, '']]); seen_(klass, s3.v[1]); }
    } finally { lock.releaseLock(); }
  }
  return { ok: true, token: token_(klass, st.v[1], st.v[2]), name: st.v[1] };
}
function authed_(klass, name, token) { var st = findStudent_(klass, name); if (!st || !st.v[2]) return null; return token_(klass, st.v[1], st.v[2]) === token ? st : null; }
/* A student's rows of a sheet whose first column is "class|name|…": reads the key column, then only the matching rows
 * (in runs of neighbouring rows). Reading the whole Progress sheet (every student's saved state) got slow enough with a
 * full class that a new device's progress download timed out (2026-11-12). */
function rowsFor_(name, prefix) {
  var sh = sheet_(name), n = sh.getLastRow() - 1, w = COLS[name].length, out = [];
  if (n <= 0) return out;
  var keys = sh.getRange(2, 1, n, 1).getValues(), i = 0;
  while (i < n) {
    if (String(keys[i][0]).indexOf(prefix) !== 0) { i++; continue; }
    var j = i; while (j + 1 < n && String(keys[j + 1][0]).indexOf(prefix) === 0) j++;
    sh.getRange(i + 2, 1, j - i + 1, w).getValues().forEach(function (r, k) { out.push({ row: i + 2 + k, v: r }); });
    i = j + 1;
  }
  return out;
}
function progress_(klass, name, token) {
  if (!authed_(klass, name, token)) return { ok: false, error: 'badtoken' };
  var out = {}, k = norm_(klass) + '|' + norm_(name) + '|';
  rowsFor_('Progress', k).forEach(function (x) { var r = x.v; try { out[r[3]] = mergeState_(out[r[3]], JSON.parse(r[11] || '{}')); } catch (e) {} });
  return { ok: true, lessons: out, times: { block: blockFor_(klass), noSchool: noSchool_() } };
}
/* Two copies of a lesson's saved state (one device's and another's, or the sheet's and a check-in's): per question keep the
 * further-along record — the same rule as the student page's merge(), so work done on one device is never lost by
 * another device saving a shorter copy. */
function rankItem_(r) { return r ? ({ 'new': 0, open: 1, shown: 2, done: 3 }[r.s] || 0) * 1e6 + (Number(r.wrong) || 0) + (Number(r.v) || 0) * 10 : -1; }
function mergeState_(a, b) {
  if (!a || typeof a !== 'object') return b || {};
  if (!b || typeof b !== 'object') return a;
  var out = JSON.parse(JSON.stringify(b)); out.items = out.items || {}; out.qv = out.qv || {};
  Object.keys(a.items || {}).forEach(function (id) { if (rankItem_(a.items[id]) > rankItem_(out.items[id])) out.items[id] = a.items[id]; });
  Object.keys(a.qv || {}).forEach(function (q) { if ((Number(a.qv[q]) || 0) > (Number(out.qv[q]) || 0)) out.qv[q] = a.qv[q]; });
  if ((Number(a.secs) || 0) > (Number(out.secs) || 0)) out.secs = a.secs;
  if ((Number(a.updated) || 0) > (Number(out.updated) || 0)) out.updated = a.updated;
  if (!out.cur && a.cur) out.cur = a.cur;
  return out;
}
/* My stats (the student's name button): their practice days from the Days sheet (time, answers, right, first try). */
function myStats_(p) {
  if (!authed_(p['class'], p.name, p.token)) return { ok: false, error: 'badtoken' };
  var k = norm_(p['class']) + '|' + norm_(p.name) + '|', days = [];
  rowsFor_('Days', k).forEach(function (x) {
    var r = x.v, d = r[1]; if (d instanceof Date) d = day_(d.getTime());
    days.push([String(d).slice(0, 10), String(r[4]), Number(r[5]) || 0, Number(r[7]) || 0, Number(r[8]) || 0, Number(r[9]) || 0]);
  });
  return { ok: true, days: days, today: day_(Date.now()) }; // [date, lesson, secs, answers, right, firstTry]
}

/* ---------------- writes from the student site ---------------- */
function doPost(e) {
  var body;
  try { body = JSON.parse((e && e.postData && e.postData.contents) || '{}'); } catch (err) { return json_({ ok: false, error: 'bad json' }); }
  if (!body || !body.name || !body['class']) return json_({ ok: false, error: 'missing' });
  body['class'] = canon_(body['class']);
  if (body.kind === 'test') { try { return json_(testPost_(body)); } catch (err) { return json_({ ok: false, error: String(err) }); } }
  /* Check-ins come from every signed-in student about every 45 s. The token check (cached), the live status (one cache
   * entry per student) and the writes below need no script lock. */
  try {
    var who = authFast_(body['class'], body.name, body.token);
    if (!who) return json_({ ok: false, error: 'badtoken' });
    var klass = who.klass, name = who.name, now = Date.now(), block = blockFor_(klass), off = noSchool_();
    var att = [], evs = [], days = {}, dev = clean_(body.device, 40);
    /* Events carry an id (2026-12-01): a page now sends again whatever Google turned away, and what a closing page sent,
     * so the ledger can get the same event twice. Ids it already wrote (kept 6 h in the cache) are skipped. New ones are
     * noted as their rows go in (answers, then events, then time); day counts that fail to write wait in the cache for the
     * next check-in. So a check-in that failed halfway is finished, never doubled, when it comes again. */
    var idKey = 'ev:' + norm_(klass) + '|' + norm_(name), seenIds = [], seenSet = {}, newIds = [], noted = {};
    var evIn = (body.events || []).slice(0, 300).filter(function (ev) { return ev && ev.t; });
    if (evIn.some(function (ev) { return ev.id; })) {
      try { seenIds = JSON.parse(cache_().get(idKey) || '[]'); } catch (e) { seenIds = []; }
      seenIds.forEach(function (i) { seenSet[i] = 1; });
      evIn = evIn.filter(function (ev) { var id = ev.id ? String(ev.id).slice(0, 24) : ''; if (!id) return true; if (seenSet[id]) return false; seenSet[id] = 1; newIds.push({ id: id, t: ev.t }); return true; });
    }
    function noteIds(types) {
      var add = newIds.filter(function (x) { return !noted[x.id] && (!types || types.indexOf(x.t) >= 0); }); if (!add.length) return;
      add.forEach(function (x) { noted[x.id] = 1; }); seenIds = seenIds.concat(add.map(function (x) { return x.id; })).slice(-1500);
      try { cache_().put(idKey, JSON.stringify(seenIds), 21600); } catch (e) {}
    }
    function dayRec(lesson, at) { var d = day_(at), key = norm_(klass) + '|' + norm_(name) + '|' + lesson + '|' + d; return days[key] || (days[key] = { key: key, date: d, lesson: lesson, secs: 0, secsIn: 0, answers: 0, right: 0, first: 0 }); }
    evIn.forEach(function (ev) {
      var at = Number(ev.at) || now; if (at > now + 60000 || at < now - 7 * 864e5) at = now;
      var inC = inClass_(block, off, at, now), lesson = clean_(ev.lesson, 20);
      if (ev.t === 'attempt') {
        att.push([new Date(at), klass, name, lesson, clean_(ev.item, 12), clean_(ev.label, 30), clean_(ev.outcome, 8), clean_(ev.level, 4), ev.extra ? 'Y' : '', ev.practice ? 'Y' : '', Number(ev.ver) || 0,
          clean_(ev.verdict, 10), clean_(ev.code, 30), Number(ev.tryNo) || 0, clean_(ev.answer, 200), clean_(ev.prompt, 300), inC ? 'Y' : 'N', dev]);
        if ((ev.verdict === 'correct' || ev.verdict === 'wrong') && !ev.practice) { var dr = dayRec(lesson, at); dr.answers++; if (ev.verdict === 'correct') { dr.right++; if (Number(ev.tryNo) === 1) dr.first++; } }
      } else if (ev.t === 'event') {
        evs.push([new Date(at), klass, name, lesson, clean_(ev.item, 12), clean_(ev.type, 16), Number(ev.secs) || '', inC ? 'Y' : 'N']);
      } else if (ev.t === 'tick') {
        var s = Math.max(0, Math.min(120, Number(ev.secs) || 0)), d2 = dayRec(lesson, at); d2.secs += s; if (inC) d2.secsIn += s;
      }
    });
    // live status (cache) first, so the teacher sees the student even while the writes wait
    var stt = body.status || {};
    setLive_(klass, name, { view: clean_(stt.view, 10), lesson: clean_(stt.lesson, 20), item: clean_(stt.item, 12), label: clean_(stt.label, 30), away: !!stt.away, at: now, since: Number(stt.at) || now, inClass: inClass_(block, off, now, now), dev: dev });
    var dk = Object.keys(days).filter(function (k) { return days[k].secs || days[k].answers; }), seenDue = !seenRecently_(klass, name);
    if (!att.length && !evs.length && !dk.length && !body.progress && !seenDue) { noteIds(); return json_({ ok: true, wrote: 0 }); }
    /* time-on-task alone (a page that only says "still here") is added up in the cache and written about once a minute */
    var bk = 'tk:' + norm_(klass) + '|' + norm_(name), buf = null;
    try { buf = JSON.parse(cache_().get(bk) || 'null'); } catch (e) {}
    var recs = {}; if (buf && buf.days) addDays_(recs, buf.days);
    addDays_(recs, dk.map(function (k) { return days[k]; }));
    if (!att.length && !evs.length && !body.progress && !seenDue && dk.every(function (k) { return !days[k].answers; })) {
      var since = (buf && buf.since) || now;
      if (now - since < 60000) { try { cache_().put(bk, JSON.stringify({ since: since, days: recs }), 21600); } catch (e) {} noteIds(); return json_({ ok: true, wrote: 0 }); }
    }
    /* No script lock here (2026-10-29): with a class online, check-ins arrive several a second and waiting for one lock
     * each queued them up until sign-ins timed out. New rows go in with appendRow (one atomic step, safe side by side);
     * a student's own Days/Progress rows are updated in place (those sheets never delete rows, so row numbers hold).
     * Only "last seen" on the Roster (rows move when the teacher removes a student) takes the lock, briefly. */
    // answers, then the day counts and time they add to, then events: each noted as done as it goes in (see above)
    if (att.length) appendRows_('Attempts', att);
    noteIds(['attempt']);
    var rk = Object.keys(recs), dayKept = false;
    if (rk.length) {
      try { upsertDays_(klass, name, rk.map(function (k) { return recs[k]; })); }
      catch (e) { dayKept = true; try { cache_().put(bk, JSON.stringify({ since: now - 60000, days: recs }), 21600); } catch (e2) {} }   // written with the next check-in
    }
    if (buf && !dayKept) { try { cache_().remove(bk); } catch (e) {} }
    noteIds(['tick']);
    if (evs.length) appendRows_('Events', evs);
    noteIds(['event']);
    if (body.progress) upsertProgress_(klass, name, body.progress, now);
    if (seenDue) {
      var lock = LockService.getScriptLock();
      if (lock.tryLock(3000)) { try { var st = findStudent_(klass, name); if (st) sheet_('Roster').getRange(st.row, 6).setValue(new Date(now)); seen_(klass, name); } finally { lock.releaseLock(); } }
    }
    noteIds();
    return json_({ ok: true, wrote: att.length });
  } catch (err) { return json_({ ok: false, error: String(err) }); }
}
function addDays_(into, recs) { // add day records ({ key, date, lesson, secs, … }) together by key
  (Array.isArray(recs) ? recs : Object.keys(recs).map(function (k) { return recs[k]; })).forEach(function (r) {
    var t = into[r.key] || (into[r.key] = { key: r.key, date: r.date, lesson: r.lesson, secs: 0, secsIn: 0, answers: 0, right: 0, first: 0 });
    ['secs', 'secsIn', 'answers', 'right', 'first'].forEach(function (f) { t[f] += Number(r[f]) || 0; });
  });
  return into;
}
/* "last seen" on the Roster is written at most every 5 minutes per student (the live view has the exact time) */
function seenRecently_(klass, name) { try { return !!cache_().get('seen:' + norm_(klass) + '|' + norm_(name)); } catch (e) { return false; } }
function seen_(klass, name) { try { cache_().put('seen:' + norm_(klass) + '|' + norm_(name), '1', 300); } catch (e) {} }
/* Where a student's Days / Progress row is, remembered in the script cache (2026-12-01). Finding it used to mean reading
 * the sheet's whole key column on every check-in; with a class answering at once those reads queued the check-ins up
 * for minutes (Math 15, 2026-12-01: Google turned requests away). The remembered row is always checked (its key is
 * read with the row, which the update reads anyway); a wrong or forgotten one falls back to reading the key column. */
function rowsAt_(sheetTag, keys) { var out = {}; if (!keys.length) return out; try { var got = cache_().getAll(keys.map(function (k) { return 'rx:' + sheetTag + ':' + k; })); keys.forEach(function (k) { var v = Number(got['rx:' + sheetTag + ':' + k]); if (v >= 2) out[k] = v; }); } catch (e) {} return out; }
function rememberRows_(sheetTag, map) { var o = {}; Object.keys(map).forEach(function (k) { if (map[k] >= 2 && ('rx:' + sheetTag + ':' + k).length < 240) o['rx:' + sheetTag + ':' + k] = String(map[k]); }); try { if (Object.keys(o).length) cache_().putAll(o, 21600); } catch (e) {} }
function upsertDays_(klass, name, recs) {
  var sh = sheet_('Days'), at = rowsAt_('D', recs.map(function (r) { return r.key; })), left = [], keep = {};
  recs.forEach(function (r) {   // remembered rows: one read (key + counts) and one write
    var row = at[r.key]; if (!row) { left.push(r); return; }
    var v = sh.getRange(row, 1, 1, 10).getValues()[0]; if (v[0] !== r.key) { left.push(r); return; }
    sh.getRange(row, 6, 1, 5).setValues([[Number(v[5]) + r.secs, Number(v[6]) + r.secsIn, Number(v[7]) + r.answers, Number(v[8]) + r.right, Number(v[9]) + r.first]]);
  });
  if (!left.length) return;
  var last = sh.getLastRow(), first = Math.max(2, last - 3999), idx = {}; // recent rows are enough (today)
  var keys = last >= first ? sh.getRange(first, 1, last - first + 1, 1).getValues() : [];
  for (var i = 0; i < keys.length; i++) idx[keys[i][0]] = first + i;
  var add = [];
  left.forEach(function (r) {
    var row = idx[r.key];
    if (row) { keep[r.key] = row; var v = sh.getRange(row, 6, 1, 5).getValues()[0]; sh.getRange(row, 6, 1, 5).setValues([[Number(v[0]) + r.secs, Number(v[1]) + r.secsIn, Number(v[2]) + r.answers, Number(v[3]) + r.right, Number(v[4]) + r.first]]); }
    else add.push([r.key, r.date, klass, name, r.lesson, r.secs, r.secsIn, r.answers, r.right, r.first]);
  });
  rememberRows_('D', keep);
  add.forEach(function (r) { sh.appendRow(r); });   // a new row is remembered the next time it is looked up
}
function appendRows_(name, rows) { var sh = sheet_(name); rows.forEach(function (r) { sh.appendRow(r); }); }
function upsertProgress_(klass, name, prog, now) {
  var sh = sheet_('Progress'), lessons = Object.keys(prog).slice(0, 20), pre = norm_(klass) + '|' + norm_(name) + '|', idx = null, keep = {};
  var at = rowsAt_('P', lessons.map(function (l) { return pre + l; }));
  function scan() { idx = {}; var last = sh.getLastRow(), keys = last > 1 ? sh.getRange(2, 1, last - 1, 1).getValues() : []; keys.forEach(function (k, i) { idx[k[0]] = i + 2; }); }
  lessons.forEach(function (lesson) {
    var p = prog[lesson] || {}, s = p.summary || {}, key = pre + lesson, st = p.state || {};
    var cnt = [Number(s.reqDone) || 0, Number(s.req) || 0, Number(s.reqFirst) || 0, Number(s.extraDone) || 0, Number(s.extra) || 0, Number(s.secs) || 0];
    var row = at[key], old = null;   // a remembered row (checked), else the key column (read once per check-in)
    if (row) { old = sh.getRange(row, 1, 1, 12).getValues()[0]; if (old[0] !== key) { old = null; row = 0; } }
    if (!row) { if (!idx) scan(); row = idx[key] || 0; if (row) { old = sh.getRange(row, 1, 1, 12).getValues()[0]; keep[key] = row; } }
    if (row) { // merge with the saved copy, so a device that hasn't loaded the student's work can't shrink it (2026-11-12)
      var os = null;
      try { os = JSON.parse(old[11] || 'null'); } catch (e) { os = null; }
      if (os) st = mergeState_(os, st);
      [0, 2, 3, 5].forEach(function (c) { cnt[c] = Math.max(cnt[c], Number(old[4 + c]) || 0); });
    }
    var state = JSON.stringify(st);
    if (state.length > 45000) { (function () { var t = JSON.parse(state); Object.keys(t.items || {}).forEach(function (id) { var r = t.items[id]; delete r.at; delete r.forms; delete r.steps; delete r.reveals; }); state = JSON.stringify(t); })(); }
    if (state.length > 49000) return; // too big for one cell: keep the saved copy rather than store broken JSON
    var vals = [key, klass, name, clean_(lesson, 20), cnt[0], cnt[1], cnt[2], cnt[3], cnt[4], cnt[5], new Date(now), state];
    if (row) sh.getRange(row, 1, 1, vals.length).setValues([vals]);
    else sh.appendRow(vals);   // a new row is remembered the next time it is looked up
  });
  rememberRows_('P', keep);
}
function liveKey_(klass, name) { return 'lv:' + norm_(klass) + '|' + norm_(name); }
function setLive_(klass, name, rec) { rec.name = String(name); try { cache_().put(liveKey_(klass, name), JSON.stringify(rec), 21600); } catch (e) {} }
function live_(klass, names) {
  try {
    names = names || rosterRows_(klass).map(function (x) { return String(x.v[1]); });
    var keys = names.map(function (n) { return liveKey_(klass, n); }), out = {};
    for (var i = 0; i < keys.length; i += 100) { // getAll takes at most 1000 keys; small batches are plenty
      var got = cache_().getAll(keys.slice(i, i + 100));
      Object.keys(got).forEach(function (k) { try { var r = JSON.parse(got[k]); if (r && r.name) { out[r.name] = r; delete r.name; } } catch (e) {} });
    }
    return out;
  } catch (e) { return {}; }
}

/* ---------------- teacher ---------------- */
function classList_() {
  var counts = {}; rows_('Roster').forEach(function (r) { var k = norm_(r[0]); counts[k] = (counts[k] || 0) + 1; });
  return { ok: true, classes: classes_().map(function (c) { return { code: c.code, show: showOf_(c), label: c.label || c.code, students: counts[c.code] || 0, block: blockFor_(c.code), ps: c.ps || null }; }), noSchool: noSchool_(), bell: bell_(), bellCustom: !!(cachedProp_('BELL').day1) };
}
/* Teacher dashboard (dash). Since 2026-11-30 it can send only what's new.
 * The full answer reads the WHOLE Progress, Days, Attempts and Events sheets (every class, all year) and keeps this
 * class's rows; those sheets grow all year, so the dashboard got slower every week. Every answer now carries a cursor
 * (cur): where each sheet ended when it was read. The teacher page keeps the answer on the device and sends the cursor
 * back next time (?cur=…); then only these are read and sent:
 *   Attempts, Events  the rows after the cursor (both sheets are only ever added to with appendRow), after checking that
 *                     the last row the device saw is still there with the same time (rows deleted by hand: full answer)
 *   Days              the last 4000 rows before the cursor and everything after it (check-ins only ever update a Days row
 *                     within the last 4000 rows; older rows never change)
 *   Progress          the rows of this class updated since 10 minutes before the last read (the class and updated
 *                     columns are read for every row; the large state column only for those rows)
 *   Roster, live, bell, school days: always in full (small)
 * Progress and Days rows carry their sheet row number (progress .row, a day's 9th entry), so the page replaces exactly
 * the rows it got again, duplicates included (cursor version 2, 2026-12-01; a version-1 copy gets one full answer).
 * The answer says inc: true and echoes the cursor it continued (from); the page adds it to its copy. Anything the cursor
 * can't vouch for (another spreadsheet, a sheet that got shorter, an unknown cursor) gets the full answer, which is
 * also what a page that sends no cursor gets, exactly as before. tests/dash_inc_test.js runs this file against a
 * year of made-up rows and checks that the merged copies always equal a full answer. */
function dash_(klass, curTxt) {
  var t0 = Date.now(), k = norm_(klass), c = classOf_(klass); if (!c) return { ok: false, error: 'unknown class' };
  var cur = null; if (curTxt) { try { cur = JSON.parse(curTxt); } catch (e) { cur = null; } }
  var roster = rosterRows_(klass).map(function (x) { var d = []; try { d = JSON.parse(x.v[6] || '[]'); } catch (e) {} return { name: x.v[1], pin: !!x.v[2], firstSeen: ms_(x.v[4]), lastSeen: ms_(x.v[5]), devices: d.length, num: String(x.v[9] || ''), pronouns: String(x.v[10] || ''), ipp: x.v[11] === 'Y' }; });
  var got = (cur && dashSince_(k, cur, t0)) || null, inc = !!got;
  if (!got) got = dashAll_(k, t0);
  var out = { ok: true, inc: inc, cur: got.cur, 'class': { code: c.code, show: showOf_(c), label: c.label || c.code, block: blockFor_(klass), ps: c.ps || null }, roster: roster, progress: got.progress, days: got.days,
    attempts: got.attempts, attemptCols: ['time', 'name', 'lesson', 'item', 'outcome', 'level', 'extra', 'practice', 'ver', 'verdict', 'code', 'tryNo', 'answer', 'prompt', 'inClass'],
    events: got.events, eventCols: ['time', 'name', 'lesson', 'item', 'type', 'secs', 'inClass'], dayCols: ['date', 'name', 'lesson', 'secs', 'secsIn', 'answers', 'right', 'firstTry'],
    live: live_(klass, roster.map(function (x) { return String(x.name); })), now: Date.now(), noSchool: noSchool_(), bell: bell_(), bellCustom: !!(cachedProp_('BELL').day1) };
  if (inc) out.from = cur;
  out.ms = Date.now() - t0;
  return out;
}
function dashProg_(r, row) { return { row: row, name: r[2], lesson: r[3], reqDone: r[4], req: r[5], reqFirst: r[6], extraDone: r[7], extra: r[8], secs: r[9], updated: ms_(r[10]), items: itemsOf_(r[11]) }; }
function dashDay_(r, row) { return [r[1] instanceof Date ? Utilities.formatDate(r[1], TZ, 'yyyy-MM-dd') : String(r[1]), r[3], r[4], r[5], r[6], r[7], r[8], r[9], row]; }
function dashAtt_(r) { return [ms_(r[0]), r[2], r[3], r[4], r[6], r[7], r[8] === 'Y' ? 1 : 0, r[9] === 'Y' ? 1 : 0, r[10], r[11], r[12], r[13], r[14], r[15], r[16] === 'Y' ? 1 : 0]; }
function dashEv_(r) { return [ms_(r[0]), r[2], r[3], r[4], r[5], r[6], r[7] === 'Y' ? 1 : 0]; }
function dashOf_(rows, k, ci, map, also, first) { var out = []; for (var i = 0; i < rows.length; i++) { var r = rows[i]; if (norm_(r[ci]) === k && (!also || also(r))) out.push(map(r, (first || 2) + i)); } return out; }   // first: the sheet row of rows[0]
function notOpen_(r) { return r[5] !== 'open'; }
function sheetId_() { return String(props_().getProperty('SHEET_ID') || ''); }
function dashAll_(k, t0) {
  var p = rows_('Progress'), d = rows_('Days'), a = rows_('Attempts'), e = rows_('Events');
  return { progress: dashOf_(p, k, 1, dashProg_), days: dashOf_(d, k, 2, dashDay_), attempts: dashOf_(a, k, 1, dashAtt_), events: dashOf_(e, k, 1, dashEv_, notOpen_),
    cur: { v: 2, s: sheetId_(), a: a.length + 1, at: a.length ? ms_(a[a.length - 1][0]) : 0, e: e.length + 1, et: e.length ? ms_(e[e.length - 1][0]) : 0, d: d.length + 1, p: t0 } };
}
/* rows after row `from` of an add-only sheet, or null when row `from` is no longer the row the device saw last */
function dashTail_(name, from, fromT) {
  var sh = sheet_(name), last = sh.getLastRow();
  if (!(from >= 1) || last < from) return null;
  if (from >= 2 && ms_(sh.getRange(from, 1).getValue()) !== Number(fromT)) return null;
  var rows = last > from ? sh.getRange(from + 1, 1, last - from, COLS[name].length).getValues() : [];
  return { rows: rows, last: last, lastT: rows.length ? ms_(rows[rows.length - 1][0]) : Number(fromT) };
}
function dashSince_(k, cur, t0) {
  if (!cur || cur.v !== 2 || cur.s !== sheetId_() || !(cur.d >= 1) || !(Number(cur.p) > 0)) return null;
  var A = dashTail_('Attempts', Number(cur.a), cur.at), E = A && dashTail_('Events', Number(cur.e), cur.et); if (!A || !E) return null;
  var dsh = sheet_('Days'), dLast = dsh.getLastRow(); if (dLast < cur.d) return null;
  var dFirst = Math.max(2, Number(cur.d) - 3999), dRows = dLast >= dFirst ? dsh.getRange(dFirst, 1, dLast - dFirst + 1, COLS.Days.length).getValues() : [];
  return { progress: dashProgSince_(k, Number(cur.p) - 600000), days: dashOf_(dRows, k, 2, dashDay_, null, dFirst), attempts: dashOf_(A.rows, k, 1, dashAtt_), events: dashOf_(E.rows, k, 1, dashEv_, notOpen_),
    cur: { v: 2, s: cur.s, a: A.last, at: A.lastT, e: E.last, et: E.lastT, d: dLast, p: t0 } };
}
/* this class's Progress rows updated at or after `since`: the narrow columns for every row, the state cell only for those */
function dashProgSince_(k, since) {
  var sh = sheet_('Progress'), n = sh.getLastRow() - 1; if (n < 1) return [];
  var meta = sh.getRange(2, 2, n, 10).getValues(), want = [];   // class … updated
  for (var i = 0; i < n; i++) if (norm_(meta[i][0]) === k && ms_(meta[i][9]) >= since) want.push(i);
  if (!want.length) return [];
  var st = {}, runs = [], a = want[0], b = want[0];   // rows close together are read in one go (a few extra cells cost less than another read)
  for (var j = 1; j < want.length; j++) { if (want[j] - b <= 40) b = want[j]; else { runs.push([a, b]); a = b = want[j]; } }
  runs.push([a, b]);
  if (runs.length > 40) runs = [[want[0], want[want.length - 1]]];   // very scattered: one read of the span
  runs.forEach(function (r) { var v = sh.getRange(2 + r[0], 12, r[1] - r[0] + 1, 1).getValues(); for (var x = r[0]; x <= r[1]; x++) st[x] = v[x - r[0]][0]; });
  return want.map(function (x) { var m = meta[x]; return dashProg_(['', m[0], m[1], m[2], m[3], m[4], m[5], m[6], m[7], m[8], m[9], st[x]], 2 + x); });
}
function itemsOf_(state) { // compact per-item status for the dashboard: { id: [status, credit, wrong, secs, reveals] }
  var out = {}; try { var s = JSON.parse(state || '{}'), it = s.items || {}; Object.keys(it).forEach(function (id) { var r = it[id]; out[id] = [r.s, r.credit || '', r.wrong || 0, r.secs || 0, r.reveals || 0, r.steps || 0, r.redo ? 1 : 0, Number(r.done) || 0]; }); /* [7]: when it was answered right (2026-11-26: the ledger fills in a lost answer from it) */ } catch (e) {}
  return out;
}
function ms_(v) { return v instanceof Date ? v.getTime() : (v ? new Date(v).getTime() || 0 : 0); }
function student_(klass, name) {
  var k = norm_(klass), n = norm_(name);
  var att = rows_('Attempts').filter(function (r) { return norm_(r[1]) === k && norm_(r[2]) === n; }).map(function (r) { return [ms_(r[0]), r[3], r[4], r[5], r[6], r[7], r[9] === 'Y' ? 1 : 0, r[10], r[11], r[12], r[13], r[14], r[15], r[16] === 'Y' ? 1 : 0, r[17]]; });
  var evs = rows_('Events').filter(function (r) { return norm_(r[1]) === k && norm_(r[2]) === n; }).map(function (r) { return [ms_(r[0]), r[3], r[4], r[5], r[6], r[7] === 'Y' ? 1 : 0]; });
  return { ok: true, attempts: att, attemptCols: ['time', 'lesson', 'item', 'label', 'outcome', 'level', 'practice', 'ver', 'verdict', 'code', 'tryNo', 'answer', 'prompt', 'inClass', 'device'], events: evs, eventCols: ['time', 'lesson', 'item', 'type', 'secs', 'inClass'] };
}
/* Teacher: create or update a class roster. names = one per line (or separated by ;). mode = 'replace' removes students who
 * aren't listed (their work stays in the sheets), 'add' only adds.
 * students = JSON [{ n: name, num: PowerSchool student number, as: the name already on the list it matches }] (from a
 * PowerSchool scores template; used instead of names). ps = JSON { teacher, course, points, type } from that template
 * (the header lines of the score files the ledger makes for PowerSchool). */
function setRoster_(klass, label, names, mode, students, ps) {
  var code = norm_(klass).replace(/[^a-z0-9\-_ ]/g, '').slice(0, 24); if (!code) return { ok: false, error: 'no class code' };
  var lock = LockService.getScriptLock(); lock.waitLock(20000);
  try {
    var cs = classes_(), c = null; cs.forEach(function (x) { if (x.code === code) c = x; });
    if (!c) { c = { code: code, label: clean_(label || klass, 40) }; cs.push(c); } else if (label) c.label = clean_(label, 40);
    var pi = parseDef_(ps); if (pi) c.ps = { teacher: clean_(pi.teacher, 60), course: clean_(pi.course, 60), points: clean_(pi.points, 10), type: clean_(pi.type, 20) };
    save_('CLASSES', cs);
    var list = [], given = parseDef_(students);
    if (Array.isArray(given)) given.slice(0, 200).forEach(function (x) { var n = clean_(x && x.n, 60); if (n) list.push({ n: n, num: String(x.num == null ? '' : x.num).replace(/[^0-9A-Za-z]/g, '').slice(0, 15), as: clean_(x.as, 60) }); });
    else String(names || '').split(/\r?\n|;/).forEach(function (s) { s = clean_(s, 60); if (s) list.push({ n: s, num: '', as: '' }); });
    var seen = {}; list = list.filter(function (x) { var k = norm_(x.as || x.n); if (seen[k]) return false; seen[k] = 1; return true; });
    var sh = header_('Roster'), have = rosterRows_(code), haveNames = {}; have.forEach(function (x) { haveNames[norm_(x.v[1])] = x; });
    var add = [], numbered = 0, keep = {};
    list.forEach(function (x) {
      var hit = haveNames[norm_(x.as || x.n)];
      if (hit) { keep[norm_(hit.v[1])] = 1; if (x.num && String(hit.v[9]) !== x.num) { sh.getRange(hit.row, 10).setValue(x.num); numbered++; } return; }
      keep[norm_(x.n)] = 1; add.push([code, x.n, '', '', '', '', '[]', 0, '', x.num, '', '']);
    });
    if (add.length) sh.getRange(sh.getLastRow() + 1, 1, add.length, COLS.Roster.length).setValues(add);
    var removed = 0;
    if (mode === 'replace') {
      have.filter(function (x) { return !keep[norm_(x.v[1])]; }).sort(function (a, b) { return b.row - a.row; }).forEach(function (x) { sh.deleteRow(x.row); removed++; });
    }
    return { ok: true, 'class': c, added: add.length, removed: removed, numbered: numbered };
  } finally { lock.releaseLock(); }
}
/* one student's class-list details: num (PowerSchool student number), pronouns (he | she | they | ''), ipp ('1' or '0').
 * Only the fields sent are changed. */
function setStudent_(klass, name, p) {
  var lock = LockService.getScriptLock(); lock.waitLock(20000);
  try {
    var st = findStudent_(klass, name); if (!st) return { ok: false, error: 'unknown student' };
    var sh = header_('Roster'), v = [String(st.v[9] || ''), String(st.v[10] || ''), String(st.v[11] || '')];
    if (p.num != null) v[0] = String(p.num).replace(/[^0-9A-Za-z]/g, '').slice(0, 15);
    if (p.pronouns != null) { if (['', 'he', 'she', 'they'].indexOf(String(p.pronouns)) < 0) return { ok: false, error: 'bad pronouns' }; v[1] = String(p.pronouns); }
    if (p.ipp != null) v[2] = p.ipp === '1' || p.ipp === 'true' ? 'Y' : '';
    sh.getRange(st.row, 10, 1, 3).setValues([v]);
    return { ok: true, num: v[0], pronouns: v[1], ipp: v[2] === 'Y' };
  } finally { lock.releaseLock(); }
}
function delClass_(klass) {
  var code = norm_(klass), lock = LockService.getScriptLock(); lock.waitLock(20000);
  try {
    save_('CLASSES', classes_().filter(function (c) { return c.code !== code; }));
    try { props_().deleteProperty('CAL:' + code); cache_().remove('P:CAL:' + code); } catch (e) {}
    var sh = sheet_('Roster'); rosterRows_(code).sort(function (a, b) { return b.row - a.row; }).forEach(function (x) { sh.deleteRow(x.row); });
    return { ok: true };
  } finally { lock.releaseLock(); }
}
function dropTok_(klass, name) { try { cache_().remove('tok:' + norm_(klass) + '|' + norm_(name)); } catch (e) {} }
function resetPin_(klass, name) { dropTok_(klass, name); var st = findStudent_(klass, name); if (!st) return { ok: false, error: 'unknown student' }; sheet_('Roster').getRange(st.row, 3, 1, 2).setValues([['', '']]); sheet_('Roster').getRange(st.row, 8, 1, 2).setValues([[0, '']]); return { ok: true }; }
function removeStudent_(klass, name) { dropTok_(klass, name); var st = findStudent_(klass, name); if (!st) return { ok: false, error: 'unknown student' }; sheet_('Roster').deleteRow(st.row); return { ok: true }; }
function rename_(klass, name, to) { dropTok_(klass, name); var st = findStudent_(klass, name); to = clean_(to, 60); if (!st || !to) return { ok: false, error: 'unknown student' }; sheet_('Roster').getRange(st.row, 2, 1, 2).setValues([[to, '']]); return { ok: true, note: 'PIN cleared: the student makes a new one.' }; }

/* ---------------- class times: the bell schedule (2026-27) ----------------
 * Mon/Wed are Day 1, Tue/Thu Day 2, Friday has its own shorter periods. [block, start, end] in local time. */
var BELL = {
  day1: [['A', '09:00', '10:28'], ['B', '10:33', '12:00'], ['C', '12:45', '14:13'], ['D', '14:18', '15:45']],
  day2: [['B', '09:00', '10:28'], ['A', '10:33', '12:00'], ['D', '12:45', '14:13'], ['C', '14:18', '15:45']],
  fri:  [['A', '09:00', '10:07'], ['B', '10:11', '11:18'], ['C', '11:48', '12:55'], ['D', '12:58', '14:05']]
};
var BELL_GRACE = 2; // minutes either side of the bells
/* the bell schedule in use: the one saved in the ledger's Settings (property BELL), else the 2026-27 one above */
function bell_() { var b = cachedProp_('BELL'); return b && b.day1 && b.day2 && b.fri ? b : BELL; }
function setBell_(json) {
  if (json === '' || json === 'reset') { props_().deleteProperty('BELL'); cput_('P:BELL', {}); return { ok: true, bell: BELL, custom: false }; }
  var d = parseDef_(json), out = {}, bad = '';
  if (!d) return { ok: false, error: 'bad schedule' };
  ['day1', 'day2', 'fri'].forEach(function (k) {
    out[k] = (Array.isArray(d[k]) ? d[k] : []).slice(0, 8).map(function (x) {
      var b = String(x && x[0] || '').toUpperCase(), a = String(x && x[1] || ''), e = String(x && x[2] || '');
      if (!/^[A-D]$/.test(b) || !/^\d{2}:\d{2}$/.test(a) || !/^\d{2}:\d{2}$/.test(e) || a >= e) bad = bad || (b + ' ' + a + '–' + e);
      return [b, a, e];
    });
  });
  if (bad) return { ok: false, error: 'bad class time: ' + bad };
  saveProp_('BELL', out); return { ok: true, bell: out, custom: true };
}
/* when the class period that's on now (or starts within 15 minutes) ends, as a time in ms; 0 if there isn't one */
function periodEnd_(block, off, ms) {
  if (!block) return 0;
  var p = period_(block, off, ms); if (!p || p.now < p.start - 15 || p.now >= p.end) return 0;
  return ms - (ms % 60000) + (p.end - p.now) * 60000;
}
function blocks_() { var b = list_('BLOCKS'); return (b && typeof b === 'object') ? b : {}; }
function blockFor_(klass) { return blocks_()[norm_(klass)] || ''; }
function noSchool_() { var d = list_('NOSCHOOL'); return Array.isArray(d) ? d : []; }
function period_(block, off, ms) {
  var parts = Utilities.formatDate(new Date(ms), TZ, 'u|HH|mm|yyyy-MM-dd').split('|'), dow = Number(parts[0]);
  if (dow > 5 || off.indexOf(parts[3]) >= 0) return null;
  var B = bell_(), day = dow === 5 ? B.fri : (dow === 1 || dow === 3) ? B.day1 : B.day2, mins = Number(parts[1]) * 60 + Number(parts[2]);
  for (var i = 0; i < day.length; i++) if (day[i][0] === block) { var a = day[i][1].split(':'), b = day[i][2].split(':'); return { now: mins, start: a[0] * 60 + Number(a[1]), end: b[0] * 60 + Number(b[1]) }; }
  return null;
}
function inPeriod_(block, off, ms, extraAfter) { var p = period_(block, off, ms); return !!p && p.now >= p.start - BELL_GRACE && p.now <= p.end + BELL_GRACE + (extraAfter || 0); }
function inClass_(block, off, at, now) { if (!block) return true; return Math.abs(now - at) < 10 * 60000 && inPeriod_(block, off, at, 0) && inPeriod_(block, off, now, 5); }
function setBlock_(klass, block) {
  var k = norm_(klass); if (!k) return { ok: false, error: 'no class' };
  var b = String(block || '').trim().toUpperCase(); if (b && !/^[ABCD]$/.test(b)) return { ok: false, error: 'bad block' };
  var lock = LockService.getScriptLock(); lock.waitLock(15000);
  try { var all = blocks_(); if (b) all[k] = b; else delete all[k]; save_('BLOCKS', all); return { ok: true, blocks: all }; }
  finally { lock.releaseLock(); }
}
/* the class calendar (students read it; the teacher saves it from the ledger's Calendar tab). Days off are NOSCHOOL. */
/* the teaching site knows a class by its block letter (?class=B): the class set to that block in the ledger */
function classByBlock_(block) {
  var b = String(block || '').toUpperCase(), bl = blocks_(), hit = '';
  if (!/^[A-D]$/.test(b)) return '';
  classes_().forEach(function (c) { if (!hit && String(bl[c.code] || '').toUpperCase() === b) hit = c.code; });
  return hit;
}
function cal_(klass) {
  var c = classOf_(klass); if (!c) return { ok: true, cal: null, noSchool: noSchool_(), error: 'unknown class' };
  var v = cachedProp_('CAL:' + c.code);
  return { ok: true, 'class': c.code, label: c.label || c.code, cal: v && v.start ? v : null, noSchool: noSchool_(), sync: calSync_(), lopts: lopts_(c.code) };
}
/* lesson-page options for a class (the teaching site reads them with the calendar). standup: Stand Up Break cards on/off. */
function lopts_(code) { var v = list_('LOPTS:' + code); return { standup: !(v && v.standup === false) }; }
function setLopts_(klass, standup) {
  var c = classOf_(klass); if (!c) return { ok: false, error: 'unknown class' };
  var on = !(standup === '0' || standup === 0 || standup === false || standup === 'false');
  save_('LOPTS:' + c.code, { standup: on });
  return { ok: true, lopts: lopts_(c.code) };
}
/* CALSYNC: "keep all class calendars the same" (the ledger then saves every change to every class with all=1) */
function calSync_() { return props_().getProperty('CALSYNC') === '1'; }
function setCalSync_(on) { props_().setProperty('CALSYNC', on ? '1' : '0'); return { ok: true, sync: on }; }
function setCal_(klass, json, all) {
  var c = classOf_(klass); if (!c) return { ok: false, error: 'unknown class' };
  var targets = all ? classes_() : [c];
  if (json === '' || json === 'null') { targets.forEach(function (t) { props_().deleteProperty('CAL:' + t.code); cput_('P:CAL:' + t.code, {}); }); return { ok: true, cal: null }; }
  var d = parseDef_(json); if (!d || !/^\d{4}-\d{2}-\d{2}$/.test(String(d.start || ''))) return { ok: false, error: 'bad calendar' };
  var items = [], skipped = [];
  (Array.isArray(d.items) ? d.items : []).slice(0, 400).forEach(function (x) { if (Array.isArray(x) && /^[a-z0-9]{1,10}$/.test(String(x[0]))) items.push([String(x[0]), Math.max(0, Math.min(2000, Math.round(Number(x[1]) || 0)))]); });
  (Array.isArray(d.skipped) ? d.skipped : []).slice(0, 400).forEach(function (k) { if (/^[a-z0-9]{1,10}$/.test(String(k))) skipped.push(String(k)); });
  var events = [];   // the teacher's own entries: { id, date, title, kind: exam | event, takes (lessons move to the next day) }
  (Array.isArray(d.events) ? d.events : []).slice(0, 60).forEach(function (e) {
    if (!e || !/^\d{4}-\d{2}-\d{2}$/.test(String(e.date || ''))) return;
    var title = clean_(e.title, 60); if (!title) return;
    events.push({ id: clean_(e.id, 12) || ('e' + events.length), date: String(e.date), title: title, kind: e.kind === 'exam' ? 'exam' : 'event', takes: !!e.takes });
  });
  var cal = { v: 1, start: String(d.start), items: items, skipped: skipped };
  if (events.length) cal.events = events;
  if (JSON.stringify(cal).length > 8500) return { ok: false, error: 'calendar too big' };
  targets.forEach(function (t) { saveProp_('CAL:' + t.code, cal); });
  return { ok: true, cal: cal, saved: targets.length };
}
function setNoSchool_(csv) {
  var out = []; String(csv || '').split(/[,\s]+/).forEach(function (x) { x = x.trim(); if (/^\d{4}-\d{2}-\d{2}$/.test(x) && out.indexOf(x) < 0) out.push(x); });
  out.sort(); save_('NOSCHOOL', out.slice(-300)); return { ok: true, noSchool: out.slice(-300) };
}

/* ============================================================
 * TEST MODE (exit slips and tests written on the site)
 * ------------------------------------------------------------
 * The teacher saves a test (questions picked from the practice generators or a ready-made unit test), then launches it for
 * a class. Every signed-in student's page checks for a live test every ~10 s and pops it up; each student gets their own
 * numbers (seeded by student + session). Leaving the window ends and locks the student's test; the teacher can unlock it.
 * While a test is live, students' answers live in the script cache (one key per student, no sheet writes, no lock), so a
 * whole class can save every few seconds. A finished test (submitted / left / out of time / ended) is written to the
 * TestResults sheet. Marks are computed by the teacher dashboard from the stored answers (students never see the keys
 * during a test) and saved with setmarks; results reach students only after the teacher releases them.
 *   Tests         saved tests: id, title, kind (exit | test), updated, def (JSON: minutes, calc, shuffle, levels, items)
 *   TestSessions  one row per launch: id, test, class, title, kind, launched, closed, released, def (snapshot)
 *   TestResults   one row per student per session: status, times, leaves, answers JSON, marks, score
 * Script properties: TESTLIVE ({ class: live session, 'class|student': a one-student retest }), TESTREL ({ class: release counter }).
 * A retest is a launch for one student (TestSessions.student set) that runs alongside anything live for the class.
 * ============================================================ */
COLS.Tests = ['id', 'title', 'kind', 'updated', 'def'];
COLS.TestSessions = ['id', 'test', 'class', 'title', 'kind', 'launched', 'closed', 'released', 'def', 'student'];
COLS.TestResults = ['key', 'session', 'class', 'name', 'status', 'started', 'submitted', 'usedSecs', 'leaves', 'device', 'answers', 'marks', 'score', 'total', 'updated'];
var TEST_TTL = 21600; // cache seconds (6 h, the maximum)

function cache_() { return CacheService.getScriptCache(); }
function cget_(k) { try { var v = cache_().get(k); return v ? JSON.parse(v) : null; } catch (e) { return null; } }
function cput_(k, v) { try { cache_().put(k, JSON.stringify(v), TEST_TTL); } catch (e) {} }
/* token check without reading the Roster sheet on every poll */
function authFast_(klass, name, token) {
  var k = 'tok:' + norm_(klass) + '|' + norm_(name), c = cget_(k);
  if (c && c.t === token && token) return { klass: c.k, name: c.n };
  var st = authed_(klass, name, token); if (!st) return null;
  var who = { klass: String(st.v[0]), name: String(st.v[1]) };
  cput_(k, { t: token, k: who.klass, n: who.name });
  return who;
}
/* TESTLIVE / TESTREL live in script properties (the record) and in the cache (what every poll reads: property reads have a
 * daily quota and every signed-in student polls every 10 s) */
function cachedProp_(p) { var c = cget_('P:' + p); if (c && typeof c === 'object') return c; var v = list_(p); v = (v && typeof v === 'object') ? v : {}; cput_('P:' + p, v); return v; }
function saveProp_(p, v) { save_(p, v); cput_('P:' + p, v); }
function testLive_() { return cachedProp_('TESTLIVE'); }
function testRel_() { return cachedProp_('TESTREL'); }
function recKey_(sid, name) { return 'tl:' + sid + ':' + norm_(name); }
function parseDef_(s) { try { var d = typeof s === 'string' ? JSON.parse(s) : s; return d && typeof d === 'object' ? d : null; } catch (e) { return null; } }
function cleanDef_(d) {
  d = d || {};
  var items = (Array.isArray(d.items) ? d.items : []).slice(0, 80).map(function (x) { return { l: clean_(x && x.l, 20), i: clean_(x && x.i, 16) }; }).filter(function (x) { return x.l && x.i; });
  return { title: clean_(d.title || 'Test', 80) || 'Test', kind: d.kind === 'exit' ? 'exit' : 'test', minutes: Math.max(0, Math.min(240, Math.round(Number(d.minutes) || 0))),
    timing: ['period', 'minutes', 'none'].indexOf(d.timing) >= 0 ? d.timing : 'period',
    calc: d.calc !== false, shuffle: !!d.shuffle, levels: d.levels !== false, unit: Math.max(0, Math.min(20, Math.round(Number(d.unit) || 0))), items: items };
}
function sessionDef_(sid) {
  var c = cget_('tsdef:' + sid); if (c) return c;
  var rs = rows_('TestSessions'); for (var i = rs.length - 1; i >= 0; i--) if (rs[i][0] === sid) { var d = parseDef_(rs[i][8]); if (d) { cput_('tsdef:' + sid, d); return d; } }
  return null;
}
function liveKey_(klass, who) { return norm_(klass) + (who ? '|' + norm_(who) : ''); }
/* the live session for this student: a retest of their own first, else the class's */
function liveFor_(klass, name) { var all = testLive_(), l = name ? all[liveKey_(klass, name)] : null; if (l && l.id) return l; l = all[norm_(klass)]; return l && l.id ? l : null; }
function liveIs_(klass, name, sid) { var all = testLive_(), a = all[liveKey_(klass, name)], b = all[norm_(klass)]; return !!((a && a.id === sid) || (b && b.id === sid)); }

/* ---------------- student side ---------------- */
function tcheck_(p) {
  var who = authFast_(p['class'], p.name, p.token); if (!who) return { ok: false, error: 'badtoken' };
  var live = liveFor_(who.klass, who.name), rel = testRel_()[norm_(who.klass)] || 0, conf = {};
  String(p.pend || '').split(',').slice(0, 10).forEach(function (sid) { sid = clean_(sid, 40); if (!sid) return; var r = cget_(recKey_(sid, who.name)); if (r) conf[sid] = { st: r.st, rev: r.rev || 0, saved: !!r.saved }; });
  if (!live) return { ok: true, live: null, rel: rel, conf: conf, now: Date.now() };
  var def = sessionDef_(live.id), me = cget_(recKey_(live.id, who.name)), n = norm_(who.name);
  var out = { ok: true, now: Date.now(), rel: rel, conf: conf, live: { id: live.id, launched: live.launched, ending: !!live.ending, def: def, endsAt: live.endsAt || 0,
    extra: (Number((live.extra || {})['*']) || 0) + (Number((live.extra || {})[n]) || 0), unlock: Number((live.unlock || {})[n]) || 0, submit: Number((live.submit || {})[n]) || 0 } };
  if (me) { out.me = { st: me.st, dev: me.dev, used: me.used, unlockN: me.unlockN || 0, started: me.started, rev: me.rev || 0, saved: !!me.saved }; if (p.full) { out.me.ans = me.ans || {}; out.me.leaves = me.leaves || 0; out.me.order = me.order || null; } }
  return out;
}
function myResults_(p) {
  var who = authFast_(p['class'], p.name, p.token); if (!who) return { ok: false, error: 'badtoken' };
  var k = norm_(who.klass), n = norm_(who.name), sess = {};
  rows_('TestSessions').forEach(function (r) { if (norm_(r[2]) === k && r[7]) sess[r[0]] = { id: r[0], title: r[3], kind: r[4], launched: ms_(r[5]), released: ms_(r[7]), def: parseDef_(r[8]) }; });
  var out = [];
  rows_('TestResults').forEach(function (r) {
    var s = sess[r[1]]; if (!s || norm_(r[3]) !== n) return;
    var ans = {}; try { ans = JSON.parse(r[10] || '{}'); } catch (e) {}
    out.push({ id: s.id, title: s.title, kind: s.kind, launched: s.launched, released: s.released, def: s.def, status: r[4], answers: ans, marks: String(r[11] || ''), score: r[12], total: r[13] });
  });
  out.sort(function (a, b) { return b.launched - a.launched; });
  return { ok: true, results: out };
}
/* POST { kind:'test', class, name, token, device, session, st, cur, ans, used, leaves, started, unlockN, order, fs, final } */
function testPost_(body) {
  var who = authFast_(body['class'], body.name, body.token); if (!who) return { ok: false, error: 'badtoken' };
  var sid = clean_(body.session, 40); if (!sid) return { ok: false, error: 'no session' };
  var def = sessionDef_(sid); if (!def) return { ok: false, error: 'unknown session' };
  var st = ['writing', 'submitted', 'left', 'time', 'ended', 'forced'].indexOf(body.st) >= 0 ? body.st : 'writing';
  var now = Date.now(), key = recKey_(sid, who.name), prev = cget_(key) || {};
  if (prev.st && prev.st !== 'writing' && st === 'writing' && (Number(body.unlockN) || 0) <= (prev.unlockN || 0)) return { ok: false, error: 'closed' }; // finished and not unlocked since
  if (st !== 'writing' && prev.st && prev.st !== 'writing' && (Number(body.rev) || 0) < (prev.rev || 0)) return { ok: true, stale: true }; // an older copy of a final we already have
  if (st === 'writing' && !liveIs_(who.klass, who.name, sid)) return { ok: false, error: 'not live' };
  var ans = body.ans && typeof body.ans === 'object' ? body.ans : (prev.ans || {}), answered = 0;
  Object.keys(ans).forEach(function (k) { if (ans[k] && ans[k].t) answered++; });
  var rec = { st: st, cur: Number(body.cur) || 0, n: answered, ans: ans, used: Math.max(0, Number(body.used) || 0), leaves: Number(body.leaves) || 0, at: now, dev: clean_(body.device, 40),
    started: Number(body.started) || prev.started || now, unlockN: Number(body.unlockN) || 0, order: Array.isArray(body.order) ? body.order.slice(0, 80) : (prev.order || null), fs: !!body.fs,
    done: st === 'writing' ? 0 : (prev.done && prev.st === st ? prev.done : now), why: clean_(body.why, 40), rev: Number(body.rev) || 0, saved: false };
  if (st === 'writing') { cput_(key, rec); return { ok: true }; }
  // a final copy: write the sheet first, and only then tell the cache (and so the student's device) it is safe
  var lock = LockService.getScriptLock();
  try { lock.waitLock(25000); } catch (e) { rec.saved = false; cput_(key, rec); return { ok: false, error: 'busy' }; }
  try { upsertResult_(sid, who.klass, who.name, rec); rec.saved = true; } catch (e) { rec.saved = false; }
  finally { lock.releaseLock(); }
  cput_(key, rec);
  return { ok: rec.saved };
}
function ansJson_(ans) {
  var txt = JSON.stringify(ans); if (txt.length <= 48000) return txt;
  var slim = {}; Object.keys(ans).forEach(function (k) { slim[k] = { r: ans[k].r, h: ans[k].h }; }); txt = JSON.stringify(slim); if (txt.length <= 48000) return txt;
  var out = { __trunc: 1 }; Object.keys(slim).forEach(function (k) { var t = JSON.stringify(out); var add = JSON.stringify(slim[k]); if (t.length + add.length + k.length + 6 < 48000) out[k] = slim[k]; });
  return JSON.stringify(out);
}
function resultRow_(sid, name) {
  var sh = sheet_('TestResults'), key = sid + '|' + norm_(name), last = sh.getLastRow();
  if (last > 1) { var ks = sh.getRange(2, 1, last - 1, 5).getValues(); for (var i = ks.length - 1; i >= 0; i--) if (ks[i][0] === key) return { row: i + 2, st: ks[i][4] }; }
  return null;
}
function upsertResult_(sid, klass, name, rec) {
  var sh = sheet_('TestResults'), key = sid + '|' + norm_(name), last = sh.getLastRow(), row = 0;
  if (last > 1) { var ks = sh.getRange(2, 1, last - 1, 1).getValues(); for (var i = ks.length - 1; i >= 0; i--) if (ks[i][0] === key) { row = i + 2; break; } }
  var txt = ansJson_(rec.ans || {});
  var vals = [key, sid, klass, name, rec.st, rec.started ? new Date(rec.started) : '', rec.done ? new Date(rec.done) : '', Math.round((rec.used || 0) / 1000), rec.leaves || 0, rec.dev || '', txt];
  if (row) { sh.getRange(row, 1, 1, vals.length).setValues([vals]); sh.getRange(row, 15).setValue(new Date()); }
  else sh.getRange(sh.getLastRow() + 1, 1, 1, COLS.TestResults.length).setValues([vals.concat(['', '', '', new Date()])]);
}

/* ---------------- teacher side ---------------- */
function testsList_() {
  return { ok: true, tests: rows_('Tests').map(function (r) { return { id: r[0], title: r[1], kind: r[2], updated: ms_(r[3]), def: parseDef_(r[4]) }; }), live: testLive_() };
}
function saveTest_(id, defJson) {
  var def = cleanDef_(parseDef_(defJson)); if (!def.items.length) return { ok: false, error: 'no questions' };
  var lock = LockService.getScriptLock(); lock.waitLock(20000);
  try {
    var sh = sheet_('Tests'), rs = rows_('Tests'), row = 0;
    id = clean_(id, 30); if (id) rs.forEach(function (r, i) { if (r[0] === id) row = i + 2; }); else id = 'T' + Date.now().toString(36);
    var vals = [id, def.title, def.kind, new Date(), JSON.stringify(def)];
    if (row) sh.getRange(row, 1, 1, vals.length).setValues([vals]); else sh.getRange(sh.getLastRow() + 1, 1, 1, vals.length).setValues([vals]);
    return { ok: true, id: id, def: def };
  } finally { lock.releaseLock(); }
}
function delTest_(id) {
  var lock = LockService.getScriptLock(); lock.waitLock(20000);
  try { var sh = sheet_('Tests'), rs = rows_('Tests'); for (var i = rs.length - 1; i >= 0; i--) if (rs[i][0] === id) sh.deleteRow(i + 2); return { ok: true }; }
  finally { lock.releaseLock(); }
}
function launch_(klass, testId, who) {
  var c = classOf_(klass); if (!c) return { ok: false, error: 'unknown class' };
  var t = null; rows_('Tests').forEach(function (r) { if (r[0] === testId) t = { id: r[0], def: parseDef_(r[4]) }; });
  if (!t || !t.def) return { ok: false, error: 'unknown test' };
  var lock = LockService.getScriptLock(); lock.waitLock(20000);
  try {
    var lk = who ? liveKey_(c.code, who) : c.code;
    var all = list_('TESTLIVE') || {}; if (all[lk] && all[lk].id) return { ok: false, error: 'live', live: all[lk] };
    var sid = 'S' + Date.now().toString(36), now = Date.now();
    sheet_('TestSessions').appendRow([sid, t.id, c.code, t.def.title, t.def.kind, new Date(now), '', '', JSON.stringify(t.def), who || '']);
    cput_('tsdef:' + sid, t.def);
    all[lk] = { id: sid, test: t.id, title: t.def.title, kind: t.def.kind, launched: now, ending: false, extra: {}, unlock: {}, submit: {} };
    // "until the end of class" (the default): the end of the class period that's on now; none outside class time
    if ((t.def.timing || 'period') === 'period') all[lk].endsAt = periodEnd_(blockFor_(c.code), noSchool_(), now);
    if (who) all[lk].who = who;
    saveProp_('TESTLIVE', all);
    return { ok: true, live: all[lk] };
  } finally { lock.releaseLock(); }
}
function tlive_(klass, who) {
  var live = who ? testLive_()[liveKey_(klass, who)] : liveFor_(klass), names = rosterRows_(klass).map(function (x) { return String(x.v[1]); });
  if (live && !live.id) live = null;
  if (who) names = names.filter(function (n) { return norm_(n) === norm_(who); });
  if (!live) return { ok: true, live: null, names: names, now: Date.now() };
  var keys = names.map(function (n) { return recKey_(live.id, n); }), got = {};
  try { got = cache_().getAll(keys) || {}; } catch (e) { got = {}; }
  var recs = {}; names.forEach(function (n, i) { var v = got[keys[i]]; if (v) { try { recs[n] = JSON.parse(v); } catch (e) {} } });
  return { ok: true, live: live, def: sessionDef_(live.id), recs: recs, names: names, now: Date.now() };
}
/* op: unlock | time | submit | end | close | resume (cancel end)
 * unlock takes one student (name) or several at once (names: a JSON list), so unlocking a whole group is one request and
 * one write. When the lock stays busy the answer is { error: 'busy' } and the ledger tries again by itself. */
function tctl_(klass, op, name, mins, who, names) {
  var lock = LockService.getScriptLock(); if (!lock.tryLock(15000)) return { ok: false, error: 'busy' };
  try {
    var all = list_('TESTLIVE') || {}, k = liveKey_(klass, who), live = all[k]; if (!live) return { ok: false, error: 'no live test' };
    var n = norm_(name || ''); live.extra = live.extra || {}; live.unlock = live.unlock || {}; live.submit = live.submit || {};
    if (op === 'unlock') {
      var list = []; try { list = names ? JSON.parse(names) : []; } catch (e) { list = []; }
      list = (Array.isArray(list) ? list : []).map(function (x) { return norm_(x); }).filter(function (x) { return x; }).slice(0, 80);
      if (n && list.indexOf(n) < 0) list.push(n);
      if (!list.length) return { ok: false, error: 'no student' };
      list.forEach(function (m) { live.unlock[m] = (live.unlock[m] || 0) + 1; if (Number(mins)) live.extra[m] = (live.extra[m] || 0) + Number(mins); });
    }
    else if (op === 'time') live.extra[n || '*'] = (live.extra[n || '*'] || 0) + (Number(mins) || 0);
    else if (op === 'submit') {
      if (!n) return { ok: false, error: 'no student' }; live.submit[n] = (live.submit[n] || 0) + 1;
      var who2 = findStudent_(klass, name), rk = who2 ? recKey_(live.id, who2.v[1]) : '', rc = rk ? cget_(rk) : null;
      if (rc && rc.st === 'writing') { rc.st = 'forced'; rc.why = 'submitted by the teacher'; rc.done = Date.now(); rc.rev = (rc.rev || 0) + 1; upsertResult_(live.id, String(who2.v[0]), String(who2.v[1]), rc); rc.saved = true; cput_(rk, rc); }
    }
    else if (op === 'end') live.ending = true;
    else if (op === 'resume') live.ending = false;
    else if (op === 'close') {
      delete all[k]; saveProp_('TESTLIVE', all);
      var sh = sheet_('TestSessions'), rs = rows_('TestSessions');
      for (var i = rs.length - 1; i >= 0; i--) if (rs[i][0] === live.id) { sh.getRange(i + 2, 7).setValue(new Date()); break; }
      if (who) retestsDone_(live.id);
      // anyone still writing when the test is closed: keep what the cache has (they were told to stop)
      rosterRows_(klass).forEach(function (x) {
        if (who && norm_(x.v[1]) !== norm_(who)) return;
        var rk = recKey_(live.id, x.v[1]), rec = cget_(rk); if (!rec) return;
        if (rec.st === 'writing') { var have = resultRow_(live.id, x.v[1]); if (have && have.st && have.st !== 'writing') return; rec.st = 'ended'; rec.done = Date.now(); }
        else if (rec.saved) return;
        upsertResult_(live.id, String(x.v[0]), String(x.v[1]), rec); rec.saved = true; cput_(rk, rec);
      });
      return { ok: true, closed: live.id };
    } else return { ok: false, error: 'bad op' };
    all[k] = live; saveProp_('TESTLIVE', all);
    return { ok: true, live: live };
  } finally { lock.releaseLock(); }
}
function sessions_(klass) {
  var k = norm_(klass), counts = {};
  rows_('TestResults').forEach(function (r) { if (norm_(r[2]) === k) counts[r[1]] = (counts[r[1]] || 0) + 1; });
  return { ok: true, sessions: rows_('TestSessions').filter(function (r) { return norm_(r[2]) === k; }).map(function (r) {
    return { id: r[0], test: r[1], title: r[3], kind: r[4], launched: ms_(r[5]), closed: ms_(r[6]), released: ms_(r[7]), results: counts[r[0]] || 0, student: String(r[9] || ''), makeup: !!(r[9] && String(r[8]).indexOf('"makeup":1') >= 0) }; }).reverse() };
}
function tresults_(sid) {
  var s = null; rows_('TestSessions').forEach(function (r) { if (r[0] === sid) s = { id: r[0], test: r[1], 'class': r[2], title: r[3], kind: r[4], launched: ms_(r[5]), closed: ms_(r[6]), released: ms_(r[7]), def: parseDef_(r[8]), student: String(r[9] || '') }; });
  if (!s) return { ok: false, error: 'unknown session' };
  var rows = rows_('TestResults').filter(function (r) { return r[1] === sid; }).map(function (r) {
    var ans = {}; try { ans = JSON.parse(r[10] || '{}'); } catch (e) {}
    return { name: r[3], status: r[4], started: ms_(r[5]), submitted: ms_(r[6]), used: Number(r[7]) || 0, leaves: Number(r[8]) || 0, device: r[9], answers: ans, marks: String(r[11] || ''), score: r[12], total: r[13] };
  });
  var names = rosterRows_(s['class']).map(function (x) { return String(x.v[1]); });
  if (s.student) names = names.filter(function (n) { return norm_(n) === norm_(s.student); });
  return { ok: true, session: s, rows: rows, names: names };
}
/* data = { name: { m: 'cwfb…' (one letter per question, upper case = teacher override), s: score, t: total } } */
function setMarks_(sid, data) {
  var d = parseDef_(data) || {}, lock = LockService.getScriptLock(); lock.waitLock(20000);
  try {
    var sh = sheet_('TestResults'), rs = rows_('TestResults'), n = 0;
    rs.forEach(function (r, i) { if (r[1] !== sid) return; var x = d[r[3]]; if (!x) return; sh.getRange(i + 2, 12, 1, 4).setValues([[clean_(x.m, 600), Number(x.s) || 0, Number(x.t) || 0, new Date()]]); n++; });
    return { ok: true, saved: n };
  } finally { lock.releaseLock(); }
}
function release_(sid, on) {
  var lock = LockService.getScriptLock(); lock.waitLock(20000);
  try {
    var sh = sheet_('TestSessions'), rs = rows_('TestSessions'), klass = '';
    for (var i = rs.length - 1; i >= 0; i--) if (rs[i][0] === sid) { sh.getRange(i + 2, 8).setValue(on ? new Date() : ''); klass = norm_(rs[i][2]); break; }
    if (!klass) return { ok: false, error: 'unknown session' };
    var rel = list_('TESTREL') || {}; rel[klass] = (rel[klass] || 0) + 1; saveProp_('TESTREL', rel);
    return { ok: true };
  } finally { lock.releaseLock(); }
}

/* ============================================================
 * RETESTS
 * When a student has done every required question in a unit without seeing a solution (and, after a retest, every
 * extra practice question too), the practice site lets them request a retest. Requests show in the Teacher Ledger's
 * Retests tab; the teacher launches a test for that one student (launch_ with who), and closing it marks the
 * request written.
 *   Retests   id, class, name, unit, requested, status (requested | open | done | dismissed | cancelled), session,
 *             updated, test, info (what the student's device reported: required / extra counts),
 *             grant ('open' when the student asked through a unit the teacher opened, '' when the practice unlocked it)
 * A student has at most one request waiting or open at a time (any unit).
 * OPEN UNITS (2026-11-19): the teacher can open units for retesting from the ledger (one class or every class), so any
 * student can ask for a retest in that unit without finishing the practice. Still one request at a time.
 * Script property RETESTOPEN: { classCode: [1, 2, 3, 4] }.
 * LAUNCHING SEVERAL (2026-11-19): launchretests opens retests for many requests in one go (a retest day).
 * ============================================================ */
COLS.Retests = ['id', 'class', 'name', 'unit', 'requested', 'status', 'session', 'updated', 'test', 'info', 'grant'];
function retestRows_() { return rows_('Retests').map(function (r, i) { return { row: i + 2, id: String(r[0]), klass: String(r[1]), name: String(r[2]), unit: Number(r[3]) || 0, requested: ms_(r[4]), status: String(r[5]), session: String(r[6] || ''), updated: ms_(r[7]), test: String(r[8] || ''), info: String(r[9] || ''), grant: String(r[10] || '') }; }); }
function retestOut_(x) { return { id: x.id, name: x.name, unit: x.unit, requested: x.requested, status: x.status, session: x.session, updated: x.updated, test: x.test, info: x.info, grant: x.grant }; }
function openings_() { var o = list_('RETESTOPEN'); return o && typeof o === 'object' && !Array.isArray(o) ? o : {}; }
function openFor_(klass) { // the class's open units, sorted (older form: a list of { units } openings)
  var o = openings_()[norm_(klass)], u = [];
  (Array.isArray(o) ? o : []).forEach(function (v) { (v && typeof v === 'object' ? v.units || [] : [v]).forEach(function (n) { n = Number(n); if (n >= 1 && n <= 20 && u.indexOf(n) < 0) u.push(n); }); });
  return u.sort(function (a, b) { return a - b; });
}
function pending_(x) { return x.status === 'requested' || x.status === 'open'; }
function myRetests_(p) {
  var who = authFast_(p['class'], p.name, p.token); if (!who) return { ok: false, error: 'badtoken' };
  var k = norm_(who.klass), n = norm_(who.name);
  return { ok: true, retests: retestRows_().filter(function (x) { return norm_(x.klass) === k && norm_(x.name) === n; }).map(retestOut_), open: openFor_(who.klass) };
}
/* ?action=reqretest&class&name&token&unit[&cancel=1][&info=…][&open=1 (asking through a unit the teacher opened)]
   Errors: 'pending' (a request for another unit is already waiting or open: one at a time), 'closed' (the teacher
   closed that unit before the request arrived) */
function reqRetest_(p) {
  var who = authFast_(p['class'], p.name, p.token); if (!who) return { ok: false, error: 'badtoken' };
  var unit = Math.round(Number(p.unit) || 0); if (unit < 1 || unit > 20) return { ok: false, error: 'bad unit' };
  var lock = LockService.getScriptLock(); lock.waitLock(20000);
  try {
    var k = norm_(who.klass), n = norm_(who.name), sh = sheet_('Retests'), now = new Date();
    var all = retestRows_().filter(function (x) { return norm_(x.klass) === k && norm_(x.name) === n; });
    var pend = all.filter(pending_), active = pend.filter(function (x) { return x.unit === unit; })[0];
    var out = function (o) { var m = myRetests_(p); o.retests = m.retests; o.open = m.open; return o; };
    if (p.cancel === '1') {
      if (!active || active.status !== 'requested') return { ok: false, error: 'nothing to cancel' };
      sh.getRange(active.row, 6, 1, 3).setValues([['cancelled', '', now]]);
    } else {
      if (active) return out({ ok: true, already: true });
      if (pend.length) return out({ ok: false, error: 'pending', unit: pend[0].unit });
      var grant = '';
      if (p.open === '1' || p.grant) {
        if (openFor_(who.klass).indexOf(unit) < 0) return out({ ok: false, error: 'closed' });
        grant = 'open';
      }
      header_('Retests');
      sh.appendRow(['R' + Date.now().toString(36), who.klass, who.name, unit, now, 'requested', '', now, '', clean_(p.info, 200), grant]);
    }
    return out({ ok: true });
  } finally { lock.releaseLock(); }
}
/* the Retests tab: every request for the class, and the finished tests of each requesting student (to show grades) */
function retests_(klass) {
  var c = classOf_(klass); if (!c) return { ok: false, error: 'unknown class' };
  var k = norm_(c.code), list = retestRows_().filter(function (x) { return norm_(x.klass) === k; }), names = {};
  list.forEach(function (x) { names[norm_(x.name)] = 1; });
  var sess = {}; rows_('TestSessions').forEach(function (r) { if (norm_(r[2]) === k && r[4] !== 'exit') sess[r[0]] = { id: r[0], test: r[1], title: r[3], launched: ms_(r[5]), closed: ms_(r[6]), released: ms_(r[7]), def: parseDef_(r[8]), student: String(r[9] || '') }; });
  var results = [];
  rows_('TestResults').forEach(function (r) {
    var s = sess[r[1]]; if (!s || !names[norm_(r[3])]) return;
    results.push({ session: s.id, name: String(r[3]), status: r[4], marks: String(r[11] || ''), score: r[12], total: r[13] });
  });
  var used = {}; results.forEach(function (x) { used[x.session] = 1; });
  return { ok: true, retests: list.map(retestOut_), results: results, sessions: Object.keys(used).map(function (id) { return sess[id]; }), live: testLive_(), open: openFor_(c.code) };
}
/* ?action=retestopen&class&op=add|remove&unit=N[&all=1]  (all: every class) → { ok, open: this class's open units } */
function retestOpen_(klass, op, unit, all) {
  var c = classOf_(klass); if (!c) return { ok: false, error: 'unknown class' };
  unit = Math.round(Number(unit)); if (!(unit >= 1 && unit <= 20)) return { ok: false, error: 'bad unit' };
  if (op !== 'add' && op !== 'remove') return { ok: false, error: 'bad op' };
  var lock = LockService.getScriptLock(); lock.waitLock(20000);
  try {
    var o = openings_(), codes = all ? classes_().map(function (x) { return x.code; }) : [c.code];
    codes.forEach(function (k) {
      var u = openFor_(k).filter(function (n) { return n !== unit; }); if (op === 'add') u.push(unit);
      if (u.length) o[k] = u.sort(function (a, b) { return a - b; }); else delete o[k];
    });
    save_('RETESTOPEN', o);
    return { ok: true, open: openFor_(c.code) };
  } finally { lock.releaseLock(); }
}
function retestSet_(id, status) {
  if (['dismissed', 'requested', 'done'].indexOf(status) < 0) return { ok: false, error: 'bad status' };
  var lock = LockService.getScriptLock(); lock.waitLock(20000);
  try {
    var rows = retestRows_(), x = rows.filter(function (r) { return r.id === id; })[0]; if (!x) return { ok: false, error: 'unknown request' };
    if (status === 'requested' && rows.some(function (r) { return r.id !== x.id && norm_(r.klass) === norm_(x.klass) && norm_(r.name) === norm_(x.name) && pending_(r); })) return { ok: false, error: x.name + ' already has another retest request waiting or open.' };
    sheet_('Retests').getRange(x.row, 6, 1, 3).setValues([[status, status === 'requested' ? '' : x.session, new Date()]]);
    return { ok: true };
  } finally { lock.releaseLock(); }
}
function launchRetest_(id, testId) {
  var x = retestRows_().filter(function (r) { return r.id === id; })[0]; if (!x) return { ok: false, error: 'unknown request' };
  if (x.status !== 'requested') return { ok: false, error: 'not requested' };
  var d = launch_(x.klass, testId, x.name); if (!d.ok) return d;
  var lock = LockService.getScriptLock(); lock.waitLock(20000);
  try { sheet_('Retests').getRange(x.row, 6, 1, 4).setValues([['open', d.live.id, new Date(), clean_(testId, 30)]]); } finally { lock.releaseLock(); }
  return d;
}
/* ?action=launchretests&class&items=[{ id: request id, test: test id }, …]: opens a retest for each request in one go,
   under one lock (a retest day). → { ok, done: [request ids], failed: [{ id, error }] } */
function launchRetests_(klass, items) {
  var c = classOf_(klass); if (!c) return { ok: false, error: 'unknown class' };
  try { items = JSON.parse(items || '[]'); } catch (e) { items = []; }
  if (!Array.isArray(items) || !items.length) return { ok: false, error: 'nothing to open' };
  var tests = {}; rows_('Tests').forEach(function (r) { tests[r[0]] = r[4]; });
  var defs = {}, byId = {}; retestRows_().forEach(function (x) { byId[x.id] = x; });
  var lock = LockService.getScriptLock(); lock.waitLock(30000);
  try {
    var all = list_('TESTLIVE') || {}, now = Date.now(), blk = blockFor_(c.code), ns = noSchool_(), end;
    var sess = [], upd = [], done = [], failed = [];
    items.slice(0, 200).forEach(function (it, i) {
      var x = byId[String(it && it.id)], tid = String(it && it.test || '');
      if (!x || norm_(x.klass) !== c.code) return failed.push({ id: it && it.id, error: 'unknown request' });
      if (x.status !== 'requested') return failed.push({ id: x.id, error: 'not requested' });
      if (!(tid in defs)) defs[tid] = tests[tid] ? parseDef_(tests[tid]) : null;
      var def = defs[tid]; if (!def) return failed.push({ id: x.id, error: 'unknown test' });
      var lk = liveKey_(c.code, x.name); if (all[lk] && all[lk].id) return failed.push({ id: x.id, error: 'live' });
      var sid = 'S' + (now + i).toString(36);
      sess.push([sid, tid, c.code, def.title, def.kind, new Date(now), '', '', JSON.stringify(def), x.name]);
      cput_('tsdef:' + sid, def);
      all[lk] = { id: sid, test: tid, title: def.title, kind: def.kind, launched: now, ending: false, extra: {}, unlock: {}, submit: {}, who: x.name };
      if ((def.timing || 'period') === 'period') { if (end === undefined) end = periodEnd_(blk, ns, now); all[lk].endsAt = end; }
      upd.push([x.row, sid, tid]); done.push(x.id);
    });
    if (sess.length) {
      var sh = sheet_('TestSessions'); sh.getRange(sh.getLastRow() + 1, 1, sess.length, sess[0].length).setValues(sess);
      saveProp_('TESTLIVE', all);
      var rs = sheet_('Retests'), when = new Date();
      upd.forEach(function (u) { rs.getRange(u[0], 6, 1, 4).setValues([['open', u[1], when, clean_(u[2], 30)]]); });
    }
    return { ok: true, done: done, failed: failed };
  } finally { lock.releaseLock(); }
}
/* the retest written in this session (called from tctl_ close, inside its lock) */
function retestsDone_(sid) {
  var sh = sheet_('Retests');
  retestRows_().forEach(function (x) { if (x.session === sid && x.status === 'open') sh.getRange(x.row, 6, 1, 3).setValues([['done', sid, new Date()]]); });
}

/* ============================================================
 * MISSED TESTS (Ryan, 2026-12-16)
 * The Teacher Ledger's Missed tests tab lists, for each test opened for a whole class, the students who didn't write it
 * (no result, or the test closed on them with nothing answered), until they write a makeup for it, a retest of that
 * unit, or the same test again (the ledger works that out from this reply; see teacher/missed.js). The
 * teacher opens a test for just those students (any saved version of that unit's test: the short one at lunch), one
 * or several at once; it runs alongside anything live for the class, like a retest. A student can be excused from a
 * test, which takes them off its list.
 *   missed       → the class's test sessions (not exit slips), who wrote each, the roster, excused, what's live
 *   launchfor    items = [{ name, test, for: the class sitting it makes up for }]: opens a test for each student, under one lock
 *   missedskip   op = add | remove, session, name: excuse a student from a test (or undo it)
 * Script property MISSEDSKIP: { classCode: ['session|student', …] }
 * ============================================================ */
function missedSkips_() { var o = list_('MISSEDSKIP'); return o && typeof o === 'object' && !Array.isArray(o) ? o : {}; }
function missed_(klass) {
  var c = classOf_(klass); if (!c) return { ok: false, error: 'unknown class' };
  var k = c.code, sess = {}, list = [];
  rows_('TestSessions').forEach(function (r) {
    if (norm_(r[2]) !== k || r[4] === 'exit') return;
    var s = { id: String(r[0]), test: String(r[1]), title: String(r[3]), launched: ms_(r[5]), closed: ms_(r[6]), def: parseDef_(r[8]), student: String(r[9] || '') };
    sess[s.id] = s; list.push(s);
  });
  var wrote = [];
  rows_('TestResults').forEach(function (r) {
    if (!sess[r[1]]) return;
    var n = -1; // answered questions: counted only for a test that closed on the student ('ended'); -1 = not counted
    if (String(r[4]) === 'ended') { n = 0; try { var a = JSON.parse(r[10] || '{}'); Object.keys(a).forEach(function (q) { if (a[q] && (a[q].t || a[q].r)) n++; }); } catch (e) { n = 0; } }
    wrote.push({ session: String(r[1]), name: String(r[3]), status: String(r[4]), n: n });
  });
  var roster = rosterRows_(k).map(function (x) { return { name: String(x.v[1]), first: ms_(x.v[4]), last: ms_(x.v[5]) }; });
  return { ok: true, sessions: list, wrote: wrote, roster: roster, skip: missedSkips_()[k] || [], live: testLive_(), now: Date.now() };
}
function launchFor_(klass, items) {
  var c = classOf_(klass); if (!c) return { ok: false, error: 'unknown class' };
  try { items = JSON.parse(items || '[]'); } catch (e) { items = []; }
  if (!Array.isArray(items) || !items.length) return { ok: false, error: 'nothing to open' };
  var tests = {}; rows_('Tests').forEach(function (r) { tests[r[0]] = r[4]; });
  var names = {}; rosterRows_(c.code).forEach(function (x) { names[norm_(x.v[1])] = String(x.v[1]); });
  var defs = {}, lock = LockService.getScriptLock(); lock.waitLock(30000);
  try {
    var all = list_('TESTLIVE') || {}, now = Date.now(), blk = blockFor_(c.code), ns = noSchool_(), end;
    var sess = [], done = [], failed = [];
    items.slice(0, 200).forEach(function (it, i) {
      var name = names[norm_(it && it.name)], tid = String(it && it.test || '');
      if (!name) return failed.push({ name: it && it.name, error: 'not on the class list' });
      if (!(tid in defs)) defs[tid] = tests[tid] ? JSON.stringify(parseDef_(tests[tid])) : null;
      if (!defs[tid] || defs[tid] === 'null') return failed.push({ name: name, error: 'unknown test' });
      // marked, so the ledger calls it a makeup (not a retest) and knows which class sitting it makes up for
      var def = JSON.parse(defs[tid]); def.makeup = 1; def.makeupFor = clean_(it.for, 40);
      var lk = liveKey_(c.code, name); if (all[lk] && all[lk].id) return failed.push({ name: name, error: 'live' });
      var sid = 'S' + (now + i).toString(36);
      sess.push([sid, tid, c.code, def.title, def.kind, new Date(now), '', '', JSON.stringify(def), name]);
      cput_('tsdef:' + sid, def);
      all[lk] = { id: sid, test: tid, title: def.title, kind: def.kind, launched: now, ending: false, extra: {}, unlock: {}, submit: {}, who: name, makeup: 1, makeupFor: def.makeupFor };
      if ((def.timing || 'period') === 'period') { if (end === undefined) end = periodEnd_(blk, ns, now); all[lk].endsAt = end; }
      done.push(name);
    });
    if (sess.length) { var sh = sheet_('TestSessions'); sh.getRange(sh.getLastRow() + 1, 1, sess.length, sess[0].length).setValues(sess); saveProp_('TESTLIVE', all); }
    return { ok: true, done: done, failed: failed };
  } finally { lock.releaseLock(); }
}
function missedSkip_(klass, op, sid, name) {
  var c = classOf_(klass); if (!c) return { ok: false, error: 'unknown class' };
  if (op !== 'add' && op !== 'remove') return { ok: false, error: 'bad op' };
  sid = clean_(sid, 40); var st = findStudent_(c.code, name); if (!sid || !st) return { ok: false, error: 'unknown student' };
  var lock = LockService.getScriptLock(); lock.waitLock(20000);
  try {
    var o = missedSkips_(), key = sid + '|' + norm_(st.v[1]), cur = (o[c.code] || []).filter(function (x) { return x !== key; });
    if (op === 'add') cur.push(key);
    if (cur.length) o[c.code] = cur.slice(-2000); else delete o[c.code];
    save_('MISSEDSKIP', o);
    return { ok: true, skip: o[c.code] || [] };
  } finally { lock.releaseLock(); }
}
