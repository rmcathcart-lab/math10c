"""A student's page sending to the ledger (js/ledger.js, 2026-12-01), end to end: the real student site against the real
backend/Code.gs (tests/dash_inc_server.js). A signed-in student works in a lesson while answers are logged every 2 s; the
ledger is quick, then slow (20 s a check-in), then turns sends away (as Google does when 30 are running), then is quick
again. Then the page closes while its last send is turned away, and the site is opened again; then the ledger loses the
student's saved work and the site is opened again. Checked: one send at a time, answers batched, every answer in the
Attempts sheet exactly once, saved work arrives, the latest "where I am" arrives, the closing send arrives on the next
visit, the lost saved work is sent again on the next visit, no page errors.
  node tests/dash_inc_server.js 8790 b &   python3 -m http.server 8821 &   python3 tests/student_send_e2e.py"""
import asyncio, json, os, re, sys, urllib.request, urllib.parse
from playwright.async_api import async_playwright
BASE, API = os.environ.get('BASE', 'http://localhost:8821/'), os.environ.get('API', 'http://localhost:8790/')
NS = (re.search(r"var P = '([^']*)'", open('js/ns.js').read()) if os.path.exists('js/ns.js') else None)
NS = NS.group(1) if NS else ''
SITE = re.search(r"siteName: '([^']+)'", open('js/config.js').read()).group(1)
CONFIG = "var HW_CONFIG = { siteName: '%s', backend: '%s' };" % (SITE, API)
LESSON = sorted(f[:-3] for f in os.listdir('js/lessons') if re.match(r'u\d+l\d+\.js$', f))[0]
def get(path): return json.loads(urllib.request.urlopen(API + path).read())
async def main():
    fails = []
    def ok(c, m):
        if not c: fails.append(m); print('FAIL', m)
    name = 'Student C Test'
    r = get('?' + urllib.parse.urlencode({'action': 'setpin', 'class': 'b', 'name': name, 'pin': '4321', 'device': 'e2e'}))
    ok(r.get('ok') and r.get('token'), 'a PIN for the test student: %s' % r.get('error'))
    sess = json.dumps({'klass': 'b', 'name': name, 'token': r.get('token'), 'label': 'Block B'})
    async with async_playwright() as p:
        b = await p.chromium.launch(); c = await b.new_context(viewport={'width': 1200, 'height': 850})
        await c.add_init_script("localStorage.setItem(%r, %r);" % (NS + 'hw:session', sess))
        await c.route('**/js/config.js', lambda r: r.fulfill(status=200, content_type='application/javascript', body=CONFIG))
        for pat in ('**/cdn.jsdelivr.net/**', '**/fonts.googleapis.com/**', '**/cdnjs.cloudflare.com/**'): await c.route(pat, lambda r: r.abort())
        pg = await c.new_page(); errs = []; pg.on('pageerror', lambda e: errs.append(str(e)))
        await pg.goto(BASE + '#/lesson/' + LESSON); await pg.wait_for_function("window.HW && HW.Ledger && HW.Ledger.session && HW.App && HW.App.cur && HW.App.cur().lesson", timeout=30000)
        await pg.wait_for_timeout(1500)
        start = len(get('__posts')['posts'])
        js = """n => { const L = HW.Ledger, c = HW.App.cur(); L.push({ t: 'attempt', lesson: c.lesson.id, item: 'e2e' + n, label: 'Q', outcome: 'O1', level: 1, verdict: n % 3 ? 'correct' : 'wrong', tryNo: 1, answer: 'x', prompt: 'p' }, n % 3 !== 0);
                     L.setStatus({ view: 'lesson', lesson: c.lesson.id, item: 'e2e' + n, label: 'Q' + n, away: false }, true); HW.App.pushProgress && HW.App.pushProgress(c.lesson.id); }"""
        n = 0
        async def work(secs):
            nonlocal n
            for _ in range(secs // 2): n += 1; await pg.evaluate(js, n); await pg.wait_for_timeout(2000)
        await work(40)                                 # a quick ledger
        get('__slow?ms=20000'); await work(60)          # a slow ledger: 20 s a check-in
        get('__slow?ms=0'); get('__refuse?n=4'); await work(40)   # Google turns the next 4 sends away
        await work(20); await pg.wait_for_timeout(70000)   # quick again, then everything due is sent
        P = get('__posts'); posts = P['posts'][start:]
        got = [a for x in posts for a in x['attempts'] if a.startswith('e2e')]
        print('sends: %d (%d with answers, %d with saved work); most at once: %d' % (len(posts), sum(1 for x in posts if x['attempts']), sum(1 for x in posts if x['progress']), P['maxOpen']))
        ok(P['maxOpen'] == 1, 'one send at a time (most at once: %d)' % P['maxOpen'])
        ok(got == ['e2e%d' % i for i in range(1, n + 1)], 'every answer arrives exactly once, in order (%d of %d)' % (len(got), n))
        dp = [x['at'] for x in posts if x['attempts']]
        ok(all(b2 - a2 >= 14000 for a2, b2 in zip(dp, dp[1:])), 'answers batched at least 15 s apart')
        ok(any(x['progress'] for x in posts), 'saved work arrives')
        ok(all('"ok":true' in x['answer'] for x in posts), 'the ledger accepted every send: %s' % [x['answer'] for x in posts if '"ok":true' not in x['answer']][:2])
        last = [x['status'] for x in posts if x['status']][-1]; ok(last and last.get('item') == 'e2e%d' % n, 'the latest "where I am" arrives (%s)' % (last or {}).get('item'))
        ok(P['refused'] >= 4, 'sends were turned away and sent again (%d)' % P['refused'])
        # the page closes while Google turns its last send away; the site is opened again
        get('__refuse?n=50')   # every send around the close is turned away
        await pg.evaluate("n => HW.Ledger.push({ t: 'attempt', lesson: HW.App.cur().lesson.id, item: 'e2e' + n, label: 'Q', verdict: 'correct', tryNo: 1 })", n + 1); n += 1
        await pg.close(); await asyncio.sleep(1); get('__refuse?n=0')
        ok(not any('e2e%d' % n in x['attempts'] for x in get('__posts')['posts']), 'the closing send was turned away')
        pg = await c.new_page(); pg.on('pageerror', lambda e: errs.append(str(e)))
        await pg.goto(BASE + '#/'); await pg.wait_for_timeout(9000)
        ok(any('e2e%d' % n in x['attempts'] for x in get('__posts')['posts']), 'opened again: the answer from the closing send arrives')
        # the ledger loses the student's saved work (as when a last save was turned away); the site is opened again
        get('__dropprog?name=' + urllib.parse.quote(name)); ok(get('__prog?name=' + urllib.parse.quote(name)) == [], 'the ledger has no saved work for the student')
        await pg.reload(); await pg.wait_for_timeout(15000)
        pr = get('__prog?name=' + urllib.parse.quote(name)); ok(len(pr) >= 1 and pr[0][0] == LESSON, 'opened again: the page sends the saved work the ledger was missing (%s)' % [r[0] for r in pr])
        stu = get('?action=student&key=k&class=b&name=' + urllib.parse.quote(name))
        inSheet = [a for a in json.dumps(stu.get('attempts', [])).split('"') if a.startswith('e2e')]
        ok(sorted(inSheet) == sorted('e2e%d' % i for i in range(1, n + 1)), 'the Attempts sheet holds each answer once (%d rows)' % len(inSheet))
        ok(not errs, 'no page errors %s' % errs[:3])
        await b.close()
    print('PASS' if not fails else '%d failed' % len(fails)); sys.exit(1 if fails else 0)
asyncio.run(main())
