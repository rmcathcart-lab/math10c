// A small in-memory Apps Script for running backend/Code.gs under Node (tests/dash_inc_test.js, tests/dash_inc_server.js).
var fs = require('fs'), vm = require('vm'), path = require('path');
var ROOT = path.join(__dirname, '..');
/* ---------------- a small Apps Script ---------------- */
var READ = { cells: 0, calls: 0, writes: 0 };
function Sheet(name) { this.name = name; this.data = []; }
Sheet.prototype.getLastRow = function () { return this.data.length; };
Sheet.prototype.getLastColumn = function () { return this.data.reduce(function (m, r) { return Math.max(m, r.length); }, 0); };
Sheet.prototype.appendRow = function (r) { READ.writes++; this.data.push(r.slice()); return this; };
Sheet.prototype.deleteRow = function (n) { this.data.splice(n - 1, 1); };
Sheet.prototype.setFrozenRows = function () {};
Sheet.prototype.getRange = function (row, col, nr, nc) { return new Range(this, row, col, nr || 1, nc || 1); };
function clone(v) { return v instanceof Date ? new Date(v.getTime()) : v; }
function Range(sh, row, col, nr, nc) { this.sh = sh; this.row = row; this.col = col; this.nr = nr; this.nc = nc; }
Range.prototype.getValues = function () {
  READ.calls++; READ.cells += this.nr * this.nc; if (this.nc === 1 && this.col === 12) READ.state = (READ.state || 0) + this.nr; var out = [];
  for (var i = 0; i < this.nr; i++) { var r = this.sh.data[this.row - 1 + i] || [], o = []; for (var j = 0; j < this.nc; j++) o.push(r[this.col - 1 + j] == null ? '' : clone(r[this.col - 1 + j])); out.push(o); }
  return out;
};
Range.prototype.getValue = function () { return this.getValues()[0][0]; };
Range.prototype.setValues = function (v) {
  READ.writes++;
  for (var i = 0; i < this.nr; i++) { var r = this.sh.data[this.row - 1 + i] || (this.sh.data[this.row - 1 + i] = []); for (var j = 0; j < this.nc; j++) r[this.col - 1 + j] = clone(v[i][j]); }
  return this;
};
Range.prototype.setValue = function (v) { return this.setValues([[v]]); };
Range.prototype.setFontWeight = function () { return this; };
function Book(id) { this.id = id; this.sheets = {}; }
Book.prototype.getId = function () { return this.id; };
Book.prototype.getSheetByName = function (n) { return this.sheets[n] || null; };
Book.prototype.insertSheet = function (n) { return (this.sheets[n] = new Sheet(n)); };
var BOOKS = {};
var props = {}, cache = {};
var NOW = { t: Date.parse('2026-09-02T09:00:00-06:00') };
var ctx = {
  console: console, JSON: JSON, Math: Math,
  SpreadsheetApp: { openById: function (id) { return BOOKS[id] || (BOOKS[id] = new Book(id)); }, create: function () { var b = new Book('book' + Object.keys(BOOKS).length); BOOKS[b.id] = b; return b; } },
  PropertiesService: { getScriptProperties: function () { return {
    getProperty: function (k) { return k in props ? props[k] : null; }, setProperty: function (k, v) { props[k] = String(v); return this; },
    setProperties: function (o) { Object.keys(o).forEach(function (k) { props[k] = String(o[k]); }); return this; }, deleteProperty: function (k) { delete props[k]; return this; },
    getProperties: function () { return Object.assign({}, props); } }; } },
  CacheService: { getScriptCache: function () { return {
    get: function (k) { return k in cache ? cache[k] : null; }, put: function (k, v) { cache[k] = String(v); }, remove: function (k) { delete cache[k]; },
    getAll: function (ks) { var o = {}; ks.forEach(function (k) { if (k in cache) o[k] = cache[k]; }); return o; }, putAll: function (o) { Object.keys(o).forEach(function (k) { cache[k] = String(o[k]); }); },
    removeAll: function (ks) { ks.forEach(function (k) { delete cache[k]; }); } }; } },
  LockService: { getScriptLock: function () { return { tryLock: function () { return true; }, waitLock: function () {}, releaseLock: function () {} }; } },
  Utilities: { sleep: function () {}, getUuid: function () { return require('crypto').randomUUID(); },
    DigestAlgorithm: { SHA_256: 'sha256', MD5: 'md5', SHA_1: 'sha1' }, Charset: { UTF_8: 'utf8' },
    computeDigest: function (alg, s) { return Array.from(require('crypto').createHash(alg).update(String(s), 'utf8').digest()).map(function (b) { return b > 127 ? b - 256 : b; }); },
    computeHmacSha256Signature: function (v, k) { return Array.from(require('crypto').createHmac('sha256', String(k)).update(String(v), 'utf8').digest()).map(function (b) { return b > 127 ? b - 256 : b; }); },
    base64Encode: function (b) { return Buffer.from((Array.isArray(b) ? b : Buffer.from(String(b))).map(function (x) { return x & 255; })).toString('base64'); },
    base64EncodeWebSafe: function (b) { return Buffer.from((Array.isArray(b) ? b : Array.from(Buffer.from(String(b)))).map(function (x) { return x & 255; })).toString('base64').replace(/\+/g, '-').replace(/\//g, '_'); },
    formatDate: function (d, tz, f) {
    var x = new Date(d.getTime() - 6 * 3600000); function p(n) { return (n < 10 ? '0' : '') + n; }
    return f.replace('yyyy', x.getUTCFullYear()).replace('MM', p(x.getUTCMonth() + 1)).replace('dd', p(x.getUTCDate())).replace('HH', p(x.getUTCHours())).replace('mm', p(x.getUTCMinutes())); } },
  ContentService: { MimeType: { JSON: 'json', JAVASCRIPT: 'js' }, createTextOutput: function (t) { return { t: t, setMimeType: function () { return this; } }; } },
  Logger: { log: function () {} }, Session: { getScriptTimeZone: function () { return 'America/Edmonton'; } }
};
vm.createContext(ctx);
vm.runInContext('Date.now = function () { return __NOW.t; };', Object.assign(ctx, { __NOW: NOW }));
vm.runInContext(fs.readFileSync(process.env.GAS_CODE || path.join(ROOT, 'backend/Code.gs'), 'utf8'), ctx, { filename: 'Code.gs' });   // GAS_CODE: another copy (tests/checkin_rows_test.js)
props.SHEET_ID = 'ledger1'; props.TEACHER_KEY = 'k';
module.exports = { ctx: ctx, READ: READ, BOOKS: BOOKS, NOW: NOW, props: props, cache: cache };
