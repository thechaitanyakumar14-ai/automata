'use strict';
// Ek baar chalana hai: node fix-bulletin-key.js
// imd_advisory_main ki unique key (station_id, bulletin_no) mein advisory_date jodta hai. Koi row nahi badalti.
const readline = require('readline/promises'), cfg = require('./config');
const KEY = 'uk_main_station_bulletin', NEW = 'station_id,bulletin_no,advisory_date';
(async () => {
  const c = await require('mysql2/promise').createConnection({ ...cfg.db, connectTimeout: 10000 });
  try {
    const cols = async () => (await c.query("SELECT GROUP_CONCAT(COLUMN_NAME ORDER BY SEQ_IN_INDEX) AS cols FROM information_schema.STATISTICS WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'imd_advisory_main' AND INDEX_NAME = ?", [KEY]))[0][0].cols;
    const now = await cols();
    console.log(`Database: ${cfg.db.host} / ${cfg.db.database}\nAbhi ki key: ${now || 'nahi mili'}`);
    if (now === NEW) return console.log('Key pehle se sahi hai. Kuch karne ki zaroorat nahi.');
    if (now !== 'station_id,bulletin_no') throw new Error(`Key ${KEY} umeed se alag hai, isliye kuch nahi badla.`);
    console.log(`Nayi key:    ${NEW}`);
    const rl = readline.createInterface({ input: process.stdin, output: process.stdout });
    const a = (await rl.question('Backup le liya hai aur key badalni hai? (y/n): ')).trim(); rl.close();
    if (!/^(y|yes|ha|haan)$/i.test(a)) return console.log('Kuch nahi badla.');
    await c.query(`ALTER TABLE imd_advisory_main DROP INDEX ${KEY}, ADD UNIQUE KEY ${KEY} (station_id, bulletin_no, advisory_date)`);
    console.log(`HO GAYA. Key ab: ${await cols()}`);
  } finally { await c.end(); }
})().catch(e => {
  const denied = /DENIED/.test(e.code || '');
  console.error(`ERROR: ${denied ? 'Is database user ko yeh karne ki permission nahi hai. optional-bulletin-key.sql database admin ko dein. ' : ''}${e.message}`); process.exitCode = 1;
});
