'use strict';
// IMD ki "Print Page" wali zila advisory (agromet.imd.gov.in / Meghdoot): "कबीरधाम(छत्तीसगढ़) के मौसम का पूर्वानुमान - जारी करनेका दिन :2025-04-15".
// Sirf Hindi, bulletin number nahi. Forecast table khadi hai: ek column = ek din. Table ki lines PDF mein nahi milti, isliye sab kuch jagah (x, y) se padha jata hai.
const HEAD = /^(.+?)\s*\(\s*छत्तीसग\S{1,2}\s*\)\s*के\s*मौसम\s*का\s*पूर्वानुमान.*?(\d{4}-\d{2}-\d{2})/;
const isStart = p => p.all.some(l => HEAD.test(l.text));
const NOISE = /^\d{1,2}\/\d{1,2}\/\d{2,4},|^https?:\/\/|^Print Page$/;
// khaali jagah aur nukta hata kar: "सामान्य सलाहकार:" -> सामान्यसलाहकार:
const flat = s => s.normalize('NFD').replace(/[\s़]/g, '').normalize('NFC');
const HEADS = [['forecastSummary', 'पूर्वानुमानसारांश'], ['topWarning', 'मौसमचेतावनियाँ('], ['topImpact', 'मौसमचेतावनियोंकेकृषि'], ['general', 'सामान्यसलाहकार'], ['message', 'लघुसंदेशसलाहकार'],
  ['crops', 'फसलविशिष्टसलाह'], ['fruitCrops', 'बागवानीविशिष्टसलाह'], ['animalRows', 'पशुपालनविशिष्टसलाह'], ['warning', 'मौसमचेतावनियोंकेसंभावितप्रभाव'], ['agromet', 'प्रभावआधारितसलाह']].map(([k, t]) => [k, flat(t)]);
const TABLES = ['crops', 'fruitCrops', 'animalRows', 'otherRows'];
const ROWS = ['rainfall', 'tmax', 'tmin', 'rh1', 'rh2', 'wind', 'deg', 'cloud'];
const compass = d => ['N', 'NE', 'E', 'SE', 'S', 'SW', 'W', 'NW'][Math.round(d / 45) % 8];
const addDay = (d, n) => new Date(Date.parse(d + 'T00:00:00Z') + n * 864e5).toISOString().slice(0, 10);
const tidy = s => s.replace(/\s+l(?=\s|$)/g, '।').replace(/।(\s*।)+/g, '।').replace(/\s+/g, ' ').trim();

function forecast(page, issue, sec) {
  const L = page.all, a = L.findIndex(l => /^मौसम कारक/.test(l.text)), b = L.findIndex((l, i) => i > a && /^चेतावनी/.test(l.text)); if (a < 0) return [];
  const label = Math.max(...L[a].raw.items.filter(i => !/\d/.test(i.str)).map(i => i.x + i.w));
  // number wali rows: naam wale column ke daayin taraf, kam se kam 3 number
  const rows = [], a0 = Math.max(a, L.findIndex((l, i) => i > a && /^वर्षा/.test(l.text)) - 1);
  for (const l of L.slice(a0 + 1, b < 0 ? undefined : b)) {
    const n = l.raw.items.filter(i => i.x > label + 20 && /^\s*-?\d+(\.\d+)?\s*$/.test(i.str)).map(i => ({ x: i.x + i.w / 2, v: +i.str }));
    if (n.length >= 3) rows.push(n);
  }
  const full = rows.find(r => r.length === 5); if (!full) { sec.issues.push('Forecast table padhi nahi ja saki, khali rahegi'); return []; }
  const xs = full.map(n => n.x).sort((p, q) => p - q);
  if (rows.length !== ROWS.length) sec.issues.push(`Forecast table mein ${rows.length} rows mili, ${ROWS.length} honi chahiye. Row ka matlab pakka nahi, isliye forecast khali rahega`);
  // dates: "2025-04-16"; tuti hui date ("2025-04-" / "18") jaari karne ke din se ginti hai
  const seen = L.slice(Math.max(0, a - 1), a + 2).flatMap(l => l.raw.items).map(i => ({ x: i.x + i.w / 2, d: i.str.trim() })).filter(i => /^\d{4}-\d{2}-\d{2}$/.test(i.d));
  const near = x => xs.reduce((m, v, i) => Math.abs(v - x) < Math.abs(xs[m] - x) ? i : m, 0);
  const first = seen.length ? addDay(seen[0].d, -near(seen[0].x)) : addDay(issue, 1), days = xs.map((_, i) => ({ date: addDay(first, i) }));
  if (seen.some(s => days[near(s.x)].date !== s.d)) sec.issues.push(`Forecast ki dates kram mein nahi hain, ${first} se ginti li gayi`);
  if (rows.length === ROWS.length) rows.forEach((r, k) => { for (const n of r) days[near(n.x)][ROWS[k]] = n.v; });
  for (const d of days) { if (d.deg !== undefined) d.dir = compass(d.deg); delete d.deg; }
  return days;
}

// "फ़सल | फ़सल विशिष्ट सलाह" table: naam apni row ke beech mein chhapa hota hai
function tableRows(lines, splitX, join) {
  const names = [], text = [];
  for (const l of lines) {
    const left = l.raw.items.filter(i => i.x < splitX - 3), right = l.raw.items.filter(i => i.x >= splitX - 3), sub = items => join([{ raw: { ...l.raw, items } }]);
    if (left.length) names.push({ y: l.y, t: sub(left) }); if (right.length) text.push({ y: l.y, t: sub(right) });
  }
  if (!text.length) return { head: '', rows: [] };
  const step = Math.min(...text.slice(1).map((t, i) => text[i].y - t.y).filter(v => v > 5), 99);
  // ek hi naam do line mein ("काला" / "चना"): dono ke beech salah ki line jitna hi faasla
  const N = []; for (const n of names) { const p = N[N.length - 1]; if (p && p.last - n.y < step * 1.08) { p.t += ' ' + n.t; p.last = n.y; } else N.push({ t: n.t, top: n.y, last: n.y }); }
  const rows = []; let i = 0, head = [];
  N.forEach((n, k) => {
    const y = (n.top + n.last) / 2; let best = i, bd = Infinity;
    // pehli row se pehle ka text pichhle panne se jaari ho sakta hai
    const starts = k === 0 ? text.map((_, s) => s).filter(s => s === 0 || text[s - 1].y - text[s].y > step * 1.08) : [i];
    let from = i;
    for (const s of starts) for (let j = s; j < text.length; j++) { const last = j === text.length - 1 || text[j].y - text[j + 1].y > step * 1.08, d = Math.abs((text[s].y + text[j].y) / 2 - y) + (last ? 0 : step * 0.4); if (d < bd - 0.01) { bd = d; best = j; from = s; } }
    if (k === 0) head = text.slice(0, from);
    if (k === N.length - 1) best = text.length - 1;
    rows.push({ name: n.t.trim(), text: text.slice(from, best + 1).map(t => t.t).join(' ') }); i = best + 1;
  });
  if (!N.length) head = text;
  return { head: head.map(t => t.t).join(' '), rows };
}

function section(pages, join) {
  const m = pages[0].all.map(l => l.text.match(HEAD)).find(Boolean);
  const sec = { lang: 'hi', format: 'meghdoot', pages: [pages[0].n, pages[pages.length - 1].n], issues: [], fatal: [], header: '', bulletinNo: null, date: m[2], district: m[1].trim(), obsSummary: '', fruit: '', animal: '', cloudUnit: 'unknown' };
  sec.forecast = forecast(pages[0], m[2], sec); sec.from = sec.forecast[0]?.date; sec.to = sec.forecast[sec.forecast.length - 1]?.date;
  const buf = {}, tab = Object.fromEntries(TABLES.map(k => [k, { parts: [], rows: [] }])); let state = null;
  for (const p of pages) {
    const part = {};
    for (const l of p.all) {
      if (!l.text || NOISE.test(l.text)) continue;
      const f = flat(l.text), h = HEADS.find(([, t]) => f.startsWith(t)) || (/विशिष्टसलाह:$/.test(f) ? ['otherRows'] : null);
      if (h && !(TABLES.includes(h[0]) && !f.endsWith(':'))) { state = h[0]; continue; }
      if (!state) continue;
      if (!TABLES.includes(state)) (buf[state] ||= []).push(l.text);
      else if (!/विशिष्टसलाह$/.test(f)) { if (!part[state]) tab[state].parts.push(part[state] = []); part[state].push(l); }
    }
  }
  for (const t of Object.values(tab)) {
    // salah wala column kahan se shuru hota hai: chaudi lines sabse zyada jahan se shuru hoti hain
    const n = {}; for (const l of t.parts.flat()) { const x = Math.min(...l.raw.items.map(i => i.x)), e = Math.max(...l.raw.items.map(i => i.x + i.w)); if (e - x > 250) n[Math.round(x)] = (n[Math.round(x)] || 0) + 1; }
    const splitX = +(Object.entries(n).sort((a, b) => b[1] - a[1] || b[0] - a[0])[0]?.[0] ?? 0);
    for (const part of t.parts) {
      const r = tableRows(part, splitX, join);
      if (r.head) { if (t.rows.length) t.rows[t.rows.length - 1].text += ' ' + r.head; else t.rows.push({ name: '', text: r.head }); }
      t.rows.push(...r.rows);
    }
  }
  const g = k => tidy((buf[k] || []).join(' '));
  for (const k of ['forecastSummary', 'general', 'message']) sec[k] = g(k);
  sec.warning = g('warning') || g('topWarning'); sec.agromet = g('agromet') || g('topImpact');
  sec.crops = [...tab.crops.rows, ...tab.fruitCrops.rows].map(r => ({ crop: r.name, stage: '', activities: tidy(r.text), weather: '' }));
  sec.animal = tidy([...tab.animalRows.rows, ...tab.otherRows.rows].map(r => (r.name ? r.name + ': ' : '') + r.text).join(' '));
  return sec;
}
module.exports = { isStart, section };
