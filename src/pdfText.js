'use strict';
// Reads a PDF into pages of { lines, cells }. Works offline, no OCR.
const fs = require('fs'), path = require('path'), Module = require('module');
const MANGAL = require('./mangal-glyphs.json');

// pdf.js drops two things that Hindi PDFs need: /ActualText (Chrome "Save as PDF") and the glyph numbers of
// Word's Mangal font, whose built-in character map is wrong. Both are added in memory; node_modules stays untouched.
function loadPdfjs() {
  const file = require.resolve('pdfjs-dist/legacy/build/pdf.worker.js');
  let src = fs.readFileSync(file, 'utf8');
  const patch = (a, b) => { if (!src.includes(a)) throw new Error('pdfjs-dist ka version alag hai. 3.11.174 install karein.'); src = src.split(a).join(b); };
  patch('tag: args[0] instanceof _primitives.Name ? args[0].name : null',
    'tag: args[0] instanceof _primitives.Name ? args[0].name : null, actualText: args[1] instanceof _primitives.Dict && typeof args[1].get("ActualText") === "string" ? args[1].get("ActualText") : null');
  patch('const glyph = glyphs[i];\n        const {\n          category\n        } = glyph;',
    'const glyph = globalThis.__agrometGlyph(font, glyphs[i]);\n        const {\n          category\n        } = glyph;');
  const VISIBLE = { isWhitespace: false, isZeroWidthDiacritic: false, isInvisibleFormatMark: false };
  globalThis.__agrometGlyph = (font, g) => {
    if (keepSpaces && g.category.isWhitespace) return Object.create(g, { unicode: { value: SPACE }, category: { value: VISIBLE } });
    if (keepSpaces && g.category.isZeroWidthDiacritic && /^[\u0904-\u0939]/.test(g.unicode)) return Object.create(g, { category: { value: VISIBLE } });
    const u = font.composite && /(^|\+)Mangal/.test(font.name || '') && g.originalCharCode >= 80 ? MANGAL[g.originalCharCode] ?? '\uFFFD' : undefined;
    return u === undefined ? g : Object.create(g, { unicode: { value: u }, category: { value: VISIBLE } });
  };
  const m = new Module(file); m.filename = file; m.paths = Module._nodeModulePaths(path.dirname(file)); m._compile(src, file);
  globalThis.pdfjsWorker = m.exports;
  return require('pdfjs-dist/legacy/build/pdf.js');
}
// pdf.js guesses spaces from gaps, which breaks Hindi conjuncts. With this on, only the PDF's own spaces count.
const SPACE = '\uE010'; let keepSpaces = false;
const actual = s => s.startsWith('\xFE\xFF') ? Buffer.from(s.slice(2), 'latin1').swap16().toString('utf16le') : s;

const warn = console.warn, log = console.log; console.warn = console.log = () => {};
const pdfjs = loadPdfjs();
console.warn = warn; console.log = log;
const { toUnicode, arrange } = require('./krutidev');
const BUL = '\u0001';

function linesOf(items) {
  const lines = [], maxH = Math.max(0, ...items.map(i => i.h));
  // the raised "0"/"o" of a degree sign is placed last, onto the line just below it
  const deg = i => i.h < maxH * 0.8 && (i.kruti ? /^0$/ : /^([0oO]|st|nd|rd|th)$/).test(i.str.trim());
  for (const it of [...items].sort((a, b) => deg(a) - deg(b) || b.y - a.y || a.x - b.x)) {
    const tol = Math.max(3, it.h * 0.45);
    const l = deg(it) ? lines.filter(l => it.y >= l.y - 1 && it.y - l.y < l.h * 0.75).sort((a, b) => b.y - a.y)[0] || lines.find(l => Math.abs(l.y - it.y) <= tol)
      : lines.find(l => Math.abs(l.y - it.y) <= tol);
    if (l) { l.items.push(it); if (it.h > l.h) { l.h = it.h; l.y = it.y; } } else lines.push({ y: it.y, h: it.h, items: [it] });
  }
  return lines.sort((a, b) => b.y - a.y);
}
function runsOf(line) {
  const runs = []; let end = null;
  const add = (s, kruti) => { const r = runs[runs.length - 1]; if (r && r.kruti === kruti) r.text += s; else runs.push({ text: s, kruti }); };
  for (const it of line.items.sort((a, b) => a.x - b.x)) {
    if (end !== null && (it.x - end > it.h * (it.loose ? 3 : 0.13) || (it.sp && (it.loose ? it.kruti !== 'kruti' : !it.kruti && it.x - end > 0.5)))) add(' ', runs[runs.length - 1].kruti);
    const raised = it.y - line.y > line.h * 0.25 && it.h < line.h * 0.8;
    if (it.bullet) add(BUL, false); else if (raised && /^[0oO]$/.test(it.str.trim())) add('°', false); else add(it.str, it.kruti);
    end = it.kruti === 'mangal' ? Math.max(end ?? 0, it.x + it.w) : it.x + it.w;      // matra ("े") akshar ke upar chhapti hai: uski jagah se khaali hissa naapne par "के न्द्र" ban jata tha
  }
  return runs;
}
function render(lines, unknown) {
  const all = [];
  lines.forEach((l, i) => {
    const rs = runsOf(l);
    if (i) all.push({ text: '\n', kruti: all[all.length - 1].kruti });
    all.push(...rs);
  });
  const m = [];
  for (const r of all) { const p = m[m.length - 1]; if (p && (p.kruti === r.kruti || !r.text.trim())) p.text += r.text; else m.push({ ...r }); }
  return clean(m.map(r => r.kruti === 'kruti' ? toUnicode(r.text, unknown) : r.kruti === 'mangal' ? arrange(r.text, unknown) : r.text).join(''));
}
function clean(s) {
  return s.replace(/([\u0915-\u0939]) +([\u0900-\u0903\u093a-\u093c\u093e-\u094d])/g, '$1$2 ').replace(/([A-Za-z0-9])-[ ]*\n\s*(?=[A-Za-z0-9])/g, '$1-').replace(/\s+/g, ' ')
    .replace(/ +([।,.;)])/g, '$1').replace(/\( +/g, '(').replace(/°\s+C/g, '°C').replace(/कि\.\s*ग्रा\./g, 'कि.ग्रा.').trim();
}

async function readPdf(buffer) {
  const doc = await pdfjs.getDocument({ data: new Uint8Array(buffer), verbosity: 0, isEvalSupported: false, disableFontFace: true, useSystemFonts: false }).promise;
  const pages = [], unknown = new Set(), otherLegacy = new Set(); let chars = 0;
  for (let n = 1; n <= doc.numPages; n++) {
    const p = await doc.getPage(n), ops = await p.getOperatorList(), getText = () => p.getTextContent({ includeMarkedContent: true });
      let tc = await getText();
      const hasActual = tc.items.some(t => t.actualText);
      if (hasActual) { keepSpaces = true; try { tc = await getText(); } finally { keepSpaces = false; } }
    const items = [], stack = []; let sp = false;
    for (const t of tc.items) {
      if (t.type) {
        if (t.type === 'endMarkedContent') { const m = stack.pop(); if (m?.actual && m.item) items.push(m.item); }
        else stack.push({ actual: t.actualText ? actual(t.actualText) : null, item: null });
        continue;
      }
      if (hasActual) {
        const hidden = /\0/.test(t.str);
        t.str = t.str.replace(/[ \0]/g, '').replace(/\uE010/g, ' ');
        if (!t.str.trim()) { if (t.str) sp = true; else if (hidden && stack.some(m => m.actual)) t.str = '\u200b'; }
      }
      if (!t.str.trim()) { if (t.str) sp = true; continue; }
      let font = ''; try { font = p.commonObjs.get(t.fontName).name || ''; } catch { /* font not loaded */ }
      if (/chanakya|devlys|shusha|krishna|shivaji/i.test(font)) otherLegacy.add(font.replace(/^.*\+/, ''));
      const h = t.height || Math.abs(t.transform[3]), x = t.transform[4], span = stack.findLast(m => m.actual);
      if (span) {                       // the whole span is one piece of text
        const o = span.item;
        if (o) { o.w = Math.max(o.x + o.w, x + t.width) - Math.min(o.x, x); o.x = Math.min(o.x, x); }
        else { span.item = { str: span.actual, x, y: t.transform[5], w: t.width, h, kruti: '', sp: sp || /^\s/.test(t.str), loose: true, bullet: false }; chars += span.actual.length; }
        sp = /\S\s$/.test(t.str); continue;
      }
      chars += t.str.length;
      const kruti = /kruti|devlys/i.test(font) ? 'kruti' : /[\uE000\uE002\u0900-\u097f]/.test(t.str) && /(^|\+)Mangal/.test(font) ? 'mangal' : '';
      const str = t.str;
      items.push({ str, x, y: t.transform[5], w: t.width, h, kruti, sp: sp || /^\s/.test(t.str), loose: hasActual, bullet: /wingdings|symbol/i.test(font) || /^[➢❖•▪]$/.test(t.str.trim()) });
      sp = /\s$/.test(t.str);
    }
    const seen = new Map();
    let ctm = [1, 0, 0, 1, 0, 0]; const saved = [], O = pdfjs.OPS;
    const mul = (m, n) => [m[0] * n[0] + m[2] * n[1], m[1] * n[0] + m[3] * n[1], m[0] * n[2] + m[2] * n[3], m[1] * n[2] + m[3] * n[3], m[0] * n[4] + m[2] * n[5] + m[4], m[1] * n[4] + m[3] * n[5] + m[5]];
    ops.fnArray.forEach((f, i) => {
      if (f === O.save || f === O.paintFormXObjectBegin) saved.push(ctm);
      if (f === O.transform) ctm = mul(ctm, ops.argsArray[i]);
      if (f === O.paintFormXObjectBegin && Array.isArray(ops.argsArray[i][0])) ctm = mul(ctm, ops.argsArray[i][0]);
      if ((f === O.restore || f === O.paintFormXObjectEnd) && saved.length) ctm = saved.pop();
      if (f !== O.constructPath) return;
      const [o, a] = ops.argsArray[i]; let k = 0;
      for (const op of o) {
        if (op === pdfjs.OPS.rectangle) {
          const [rx, ry, rw, rh] = a.slice(k, k + 4); k += 4;
          const ax = ctm[0] * rx + ctm[4], bx = ctm[0] * (rx + rw) + ctm[4], ay = ctm[3] * ry + ctm[5], by = ctm[3] * (ry + rh) + ctm[5];
          const x = Math.min(ax, bx), y = Math.min(ay, by), w = Math.abs(bx - ax), h = Math.abs(by - ay);
          if (w > (hasActual ? 12 : 22) && h > 10 && w < 0.8 * p.view[2]) seen.set([x, y, w, h].map(v => Math.round(v / 2)).join(), { x0: x, y0: y, x1: x + w, y1: y + h, items: [] });
        } else k += op === pdfjs.OPS.curveTo ? 6 : op === pdfjs.OPS.closePath ? 0 : (op === pdfjs.OPS.curveTo2 || op === pdfjs.OPS.curveTo3) ? 4 : 2;
      }
    });
    let cells = [...seen.values()];
    // a real table cell has a neighbour on the same row
    const real = cells.filter(c => cells.some(d => d !== c && Math.abs(d.y1 - c.y1) < 3 && (Math.abs(d.x0 - c.x1) < 4 || Math.abs(c.x0 - d.x1) < 4)));
    // ... or continues a column of the table from the previous page
    const cols = [...real, ...(pages.length ? pages[pages.length - 1].cells : [])];
    cells = cells.filter(c => real.includes(c) || cols.some(d => Math.abs(d.x0 - c.x0) < 3 && Math.abs(d.x1 - c.x1) < 3));
    const free = [];
    for (const it of items) {
      const cx = it.x + Math.min(it.w, 8) / 2, cy = it.y + it.h * 0.3;
      const c = cells.filter(c => cx >= c.x0 - 1 && cx <= c.x1 + 1 && cy >= c.y0 - 1 && cy <= c.y1 + 1).sort((a, b) => (a.x1 - a.x0) * (a.y1 - a.y0) - (b.x1 - b.x0) * (b.y1 - b.y0))[0];
      (c ? c.items : free).push(it);
    }
    for (const c of cells) { c.text = render(linesOf(c.items), unknown); }
    const lines = linesOf(free).map(l => ({ y: l.y, raw: l, text: render([l], unknown) }));
    pages.push({ n, lines, cells, all: linesOf(items).map(l => ({ y: l.y, raw: l, text: render([l], unknown) })), kruti: items.filter(i => i.kruti === 'kruti').reduce((s, i) => s + i.str.length, 0), total: items.reduce((s, i) => s + i.str.length, 0) });
  }
  return { pages, unknown, otherLegacy, chars, join: ls => render(ls.map(l => l.raw), new Set()) };
}
// scan wali PDF: har panne ki sabse badi photo, ek ek karke. each(image, pageNo) true de to ruk jao
async function eachScan(buffer, each) {
  const doc = await pdfjs.getDocument({ data: new Uint8Array(buffer), verbosity: 0, isEvalSupported: false, disableFontFace: true, useSystemFonts: false }).promise;
  for (let n = 1; n <= doc.numPages; n++) {
    const p = await doc.getPage(n), ops = await p.getOperatorList(), O = pdfjs.OPS, imgs = [];
    for (const [i, f] of ops.fnArray.entries()) {
      if (f === O.paintInlineImageXObject) imgs.push(ops.argsArray[i][0]);
      if (f === O.paintImageXObject) { const id = ops.argsArray[i][0]; imgs.push(await new Promise(r => (id.startsWith('g_') ? p.commonObjs : p.objs).get(id, r))); }
    }
    const big = imgs.filter(m => m?.data && m.width * m.height > 5e5).sort((a, b) => b.width * b.height - a.width * a.height)[0];
    if (big && await each(big, n)) return;
    p.cleanup();
  }
}
module.exports = { readPdf, eachScan, BUL };
