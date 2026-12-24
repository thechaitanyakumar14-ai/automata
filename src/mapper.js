'use strict';
// Structured PDF data + helper tables -> rows for the target tables.
const cfg = require('../config');

const key = s => String(s || '').toLowerCase().normalize('NFD').replace(/&/g, 'and').replace(/[^a-z0-9\u0900-\u0963]/g, '');
// Hindi spellings vary (दन्तेवाड़ा / दंतेवाड़ा, गेहूँ / गेहूं): drop nasals, nukta and vowel length
const hkey = s => key(s).replace(/[नणमञङ]्/g, '').replace(/[ंँ\u093c]/g, '').replace(/ी/g, 'ि').replace(/ू/g, 'ु');
const same = (a, b) => !!key(a) && (key(a) === key(b) || (/[\u0900-\u097f]/.test(a) && hkey(a) === hkey(b)));

// Number of typing mistakes between two names: a wrong, missing or extra letter, or two letters swapped (Daskhin / Dakshin)
function typos(a, b) {
  const d = Array.from({ length: a.length + 1 }, (_, i) => [i, ...Array(b.length).fill(0)]);
  for (let j = 1; j <= b.length; j++) d[0][j] = j;
  for (let i = 1; i <= a.length; i++) for (let j = 1; j <= b.length; j++) {
    d[i][j] = Math.min(d[i - 1][j] + 1, d[i][j - 1] + 1, d[i - 1][j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1));
    if (i > 1 && j > 1 && a[i - 1] === b[j - 2] && a[i - 2] === b[j - 1]) d[i][j] = Math.min(d[i][j], d[i - 2][j - 2] + 1);
  }
  return d[a.length][b.length];
}
function findDistrict(name, L) {
  const st = L.states.find(s => s.state_lg_code === cfg.stateLgCode);
  const inState = new Set(L.districts.filter(d => d.state_id === st?.state_id).map(d => d.district_id));
  const ids = new Set([...L.districts, ...L.districtNames].filter(d => same(name, d.name)).map(d => d.district_id));
  const codes = [...new Set(L.districts.filter(d => d.state_id === st?.state_id && d.district_lg_code && ids.has(d.district_id)).map(d => d.district_lg_code))];
  if (codes.length) return codes.length === 1 ? codes[0] : null;
  // PDF mein chhota naam: "कांकेर" = "उत्तर बस्तर कांकेर", "बलौदा बाजार" = "बलौदाबाजार-भाटापारा"
  const h = hkey(name); if (h.length < 4) return null;
  const part = new Set([...L.districts, ...L.districtNames].filter(d => inState.has(d.district_id) && (hkey(d.name).startsWith(h) || hkey(d.name).endsWith(h))).map(d => d.district_id));
  // Typing mistake in the PDF: 1 allowed, 2 in a long name. Compared with the full name and its last word (Dantewara). Closest wins; a tie is no match.
  if (!part.size && h.length >= 6) {
    let best = h.length >= 14 ? 2 : 1;
    for (const d of [...L.districts, ...L.districtNames]) if (inState.has(d.district_id)) {
      const n = Math.min(...[d.name, String(d.name).trim().split(/\s+/).pop()].map(hkey).filter(x => x.length >= 6).map(x => typos(x, h)));
      if (n < best) { best = n; part.clear(); }
      if (n === best) part.add(d.district_id);
    }
  }
  const near = [...new Set(L.districts.filter(d => part.has(d.district_id) && d.district_lg_code).map(d => d.district_lg_code))];
  if (near.length === 1) return near[0];
  // "Dakshin_Bastar_Bijapur": "Dakshin Bastar" sirf Dantewada ke naam ka hissa hai, yahan galti se juda hai -> "Bijapur"
  const rest = !near.length && String(name).replace(/_/g, ' ').trim().match(/^\S+\s+(?:bastar|बस्तर)\s+(\S.*)$/i);
  return rest ? findDistrict(rest[1], L) : null;
}
function findStation(sec, L) {
  const hay = key(sec.header), hi = L.stations.filter(s => s.is_active && hkey(s.station_name_h).length > 12 && hkey(sec.header).includes(hkey(s.station_name_h)));
  if (hi.length === 1) return hi[0];
  const s = L.stations.filter(s => s.is_active).map(s => {
    const w = s.station_name.split(/[^A-Za-z]+/).filter(x => x.length > 2).map(key);
    return { s, score: w.length ? w.filter(x => hay.includes(x)).length / w.length : 0 };
  }).sort((a, b) => b.score - a.score);
  return s[0] && s[0].score >= 0.8 && (!s[1] || s[0].score > s[1].score) ? s[0].s : null;
}
function findCrop(name, L) {           // -> [{crop_id, cat_id}] or []
  name = String(name || '').replace(/(\S)\s*फसल$/, '$1');
  for (const [a, v] of Object.entries({ ...CROPS, ...cfg.cropAlias })) if (same(a, name)) {
    if (v.crop) { const c = L.crops.find(c => c.crop_id === v.crop); return c ? [{ crop_id: c.crop_id, cat_id: c.crop_group_id }] : []; }
    return v.groups.map(g => ({ crop_id: null, cat_id: g }));
  }
  let ids = L.crops.filter(c => same(name, c.name)).map(c => c.crop_id);
  if (!ids.length) ids = L.cropNames.filter(c => same(name, c.name)).map(c => c.crop_id);
  const hit = L.crops.filter(c => ids.includes(c.crop_id));
  if (hit.length) return hit.map(c => ({ crop_id: c.crop_id, cat_id: c.crop_group_id }));
  // "Rabi Maize" m_crop mein alag se nahi hai: mausam hata kar "Maize". ("Kharif Maize" upar hi mil jata hai)
  const plain = name.replace(/^(rabi|kharif|summer|zaid|रबी|खरीफ|जायद|ज़ायद|ग्रीष्मकालीन)\s+(?=\S)/i, '');
  if (plain !== name) return findCrop(plain, L);
  const g = [...L.groups, ...L.groupNames].find(g => same(name, g.name) || same(String(name).replace(/\s*(crops?|फसल\S*)$/i, ''), g.name));
  if (g) return [{ crop_id: null, cat_id: g.crop_group_id, group: true }];
  return GROUP_WORDS.filter(([id, re]) => re.test(name) && L.groups.some(g => g.crop_group_id === id)).map(([id]) => ({ crop_id: null, cat_id: id }));
}
// चना m_crop mein do baar hai (18 Gram, 1148 Chickpea): English PDF ki tarah 1148
// "Rabi Crops" ki row mein zyadatar gehu ki salah hai aur m_crop / m_crop_group mein yeh naam nahi: Cereal (3)
const CROPS = { चना: { crop: 1148 }, 'Rabi Crops': { groups: [3] }, 'रबी फसलें': { groups: [3] } };
// "Pulses & Oilseeds Crops", "दलहन एंव तिलहन फसलें" jaise samuh ke naam, kisi bhi spelling mein
const GROUP_WORDS = [[4, /oil\s*seeds?|तिलहन/i], [5, /pulses?|दलहन/i], [10, /millets?|लघु\s*धान्य/i]];
const STAGES = { tillering: 3, 'टिलरिंग': 3, 'कंसा': 3, tasseling: 4, silking: 4, 'सिल्किंग': 4, podding: 5, 'फलन': 5, 'नर मंजरी': 4, 'पुष्पन': 4, 'पकने की': 7, 'परिपक्व': 7 };
function findStage(text, L) {
  const parts = String(text || '').split(/[/,]| and | एवं | और |stages?|अवस्था/i).map(s => s.replace(/stages?|अवस्था/gi, '').trim()).filter(Boolean);
  const ids = parts.map(p => {
    for (const [a, id] of Object.entries({ ...STAGES, ...cfg.stageAlias })) if (same(a, p)) return id;
    const k = key(p), h = hkey(p);
    const s = L.stages.find(s => same(p, s.stage_name) || same(p, s.stage_name_h)) ||
      L.stages.find(s => key(s.stage_name).startsWith(k) || hkey(s.stage_name_h).startsWith(h));
    return s ? s.id : null;
  }).filter(Boolean);
  return ids.length ? (cfg.stagePick === 'last' ? ids[ids.length - 1] : ids[0]) : null;
}

// summary mein table ke kitne min/max hain
function summaryFit(s) {
  const has = n => new RegExp(`(^|[^\\d.])${String(n).replace('.', '\\.')}(\\.0)?(?![\\d]|\\.\\d)`).test(s.forecastSummary || '');
  let n = 0;
  for (const k of ['cloud', 'wind', 'tmax', 'tmin']) { const v = s.forecast.map(f => f[k]).filter(x => x !== undefined); if (v.length) n += has(Math.min(...v)) + has(Math.max(...v)); }
  return n;
}

const addDay = (d, n) => { const t = new Date(d + 'T00:00:00Z'); t.setUTCDate(t.getUTCDate() + n); return t.toISOString().slice(0, 10); };
// Bulletin date printed differently on some pages (29/05/2025 and 09/05/2025). The right one is the last observation day and the day
// before the forecast starts. Used only when every page agrees on both of those and exactly one printed date fits. Otherwise mapToRows reports the error.
function fixBulletinDate(S, warnings) {
  const one = f => { const u = [...new Set(S.map(f).filter(Boolean))]; return u.length === 1 ? u[0] : null; };
  const dates = [...new Set(S.map(s => s.date).filter(Boolean))], from = one(s => s.from), obsTo = one(s => s.obsRange?.to);
  if (!from || !obsTo || addDay(from, -1) !== obsTo) return S;
  if (dates.length === 1 && dates[0] !== obsTo && dates[0].slice(8) === obsTo.slice(8)) {      // 14/01/2025 for 14/02/2025: only the month (or year) is old
    warnings.push(`Bulletin ki date ${dates[0]} PDF mein galat mahine ki chhapi hai; ${obsTo} li gayi, kyunki observation ${obsTo} tak aur forecast ${from} se hai`);
    return S.map(s => ({ ...s, date: obsTo, printedDate: dates[0] }));
  }
  if (dates.length === 1 && dates[0] !== obsTo) warnings.push(`Bulletin ki date ${dates[0]} hai, par observation ${obsTo} tak aur forecast ${from} se hai. PDF mein date jaanchein`);
  if (dates.length < 2 || !dates.includes(obsTo)) return S;
  const bad = S.filter(s => s.date !== obsTo);
  warnings.push(`Bulletin ki date ${[...new Set(bad.map(s => s.date || 'khali'))].join(', ')} PDF mein galat chhapi hai (page ${bad.map(s => s.pages[0]).join(', ')}); ${obsTo} li gayi, kyunki observation ${obsTo} tak aur forecast ${from} se hai`);
  return S.map(s => s.date === obsTo ? s : { ...s, date: obsTo });
}

// Some pages still carry the forecast dates of an older bulletin (heading 23-27 July, bulletin of 25 July, other pages 26-30 July).
// The forecast starts the day after the bulletin date, so those dates are used, but only when the
// wrongly dated table holds the same forecast as a correctly dated page of that district. Otherwise nothing is changed and mapToRows reports the error.
function fixForecastDates(sections, L, warnings) {
  const day = addDay;
  const S = sections, ranges = new Set(S.filter(s => s.from && s.to).map(s => s.from + s.to)), date = S[0]?.date;
  if (ranges.size < 2 || !date || S.some(s => s.date !== date)) return S;
  const ok = s => s.from === day(date, 1) && s.forecast.length > 0 && s.to === day(s.from, s.forecast.length - 1);
  const good = S.filter(ok), bad = S.filter(s => !ok(s));
  if (!good.length) return S;
  const alike = (a, b) => {
    if (a.forecast.length !== b.forecast.length) return false;
    let n = 0, eq = 0;
    a.forecast.forEach((f, i) => { for (const k of ['rainfall', 'tmax', 'tmin', 'cloud', 'rh1', 'rh2', 'wind', 'dir']) { n++; if (f[k] !== undefined && f[k] === b.forecast[i][k]) eq++; } });
    return eq / n >= 0.8;
  };
  for (const b of bad) { const c = findDistrict(b.district, L); if (!c || !good.some(g => findDistrict(g.district, L) === c && alike(b, g))) return S; }
  const { from, to } = good[0];
  warnings.push(`Forecast ki date ${[...new Set(bad.map(b => `${b.from} se ${b.to}`))].join(', ')} PDF mein galat chhapi hai (page ${bad.map(b => b.pages[0]).join(', ')}); bulletin ki date ${date} ke hisaab se ${from} se ${to} li gayi`);
  return S.map(s => ok(s) ? s : { ...s, from, to, forecast: s.forecast.map((f, i) => ({ ...f, date: day(from, i) })) });
}

function mapToRows(pdf, L, opt = {}) {
  const errors = [], warnings = [...pdf.issues.filter(x => !/supported nahi/.test(x))];
  errors.push(...pdf.issues.filter(x => /supported nahi/.test(x)));
  const S = fixForecastDates(fixBulletinDate(pdf.sections, warnings), L, warnings), first = S[0];
  const uniq = f => [...new Set(S.map(f).filter(v => v !== null && v !== undefined))];
  for (const [n, f] of [['bulletin number', s => s.bulletinNo], ['date', s => s.date], ['forecast start date', s => s.from], ['forecast end date', s => s.to]]) {
    const u = uniq(f);
    if (!u.length) errors.push(`PDF mein ${n} nahi mila`); else if (u.length > 1) errors.push(`PDF ke andar ${n} alag-alag hai: ${u.join(', ')}`);
  }
  const detected = findStation(first, L);
  const station = opt.stationId ? L.stations.find(s => s.id === +opt.stationId) : detected;
  if (!station) errors.push('Station pehchana nahi gaya. Station chunein (ya weather_station mein jodein).');

  for (const s of S) for (const f of s.fatal || []) errors.push(`${s.district}: ${f}`);
  const oneLang = !S.some(s => s.lang === 'en') ? 'Hindi' : !S.some(s => s.lang === 'hi') ? 'English' : null;
  if (oneLang) warnings.push(`Yeh PDF sirf ${oneLang} mein hai, isliye ${oneLang === 'Hindi' ? 'English' : 'Hindi'} rows nahi banengi`);

  // pair English and Hindi sections of the same district
  const D = new Map();
  for (const s of S) {
    const code = findDistrict(s.district, L);
    if (!code) { errors.push(`District "${s.district || '?'}" (page ${s.pages[0]}) m_district mein nahi mila`); continue; }
    if (!D.has(code)) D.set(code, { code });
    const d = D.get(code);
    const prev = d[s.lang], lang = s.lang === 'hi' ? 'Hindi' : 'English';
    if (!prev) { d[s.lang] = s; continue; }
    // wahi forecast do baar chhapa hai: ek rakhein. Forecast alag ho to shayad zile ka naam galat hai, wahan rukna zaroori hai.
    if (JSON.stringify(prev.forecast) !== JSON.stringify(s.forecast)) { errors.push(`District "${s.district}" ka ${lang} section do baar hai (page ${prev.pages[0]} aur ${s.pages[0]}) aur forecast alag hai. PDF mein zile ka naam jaanchein.`); continue; }
    const keep = summaryFit(s) >= summaryFit(prev) ? s : prev;
    d[s.lang] = keep;
    warnings.push(`PDF mein "${s.district}" ka ${lang} section do baar chhapa hai (page ${prev.pages[0]} aur ${s.pages[0]}); page ${keep.pages[0]} wala liya gaya`);
  }

  const bulletin = { station_id: station?.id ?? null, station_name: station?.station_name, bulletin_no: first.bulletinNo, advisory_date: first.date, from_date: first.from, to_date: first.to, ...(first.printedDate && { printed_date: first.printedDate }) };
  const details = [], forecast = [], summaries = [], dt = cfg.advisoryType;
  const missing = new Map(), seenW = new Set(), warnOnce = w => { if (!seenW.has(w)) { seenW.add(w); warnings.push(w); } };

  for (const d of D.values()) {
    const { en, hi } = d, main = en || hi;
    d.name = (en || hi).district;
    if (!oneLang && (!en || !hi)) warnOnce(`${d.name}: ${en ? 'Hindi' : 'English'} section PDF mein nahi hai`);
    const add = (type, cat, crop, stage, e, h) => { if (e || h) details.push({ district: d.name, district_lg_code: d.code, advisory_type_id: type, cat_id: cat, crop_id: crop, crop_stage_id: stage, en: e || null, hi: h || null }); };
    const pick = k => [en?.[k], hi?.[k]];
    const need = { general: 'General Advisory', message: 'Message Advisory', warning: 'Weather Warning Impact', agromet: 'Agromet Advisory', fruit: 'Fruit & vegetable', animal: 'Animal husbandry' };
    for (const [k, label] of Object.entries(need)) for (const s of [en, hi]) if (s && !s[k] && !(s.format === 'mausamcg' && ['message', 'warning', 'agromet'].includes(k))) { const m = `${label} (${s.lang === 'hi' ? 'Hindi' : 'English'})`; if (!missing.has(m)) missing.set(m, []); missing.get(m).push(s.district); }
    for (const k of ['general', 'message', 'warning', 'agromet']) add(dt[k], null, null, null, ...pick(k));

    // crops: match rows by crop, then by position
    const eC = en?.crops || [], hC = [...(hi?.crops || [])];
    if (!eC.length && !hC.length) warnOnce(`${d.name}: crop table nahi mili`);
    const hMap = hC.map(c => findCrop(c.crop, L)), used = new Set();
    const rows = eC.map((e, i) => {
      let ids = findCrop(e.crop, L);
      let j = hMap.findIndex((h, x) => !used.has(x) && h.some(a => ids.some(b => a.crop_id === b.crop_id && a.cat_id === b.cat_id)));
      if (j < 0 && eC.length === hC.length && !used.has(i) && (!hMap[i].length || !ids.length)) { j = i; if (!ids.length) ids = hMap[i]; }
      if (j >= 0) used.add(j);
      return { e, h: j >= 0 ? hC[j] : null, ids };
    });
    hC.forEach((h, j) => { if (!used.has(j)) { rows.push({ e: null, h, ids: hMap[j] }); if (en) warnOnce(`${d.name}: "${h.crop}" sirf Hindi mein mila`); } });
    for (const r of rows) {
      const nm = (r.e || r.h).crop;
      if (r.e && hi && !r.h) warnOnce(`${d.name}: "${nm}" ka Hindi text nahi mila`);
      // ek bhasha ka text doosri se bahut chhota: shayad PDF ka kuch hissa padhne se chhoot gaya
      if (r.e && r.h) for (const [k, t] of [['activities', 'salah'], ['weather', 'mausam wali salah']]) {
        const a = r.e[k].length, b = r.h[k].length;
        if (Math.max(a, b) > 80 && Math.min(a, b) < Math.max(a, b) * 0.45) warnOnce(`${d.name}: "${nm}" ki ${t} English (${a} akshar) aur Hindi (${b} akshar) mein bahut alag lambai ki hai, PDF se mila lein`);
      }
      if (!r.ids.length) { const m = `Crop "${nm}" m_crop mein nahi mila. config.js ke cropAlias mein jodein.`; if (!errors.includes(m)) errors.push(m); continue; }
      let ids = r.ids;
      if (ids.length > 1 && ids.every(x => x.crop_id)) { warnOnce(`Crop "${nm}" ki kai IDs hain (${ids.map(x => x.crop_id).join(', ')}); ${ids[0].crop_id} li gayi`); ids = ids.slice(0, 1); }
      const stage = findStage(r.e?.stage, L) || findStage(r.h?.stage, L);
      if (!stage && (r.e || r.h).stage) warnOnce(`Crop "${nm}" ki stage "${(r.e || r.h).stage}" match nahi hui (khali rahegi)`);
      for (const x of ids) {
        add(dt.activities, x.cat_id, x.crop_id, stage, r.e?.activities, r.h?.activities);
        add(dt.weather, x.cat_id, x.crop_id, stage, r.e?.weather, r.h?.weather);
      }
    }
    add(dt.other, cfg.fruitGroupId, null, null, ...pick('fruit'));
    add(dt.other, cfg.animalGroupId, null, null, ...pick('animal'));

    // forecast: English table, Hindi only when English is missing
    const F = main.forecast.length ? main : hi || main;
    warnings.push(...F.issues.map(x => `${d.name}: ${x}`));
    if (!F.forecast.length) errors.push(`${d.name}: forecast table nahi mili`);
    if (F.forecast.length && F.to && F.forecast[F.forecast.length - 1].date !== F.to) warnings.push(`${d.name}: forecast ke din date range se match nahi karte`);
    if (en && hi && hi.forecast.length === F.forecast.length) {
      const diff = [], filled = [];
      F.forecast = F.forecast.map(a => ({ ...a }));
      F.forecast.forEach((a, i) => { const b = hi.forecast[i];
        for (const k of ['rainfall', 'tmax', 'tmin', 'cloud', 'rh1', 'rh2', 'wind', 'dir']) if (a[k] === undefined && b[k] !== undefined) { a[k] = b[k]; filled.push(`Day ${i + 1} ${k} = ${b[k]}`); }
        for (const [k, n] of [['rainfall', 'rainfall'], ['tmax', 'max temp'], ['tmin', 'min temp'], ['cloud', 'cloud'], ['rh1', 'RH1'], ['rh2', 'RH2'], ['wind', 'wind'], ['dir', 'wind direction']]) if (a[k] !== b[k]) diff.push(`Day ${i + 1} ${n}: ${a[k] ?? '-'} / ${b[k] ?? '-'}`); });
      if (filled.length) warnings.push(`${d.name}: English mein value kharab thi, Hindi table se li gayi (${filled.join('; ')})`);
      if (diff.length) warnings.push(`${d.name}: English / Hindi forecast alag hai, English liya gaya (${diff.join('; ')})`);
    }
    for (const f of F.forecast) {
      let cloud = f.cloud ?? null;
      if (cloud !== null && F.cloudUnit === 'percent' && cfg.cloudUnit === 'okta') cloud = Math.round(cloud / 12.5);
      if (cloud !== null && F.cloudUnit === 'okta' && cfg.cloudUnit === 'percent') cloud = cloud * 12.5;
      forecast.push({ district: d.name, district_lg_code: d.code, forecast_date: f.date, rainfall: f.rainfall ?? null, max_temperature: f.tmax ?? null, min_temperature: f.tmin ?? null, cloud_amount: cloud, relative_humidity_1: f.rh1 ?? null, relative_humidity_2: f.rh2 ?? null, wind_speed: f.wind ?? null, wind_direction: f.dir ?? null });
    }
    summaries.push({ district: d.name, district_lg_code: d.code, en: en?.forecastSummary || null, hi: hi?.forecastSummary || null });
    if (en?.forecastSummary) {
      const others = [...D.values()].filter(o => o !== d && o.en && key(en.forecastSummary).includes(key(o.en.district + ' district')) && !key(en.district).includes(key(o.en.district)));
      if (others.length) warnings.push(`${d.name}: PDF ki English summary mein "${others[0].en.district}" likha hai (text waisa hi rakha gaya)`);
    }
  }
  for (const [m, ds] of missing) warnings.push(`${m} PDF mein nahi hai, khali rahega: ${ds.length === D.size ? 'sabhi zile' : ds.join(', ')}`);
  const en = S.find(s => s.lang === 'en' && s.obsSummary), hi = S.find(s => s.lang === 'hi' && s.obsSummary);
  const observation = { en: en?.obsSummary || null, hi: hi?.obsSummary || null };
  const o = (S.find(s => s.lang === 'en' && s.obsRange) || S.find(s => s.obsRange))?.obsRange;
  // PDF mein sirf range hai: is avadhi ka sabse zyada max temp / subah humidity / wind, sabse kam min temp / dopahar humidity
  const lo = k => o[k]?.[0] ?? null, up = k => o[k]?.[1] ?? null;
  const obs = o && o.from && o.to ? { from_date: o.from, to_date: o.to, row: { observation_date: o.to, max_temperature: up('tmax'), min_temperature: lo('tmin'),
    rainfall: lo('rainfall'), relative_humidity_1: up('rh1'), relative_humidity_2: lo('rh2'), wind_speed: up('wind'), ...(o.evaporation != null ? { evaporation: o.evaporation } : {}) } } : null;
  if (!o) warnings.push('Pichhle hafte ki observation table nahi mili');
  else if (!obs) warnings.push('Observation ki from/to date nahi mili, weather_observation mein row nahi jayegi');
  return { detected: detected && { id: detected.id, name: detected.station_name }, bulletin, details, forecast, summaries, observation, obs, errors, warnings, pageCount: pdf.pageCount,
    counts: { imd_advisory_main: 1, imd_advisory_detail: details.reduce((n, d) => n + !!d.en + !!d.hi, 0), weather_forecast: forecast.length, weather_forecast_summary: summaries.length, weather_observation_summary: observation.en || observation.hi ? 1 : 0, weather_observation: obs ? 1 : 0 } };
}
module.exports = { mapToRows, findStation, findCrop, findDistrict, findStage };
