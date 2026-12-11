// 엑셀(xlsx·xlsm·xls·csv·ods): 시트를 표로 다시 그린다
// - xlsx/xlsm: ExcelJS로 글꼴·채우기·테두리·정렬·합친 셀·그림까지 읽는다
// - xls/csv/ods(또는 ExcelJS 실패 시): SheetJS로 값·합친 셀·열 너비 위주로 읽는다
// - 숫자·날짜 표시 형식은 SheetJS의 형식 변환기(SSF)를 쓴다
import { els, normQuery, attachPinch, toast } from './ui.js';
import { unzipSync, zipSync } from '../vendor/fflate/fflate.js';

const VENDOR = new URL('../vendor/', import.meta.url).href;
const MAX_CELLS = 60000;   // 한 시트에 그릴 최대 칸 수(휴대폰 성능 보호)
const MAX_COLS = 200;
const FILLER_COLS = 3;     // 끝 열 뒤에 덧붙이는 빈 열
const HDR_W = 40;           // 행 번호 칸 너비
const HDR_H = 22;           // 열 이름 칸 높이

function loadScript(file, globalName) {
  if (window[globalName]) return Promise.resolve(window[globalName]);
  return new Promise((resolve, reject) => {
    const s = document.createElement('script');
    s.src = VENDOR + file;
    s.onload = () => (window[globalName] ? resolve(window[globalName]) : reject(new Error(`${globalName} 없음`)));
    s.onerror = () => reject(new Error('표 라이브러리를 불러오지 못했습니다.'));
    document.head.appendChild(s);
  });
}
const loadXLSX = () => loadScript('xlsx/xlsx.full.min.js', 'XLSX');
const loadExcelJS = () => loadScript('exceljs/exceljs.min.js', 'ExcelJS');

// ---------- 색 ----------
const INDEXED = ['000000', 'FFFFFF', 'FF0000', '00FF00', '0000FF', 'FFFF00', 'FF00FF', '00FFFF', '000000', 'FFFFFF', 'FF0000', '00FF00', '0000FF', 'FFFF00', 'FF00FF', '00FFFF', '800000', '008000', '000080', '808000', '800080', '008080', 'C0C0C0', '808080', '9999FF', '993366', 'FFFFCC', 'CCFFFF', '660066', 'FF8080', '0066CC', 'CCCCFF', '000080', 'FF00FF', 'FFFF00', '00FFFF', '800080', '800000', '008080', '0000FF', '00CCFF', 'CCFFFF', 'CCFFCC', 'FFFF99', '99CCFF', 'FF99CC', 'CC99FF', 'FFCC99', '3366FF', '33CCCC', '99CC00', 'FFCC00', 'FF9900', 'FF6600', '666699', '969696', '003366', '339966', '003300', '333300', '993300', '993366', '333399', '333333'];
// 엑셀 테마 색 순번: 0 배경1(lt1), 1 텍스트1(dk1), 2 배경2(lt2), 3 텍스트2(dk2), 4~9 강조1~6, 10 하이퍼링크, 11 열어본 링크
const DEFAULT_THEME = ['FFFFFF', '000000', 'E7E6E6', '44546A', '4472C4', 'ED7D31', 'A5A5A5', 'FFC000', '5B9BD5', '70AD47', '0563C1', '954F72'];

function parseTheme(xml) {
  if (!xml || typeof xml !== 'string') return DEFAULT_THEME;
  const get = (tag) => {
    const m = xml.match(new RegExp(`<a:${tag}>([\\s\\S]*?)</a:${tag}>`));
    if (!m) return null;
    const c = m[1].match(/srgbClr val="([0-9A-Fa-f]{6})"/) || m[1].match(/lastClr="([0-9A-Fa-f]{6})"/);
    return c ? c[1].toUpperCase() : null;
  };
  const order = ['lt1', 'dk1', 'lt2', 'dk2', 'accent1', 'accent2', 'accent3', 'accent4', 'accent5', 'accent6', 'hlink', 'folHlink'];
  return order.map((t, i) => get(t) || DEFAULT_THEME[i]);
}

function applyTint(hex, tint) {
  if (!tint) return hex;
  let r = parseInt(hex.slice(0, 2), 16) / 255, g = parseInt(hex.slice(2, 4), 16) / 255, b = parseInt(hex.slice(4, 6), 16) / 255;
  const max = Math.max(r, g, b), min = Math.min(r, g, b);
  let h = 0, s = 0, l = (max + min) / 2;
  if (max !== min) {
    const d = max - min;
    s = l > 0.5 ? d / (2 - max - min) : d / (max + min);
    h = max === r ? (g - b) / d + (g < b ? 6 : 0) : max === g ? (b - r) / d + 2 : (r - g) / d + 4;
    h /= 6;
  }
  l = tint < 0 ? l * (1 + tint) : l * (1 - tint) + tint;
  const f = (p, q, t) => { if (t < 0) t += 1; if (t > 1) t -= 1; if (t < 1 / 6) return p + (q - p) * 6 * t; if (t < 1 / 2) return q; if (t < 2 / 3) return p + (q - p) * (2 / 3 - t) * 6; return p; };
  if (s === 0) { r = g = b = l; } else {
    const q = l < 0.5 ? l * (1 + s) : l + s - l * s, p = 2 * l - q;
    r = f(p, q, h + 1 / 3); g = f(p, q, h); b = f(p, q, h - 1 / 3);
  }
  return [r, g, b].map((x) => Math.round(x * 255).toString(16).padStart(2, '0')).join('').toUpperCase();
}

function colorOf(c, theme) {
  if (!c) return null;
  let hex = null;
  if (c.argb && /^[0-9A-Fa-f]{8}$/.test(c.argb)) hex = c.argb.slice(2);
  else if (c.rgb && /^[0-9A-Fa-f]{6,8}$/.test(c.rgb)) hex = c.rgb.slice(-6);
  else if (c.theme != null && theme[c.theme]) hex = theme[c.theme];
  else if (c.indexed != null) { if (c.indexed === 64 || c.indexed === 65) return null; hex = INDEXED[c.indexed]; }
  if (!hex) return null;
  return `#${applyTint(hex, c.tint)}`;
}

// ---------- 글꼴·테두리 ----------
const esc = (s) => String(s).replace(/[&<>"]/g, (ch) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[ch]));
const SERIF = /바탕|명조|궁서|batang|myeongjo|gungsuh|times|serif|georgia|garamond/i;
function fontFamily(name) {
  const fb = SERIF.test(name || '') ? "'Noto Serif KR', serif" : "Pretendard, 'Noto Sans KR', sans-serif";
  return name ? `'${String(name).replace(/['";]/g, '')}', ${fb}` : fb;
}
function fontCss(f, theme) {
  if (!f) return '';
  let css = '';
  if (f.name) css += `font-family:${fontFamily(f.name)};`;
  if (f.size) css += `font-size:${(f.size * 4) / 3}px;`;
  if (f.bold) css += 'font-weight:700;';
  if (f.italic) css += 'font-style:italic;';
  const deco = [f.underline && f.underline !== 'none' ? 'underline' : '', f.strike ? 'line-through' : ''].filter(Boolean).join(' ');
  if (deco) css += `text-decoration:${deco};`;
  const col = colorOf(f.color, theme);
  if (col) css += `color:${col};`;
  if (f.vertAlign === 'superscript') css += 'vertical-align:super;font-size:smaller;';
  if (f.vertAlign === 'subscript') css += 'vertical-align:sub;font-size:smaller;';
  return css;
}
const BORDER = { thin: '1px solid', hair: '1px solid', medium: '2px solid', thick: '3px solid', dashed: '1px dashed', dotted: '1px dotted', double: '3px double', mediumDashed: '2px dashed', dashDot: '1px dashed', mediumDashDot: '2px dashed', dashDotDot: '1px dotted', mediumDashDotDot: '2px dotted', slantDashDot: '2px dashed' };
function borderCss(b, theme) {
  if (!b) return '';
  let css = '';
  for (const side of ['top', 'right', 'bottom', 'left']) {
    const s = b[side];
    if (s && s.style && BORDER[s.style]) css += `border-${side}:${BORDER[s.style]} ${colorOf(s.color, theme) || '#000'};`;
  }
  return css;
}
function fillCss(fill, theme) {
  if (!fill) return '';
  if (fill.type === 'pattern' && fill.pattern && fill.pattern !== 'none') {
    const c = colorOf(fill.fgColor, theme) || colorOf(fill.bgColor, theme);
    return c ? `background:${c};` : '';
  }
  if (fill.type === 'gradient' && fill.stops?.length) {
    const c = colorOf(fill.stops[0].color, theme);
    return c ? `background:${c};` : '';
  }
  return '';
}

// ---------- 값 표시 ----------
const EXCEL_EPOCH = Date.UTC(1899, 11, 30);
// 엑셀은 따옴표 없는 한글(예: d일)도 허용하지만 SSF는 거부하므로 따옴표로 감싼다
const fmtCache = new Map();
function cleanFmt(f) {
  if (!f || !/[^\x00-\x7f]/.test(f)) return f;
  if (fmtCache.has(f)) return fmtCache.get(f);
  let out = '', q = false;
  for (let i = 0; i < f.length; i++) {
    const ch = f[i];
    if (ch === '"') { q = !q; out += ch; continue; }
    if (ch === '\\' && !q) { out += ch + (f[++i] ?? ''); continue; }
    if (!q && ch.charCodeAt(0) > 0x7f && ch !== '€') {
      let run = ch;
      while (i + 1 < f.length && f[i + 1].charCodeAt(0) > 0x7f) run += f[++i];
      out += `"${run}"`;
      continue;
    }
    out += ch;
  }
  out = out.replace(/""/g, '');
  fmtCache.set(f, out);
  return out;
}
function fmtValue(XLSX, v, numFmt) {
  numFmt = cleanFmt(numFmt);
  try {
    if (v instanceof Date) {
      const serial = (v.getTime() - EXCEL_EPOCH) / 86400000;
      const f = numFmt && numFmt !== 'General' ? numFmt : 'yyyy-mm-dd';
      return XLSX.SSF.format(f, serial);
    }
    if (typeof v === 'number') return XLSX.SSF.format(numFmt || 'General', v);
  } catch { /* 아래 기본 표시 */ }
  if (v instanceof Date) return v.toISOString().slice(0, 10);
  return String(v);
}

// ---------- ExcelJS → 공통 모델 ----------
function excelJsSheets(wb, XLSX) {
  const themeXml = wb._themes?.theme1 || wb.model?.themes?.theme1;
  const theme = parseTheme(themeXml);
  const out = [];
  wb.eachSheet((ws) => {
    if (ws.state && ws.state !== 'visible') return;
    const merges = [];
    for (const m of Object.values(ws._merges || {})) {
      const mm = m.model || m;
      if (mm && mm.top) merges.push({ top: mm.top, left: mm.left, bottom: mm.bottom, right: mm.right });
    }
    let rows = ws.rowCount || 0;
    let cols = ws.columnCount || 0;
    for (const m of merges) { rows = Math.max(rows, m.bottom); cols = Math.max(cols, m.right); }
    const props = ws.properties || {};
    const defW = props.defaultColWidth || 8.43;
    const defH = props.defaultRowHeight || 15;
    const colW = [], colHidden = [];
    for (let c = 1; c <= cols; c++) {
      const col = ws.getColumn(c);
      colW[c] = Math.round((col.width || defW) * 7 + 5);
      colHidden[c] = !!col.hidden;
    }
    const rowH = [], rowHidden = [];
    const cells = new Map();
    for (let r = 1; r <= rows; r++) {
      const row = ws.findRow(r);
      rowH[r] = Math.round(((row && row.height) || defH) * 4 / 3);
      rowHidden[r] = !!(row && row.hidden);
      if (!row) continue;
      row.eachCell({ includeEmpty: true }, (cell, c) => {
        if (c > cols) cols = c;
        const info = excelJsCell(cell, theme, XLSX);
        if (info) cells.set(r * 16384 + c, info);
      });
    }
    // 그림
    const images = [];
    try {
      for (const im of ws.getImages()) {
        const media = wb.getImage(+im.imageId);
        if (!media) continue;
        const data = media.buffer || (media.base64 ? Uint8Array.from(atob(media.base64.split(',').pop()), (ch) => ch.charCodeAt(0)) : null);
        if (!data) continue;
        const type = `image/${media.extension === 'jpg' ? 'jpeg' : media.extension || 'png'}`;
        images.push({ url: URL.createObjectURL(new Blob([data], { type })), range: im.range });
      }
    } catch (e) { console.warn('그림 읽기 실패', e); }
    out.push({ name: ws.name, rows, cols, colW, colHidden, rowH, rowHidden, merges, cell: (r, c) => cells.get(r * 16384 + c), images, defW: Math.round(defW * 7 + 5), defH: Math.round((defH * 4) / 3) });
  });
  return out;
}

function excelJsCell(cell, theme, XLSX) {
  let v = cell.value;
  let text = '';
  let runs = null;
  let kind = 's';
  if (v && typeof v === 'object' && !(v instanceof Date)) {
    if ('result' in v || 'formula' in v || 'sharedFormula' in v) v = v.result;
    else if (v.richText) { runs = v.richText; v = null; }
    else if (v.hyperlink !== undefined || v.text !== undefined) {
      if (v.text && typeof v.text === 'object' && v.text.richText) { runs = v.text.richText; v = null; } else v = v.text;
    } else if (v.error) v = v.error;
  }
  if (v && typeof v === 'object' && v.error) v = v.error;
  if (runs) text = runs.map((t) => t.text).join('');
  else if (v == null) text = '';
  else if (typeof v === 'number') { text = fmtValue(XLSX, v, cell.numFmt); kind = 'n'; }
  else if (v instanceof Date) { text = fmtValue(XLSX, v, cell.numFmt); kind = 'n'; }
  else if (typeof v === 'boolean') { text = v ? 'TRUE' : 'FALSE'; kind = 'b'; }
  else text = String(v);

  const st = cell.style || {};
  const a = st.alignment || {};
  const css = fontCss(st.font, theme) + fillCss(st.fill, theme) + borderCss(st.border, theme);
  if (!text && !css) return null;
  let html = '';
  if (runs) html = runs.map((t) => `<span style="${esc(fontCss(t.font, theme))}">${esc(t.text)}</span>`).join('');
  return {
    text, html, kind, css,
    h: a.horizontal, v: a.vertical, wrap: !!a.wrapText || /\n/.test(text), indent: a.indent || 0, rot: a.textRotation,
  };
}

// ---------- SheetJS → 공통 모델 ----------
function sheetJsSheets(wb, XLSX) {
  const out = [];
  wb.SheetNames.forEach((name, idx) => {
    if (wb.Workbook?.Sheets?.[idx]?.Hidden) return;
    const ws = wb.Sheets[name];
    if (!ws) return;
    const range = XLSX.utils.decode_range(ws['!ref'] || 'A1:A1');
    const rows = range.e.r + 1, cols = range.e.c + 1;
    const colW = [], colHidden = [], rowH = [], rowHidden = [];
    for (let c = 1; c <= cols; c++) {
      const ci = ws['!cols']?.[c - 1];
      colW[c] = Math.round(ci?.wpx || (ci?.wch ? ci.wch * 7 + 5 : 0) || (ci?.width ? ci.width * 7 + 5 : 0) || 64);
      colHidden[c] = !!ci?.hidden;
    }
    for (let r = 1; r <= rows; r++) {
      const ri = ws['!rows']?.[r - 1];
      rowH[r] = Math.round(ri?.hpx || (ri?.hpt ? (ri.hpt * 4) / 3 : 0) || 20);
      rowHidden[r] = !!ri?.hidden;
    }
    const merges = (ws['!merges'] || []).map((m) => ({ top: m.s.r + 1, left: m.s.c + 1, bottom: m.e.r + 1, right: m.e.c + 1 }));
    const cell = (r, c) => {
      const x = ws[XLSX.utils.encode_cell({ r: r - 1, c: c - 1 })];
      if (!x) return null;
      let text = x.w;
      if (text == null) text = x.v == null ? '' : x.t === 'b' ? (x.v ? 'TRUE' : 'FALSE') : String(x.v);
      let css = '';
      const s = x.s;
      if (s && s.patternType && s.patternType !== 'none' && s.fgColor?.rgb) css += `background:#${String(s.fgColor.rgb).slice(-6)};`;
      if (!text && !css) return null;
      return { text, html: '', kind: x.t === 'n' || x.t === 'd' ? 'n' : x.t === 'b' ? 'b' : 's', css, wrap: /\n/.test(text) };
    };
    out.push({ name, rows, cols, colW, colHidden, rowH, rowHidden, merges, cell, images: [], defW: 64, defH: 20 });
  });
  return out;
}

function decodeText(bytes) {
  try { return new TextDecoder('utf-8', { fatal: true }).decode(bytes); } catch { /* 한국어 엑셀 CSV는 보통 CP949 */ }
  try { return new TextDecoder('euc-kr').decode(bytes); } catch { return new TextDecoder().decode(bytes); }
}

// ---------- 열기 ----------
// 한셀 등은 XML 태그에 접두어(<x:worksheet>)를 붙여 저장한다. 엑셀은 읽지만 ExcelJS는 못 읽으므로
// 접두어를 떼어 엑셀이 저장하는 모양으로 바꾼다. 바꿀 게 없으면 null.
const DEFAULT_NS = /spreadsheetml\/2006\/main$|extended-properties$|package\/2006\/relationships$|package\/2006\/content-types$/;
function unprefixXlsx(bytes) {
  const files = unzipSync(bytes);
  const dec = new TextDecoder(), enc = new TextEncoder();
  let changed = 0;
  const out = {};
  for (const [name, data] of Object.entries(files)) {
    out[name] = [data, { level: 0 }];
    if (!/\.(xml|rels)$/i.test(name)) continue;
    const xml = dec.decode(data);
    const m = xml.match(/^\uFEFF?(?:<\?xml[^>]*\?>)?\s*<([A-Za-z_][\w.-]*):[A-Za-z_]/);
    if (!m) continue;
    const p = m[1];
    // 엑셀이 접두어 없이 쓰는 이름공간만 대상 (core.xml의 cp:, 테마의 a: 등은 원래 접두어를 씀)
    const ns = xml.match(new RegExp(`\\sxmlns:${p}=["']([^"']+)["']`))?.[1] || '';
    if (!DEFAULT_NS.test(ns) || /\sxmlns=["']/.test(xml.slice(0, 2000))) continue;
    const fixed = xml
      .replace(new RegExp(`<(/?)${p}:`, 'g'), '<$1')
      .replace(new RegExp(`\\sxmlns:${p}=`), ' xmlns=');
    out[name] = [enc.encode(fixed), { level: 0 }];
    changed++;
  }
  return changed ? zipSync(out) : null;
}

export async function loadWorkbook(bytes, ext) {
  const XLSX = await loadXLSX();
  const isZip = bytes[0] === 0x50 && bytes[1] === 0x4b;
  let notes = [];
  if (isZip) {
    // 차트가 있는지 확인 (표시하지 못하므로 알려준다)
    try {
      const names = [];
      const drawings = unzipSync(bytes, { filter: (f) => { names.push(f.name); return /^xl\/drawings\/drawing\d+\.xml$/i.test(f.name); } });
      if (names.some((n) => /^xl\/charts\/chart/i.test(n))) notes.push('차트는 표시하지 않습니다');
      const dec = new TextDecoder();
      if (Object.values(drawings).some((d) => /<(\w+:)?sp>|<(\w+:)?sp\s/.test(dec.decode(d)))) notes.push('도형·글상자는 표시하지 않습니다');
    } catch { /* 무시 */ }
  }
  if (isZip && ext !== 'ods') {
    try {
      const ExcelJS = await loadExcelJS();
      const wb = new ExcelJS.Workbook();
      let src = bytes;
      try { src = unprefixXlsx(bytes) || bytes; } catch (e) { console.warn('XML 정리 실패', e); }
      await wb.xlsx.load(src.buffer.slice(src.byteOffset, src.byteOffset + src.byteLength));
      const sheets = excelJsSheets(wb, XLSX);
      if (sheets.length) return { sheets, notes };
    } catch (e) {
      console.warn('ExcelJS로 읽기 실패, SheetJS로 다시 시도', e);
    }
  }
  let wb;
  if (ext === 'csv' || ext === 'tsv' || ext === 'txt') {
    wb = XLSX.read(decodeText(bytes), { type: 'string', cellNF: true, raw: false });
  } else {
    wb = XLSX.read(bytes, { type: 'array', cellStyles: true, cellNF: true, cellDates: false });
    if (!isZip) notes.push('예전 형식(.xls)은 글꼴·테두리 서식이 일부 빠질 수 있습니다');
  }
  const sheets = sheetJsSheets(wb, XLSX);
  if (!sheets.length) throw new Error('표시할 시트가 없습니다.');
  return { sheets, notes };
}

// ---------- 시트 화면 ----------
const st = { book: null, cur: 0, zoom: 1, fit: false, html: [], search: { query: '', matches: [], cur: -1, index: null } };

export const isOpen = () => !!st.book;

export function open(book) {
  close();
  st.book = book;
  st.cur = 0;
  st.zoom = 1;
  st.html = [];
  els.sheetview.hidden = false;
  renderTabs();
  showSheet(0);
  if (book.notes?.length) setTimeout(() => toast(book.notes.join(' · '), 4500), 300);
}

export function close() {
  if (st.book) for (const s of st.book.sheets) for (const im of s.images) URL.revokeObjectURL(im.url);
  st.book = null;
  st.html = [];
  st.search = { query: '', matches: [], cur: -1, index: null };
  els.sheetInner.textContent = '';
  els.sheetTabs.textContent = '';
  els.sheetview.hidden = true;
}

function renderTabs() {
  els.sheetTabs.textContent = '';
  st.book.sheets.forEach((s, i) => {
    const b = document.createElement('button');
    b.textContent = s.name;
    b.className = i === st.cur ? 'on' : '';
    b.onclick = () => showSheet(i);
    els.sheetTabs.appendChild(b);
  });
  els.sheetTabs.hidden = st.book.sheets.length < 2;
  els.sheetview.classList.toggle('one-sheet', st.book.sheets.length < 2);
}

function showSheet(i) {
  st.cur = i;
  [...els.sheetTabs.children].forEach((b, k) => { b.className = k === i ? 'on' : ''; });
  els.sheetTabs.children[i]?.scrollIntoView({ inline: 'nearest', block: 'nearest' });
  if (!st.html[i]) st.html[i] = buildSheetHtml(st.book.sheets[i]);
  els.sheetInner.innerHTML = st.html[i];
  els.sheetScroll.scrollTop = 0;
  els.sheetScroll.scrollLeft = 0;
  applyZoom(st.fit ? fitZoom() : st.zoom);
  paintSearch();
}

const colName = (c) => { let s = ''; for (; c > 0; c = Math.floor((c - 1) / 26)) s = String.fromCharCode(65 + ((c - 1) % 26)) + s; return s; };

function buildSheetHtml(sh) {
  const visCols = [];
  for (let c = 1; c <= Math.min(sh.cols, MAX_COLS); c++) if (!sh.colHidden[c]) visCols.push(c);
  if (!visCols.length) visCols.push(1);
  // 마지막 열 뒤에도 빈 열을 몇 개 두어, 엑셀처럼 긴 글자가 오른쪽으로 넘쳐 보이게 함
  if (sh.cols <= MAX_COLS) for (let c = sh.cols + 1; c <= sh.cols + FILLER_COLS; c++) visCols.push(c);
  const maxRows = Math.min(sh.rows, Math.max(200, Math.floor(MAX_CELLS / visCols.length)));
  const visRows = [];
  for (let r = 1; r <= Math.max(1, maxRows); r++) if (!sh.rowHidden[r]) visRows.push(r);
  const colPos = new Map(visCols.map((c, k) => [c, k]));
  const rowPos = new Map(visRows.map((r, k) => [r, k]));
  const W = (c) => sh.colW[c] || sh.defW;
  const H = (r) => sh.rowH[r] || sh.defH;

  // 합친 셀: 왼쪽 위 칸에 span, 나머지는 건너뜀
  const master = new Map(), covered = new Set();
  for (const m of sh.merges) {
    const cs = visCols.filter((c) => c >= m.left && c <= m.right);
    const rs = visRows.filter((r) => r >= m.top && r <= m.bottom);
    if (!cs.length || !rs.length) continue;
    const h = rs.reduce((a, r) => a + H(r), 0);
    master.set(rs[0] * 16384 + cs[0], { cs: cs.length, rs: rs.length, h });
    for (const r of rs) for (const c of cs) if (r !== rs[0] || c !== cs[0]) covered.add(r * 16384 + c);
  }

  const totalW = HDR_W + visCols.reduce((a, c) => a + W(c), 0);
  let html = `<table class="xl" style="width:${totalW}px"><colgroup><col style="width:${HDR_W}px">`;
  for (const c of visCols) html += `<col style="width:${W(c)}px">`;
  html += '</colgroup><thead><tr style="height:' + HDR_H + 'px"><th class="corner"></th>';
  for (const c of visCols) html += `<th>${colName(c)}</th>`;
  html += '</tr></thead><tbody>';
  for (const r of visRows) {
    html += `<tr style="height:${H(r)}px"><th class="rh">${r}</th>`;
    for (let k = 0; k < visCols.length; k++) {
      const c = visCols[k];
      const key = r * 16384 + c;
      if (covered.has(key)) continue;
      const m = master.get(key);
      const info = sh.cell(r, c);
      const hgt = (m ? m.h : H(r)) - 1;
      let attrs = ` data-a="${r}_${c}"`;
      if (m) attrs += `${m.cs > 1 ? ` colspan="${m.cs}"` : ''}${m.rs > 1 ? ` rowspan="${m.rs}"` : ''}`;
      if (!info) { html += `<td${attrs}></td>`; continue; }
      let h = (info.h && info.h !== 'general' ? info.h : '') || (info.kind === 'n' ? 'right' : info.kind === 'b' ? 'center' : 'left');
      if (h === 'centerContinuous') h = 'center';
      if (h === 'fill' || h === 'justify' || h === 'distributed') h = 'left';
      const va = info.v === 'top' ? 'flex-start' : info.v === 'middle' || info.v === 'center' ? 'center' : 'flex-end';
      // 줄바꿈 없는 왼쪽 정렬 글자는, 오른쪽 칸이 비어 있으면 엑셀처럼 넘쳐서 보이게 함
      let spill = false;
      if (!info.wrap && !m && h === 'left' && info.text) {
        const nc = visCols[k + 1];
        spill = nc != null && !sh.cell(r, nc)?.text && !covered.has(r * 16384 + nc);
      }
      const cls = `c${info.wrap ? ' wrap' : ''}${spill ? ' spill' : ''}`;
      const pad = info.indent ? `padding-left:${3 + info.indent * 9}px;` : '';
      const content = info.html || esc(info.text);
      html += `<td${attrs} style="${esc(info.css)}"><div class="${cls}" style="height:${hgt}px;justify-content:${va};text-align:${h};${pad}"><span>${content}</span></div></td>`;
    }
    html += '</tr>';
  }
  html += '</tbody></table>';
  const hiddenRows = sh.rows - maxRows;
  const hiddenCols = sh.cols - Math.min(sh.cols, MAX_COLS);
  if (hiddenRows > 0 || hiddenCols > 0) {
    html += `<div class="xl-note">휴대폰 성능을 위해 ${hiddenRows > 0 ? `${maxRows + 1}행부터 ${hiddenRows.toLocaleString()}행` : ''}${hiddenRows > 0 && hiddenCols > 0 ? ', ' : ''}${hiddenCols > 0 ? `${MAX_COLS + 1}열부터 ${hiddenCols}열` : ''}은 표시하지 않았습니다.</div>`;
  }
  // 그림: 셀 위치 기준으로 겹쳐 그림
  const colLeft = (c) => HDR_W + visCols.filter((x) => x < c).reduce((a, x) => a + W(x), 0);
  const rowTop = (r) => HDR_H + visRows.filter((x) => x < r).reduce((a, x) => a + H(x), 0);
  for (const im of sh.images) {
    const tl = im.range?.tl, br = im.range?.br, ext = im.range?.ext;
    if (!tl) continue;
    const anchor = (a) => {
      const col = (a.nativeCol ?? Math.floor(a.col ?? 0)) + 1;
      const row = (a.nativeRow ?? Math.floor(a.row ?? 0)) + 1;
      const dx = a.nativeColOff != null ? a.nativeColOff / 9525 : ((a.col ?? 0) % 1) * W(col);
      const dy = a.nativeRowOff != null ? a.nativeRowOff / 9525 : ((a.row ?? 0) % 1) * H(row);
      return { x: colLeft(col) + dx, y: rowTop(row) + dy };
    };
    const p1 = anchor(tl);
    let w, h;
    if (br) { const p2 = anchor(br); w = p2.x - p1.x; h = p2.y - p1.y; }
    else if (ext) { w = ext.width; h = ext.height; }
    if (!(w > 0 && h > 0)) continue;
    html += `<img class="xl-img" src="${im.url}" alt="" style="left:${p1.x}px;top:${p1.y}px;width:${w}px;height:${h}px">`;
  }
  return html;
}

// ---------- 확대/축소 ----------
function fitZoom() {
  const t = els.sheetInner.querySelector('table.xl');
  if (!t) return 1;
  const w = parseFloat(t.style.width) || t.offsetWidth;
  return Math.min(1, Math.max(0.2, (els.sheetScroll.clientWidth - 4) / w));
}
function applyZoom(z, anchor) {
  z = Math.min(4, Math.max(0.2, z));
  const v = els.sheetScroll;
  const ax = anchor?.x ?? v.clientWidth / 2, ay = anchor?.y ?? v.clientHeight / 2;
  const ratio = z / st.zoom;
  const dx = v.scrollLeft + ax, dy = v.scrollTop + ay;
  st.zoom = z;
  els.sheetInner.style.zoom = String(z);
  v.scrollLeft = dx * ratio - ax;
  v.scrollTop = dy * ratio - ay;
}
export function zoomIn() { st.fit = false; applyZoom(st.zoom * 1.25); }
export function zoomOut() { st.fit = false; applyZoom(st.zoom / 1.25); }
export function zoomFit() {
  // 맞춤 ↔ 100% 전환
  if (st.fit || Math.abs(st.zoom - fitZoom()) < 0.01) { st.fit = false; applyZoom(1); } else { st.fit = true; applyZoom(fitZoom()); }
}
export function onResize() { if (st.book && st.fit) applyZoom(fitZoom()); }
attachPinch(els.sheetScroll, els.sheetInner, {
  getScale: () => st.zoom,
  commit: (z, at) => { if (!st.book) return; st.fit = false; applyZoom(z, at); },
});

// ---------- 검색 ----------
function buildIndex() {
  if (st.search.index) return st.search.index;
  const idx = [];
  st.book.sheets.forEach((sh, si) => {
    const maxCols = Math.min(sh.cols, MAX_COLS);
    let visColCount = 0;
    for (let c = 1; c <= maxCols; c++) if (!sh.colHidden[c]) visColCount++;
    const maxRows = Math.min(sh.rows, Math.max(200, Math.floor(MAX_CELLS / Math.max(1, visColCount))));
    for (let r = 1; r <= maxRows; r++) {
      if (sh.rowHidden[r]) continue;
      for (let c = 1; c <= maxCols; c++) {
        if (sh.colHidden[c]) continue;
        const t = sh.cell(r, c)?.text;
        if (t) idx.push({ s: si, r, c, t: normQuery(t) });
      }
    }
  });
  st.search.index = idx;
  return idx;
}

export function prepareSearch() { if (st.book) buildIndex(); return Promise.resolve(); }

export async function find(q) {
  const s = st.search;
  s.query = q;
  s.matches = [];
  s.cur = -1;
  if (q) {
    s.matches = buildIndex().filter((x) => x.t.includes(q));
    if (s.matches.length) {
      const k = s.matches.findIndex((m) => m.s === st.cur);
      s.cur = k >= 0 ? k : 0;
    }
  }
  paintSearch();
  if (s.cur >= 0) go(s.cur);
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
  st.search.query = '';
  st.search.matches = [];
  st.search.cur = -1;
  paintSearch();
}

function paintSearch() {
  els.sheetInner.querySelectorAll('td.hl, td.hl-cur').forEach((td) => td.classList.remove('hl', 'hl-cur'));
  const s = st.search;
  s.matches.forEach((m, i) => {
    if (m.s !== st.cur) return;
    const td = els.sheetInner.querySelector(`td[data-a="${m.r}_${m.c}"]`);
    if (td) td.classList.add(i === s.cur ? 'hl-cur' : 'hl');
  });
}

function go(k) {
  const s = st.search;
  const m = s.matches[k];
  if (!m) return;
  s.cur = k;
  if (m.s !== st.cur) showSheet(m.s); else paintSearch();
  const td = els.sheetInner.querySelector(`td[data-a="${m.r}_${m.c}"]`);
  if (!td) return;
  const v = els.sheetScroll;
  const vr = v.getBoundingClientRect(), r = td.getBoundingClientRect();
  v.scrollTop += r.top - vr.top - v.clientHeight * 0.4;
  v.scrollLeft += r.left - vr.left - Math.max(HDR_W * st.zoom + 8, v.clientWidth / 2 - r.width / 2);
}

// 테스트용
export const _state = st;
