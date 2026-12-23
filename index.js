'use strict';
// node index.js          pdf_path.txt wali PDF padhkar database mein insert karta hai
// node index.js --check  sirf padhkar batata hai, insert nahi karta
// node index.js --station=9     station pehle se bata dein, list nahi aayegi (--station=auto: PDF se khud pehchane)
// Bulletin pehle se ho to uska purana data PDF ke data se badal jata hai (override)
const fs = require('fs'), path = require('path'), readline = require('readline/promises');
const cfg = require('./config'), agromet = require('./src');
const PATH_FILE = path.join(__dirname, 'pdf_path.txt');
const check = process.argv.includes('--check');

function readPaths() {
  return fs.readFileSync(PATH_FILE, 'utf8').replace(/^\uFEFF/, '').split(/\r?\n/)
    .map(l => l.trim().replace(/^["']|["']$/g, '')).filter(l => l && !l.startsWith('#'))
    .flatMap(p => {
      if (!fs.existsSync(p)) return [{ file: p, missing: true }];
      return fs.statSync(p).isDirectory()
        ? fs.readdirSync(p).filter(f => /\.pdf$/i.test(f)).sort().map(f => ({ file: path.join(p, f) })) : [{ file: p }];
    });
}
const ask = async q => {
  const rl = readline.createInterface({ input: process.stdin, output: process.stdout });
  rl.on('SIGINT', () => { console.log('\nBand kiya. Kuch insert nahi hua.'); process.exit(1); });
  try { return (await rl.question(q)).trim(); } finally { rl.close(); }
};
// -> station id, ya null = har PDF ka station PDF se pehchanein
async function chooseStation() {
  const list = (await agromet.getLookups()).stations.filter(s => s.is_active);
  const arg = (process.argv.find(a => a.startsWith('--station=')) || '').split('=')[1];
  const valid = v => list.some(s => String(s.id) === v);
  if (arg) { if (arg === 'auto') return null; if (valid(arg)) return +arg; throw new Error(`Station id ${arg} list mein nahi hai: ${list.map(s => s.id).join(', ')}`); }
  if (!process.stdin.isTTY) return null;
  console.log('\nStation chunein:\n\n  ID    Station');
  for (const s of list) console.log(`  ${String(s.id).padEnd(5)} ${s.station_name}`);
  console.log('  0     Apne aap (PDF se pehchanein)\n  q     Band karein\n');
  for (;;) {
    const v = await ask('Station ID likhein: ');
    if (v === '0') return null;
    if (/^(q|quit|exit)$/i.test(v)) { console.log('Band kiya. Kuch insert nahi hua.'); process.exit(0); }
    if (valid(v)) { console.log(`Chuna gaya: ${list.find(s => String(s.id) === v).station_name}`); return +v; }
    console.log(`"${v}" list mein nahi hai. Upar di gayi ID mein se likhein.`);
  }
}

function explain(e) {
  const at = `${cfg.db.host}:${cfg.db.port}`;
  if (e.code === 'ER_ACCESS_DENIED_ERROR') return 'Database ne login mana kiya. config.js mein user/password jaanchein.';
  if (['ETIMEDOUT', 'ECONNREFUSED', 'EHOSTUNREACH', 'ENETUNREACH', 'ENOTFOUND'].includes(e.code)) return `Database ${at} tak connection nahi hua. Office network/VPN jaanchein.`;
  return e.message;
}

(async () => {
  if (!agromet.hasDb()) throw new Error('config.js mein database password bharein.');
  const files = readPaths();
  if (!files.length) throw new Error('pdf_path.txt mein PDF ka path likhein.');
  console.log(`Database: ${cfg.db.host} / ${cfg.db.database}${check ? '   (check mode: insert nahi hoga)' : ''}`);
  const stationId = await chooseStation();
  let ok = 0;
  for (const { file, missing } of files) {
    console.log(`\nPDF: ${file}`);
    try {
      if (missing) throw new Error('File is path par nahi mili.');
      const r = await agromet.extract(fs.readFileSync(file), { stationId });
      const b = r.bulletin;
      console.log(`  Bulletin ${b.bulletin_no}, ${b.advisory_date}, ${b.station_name || 'station ?'}`);
      r.warnings.forEach(w => console.log(`  Warning: ${w}`));
      if (stationId && r.detected && r.detected.id !== stationId) {   // galat station par data na chala jaye
        console.log(`  Warning: PDF "${r.detected.name}" (id ${r.detected.id}) ki lagti hai, aapne id ${stationId} chuni hai.`);
        if (!check && process.stdin.isTTY && !/^(y|yes|haan|ha)$/i.test(await ask('  Phir bhi isi station par daalein? (y/n): '))) throw new Error('Aapne mana kiya.');
        if (!check && !process.stdin.isTTY) throw new Error('PDF ka station chuni gayi station se alag hai.');
      }
      if (r.duplicate) {            // wahi bulletin pehle se hai: purana data hata kar PDF ka data
        const x = await agromet.replace(r, check);
        if (x) {
          console.log(`  Bulletin pehle se hai (id ${x.id}). ${check ? 'Yeh data badlega:' : 'Data badal diya:'}`);
          for (const [t, n] of Object.entries(x.old)) console.log(`  ${t.padEnd(30)} ${n} -> ${r.counts[t] ?? 0} rows`);
          console.log(check ? '  THEEK HAI, override ho sakta hai' : `  OVERRIDE HO GAYA, imd_advisory_main.id = ${x.id}`);
          ok++; continue;
        }
      }
      if (r.errors.length) throw new Error(r.errors.join('\n         '));
      const id = check ? null : await agromet.insert(r);
      for (const [t, n] of Object.entries(r.counts)) console.log(`  ${t.padEnd(30)} ${n} rows`);
      console.log(check ? '  THEEK HAI, insert ho sakta hai' : `  INSERT HO GAYA, imd_advisory_main.id = ${id}`);
      ok++;
    } catch (e) { console.log(`  ERROR: ${explain(e)}\n  Is baar is PDF ka kuch bhi insert nahi hua.`); }
  }
  console.log(`\n${ok} / ${files.length} PDF safal`);
  if (ok < files.length) process.exitCode = 1;
})().catch(e => { console.error(`ERROR: ${explain(e)}`); process.exitCode = 1; });
