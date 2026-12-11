const { chromium, devices } = require('playwright');
const fs = require('fs'); const path = require('path');
const dir = process.argv[2], out = process.argv[3];
(async () => {
  const b = await chromium.launch();
  const ctx = await b.newContext({ ...devices['Pixel 7'], deviceScaleFactor: 1 });
  const p = await ctx.newPage();
  p.on('console', (m) => { if (m.type() === 'error' || m.type() === 'warning') console.log('[console]', m.type(), m.text().slice(0, 300)); });
  p.on('pageerror', (e) => console.log('[pageerror]', e.message));
  await p.goto('http://localhost:8765/');
  await p.screenshot({ path: path.join(out, 'home.png') });
  for (const f of fs.readdirSync(dir)) {
    const t0 = Date.now();
    await p.setInputFiles('#file-input-2', path.join(dir, f));
    await p.waitForFunction(() => document.getElementById('busy').hidden, null, { timeout: 120000 });
    await p.waitForTimeout(500);
    const info = await p.evaluate(() => {
      const s = window.__hwp.state;
      return { status: document.getElementById('status').textContent, pages: s.pages.length, scale: s.scale,
        info0: s.doc ? s.doc.getPageInfo(0).slice(0, 300) : null, svgs: document.querySelectorAll('.page svg').length };
    });
    console.log(f, Date.now() - t0, 'ms', JSON.stringify(info));
    await p.screenshot({ path: path.join(out, f + '.png') });
    await p.evaluate(() => history.back()); await p.waitForTimeout(300);
  }
  await p.screenshot({ path: path.join(out, 'home-recent.png') });
  await b.close();
})();
