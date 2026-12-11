// 앱 안에서 모든 쪽을 한꺼번에 그린 화면과, 각 쪽만 단독으로 그린 화면을 픽셀 비교한다.
// 쪽끼리 서로 영향을 주면(id 충돌 등) 차이가 난다.
const { chromium } = require('playwright');
const [url, ...files] = process.argv.slice(2);
(async () => {
  const b = await chromium.launch();
  const p = await b.newPage({ viewport: { width: 800, height: 1200 } });
  await p.goto(url);
  // 고정 막대·쪽 번호가 캡처에 겹치지 않게 숨김
  await p.addStyleTag({ content: '#bar,#pageno,#searchbar{display:none!important} #viewer{top:0!important}' });
  const solo = await b.newPage();
  await solo.goto(url + 'manifest.webmanifest');
  for (const file of files) {
    await p.setInputFiles('#file-input-2', file);
    await p.waitForFunction(() => document.getElementById('busy').hidden && window.__hwp.state.pages.length);
    const n = await p.evaluate(() => {
      const h = window.__hwp, s = h.state;
      s.observer.disconnect(); // 스크롤해도 지우지 않도록
      s.pages.forEach((pg, i) => h.renderPage(pg, i));
      return s.pages.length;
    });
    const bad = [];
    for (let i = 0; i < n; i++) {
      await p.evaluate((k) => window.__hwp.state.pages[k].el.scrollIntoView(), i);
      const box = await p.locator(`.page[data-index="${i}"]`).boundingBox();
      const inApp = await p.locator(`.page[data-index="${i}"]`).screenshot();
      const svg = await p.evaluate((k) => window.__hwp.state.doc.renderPageSvg(k), i);
      await solo.setViewportSize({ width: Math.round(box.width), height: Math.round(box.height) });
      await solo.setContent(`<html><head><link rel="stylesheet" href="${url}vendor/fonts/fonts.css"><style>body{margin:0}svg{position:absolute;inset:0;width:100%;height:100%}</style></head><body>${svg}</body></html>`);
      await solo.evaluate(async () => { const j = []; for (const f of document.fonts) if (f.status === 'unloaded') j.push(f.load().catch(() => 0)); await Promise.all(j); await document.fonts.ready; });
      await solo.waitForTimeout(100);
      const alone = await solo.screenshot();
      const diff = await p.evaluate(async ([a, c]) => {
        const load = (s) => new Promise((res) => { const im = new Image(); im.onload = () => res(im); im.src = 'data:image/png;base64,' + s; });
        const [ia, ic] = await Promise.all([load(a), load(c)]);
        // 1~2px 어긋남은 무시: 같은 크기로 맞춘 뒤 1/4로 줄여서 비교
        const w = Math.round(ia.width / 4), h = Math.round(ia.height / 4);
        const get = (im) => { const cv = document.createElement('canvas'); cv.width = w; cv.height = h; const x = cv.getContext('2d'); x.imageSmoothingQuality = 'high'; x.drawImage(im, 0, 0, w, h); return x.getImageData(0, 0, w, h).data; };
        const da = get(ia), dc = get(ic); let d = 0;
        for (let q = 0; q < da.length; q += 4) if (Math.abs(da[q] - dc[q]) + Math.abs(da[q + 1] - dc[q + 1]) + Math.abs(da[q + 2] - dc[q + 2]) > 120) d++;
        return d / (w * h);
      }, [inApp.toString('base64'), alone.toString('base64')]);
      if (process.env.DUMP && i + 1 === +process.env.DUMP) { require('fs').writeFileSync(process.env.OUT + '/inapp.png', inApp); require('fs').writeFileSync(process.env.OUT + '/alone.png', alone); }
      if (diff > 0.005) bad.push(`${i + 1}쪽 ${(diff * 100).toFixed(2)}%`);
    }
    console.log(file.split('/').pop(), `${n}쪽:`, bad.length ? `차이 → ${bad.join(', ')}` : '모든 쪽 단독 렌더와 일치');
    await p.evaluate(() => history.back()); await p.waitForTimeout(200);
  }
  await b.close();
})();
