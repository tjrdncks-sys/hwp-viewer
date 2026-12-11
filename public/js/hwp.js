// HWP·HWPX: rhwp(WebAssembly)로 쪽마다 SVG를 그린다
import init, { HwpDocument } from '../vendor/rhwp/rhwp.js';
import { unzipSync, zipSync, strFromU8, strToU8 } from '../vendor/fflate/fflate.js';
import { yieldToUI } from './ui.js';

// rhwp는 줄바꿈 계산에 브라우저의 글자 폭 측정을 쓸 수 있다. WASM 초기화 전에 등록해야 한다.
let measureCtx = null;
let lastFont = '';
globalThis.measureTextWidth = (font, text) => {
  if (!measureCtx) measureCtx = document.createElement('canvas').getContext('2d');
  if (font !== lastFont) { measureCtx.font = font; lastFont = font; }
  return measureCtx.measureText(text).width;
};

let ready = null;
export function ensureHwpReady() {
  if (!ready) {
    ready = Promise.all([init({ module_or_path: new URL('../vendor/rhwp/rhwp_bg.wasm', import.meta.url) }), loadFonts()]);
    ready.catch(() => { ready = null; });
  }
  return ready;
}

// 글꼴 파일은 글자 범위별로 나뉘어 있어서, 그리기 전에 전부 불러와야 모양이 안정적이다.
const FONT_FAMILIES = new Set(['Noto Serif KR', 'Noto Sans KR', 'Pretendard']);
async function loadFonts() {
  const jobs = [];
  for (const face of document.fonts) {
    const fam = face.family.replace(/^["']|["']$/g, '');
    if (FONT_FAMILIES.has(fam) && face.status === 'unloaded') jobs.push(face.load().catch(() => null));
  }
  await Promise.all(jobs);
  await document.fonts.ready;
  lastFont = '';
}

function describeError(e) {
  const msg = String(e && e.message ? e.message : e);
  if (/password|암호|encrypt/i.test(msg)) return '암호가 걸린 문서는 아직 열 수 없습니다.';
  if (/signature|format|not a|invalid|cfb|zip/i.test(msg)) return 'HWP/HWPX 형식이 아니거나 손상된 파일입니다.';
  return msg;
}

export async function openHwp(bytes, name) {
  await ensureHwpReady();
  let doc;
  try { doc = new HwpDocument(bytes); } catch (e) { throw new Error(describeError(e)); }
  try { doc.setFileName(name); } catch { /* 선택 기능 */ }
  return makeAdapter(doc);
}

const PX_PER_HWPUNIT = 96 / 7200; // HWP 단위(1/7200인치) → CSS px

function makeAdapter(doc) {
  return {
    kind: 'hwp',
    doc,
    pageCount: doc.pageCount(),
    pageSize(i) {
      const info = JSON.parse(doc.getPageInfo(i));
      const w = info.width ?? info.widthPx ?? (info.pageWidth != null ? info.pageWidth * PX_PER_HWPUNIT : null);
      const h = info.height ?? info.heightPx ?? (info.pageHeight != null ? info.pageHeight * PX_PER_HWPUNIT : null);
      return { w, h };
    },
    render(i, el) {
      el.innerHTML = uniquifySvgIds(doc.renderPageSvg(i), `pg${i}-`);
      const s = el.querySelector('svg');
      if (s) {
        if (!s.getAttribute('viewBox')) {
          const w = parseFloat(s.getAttribute('width')) || 794;
          const h = parseFloat(s.getAttribute('height')) || 1123;
          s.setAttribute('viewBox', `0 0 ${w} ${h}`);
        }
        s.removeAttribute('width');
        s.removeAttribute('height');
        s.setAttribute('preserveAspectRatio', 'xMidYMid meet');
      }
      return [...el.querySelectorAll('svg text')];
    },
    pageText(i) {
      let root = new DOMParser().parseFromString(doc.renderPageSvg(i), 'image/svg+xml');
      if (root.querySelector('parsererror')) root = new DOMParser().parseFromString(doc.renderPageSvg(i), 'text/html');
      return [...root.querySelectorAll('text')].map((t) => t.textContent);
    },
    destroy() { doc.free(); },
  };
}

// 렌더러는 쪽마다 잘라내기 영역 등의 id를 1번부터 다시 매긴다(cell-clip-17 등).
// 여러 쪽을 한 화면에 넣으면 id가 겹쳐 다른 쪽의 잘라내기 영역이 적용되므로 쪽별 접두어를 붙인다.
function uniquifySvgIds(svg, prefix) {
  return svg
    .replace(/\bid=(["'])([^"']+)\1/g, (m, q, id) => `id=${q}${prefix}${id}${q}`)
    .replace(/url\(\s*(["']?)#([^)"'\s]+)\1\s*\)/g, (m, q, id) => `url(${q}#${prefix}${id}${q})`)
    .replace(/\b((?:xlink:)?href)=(["'])#([^"']+)\2/g, (m, attr, q, id) => `${attr}=${q}#${prefix}${id}${q}`);
}

// ---------- 줄 배치 보정 (HWPX) ----------
// 일부 HWPX는 줄 위치 정보가 문단당 1개뿐이거나 비어 있다. 렌더러가 이 정보를 일부만 믿고
// 일부는 새로 계산하면서 문단이 겹치거나 표 칸 글자가 잘리는 경우가 있다.
// 문서를 먼저 그대로 보여준 뒤, 뒤에서 겹침·잘림을 검사하고, 줄 정보를 지운 판이
// 실제로 더 나을 때만 바꿔서 보여준다. (정상 문서는 줄 정보를 지우면 오히려 원본과 달라지므로 손대지 않는다.)
export const isZip = (b) => b.length > 4 && b[0] === 0x50 && b[1] === 0x4b;

function stripLinesegs(bytes) {
  const files = unzipSync(bytes);
  const out = {};
  let changed = 0;
  for (const [name, data] of Object.entries(files)) {
    if (/^Contents\/section\d+\.xml$/i.test(name)) {
      const xml = strFromU8(data);
      const fixed = xml.replace(/<(\w+:)?linesegarray\b[^>]*?(?:\/>|>[\s\S]*?<\/\1?linesegarray>)/g, '');
      if (fixed !== xml) changed++;
      out[name] = [strToU8(fixed), { level: 0 }];
    } else {
      out[name] = [data, { level: 0 }];
    }
  }
  return changed ? zipSync(out) : null;
}

// 쪽마다 (1) 서로 다른 문단 글자가 겹치는 곳, (2) 표 칸 밖으로 잘린 글자 수를 센다.
function pageProblems(doc, i) {
  let n = 0;
  const runs = JSON.parse(doc.getPageTextLayout(i)).runs.filter((r) => r.text && r.text.trim() && r.w > 0 && r.h > 0);
  const key = (r) => `${r.parentParaIdx ?? ''}/${r.controlIdx ?? ''}/${r.cellIdx ?? ''}/${r.paraIdx}`;
  for (let a = 0; a < runs.length; a++) {
    for (let c = a + 1; c < runs.length; c++) {
      const A = runs[a], C = runs[c];
      if (key(A) === key(C)) continue;
      const ix = Math.min(A.x + A.w, C.x + C.w) - Math.max(A.x, C.x);
      const iy = Math.min(A.y + A.h, C.y + C.h) - Math.max(A.y, C.y);
      if (ix > 0 && iy > 0 && ix * iy > 0.3 * Math.min(A.w * A.h, C.w * C.h)) n++;
    }
  }
  const svg = new DOMParser().parseFromString(doc.renderPageSvg(i), 'image/svg+xml');
  const clips = {};
  svg.querySelectorAll('clipPath').forEach((c) => {
    const r = c.querySelector('rect');
    if (r && /cell/.test(c.id)) clips[c.id] = [+r.getAttribute('y'), +r.getAttribute('y') + +r.getAttribute('height')];
  });
  svg.querySelectorAll('g[clip-path]').forEach((g) => {
    const cr = clips[(g.getAttribute('clip-path').match(/#([^)'"]+)/) || [])[1]];
    if (!cr) return;
    g.querySelectorAll(':scope > text').forEach((t) => {
      const fs = +t.getAttribute('font-size') || 0;
      if (!fs || !t.textContent.trim()) return;
      let y = t.getAttribute('y');
      if (y == null) y = ((t.getAttribute('transform') || '').match(/translate\([^,]+,\s*([-\d.]+)/) || [])[1];
      y = +y;
      if (Number.isFinite(y) && (y + 0.12 * fs > cr[1] + 1 || y - 0.8 * fs < cr[0] - 1)) n++;
    });
  });
  return n;
}

// 문서 전체 문제 수. 화면이 멈추지 않게 틈틈이 양보하고, 취소되면 null.
export async function countProblems(doc, isStale, limit = Infinity) {
  let total = 0;
  let t = performance.now();
  for (let i = 0, n = doc.pageCount(); i < n; i++) {
    try { total += pageProblems(doc, i); } catch (e) { console.warn('배치 검사 실패', i, e); }
    if (total >= limit) return total;
    if (performance.now() - t > 30) {
      await yieldToUI();
      if (isStale()) return null;
      t = performance.now();
    }
  }
  return isStale() ? null : total;
}

// 보정판이 더 나으면 새 adapter를, 아니면 null을 돌려준다.
export async function improveLayout(ad, bytes, name, isStale) {
  if (!isZip(bytes)) return null;
  try {
    if (!JSON.parse(ad.doc.getValidationWarnings()).count) return null; // 줄 정보가 완전한 문서
  } catch { return null; }
  const before = await countProblems(ad.doc, isStale);
  if (!before) return null;
  let fixed = null;
  try {
    const fixedBytes = stripLinesegs(bytes);
    if (!fixedBytes) return null;
    fixed = new HwpDocument(fixedBytes);
    try { fixed.setFileName(name); } catch { /* 선택 기능 */ }
    const after = await countProblems(fixed, isStale, before);
    if (after == null || after >= before || isStale()) { fixed.free(); return null; }
    console.info(`줄 배치 보정: 문제 ${before} → ${after}`);
    return makeAdapter(fixed);
  } catch (e) {
    console.warn('줄 배치 보정 실패', e);
    try { fixed?.free(); } catch { /* 무시 */ }
    return null;
  }
}

// 압축 파일 안의 파일 이름만 확인 (압축은 풀지 않음)
export function unzipNames(bytes) {
  const names = [];
  unzipSync(bytes, { filter: (f) => { names.push(f.name); return false; } });
  return names;
}
