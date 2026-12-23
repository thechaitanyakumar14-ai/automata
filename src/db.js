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
  stations: 'SELECT id, station_name, station_name_h, is_active FROM weather_station',
};
async function readLookups(c) { const L = {}; for (const [k, q] of Object.entries(LOOKUPS)) L[k] = (await c.query(q))[0]; return L; }
async function getLookups() {
  if (!hasDb()) return JSON.parse(fs.readFileSync(CACHE, 'utf8'));
  const c = await connect(); try { return await readLookups(c); } finally { await c.end(); }
}
async function refreshCache() { const L = await getLookups(); fs.writeFileSync(CACHE, JSON.stringify(L)); return L; }

// Same bulletin already in the DB?
async function existing(c, b) {
  const [r] = await c.query('SELECT id, DATE(advisory_date) AS d FROM imd_advisory_main WHERE station_id = ? AND bulletin_no = ?', [b.station_id, b.bulletin_no]);
  const dup = r.find(x => x.d === b.advisory_date);
  if (dup) return `Bulletin No. ${b.bulletin_no} (${b.advisory_date}) pehle se database mein hai (id ${dup.id}).`;
  const [k] = await c.query("SELECT GROUP_CONCAT(COLUMN_NAME ORDER BY SEQ_IN_INDEX) AS cols FROM information_schema.STATISTICS WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'imd_advisory_main' AND NON_UNIQUE = 0 GROUP BY INDEX_NAME");
  if (r.length && k.some(x => x.cols === 'station_id,bulletin_no')) return `Bulletin No. ${b.bulletin_no} is station ke liye doosri date (${r[0].d}) par maujood hai. Table ka unique key ise rok raha hai; optional-bulletin-key.sql dekhein.`;
  return null;
}
async function checkExisting(b) { if (!hasDb() || !b.station_id) return null; const c = await connect(); try { return await existing(c, b); } finally { await c.end(); } }

const hasObs = async (c, b) => (await c.query('SELECT id FROM weather_observation WHERE station_id = ? AND observation_issue_date = ? LIMIT 1', [b.station_id, b.advisory_date]))[0].length > 0;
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
    const [mains] = await c.query('SELECT id FROM imd_advisory_main WHERE station_id = ? AND bulletin_no = ? AND DATE(advisory_date) = ?', [b.station_id, b.bulletin_no, b.advisory_date]);
    if (mains.length !== 1) return null;
    const id = mains[0].id, old = {};
    for (const t of CHILD) old[t] = (await c.query(`SELECT COUNT(*) AS n FROM \`${t}\` WHERE advisory_main_id = ?`, [id]))[0][0].n;
    if (m.obs) old.weather_observation = (await c.query('SELECT COUNT(*) AS n FROM weather_observation WHERE station_id = ? AND observation_issue_date = ? AND observation_date = ?', [b.station_id, b.advisory_date, m.obs.row.observation_date]))[0][0].n;
    if (!dry) await inTransaction(c, replaceStatements(m, id), '@main');
    return { id, old };
  } finally { await c.end(); }
}

async function insert(m) {
  if (m.errors.length) throw new Error(m.errors.join('\n'));
  const c = await connect();
  try {
    const dup = await existing(c, m.bulletin); if (dup) throw Object.assign(new Error(dup), { duplicate: true });
    if (m.obs && await hasObs(c, m.bulletin)) { m = { ...m, obs: null }; }   // us date ka observation pehle se hai: use na chhuein
    return await inTransaction(c, buildStatements(m), '@main');
  } finally { await c.end(); }
}
module.exports = { hasDb, getLookups, refreshCache, checkExisting, insert, replace };
