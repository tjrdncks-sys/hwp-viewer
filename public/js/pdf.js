// PDF: pdf.js로 쪽마다 캔버스에 그리고, 검색·선택용 투명 글자층을 얹는다
const BASE = new URL('../vendor/pdfjs/', import.meta.url).href;
const CSS_UNITS = 96 / 72; // PDF 1pt → CSS px
const MAX_CANVAS_PIXELS = 12e6; // 휴대폰 메모리 보호

let libPromise = null;
function loadLib() {
  if (!libPromise) {
    libPromise = import(`${BASE}pdf.min.mjs`).then((lib) => {
      lib.GlobalWorkerOptions.workerSrc = `${BASE}pdf.worker.min.mjs`;
      return lib;
    });
    libPromise.catch(() => { libPromise = null; });
  }
  return libPromise;
}

export async function openPdf(bytes) {
  const lib = await loadLib();
  const task = lib.getDocument({
    data: bytes.slice(), // pdf.js가 원본 버퍼를 작업 스레드로 넘겨버리므로 복사본 전달
    cMapUrl: `${BASE}cmaps/`,
    cMapPacked: true,
    standardFontDataUrl: `${BASE}standard_fonts/`,
    wasmUrl: `${BASE}wasm/`,
    iccUrl: `${BASE}iccs/`,
    isEvalSupported: false,
    useWorkerFetch: false, // 글꼴·cMap 등은 화면 쪽에서 받아 넘김(안드로이드 앱의 파일 제공 방식과 호환)
    enableXfa: false,
  });
  task.onPassword = (update, reason) => {
    const again = reason === lib.PasswordResponses.INCORRECT_PASSWORD;
    const pw = prompt(again ? '비밀번호가 맞지 않습니다. 다시 입력해 주세요.' : '이 PDF는 비밀번호가 필요합니다.');
    if (pw == null) task.destroy();
    else update(pw);
  };
  let doc;
  try {
    doc = await task.promise;
  } catch (e) {
    if (e?.name === 'PasswordException' || /destroyed/i.test(String(e?.message))) throw new Error('비밀번호를 입력하지 않아 열지 않았습니다.');
    if (e?.name === 'InvalidPDFException') throw new Error('PDF 형식이 아니거나 손상된 파일입니다.');
    throw e;
  }

  // 쪽 크기 미리 읽기 (여러 쪽씩 나눠서)
  const n = doc.numPages;
  const sizes = new Array(n);
  for (let i = 0; i < n; i += 16) {
    const batch = [];
    for (let j = i; j < Math.min(n, i + 16); j++) {
      batch.push(doc.getPage(j + 1).then((pg) => {
        const vp = pg.getViewport({ scale: CSS_UNITS });
        sizes[j] = { w: vp.width, h: vp.height };
      }));
    }
    await Promise.all(batch);
  }

  return {
    kind: 'pdf',
    rerenderOnZoom: true,
    pageCount: n,
    pageSize: (i) => sizes[i],
    async render(i, el, scale) {
      const tok = (el._tok = (el._tok || 0) + 1); // 그리는 도중 지워지면 결과를 버린다
      const page = await doc.getPage(i + 1);
      if (el._tok !== tok) return [];
      const base = page.getViewport({ scale: CSS_UNITS });
      const dpr = Math.min(window.devicePixelRatio || 1, 3);
      let s = scale * dpr;
      const px = base.width * base.height * s * s;
      if (px > MAX_CANVAS_PIXELS) s *= Math.sqrt(MAX_CANVAS_PIXELS / px);
      const vp = page.getViewport({ scale: CSS_UNITS * s });
      const canvas = document.createElement('canvas');
      canvas.className = 'pdf-canvas';
      canvas.width = Math.max(1, Math.floor(vp.width));
      canvas.height = Math.max(1, Math.floor(vp.height));
      el._pdfTask?.cancel();
      const task = page.render({ canvas, viewport: vp });
      el._pdfTask = task;
      await task.promise;
      if (el._pdfTask === task) el._pdfTask = null;
      if (el._tok !== tok) return [];
      // 다 그린 뒤에 바꿔 끼워서 확대 중 깜빡임을 막는다
      const old = el.querySelector('canvas.pdf-canvas');
      if (old) { old.replaceWith(canvas); old.width = old.height = 0; } else el.prepend(canvas);
      if (!el._textLayer) {
        const lib = await loadLib();
        if (el._tok !== tok) return [];
        const div = document.createElement('div');
        div.className = 'textLayer';
        el.appendChild(div);
        const tl = new lib.TextLayer({ textContentSource: page.streamTextContent(), container: div, viewport: base });
        el._textLayer = tl;
        await tl.render();
      }
      return el._textLayer.textDivs;
    },
    unrender(i, el) {
      el._tok = (el._tok || 0) + 1;
      el._pdfTask?.cancel();
      el._pdfTask = null;
      el._textLayer?.cancel?.();
      el._textLayer = null;
      el.querySelectorAll('canvas').forEach((c) => { c.width = c.height = 0; });
    },
    async pageText(i) {
      const page = await doc.getPage(i + 1);
      const tc = await page.getTextContent();
      // 글자층의 span과 같은 순서·개수 (str이 있는 항목마다 span 하나)
      return tc.items.filter((it) => it.str !== undefined).map((it) => it.str);
    },
    destroy() { doc.destroy(); },
  };
}
