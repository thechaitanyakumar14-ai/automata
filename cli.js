#!/usr/bin/env node
'use strict';
const fs = require('fs'), path = require('path'), A = require('./src');
const [cmd, ...rest] = process.argv.slice(2);
const HELP = `node cli.js sql <file.pdf | folder>      SQL file(s) banata hai (output/)
node cli.js insert <file.pdf | folder>   seedha database mein insert karta hai
node cli.js watch <folder>               folder mein aane wali har PDF apne aap insert karta hai
node cli.js refresh                      helper tables ki lookups.json DB se update karta hai
option: --station=9  (station apne aap na pehchana jaye to)`;
const station = (rest.find(a => a.startsWith('--station=')) || '').split('=')[1];
const target = rest.find(a => !a.startsWith('--'));
const list = t => fs.statSync(t).isDirectory() ? fs.readdirSync(t).filter(f => /\.pdf$/i.test(f)).sort().map(f => path.join(t, f)) : [t];

async function one(file, mode) {
  const name = path.basename(file);
  try {
    const r = await A.extract(fs.readFileSync(file), { stationId: station });
    r.warnings.forEach(w => console.log(`  chetavni: ${w}`));
    if (r.errors.length) throw new Error(r.errors.join('\n         '));
    const n = Object.entries(r.counts).map(([k, v]) => `${k} ${v}`).join(', ');
    if (mode === 'sql') {
      const dir = path.join(__dirname, 'output'); fs.mkdirSync(dir, { recursive: true });
      const out = path.join(dir, name.replace(/\.pdf$/i, '') + '.sql'); fs.writeFileSync(out, A.toSqlFile(r)); console.log(`OK     ${name} -> ${out}\n       ${n}`);
    } else console.log(`OK     ${name} -> imd_advisory_main.id ${await A.insert(r)}\n       ${n}`);
    return true;
  } catch (e) { console.log(`ERROR  ${name}: ${e.message}`); return e.message; }
}
async function watch(dir) {
  for (const d of ['done', 'failed']) fs.mkdirSync(path.join(dir, d), { recursive: true });
  console.log(`Dekh raha hoon: ${dir}  (band karne ke liye Ctrl+C)`);
  const size = new Map();
  for (;;) {
    for (const f of list(dir)) {
      const s = fs.statSync(f).size;
      if (size.get(f) !== s) { size.set(f, s); continue; }      // copy abhi chal rahi ho sakti hai
      size.delete(f);
      const res = await one(f, 'insert'), to = path.join(dir, res === true ? 'done' : 'failed', path.basename(f));
      fs.renameSync(f, to); if (res !== true) fs.writeFileSync(to + '.txt', res);
    }
    await new Promise(r => setTimeout(r, 3000));
  }
}
(async () => {
  if (cmd === 'refresh') { await A.refreshCache(); return console.log('lookups.json update ho gayi'); }
  if (!['sql', 'insert', 'watch'].includes(cmd) || !target) return console.log(HELP);
  if (cmd !== 'sql' && !A.hasDb()) { console.log('config.js mein database user/password bharein.'); process.exitCode = 1; return; }
  if (cmd === 'watch') return watch(path.resolve(target));
  let bad = 0; for (const f of list(target)) if (await one(f, cmd) !== true) bad++;
  if (bad) process.exitCode = 1;
})().catch(e => { console.error(e.message); process.exitCode = 1; });
