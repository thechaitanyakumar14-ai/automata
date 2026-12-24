'use strict';
// PDF -> plain structured data. No database IDs here.
const { eachScan, readPdf, BUL } = require('./pdfText');
const mausamCG = require('./parserMausamCG');

const MONTHS = [['jan','जन'],['feb','फर','फ़र'],['mar','मार्च'],['apr','अप्र'],['may','मई'],['jun','जून'],['jul','जुल'],['aug','अग'],['sep','सित'],['oct','अक्ट','अक्तू'],['nov','नव'],['dec','दिस','दिंस']];
const month = s => { s = s.toLowerCase().replace(/[^a-z\u0900-\u097f]/g, ''); return MONTHS.findIndex(a => a.some(p => s.startsWith(p))) + 1; };
const iso = (y, m, d) => {
  const t = new Date(Date.UTC(y, m - 1, d));
  return m && t.getUTCMonth() === m - 1 && t.getUTCDate() === +d ? t.toISOString().slice(0, 10) : null;
};
const addDays = (s, n) => new Date(Date.parse(s) + n * 864e5).toISOString().slice(0, 10);

// order matters: first match wins
const HEADS = [
  ['obs_summary', /^(During the (last|past)|पिछले सप्ताह.{0,12}कृषि मौसम वेधशाला)/i, true],
  ['forecast_head', /^(Medium Range Weather|Agro Advisory services bulletin|weather forecast of District|\d{1,2} \S+ \d{4} से \d{1,2} \S+ \d{4})/i, true],
  ['forecast_summary', /^(As per (the )?weather forecast received|सौजन्य)/i, true],
  ['skip', /^Source\s*:/i],
  ['general', /^(General Advisory|सामान्य सलाह)/i],
  ['message', /^(Message Advisory|SMS Advisory|संदेश सलाह)/i],
  ['warning', /^(Likely Impact|(Weather )?Warning Impact|मौसम की चेतावनी)/i],
  ['crops', /^(Agro ?Advisor(y|ies) services?\s*$|Weather based (agro|crop)|मौसम आधारित कृषि सलाह)/i],
  ['agromet', /^(Agro ?met Advisory|कृषि मौसम सलाह)/i],
  ['fruit', /^(Fruits?\b.{0,25}(crops?)?$|Horticulture|Vegetables?\b.{0,25}crops?$|फल\s*(एवं|व|और|,).{0,30}$|उद्यानिकी)/i],
  ['animal', /^(Animal Husbandry|Livestock|Animal\b.{0,25}$|पशुपालन|पशु पालन)/i],
  ['skip', /^(Sponsor|Nodal Officer|प्र[ाय]योजक|नोडल|Link\s*-|https?:)/i],
  ['skip', new RegExp(`^${BUL}?\\s*(Farmers? brothers are requested to register|किसान.{0,40}(मौसम सी जी|ऐप))`, 'i')],
];
const bullets = s => s.split(BUL).map(x => x.trim()).filter(Boolean);
// bullets become one text; a bullet without a full stop gets one so sentences do not run together
const para = s => { const b = bullets(s); return b.map((x, i) => i < b.length - 1 && !/[।.!?]$/.test(x) ? x + (/[\u0900-\u097f]/.test(x) ? '।' : '.') : x).join(' '); };
const cellRows = page => {
  const rows = [];
  for (const c of [...page.cells].sort((a, b) => b.y1 - a.y1 || a.x0 - b.x0)) {
    const r = rows.find(r => Math.abs(r.y1 - c.y1) < 3 && Math.abs(r.y0 - c.y0) < 3);
    if (r) r.cells.push(c); else rows.push({ y0: c.y0, y1: c.y1, cells: [c] });
  }
  rows.forEach(r => r.cells.sort((a, b) => a.x0 - b.x0));
  return rows;
};
const num = s => { const m = String(s).replace(/,/g, '').match(/^\s*(-?\d+(?:\.\d+)?)\s*%?\s*$/); return m ? +m[1] : null; };
const PARAMS = [
  ['humidity', /humidity|आर्द्रता/i], ['wind', /wind|वायु|हवा/i], ['rainfall', /rain|वर्षा/i],
  ['tmax', /max|अधिकतम/i], ['tmin', /min|न्य[ूु]नतम/i], ['cloud', /cloud|बादल/i],
];

function parseForecast(pages, sec) {
  for (const p of pages) {
    const rows = cellRows(p);
    const head = rows.find(r => r.cells.filter(c => /(Day|दिवस|दिन)\s*-?\s*\d/i.test(c.text)).length >= 3);
    if (!head) continue;
    const days = head.cells.filter(c => /(Day|दिवस|दिन)\s*-?\s*\d/i.test(c.text));
    const out = days.map((c, i) => {
      const m = c.text.match(/(?:Day|दिवस|दिन)\s*-?\s*\d\s*[_ ]*(\d{1,2})[\s_-]*(\S+)?/i);
      return { day: m ? +m[1] : null, month: m && m[2] ? month(m[2]) : 0, idx: i };
    });
    const found = new Set();
    for (const r of rows) {
      const label = r.cells.filter(c => c.x1 <= days[0].x0 + 3).map(c => c.text).join(' ');
      const key = (PARAMS.find(([, re]) => re.test(label)) || [])[0];
      if (!key || r.y1 > head.y0 + 3 || found.has(key)) continue;
      const vals = days.map(d => (r.cells.find(c => Math.abs((c.x0 + c.x1) - (d.x0 + d.x1)) < 24) || {}).text);
      if (vals.every(v => v === undefined)) continue;
      found.add(key); if (key === 'cloud') sec.cloudUnit = /okta|ओक्टा/i.test(label) ? 'okta' : /%|प्रतिशत/.test(label) ? 'percent' : 'unknown';
      vals.forEach((v, i) => {
        v = (v || '').trim();
        const bad = () => sec.issues.push(`Forecast "${label}" Day ${i + 1}: value "${v}" padhi nahi ja saki`);
        if (key === 'humidity') { const m = v.match(/^(\d+(?:\.\d+)?)\s*[/-]\s*(\d+(?:\.\d+)?)$/); if (m) { out[i].rh1 = +m[1]; out[i].rh2 = +m[2]; } else bad(); }
        else if (key === 'wind') { const m = v.match(/^(\d+(?:\.\d+)?)\s*[/ ]?\s*([NSEW]{1,3})$/i); if (m) { out[i].wind = +m[1]; out[i].dir = m[2].toUpperCase(); }
          else if (/^\d+(\.\d+)?\s*\/\s*0$/.test(v)) { out[i].wind = parseFloat(v); sec.issues.push(`Hawa Day ${i + 1}: PDF mein "${v}" hai, yaani disha nahi di. Raftaar ${out[i].wind} li gayi, disha khali`); } else bad(); }
        else { const n = num(v); if (n === null) bad(); else out[i][key] = n; }
      });
    }
    for (const [k] of PARAMS) if (!found.has(k)) sec.issues.push(`Forecast table mein "${k}" row nahi mili`);
    return out;
  }
  return [];
}

// "Weather recorded from ... to ..." table: label | value or range
function parseObsRange(pages, flat, sec) {
  const o = {}, fail = (l, v) => sec.issues.push(`Observation "${l}": value "${v}" padhi nahi ja saki`);
  const N = '(\\d+(?:\\.\\d+)?)', R = new RegExp(`${N}(?:\\s*[-–—]\\s*${N})?`, 'g');
  for (const r of cellRows(pages[0])) {
    if (r.cells.some(c => /(Day|दिवस|दिन)\s*-?\s*\d/i.test(c.text))) break;     // forecast table starts
    if (r.cells.length !== 2) continue;
    const [label, val] = r.cells.map(c => c.text);
    const key = (PARAMS.find(([, re]) => re.test(label)) || [])[0];
    if (!key || key === 'cloud' || o[key]) continue;
    const v = [...val.matchAll(R)].map(m => [+m[1], m[2] === undefined ? +m[1] : +m[2]]);
    if (key === 'humidity') { if (v.length === 2) [o.rh1, o.rh2] = v; else fail(label, val); }
    else if (v.length === 1 && !(key === 'rainfall' && v[0][0] !== v[0][1])) o[key] = v[0]; else fail(label, val);
  }
  if (!Object.keys(o).length) return null;
  const m = flat.match(/Weather recorded from\s*(\d{1,2})\s*([A-Za-z]+)\s*,?\s*(\d{4})?\s*to\s*(\d{1,2})\s*([A-Za-z]+)\s*,?\s*(\d{4})/i)
    || flat.match(/बुलेटिन\s*\(\s*(\d{1,2})\s*([^\s\d]+)\s*(\d{4})?\s*से\s*(\d{1,2})\s*([^\s\d]+)\s*(\d{4})\s*\)/);
  if (m) {
    const m1 = month(m[2]), m2 = month(m[5]);
    o.to = iso(m[6], m2, m[4]); o.from = iso(m[3] || (m1 > m2 ? m[6] - 1 : m[6]), m1, m[1]);
  }
  if (!o.from || !o.to) sec.issues.push('Observation ki from/to date nahi mili');
  return o;
}

function parseCrops(pages) {
  const crops = []; let cols = null;
  for (const p of pages) {
    const head = cellRows(p).find(r => /^(Crop|फसल)/i.test(r.cells[0].text) && r.cells.length >= 4 && /stage|अवस्था/i.test(r.cells[1].text) && /activit|क्रिया|प्रस्तावित/i.test(r.cells[2].text) && r.cells[2].text.length < 60);   // not a row that starts with "फसलें"
    if (head) cols = head.cells.slice(0, 4).map(c => [c.x0, c.x1]);
    if (!cols) continue;
    const at = c => cols.findIndex(([a, b]) => Math.abs(c.x0 - a) < 6 && Math.abs(c.x1 - b) < 6);
    const cells = p.cells.filter(c => at(c) >= 0 && (!head || c.y1 <= head.y0 + 4)).sort((a, b) => b.y1 - a.y1);
    // One table row = the height of its crop-name cell. Other cells of that row may be split into parts (stage cell with an empty half).
    const names = cells.filter(c => at(c) === 0), rows = [];
    for (const c of cells) {
      const mid = (c.y0 + c.y1) / 2, n = names.find(n => mid <= n.y1 + 2 && mid >= n.y0 - 2), top = n ? n.y1 : c.y1;
      let r = rows.find(r => Math.abs(r.top - top) < 3); if (!r) rows.push(r = { top, v: ['', '', '', ''] });
      r.v[at(c)] = `${r.v[at(c)]} ${c.text}`.trim();
    }
    let first = !head;                  // first row on a page that continues the table
    for (const { v } of rows.sort((a, b) => b.top - a.top)) {
      if (!v.some(Boolean)) continue;
      const last = crops[crops.length - 1], top = first; first = false;
      // row continued from the previous page, or a name split over two cells ("दलहन एंव तिलहन" + "फसलें")
      // or cut by the page break ("Minor" + "Millets"): the new page then has no stage, or the old name is unfinished
      const tail = !!v[0] && !!last && (/^(फसल|फसले|फसलें|फसलो|फसलों|crops?)$/i.test(v[0]) ||
        (top && (/^(and|&|एवं|एंव)(\s|$)/i.test(v[0]) || !v[1] || /^(stage|अवस्था)$/i.test(v[1]) || /^(minor|kharif|rabi|summer|लघु|लघु धान्य|खरीफ|रबी|ग्रीष्मकालीन)$|(^|\s)(and|&|एवं|एंव|व)$/i.test(last.crop))));
      if ((!v[0] || tail) && last) {
        if (tail) last.crop += ' ' + v[0];
        if (v[1]) last.stage += ' ' + v[1];
        if (v[2]) last.activities += ' ' + v[2];
        if (v[3]) last.weather += ' ' + v[3];
      } else crops.push({ crop: v[0], stage: v[1], activities: v[2], weather: v[3] });
    }
  }
  return crops.map(c => ({ crop: c.crop, stage: c.stage.trim(), activities: para(c.activities), weather: para(c.weather) }));
}

// Older bulletins (May 2025 se pehle): crop table has two columns and no header, "crop name | advice". No stage and no weather column.
function parseCropsTwoCol(pages) {
  const crops = [];
  for (const p of pages.slice(1)) {
    const wide = p.cells.filter(c => c.x1 - c.x0 > 380 && c.text.trim() && p.cells.every(o => o === c || o.x1 <= c.x0 + 6 || o.y0 >= c.y1 - 2 || o.y1 <= c.y0 + 2)).sort((a, b) => b.y1 - a.y1);
    for (const [i, c] of wide.entries()) {
      const names = p.cells.filter(n => Math.abs(n.x1 - c.x0) < 6 && n.x1 - n.x0 < 150 && n.y1 <= c.y1 + 4 && n.y1 > c.y0 + 2 && n.text.trim()).sort((a, b) => b.y1 - a.y1);
      const name = names.map(n => n.text.trim()).join(' '), last = crops[crops.length - 1];
      if (last && (!name || (i === 0 && /^((and|&|एवं|एंव)\s|फसल|crops?$|oil\s*seeds?\s+crops?$)/i.test(name)))) { if (name) last.crop += ' ' + name; last.activities += ' ' + c.text; }
      else if (name) crops.push({ crop: name, activities: c.text });
    }
  }
  return crops.map(c => ({ crop: c.crop, stage: '', activities: para(c.activities), weather: '' }));
}

function parseSection(pages, join) {
  const lang = pages.reduce((s, p) => s + p.kruti, 0) > pages.reduce((s, p) => s + p.total, 0) * 0.3 || pages.some(p => p.lines.some(l => /^सामान्य सलाह/.test(l.text))) ? 'hi' : 'en';
  const sec = { lang, pages: [pages[0].n, pages[pages.length - 1].n], issues: [] };
  const buf = {}; let state = 'header', all = [];
  for (const p of pages) for (const l of p.lines) {
    const t = l.text; if (!t) continue; all.push(t);
    const h = HEADS.find(([, re]) => re.test(t));
    if (h) { state = h[0]; if (state !== 'skip') { buf[state] ||= []; if (h[2]) buf[state].push(l); } continue; }
    if (state !== 'skip') (buf[state] ||= []).push(l);
  }
  const text = k => buf[k] ? join(buf[k]) : '';
  sec.header = text('header');
  const flat = all.join(' ');
  let m = flat.match(/(?:Bulletin\s*No\.?|बुलेटिन\s*क्रमांक)\s*[-:.–]*\s*(\d+)/i); sec.bulletinNo = m ? +m[1] : null;
  m = flat.match(/(?:Date|दिनांक)\s*[,:.-]*\s*(\d{1,2})[/.-](\d{1,2})[/.-](\d{4})/i); sec.date = m ? iso(m[3], +m[2], m[1]) : null;
  const head = text('forecast_head');
  m = head.match(/(\d{1,2})\s*([^\s\d(]+)\s*,?\s*(\d{4})\s*(?:to|-|से)\s*(\d{1,2})\s*([^\s\d(]+)\s*,?\s*(\d{4})/i);
  if (m) { sec.from = iso(m[3], month(m[2]), m[1]); sec.to = iso(m[6], month(m[5]), m[4]); }
  m = head.match(/(?:District|जिला)\s*[-:–]*\s*([^\d(]+?)\s*$/i); sec.district = m ? m[1].trim() : null;
  sec.forecast = parseForecast(pages, sec);
  if (sec.from) sec.forecast.forEach((d, i) => {
    d.date = addDays(sec.from, i);
    if (d.day && +d.date.slice(8) !== d.day) sec.issues.push(`Forecast Day ${i + 1} ki tareekh (${d.day}) PDF ki date range se match nahi karti`);
  });
  sec.obsSummary = text('obs_summary'); sec.forecastSummary = text('forecast_summary');
  for (const k of ['general', 'message', 'warning', 'agromet', 'fruit', 'animal']) sec[k] = para(text(k));
  sec.crops = parseCrops(pages);
  if (!sec.crops.length) sec.crops = parseCropsTwoCol(pages);
  sec.obsRange = parseObsRange(pages, flat, sec);
  return sec;
}

const daily = require('./daily'), { readPage } = require('./ocr');
async function parsePdf(buffer) {
  const doc = await readPdf(buffer);
  if (doc.chars < 200) {           // scan: sirf roz ke mausam wali table OCR se padhi jati hai
    let scan = null, bad = '';
    await eachScan(buffer, async (image, n) => { const r = await readPage(image); if (r?.cells) scan = { ...r, n }; else if (r?.bad) bad = ` (page ${n}: ${r.bad})`; return !!scan; });
    if (!scan) throw new Error(`Yeh scan (photo) wali PDF hai aur isme "Daily Weather Data" ki table nahi mili${bad}. Scan mein sirf wahi table padhi ja sakti hai.`);
    return { daily: daily.parse({ pages: [scan], scan }) };
  }
  if (daily.matches(doc)) return { daily: daily.parse(doc) };
  if (mausamCG.matches(doc)) {
    const r = mausamCG.parse(doc);
    if (/\uFFFD/.test(JSON.stringify(r.sections))) r.issues.push('Hindi font ke kuch characters convert nahi hue');
    return r;
  }
  const groups = [];
  for (const p of doc.pages) {
    if (p.lines.some(l => /(Bulletin\s*No|बुलेटिन\s*क्रमांक)/i.test(l.text))) groups.push([]);
    if (groups.length) groups[groups.length - 1].push(p);
  }
  if (!groups.length) throw new Error('Yeh bulletin format pehchana nahi gaya: na "Bulletin No." mila, na "वर्ष / क्रमांक / दिनांक", na "Daily Weather Data of <mahina>".');
  const issues = [];
  if (doc.unknown.size) issues.push(`Hindi font ke kuch characters convert nahi hue: ${[...doc.unknown].join(' ')}`);
  if (doc.otherLegacy.size) issues.push(`Naya Hindi font mila jo supported nahi hai: ${[...doc.otherLegacy].join(', ')}`);
  return { pageCount: doc.pages.length, sections: groups.map(g => parseSection(g, doc.join)), issues };
}
module.exports = { parsePdf };
