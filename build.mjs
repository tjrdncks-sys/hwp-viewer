// node_modules에서 렌더러(HWP·PDF·엑셀)·글꼴을 public/으로 복사하고 서비스 워커 캐시 목록을 만든다.
import { cpSync, mkdirSync, readFileSync, writeFileSync, readdirSync, statSync, rmSync } from 'node:fs';
import { join, relative } from 'node:path';
import { createHash } from 'node:crypto';

const out = 'public';
rmSync(join(out, 'vendor'), { recursive: true, force: true });
mkdirSync(join(out, 'vendor/rhwp'), { recursive: true });
mkdirSync(join(out, 'vendor/fonts'), { recursive: true });

for (const f of ['rhwp.js', 'rhwp_bg.wasm', 'LICENSE']) {
  cpSync(join('node_modules/@rhwp/core', f), join(out, 'vendor/rhwp', f));
}
mkdirSync(join(out, 'vendor/fflate'), { recursive: true });
cpSync('node_modules/fflate/esm/browser.js', join(out, 'vendor/fflate/fflate.js'));
cpSync('node_modules/fflate/LICENSE', join(out, 'vendor/fflate/LICENSE'));

// PDF (pdf.js, Apache-2.0) — 문서 속 스크립트 실행용 quickjs는 쓰지 않으므로 뺀다
const pdfjs = 'node_modules/pdfjs-dist';
mkdirSync(join(out, 'vendor/pdfjs'), { recursive: true });
for (const f of ['build/pdf.min.mjs', 'build/pdf.worker.min.mjs']) cpSync(join(pdfjs, f), join(out, 'vendor/pdfjs', f.split('/').pop()));
cpSync(join(pdfjs, 'LICENSE'), join(out, 'vendor/pdfjs/LICENSE'));
for (const d of ['cmaps', 'standard_fonts', 'wasm', 'iccs']) {
  cpSync(join(pdfjs, d), join(out, 'vendor/pdfjs', d), { recursive: true, filter: (src) => !/quickjs/i.test(src) });
}
// 엑셀 (ExcelJS: MIT, SheetJS: Apache-2.0)
mkdirSync(join(out, 'vendor/exceljs'), { recursive: true });
cpSync('node_modules/exceljs/dist/exceljs.min.js', join(out, 'vendor/exceljs/exceljs.min.js'));
cpSync('node_modules/exceljs/LICENSE', join(out, 'vendor/exceljs/LICENSE'));
mkdirSync(join(out, 'vendor/xlsx'), { recursive: true });
cpSync('node_modules/xlsx/dist/xlsx.full.min.js', join(out, 'vendor/xlsx/xlsx.full.min.js'));
cpSync('node_modules/xlsx/LICENSE', join(out, 'vendor/xlsx/LICENSE'));

let css = '';
for (const fam of ['noto-serif-kr', 'noto-sans-kr']) {
  const pkg = `node_modules/@fontsource/${fam}`;
  for (const w of ['400', '700']) {
    let c = readFileSync(join(pkg, `${w}.css`), 'utf8');
    c = c.replace(/,\s*url\([^)]*\.woff\) format\('woff'\)/g, '');
    c = c.replace(/url\(\.\/files\//g, `url(./${fam}/`);
    css += c + '\n';
  }
  mkdirSync(join(out, 'vendor/fonts', fam), { recursive: true });
  for (const f of readdirSync(join(pkg, 'files'))) {
    if (/-(400|700)-normal\.woff2$/.test(f)) cpSync(join(pkg, 'files', f), join(out, 'vendor/fonts', fam, f));
  }
}
mkdirSync(join(out, 'vendor/fonts/pretendard'), { recursive: true });
for (const [w, n] of [['400', 'Regular'], ['700', 'Bold']]) {
  cpSync(`node_modules/pretendard/dist/web/static/woff2/Pretendard-${n}.woff2`, join(out, `vendor/fonts/pretendard/Pretendard-${n}.woff2`));
  css += `@font-face{font-family:'Pretendard';font-style:normal;font-display:swap;font-weight:${w};src:url(./pretendard/Pretendard-${n}.woff2) format('woff2');}\n`;
}
writeFileSync(join(out, 'vendor/fonts/fonts.css'), css);

// 서비스 워커가 미리 저장할 파일 목록 (내용 해시로 버전 결정)
const files = [];
const walk = (d) => { for (const f of readdirSync(d)) { const p = join(d, f); statSync(p).isDirectory() ? walk(p) : files.push(p); } };
walk(out);
const list = files.map((p) => relative(out, p).split('\\').join('/')).filter((p) => p !== 'sw.js' && p !== 'precache.js').sort();
const h = createHash('sha256');
for (const p of list) h.update(p).update(readFileSync(join(out, p)));
const version = h.digest('hex').slice(0, 12);
writeFileSync(join(out, 'precache.js'), `self.PRECACHE_VERSION=${JSON.stringify(version)};\nself.PRECACHE_FILES=${JSON.stringify(['./', ...list.filter((p) => p !== 'index.html')])};\n`);
console.log(`files: ${list.length}, version: ${version}`);
