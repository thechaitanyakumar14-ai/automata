'use strict';
// Backend se use karne ke liye: const agromet = require('.../src'); const r = await agromet.extract(buffer); await agromet.insert(r);
const { parsePdf } = require('./parser'), { mapToRows, findStation } = require('./mapper'), { toSqlFile } = require('./sql'), db = require('./db');
async function extract(buffer, opt) {
  const L = await db.getLookups();
  const pdf = await parsePdf(buffer);
  if (pdf.daily) {                 // roz ke mausam ki mahine wali PDF: table chunni hoti hai, isliye saveDaily se jati hai
    if (!opt?.daily) throw new Error('Yeh "Daily Weather Data" wali PDF hai. Ise node index.js se chalayein.');
    const found = findStation(pdf.daily, L), r = { kind: 'daily', ...pdf.daily, detected: found && { id: found.id, name: found.station_name } };
    r.station = opt.stationId ? L.stations.find(s => s.id === +opt.stationId) : found;
    if (!r.station) r.errors.push('Station pehchana nahi gaya. Station ki list se ID chunein.');
    return r;
  }
  const r = mapToRows(pdf, L, opt);
  const { dup, blocked } = await db.checkExisting(r.bulletin);
  if (blocked) r.warnings.push(`Bulletin No. ${r.bulletin.bulletin_no} is station par ${blocked.d} wale bulletin (id ${blocked.id}) ke paas hai aur table ki unique key wahi number dobara nahi leti. Isliye is PDF ka poora data bulletin_no KHALI rakhkar jayega; ${blocked.d} wali entry nahi badlegi. Number bharne ke liye: node fix-bulletin-key.js, phir yeh PDF dobara`);
  if (dup) { r.duplicate = !r.errors.length; r.errors.push(dup); }
  return r;
}
module.exports = { extract, saveDaily: db.saveDaily, insert: db.insert, replace: db.replace, preview: db.preview, toSqlFile, hasDb: db.hasDb, getLookups: db.getLookups, refreshCache: db.refreshCache };
