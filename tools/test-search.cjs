// 문서 내 검색 확인: 결과 개수, 이동, 형광펜 위치를 점검하고 화면을 저장한다.
const { chromium, devices } = require('playwright');
const [url, dir, out] = process.argv.slice(2);
(async () => {
  const b = await chromium.launch();
  const ctx = await b.newContext({ ...devices['Pixel 7'], deviceScaleFactor: 1 });
  const p = await ctx.newPage();
  p.on('pageerror', (e) => console.log('[pageerror]', e.message));
  p.on('console', (m) => { if (m.type() === 'error') console.log('[console]', m.text().slice(0, 200)); });
  await p.goto(url);
  const open = async (f) => {
    await p.setInputFiles('#file-input-2', `${dir}/${f}`);
    await p.waitForFunction(() => document.getElementById('busy').hidden && window.__hwp.state.pages.length);
    await p.waitForTimeout(300);
  };
  const find = async (q, shot) => {
    await p.fill('#search-input', q);
    await p.press('#search-input', 'Enter');
    if (q) await p.waitForFunction(() => /^\d+\/\d+$|없음/.test(document.getElementById('search-count').textContent), null, { timeout: 60000 });
    await p.waitForTimeout(300);
    const r = await p.evaluate(() => ({
      count: document.getElementById('search-count').textContent,
      page: document.getElementById('pageno').textContent,
      marks: document.querySelectorAll('.hl').length,
      cur: (() => { const m = document.querySelector('.hl.cur'); if (!m) return null; const r = m.getBoundingClientRect(); return [Math.round(r.left), Math.round(r.top), Math.round(r.width), Math.round(r.height)]; })(),
    }));
    console.log(`"${q}"`, JSON.stringify(r));
    if (shot) await p.screenshot({ path: `${out}/${shot}.png` });
  };

  await open('biz_plan.hwp');
  const t0 = Date.now();
  await p.click('#btn-search');
  await find('사업', 'search-1');
  console.log('first search incl. index ms', Date.now() - t0);
  await p.click('#search-next'); await p.waitForTimeout(200);
  console.log('after next', await p.textContent('#search-count'));
  await p.click('#search-prev'); await p.click('#search-prev'); await p.waitForTimeout(200);
  console.log('after prev x2 (wrap)', await p.textContent('#search-count'), await p.textContent('#pageno'));
  await find('보안 교육', 'search-2');   // 원문은 "보안교육" (띄어쓰기 무시 확인)
  await find('없는단어zzz');
  await find('');

  // 확대 상태에서 표시 위치 유지
  await find('보안교육');
  await p.click('#btn-zoom-in'); await p.click('#btn-zoom-in'); await p.waitForTimeout(300);
  await p.click('#search-next'); await p.waitForTimeout(300);
  await p.screenshot({ path: `${out}/search-zoom.png` });

  await p.click('#search-close');
  console.log('after close marks', await p.$$eval('.hl', (a) => a.length), 'bar hidden', await p.isHidden('#searchbar'));

  // 긴 문서, 세로쓰기 제목
  await open('SO-SUEOP.hwpx');
  const t1 = Date.now();
  await p.click('#btn-search');
  await find('소설', 'search-long');
  console.log('46p index+search ms', Date.now() - t1);
  await find('수업용', 'search-vertical');
  await b.close();
})();
