"""Teaching notes: the calculator keeps its size while the lesson is pinch-zoomed (2026-12-09), like the toolbar.
Chromium's page scale (the same thing as a pinch zoom on the iPad) zooms a lesson page in; the calculator is opened.
Checked at 1x, 2x and 3x zoom: the calculator is the same size on the screen, fully inside the zoomed view, and
follows a drag by the head finger-for-finger; the toolbar likewise; the "Size" button still works; no page errors.
  python3 -m http.server 8821 &   python3 tests/calc_zoom_e2e.py      (screenshots: tests/out/calc_zoom_*.png)"""
import asyncio, os, sys, glob
from playwright.async_api import async_playwright
BASE = os.environ.get('BASE', 'http://localhost:8821/')
OUT = 'tests/out'; os.makedirs(OUT, exist_ok=True)
LESSON = sorted(glob.glob('lessons/u*/l*/index.html'))[1].replace('/index.html', '/')
async def main():
    fails = []
    def ok(c, m):
        if not c: fails.append(m); print('FAIL', m)
    async with async_playwright() as p:
        b = await p.chromium.launch()
        c = await b.new_context(viewport={'width': 1180, 'height': 820}, is_mobile=True, has_touch=True, device_scale_factor=1)
        pg = await c.new_page(); errs = []; pg.on('pageerror', lambda e: errs.append(str(e)))
        await pg.goto(BASE + LESSON); await pg.wait_for_selector('#hud .tb', timeout=20000); await pg.wait_for_timeout(800)
        cdp = await c.new_cdp_session(pg)
        await pg.click('[data-act=calc]'); await pg.wait_for_selector('.calc', state='visible'); await pg.wait_for_timeout(300)
        geo = """() => { const vv = visualViewport, s = vv.scale, r = document.querySelector('.calc').getBoundingClientRect(), t = document.querySelector('#hud .tb').getBoundingClientRect();
            return { s, w: r.width * s, h: r.height * s, left: (r.left - vv.offsetLeft) * s, top: (r.top - vv.offsetTop) * s, right: (r.right - vv.offsetLeft) * s, bottom: (r.bottom - vv.offsetTop) * s,
                     sw: vv.width * s, sh: vv.height * s, tbw: t.width * s, inHud: !!document.querySelector('#hud > .calc') }; }"""
        base = await pg.evaluate(geo); print('1x', {k: round(v, 1) if isinstance(v, float) else v for k, v in base.items()})
        ok(base['inHud'], 'the calculator is in the toolbar layer')
        for z in (2.0, 3.0):
            await cdp.send('Emulation.setPageScaleFactor', {'pageScaleFactor': z})
            await pg.evaluate("window.scrollTo(200, 400)"); await pg.wait_for_timeout(900)
            g = await pg.evaluate(geo); print('%gx' % z, {k: round(v, 1) if isinstance(v, float) else v for k, v in g.items()})
            ok(abs(g['s'] - z) < 0.05, '%gx: the page is zoomed (scale %.2f)' % (z, g['s']))
            ok(abs(g['w'] - base['w']) < 2 and abs(g['h'] - base['h']) < 2, '%gx: the calculator is the same size on the screen (%.0f x %.0f, at 1x %.0f x %.0f)' % (z, g['w'], g['h'], base['w'], base['h']))
            ok(g['left'] >= -1 and g['top'] >= -1 and g['right'] <= g['sw'] + 1 and g['bottom'] <= g['sh'] + 1, '%gx: the whole calculator is on the screen' % z)
            ok(abs(g['tbw'] - base['tbw']) < 2, '%gx: the toolbar keeps its size too' % z)
            await pg.screenshot(path=OUT + '/calc_zoom_%gx.png' % z)
        # drag by the head at 3x: it follows the finger (screen px for screen px)
        before = await pg.evaluate(geo)
        await pg.evaluate("""() => { const head = document.querySelector('.calc-head'), r = head.getBoundingClientRect(), x0 = r.left + 40, y0 = r.top + 8, ev = (t, x, y) => head.dispatchEvent(new PointerEvent(t, { bubbles: true, clientX: x, clientY: y, pointerId: 7, pointerType: 'touch' }));
            head.setPointerCapture = () => {}; ev('pointerdown', x0, y0); ev('pointermove', x0 - 40, y0 - 30); ev('pointerup', x0 - 40, y0 - 30); }""")
        after = await pg.evaluate(geo)
        ok(abs((before['left'] - after['left']) - 40 * 3) < 3 and abs((before['top'] - after['top']) - 30 * 3) < 3, 'drag at 3x: moves with the finger (moved %.0f, %.0f screen px for 120, 90)' % (before['left'] - after['left'], before['top'] - after['top']))
        # Size button at 3x: one step bigger on the screen (1.25x) and still on the screen
        await pg.click('.calc-size'); await pg.wait_for_timeout(200); g = await pg.evaluate(geo)
        # 1.25 times as big, or as big as fits (the TI-84 sizes itself to fit the screen)
        ok(1.03 < g['w'] / base['w'] < 1.27 and g['right'] <= g['sw'] + 1 and g['bottom'] <= g['sh'] + 1, 'Size at 3x: bigger on the screen and still on it (%.2f)' % (g['w'] / base['w']))
        await pg.click('.calc-size'); await pg.click('.calc-size')   # back to normal
        # back to 1x: the calculator is still on the screen
        await cdp.send('Emulation.setPageScaleFactor', {'pageScaleFactor': 1}); await pg.wait_for_timeout(900); g = await pg.evaluate(geo)
        ok(abs(g['w'] - base['w']) < 2 and g['right'] <= g['sw'] + 1 and g['bottom'] <= g['sh'] + 1 and g['left'] >= -1 and g['top'] >= -1, 'back at 1x: normal size and on the screen')
        # a calculator demo button still drives it
        if await pg.locator('[data-keys]').count():
            await pg.locator('[data-keys]').first.scroll_into_view_if_needed(); await pg.locator('[data-keys]').first.click(); await pg.wait_for_timeout(2500)
            ok(await pg.locator('.calc').is_visible(), 'a calculator demo still opens and runs it')
        ok(not errs, 'no page errors %s' % errs[:3])
        await b.close()
    print('PASS' if not fails else '%d failed' % len(fails)); sys.exit(1 if fails else 0)
asyncio.run(main())
