'use strict';
// node index.js          pdf_path.txt wali PDF padhkar database mein insert karta hai
// node index.js --check  sirf padhkar batata hai, insert nahi karta
// node index.js --station=9     station pehle se bata dein, list nahi aayegi (--station=auto: PDF se khud pehchane)
// node index.js --table=weather_observation   roz ke mausam (Daily Weather Data) wali PDF ki table; na dein to puchega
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

// "Daily Weather Data" wali PDF kis table mein jaye. Ek run mein ek hi baar puchta hai
let dailyTable = (process.argv.find(a => a.startsWith('--table=')) || '').split('=')[1];
async function chooseTable() {
  if (dailyTable) return dailyTable;
  if (!process.stdin.isTTY) throw new Error('Table batayein: --table=weather_forecast ya --table=weather_observation');
  console.log('\n  Yeh roz ke mausam (ho chuke dinon) ki PDF hai. Kis table mein daalein?\n');
  console.log('  1     weather_forecast      (vapour pressure, evaporation, sunshine NAHI jayenge, is table mein column nahi)');
  console.log('  2     weather_observation   (sab 10 column)\n');
  for (;;) {
    const v = await ask('  1 ya 2 likhein: ');
    if (v === '1') return dailyTable = 'weather_forecast';
    if (v === '2') return dailyTable = 'weather_observation';
  }
}

async function confirmStation(r, stationId) {
  if (stationId && r.detected && r.detected.id !== stationId) {   // galat station par data na chala jaye
    console.log(`  Warning: PDF "${r.detected.name}" (id ${r.detected.id}) ki lagti hai, aapne id ${stationId} chuni hai.`);
    if (!check && process.stdin.isTTY && !/^(y|yes|haan|ha)$/i.test(await ask('  Phir bhi isi station par daalein? (y/n): '))) throw new Error('Aapne mana kiya.');
    if (!check && !process.stdin.isTTY) throw new Error('PDF ka station chuni gayi station se alag hai.');
  }
}

// scan se padhi gayi table dikhata hai, taaki PDF se milayi ja sake. * = saaf nahi padha gaya
function showScan(r) {
  const F = [['max_temperature', 'MAXT'], ['min_temperature', 'MINT'], ['rainfall', 'RF'], ['relative_humidity_1', 'RH I'], ['relative_humidity_2', 'RH II'], ['vapour_pressure_1', 'VP I'], ['vapour_pressure_2', 'VP II'], ['wind_speed', 'WS'], ['evaporation', 'EP'], ['sunshine_hours', 'SS']];
  console.log(`  Scan (page ${r.scan}) se yeh padha gaya, PDF se mila lein:\n  ${'DATE'.padEnd(11)}${F.map(f => f[1].padStart(7)).join('')}`);
  for (const d of r.days) console.log(`  ${d.date.padEnd(11)}${F.map(([f]) => `${d[f] ?? '-'}${r.doubts.some(x => x.date === d.date && x.field === f) ? '*' : ''}`.padStart(7)).join('')}`);
  if (r.doubts.length) console.log(`  Warning: ${r.doubts.length} value saaf nahi padhi gayi (* lagi hai): ${r.doubts.map(x => `${x.date} ${x.field} = ${x.value || 'khali'}`).join('; ')}`);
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
      const r = await agromet.extract(fs.readFileSync(file), { stationId, daily: true });
      if (r.kind === 'daily') {
        console.log(`  Daily Weather Data ${r.month || '?'}, ${r.days.length} din, ${r.station?.station_name || 'station ?'}`);
        r.warnings.forEach(w => console.log(`  Warning: ${w}`));
        await confirmStation(r, stationId);
        if (r.scan && r.days.length) showScan(r);
        if (r.errors.length) throw new Error(r.errors.join('\n         '));
        if (r.doubts.length && !check) {
          // sahi hon to jaisi padhi gayi, warna sirf wahi values khali; baaki data har haal mein jata hai
          const good = process.stdin.isTTY && /^(y|yes|haan|ha)$/i.test(await ask('  Upar * wali values PDF se milayein. Sahi hain? (y = daalein, n = sirf inhe khali chhodein): '));
          if (!good) for (const x of r.doubts) { r.days.find(d => d.date === x.date)[x.field] = null; console.log(`  ${x.date} ${x.field}: khali`); }
        }
        const table = await chooseTable(), x = await agromet.saveDaily(r, table, check);
        console.log(`  ${table}: ${x.inserted} nayi row, ${x.updated} purani row ${check ? 'badlengi' : 'PDF ke data se badli'} (issue date ${x.issue})`);
        if (x.extra) console.log(`  Warning: inhi dinon ki ${x.extra} aur row doosri issue date se hain; unhe nahi chheda`);
        console.log(check ? '  THEEK HAI, insert ho sakta hai' : '  INSERT / OVERRIDE HO GAYA');
        ok++; continue;
      }
      const b = r.bulletin;
      console.log(`  Bulletin ${b.bulletin_no}, ${b.advisory_date}, ${b.station_name || 'station ?'}`);
      r.warnings.forEach(w => console.log(`  Warning: ${w}`));
      await confirmStation(r, stationId);
      const pre = !r.errors.length || r.duplicate ? await agromet.preview(r) : null;
      if (pre) {
        const from = x => [...new Set(x.map(o => o.advisory_main_id ?? 'khali'))].join(', '), will = check ? 'badlegi' : 'badli ja rahi hai';
        if (pre.summary.length) console.log(`  Warning: isi station aur date (${b.advisory_date}) ki forecast summary pehle se doosri entry mein hai (advisory_main_id ${from(pre.summary)}); ${pre.summary.length} row PDF ke data se ${will}`);
        if (pre.obsSummary.length) console.log(`  Warning: isi date ki observation summary pehle se hai (advisory_main_id ${from(pre.obsSummary)}); ${pre.obsSummary.length} row PDF ke data se ${will}`);
        if (pre.keepObs) { r.counts.weather_observation = 0; console.log(`  Warning: weather_observation mein is date ki ${pre.keepObs} row pehle se hain; unhe waise hi rakha, PDF se nayi row nahi`); }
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
