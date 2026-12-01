"""The Teacher Ledger with "only what's new" class answers, end to end: the real teacher page against the real
backend/Code.gs (tests/dash_inc_server.js runs it on the Apps Script stand-in with weeks of made-up work).
  node tests/dash_inc_server.js 8790 b &   python3 -m http.server 8821 &   python3 tests/dash_inc_e2e.py
1. first visit: a full answer (no cursor), kept on the device;  2. next visit: the page sends the cursor and gets only
what's new;  3. students work, the class is asked for again: only what's new, merged;  4. what the page holds equals a
full answer read by a page with no saved copy, and the Progress tab shows the same thing."""
import asyncio, json, re, sys, urllib.request
from playwright.async_api import async_playwright
import os
BASE, API = os.environ.get('BASE', 'http://localhost:8821/'), os.environ.get('API', 'http://localhost:8790/')
NS = (re.search(r"var P = '([^']*)'", open('js/ns.js').read()) if os.path.exists('js/ns.js') else None)
NS = NS.group(1) if NS else ''
SITE = re.search(r"siteName: '([^']+)'", open('js/config.js').read()).group(1)
CONFIG = "var HW_CONFIG = { siteName: '%s', backend: '%s' };" % (SITE, API)
def log(): return json.loads(urllib.request.urlopen(API + '__log').read())
NORM = """(() => { const D = HW.Dash.state.D; const o = JSON.parse(JSON.stringify(D)); ['cur','now','live','ms','inc','from','liveNow'].forEach(k => delete o[k]);
  const pk = p => p.row + '|' + p.name + '|' + p.lesson, dk = r => r[8] + '|' + r[0] + '|' + r[1] + '|' + r[2];
  o.progress = Object.fromEntries(o.progress.map(p => [pk(p), p])); o.days = Object.fromEntries(o.days.map(r => [dk(r), r]));
  return JSON.stringify(o, Object.keys(o).sort()); })()"""
async def opened(pg):
    await pg.goto(BASE + 'teacher/'); await pg.wait_for_selector('.live-head', timeout=20000)
    await pg.wait_for_function("HW.Dash.state.D && !HW.Dash.state.saved && !HW.Dash.state.loading", timeout=20000)
    await pg.wait_for_timeout(800)   # the copy is written to IndexedDB
async def main():
    fails = []
    def ok(c, m):
        if not c: fails.append(m); print('FAIL', m)
    async with async_playwright() as p:
        b = await p.chromium.launch()
        async def ctx_():
            c = await b.new_context(viewport={'width': 1400, 'height': 900})
            await c.add_init_script("localStorage.setItem('%shw:tkey','k'); localStorage.setItem('%shw:tclass','b'); localStorage.setItem('%shw:nodemo','1');" % (NS, NS, NS))
            await c.route('**/js/config.js', lambda r: r.fulfill(status=200, content_type='application/javascript', body=CONFIG))
            pg = await c.new_page(); errs = []; pg.on('pageerror', lambda e: errs.append(str(e))); return c, pg, errs
        A, pa, ea = await ctx_()
        n0 = len(log()); await opened(pa); L = log()[n0:]
        print('1. first visit:', L); ok(L and not L[0]['cur'] and not L[0]['inc'], 'first visit: full answer')
        n0 = len(log()); await opened(pa); L = log()[n0:]
        print('2. next visit:', L); ok(L and L[0]['cur'] and L[0]['inc'] and L[0]['attempts'] < 50, 'next visit: only what is new')
        urllib.request.urlopen(API + '__work?students=10').read()
        n0 = len(log()); await pa.evaluate("HW.Dash.api('dash', {'class': 'b'}).then(d => { HW.Dash.state.D = d; })"); await pa.wait_for_timeout(800); L = log()[n0:]
        print('3. after students worked:', L); ok(L and L[0]['inc'] and L[0]['attempts'] == 30, 'refresh: the 30 new answers only')
        await opened(pa); n0 = len(log())
        B, pb, eb = await ctx_(); await opened(pb); L = log()[n0:]
        ok(L and not L[-1]['cur'], 'a page with no saved copy gets a full answer')
        a, bb = await pa.evaluate(NORM), await pb.evaluate(NORM)
        ok(a == bb, 'the merged copy equals a full answer (%d vs %d chars)' % (len(a), len(bb)))
        for pg in (pa, pb): await pg.click('.tab[data-tab="progress"]'); await pg.wait_for_timeout(1500)
        ta, tb = await pa.inner_text('.tab-body'), await pb.inner_text('.tab-body')
        ok(ta == tb and len(ta) > 200, 'Progress tab: the same on both pages (%d chars)' % len(ta))
        ok(not ea and not eb, 'no page errors %s %s' % (ea, eb))
        await b.close()
    print('PASS' if not fails else '%d failed' % len(fails)); sys.exit(1 if fails else 0)
asyncio.run(main())
