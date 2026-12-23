'use strict';
// One list of statements, used both for the direct insert and for the .sql file.
const cfg = require('../config');
const ins = (t, o, raw = {}) => {
  const k = Object.keys(o), r = Object.keys(raw);
  return [`INSERT INTO \`${t}\` (${[...k, ...r].map(c => `\`${c}\``).join(', ')}) VALUES (${[...k.map(() => '?'), ...r.map(c => raw[c])].join(', ')})`, Object.values(o)];
};
// weather_observation: observation ki date range imd_advisory_main mein dhoondho, na mile to nayi row banao, uski id lagao.
// Nayi row ka bulletin_no NULL hai, kyunki (station_id, bulletin_no) unique hai aur bulletin number advisory wali row ke paas hai.
function observationStatements(m) {
  const b = m.bulletin, o = m.obs;
  return [
    ['SET @obs = (SELECT `id` FROM `imd_advisory_main` WHERE `station_id` = ? AND `from_date` = ? AND `to_date` = ? ORDER BY `bulletin_no` IS NULL DESC, `id` LIMIT 1)', [b.station_id, o.from_date, o.to_date]],
    ['INSERT INTO `imd_advisory_main` (`advisory_date`, `from_date`, `to_date`, `station_id`, `create_datetime`) SELECT ?, ?, ?, ?, NOW() FROM DUAL WHERE @obs IS NULL', [b.advisory_date, o.from_date, o.to_date, b.station_id]],
    ['SET @obs = COALESCE(@obs, LAST_INSERT_ID())', []],
    ['UPDATE `imd_advisory_main` SET `advisory_main_id` = @obs WHERE `id` = @obs AND `advisory_main_id` IS NULL', []],
    ins('weather_observation', { station_id: b.station_id, observation_issue_date: b.advisory_date, ...o.row }, { advisory_main_id: '@obs' }),
  ];
}
function buildStatements(m) {
  const b = m.bulletin, st = m.obs ? observationStatements(m) : [], main = { advisory_main_id: '@main' };
  st.push(ins('imd_advisory_main', { advisory_date: b.advisory_date, from_date: b.from_date, to_date: b.to_date, station_id: b.station_id, bulletin_no: b.bulletin_no }, { create_datetime: 'NOW()' }));
  st.push(['SET @main = LAST_INSERT_ID()', []], ['UPDATE `imd_advisory_main` SET `advisory_main_id` = @main WHERE `id` = @main', []]);
  for (const d of m.details) {
    const row = (lang, text) => ({ cat_id: d.cat_id, crop_id: d.crop_id, crop_stage_id: d.crop_stage_id, advisory_type_id: d.advisory_type_id, advisory: text, language_Id: cfg.language[lang], district_lg_code: d.district_lg_code, state_lg_code: cfg.stateLgCode, station_id: b.station_id });
    const langs = ['en', 'hi'].filter(l => d[l]);
    st.push(ins('imd_advisory_detail', row(langs[0], d[langs[0]]), main));
    st.push(['SET @detail = LAST_INSERT_ID()', []], ['UPDATE `imd_advisory_detail` SET `advisory_detail_id` = @detail WHERE `id` = @detail', []]);
    if (langs[1]) st.push(ins('imd_advisory_detail', row(langs[1], d[langs[1]]), { ...main, advisory_detail_id: '@detail' }));
  }
  const loc = d => ({ state_lg_code: cfg.stateLgCode, district_lg_code: d.district_lg_code });
  for (const f of m.forecast) { const { district, district_lg_code, ...v } = f; st.push(ins('weather_forecast', { station_id: b.station_id, forecast_issue_date: b.advisory_date, ...v, ...loc(f) }, main)); }
  for (const s of m.summaries) st.push(ins('weather_forecast_summary', { station_id: b.station_id, forecast_issue_date: b.advisory_date, ...loc(s), summary_en: s.en, summary_hi: s.hi }, main));
  if (m.counts.weather_observation_summary) st.push(ins('weather_observation_summary', { station_id: b.station_id, observation_issue_date: b.advisory_date, summary_en: m.observation.en, summary_hi: m.observation.hi }, main));
  return st;
}
function toSqlFile(m) {
  const { format } = require('mysql2'), b = m.bulletin;
  return [`-- Bulletin No. ${b.bulletin_no}, ${b.advisory_date}, station_id ${b.station_id}`, ...Object.entries(m.counts).map(([t, n]) => `-- ${t}: ${n}`),
    'SET NAMES utf8mb4;', 'START TRANSACTION;', ...buildStatements(m).map(([q, p]) => format(q, p) + ';'), 'COMMIT;', ''].join('\n');
}
module.exports = { buildStatements, observationStatements, toSqlFile };
