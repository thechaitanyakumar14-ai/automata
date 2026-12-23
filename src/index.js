'use strict';
// Backend se use karne ke liye: const agromet = require('.../src'); const r = await agromet.extract(buffer); await agromet.insert(r);
const { parsePdf } = require('./parser'), { mapToRows } = require('./mapper'), { toSqlFile } = require('./sql'), db = require('./db');
async function extract(buffer, opt) {
  const L = await db.getLookups();
  const r = mapToRows(await parsePdf(buffer), L, opt);
  const dup = await db.checkExisting(r.bulletin); if (dup) { r.duplicate = !r.errors.length; r.errors.push(dup); }
  return r;
}
module.exports = { extract, insert: db.insert, addObservation: db.addObservation, toSqlFile, hasDb: db.hasDb, getLookups: db.getLookups, refreshCache: db.refreshCache };
