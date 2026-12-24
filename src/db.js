'use strict';
const fs = require('fs'), path = require('path');
const cfg = require('../config'), { CHILD, buildStatements, replaceStatements } = require('./sql');
const CACHE = path.join(__dirname, '..', 'lookups.json');
const hasDb = () => !!(cfg.db.user && cfg.db.password);
const connect = () => require('mysql2/promise').createConnection({ ...cfg.db, charset: 'utf8mb4', dateStrings: true, connectTimeout: 10000 });
const LOOKUPS = {
  states: 'SELECT state_id, name, state_lg_code FROM m_state',
  districts: 'SELECT district_id, name, state_id, district_lg_code FROM m_district WHERE COALESCE(deleted,"N") <> "Y"',
  districtNames: 'SELECT district_id, name FROM m_district_language WHERE COALESCE(deleted,"N") <> "Y"',
  crops: 'SELECT crop_id, name, crop_group_id FROM m_crop WHERE COALESCE(deleted,"N") <> "Y" AND COALESCE(delete_flag,"N") <> "Y" ORDER BY crop_id',
  cropNames: 'SELECT crop_id, name FROM m_crop_language WHERE COALESCE(deleted,"N") <> "Y" ORDER BY crop_id',
  groups: 'SELECT crop_group_id, name FROM m_crop_group WHERE COALESCE(deleted,"N") <> "Y"',
  groupNames: 'SELECT crop_group_id, name FROM m_crop_group_language WHERE COALESCE(deleted,"N") <> "Y"',
  stages: 'SELECT id, stage_name, stage_name_h FROM crop_stages WHERE is_active = 1',
  stations: 'SELECT id, station_name, station_name_h, is_active, state_lg_code, district_lg_code FROM weather_station',
};
async function readLookups(c) { const L = {}; for (const [k, q] of Object.entries(LOOKUPS)) L[k] = (await c.query(q))[0]; return L; }
async function getLookups() {
  if (!hasDb()) return JSON.parse(fs.readFileSync(CACHE, 'utf8'));
  const c = await connect(); try { return await readLookups(c); } finally { await c.end(); }
}
async function refreshCache() { const L = await getLookups(); fs.writeFileSync(CACHE, JSON.stringify(L)); return L; }

// Same bulletin already in the DB?
// blocked: yahi number kisi doosri date (doosre saal) ke bulletin ke paas hai aur table ki unique key ek number ek hi baar leti hai.
// Tab data bulletin_no ke bina (NULL) jata hai; doosre saal ki entry nahi chhedi jati. Key badalne ke baad dobara chalane par number bhar jata hai.
async function status(c, b) {
  const own = await ownMain(c, b);
  const [others] = await c.query('SELECT id, DATE(advisory_date) AS d FROM imd_advisory_main WHERE station_id = ? AND bulletin_no = ?', [b.station_id, b.bulletin_no]);
  const other = others.find(x => !own.some(o => o.id === x.id));
  const [k] = await c.query("SELECT GROUP_CONCAT(COLUMN_NAME ORDER BY SEQ_IN_INDEX) AS cols FROM information_schema.STATISTICS WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'imd_advisory_main' AND NON_UNIQUE = 0 GROUP BY INDEX_NAME");
  const blocked = other && k.some(x => x.cols === 'station_id,bulletin_no') ? other : null;
  return { dup: own.length ? `Bulletin No. ${b.bulletin_no} (${own[0].d}) pehle se database mein hai (id ${own[0].id}).` : null, blocked };
}
const forDb = (m, blocked) => blocked ? { ...m, bulletin: { ...m.bulletin, bulletin_no: null } } : m;
async function checkExisting(b) { if (!hasDb() || !b.station_id || !b.advisory_date) return {}; const c = await connect(); try { return await status(c, b); } finally { await c.end(); } }

// Isi station aur date ki rows jo is bulletin ki nahi hain (jaise pehle haath se dali gayi entry).
// summary / obsSummary: table ka unique key ek hi row rakhne deta hai, isliye inki jagah PDF wali row aati hai.
// keepObs: roz ka observation pehle se dala hai (kai rows, ya bina advisory_main_id). Use nahi chhuate.
async function conflicts(c, m, ownId = 0) {
  const b = m.bulletin, D = m.summaries.map(s => s.district_lg_code);
  const [summary] = D.length ? await c.query('SELECT id, advisory_main_id, district_lg_code FROM weather_forecast_summary WHERE station_id = ? AND forecast_issue_date = ? AND state_lg_code = ? AND district_lg_code IN (?) AND block_lg_code IS NULL AND NOT (advisory_main_id <=> ?)', [b.station_id, b.advisory_date, cfg.stateLgCode, D, ownId]) : [[]];
  const [obsSummary] = m.counts.weather_observation_summary ? await c.query('SELECT id, advisory_main_id FROM weather_observation_summary WHERE station_id = ? AND observation_issue_date = ? AND NOT (advisory_main_id <=> ?)', [b.station_id, b.advisory_date, ownId]) : [[]];
  const [obs] = m.obs ? await c.query('SELECT id, advisory_main_id FROM weather_observation WHERE station_id = ? AND observation_issue_date = ?', [b.station_id, b.advisory_date]) : [[]];
  return { summary, obsSummary, keepObs: obs.length > 1 || obs.some(o => o.advisory_main_id === null) ? obs.length : 0 };
}
const clearStatements = x => [['weather_forecast_summary', x.summary], ['weather_observation_summary', x.obsSummary]].filter(([, r]) => r.length).map(([t, r]) => [`DELETE FROM \`${t}\` WHERE \`id\` IN (?)`, [r.map(o => o.id)]]);
const withoutObs = m => ({ ...m, obs: null, counts: { ...m.counts, weather_observation: 0 } });
async function ownMain(c, b) {
  const dates = [b.advisory_date, b.printed_date || b.advisory_date];
  const [r] = await c.query('SELECT id, DATE(advisory_date) AS d FROM imd_advisory_main WHERE station_id = ? AND bulletin_no = ? AND DATE(advisory_date) IN (?)', [b.station_id, b.bulletin_no, dates]);
  if (r.length) return r;
  // bina number ke daala gaya wahi bulletin: date aur forecast ki from/to se pehchan
  return (await c.query('SELECT id, DATE(advisory_date) AS d FROM imd_advisory_main WHERE station_id = ? AND bulletin_no IS NULL AND DATE(advisory_date) = ? AND `from_date` <=> ? AND `to_date` <=> ?', [b.station_id, b.advisory_date, b.from_date ?? null, b.to_date ?? null]))[0];
}
// Insert / override se pehle batane ke liye. Kuch badalta nahi.
async function preview(m) {
  if (!m.bulletin.station_id) return null;
  const c = await connect();
  try { const own = await ownMain(c, m.bulletin); return await conflicts(c, m, own.length === 1 ? own[0].id : 0); } finally { await c.end(); }
}
async function inTransaction(c, statements, idVar) {
  await c.beginTransaction();
  try {
    for (const [q, p] of statements) await c.query(q, p);
    const [[{ id }]] = await c.query(`SELECT ${idVar} AS id`);
    await c.commit(); return Number(id);
  } catch (e) { await c.rollback(); throw e; }
}

// Wahi bulletin (station + number + date) pehle se hai to uska data PDF se badalta hai. null = aisa bulletin nahi hai
async function replace(m, dry) {
  const b = m.bulletin; if (!b.station_id) return null;
  const c = await connect();
  try {
    const mains = await ownMain(c, b);
    if (mains.length !== 1) return null;
    const id = mains[0].id, old = {}, x = await conflicts(c, m, id);
    if (x.keepObs) m = withoutObs(m);
    for (const t of CHILD) old[t] = (await c.query(`SELECT COUNT(*) AS n FROM \`${t}\` WHERE advisory_main_id = ?`, [id]))[0][0].n;
    if (m.obs) old.weather_observation = (await c.query('SELECT COUNT(*) AS n FROM weather_observation WHERE station_id = ? AND observation_issue_date = ? AND observation_date = ?', [b.station_id, b.advisory_date, m.obs.row.observation_date]))[0][0].n;
    if (!dry) await inTransaction(c, [...clearStatements(x), ...replaceStatements(forDb(m, (await status(c, b)).blocked), id)], '@main');
    return { id, old };
  } finally { await c.end(); }
}

async function insert(m) {
  if (m.errors.length) throw new Error(m.errors.join('\n'));
  const c = await connect();
  try {
    const { dup, blocked } = await status(c, m.bulletin); if (dup) throw Object.assign(new Error(dup), { duplicate: true });
    const x = await conflicts(c, m); if (x.keepObs) m = withoutObs(m);
    return await inTransaction(c, [...clearStatements(x), ...buildStatements(forDb(m, blocked))], '@main');
  } finally { await c.end(); }
}
async function saveDaily(r, table, dry) { const c = await connect(); try { return await require('./daily').save(c, r, table, dry); } finally { await c.end(); } }
module.exports = { saveDaily, hasDb, getLookups, refreshCache, checkExisting, preview, insert, replace };
