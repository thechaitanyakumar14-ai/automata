'use strict';
// Reads a PDF into pages of { lines, cells }. Works offline, no OCR.
const warn = console.warn, log = console.log; console.warn = console.log = () => {};
const pdfjs = require('pdfjs-dist/legacy/build/pdf.js');
console.warn = warn; console.log = log;
const { toUnicode } = require('./krutidev');
const BUL = '\u0001';

function linesOf(items) {
  const lines = [], maxH = Math.max(0, ...items.map(i => i.h));
  // the raised "0"/"o" of a degree sign is placed last, onto the line just below it
  const deg = i => i.h < maxH * 0.8 && /^([0oO]|st|nd|rd|th)$/.test(i.str.trim());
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
    if (end !== null && (it.x - end > it.h * 0.13 || (it.sp && !it.kruti && it.x - end > 0.5))) add(' ', runs[runs.length - 1].kruti);
    const raised = it.y - line.y > line.h * 0.25 && it.h < line.h * 0.8;
    if (it.bullet) add(BUL, false); else if (raised && /^[0oO]$/.test(it.str.trim())) add('°', false); else add(it.str, it.kruti);
    end = it.x + it.w;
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
  return clean(m.map(r => r.kruti ? toUnicode(r.text, unknown) : r.text).join(''));
}
function clean(s) {
  return s.replace(/([A-Za-z0-9])-[ ]*\n\s*(?=[A-Za-z0-9])/g, '$1-').replace(/\s+/g, ' ')
    .replace(/ +([।,.;)])/g, '$1').replace(/\( +/g, '(').replace(/°\s+C/g, '°C').replace(/कि\.\s*ग्रा\./g, 'कि.ग्रा.').trim();
}

async function readPdf(buffer) {
  const doc = await pdfjs.getDocument({ data: new Uint8Array(buffer), verbosity: 0, isEvalSupported: false, disableFontFace: true, useSystemFonts: false }).promise;
  const pages = [], unknown = new Set(), otherLegacy = new Set(); let chars = 0;
  for (let n = 1; n <= doc.numPages; n++) {
    const p = await doc.getPage(n), ops = await p.getOperatorList(), tc = await p.getTextContent();
    const items = []; let sp = false;
    for (const t of tc.items) {
      if (!t.str.trim()) { sp = true; continue; }
      let font = ''; try { font = p.commonObjs.get(t.fontName).name || ''; } catch { /* font not loaded */ }
      if (/chanakya|devlys|shusha|krishna|shivaji/i.test(font)) otherLegacy.add(font.replace(/^.*\+/, ''));
      chars += t.str.length;
      const kruti = /kruti|devlys/i.test(font);
      items.push({ str: t.str, x: t.transform[4], y: t.transform[5], w: t.width, h: t.height || Math.abs(t.transform[3]), kruti, sp, bullet: /wingdings|symbol/i.test(font) || /^[➢❖•▪]$/.test(t.str.trim()) });
      sp = /\s$/.test(t.str);
    }
    const seen = new Map();
    ops.fnArray.forEach((f, i) => {
      if (f !== pdfjs.OPS.constructPath) return;
      const [o, a] = ops.argsArray[i]; let k = 0;
      for (const op of o) {
        if (op === pdfjs.OPS.rectangle) {
          const [x, y, w, h] = a.slice(k, k + 4); k += 4;
          if (w > 22 && h > 10 && w < 0.75 * p.view[2]) seen.set([x, y, w, h].map(v => Math.round(v / 2)).join(), { x0: x, y0: y, x1: x + w, y1: y + h, items: [] });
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
    pages.push({ n, lines, cells, kruti: items.filter(i => i.kruti).reduce((s, i) => s + i.str.length, 0), total: items.reduce((s, i) => s + i.str.length, 0) });
  }
  return { pages, unknown, otherLegacy, chars, join: ls => render(ls.map(l => l.raw), new Set()) };
}
module.exports = { readPdf, BUL };
