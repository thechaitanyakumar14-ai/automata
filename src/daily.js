'use strict';
// "Daily Weather Data of June-2026": mahine ka roz ka mausam (Data Centre, Raipur). Ek line = ek din. Isme bulletin number, zila ya salah nahi hoti.
// Table: weather_observation (sab 10 column) ya weather_forecast (vapour pressure, evaporation, sunshine ke column us table mein nahi hain).
const cfg = require('../config');
const TITLE = /Daily\s+Weather\s+Data\s+(?:of|for)?\s*:?\s*([A-Za-z]{3,9})\.?\s*[-–,' ]\s*(\d{4})/i;
const MON = ['jan', 'feb', 'mar', 'apr', 'may', 'jun', 'jul', 'aug', 'sep', 'oct', 'nov', 'dec'];
const COLS = [   // [column, header, sabse kam, sabse zyada]
  ['max_temperature', /^(MAXT|MAX\.?T(EMP)?|TMAX)\b/, -5, 55], ['min_temperature', /^(MINT|MIN\.?T(EMP)?|TMIN)\b/, -10, 45], ['rainfall', /^(RF|RAIN(FALL)?)\b/, 0, 700],
  ['relative_humidity_2', /^RH\s*-?\s*(II|2)\b/, 0, 100], ['relative_humidity_1', /^RH\s*-?\s*(I|1)\b/, 0, 100], ['vapour_pressure_2', /^VP\s*-?\s*(II|2)\b/, 0, 50], ['vapour_pressure_1', /^VP\s*-?\s*(I|1)\b/, 0, 50],
  ['wind_speed', /^WS/, 0, 200], ['evaporation', /^(EP|EVP|EVAP)/, 0, 40], ['sunshine_hours', /^(SS|BSS)/, 0, 14],
];
const FIELDS = ['max_temperature', 'min_temperature', 'rainfall', 'relative_humidity_1', 'relative_humidity_2', 'vapour_pressure_1', 'vapour_pressure_2', 'wind_speed', 'evaporation', 'sunshine_hours'];
const TABLES = {
  weather_observation: { fields: FIELDS, date: 'observation_date', issue: 'observation_issue_date' },
  weather_forecast: { fields: ['max_temperature', 'min_temperature', 'rainfall', 'relative_humidity_1', 'relative_humidity_2', 'wind_speed'], date: 'forecast_date', issue: 'forecast_issue_date' },
};
const p2 = n => String(n).padStart(2, '0');
const month = s => MON.indexOf(s.slice(0, 3).toLowerCase()) + 1;
const textOf = p => (p.all || p.lines).map(l => l.text).join('\n');
const clean = s => s.trim().toUpperCase().replace(/^(RH|VP)\s*([I1L|!]{1,2})(?![A-Z])/, (_, a, b) => `${a} ${'I'.repeat(b.length)}`);
const matches = doc => doc.pages.some(p => TITLE.test(textOf(p)));

function parse(doc) {
  const errors = [], warnings = [], days = [], foot = {}; let cols = null;
  const scan = doc.scan, doubts = [];
  if (scan && !matches(doc)) {       // photo mein upar ki line saaf na ho to mahina date wale column se
    const n = {}; for (const c of scan.cells) { const m = c.text.match(/^\d{1,2}\W+([A-Za-z]{3,9})\W+(\d{4})$/); if (m && month(m[1])) { const k = `${m[1]}-${m[2]}`; n[k] = (n[k] || 0) + 1; } }
    const top = Object.entries(n).sort((a, b) => b[1] - a[1])[0]; if (top?.[1] > 14) scan.lines.push({ text: `Daily Weather Data of ${top[0]}` });
  }
  const titles = [...new Set(doc.pages.map(p => textOf(p).match(TITLE)).filter(Boolean).map(m => `${m[2]}-${p2(month(m[1]))}`))];
  if (titles.length !== 1 || /-00$/.test(titles[0])) return { errors: [`PDF mein ek hi mahina hona chahiye, mila: ${titles.join(', ')}`], warnings, days, header: '' };
  const ym = titles[0], [y, m] = ym.split('-').map(Number), last = new Date(Date.UTC(y, m, 0)).getUTCDate();
  for (const p of doc.pages) {
    const rows = []; let r0 = -1;
    for (const c of [...p.cells].filter(c => c.text.trim()).sort((a, b) => b.y1 - a.y1)) {
      const r = rows.find(r => Math.abs(r.y - (c.y0 + c.y1) / 2) < 5); if (r) r.cells.push(c); else rows.push({ y: (c.y0 + c.y1) / 2, cells: [c] });
    }
    for (const r of rows) {
      r0++;
      const cells = r.cells.sort((a, b) => a.x0 - b.x0), first = cells[0].text.trim().replace(scan ? /^[^A-Za-z0-9]+|[^A-Za-z0-9]+$/g : /^$/, '');
      if (/^DATE$/i.test(first)) {
        cols = cells.slice(1).map(c => ({ mid: (c.x0 + c.x1) / 2, text: c.text.trim(), def: COLS.find(d => d[1].test(clean(c.text))) }));
        // photo mein "VP II" kabhi "VP I" padha jata hai. Column ka kram hamesha yahi hai, isliye I / II kram se tay hota hai.
        // Kisi column ka naam hi alag nikle, ya II pehle aur I baad mein ho, to kram par bharosa nahi: neeche error
        const kind = f => f?.replace(/_[12]$/, ''), no = c => c.def[0].slice(-1);
        const pairOk = [3, 5].every(i => !(cols[i]?.def && cols[i + 1]?.def && no(cols[i]) === '2' && no(cols[i + 1]) === '1'));
        if (scan && cols.length === FIELDS.length && pairOk && cols.filter(c => c.def).length >= 7 && cols.every((c, i) => !c.def || kind(c.def[0]) === kind(FIELDS[i]))) cols.forEach((c, i) => { c.def = COLS.find(d => d[0] === FIELDS[i]); });
        for (const c of cols) if (!c.def) warnings.push(`Column "${c.text}" pehchana nahi gaya, iska data nahi jayega`);
        for (const f of FIELDS) { const n = cols.filter(c => c.def?.[0] === f).length; if (n !== 1) warnings.push(`Column ${f} ${n ? 'do baar hai, pehla liya gaya' : 'PDF mein nahi mila, khali rahega'}`); if (n > 1) { const [, ...more] = cols.filter(c => c.def?.[0] === f); for (const c of more) c.def = null; } }
        continue;
      }
      if (!cols) continue;
      const at = c => cells.slice(1).find(x => x.x0 < c.mid && x.x1 > c.mid)?.text.trim() ?? '';
      if (/^(mean|total|average|avg)/i.test(first)) { for (const c of cols) if (c.def && /^-?\d+(\.\d+)?$/.test(at(c))) foot[c.def[0]] = [/^total/i.test(first) ? 'Total' : 'Mean', at(c), scan && (!at(c).includes('.') || scan.doubts.some(x => x.row === r0 && cols[x.col - 1] === c))]; continue; }
      const want = days.length && +days[days.length - 1].date.slice(8) + 1 || 1;       // pichhli line ke baad ka din
      const d = first.replace(/\s+/g, '').match(/^(\d{1,2})[-./]?([A-Za-z]{3,9}|\d{1,2})[-./,]?(\d{4}|\d{2})$/);
      if (!d && !(scan && want === r0 && want <= last)) { warnings.push(`Table ki line "${first}" ki date padhi nahi gayi, yeh line nahi jayegi`); continue; }
      let date = !d ? '' : `${d[3].length === 2 ? '20' + d[3] : d[3]}-${p2(/\d/.test(d[2]) ? d[2] : month(d[2]))}-${p2(d[1])}`;
      // "16-March-2025" 15-March-2026 ke theek baad: din aur mahina sahi, sirf saal galat likha hai
      const right = `${ym}-${p2(want)}`;
      if (date !== right && want === r0 && want <= last && (!d || date.slice(5) === right.slice(5) || scan && date.slice(8) !== right.slice(8))) { warnings.push(`Date "${first}" ko ${right} maana gaya (upar-neeche ki dates ke kram se)`); date = right; }
      const row = Object.fromEntries([['date', date], ...FIELDS.map(f => [f, null])]);
      if (date.slice(0, 7) !== ym || +date.slice(8) < 1 || +date.slice(8) > last) { warnings.push(`Date "${first}" ${ym} mahine ki nahi hai, yeh line nahi jayegi`); continue; }
      if (days.some(x => x.date === date)) { warnings.push(`Date ${date} do baar hai, pehli line li gayi`); continue; }
      for (const c of cols.filter(c => c.def)) {
        const [f, , lo, hi] = c.def; let v = at(c);
        if (/^\d+\.{2,}\d+$/.test(v)) { const w = v.replace(/\.+/, '.'); warnings.push(`${date}: ${f} PDF mein "${v}" chhapa hai, ${w} liya gaya`); v = w; }
        if (scan?.doubts.some(x => x.row === r0 && cols[x.col - 1] === c)) doubts.push({ date, field: f, value: v });
        if (/^-?\d+(\.\d+)?$/.test(v)) { row[f] = +v; if (+v < lo || +v > hi) { row[f] = null; warnings.push(`${date}: ${f} = ${v} sambhav nahi (${lo} se ${hi} hona chahiye), khali rahega`); } }
        else { row[f] = null; warnings.push(`${date}: ${f} ${v ? `ki value "${v}" padhi nahi gayi` : 'PDF mein khali hai'}, khali rahega`); }
      }
      if (row.max_temperature !== null && row.min_temperature !== null && row.min_temperature > row.max_temperature) warnings.push(`${date}: PDF jaanchein, min temperature (${row.min_temperature}) max (${row.max_temperature}) se zyada hai`);
      days.push(row);
    }
  }
  if (!cols) errors.push('Mausam ki table (DATE, MAXT, MINT ...) nahi mili');
  const missing = Array.from({ length: last }, (_, i) => `${ym}-${p2(i + 1)}`).filter(d => !days.some(x => x.date === d));
  if (cols && missing.length) warnings.push(`${missing.length} din PDF mein nahi hain: ${missing.join(', ')}`);
  // PDF ke apne Mean / Total se milaan
  const unread = [];
  for (const [f, [kind, printed, unclear]] of Object.entries(foot)) {
    const v = days.map(d => d[f]).filter(x => x !== null && x !== undefined); if (!v.length) continue;
    const sum = v.reduce((a, b) => a + b, 0), got = kind === 'Total' ? sum : sum / v.length, dec = (printed.split('.')[1] || '').length;
    const off = (got - +printed) * 10 ** dec;       // PDF mein kahin round kiya hai, kahin aage ke ank kaat diye hain (23.37 -> 23.3): dono theek
    if (off < -0.55 || off > 0.999) if (unclear) unread.push(`${f}: ${kind} ${got.toFixed(Math.max(dec, 1))} aata hai, PDF mein ${printed} jaisa dikhta hai`); else warnings.push(`${f}: roz ki values ka ${kind} ${got.toFixed(Math.max(dec, 1))} aata hai, PDF mein ${printed} chhapa hai. PDF jaanchein (roz ki values waisi hi li gayi)`);
  }
  if (unread.length) warnings.push(`Neeche ka Mean / Total nahi mila aur scan mein saaf bhi nahi hai, PDF se mila lein: ${unread.join('; ')}`);
  days.sort((a, b) => a.date < b.date ? -1 : 1);
  return { errors, warnings, doubts, scan: scan ? scan.n : null, days, month: ym, issue: new Date(Date.UTC(y, m, 1)).toISOString().slice(0, 10), header: doc.pages.map(p => textOf(p)).join(' ') };
}

// Pehle se maujood rows. Bulletin wali rows (advisory_main_id bhara hua) nahi chhedte.
async function plan(c, r, table) {
  const T = TABLES[table]; if (!T) throw new Error(`Table "${table}" sahi nahi. In mein se chunein: ${Object.keys(TABLES).join(', ')}`);
  const obs = table === 'weather_observation', dates = r.days.map(d => d.date), s = r.station;
  const [old] = obs
    ? await c.query('SELECT `id`, `observation_date` AS d, `observation_issue_date` AS i FROM `weather_observation` WHERE `station_id` = ? AND `advisory_main_id` IS NULL AND `observation_date` IN (?) ORDER BY `observation_issue_date` DESC, `id` DESC', [s.id, dates])
    : await c.query('SELECT `id`, `forecast_date` AS d, `forecast_issue_date` AS i FROM `weather_forecast` WHERE `station_id` = ? AND `advisory_main_id` IS NULL AND `forecast_date` IN (?) AND `forecast_issue_date` = ? AND `district_lg_code` <=> ? ORDER BY `id` DESC', [s.id, dates, r.issue, s.district_lg_code]);
  const st = []; let updated = 0, inserted = 0;
  const issue = old[0]?.i || r.issue;       // adhoora mahina pehle se ho to naye din bhi usi issue date par
  for (const d of r.days) {
    const own = old.find(o => o.d === d.date), v = T.fields.map(f => d[f]);
    if (own) { updated++; st.push([`UPDATE \`${table}\` SET ${T.fields.map(f => `\`${f}\` = ?`).join(', ')} WHERE \`id\` = ?`, [...v, own.id]]); continue; }
    inserted++;
    const o = { station_id: s.id, [T.issue]: issue, [T.date]: d.date, ...Object.fromEntries(T.fields.map((f, i) => [f, v[i]])), ...(!obs && { state_lg_code: s.state_lg_code ?? cfg.stateLgCode, district_lg_code: s.district_lg_code }) }, k = Object.keys(o);
    st.push([`INSERT INTO \`${table}\` (${k.map(x => `\`${x}\``).join(', ')}) VALUES (${k.map(() => '?').join(', ')})`, Object.values(o)]);
  }
  return { st, updated, inserted, issue, extra: old.length - updated };
}
async function save(c, r, table, dry) {
  if (r.errors.length) throw new Error(r.errors.join('\n'));
  if (!r.days.length) throw new Error('PDF mein koi din nahi mila');
  if (dry) return plan(c, r, table);
  await c.beginTransaction();
  try { const x = await plan(c, r, table); for (const [q, v] of x.st) await c.query(q, v); await c.commit(); return x; } catch (e) { await c.rollback(); throw e; }
}
module.exports = { matches, parse, save, TABLES };
