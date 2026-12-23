'use strict';
// Upload screen: http://localhost:4100  (sirf isi computer se khulega)
const http = require('http'), fs = require('fs'), path = require('path'), A = require('./src'), cfg = require('./config');
const MAX = 50 * 1024 * 1024;
const body = req => new Promise((ok, no) => { const c = []; let n = 0; req.on('data', d => { n += d.length; if (n > MAX) { no(new Error('PDF 50 MB se badi hai')); req.destroy(); } else c.push(d); }).on('end', () => ok(Buffer.concat(c))).on('error', no); });
http.createServer(async (req, res) => {
  const json = (s, o) => { res.writeHead(s, { 'Content-Type': 'application/json; charset=utf-8' }); res.end(JSON.stringify(o)); };
  try {
    if (!/^(localhost|127\.0\.0\.1)(:\d+)?$/.test(req.headers.host || '')) return json(403, { error: 'forbidden' });
    const u = new URL(req.url, 'http://localhost');
    if (req.method === 'GET' && u.pathname === '/') { res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' }); return res.end(fs.readFileSync(path.join(__dirname, 'public', 'index.html'))); }
    if (req.method === 'GET' && u.pathname === '/api/info') return json(200, { db: A.hasDb(), stations: (await A.getLookups()).stations.filter(s => s.is_active) });
    if (req.method === 'POST' && /^\/api\/(extract|insert|sql)$/.test(u.pathname)) {
      if (req.headers['x-agromet'] !== '1') return json(403, { error: 'forbidden' });
      const buf = await body(req);
      if (!buf.subarray(0, 1024).includes('%PDF-')) return json(400, { error: 'Yeh PDF file nahi hai' });
      const r = await A.extract(buf, { stationId: u.searchParams.get('station') || undefined });
      if (u.pathname.endsWith('extract')) return json(200, r);
      if (r.errors.length) return json(422, { error: r.errors.join('\n') });
      if (u.pathname.endsWith('sql')) return json(200, { sql: A.toSqlFile(r) });
      if (!A.hasDb()) return json(400, { error: 'config.js mein database user/password bharein' });
      return json(200, { id: await A.insert(r), counts: r.counts });
    }
    json(404, { error: 'not found' });
  } catch (e) { if (!res.headersSent) json(e.duplicate ? 409 : 500, { error: e.message }); }
}).listen(cfg.port, '127.0.0.1', () => console.log(`Agromet PDF system chalu hai: http://localhost:${cfg.port}   Database: ${A.hasDb() ? cfg.db.host + '/' + cfg.db.database : 'nahi juda (sirf SQL file)'}`));
