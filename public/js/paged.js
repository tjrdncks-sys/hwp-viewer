// 쪽 단위 문서 뷰어 (HWP·HWPX·PDF 공통)
// 형식별 차이는 adapter가 맡는다:
//   adapter.kind, adapter.pageCount, adapter.pageSize(i) → {w, h} (100% 배율의 CSS px)
//   adapter.render(i, el, scale) → 글자 요소 배열(또는 Promise). 검색 형광펜 위치 계산에 쓴다.
//   adapter.unrender?(i, el), adapter.rerenderOnZoom (캔버스처럼 배율이 바뀌면 다시 그려야 하는지)
//   adapter.pageText(i) → 글자 요소와 같은 순서의 문자열 배열(또는 Promise)
//   adapter.destroy()
import { els, normQuery, attachPinch, yieldToUI } from './ui.js';

const PDF_CSS_UNITS = 96 / 72;
const st = {
  ad: null, pages: [], scale: 1, fit: true, maxW: 0, observer: null, zoomTimer: 0,
  search: { index: null, building: null, token: 0, query: '', matches: [], cur: -1 },
};

export const isOpen = () => !!st.ad;
export const adapter = () => st.ad;

export function open(ad) {
  close();
  st.ad = ad;
  els.viewer.hidden = false;
  els.pageno.hidden = false;
  build(false);
  // 처음 표시할 때 실제 화면 폭 기준으로 다시 맞춤
  requestAnimationFrame(() => { if (st.fit) applyScale(fitScale()); els.viewer.scrollTop = 0; updatePageNo(); });
}

export function close() {
  st.observer?.disconnect();
  st.observer = null;
  clearTimeout(st.zoomTimer);
  for (const p of st.pages) p.gen++;
  els.pages.textContent = '';
  st.pages = [];
  resetSearch();
  if (st.ad) { try { st.ad.destroy(); } catch { /* 이미 해제됨 */ } }
  st.ad = null;
  els.viewer.hidden = true;
  els.pageno.hidden = true;
}

// 같은 문서의 다른 판(예: 줄 배치 보정판)으로 바꾸되 보던 위치를 유지
export function replace(ad) {
  const v = els.viewer;
  const page = currentPage();
  const p = st.pages[page];
  const frac = p ? (v.scrollTop - p.el.offsetTop) / (p.el.offsetHeight || 1) : 0;
  const old = st.ad;
  st.observer?.disconnect();
  for (const q of st.pages) q.gen++;
  resetSearch();
  st.ad = ad;
  try { old?.destroy(); } catch { /* 무시 */ }
  build(true);
  const np = st.pages[Math.min(page, st.pages.length - 1)];
  if (np) v.scrollTop = np.el.offsetTop + frac * np.el.offsetHeight;
  updatePageNo();
}

function build(keepView) {
  const ad = st.ad;
  els.pages.textContent = '';
  els.pages.dataset.kind = ad.kind;
  st.pages = [];
  st.maxW = 0;
  for (let i = 0; i < ad.pageCount; i++) {
    let size = null;
    try { size = ad.pageSize(i); } catch { /* 기본값 */ }
    const { w, h } = size && size.w > 0 && size.h > 0 ? size : { w: 793.7, h: 1122.5 };
    const el = document.createElement('div');
    el.className = 'page';
    el.dataset.index = i;
    els.pages.appendChild(el);
    st.pages.push({ el, w, h, rendered: false, renderedScale: 0, textEls: null, gen: 0 });
    st.maxW = Math.max(st.maxW, w);
  }
  if (keepView && !st.fit) {
    const s = st.scale;
    st.scale = 1;
    applyScale(s);
  } else {
    st.fit = true;
    applyScale(fitScale());
  }
  st.observer = new IntersectionObserver(onIntersect, { root: els.viewer, rootMargin: '150% 0px' });
  for (const p of st.pages) st.observer.observe(p.el);
  if (!keepView) els.viewer.scrollTop = 0;
}

function onIntersect(entries) {
  for (const en of entries) {
    const i = +en.target.dataset.index;
    const p = st.pages[i];
    if (!p) continue;
    if (en.isIntersecting) renderPage(p, i);
    else if (p.rendered) unrenderPage(p, i); // 멀리 있는 쪽은 메모리 해제
  }
}

export function renderPage(p, i) {
  if (p.rendered || !st.ad) return p.promise;
  p.rendered = true;
  p.promise = drawPage(p, i);
  return p.promise;
}

async function drawPage(p, i) {
  const gen = ++p.gen;
  const scale = st.scale;
  try {
    const textEls = await st.ad.render(i, p.el, scale);
    if (gen !== p.gen) return;
    p.el.classList.remove('error');
    p.textEls = textEls || [];
    p.renderedScale = scale;
    paintHighlights(i);
  } catch (e) {
    if (gen !== p.gen || e?.name === 'RenderingCancelledException') return;
    console.error(e);
    p.el.classList.add('error');
    p.el.dataset.error = `${i + 1}쪽을 그리지 못했습니다.`;
  }
}

function unrenderPage(p, i) {
  p.gen++;
  p.rendered = false;
  p.promise = null;
  p.textEls = null;
  try { st.ad.unrender?.(i, p.el); } catch { /* 무시 */ }
  p.el.textContent = '';
}

// 캔버스로 그리는 형식(PDF)은 확대/축소가 끝나면 선명하게 다시 그린다
function scheduleRerender() {
  if (!st.ad?.rerenderOnZoom) return;
  clearTimeout(st.zoomTimer);
  st.zoomTimer = setTimeout(() => {
    st.pages.forEach((p, i) => {
      if (p.rendered && p.renderedScale && Math.abs(st.scale / p.renderedScale - 1) > 0.1) {
        p.promise = drawPage(p, i);
      }
    });
  }, 250);
}

function fitScale() {
  const avail = els.viewer.clientWidth || window.innerWidth;
  return Math.max(0.1, (avail - 12) / (st.maxW || 794));
}

function applyScale(scale, anchor) {
  scale = Math.min(6, Math.max(0.15, scale));
  const v = els.viewer;
  // 확대 기준점(화면 중앙 또는 손가락 위치)을 유지
  const ax = anchor?.x ?? v.clientWidth / 2;
  const ay = anchor?.y ?? v.clientHeight / 2;
  const ratio = scale / st.scale;
  const docX = v.scrollLeft + ax;
  const docY = v.scrollTop + ay;
  st.scale = scale;
  for (const p of st.pages) {
    p.el.style.width = `${p.w * scale}px`;
    p.el.style.height = `${p.h * scale}px`;
  }
  // PDF 글자층은 이 값으로 글자 크기를 맞춘다
  els.pages.style.setProperty('--total-scale-factor', String(PDF_CSS_UNITS * scale));
  // 넓어지면 좌우 스크롤 가능하도록 컨테이너 폭 지정
  els.pages.style.width = `${Math.max(v.clientWidth, st.maxW * scale + 12)}px`;
  v.scrollLeft = docX * ratio - ax;
  v.scrollTop = docY * ratio - ay;
  scheduleRerender();
}

export function zoomIn() { st.fit = false; applyScale(st.scale * 1.25); }
export function zoomOut() { st.fit = false; applyScale(st.scale / 1.25); }
export function zoomFit() { st.fit = true; applyScale(fitScale()); }
export function onResize() { if (st.ad && st.fit) applyScale(fitScale()); }

export function currentPage() {
  if (!st.pages.length) return 0;
  const v = els.viewer;
  const mid = v.scrollTop + v.clientHeight / 3;
  let lo = 0, hi = st.pages.length - 1;
  while (lo < hi) {
    const m = (lo + hi + 1) >> 1;
    if (st.pages[m].el.offsetTop <= mid) lo = m; else hi = m - 1;
  }
  return lo;
}

let pagenoTimer = 0;
function updatePageNo() {
  if (!st.pages.length) return;
  els.pageno.textContent = `${currentPage() + 1} / ${st.pages.length}`;
  els.pageno.style.opacity = '1';
  clearTimeout(pagenoTimer);
  pagenoTimer = setTimeout(() => { els.pageno.style.opacity = '0.55'; }, 1500);
}

els.viewer.addEventListener('scroll', updatePageNo, { passive: true });
els.pageno.onclick = () => {
  const n = st.pages.length;
  const v = prompt(`이동할 쪽 번호 (1-${n})`, String(currentPage() + 1));
  const i = parseInt(v, 10);
  if (i >= 1 && i <= n) els.viewer.scrollTop = st.pages[i - 1].el.offsetTop - 8;
};
attachPinch(els.viewer, els.pages, {
  getScale: () => st.scale,
  commit: (s, at) => { if (!st.ad) return; st.fit = false; applyScale(s, at); },
});

// ---------- 문서 내 검색 ----------
// 쪽마다 글자 요소의 문자열을 이어 붙여 찾는다(띄어쓰기 무시). map[n] = [요소 순번, 요소 안 위치(-1이면 요소 전체)]
function indexStrings(strings) {
  let chars = '';
  const map = [];
  strings.forEach((s, k) => {
    s = String(s ?? '');
    const nfc = s.normalize('NFC');
    const exact = nfc === s;
    const src = exact ? s : nfc;
    for (let j = 0; j < src.length; j++) {
      const ch = src[j];
      if (/\s/.test(ch)) continue;
      const low = ch.toLowerCase();
      chars += low;
      for (let x = 0; x < low.length; x++) map.push([k, exact ? j : -1]);
    }
  });
  return { chars, map };
}

function buildIndex(onProgress) {
  const s = st.search;
  if (s.index) return Promise.resolve(s.index);
  if (s.building) return s.building;
  const token = s.token;
  const ad = st.ad;
  s.building = (async () => {
    const n = ad.pageCount;
    const out = [];
    let t = performance.now();
    for (let i = 0; i < n; i++) {
      if (token !== s.token) throw new Error('cancelled');
      let page = { chars: '', map: [] };
      try { page = indexStrings(await ad.pageText(i)); } catch (e) { console.warn('검색 색인 실패', i, e); }
      out.push(page);
      if (performance.now() - t > 40) { // 화면이 멈추지 않도록 틈틈이 양보
        onProgress?.(`색인 ${i + 1}/${n}`);
        await yieldToUI();
        t = performance.now();
      }
    }
    if (token !== s.token) throw new Error('cancelled');
    s.index = out;
    return out;
  })();
  s.building.catch(() => {}).finally(() => { if (token === s.token) s.building = null; });
  return s.building;
}

export function prepareSearch(onProgress) { return buildIndex(onProgress).catch(() => null); }

export async function find(q, onProgress) {
  const s = st.search;
  s.query = q;
  s.matches = [];
  s.cur = -1;
  if (!q) { repaintAll(); return { count: 0, cur: -1 }; }
  let index;
  try { index = await buildIndex(onProgress); } catch { return null; }
  if (q !== s.query) return null; // 그 사이 검색어가 바뀜
  for (let pg = 0; pg < index.length; pg++) {
    const { chars, map } = index[pg];
    let from = 0;
    for (;;) {
      const at = chars.indexOf(q, from);
      if (at < 0) break;
      // 요소별로 [시작, 끝) 범위를 묶는다
      const parts = new Map();
      for (const [k, j] of map.slice(at, at + q.length)) {
        const cur = parts.get(k);
        if (j < 0 || cur?.whole) parts.set(k, { whole: true });
        else if (!cur) parts.set(k, { start: j, end: j + 1 });
        else { cur.start = Math.min(cur.start, j); cur.end = Math.max(cur.end, j + 1); }
      }
      s.matches.push({ page: pg, parts: [...parts].map(([k, r]) => ({ k, ...r })) });
      from = at + q.length;
    }
  }
  if (s.matches.length) {
    // 지금 보고 있는 쪽 이후의 첫 결과부터
    const here = currentPage();
    const k = s.matches.findIndex((m) => m.page >= here);
    s.cur = k >= 0 ? k : 0;
  }
  repaintAll();
  if (s.cur >= 0) await go(s.cur);
  return { count: s.matches.length, cur: s.cur };
}

export function step(dir) {
  const s = st.search;
  const n = s.matches.length;
  if (!n) return { count: 0, cur: -1 };
  go((s.cur + dir + n) % n);
  return { count: n, cur: s.cur };
}

export function clearSearch() {
  const s = st.search;
  s.query = '';
  s.matches = [];
  s.cur = -1;
  repaintAll();
}

function resetSearch() {
  const s = st.search;
  s.token++;
  s.index = null;
  s.building = null;
  s.query = '';
  s.matches = [];
  s.cur = -1;
}

function rectsFor(el, part) {
  const node = el.firstChild;
  if (!part.whole && node && node.nodeType === Node.TEXT_NODE) {
    const len = node.length;
    const start = Math.min(part.start, len), end = Math.min(part.end, len);
    if (end > start) {
      const range = document.createRange();
      range.setStart(node, start);
      range.setEnd(node, end);
      const rects = [...range.getClientRects()].filter((r) => r.width || r.height);
      if (rects.length) return rects;
    }
  }
  const r = el.getBoundingClientRect();
  return r.width || r.height ? [r] : [];
}

function paintHighlights(pg) {
  const p = st.pages[pg];
  if (!p) return;
  p.el.querySelector('.hl-layer')?.remove();
  const s = st.search;
  if (!p.rendered || !p.textEls || !s.matches.length) return;
  const pr = p.el.getBoundingClientRect();
  if (!pr.width || !pr.height) return;
  let layer = null;
  s.matches.forEach((m, mi) => {
    if (m.page !== pg) return;
    for (const part of m.parts) {
      const el = p.textEls[part.k];
      if (!el) continue;
      for (const r of rectsFor(el, part)) {
        if (!layer) { layer = document.createElement('div'); layer.className = 'hl-layer'; }
        const d = document.createElement('div');
        d.className = mi === s.cur ? 'hl cur' : 'hl';
        // 쪽 크기에 대한 비율로 저장해서 확대/축소해도 위치가 유지되게 함
        d.style.left = `${((r.left - pr.left) / pr.width) * 100}%`;
        d.style.top = `${((r.top - pr.top) / pr.height) * 100}%`;
        d.style.width = `${(r.width / pr.width) * 100}%`;
        d.style.height = `${(r.height / pr.height) * 100}%`;
        layer.appendChild(d);
      }
    }
  });
  if (layer) p.el.appendChild(layer);
}

function repaintAll() {
  st.pages.forEach((p, i) => { if (p.rendered || p.el.querySelector('.hl-layer')) paintHighlights(i); });
}

async function go(k) {
  const s = st.search;
  const m = s.matches[k];
  if (!m) return;
  const prevPage = s.matches[s.cur]?.page;
  s.cur = k;
  const p = st.pages[m.page];
  const v = els.viewer;
  if (!p.rendered) {
    v.scrollTop = p.el.offsetTop - 8; // 먼저 그 쪽으로 이동
    await renderPage(p, m.page);
    if (s.cur !== k) return;
  } else {
    await p.promise;
    paintHighlights(m.page);
  }
  if (prevPage != null && prevPage !== m.page) paintHighlights(prevPage);
  const mark = p.el.querySelector('.hl.cur');
  const vr = v.getBoundingClientRect();
  if (mark) {
    const r = mark.getBoundingClientRect();
    v.scrollTop += r.top - vr.top - v.clientHeight * 0.4;
    if (r.left < vr.left + 8 || r.right > vr.right - 8) v.scrollLeft += r.left - vr.left - v.clientWidth / 2 + r.width / 2;
  } else {
    v.scrollTop = p.el.offsetTop - 8;
  }
}

// 테스트용
export const _state = st;
