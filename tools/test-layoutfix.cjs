// HWPX 줄 배치 보정: 문제 문서는 바뀌고, 정상 문서는 그대로인지 확인
const { chromium, devices } = require('playwright');
const [url, out, bad, ...good] = process.argv.slice(2);
(async () => {
  const b = await chromium.launch();
  const ctx = await b.newContext({ ...devices['Pixel 7'], deviceScaleFactor: 1 });
  const p = await ctx.newPage();
  const logs = [];
  p.on('console', (m) => { logs.push(m.text()); if (m.type() === 'error') console.log('[console]', m.text().slice(0, 200)); });
  p.on('pageerror', (e) => console.log('[pageerror]', e.message));
  await p.goto(url);
  const open = async (f) => {
    await p.setInputFiles('#file-input-2', f);
    await p.waitForFunction(() => document.getElementById('busy').hidden && window.__hwp.state.pages.length);
  };
  // 1) 문제 문서
  await open(bad);
  const n0 = await p.evaluate(() => window.__hwp.state.pages.length);
  await p.waitForFunction(() => document.getElementById('toast')?.classList.contains('show'), null, { timeout: 60000 }).catch(() => {});
  const r = await p.evaluate(async () => ({ n: window.__hwp.state.pages.length, toast: document.getElementById('toast')?.textContent || null,
    problems: await window.__hwp.countProblems(window.__hwp.state.doc, window.__hwp.state.openId) }));
  console.log('문제 문서:', `쪽 ${n0} → ${r.n}`, '알림:', r.toast, '남은 문제:', r.problems, logs.filter((l) => l.includes('보정')).join(' '));
  // 보정 후 "(4단계)" 근처로 이동해서 화면 저장 + 검색 동작 확인
  await p.click('#btn-search');
  await p.fill('#search-input', '4단계'); await p.press('#search-input', 'Enter');
  await p.waitForFunction(() => /^\d+\/\d+$|없음/.test(document.getElementById('search-count').textContent));
  await p.click('#search-close');
  await p.evaluate(() => { const v = document.getElementById('viewer'); v.scrollTop -= 300; });
  await p.waitForTimeout(400);
  await p.screenshot({ path: `${out}/fixed-steps.png` });
  // 3쪽(잘림 많던 곳)
  await p.evaluate(() => window.__hwp.state.pages[2].el.scrollIntoView());
  await p.waitForTimeout(400);
  await p.screenshot({ path: `${out}/fixed-p3.png` });

  // 2) 정상 문서는 그대로
  for (const f of good) {
    logs.length = 0;
    await p.evaluate(() => history.back()); await p.waitForTimeout(200);
    await open(f);
    const n1 = await p.evaluate(() => window.__hwp.state.pages.length);
    await p.waitForTimeout(f.endsWith('.hwpx') ? 6000 : 500); // 검사 끝날 시간
    const n2 = await p.evaluate(() => window.__hwp.state.pages.length);
    console.log('정상 문서:', f.split('/').pop(), `쪽 ${n1} → ${n2}`, logs.some((l) => l.includes('보정')) ? '보정됨(문제)' : '그대로');
  }

  // 3) 검사 도중 다른 문서 열기
  await p.evaluate(() => history.back()); await p.waitForTimeout(200);
  await open(bad);
  await p.evaluate(() => history.back()); await p.waitForTimeout(100);
  await open(good[0]);
  await p.waitForTimeout(4000);
  console.log('도중 전환:', await p.textContent('#title'), await p.evaluate(() => window.__hwp.state.pages.length) + '쪽', (await p.evaluate(() => document.getElementById('toast')?.classList.contains('show'))) ? '알림 뜸(문제)' : '알림 없음');
  await b.close();
})();
