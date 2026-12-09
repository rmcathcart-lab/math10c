"""Once the answer is shown, the student's own answer stays next to it (2026-12-09), end to end on the real student site.
A student gets a question wrong until the answer is shown. Checked: "Your answer" (what they typed) and "Correct answer"
side by side with the worked solution; still there after a reload; gone after "Try a new version"; the same in a
practice version; no page errors. Screenshots: tests/out/reveal_compare_*.png
  node tests/dash_inc_server.js 8790 b &   python3 -m http.server 8821 &   python3 tests/reveal_compare_e2e.py"""
import asyncio, json, os, re, sys, urllib.request, urllib.parse
from playwright.async_api import async_playwright
BASE, API = os.environ.get('BASE', 'http://localhost:8821/'), os.environ.get('API', 'http://localhost:8790/')
NS = (re.search(r"var P = '([^']*)'", open('js/ns.js').read()) if os.path.exists('js/ns.js') else None)
NS = NS.group(1) if NS else ''
SITE = re.search(r"siteName: '([^']+)'", open('js/config.js').read()).group(1)
CONFIG = "var HW_CONFIG = { siteName: '%s', backend: '%s' };" % (SITE, API)
OUT = 'tests/out'; os.makedirs(OUT, exist_ok=True)
def get(path): return json.loads(urllib.request.urlopen(API + path).read())
WRONG = '98765'
async def wrong_until_shown(pg):
    """answer wrong until the answer is shown; returns what was typed (or the option clicked)"""
    typed = None
    for _ in range(8):
        if await pg.locator('.qcard .feedback.shown').count(): return typed
        box = pg.locator('.qcard .qinput input[type=text], .qcard .qinput input:not([type]), .qcard .qinput input[type=number], .qcard .qinput textarea').first
        if await box.count():
            await box.fill(WRONG); typed = WRONG
        else:
            opts = pg.locator('.qcard .qinput button:not([disabled]), .qcard .qinput label')
            if not await opts.count(): return None
            await opts.nth(await opts.count() - 1).click(); typed = (await opts.nth(await opts.count() - 1).inner_text()).strip()
        await pg.click('.qcard .btn-check'); await pg.wait_for_timeout(500)
    return typed
async def main():
    fails = []
    def ok(c, m):
        if not c: fails.append(m); print('FAIL', m)
    name = 'Student D Test'
    r = get('?' + urllib.parse.urlencode({'action': 'setpin', 'class': 'b', 'name': name, 'pin': '4321', 'device': 'e2e'}))
    sess = json.dumps({'klass': 'b', 'name': name, 'token': r.get('token'), 'label': 'Block B'})
    async with async_playwright() as p:
        b = await p.chromium.launch(); c = await b.new_context(viewport={'width': 1100, 'height': 900})
        await c.add_init_script("if (!sessionStorage.getItem('seeded')) { localStorage.setItem(%r, %r); sessionStorage.setItem('seeded', '1'); }" % (NS + 'hw:session', sess))
        await c.route('**/js/config.js', lambda r: r.fulfill(status=200, content_type='application/javascript', body=CONFIG))
        for pat in ('**/fonts.googleapis.com/**',): await c.route(pat, lambda r: r.abort())
        pg = await c.new_page(); errs = []; pg.on('pageerror', lambda e: errs.append(str(e)))
        await pg.goto(BASE + '#/'); await pg.wait_for_function("window.HW && HW.lessons && HW.Ledger && HW.Ledger.session", timeout=30000)
        # questions with a typed answer (number / math / list): the first two lessons that have one
        found = await pg.evaluate("""() => { const out = []; for (const lid of Object.keys(HW.lessons)) { const L = HW.lessons[lid]; for (const it of (L.items || [])) { out.push([lid, it.id]); if (out.length > 400) return out; } } return out; }""")
        tried = 0; checked = 0
        for lid, iid in found:
            if checked >= 3 or tried >= 25: break
            tried += 1
            await pg.goto(BASE + '#/lesson/%s/%s' % (lid, iid)); await pg.wait_for_timeout(700)
            if not await pg.locator('.qcard .btn-check').count(): continue
            hasBox = await pg.locator('.qcard .qinput input[type=text], .qcard .qinput input:not([type]), .qcard .qinput input[type=number]').count()
            if not hasBox: continue
            typed = await wrong_until_shown(pg)
            if not typed or not await pg.locator('.qcard .feedback.shown').count(): continue
            checked += 1
            mine = (await pg.locator('.ans-compare .cmp-mine .ans-val').inner_text()) if await pg.locator('.ans-compare .cmp-mine').count() else ''
            right = await pg.locator('.ans-compare .cmp-right .ans-val').count()
            ok(WRONG in mine.replace(',', '').replace(' ', ''), '%s %s: "Your answer" shows what was typed (%r)' % (lid, iid, mine[:40]))
            ok(right == 1 and await pg.locator('.qcard details.solution[open]').count() == 1, '%s %s: the correct answer and the worked solution are there' % (lid, iid))
            if checked == 1:
                await pg.locator('.qcard').screenshot(path=OUT + '/reveal_compare_shown.png')
                await pg.wait_for_timeout(1200); await pg.reload()   # the page saves 0.6 s after a change
                await pg.wait_for_selector('.qcard .feedback.shown, .qcard .btn-check', timeout=20000); await pg.wait_for_timeout(500)
                mine2 = (await pg.locator('.ans-compare .cmp-mine .ans-val').inner_text()) if await pg.locator('.ans-compare .cmp-mine').count() else ''
                ok(WRONG in mine2.replace(',', '').replace(' ', ''), "after a reload: still shows the student's answer")
                await pg.click('text=Try a new version'); await pg.wait_for_timeout(600)
                ok(not await pg.locator('.ans-compare').count() and await pg.locator('.qcard .btn-check').count(), 'a new version: back to an empty question, no comparison')
                # the new version: get it wrong again until shown; the comparison shows the new answer
                await wrong_until_shown(pg); ok(await pg.locator('.ans-compare .cmp-mine').count() == 1, 'the new version shown: comparison again')
        ok(checked >= 2, 'checked %d questions with a typed answer' % checked)
        # a practice version of a finished question: mark one done on the device, open it, "Try another one like this"
        lid, iid = await pg.evaluate("() => { const h = location.hash.split('/'); return [h[2], h[3]]; }")
        sk = 'hw:v1:b|' + name.lower()
        await pg.evaluate("([k, lid, iid]) => { const S = JSON.parse(localStorage.getItem(k)); S.lessons[lid].items[iid] = Object.assign(S.lessons[lid].items[iid] || {}, { s: 'done', credit: 'first', done: Date.now(), ansHtml: 'x' }); localStorage.setItem(k, JSON.stringify(S)); }", [sk, lid, iid])
        await pg.reload(); await pg.wait_for_selector('.qcard', timeout=20000); await pg.wait_for_timeout(500)
        await pg.click('text=Try another one like this'); await pg.wait_for_timeout(500)
        await wrong_until_shown(pg)
        pm = (await pg.locator('.ans-compare .cmp-mine .ans-val').inner_text()) if await pg.locator('.ans-compare .cmp-mine').count() else ''
        ok(WRONG in pm.replace(',', '').replace(' ', '') and await pg.locator('.ans-compare .cmp-right').count() == 1, 'practice version: your answer next to the correct one (%r)' % pm[:30])
        await pg.locator('.qcard').screenshot(path=OUT + '/reveal_compare_practice.png')
        # a narrow phone screen: the two boxes stack and nothing scrolls sideways
        await pg.set_viewport_size({'width': 390, 'height': 800}); await pg.wait_for_timeout(300)
        if await pg.locator('.ans-compare').count():
            w = await pg.evaluate("document.documentElement.scrollWidth <= window.innerWidth + 1"); ok(w, 'phone width: no sideways scroll')
            await pg.locator('.qcard').screenshot(path=OUT + '/reveal_compare_phone.png')
        ok(not errs, 'no page errors %s' % errs[:3])
        await b.close()
    print('PASS' if not fails else '%d failed' % len(fails)); sys.exit(1 if fails else 0)
asyncio.run(main())
