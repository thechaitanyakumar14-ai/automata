'use strict';
// Raipur format: Mausam CG website se print hui PDF. Har zila alag section, sirf Hindi, "वर्ष: 34 क्रमांक: 93 दिनांक 21.11.2025".
// Shuru ke panne (poore maidani kshetra ka saar) mein se sirf pichhle dinon ka mausam liya jata hai; baaki sab zile wale panno mein hai.
const HEAD = /वर्ष\s*:?\s*\d+\s*,?\s*क्रमांक\s*:?\s*(\d+)\s*दिनांक\s*:?\s*(\d{1,2})[./-](\d{1,2})[./-](\d{4})/;
const FORECAST = /^क्षेत्रीय मौसम विज्ञान केन्द्र.*पूर्वानुमान/;
const isStart = p => p.all.some(l => HEAD.test(l.text)) && p.lines.some(l => FORECAST.test(l.text)) && p.all.some(l => /mausamCG|मैदानी|पठार|पहाड़ी/.test(l.text)) && !p.all.some(l => /विगत .*मौसम/.test(l.text));
const NOISE = /^(\d{1,2}\/\d{1,2}\/\d{2,4},|https?:\/\/svara\.digital)/;      // browser ka header/footer
const HEADS = [
  ['forecastSummary', /^मौसम का पू?र्वानुमान$/], ['crops', /^मौसम आधारित कृषि सलाह$/], ['general', /^सामान्य( सलाह)?$/],
  ['fruit', /^(सब्जियों|सब्जी|फल)\s*(\/|एवं|व)\s*(फल|सब्ज)\S*$/], ['animal', /^पशु\s?पालन/], ['skip', /^(मौसम सीजी ए|किसान भाइयों से अनुरोध|नोडल|विभागाध्यक्ष)/],
];
const MON = ['jan', 'feb', 'mar', 'apr', 'may', 'jun', 'jul', 'aug', 'sep', 'oct', 'nov', 'dec'];
const HMON = ['जन', 'फ', 'मार्च', 'अप्र', 'मई', 'जून', 'जुल', 'अग', 'सित', 'अक्', 'नव', 'दि'];
const iso = (y, m, d) => { const t = new Date(Date.UTC(y, m - 1, d)); return m > 0 && t.getUTCDate() === +d ? t.toISOString().slice(0, 10) : null; };
// typist ne kai jagah "।" ki jagah angrezi "l" likha hai
const tidy = s => s.replace(/([।.])\s*l(?=\s|$|।)/g, '$1').replace(/\s+l(?=\s|$|।)/g, '।').replace(/।(\s*।)+/g, '।').replace(/\s+/g, ' ').trim();

// table ka header aur uske niche ki rows, column ke hisaab se
function tableRows(page, isHead, pick) {
  const cells = page.cells.filter(c => c.text), head = cells.find(c => isHead(c.text)); if (!head) return null;
  const cols = pick(cells.filter(c => Math.abs(c.y1 - head.y1) < 4).sort((a, b) => a.x0 - b.x0), head), rows = new Map();
  for (const c of cells) {
    if (c.y1 > head.y0 + 4) continue;
    const k = cols.findIndex(h => Math.abs(h.x0 - c.x0) < 4); if (k < 0) continue;
    const y = [...rows.keys()].find(y => Math.abs(y - c.y1) < 4) ?? c.y1;
    if (!rows.has(y)) rows.set(y, cols.map(() => '')); rows.get(y)[k] = c.text;
  }
  return { cols, rows: [...rows].sort((a, b) => b[0] - a[0]).map(r => r[1]) };
}
// columns ka matlab header se liya jata hai, kram se nahi
const COLS = [['date', /^दिनांक/], ['rainfall', /^वर्षा/], ['tmin', /^न्यूनतम\s*तापमान/], ['tmax', /^अधिकतम\s*तापमान/], ['cloud', /^बादल/], ['rh1', /आर्द्रता.*अधिकतम/], ['rh2', /आर्द्रता.*न्यूनतम/], ['wind', /^हवा की गति/], ['dir', /^हवा की दिशा/]];
function forecastRows(page, sec) {
  const t = tableRows(page, x => /^दिनांक$/.test(x), row => row); if (!t) return [];
  const at = Object.fromEntries(COLS.map(([k, re]) => [k, t.cols.findIndex(c => re.test(c.text))]));
  const lost = COLS.filter(([k]) => at[k] < 0).map(([k]) => k);
  if (lost.length) { sec.fatal.push(`forecast table mein yeh columns nahi mile: ${lost.join(', ')}`); return []; }
  const out = [];
  for (const r of t.rows) {
    const m = r[at.date].match(/^(\d{1,2})-([A-Za-z]{3})[a-z]*-(\d{4})$/); if (!m) continue;
    const o = { date: iso(m[3], MON.indexOf(m[2].toLowerCase()) + 1, m[1]) };
    for (const [k] of COLS.slice(1)) {
      const v = r[at[k]], good = k === 'dir' ? /^[NSEW]{1,3}$/i.test(v) : /^-?\d+(\.\d+)?$/.test(v);
      if (good) o[k] = k === 'dir' ? v.toUpperCase() : +v; else sec.issues.push(`Forecast ${r[at.date]} ${k}: value "${v}" padhi nahi ja saki`);
    }
    out.push(o);
  }
  return out;
}

function cropRows(pages) {
  const crops = [];
  for (const p of pages) {
    const t = tableRows(p, x => /^फसल\s*का\s*नाम$/.test(x), (row, head) => row.slice(row.indexOf(head), row.indexOf(head) + 3));
    if (!t || t.cols.length < 3) continue;                                    // naam, avastha, salah
    for (const v of t.rows) {
      const last = crops[crops.length - 1];
      if (!v[0] && last) { if (v[1]) last.stage += ' ' + v[1]; last.weather += ' ' + v[2]; }   // pichhle panne se jaari
      else crops.push({ crop: v[0], stage: v[1], activities: '', weather: v[2] });
    }
  }
  return crops.map(c => ({ ...c, stage: c.stage.trim(), weather: tidy(c.weather) }));
}

function section(pages) {
  const sec = { lang: 'hi', format: 'mausamcg', pages: [pages[0].n, pages[pages.length - 1].n], issues: [], fatal: [], obsSummary: '', message: '', warning: '', agromet: '' };
  const m = pages[0].all.map(l => l.text.match(HEAD)).find(Boolean);
  sec.bulletinNo = +m[1]; sec.date = iso(m[4], +m[3], m[2]);
  const lines = pages[0].lines, k = lines.findIndex(l => FORECAST.test(l.text));
  sec.header = lines.slice(0, k).map(l => l.text).join(' ');
  sec.district = k > 0 ? lines[k - 1].text.trim() : null;
  const buf = {}; let state = 'skip';
  for (const p of pages) for (const { text } of (p === pages[0] ? lines.slice(k + 1) : p.lines)) {
    if (!text || NOISE.test(text)) continue;
    const h = HEADS.find(([, re]) => re.test(text));
    if (h) { state = h[0]; continue; }
    if (state !== 'skip') (buf[state] ||= []).push(text);
  }
  for (const f of ['general', 'fruit', 'animal', 'forecastSummary']) sec[f] = tidy((buf[f] || []).join(' '));
  if (sec.forecastSummary && !/[।.]$/.test(sec.forecastSummary)) sec.forecastSummary += '।';
  sec.forecast = forecastRows(pages[0], sec); sec.cloudUnit = 'unknown';
  if (sec.forecast.length) { sec.from = sec.forecast[0].date; sec.to = sec.forecast[sec.forecast.length - 1].date; }
  sec.crops = cropRows(pages);
  return sec;
}

// "विगत दिनों का मौसम (19 नवम्बर से 21 नवम्बर, 2025) - ..." : is avadhi ka ausat
function pastWeather(page, issues) {
  const L = page.lines.map(l => l.text), a = L.findIndex(t => /विगत .*मौसम/.test(t)); if (a < 0) return null;
  let b = L.findIndex((t, i) => i > a && FORECAST.test(t.replace(/के न्द्र/, 'केन्द्र'))); if (b < 0) b = a + 6;
  const text = L.slice(a, b).join(' ').replace(/\s*k\s*e\s*से/, ' से').replace(/\s+/g, ' ').replace(/डि\.से\.\(/g, 'डि.से. (').trim();
  const mon = s => HMON.findIndex(p => s.startsWith(p)) + 1, N = '(\\d+(?:\\.\\d+)?)';
  const d = text.match(/\(\s*(\d{1,2})\s*(\S+?)\s*,?\s*(\d{4})?\s*से\s*(\d{1,2})\s*([^\s,]+)\s*,?\s*(\d{4})\s*\)/);
  const g = re => { const m = text.match(re); return m ? m.slice(1).map(Number) : [null, null]; };
  const [rain] = g(new RegExp(`वर्षा\\s*${N}\\s*मि`)), [tmax, tmin] = g(new RegExp(`तापमान\\s*क्रमशः?\\s*:?\\s*${N}\\s*डि.*?${N}\\s*डि`));
  const [rh1, rh2] = g(new RegExp(`आर्द्रता\\s*${N}\\s*%.*?${N}\\s*%`)), [wind] = g(new RegExp(`गति\\s*${N}\\s*कि`)), [evap] = g(new RegExp(`वाष्पीकरण\\s*${N}\\s*मि`));
  const o = { average: true, rainfall: [rain, rain], tmax: [tmax, tmax], tmin: [tmin, tmin], rh1: [rh1, rh1], rh2: [rh2, rh2], wind: [wind, wind], evaporation: evap };
  if (d) { const m1 = mon(d[2]), m2 = mon(d[5]); o.to = iso(d[6], m2, d[4]); o.from = iso(d[3] || (m1 > m2 ? d[6] - 1 : d[6]), m1, d[1]); }
  if ([rain, tmax, tmin, rh1, rh2, wind].includes(null)) issues.push('Vigat dinon ke mausam ki kuch values nahi mili (page ' + page.n + ')');
  return { range: o, text };
}

function parse(doc) {
  const groups = [];
  for (const p of doc.pages) { if (isStart(p)) groups.push([]); if (groups.length) groups[groups.length - 1].push(p); }
  const sections = groups.map(section), issues = [], front = doc.pages.slice(0, groups[0][0].n - 1);
  const past = front.map(p => pastWeather(p, issues)).find(Boolean);
  if (past && !/\uFFFD/.test(past.text)) { sections[0].obsSummary = past.text; sections[0].obsRange = past.range; }
  return { pageCount: doc.pages.length, sections, issues };
}
module.exports = { parse, matches: doc => doc.pages.some(isStart) };
