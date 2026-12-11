const { chromium, devices } = require('playwright');
const out = process.argv[3], sample = process.argv[2];
(async () => {
  const b = await chromium.launch();
  const ctx = await b.newContext({ ...devices['Pixel 7'], deviceScaleFactor: 1 });
  const p = await ctx.newPage();
  p.on('pageerror', (e) => console.log('[pageerror]', e.message));
  p.on('console', (m) => { if (m.type() === 'error') console.log('[console]', m.text().slice(0, 300)); });
  await p.goto('http://localhost:8765/');
  // 서비스 워커 설치 완료 대기
  await p.evaluate(async () => { const r = await navigator.serviceWorker.ready; return !!r.active; });
  await p.waitForFunction(() => !!navigator.serviceWorker.controller, null, { timeout: 120000 }).catch(() => {});
  if (!(await p.evaluate(() => !!navigator.serviceWorker.controller))) await p.reload();
  console.log('controlled:', await p.evaluate(() => !!navigator.serviceWorker.controller));
  console.log('cache entries:', await p.evaluate(async () => { const k = (await caches.keys()).find(k => k.startsWith('hwp-viewer-') && k !== 'hwp-viewer-shared'); return (await (await caches.open(k)).keys()).length; }));

  await p.setInputFiles('#file-input-2', sample);
  await p.waitForFunction(() => document.getElementById('busy').hidden && window.__hwp.state.pages.length);
  await p.waitForTimeout(400);
  console.log('pageno at top:', await p.textContent('#pageno'));
  await p.evaluate(() => { const v = document.getElementById('viewer'); v.scrollTop = v.scrollHeight * 0.5; });
  await p.waitForTimeout(400);
  console.log('pageno mid:', await p.textContent('#pageno'), 'rendered svgs:', await p.$$eval('.page svg', a => a.length));

  // 두 손가락 확대 (CDP 터치)
  const cdp = await ctx.newCDPSession(p);
  const s0 = await p.evaluate(() => window.__hwp.state.scale);
  const tp = (pts) => pts.map(([x, y], id) => ({ x, y, id }));
  await cdp.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: tp([[180, 400], [230, 450]]) });
  for (let i = 1; i <= 10; i++) await cdp.send('Input.dispatchTouchEvent', { type: 'touchMove', touchPoints: tp([[180 - i * 8, 400 - i * 8], [230 + i * 8, 450 + i * 8]]) });
  await cdp.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
  await p.waitForTimeout(500);
  const s1 = await p.evaluate(() => window.__hwp.state.scale);
  console.log('pinch scale', s0.toFixed(3), '->', s1.toFixed(3));
  await p.screenshot({ path: out + '/pinch.png' });

  // 오프라인 재실행
  await ctx.setOffline(true);
  await p.goto('http://localhost:8765/');
  await p.waitForTimeout(1500);
  await p.click('#recent .open');
  await p.waitForFunction(() => document.getElementById('busy').hidden && window.__hwp.state.pages.length, null, { timeout: 60000 });
  await p.waitForTimeout(500);
  console.log('offline open ok, pages:', await p.evaluate(() => window.__hwp.state.pages.length), 'status:', JSON.stringify(await p.textContent('#status')));
  await p.screenshot({ path: out + '/offline.png' });
  await ctx.setOffline(false);

  // 공유 받기 흉내: share-target으로 multipart POST
  await p.goto('http://localhost:8765/');
  await p.evaluate(async (bytes) => {
    const fd = new FormData();
    fd.append('file', new File([new Uint8Array(bytes)], '공유문서.hwp'));
    const r = await fetch('./share-target', { method: 'POST', body: fd, redirect: 'manual' });
    return r.type;
  }, [...require('fs').readFileSync(sample)]);
  await p.goto('http://localhost:8765/?shared=1');
  await p.waitForFunction(() => document.getElementById('busy').hidden && window.__hwp.state.pages.length, null, { timeout: 60000 });
  console.log('shared title:', await p.textContent('#title'), 'url:', p.url());
  await b.close();
})();
