'use strict';
const meghdoot = require('./parserMeghdoot');
// Raipur format: Mausam CG website se print hui PDF. Har zila alag section, sirf Hindi, "वर्ष: 34 क्रमांक: 93 दिनांक 21.11.2025".
// Shuru ke panne (poore maidani kshetra ka saar) mein se sirf pichhle dinon ka mausam liya jata hai; baaki sab zile wale panno mein hai.
const HEAD = /वर्ष\s*:?\s*\d+\s*,?\s*क्रमांक\s*:?\s*(\d+)\s*दिनांक\s*:?\s*(\d{1,2})[./-](\d{1,2})[./-](\d{4})/;
const FORECAST = /^क्षेत्रीय मौसम विज्ञान केन्द्र.*पूर्वानुमान/;
const isStart = p => p.all.some(l => HEAD.test(l.text)) && p.lines.some(l => FORECAST.test(l.text)) && p.all.some(l => /mausamCG|मैदानी|पठार|पहाड़ी/.test(l.text)) && !p.all.some(l => /विगत .*मौसम/.test(l.text));
const NOISE = /^(\d{1,2}\/\d{1,2}\/\d{2,4},|https?:\/\/svara\.digital)/;      // browser ka header/footer
const HEADS = [
  ['forecastSummary', /^मौसम का पू?र्वानुमान$/], ['crops', /^मौसम आधारित कृषि सलाह$/], ['general', /^सामान्य( सलाह)?$/],
  ['skip', /^फ़?सलवार सलाह/], ['fruit', /^(सब्जियों|सब्जी|फल)\s*(\/|एवं|व)\s*(फल|सब्ज)\S*$/], ['animal', /^पशु\s?पालन/], ['skip', /^(मौसम सीजी ए|किसान भाइयों से अनुरोध|नोडल|विभागाध्यक्ष)/],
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
const HDIR = { 'उत्तर': 'N', 'दक्षिण': 'S', 'पूर्व': 'E', 'पश्चिम': 'W' };
// "पूर्व" -> E, "उत्तर-पूर्व" -> NE
const direction = v => { const w = (/[\u0900-\u097f]/.test(v) ? v.replace(/[A-Za-z]/g, '') : v).replace(/(त्){2,}त/g, 'त्त').trim().split(/[\s-]+/).filter(Boolean); return w.length && w.length < 3 && w.every(x => HDIR[x]) ? w.map(x => HDIR[x]).sort((a, b) => 'NSEW'.indexOf(a) - 'NSEW'.indexOf(b)).join('') : v; };
function forecastRows(page, sec) {
  const t = tableRows(page, x => /^दिनांक$/.test(x), row => row); if (!t) return [];
  const at = Object.fromEntries(COLS.map(([k, re]) => [k, t.cols.findIndex(c => re.test(c.text))]));
  const lost = COLS.filter(([k]) => at[k] < 0).map(([k]) => k);
  if (lost.length) sec.issues.push(`forecast table mein yeh columns nahi mile, khali rahenge: ${lost.join(', ')}`);
  if (at.date < 0) return [];
  const out = [];
  for (const r of t.rows) {
    const m = r[at.date].match(/^(\d{1,2})-([A-Za-z]{3})[a-z]*-(\d{4})$/); if (!m) continue;
    const o = { date: iso(m[3], MON.indexOf(m[2].toLowerCase()) + 1, m[1]) };
    for (const [k] of COLS.slice(1)) {
      if (at[k] < 0) continue;
      const v = k === 'dir' ? direction(r[at[k]]) : r[at[k]], good = k === 'dir' ? /^[NSEW]{1,3}$/i.test(v) : /^-?\d+(\.\d+)?$/.test(v);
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
  const lines = pages[0].lines.map(l => ({ ...l, text: l.text.replace(/^[\u0001\uE000-\uF8FF\s•]+/, '') })), k = lines.findIndex(l => FORECAST.test(l.text));
  sec.header = lines.slice(0, k).map(l => l.text).join(' ');
  sec.district = k > 0 ? lines[k - 1].text.trim() : null;
  const buf = {}; let state = 'skip';
  // kabhi crop table khali hoti hai aur salah "सामान्य" ke baad fasal ke naam ke niche likhi hoti hai: "धान", phir uski salah
  const table = cropRows(pages), loose = []; let prev = null;
  for (const p of pages) for (const { text, y } of (p === pages[0] ? lines.slice(k + 1) : p.lines.map(l => ({ ...l, text: l.text.replace(/^[\u0001\uE000-\uF8FF\s•]+/, '') })))) {
    if (!text || NOISE.test(text)) continue;
    const h = HEADS.find(([, re]) => re.test(text));
    const top = prev === null || prev.p !== p || prev.y - y > 25; prev = { p, y };
    if (h) { state = h[0]; continue; }
    if (!table.length && ['general', 'crop'].includes(state) && top && buf.general && /^[\u0900-\u097f]+( [\u0900-\u097f]+){0,2}$/.test(text) && !/[।०-९]/.test(text)) { loose.push({ crop: text, stage: '', activities: '', weather: '' }); state = 'crop'; continue; }
    if (state === 'crop') { loose[loose.length - 1].weather += ' ' + text; continue; }
    if (state !== 'skip') (buf[state] ||= []).push(text);
  }
  for (const f of ['general', 'fruit', 'animal', 'forecastSummary']) sec[f] = tidy((buf[f] || []).join(' '));
  if (sec.forecastSummary && !/[।.]$/.test(sec.forecastSummary)) sec.forecastSummary += '।';
  sec.forecast = forecastRows(pages[0], sec); sec.cloudUnit = 'unknown';
  if (sec.forecast.length) { sec.from = sec.forecast[0].date; sec.to = sec.forecast[sec.forecast.length - 1].date; }
  sec.crops = table.length ? table : loose.map(c => ({ ...c, weather: tidy(c.weather) }));
  return sec;
}

// "विगत दिनों का मौसम (19 नवम्बर से 21 नवम्बर, 2025) - ..." : is avadhi ka ausat
function pastWeather(page, issues) {
  const L = page.lines.map(l => l.text), a = L.findIndex(t => /विगत .*मौसम/.test(t)); if (a < 0) return null;
  let b = L.findIndex((t, i) => i > a && FORECAST.test(t.replace(/के न्द्र/, 'केन्द्र'))); if (b < 0) b = a + 6;
  const text = L.slice(a, b).join(' ').replace(/\s*k\s*e\s*से/, ' से').replace(/\s+/g, ' ').replace(/डि\.से\.\(/g, 'डि.से. (').replace(/[a-z]+(?=मई)/g, '').trim();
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

// Shuru wala saar hi poora bulletin ho ("वर्ष: 34, क्रमांक: 69", 3 panne): alag alag zile ke panne nahi hote. Zila forecast table ke pehle column mein hai
function regionCrops(pages, nameHead) {
  const crops = []; let tcols = null, crop = null;
  for (const p of pages) {
    const cs = p.cells.filter(c => c.text), h = cs.find(c => nameHead.test(c.text));
    if (h) tcols = cs.filter(c => Math.abs(c.y1 - h.y1) < 4 && c.x0 >= h.x0 - 1).sort((a, b) => a.x0 - b.x0);
    if (!tcols || tcols.length < 4) continue;
    const col = i => cs.filter(c => Math.abs(c.x0 - tcols[i].x0) < 4 && (!h || c.y1 < h.y0 + 4)).sort((a, b) => b.y1 - a.y1), [N, St, A, W] = [0, 1, 2, 3].map(col);
    // panne ke upar sirf mausam wali salah ka bacha hua hissa
    for (const w of W) if (crops.length && (!h || w.y1 < h.y0 + 4) && !A.some(a => a.y1 > w.y1 - 4)) crops[crops.length - 1].holder.weather += ' ' + w.text;
    for (const a of A) {
      const st = St.find(c => c.y1 > a.y0 + 3 && c.y0 < a.y1 - 3), n = N.find(c => c.y1 > a.y0 + 3 && c.y0 < a.y1 - 3), w = W.find(c => Math.abs(c.y1 - a.y1) < 4), last = crops[crops.length - 1];
      if (n) crop = n.text;
      if (!st && !n && last) { last.activities += ' ' + a.text; if (w) (last.holder || last).weather += ' ' + w.text; continue; }      // pichhle panne se jaari
      const row = { crop: crop || '', stage: st?.text || '', activities: a.text, weather: w?.text || '' };
      Object.defineProperty(row, 'holder', { value: w ? row : last?.crop === row.crop ? last.holder || last : row });
      crops.push(row);
    }
  }
  // "दलहनी एवं तिलहनी" ke niche मूंग, उड़द, तिल alag fasal hain: mausam wali salah teeno ke liye hai
  for (const c of crops) if (!c.weather && /दलहन|तिलहन|pulse|oil\s*seed/i.test(c.crop)) c.weather = c.holder.weather;
  return crops;
}
const isRegional = p => p.all.some(l => HEAD.test(l.text)) && p.all.some(l => /विगत .*मौसम/.test(l.text));
function regional(pages) {
  const first = pages[0], issues = [], base = section(pages), days = [];
  const past = pastWeather(first, issues);
  // forecast: date 8/30/2025 (mahina/din/saal)
  const cells = first.cells.filter(c => c.text), head = cells.find(c => /^दिनांक$/.test(c.text)), cols = head ? cells.filter(c => Math.abs(c.y1 - head.y1) < 4).sort((a, b) => a.x0 - b.x0) : [];
  const at = Object.fromEntries(COLS.map(([k, re]) => [k, cols.find(c => re.test(c.text.replace(/आद्रता/g, 'आर्द्रता')))]));
  const lost = COLS.filter(([k]) => !at[k]).map(([k]) => k); if (head && lost.length) issues.push(`forecast table mein yeh columns nahi mile, khali rahenge: ${lost.join(', ')}`);
  if (head) for (const c of cells.filter(c => Math.abs(c.x0 - head.x0) < 4 && c.y1 < head.y0 + 4).sort((a, b) => b.y1 - a.y1)) {
    const date = anyDate(c.text, base.date); if (!date) continue;
    const row = cells.filter(x => Math.abs(x.y1 - c.y1) < 4), o = { date };
    for (const [k] of COLS.slice(1)) {
      const raw = at[k] && row.find(x => Math.abs(x.x0 - at[k].x0) < 4)?.text; if (raw === undefined) continue;
      const v = k === 'dir' ? direction(raw) : raw;
      if (k === 'dir' ? /^[NSEW]{1,3}$/i.test(v) : /^-?\d+(\.\d+)?$/.test(v)) o[k] = k === 'dir' ? v.toUpperCase() : +v; else issues.push(`Forecast ${c.text} ${k}: value "${raw}" padhi nahi ja saki`);
    }
    days.push({ district: row.find(x => Math.abs(x.x1 - c.x0) < 4)?.text || '', o });
  }
  // fasal table: ek fasal ke niche kai avastha / rog, aur mausam wali salah kai line ke liye ek
  const crops = regionCrops(pages, /^फसल\s*का\s*नाम$/);
  const names = [...new Set(days.map(d => d.district))]; if (!names.length) names.push('');
  return { issues, sections: names.map((n, i) => {
    const s = { ...base, district: n, issues: [], forecast: days.filter(d => d.district === n).map(d => d.o), cloudUnit: 'unknown', crops: crops.length ? crops.map(c => ({ ...c, activities: tidy(c.activities), weather: tidy(c.weather) })) : base.crops };
    s.from = s.forecast[0]?.date; s.to = s.forecast[s.forecast.length - 1]?.date;
    if (!i && past && !/\uFFFD/.test(past.text)) { s.obsSummary = past.text; s.obsRange = past.range; }
    return s;
  }) };
}

// Wahi saar English mein: "AGROMET ADVISORY SERVICE ... Year: 34, No. 30 Date: 15.04.2025 ... District: Raipur"
const HEAD_EN = /Year\s*:?\s*\d+\s*,?\s*No\.?\s*:?\s*(\d+)\s*,?\s*Date\s*:?\s*(\d{1,2})[./-](\d{1,2})[./-](\d{4})/i;
const isRegionalEn = p => p.all.some(l => HEAD_EN.test(l.text));
const EN_COLS = [['rainfall', /^Rain/i], ['tmax', /^Max.*temp/i], ['tmin', /^Min.*temp/i], ['cloud', /^Cloud/i], ['rh1', /^Max.*RH/i], ['rh2', /^Min.*RH/i], ['wind', /^(Wind\s*)?Speed/i], ['dir', /^(Wind\s*)?Direction/i]];
const EN_HEADS = [['general', /^General( Advisor(y|ies))?\s*:?$/i], ['fruit', /^(Vegetables?|Fruits?)\s*(\/|&|and)\s*(Fruits?|Vegetables?)\s*:?$/i], ['animal', /^Animal\s*(husbandry)?\s*:?$/i], ['skip', /^(Weather Based Agro|Crop\s*wise|Nodal Officer|Head\b|GKMS|Farmers are requested to register|Link\s*[-:]|Medium Range)/i]];
function regionalEn(pages) {
  const first = pages[0], m = first.all.map(l => l.text.match(HEAD_EN)).find(Boolean), issues = [];
  const sec = { lang: 'en', format: 'mausamcg', pages: [first.n, pages[pages.length - 1].n], issues, fatal: [], header: first.all.map(l => l.text).join(' ').slice(0, 1500), bulletinNo: +m[1], date: iso(m[4], +m[3], m[2]), district: null, obsSummary: '', message: '', warning: '', agromet: '', forecastSummary: '', cloudUnit: 'unknown', forecast: [], crops: [] };
  const buf = {}; let state = 'skip';
  for (const p of pages) for (const l of p.lines) {
    const text = l.text.replace(/^[\u0001\uE000-\uF8FF\s•➢]+/, ''); if (!text) continue;
    const d = text.match(/^District\s*:?\s*([A-Za-z][A-Za-z -]+)$/); if (d) { sec.district = d[1].trim(); continue; }
    if (/^Weather during (the )?last/i.test(text)) { state = 'obs'; (buf.obs = []).push(text); continue; }
    const h = EN_HEADS.find(([, re]) => re.test(text)); if (h) { state = h[0]; continue; }
    if (state !== 'skip') (buf[state] ||= []).push(text);
  }
  for (const k of ['general', 'fruit', 'animal']) sec[k] = (buf[k] || []).join(' ').replace(/\s+/g, ' ').trim();
  const o = (buf.obs || []).join(' ').replace(/\s+/g, ' ').trim(); sec.obsSummary = o;
  // sirf tab kaam aata hai jab Hindi wala ausat na ho
  const M = ['jan', 'feb', 'mar', 'apr', 'may', 'jun', 'jul', 'aug', 'sep', 'oct', 'nov', 'dec'], mon = t => M.indexOf(t.slice(0, 3).toLowerCase()) + 1, dm = o.match(/\((\d{1,2})\s*([A-Za-z]{3,9})\D*?(\d{1,2})\s*([A-Za-z]{3,9}),?\s*(\d{4})\)/);
  const r = re => { const x = o.match(re); return x ? [+x[1], +(x[2] ?? x[1])] : [null, null]; }, n = '(\\d+(?:\\.\\d+)?)', to = `${n}\\s*(?:°?\\s*C)?\\s*(?:to|-|–|&|and)\\s*${n}`;
  if (dm) sec.obsRangeEn = { to: iso(dm[5], mon(dm[4]), dm[3]), from: iso(mon(dm[2]) > mon(dm[4]) ? dm[5] - 1 : dm[5], mon(dm[2]), dm[1]), rainfall: r(new RegExp(`rainfall received\\s*${n}`, 'i')), tmax: r(new RegExp(`maximum temperature\\D*?${to}`, 'i')), tmin: r(new RegExp(`minimum temperature\\D*?${to}`, 'i')), wind: r(new RegExp(`wind speed\\D*?${to}`, 'i')),
    ...(x => ({ rh1: [x[0], x[0]], rh2: [x[1], x[1]] }))(r(new RegExp(`humidity\\D*?${n}\\s*%\\D*?${n}\\s*%`, 'i'))) };
  // forecast: header do manzil ka hai ("Wind" ke niche Speed / Direction)
  const cells = first.cells.filter(c => c.text), dateHead = cells.find(c => /^Date$/i.test(c.text));
  if (dateHead) {
    const col = Object.fromEntries(EN_COLS.map(([k, re]) => [k, cells.find(c => re.test(c.text) && c.y0 > dateHead.y0 - 6 && c.y1 < dateHead.y1 + 6)]));
    const lost = EN_COLS.filter(([k]) => !col[k]).map(([k]) => k); if (lost.length) issues.push(`forecast table mein yeh columns nahi mile, khali rahenge: ${lost.join(', ')}`);
    for (const c of cells.filter(c => Math.abs(c.x0 - dateHead.x0) < 4 && c.y1 < dateHead.y0 + 6).sort((a, b) => b.y1 - a.y1)) {
      const date = anyDate(c.text, sec.date); if (!date) continue;
      const row = cells.filter(x => Math.abs(x.y1 - c.y1) < 4), day = { date };
      sec.district ||= row.find(x => Math.abs(x.x1 - c.x0) < 4)?.text || null;
      for (const [k] of EN_COLS) { const v = col[k] && row.find(x => Math.abs(x.x0 - col[k].x0) < 4)?.text; if (v === undefined) continue; if (k === 'dir' ? /^[NSEW]{1,3}$/i.test(v) : /^-?\d+(\.\d+)?$/.test(v)) day[k] = k === 'dir' ? v.toUpperCase() : +v; else issues.push(`Forecast ${c.text} ${k}: value "${v}" padhi nahi ja saki`); }
      sec.forecast.push(day);
    }
  }
  sec.from = sec.forecast[0]?.date; sec.to = sec.forecast[sec.forecast.length - 1]?.date;
  sec.crops = regionCrops(pages, /^Crop\s*name$/i).map(c => ({ ...c, activities: c.activities.replace(/\s+/g, ' ').trim(), weather: c.weather.replace(/\s+/g, ' ').trim() }));
  return sec;
}
// 8/30/2025 (mahina/din), 16-04-25 (din-mahina): jo bulletin ki date ke paas ho
function anyDate(t, near) {
  const m = t.match(/^(\d{1,2})[/.-](\d{1,2})[/.-](\d{4}|\d{2})$/); if (!m) return null;
  const y = m[3].length === 2 ? '20' + m[3] : m[3], a = iso(y, m[1], m[2]), b = iso(y, m[2], m[1]), far = d => d ? Math.abs(new Date(d) - new Date(near)) : Infinity;
  return far(a) <= far(b) ? a : b;
}

// Ek PDF mein kai tarah ke hisse kisi bhi kram mein: zile wale panne (Mausam CG), IMD "Print Page" wale zile, aur Raipur ka saar (Hindi / English)
const kindOf = p => isStart(p) ? 'zila' : meghdoot.isStart(p) ? 'imd' : isRegional(p) ? 'saar' : isRegionalEn(p) ? 'saarEn' : /Agro Climatic Zone wise|Weather forecast for Chhattisgarh/i.test(p.all.slice(0, 4).map(l => l.text).join(' ')) ? 'chhodo' : null;
// saar hamesha Raipur ka hota hai
const english = d => /^(raipur|रायपुर)$/i.test(String(d || '').trim()) ? 'raipur' : String(d || '').trim().toLowerCase();
function parse(doc) {
  const groups = []; for (const p of doc.pages) { const k = kindOf(p); if (k) groups.push({ k, pages: [] }); if (groups.length) groups[groups.length - 1].pages.push(p); }
  const of = k => groups.filter(g => g.k === k).map(g => g.pages), issues = [];
  const sections = [...of('zila').map(section), ...of('imd').map(p => meghdoot.section(p, doc.join))];
  const same = (a, b) => (a || '').replace(/\s/g, '') === (b || '').replace(/\s/g, '');
  let past = null, saar = null;
  for (const g of of('saar')) {
    const r = regional(g); saar ||= r.sections; issues.push(...r.issues); past ||= r.sections[0]?.obsRange && { range: r.sections[0].obsRange, text: r.sections[0].obsSummary };
    for (const s of r.sections) { delete s.obsRange; s.obsSummary = ''; if (!sections.some(x => same(x.district, s.district))) sections.push(s); }
  }
  if (!past) for (const p of doc.pages) { const x = pastWeather(p, issues); if (x && !/\uFFFD/.test(x.text)) { past = x; break; } }
  if (past && sections.length) { const s = sections.find(x => x.lang === 'hi') || sections[0]; s.obsSummary = past.text; s.obsRange = past.range; }
  for (const g of of('saarEn').slice(0, 1)) { const s = regionalEn(g); if (!past && s.obsRangeEn) s.obsRange = s.obsRangeEn; delete s.obsRangeEn;
    // us zile ka Hindi panna bhi hai: forecast wahin se (saar mein kabhi purani table reh jati hai). Fasal salah Hindi saar se, kyunki English usi ka anuvad hai
    const isIt = x => x.lang === 'hi' && english(x.district) === english(s.district), hi = sections.find(isIt), src = saar?.find(isIt);
    if (hi?.forecast.length) { s.forecast = hi.forecast; s.from = hi.from; s.to = hi.to; }
    if (hi && src?.crops.length && s.crops.length) hi.crops = src.crops;
    sections.push(s); }
  return { pageCount: doc.pages.length, sections, issues };
}
module.exports = { parse, matches: doc => doc.pages.some(p => { const k = kindOf(p); return k && k !== 'chhodo'; }) };
