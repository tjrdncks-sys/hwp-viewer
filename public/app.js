// 문서 뷰어: 파일 종류를 알아내서 알맞은 보기 화면(쪽 단위 / 표)에 넘긴다
import { $, els, showBusy, hideBusy, nextFrame, toast, normQuery } from './js/ui.js';
import * as paged from './js/paged.js';
import * as hwp from './js/hwp.js';

const APP_NAME = '문서 뷰어';
const state = { kind: null, name: '', openId: 0 };
let sheetMod = null;
const loadSheet = async () => (sheetMod ??= await import('./js/sheet.js'));
const loadPdf = () => import('./js/pdf.js');

// ---------- 파일 종류 판별 ----------
const extOf = (name) => (String(name).match(/\.([a-z0-9]+)$/i)?.[1] || '').toLowerCase();
const startsWith = (b, sig) => sig.every((x, i) => b[i] === x);
function zipHas(bytes, re) {
  try {
    let found = false;
    // 압축은 풀지 않고 파일 이름만 확인
    hwp.unzipNames(bytes).forEach((n) => { if (re.test(n)) found = true; });
    return found;
  } catch { return false; }
}
function detect(bytes, name) {
  const ext = extOf(name);
  if (startsWith(bytes, [0x25, 0x50, 0x44, 0x46])) return 'pdf'; // %PDF
  if (startsWith(bytes, [0x50, 0x4b])) {
    if (zipHas(bytes, /^xl\//)) return 'sheet';
    if (ext === 'ods' || zipHas(bytes, /^content\.xml$/) && !zipHas(bytes, /^Contents\//)) return 'sheet';
    return 'hwp';
  }
  if (startsWith(bytes, [0xd0, 0xcf, 0x11, 0xe0])) return ext === 'xls' ? 'sheet' : 'hwp-or-xls'; // OLE 복합 문서
  if (ext === 'pdf') return 'pdf';
  if (['xlsx', 'xlsm', 'xls', 'csv', 'tsv', 'ods'].includes(ext)) return 'sheet';
  if (['hwp', 'hwpx'].includes(ext)) return 'hwp';
  // 글자만 있는 파일이면 CSV로 시도
  const head = bytes.subarray(0, 512);
  if (head.length && !head.includes(0)) return 'sheet';
  return 'hwp';
}

// ---------- 열기 ----------
async function openBytes(bytes, name, { remember = true } = {}) {
  els.status.textContent = '';
  showBusy(`${name} 여는 중…`);
  await nextFrame();
  const id = ++state.openId;
  try {
    let kind = detect(bytes, name);
    let opened = null;
    if (kind === 'hwp-or-xls') {
      try { opened = { kind: 'hwp', ad: await hwp.openHwp(bytes, name) }; } catch { kind = 'sheet'; }
    }
    if (!opened) {
      if (kind === 'pdf') opened = { kind, ad: await (await loadPdf()).openPdf(bytes) };
      else if (kind === 'sheet') {
        const sh = await loadSheet();
        opened = { kind, book: await sh.loadWorkbook(bytes, extOf(name)) };
      } else opened = { kind: 'hwp', ad: await hwp.openHwp(bytes, name) };
    }
    if (id !== state.openId) { opened.ad?.destroy(); return; } // 그 사이 다른 파일을 열었음
    closeAll();
    state.kind = opened.kind;
    state.name = name;
    if (opened.ad) paged.open(opened.ad);
    else sheetMod.open(opened.book);
    showViewer(name);
    if (remember) saveRecent(name, bytes).catch(() => {});
    if (opened.kind === 'hwp' && hwp.isZip(bytes)) {
      const ad = opened.ad;
      hwp.improveLayout(ad, bytes, name, () => id !== state.openId || paged.adapter() !== ad).then((better) => {
        if (!better) return;
        if (id !== state.openId || paged.adapter() !== ad) { better.destroy(); return; }
        closeSearch();
        paged.replace(better);
        toast('글자 겹침·잘림이 있어 줄 배치를 다시 계산했습니다');
      });
    }
  } catch (e) {
    console.error(e);
    if (id !== state.openId) return;
    showHome();
    els.status.textContent = `파일을 열지 못했습니다: ${name}\n${e.message || e}`;
  } finally {
    if (id === state.openId) hideBusy();
  }
}

const view = () => (state.kind === 'sheet' ? sheetMod : state.kind ? paged : null);

function closeAll() {
  resetSearchUI();
  paged.close();
  sheetMod?.close();
  state.kind = null;
}

function showViewer(name) {
  els.home.hidden = true;
  els.zoom.hidden = false;
  els.btnHome.hidden = false;
  els.btnSearch.hidden = false;
  els.title.textContent = name;
  document.title = `${name} - ${APP_NAME}`;
  document.body.dataset.kind = state.kind;
  if (history.state?.view !== 'doc') history.pushState({ view: 'doc' }, '');
}

function showHome() {
  state.openId++;
  closeAll();
  els.home.hidden = false;
  els.zoom.hidden = true;
  els.btnHome.hidden = true;
  els.btnSearch.hidden = true;
  els.title.textContent = APP_NAME;
  document.title = APP_NAME;
  delete document.body.dataset.kind;
  renderRecent();
}

// ---------- 조작 ----------
window.addEventListener('resize', () => view()?.onResize());
$('btn-zoom-in').onclick = () => view()?.zoomIn();
$('btn-zoom-out').onclick = () => view()?.zoomOut();
$('btn-zoom-fit').onclick = () => view()?.zoomFit();
els.btnHome.onclick = () => history.back();
window.addEventListener('popstate', () => { if (state.kind) showHome(); });

async function openFile(file) {
  if (!file) return;
  const bytes = new Uint8Array(await file.arrayBuffer());
  await openBytes(bytes, file.name || '문서');
}
for (const id of ['file-input', 'file-input-2']) {
  $(id).addEventListener('change', (e) => { openFile(e.target.files[0]); e.target.value = ''; });
}

// 설치된 앱에서 파일 연결로 열린 경우 (PC)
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
  const name = decodeURIComponent(res.headers.get('X-File-Name') || 'shared');
  await openBytes(new Uint8Array(await res.arrayBuffer()), name);
}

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
const KIND_LABEL = { pdf: 'PDF', xlsx: '엑셀', xlsm: '엑셀', xls: '엑셀', csv: 'CSV', tsv: 'CSV', ods: '표', hwp: 'HWP', hwpx: 'HWPX' };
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
    const label = KIND_LABEL[extOf(r.name)];
    meta.textContent = `${label ? `${label} · ` : ''}${new Date(r.time).toLocaleString('ko-KR', { dateStyle: 'short', timeStyle: 'short' })} · ${fmtSize(r.size)}`;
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

// ---------- 문서 내 검색 (화면 모양은 같고, 실제 찾기는 보기 화면이 맡음) ----------
const sEls = {
  bar: $('searchbar'), input: $('search-input'), count: $('search-count'),
  prev: $('search-prev'), next: $('search-next'),
};
let lastQuery = '';
const progress = (t) => { sEls.count.textContent = t; };

function showResult(r) {
  if (!r) return; // 취소됨(검색어가 바뀌었거나 문서가 바뀜)
  if (!lastQuery) sEls.count.textContent = '';
  else sEls.count.textContent = r.count ? `${r.cur + 1}/${r.count}` : '없음';
  sEls.prev.disabled = sEls.next.disabled = !r.count;
}

async function runSearch(raw) {
  const v = view();
  if (!v) return;
  const q = normQuery(raw);
  lastQuery = q;
  const r = await v.find(q, progress);
  if (q !== lastQuery || v !== view()) return;
  showResult(r);
}
function step(dir) { const v = view(); if (v) showResult(v.step(dir)); }

function openSearch() {
  const v = view();
  if (!v) return;
  sEls.bar.hidden = false;
  document.body.classList.add('searching');
  sEls.input.focus();
  sEls.input.select();
  Promise.resolve(v.prepareSearch(progress)).then(() => { if (!lastQuery && v === view()) sEls.count.textContent = ''; });
}
function closeSearch() {
  sEls.bar.hidden = true;
  document.body.classList.remove('searching');
  lastQuery = '';
  view()?.clearSearch();
  showResult({ count: 0, cur: -1 });
}
function resetSearchUI() {
  clearTimeout(searchTimer);
  sEls.input.value = '';
  closeSearch();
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
    if (normQuery(sEls.input.value) !== lastQuery) runSearch(sEls.input.value);
    else step(e.shiftKey ? -1 : 1);
    sEls.input.blur(); // 휴대폰 키보드를 내려서 결과가 보이게
  } else if (e.key === 'Escape') closeSearch();
});
sEls.prev.onclick = () => step(-1);
sEls.next.onclick = () => step(1);
$('search-close').onclick = closeSearch;
els.btnSearch.onclick = () => (sEls.bar.hidden ? openSearch() : closeSearch());
window.addEventListener('keydown', (e) => {
  if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'f' && state.kind) { e.preventDefault(); openSearch(); }
});

// ---------- 시작 ----------
// 안드로이드 앱(APK) 안에서는 파일이 앱에 들어 있으므로 오프라인 캐시(서비스 워커)가 필요 없다
const inApp = !!window.DocViewerApp;
if (!inApp && 'serviceWorker' in navigator) navigator.serviceWorker.register('./sw.js').catch((e) => console.warn('SW 등록 실패', e));

// 앱의 "연결 앱"·"공유"·파일 선택으로 받은 파일
async function openFromApp(url, name) {
  els.status.textContent = '';
  showBusy(`${name} 불러오는 중…`);
  try {
    const res = await fetch(url);
    if (!res.ok) throw new Error('파일을 읽을 권한이 없거나 파일이 없습니다.');
    await openBytes(new Uint8Array(await res.arrayBuffer()), name);
  } catch (e) {
    hideBusy();
    const msg = `파일을 열지 못했습니다: ${name}\n${e.message || e}`;
    if (state.kind) toast(msg, 5000); else els.status.textContent = msg;
  }
}
window.__appCheckPending = () => {
  if (!inApp) return;
  const s = window.DocViewerApp.takePending();
  if (!s) return;
  try { const { url, name } = JSON.parse(s); openFromApp(url, name); } catch (e) { console.warn(e); }
};
if (inApp) document.body.classList.add('in-app');
renderRecent();
if (inApp) window.__appCheckPending();
if (new URLSearchParams(location.search).has('shared')) openShared();
else hwp.ensureHwpReady().catch((e) => { els.status.textContent = `렌더러를 불러오지 못했습니다: ${e.message || e}`; });

// 테스트용 (예전 도구와 호환되도록 쪽 보기 상태도 함께 노출)
const testState = {
  get kind() { return state.kind; }, get name() { return state.name; }, get openId() { return state.openId; },
  get pages() { return paged._state.pages; }, get scale() { return paged._state.scale; },
  get observer() { return paged._state.observer; }, get doc() { return paged.adapter()?.doc ?? null; },
};
window.__hwp = {
  openBytes, state: testState, paged, hwp, runSearch, step, detect,
  renderPage: paged.renderPage,
  countProblems: (doc) => hwp.countProblems(doc, () => false),
  get sheet() { return sheetMod; },
};
