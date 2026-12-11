// 화면 요소와 공용 도구
export const $ = (id) => document.getElementById(id);

export const els = {
  title: $('title'), home: $('home'), viewer: $('viewer'), pages: $('pages'), pageno: $('pageno'),
  busy: $('busy'), busyText: $('busy-text'), status: $('status'), zoom: $('zoom'), btnHome: $('btn-home'),
  btnSearch: $('btn-search'), recentWrap: $('recent-wrap'), recent: $('recent'),
  sheetview: $('sheetview'), sheetScroll: $('sheet-scroll'), sheetInner: $('sheet-inner'), sheetTabs: $('sheet-tabs'),
};

export function showBusy(text) { els.busyText.textContent = text; els.busy.hidden = false; }
export function hideBusy() { els.busy.hidden = true; }
export const nextFrame = () => new Promise((r) => requestAnimationFrame(() => setTimeout(r, 0)));
export const yieldToUI = () => new Promise((r) => setTimeout(r, 0));

let toastTimer = 0;
export function toast(msg, ms = 3500) {
  let el = $('toast');
  if (!el) { el = document.createElement('div'); el.id = 'toast'; el.setAttribute('role', 'status'); document.body.appendChild(el); }
  el.textContent = msg;
  el.classList.add('show');
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => el.classList.remove('show'), ms);
}

// 검색어·본문 비교용: 띄어쓰기 제거, 소문자, 한글 조합형 통일
export const normQuery = (q) => q.normalize('NFC').replace(/\s+/g, '').toLowerCase();

// 두 손가락 확대/축소. 움직이는 동안은 preview(k, 기준점), 손을 떼면 commit(배율비, 기준점)
export function attachPinch(scroller, target, { getScale, preview, commit }) {
  let pinch = null;
  const dist = (t) => Math.hypot(t[0].clientX - t[1].clientX, t[0].clientY - t[1].clientY);
  scroller.addEventListener('touchstart', (e) => {
    if (e.touches.length !== 2) return;
    const r = scroller.getBoundingClientRect();
    pinch = {
      d0: dist(e.touches), s0: getScale(), k: 1,
      x: (e.touches[0].clientX + e.touches[1].clientX) / 2 - r.left,
      y: (e.touches[0].clientY + e.touches[1].clientY) / 2 - r.top,
    };
  }, { passive: true });
  scroller.addEventListener('touchmove', (e) => {
    if (!pinch || e.touches.length !== 2) return;
    e.preventDefault();
    pinch.k = dist(e.touches) / pinch.d0;
    const ox = scroller.scrollLeft + pinch.x;
    const oy = scroller.scrollTop + pinch.y;
    target.style.transformOrigin = `${ox}px ${oy}px`;
    target.style.transform = `scale(${pinch.k})`;
    preview?.(pinch.k);
  }, { passive: false });
  const end = (e) => {
    if (!pinch || e.touches.length >= 2) return;
    const p = pinch;
    pinch = null;
    target.style.transform = '';
    target.style.transformOrigin = '';
    if (Math.abs(p.k - 1) > 0.01) commit(p.s0 * p.k, { x: p.x, y: p.y });
  };
  scroller.addEventListener('touchend', end);
  scroller.addEventListener('touchcancel', end);
}
