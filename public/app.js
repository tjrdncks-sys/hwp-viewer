import init, { HwpDocument } from './vendor/rhwp/rhwp.js';
import { unzipSync, zipSync, strFromU8, strToU8 } from './vendor/fflate/fflate.js';

const $ = (id) => document.getElementById(id);
const els = {
  title: $('title'), home: $('home'), viewer: $('viewer'), pages: $('pages'), pageno: $('pageno'),
  busy: $('busy'), busyText: $('busy-text'), status: $('status'), zoom: $('zoom'), btnHome: $('btn-home'),
  recentWrap: $('recent-wrap'), recent: $('recent'),
};

// ---------- 렌더러 준비 ----------
// rhwp는 줄바꿈 계산에 브라우저의 글자 폭 측정을 쓴다. WASM 초기화 전에 등록해야 한다.
let measureCtx = null;
let lastFont = '';
globalThis.measureTextWidth = (font, text) => {
  if (!measureCtx) measureCtx = document.createElement('canvas').getContext('2d');
  if (font !== lastFont) { measureCtx.font = font; lastFont = font; }
  return measureCtx.measureText(text).width;
};

let ready = null;
function ensureReady() {
  if (!ready) ready = Promise.all([init({ module_or_path: './vendor/rhwp/rhwp_bg.wasm' }), loadFonts()]);
  return ready;
}

// 글꼴 파일은 글자 범위별로 나뉘어 있어서, 측정 전에 전부 불러와야 줄바꿈이 원본과 맞는다.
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

// ---------- 문서 표시 ----------
const state = { doc: null, pages: [], scale: 1, fit: true, maxW: 0, observer: null, name: '', openId: 0 };

function showBusy(text) { els.busyText.textContent = text; els.busy.hidden = false; }
function hideBusy() { els.busy.hidden = true; }
const nextFrame = () => new Promise((r) => requestAnimationFrame(() => setTimeout(r, 0)));

async function openBytes(bytes, name, { remember = true } = {}) {
  els.status.textContent = '';
  showBusy(`${name} 여는 중…`);
  await nextFrame();
  try {
    await ensureReady();
    let doc;
    try {
      doc = new HwpDocument(bytes);
    } catch (e) {
      throw new Error(describeError(e));
    }
    closeDoc();
    state.doc = doc;
    state.name = name;
    try { doc.setFileName(name); } catch { /* 선택 기능 */ }
    buildPages();
    showViewer(name);
    if (remember) saveRecent(name, bytes).catch(() => {});
    if (isZip(bytes)) checkLayout(bytes, name, state.openId);
  } catch (e) {
    console.error(e);
    showHome();
    els.status.textContent = `파일을 열지 못했습니다: ${name}\n${e.message || e}`;
  } finally {
    hideBusy();
  }
}

function describeError(e) {
  const msg = String(e && e.message ? e.message : e);
  if (/password|암호|encrypt/i.test(msg)) return '암호가 걸린 문서는 아직 열 수 없습니다.';
  if (/signature|format|not a|invalid|cfb|zip/i.test(msg)) return 'HWP/HWPX 형식이 아니거나 손상된 파일입니다.';
  return msg;
}

const PX_PER_HWPUNIT = 96 / 7200; // HWP 단위(1/7200인치) → CSS px

function pageSize(i) {
  try {
    const info = JSON.parse(state.doc.getPageInfo(i));
    const w = info.width ?? info.widthPx ?? (info.pageWidth != null ? info.pageWidth * PX_PER_HWPUNIT : null);
    const h = info.height ?? info.heightPx ?? (info.pageHeight != null ? info.pageHeight * PX_PER_HWPUNIT : null);
    if (w > 0 && h > 0) return { w, h };
  } catch { /* 아래 기본값 */ }
  return { w: 793.7, h: 1122.5 }; // A4
}

function buildPages({ keepView = false } = {}) {
  const n = state.doc.pageCount();
  els.pages.textContent = '';
  state.pages = [];
  state.maxW = 0;
  for (let i = 0; i < n; i++) {
    const { w, h } = pageSize(i);
    const el = document.createElement('div');
    el.className = 'page';
    el.dataset.index = i;
    els.pages.appendChild(el);
    state.pages.push({ el, w, h, rendered: false });
    state.maxW = Math.max(state.maxW, w);
  }
  if (keepView && !state.fit) {
    const s = state.scale;
    state.scale = 1;
    applyScale(s);
  } else {
    state.fit = true;
    applyScale(fitScale());
  }

  state.observer?.disconnect();
  state.observer = new IntersectionObserver(onIntersect, { root: els.viewer, rootMargin: '150% 0px' });
  for (const p of state.pages) state.observer.observe(p.el);
  if (!keepView) els.viewer.scrollTop = 0;
}

function onIntersect(entries) {
  for (const en of entries) {
    const p = state.pages[+en.target.dataset.index];
    if (en.isIntersecting) renderPage(p, +en.target.dataset.index);
    else if (p.rendered) { p.el.textContent = ''; p.rendered = false; } // 멀리 있는 페이지는 메모리 해제
  }
}

function renderPage(p, i) {
  if (p.rendered || !state.doc) return;
  p.rendered = true;
  try {
    const svg = uniquifySvgIds(state.doc.renderPageSvg(i), `pg${i}-`);
    p.el.classList.remove('error');
    p.el.innerHTML = svg;
    const s = p.el.querySelector('svg');
    if (s) {
      if (!s.getAttribute('viewBox')) {
        const w = parseFloat(s.getAttribute('width')) || p.w;
        const h = parseFloat(s.getAttribute('height')) || p.h;
        s.setAttribute('viewBox', `0 0 ${w} ${h}`);
      }
      s.removeAttribute('width');
      s.removeAttribute('height');
      s.setAttribute('preserveAspectRatio', 'xMidYMid meet');
    }
    paintHighlights(i);
  } catch (e) {
    console.error(e);
    p.el.classList.add('error');
    p.el.dataset.error = `${i + 1}쪽을 그리지 못했습니다.`;
  }
}

// 렌더러는 쪽마다 잘라내기 영역 등의 id를 1번부터 다시 매긴다(cell-clip-17 등).
// 여러 쪽을 한 화면에 넣으면 id가 겹쳐 다른 쪽의 잘라내기 영역이 적용되므로 쪽별 접두어를 붙인다.
function uniquifySvgIds(svg, prefix) {
  return svg
    .replace(/\bid=(["'])([^"']+)\1/g, (m, q, id) => `id=${q}${prefix}${id}${q}`)
    .replace(/url\(\s*(["']?)#([^)"'\s]+)\1\s*\)/g, (m, q, id) => `url(${q}#${prefix}${id}${q})`)
    .replace(/\b((?:xlink:)?href)=(["'])#([^"']+)\2/g, (m, attr, q, id) => `${attr}=${q}#${prefix}${id}${q}`);
}

function fitScale() {
  const avail = els.viewer.clientWidth || window.innerWidth;
  return Math.max(0.1, (avail - 12) / (state.maxW || 794));
}

function applyScale(scale, anchor) {
  scale = Math.min(6, Math.max(0.15, scale));
  const v = els.viewer;
  // 확대 기준점(화면 중앙 또는 손가락 위치)을 유지
  const ax = anchor?.x ?? v.clientWidth / 2;
  const ay = anchor?.y ?? v.clientHeight / 2;
  const ratio = scale / state.scale;
  const docX = v.scrollLeft + ax;
  const docY = v.scrollTop + ay;
  state.scale = scale;
  for (const p of state.pages) {
    p.el.style.width = `${p.w * scale}px`;
    p.el.style.height = `${p.h * scale}px`;
  }
  // 넓어지면 좌우 스크롤 가능하도록 컨테이너 폭 지정
  els.pages.style.width = `${Math.max(v.clientWidth, state.maxW * scale + 12)}px`;
  v.scrollLeft = docX * ratio - ax;
  v.scrollTop = docY * ratio - ay;
}

function currentPage() {
  const v = els.viewer;
  const mid = v.scrollTop + v.clientHeight / 3;
  let lo = 0, hi = state.pages.length - 1;
  while (lo < hi) {
    const m = (lo + hi + 1) >> 1;
    if (state.pages[m].el.offsetTop <= mid) lo = m; else hi = m - 1;
  }
  return lo;
}

let pagenoTimer = 0;
function updatePageNo() {
  if (!state.pages.length) return;
  els.pageno.textContent = `${currentPage() + 1} / ${state.pages.length}`;
  els.pageno.style.opacity = '1';
  clearTimeout(pagenoTimer);
  pagenoTimer = setTimeout(() => { els.pageno.style.opacity = '0.55'; }, 1500);
}

function showViewer(name) {
  els.home.hidden = true;
  els.viewer.hidden = false;
  els.pageno.hidden = false;
  els.zoom.hidden = false;
  els.btnHome.hidden = false;
  $('btn-search').hidden = false;
  els.title.textContent = name;
  document.title = `${name} - HWP 뷰어`;
  if (history.state?.view !== 'doc') history.pushState({ view: 'doc' }, '');
  // 처음 표시할 때 실제 화면 폭 기준으로 다시 맞춤
  requestAnimationFrame(() => { if (state.fit) applyScale(fitScale()); els.viewer.scrollTop = 0; updatePageNo(); });
}

function closeDoc() {
  state.openId++; // 진행 중인 배치 검사 취소
  state.observer?.disconnect();
  state.observer = null;
  els.pages.textContent = '';
  state.pages = [];
  if (state.doc) { try { state.doc.free(); } catch { /* 이미 해제됨 */ } }
  state.doc = null;
  resetSearch();
}

function showHome() {
  closeDoc();
  els.home.hidden = false;
  els.viewer.hidden = true;
  els.pageno.hidden = true;
  els.zoom.hidden = true;
  els.btnHome.hidden = true;
  $('btn-search').hidden = true;
  els.title.textContent = 'HWP 뷰어';
  document.title = 'HWP 뷰어';
  renderRecent();
}

// ---------- 조작 ----------
els.viewer.addEventListener('scroll', updatePageNo, { passive: true });
window.addEventListener('resize', () => { if (state.doc && state.fit) applyScale(fitScale()); });
$('btn-zoom-in').onclick = () => { state.fit = false; applyScale(state.scale * 1.25); };
$('btn-zoom-out').onclick = () => { state.fit = false; applyScale(state.scale / 1.25); };
$('btn-zoom-fit').onclick = () => { state.fit = true; applyScale(fitScale()); };
els.btnHome.onclick = () => history.back();
window.addEventListener('popstate', () => { if (state.doc) showHome(); });

els.pageno.onclick = () => {
  const n = state.pages.length;
  const v = prompt(`이동할 쪽 번호 (1-${n})`, String(currentPage() + 1));
  const i = parseInt(v, 10);
  if (i >= 1 && i <= n) els.viewer.scrollTop = state.pages[i - 1].el.offsetTop - 8;
};

// 두 손가락 확대/축소
let pinch = null;
const dist = (t) => Math.hypot(t[0].clientX - t[1].clientX, t[0].clientY - t[1].clientY);
els.viewer.addEventListener('touchstart', (e) => {
  if (e.touches.length === 2) {
    const r = els.viewer.getBoundingClientRect();
    pinch = {
      d0: dist(e.touches), s0: state.scale, cur: state.scale,
      x: (e.touches[0].clientX + e.touches[1].clientX) / 2 - r.left,
      y: (e.touches[0].clientY + e.touches[1].clientY) / 2 - r.top,
    };
  }
}, { passive: true });
els.viewer.addEventListener('touchmove', (e) => {
  if (!pinch || e.touches.length !== 2) return;
  e.preventDefault();
  const target = Math.min(6, Math.max(0.15, pinch.s0 * dist(e.touches) / pinch.d0));
  const k = target / pinch.s0;
  // 손가락을 움직이는 동안은 가볍게 CSS 변환만, 손을 떼면 실제 크기 반영
  const ox = els.viewer.scrollLeft + pinch.x;
  const oy = els.viewer.scrollTop + pinch.y;
  els.pages.style.transformOrigin = `${ox}px ${oy}px`;
  els.pages.style.transform = `scale(${k})`;
  pinch.cur = target;
}, { passive: false });
const endPinch = (e) => {
  if (!pinch || e.touches.length >= 2) return;
  const p = pinch;
  pinch = null;
  els.pages.style.transform = '';
  els.pages.style.transformOrigin = '';
  if (Math.abs(p.cur - p.s0) > 0.001) {
    state.fit = false;
    state.scale = p.s0;
    applyScale(p.cur, { x: p.x, y: p.y });
  }
};
els.viewer.addEventListener('touchend', endPinch);
els.viewer.addEventListener('touchcancel', endPinch);

// ---------- 파일 열기 ----------
async function openFile(file) {
  if (!file) return;
  const bytes = new Uint8Array(await file.arrayBuffer());
  await openBytes(bytes, file.name || '문서');
}
for (const id of ['file-input', 'file-input-2']) {
  $(id).addEventListener('change', (e) => { openFile(e.target.files[0]); e.target.value = ''; });
}

// 설치된 앱에서 파일 연결로 열린 경우
if ('launchQueue' in window) {
  window.launchQueue.setConsumer(async (params) => {
    const h = params.files && params.files[0];
    if (h) openFile(await h.getFile());
  });
}

// 다른 앱의 "공유"로 받은 파일
async function openShared() {
  const cache = await caches.open('hwp-viewer-shared');
  const res = await cache.match('./shared-file');
  history.replaceState(null, '', './');
  if (!res) { els.status.textContent = '공유받은 파일을 찾지 못했습니다. 다시 시도해 주세요.'; return; }
  await cache.delete('./shared-file');
  const name = decodeURIComponent(res.headers.get('X-File-Name') || 'shared.hwp');
  await openBytes(new Uint8Array(await res.arrayBuffer()), name);
}

// 브라우저에 끌어다 놓기 (PC에서 시험할 때)
window.addEventListener('dragover', (e) => e.preventDefault());
window.addEventListener('drop', (e) => { e.preventDefault(); openFile(e.dataTransfer.files[0]); });

// ---------- 최근 파일 (휴대폰 안 IndexedDB에만 저장) ----------
const RECENT_MAX = 10;
const RECENT_MAX_BYTES = 30 * 1024 * 1024;
function db() {
  return new Promise((resolve, reject) => {
    const req = indexedDB.open('hwp-viewer', 1);
    req.onupgradeneeded = () => req.result.createObjectStore('recent', { keyPath: 'name' });
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
}
async function tx(mode, fn) {
  const d = await db();
  return new Promise((resolve, reject) => {
    const t = d.transaction('recent', mode);
    const out = fn(t.objectStore('recent'));
    t.oncomplete = () => resolve(out?.result ?? out);
    t.onerror = () => reject(t.error);
  });
}
async function listRecent() {
  const all = await tx('readonly', (s) => s.getAll());
  return (all || []).sort((a, b) => b.time - a.time);
}
async function saveRecent(name, bytes) {
  if (bytes.byteLength > RECENT_MAX_BYTES) return;
  await tx('readwrite', (s) => s.put({ name, time: Date.now(), size: bytes.byteLength, data: bytes.slice() }));
  const all = await listRecent();
  for (const r of all.slice(RECENT_MAX)) await tx('readwrite', (s) => s.delete(r.name));
}
async function renderRecent() {
  let list = [];
  try { list = await listRecent(); } catch { /* IndexedDB 사용 불가 */ }
  els.recent.textContent = '';
  els.recentWrap.hidden = list.length === 0;
  for (const r of list) {
    const li = document.createElement('li');
    const open = document.createElement('button');
    open.className = 'open';
    const nm = document.createElement('span'); nm.className = 'name'; nm.textContent = r.name;
    const meta = document.createElement('span'); meta.className = 'meta';
    meta.textContent = `${new Date(r.time).toLocaleString('ko-KR', { dateStyle: 'short', timeStyle: 'short' })} · ${fmtSize(r.size)}`;
    open.append(nm, meta);
    open.onclick = () => openBytes(new Uint8Array(r.data), r.name);
    const del = document.createElement('button');
    del.className = 'del'; del.textContent = '×'; del.setAttribute('aria-label', `${r.name} 목록에서 삭제`);
    del.onclick = async () => { await tx('readwrite', (s) => s.delete(r.name)); renderRecent(); };
    li.append(open, del);
    els.recent.appendChild(li);
  }
}
$('btn-clear-recent').onclick = async () => {
  if (!confirm('최근 파일 목록을 모두 지울까요?')) return;
  await tx('readwrite', (s) => s.clear());
  renderRecent();
};
const fmtSize = (n) => (n < 1024 * 1024 ? `${Math.max(1, Math.round(n / 1024))}KB` : `${(n / 1048576).toFixed(1)}MB`);

// ---------- 시작 ----------
if ('serviceWorker' in navigator) navigator.serviceWorker.register('./sw.js').catch((e) => console.warn('SW 등록 실패', e));
renderRecent();
if (new URLSearchParams(location.search).has('shared')) openShared();
else ensureReady().catch((e) => { els.status.textContent = `렌더러를 불러오지 못했습니다: ${e.message || e}`; });

// ---------- 줄 배치 보정 (HWPX) ----------
// 일부 HWPX는 줄 위치 정보가 문단당 1개뿐이거나 비어 있다. 렌더러가 이 정보를 일부만 믿고
// 일부는 새로 계산하면서 문단이 겹치거나 표 칸 글자가 잘리는 경우가 있다.
// 문서를 먼저 그대로 보여준 뒤, 뒤에서 겹침·잘림을 검사하고, 줄 정보를 지운 판이
// 실제로 더 나을 때만 바꿔서 보여준다. (정상 문서는 줄 정보를 지우면 오히려 원본과 달라지므로 손대지 않는다.)
const isZip = (b) => b.length > 4 && b[0] === 0x50 && b[1] === 0x4b;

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

// 문서 전체 문제 수. 화면이 멈추지 않게 틈틈이 양보하고, 다른 문서를 열면 null.
async function countProblems(doc, id, limit = Infinity) {
  let total = 0;
  let t = performance.now();
  for (let i = 0, n = doc.pageCount(); i < n; i++) {
    try { total += pageProblems(doc, i); } catch (e) { console.warn('배치 검사 실패', i, e); }
    if (total >= limit) return total;
    if (performance.now() - t > 30) {
      await new Promise((r) => setTimeout(r, 0));
      if (id !== state.openId) return null;
      t = performance.now();
    }
  }
  return id === state.openId ? total : null;
}

async function checkLayout(bytes, name, id) {
  try {
    if (!JSON.parse(state.doc.getValidationWarnings()).count) return; // 줄 정보가 완전한 문서
  } catch { return; }
  const before = await countProblems(state.doc, id);
  if (!before) return;
  let fixed = null;
  try {
    const fixedBytes = stripLinesegs(bytes);
    if (!fixedBytes) return;
    fixed = new HwpDocument(fixedBytes);
    try { fixed.setFileName(name); } catch { /* 선택 기능 */ }
    const after = await countProblems(fixed, id, before);
    if (after == null || after >= before || id !== state.openId) { fixed.free(); return; }
    console.info(`줄 배치 보정: 문제 ${before} → ${after}`);
    swapDoc(fixed);
    toast('글자 겹침·잘림이 있어 줄 배치를 다시 계산했습니다');
  } catch (e) {
    console.warn('줄 배치 보정 실패', e);
    try { fixed?.free(); } catch { /* 무시 */ }
  }
}

function swapDoc(doc) {
  const v = els.viewer;
  const page = currentPage();
  const p = state.pages[page];
  const frac = p ? (v.scrollTop - p.el.offsetTop) / (p.el.offsetHeight || 1) : 0;
  const old = state.doc;
  state.observer?.disconnect();
  resetSearch();
  state.doc = doc;
  try { old.free(); } catch { /* 무시 */ }
  buildPages({ keepView: true });
  const np = state.pages[Math.min(page, state.pages.length - 1)];
  if (np) v.scrollTop = np.el.offsetTop + frac * np.el.offsetHeight;
  updatePageNo();
}

let toastTimer = 0;
function toast(msg) {
  let el = document.getElementById('toast');
  if (!el) { el = document.createElement('div'); el.id = 'toast'; el.setAttribute('role', 'status'); document.body.appendChild(el); }
  el.textContent = msg;
  el.classList.add('show');
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => el.classList.remove('show'), 3500);
}

// ---------- 문서 내 검색 ----------
// 페이지 SVG에는 글자마다 <text> 요소가 있다. 이 글자들을 이어 붙여 검색하고,
// 찾은 글자 요소의 화면 위치에 형광펜 표시를 덧그린다. 띄어쓰기는 무시하고 찾는다.
const search = {
  index: null,        // [{ chars: string, map: number[] }] 페이지별 (글자 → <text> 순번)
  building: null,     // 색인 생성 Promise
  token: 0,           // 문서가 바뀌면 진행 중 작업 무효화
  query: '',
  matches: [],        // [{ page, els: number[] }]
  cur: -1,
};
const sEls = {
  bar: $('searchbar'), input: $('search-input'), count: $('search-count'),
  prev: $('search-prev'), next: $('search-next'),
};
const normQuery = (q) => q.normalize('NFC').replace(/\s+/g, '').toLowerCase();

function parsePageText(svgText) {
  let root = new DOMParser().parseFromString(svgText, 'image/svg+xml');
  if (root.querySelector('parsererror')) root = new DOMParser().parseFromString(svgText, 'text/html');
  let chars = '';
  const map = [];
  root.querySelectorAll('text').forEach((el, k) => {
    for (const ch of el.textContent.normalize('NFC')) {
      if (/\s/.test(ch)) continue;
      const low = ch.toLowerCase();
      chars += low;
      for (let j = 0; j < low.length; j++) map.push(k);
    }
  });
  return { chars, map };
}

function buildIndex() {
  if (search.index) return Promise.resolve(search.index);
  if (search.building) return search.building;
  const token = search.token;
  const doc = state.doc;
  search.building = (async () => {
    const n = state.pages.length;
    const out = [];
    let t = performance.now();
    for (let i = 0; i < n; i++) {
      if (token !== search.token) throw new Error('cancelled');
      let page = { chars: '', map: [] };
      try { page = parsePageText(doc.renderPageSvg(i)); } catch (e) { console.warn('검색 색인 실패', i, e); }
      out.push(page);
      if (performance.now() - t > 40) { // 화면이 멈추지 않도록 틈틈이 양보
        sEls.count.textContent = `색인 ${i + 1}/${n}`;
        await new Promise((r) => setTimeout(r, 0));
        t = performance.now();
      }
    }
    if (token !== search.token) throw new Error('cancelled');
    search.index = out;
    return out;
  })();
  search.building.catch(() => {}).finally(() => { if (token === search.token) search.building = null; });
  return search.building;
}

async function runSearch(raw, { jump = true } = {}) {
  const q = normQuery(raw);
  search.query = q;
  search.matches = [];
  search.cur = -1;
  if (!q) { updateSearchUI(); repaintAll(); return; }
  let index;
  try { index = await buildIndex(); } catch { return; }
  if (q !== search.query) return; // 그 사이 검색어가 바뀜
  for (let pg = 0; pg < index.length; pg++) {
    const { chars, map } = index[pg];
    let from = 0;
    for (;;) {
      const at = chars.indexOf(q, from);
      if (at < 0) break;
      search.matches.push({ page: pg, els: [...new Set(map.slice(at, at + q.length))] });
      from = at + q.length;
    }
  }
  if (search.matches.length) {
    // 지금 보고 있는 쪽 이후의 첫 결과부터
    const here = currentPage();
    const k = search.matches.findIndex((m) => m.page >= here);
    search.cur = k >= 0 ? k : 0;
  }
  updateSearchUI();
  repaintAll();
  if (jump && search.cur >= 0) goToMatch(search.cur);
}

function updateSearchUI() {
  const n = search.matches.length;
  if (!search.query) sEls.count.textContent = '';
  else sEls.count.textContent = n ? `${search.cur + 1}/${n}` : '없음';
  sEls.prev.disabled = sEls.next.disabled = n === 0;
}

function paintHighlights(pg) {
  const p = state.pages[pg];
  if (!p) return;
  p.el.querySelector('.hl-layer')?.remove();
  if (!p.rendered || !search.matches.length) return;
  const svg = p.el.querySelector('svg');
  if (!svg) return;
  const texts = svg.querySelectorAll('text');
  const pr = p.el.getBoundingClientRect();
  if (!pr.width || !pr.height) return;
  let layer = null;
  search.matches.forEach((m, mi) => {
    if (m.page !== pg) return;
    for (const k of m.els) {
      const t = texts[k];
      if (!t) continue;
      const r = t.getBoundingClientRect();
      if (!r.width && !r.height) continue;
      if (!layer) { layer = document.createElement('div'); layer.className = 'hl-layer'; }
      const d = document.createElement('div');
      d.className = mi === search.cur ? 'hl cur' : 'hl';
      // 쪽 크기에 대한 비율로 저장해서 확대/축소해도 위치가 유지되게 함
      d.style.left = `${((r.left - pr.left) / pr.width) * 100}%`;
      d.style.top = `${((r.top - pr.top) / pr.height) * 100}%`;
      d.style.width = `${(r.width / pr.width) * 100}%`;
      d.style.height = `${(r.height / pr.height) * 100}%`;
      layer.appendChild(d);
    }
  });
  if (layer) p.el.appendChild(layer);
}

function repaintAll() {
  state.pages.forEach((p, i) => { if (p.rendered || p.el.querySelector('.hl-layer')) paintHighlights(i); });
}

function goToMatch(k) {
  const m = search.matches[k];
  if (!m) return;
  const prevPage = search.matches[search.cur]?.page;
  search.cur = k;
  updateSearchUI();
  const p = state.pages[m.page];
  const v = els.viewer;
  if (!p.rendered) renderPage(p, m.page); // 아직 안 그린 쪽이면 바로 그림
  else paintHighlights(m.page);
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

function step(dir) {
  const n = search.matches.length;
  if (!n) return;
  goToMatch((search.cur + dir + n) % n);
}

function openSearch() {
  if (!state.doc) return;
  sEls.bar.hidden = false;
  document.body.classList.add('searching');
  sEls.input.focus();
  sEls.input.select();
  buildIndex().catch(() => {}).then(() => { if (!search.query) updateSearchUI(); });
}

function closeSearch() {
  sEls.bar.hidden = true;
  document.body.classList.remove('searching');
  search.query = '';
  search.matches = [];
  search.cur = -1;
  updateSearchUI();
  repaintAll();
}

function resetSearch() {
  search.token++;
  search.index = null;
  search.building = null;
  search.query = '';
  search.matches = [];
  search.cur = -1;
  sEls.input.value = '';
  sEls.bar.hidden = true;
  document.body.classList.remove('searching');
  updateSearchUI();
}

let searchTimer = 0;
sEls.input.addEventListener('input', () => {
  clearTimeout(searchTimer);
  searchTimer = setTimeout(() => runSearch(sEls.input.value), 350);
});
sEls.input.addEventListener('keydown', (e) => {
  if (e.key === 'Enter') {
    e.preventDefault();
    clearTimeout(searchTimer);
    if (normQuery(sEls.input.value) !== search.query) runSearch(sEls.input.value);
    else step(e.shiftKey ? -1 : 1);
    sEls.input.blur(); // 휴대폰 키보드를 내려서 결과가 보이게
  } else if (e.key === 'Escape') closeSearch();
});
sEls.prev.onclick = () => step(-1);
sEls.next.onclick = () => step(1);
$('search-close').onclick = closeSearch;
$('btn-search').onclick = () => (sEls.bar.hidden ? openSearch() : closeSearch());
window.addEventListener('keydown', (e) => {
  if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'f' && state.doc) { e.preventDefault(); openSearch(); }
});

// 테스트용
window.__hwp = { openBytes, state, search, runSearch, step, renderPage, countProblems };
