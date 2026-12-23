'use strict';
// Structured PDF data + helper tables -> rows for the target tables.
const cfg = require('../config');

const key = s => String(s || '').toLowerCase().normalize('NFD').replace(/&/g, 'and').replace(/[^a-z0-9\u0900-\u0963]/g, '');
// Hindi spellings vary (दन्तेवाड़ा / दंतेवाड़ा, गेहूँ / गेहूं): drop nasals, nukta and vowel length
const hkey = s => key(s).replace(/[नणमञङ]्/g, '').replace(/[ंँ\u093c]/g, '').replace(/ी/g, 'ि').replace(/ू/g, 'ु');
const same = (a, b) => !!key(a) && (key(a) === key(b) || (/[\u0900-\u097f]/.test(a) && hkey(a) === hkey(b)));

// at most one letter different (राजनांदगांव / राजनंदगांव)
function oneOff(a, b) {
  if (Math.abs(a.length - b.length) > 1) return false;
  let i = 0; while (i < a.length && a[i] === b[i]) i++;
  let j = 0; while (j < Math.min(a.length, b.length) - i && a[a.length - 1 - j] === b[b.length - 1 - j]) j++;
  return Math.max(a.length, b.length) - i - j <= 1;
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
  if (!part.size && h.length >= 6) for (const d of [...L.districts, ...L.districtNames]) if (inState.has(d.district_id) && oneOff(hkey(d.name), h)) part.add(d.district_id);
  const near = [...new Set(L.districts.filter(d => part.has(d.district_id) && d.district_lg_code).map(d => d.district_lg_code))];
  return near.length === 1 ? near[0] : null;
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
  const g = [...L.groups, ...L.groupNames].find(g => same(name, g.name) || same(String(name).replace(/\s*(crops?|फसल\S*)$/i, ''), g.name));
  if (g) return [{ crop_id: null, cat_id: g.crop_group_id, group: true }];
  return GROUP_WORDS.filter(([id, re]) => re.test(name) && L.groups.some(g => g.crop_group_id === id)).map(([id]) => ({ crop_id: null, cat_id: id }));
}
// चना m_crop mein do baar hai (18 Gram, 1148 Chickpea): English PDF ki tarah 1148
const CROPS = { चना: { crop: 1148 } };
// "Pulses & Oilseeds Crops", "दलहन एंव तिलहन फसलें" jaise samuh ke naam, kisi bhi spelling mein
const GROUP_WORDS = [[4, /oil\s*seeds?|तिलहन/i], [5, /pulses?|दलहन/i], [10, /millets?|लघु\s*धान्य/i]];
const STAGES = { 'पकने की': 7, 'परिपक्व': 7 };
function findStage(text, L) {
  const parts = String(text || '').split(/[/,]| and | एवं /).map(s => s.replace(/stages?|अवस्था/gi, '').trim()).filter(Boolean);
  const ids = parts.map(p => {
    for (const [a, id] of Object.entries({ ...STAGES, ...cfg.stageAlias })) if (same(a, p)) return id;
    const k = key(p), h = hkey(p);
    const s = L.stages.find(s => same(p, s.stage_name) || same(p, s.stage_name_h)) ||
      L.stages.find(s => key(s.stage_name).startsWith(k) || hkey(s.stage_name_h).startsWith(h));
    return s ? s.id : null;
  }).filter(Boolean);
  return ids.length ? (cfg.stagePick === 'last' ? ids[ids.length - 1] : ids[0]) : null;
}

function mapToRows(pdf, L, opt = {}) {
  const errors = [], warnings = [...pdf.issues.filter(x => !/supported nahi/.test(x))];
  errors.push(...pdf.issues.filter(x => /supported nahi/.test(x)));
  const S = pdf.sections, first = S[0];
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
    if (d[s.lang]) errors.push(`District "${s.district}" ka ${s.lang === 'hi' ? 'Hindi' : 'English'} section do baar hai`); else d[s.lang] = s;
  }

  const bulletin = { station_id: station?.id ?? null, station_name: station?.station_name, bulletin_no: first.bulletinNo, advisory_date: first.date, from_date: first.from, to_date: first.to };
  const details = [], forecast = [], summaries = [], dt = cfg.advisoryType;
  const seenW = new Set(), warnOnce = w => { if (!seenW.has(w)) { seenW.add(w); warnings.push(w); } };

  for (const d of D.values()) {
    const { en, hi } = d, main = en || hi;
    d.name = (en || hi).district;
    if (!oneLang && (!en || !hi)) warnOnce(`${d.name}: ${en ? 'Hindi' : 'English'} section PDF mein nahi hai`);
    const add = (type, cat, crop, stage, e, h) => { if (e || h) details.push({ district: d.name, district_lg_code: d.code, advisory_type_id: type, cat_id: cat, crop_id: crop, crop_stage_id: stage, en: e || null, hi: h || null }); };
    const pick = k => [en?.[k], hi?.[k]];
    const need = { general: 'General Advisory', message: 'Message Advisory', warning: 'Weather Warning Impact', agromet: 'Agromet Advisory', fruit: 'Fruit & vegetable', animal: 'Animal husbandry' };
    for (const [k, label] of Object.entries(need)) for (const s of [en, hi]) if (s && !s[k] && !(s.format === 'mausamcg' && ['message', 'warning', 'agromet'].includes(k))) warnOnce(`${label} (${s.lang === 'hi' ? 'Hindi' : 'English'}) nahi mila: ${s.district}`);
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
      if (!r.ids.length) { const m = `Crop "${nm}" m_crop mein nahi mila. config.js ke cropAlias mein jodein.`; if (!errors.includes(m)) errors.push(m); continue; }
      let ids = r.ids;
      if (ids.length > 1 && ids.every(x => x.crop_id)) { warnOnce(`Crop "${nm}" ki kai IDs hain (${ids.map(x => x.crop_id).join(', ')}); ${ids[0].crop_id} li gayi`); ids = ids.slice(0, 1); }
      const stage = findStage(r.e?.stage, L) || findStage(r.h?.stage, L);
      if (!stage) warnOnce(`Crop "${nm}" ki stage "${(r.e || r.h).stage}" match nahi hui (khali rahegi)`);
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
      const diff = [];
      F.forecast.forEach((a, i) => { const b = hi.forecast[i]; for (const [k, n] of [['rainfall', 'rainfall'], ['tmax', 'max temp'], ['tmin', 'min temp'], ['cloud', 'cloud'], ['rh1', 'RH1'], ['rh2', 'RH2'], ['wind', 'wind'], ['dir', 'wind direction']]) if (a[k] !== b[k]) diff.push(`Day ${i + 1} ${n}: ${a[k] ?? '-'} / ${b[k] ?? '-'}`); });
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
module.exports = { mapToRows, findCrop, findDistrict, findStage };
