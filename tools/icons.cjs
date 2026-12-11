const { chromium } = require('playwright');
(async () => {
const svg = (pad) => `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 512 512"><rect width="512" height="512" fill="#1f3b63"/>
<g transform="translate(256 256) scale(${pad}) translate(-256 -256)">
<path d="M150 90h150l70 70v262a20 20 0 0 1-20 20H150a20 20 0 0 1-20-20V110a20 20 0 0 1 20-20z" fill="#fff"/>
<path d="M300 90v70h70z" fill="#c9d6ea"/>
<rect x="170" y="210" width="170" height="16" rx="8" fill="#1f3b63"/><rect x="170" y="250" width="170" height="16" rx="8" fill="#1f3b63"/>
<rect x="170" y="290" width="120" height="16" rx="8" fill="#1f3b63"/>
<rect x="170" y="330" width="170" height="16" rx="8" fill="#1f3b63"/><rect x="170" y="370" width="90" height="16" rx="8" fill="#1f3b63"/></g></svg>`;
const b = await chromium.launch();
const p = await b.newPage();
for (const [name, size, pad] of [['icon-192', 192, 1], ['icon-512', 512, 1], ['icon-maskable-512', 512, 0.78]]) {
  await p.setViewportSize({ width: size, height: size });
  await p.setContent(`<style>body{margin:0}</style><img src="data:image/svg+xml,${encodeURIComponent(svg(pad))}" width="${size}" height="${size}">`);
  await p.screenshot({ path: `public/icons/${name}.png` });
}
await b.close();
})();
