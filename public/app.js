import init, { HwpDocument } from './vendor/rhwp/rhwp.js';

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
const state = { doc: null, pages: [], scale: 1, fit: true, maxW: 0, observer: null, name: '' };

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

function buildPages() {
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
  state.fit = true;
  applyScale(fitScale());

  state.observer?.disconnect();
  state.observer = new IntersectionObserver(onIntersect, { root: els.viewer, rootMargin: '150% 0px' });
  for (const p of state.pages) state.observer.observe(p.el);
  els.viewer.scrollTop = 0;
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
    const svg = state.doc.renderPageSvg(i);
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
  } catch (e) {
    console.error(e);
    p.el.classList.add('error');
    p.el.dataset.error = `${i + 1}쪽을 그리지 못했습니다.`;
  }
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
  els.title.textContent = name;
  document.title = `${name} - HWP 뷰어`;
  if (history.state?.view !== 'doc') history.pushState({ view: 'doc' }, '');
  // 처음 표시할 때 실제 화면 폭 기준으로 다시 맞춤
  requestAnimationFrame(() => { if (state.fit) applyScale(fitScale()); els.viewer.scrollTop = 0; updatePageNo(); });
}

function closeDoc() {
  state.observer?.disconnect();
  state.observer = null;
  els.pages.textContent = '';
  state.pages = [];
  if (state.doc) { try { state.doc.free(); } catch { /* 이미 해제됨 */ } }
  state.doc = null;
}

function showHome() {
  closeDoc();
  els.home.hidden = false;
  els.viewer.hidden = true;
  els.pageno.hidden = true;
  els.zoom.hidden = true;
  els.btnHome.hidden = true;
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

// 테스트용
window.__hwp = { openBytes, state };
