"""The Teacher Ledger's Missed tests tab, end to end, against the real backend/Code.gs on the Apps Script stand-in.
  node tests/missed_server.js 8791 &   python3 -m http.server 8822 &   python3 tests/missed_e2e.py
The class wrote the Unit 4 test; Di was there but answered nothing, Ed, Flo and Hal weren't. A Unit 3 test launched by
mistake (one student wrote it) isn't a test day. Open the short version for Ed (watch it, back to the tab), excuse Hal and
restore him, open two at once, Ed writes his and it's closed: he moves to Made up, and the Tests tab calls it a makeup."""
import asyncio, json, re, sys, os, urllib.request, urllib.parse
from playwright.async_api import async_playwright
BASE, API = os.environ.get('BASE', 'http://localhost:8822/'), os.environ.get('API', 'http://localhost:8791/')
NS = (re.search(r"var P = '([^']*)'", open('js/ns.js').read()) if os.path.exists('js/ns.js') else None)
NS = NS.group(1) if NS else ''
SITE = re.search(r"siteName: '([^']+)'", open('js/config.js').read()).group(1)
CONFIG = "var HW_CONFIG = { siteName: '%s', backend: '%s' };" % (SITE, API)
def call(path): return json.loads(urllib.request.urlopen(API + path).read())
async def main():
    fails = []
    def ok(c, m):
        print('ok  ' if c else 'FAIL', m)
        if not c: fails.append(m)
    async with async_playwright() as p:
        b = await p.chromium.launch()
        c = await b.new_context(viewport={'width': 1400, 'height': 900})
        await c.add_init_script("localStorage.setItem('%shw:tkey','k'); localStorage.setItem('%shw:tclass','b'); localStorage.setItem('%shw:nodemo','1'); localStorage.setItem('%shw:ttab','live');" % (NS, NS, NS, NS))
        await c.route('**/js/config.js', lambda r: r.fulfill(status=200, content_type='application/javascript', body=CONFIG))
        pg = await c.new_page(); errs = []; pg.on('pageerror', lambda e: errs.append(str(e)))
        dialogs = []
        async def on_dialog(d): dialogs.append(d.message); await d.accept()
        pg.on('dialog', lambda d: asyncio.ensure_future(on_dialog(d)))
        await pg.goto(BASE + 'teacher/'); await pg.wait_for_selector('.tab[data-tab="missed"]', timeout=30000)
        await pg.wait_for_function("document.querySelector('.tab[data-tab=\"missed\"] .tab-badge')", timeout=30000)
        ok((await pg.inner_text('.tab[data-tab="missed"] .tab-badge')) == '4', 'the tab badge counts the 4 students with a test to make up')
        await pg.click('.tab[data-tab="missed"]'); await pg.wait_for_selector('.ms-group', timeout=20000)
        groups = await pg.locator('.ms-group').count(); ok(groups == 1, 'one test day listed (not the Unit 3 test launched by mistake): %d' % groups)
        names = await pg.eval_on_selector_all('.ms-tbl tbody tr td:nth-child(2) b', 'els => els.map(e => e.textContent)')
        ok(names == ['Di Dunn', 'Ed Earl', 'Flo Fox', 'Hal Hart'], 'missed: %s' % names)
        di = await pg.inner_text('.ms-tbl tbody tr:nth-child(1)'); ok('nothing answered' in di, 'Di: the test closed on her with nothing answered')
        head = await pg.inner_text('.ms-ghead'); ok('Unit 4 test' in head and 'Unit 4 test Unit 4' not in head and '4 wrote it' in head and '4 didn’t' in head, 'group head: %s' % head.replace('\n', ' | '))
        opts = await pg.eval_on_selector_all('.ms-tbl tbody tr:nth-child(2) .ms-sel option', 'els => els.map(e => e.textContent)')
        ok(len(opts) >= 2 and opts[0].startswith('Unit 4 test ') and 'class wrote this' in opts[0] and any(o.startswith('Unit 4 test (short)') for o in opts) and not any('Unit 3' in o for o in opts), 'versions for Ed: %s' % opts)
        await pg.select_option('.ms-tbl tbody tr:nth-child(2) .ms-sel', 'T4s')
        await pg.click('.ms-tbl tbody tr:nth-child(2) .ms-open')
        await pg.wait_for_selector('.tt-live-head', timeout=20000)
        lh = await pg.inner_text('.tt-live-head'); ok('makeup' in lh.lower() and 'Ed Earl' in lh and 'Unit 4 test (short)' in lh and '← Missed tests' in lh, 'opening it shows its live monitor: %s' % lh.split('\n')[0])
        ok(dialogs and 'Unit 4 test (short)' in dialogs[-1] and 'Ed Earl' in dialogs[-1], 'asked first: %s' % (dialogs[-1:] or ['none'])[0].split('\n')[0])
        await pg.click('.tt-back-rt'); await pg.wait_for_selector('.ms-watch', timeout=20000)
        ok('Writing a makeup now' in await pg.locator('.ms-tbl tbody tr', has_text='Ed Earl').inner_text(), 'back on the tab: Ed is writing a makeup now')
        edrow = pg.locator('.ms-tbl tbody tr', has_text='Ed Earl'); ok(await edrow.locator('text=Watch').count() == 1 and await edrow.locator('.ms-ck').count() == 0, 'his row: Watch, no tick box')
        # excuse Hal, then restore him
        await pg.locator('.ms-tbl tbody tr', has_text='Hal Hart').locator('.ms-skip').click()
        await pg.wait_for_function("!document.querySelector('.ms-tbl') || ![...document.querySelectorAll('.ms-tbl td b')].some(b => b.textContent === 'Hal Hart')", timeout=15000)
        ok(re.search(r'Excused\s*\(1\)', await pg.inner_text('.tab-body'), re.I), 'Hal excused: off the list, under Excused')
        await pg.locator('.rt-old', has_text='Excused').locator('button', has_text='Show').click()
        await pg.locator('.ms-skipped button', has_text='Restore').click()
        await pg.wait_for_function("[...document.querySelectorAll('.ms-tbl td b')].some(b => b.textContent === 'Hal Hart')", timeout=15000)
        ok('excused' not in (await pg.inner_text('.tab-body')).lower(), 'Hal restored')
        # two at once
        for n in ('Di Dunn', 'Flo Fox'): await pg.locator('.ms-tbl tbody tr', has_text=n).locator('.ms-ck').check()
        ok((await pg.inner_text('.ms-bulk-go')) == 'Open 2 selected tests', 'bulk button counts the ticks')
        await pg.click('.ms-bulk-go'); await pg.wait_for_timeout(2500)
        lv = call('?action=tests&key=k').get('live', {})
        ok(all(k in lv for k in ('b|di dunn', 'b|flo fox', 'b|ed earl')), 'three makeups live: %s' % sorted(lv.keys()))
        ok(lv.get('b|di dunn', {}).get('test') == 'T4', 'Di got the version the class wrote (the default)')
        ok(await pg.locator('.ms-watch').count() == 3, 'all three shown as writing now')
        # Ed writes his; it's closed
        call('__write?name=' + urllib.parse.quote('Ed Earl'))
        ok(call('?action=tctl&key=k&class=b&op=close&who=' + urllib.parse.quote('Ed Earl')).get('ok'), 'Ed’s makeup closed')
        await pg.evaluate("HW.Dash.api('missedskip', {'class': 'b', op: 'remove', session: 'x', name: 'Ed Earl'})")  # any write: drops what's kept
        await pg.evaluate("HW.DashMissed.load().then(() => HW.Dash.render())"); await pg.wait_for_timeout(1500)
        body = await pg.inner_text('.tab-body')
        names = await pg.eval_on_selector_all('.ms-tbl tbody tr td:nth-child(2) b', 'els => els.map(e => e.textContent)')
        ok('Ed Earl' not in names and re.search(r'Made up\s*\(1\)', body, re.I), 'Ed wrote it: off the list, under Made up (%s)' % names)
        await pg.locator('.rt-old', has_text='Made up').locator('button', has_text='Show').click()
        md = await pg.inner_text('.ms-done'); ok('Ed Earl' in md and 'Unit 4 test (short)' in md, 'Made up: Ed, the short version')
        await pg.locator('.ms-done button', has_text='Results').click(); await pg.wait_for_timeout(2500)
        ok(await pg.evaluate("HW.Dash.state.tab") == 'tests', 'Results opens his makeup’s results in the Tests tab')
        ok(await pg.locator('.tt-top .tt-kind.tt-makeup').count() == 1 and 'Ed Earl' in await pg.inner_text('.tt-top h2'), 'its results say whose makeup it is')
        await pg.click('.tt-back'); await pg.wait_for_timeout(2500)
        tt = await pg.inner_text('.tab-body'); ok('MAKEUP' in tt.upper() and await pg.locator('.tt-kind.tt-makeup').count() >= 1, 'the Tests tab calls the sittings makeups')
        ok(await pg.locator('.tt-kind.tt-retest').count() == 0, 'and not retests')
        await pg.set_viewport_size({'width': 420, 'height': 900}); await pg.click('.tab[data-tab="missed"]'); await pg.wait_for_timeout(1500)
        await pg.screenshot(path=os.environ.get('SHOT', '/tmp/missed_phone.png'), full_page=True)
        await pg.set_viewport_size({'width': 1400, 'height': 900}); await pg.wait_for_timeout(500)
        await pg.screenshot(path=os.environ.get('SHOT2', '/tmp/missed_wide.png'), full_page=True)
        ok(not errs, 'no page errors %s' % errs)
        await b.close()
    print('PASS' if not fails else '%d failed' % len(fails)); sys.exit(1 if fails else 0)
asyncio.run(main())
