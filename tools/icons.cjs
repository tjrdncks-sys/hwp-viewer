const { chromium } = require('playwright');
const svg = (pad) => `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 512 512"><rect width="512" height="512" fill="#1f3b63"/>
<g transform="translate(256 256) scale(${pad}) translate(-256 -256)">
<path d="M150 90h150l70 70v262a20 20 0 0 1-20 20H150a20 20 0 0 1-20-20V110a20 20 0 0 1 20-20z" fill="#fff"/>
<path d="M300 90v70h70z" fill="#c9d6ea"/>
<rect x="170" y="210" width="170" height="16" rx="8" fill="#1f3b63"/><rect x="170" y="250" width="170" height="16" rx="8" fill="#1f3b63"/>
<rect x="170" y="290" width="120" height="16" rx="8" fill="#1f3b63"/>
<rect x="170" y="330" width="170" height="16" rx="8" fill="#1f3b63"/><rect x="170" y="370" width="90" height="16" rx="8" fill="#1f3b63"/></g></svg>`;
(async () => {
const b = await chromium.launch();
const p = await b.newPage();
for (const [name, size, pad] of [['icon-192', 192, 1], ['icon-512', 512, 1], ['icon-maskable-512', 512, 0.78]]) {
  await p.setViewportSize({ width: size, height: size });
  await p.setContent(`<style>body{margin:0}</style><img src="data:image/svg+xml,${encodeURIComponent(svg(pad))}" width="${size}" height="${size}">`);
  await p.screenshot({ path: `public/icons/${name}.png` });
}
await b.close();
})();

// 안드로이드 앱(APK)용 아이콘: 적응형 아이콘 앞면(투명 배경, 가운데 안전 영역 안) + 예전 방식 아이콘
(async () => {
  const fs = require('fs');
  const res = 'android/app/src/main/res';
  const fg = svg(0.62).replace('<rect width="512" height="512" fill="#1f3b63"/>', '');
  const b = await chromium.launch();
  const p = await b.newPage();
  const shot = async (src, size, path, round) => {
    fs.mkdirSync(require('path').dirname(path), { recursive: true });
    await p.setViewportSize({ width: size, height: size });
    await p.setContent(`<style>html,body{margin:0;background:transparent}img{display:block${round ? ';border-radius:50%' : ''}}</style><img src="data:image/svg+xml,${encodeURIComponent(src)}" width="${size}" height="${size}">`);
    await p.screenshot({ path, omitBackground: true });
  };
  for (const [d, s] of [['mdpi', 48], ['hdpi', 72], ['xhdpi', 96], ['xxhdpi', 144], ['xxxhdpi', 192]]) {
    await shot(svg(0.9), s, `${res}/mipmap-${d}/ic_launcher.png`, false);
    await shot(svg(0.8), s, `${res}/mipmap-${d}/ic_launcher_round.png`, true);
    await shot(fg, s * 2.25, `${res}/mipmap-${d}/ic_launcher_foreground.png`, false);
  }
  fs.mkdirSync(`${res}/mipmap-anydpi-v26`, { recursive: true });
  const xml = '<?xml version="1.0" encoding="utf-8"?>\n<adaptive-icon xmlns:android="http://schemas.android.com/apk/res/android">\n    <background android:drawable="@color/bar" />\n    <foreground android:drawable="@mipmap/ic_launcher_foreground" />\n</adaptive-icon>\n';
  fs.writeFileSync(`${res}/mipmap-anydpi-v26/ic_launcher.xml`, xml);
  fs.writeFileSync(`${res}/mipmap-anydpi-v26/ic_launcher_round.xml`, xml);
  await b.close();
})();
