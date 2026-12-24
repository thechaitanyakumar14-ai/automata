'use strict';
// Scan (photo) wali "Daily Weather Data" PDF: table ki lines dhoondh kar har khana alag padhta hai. Internet nahi chahiye (vendor/tesseract).
// Har ank do tarah se padha jata hai: OCR se, aur isi panne ke baaki ankon se milakar (learn). Dashamlav bindu photo se liya jata hai. Shak ho to "doubts" mein.
const fs = require('fs'), path = require('path'), zlib = require('zlib');
const DIR = path.join(__dirname, '..', 'vendor', 'tesseract');
let ready;
function engine() {
  return ready ||= (async () => {
    const simd = WebAssembly.validate(new Uint8Array([0, 97, 115, 109, 1, 0, 0, 0, 1, 5, 1, 96, 0, 1, 123, 3, 2, 1, 0, 10, 10, 1, 8, 0, 65, 0, 253, 15, 253, 98, 11]));
    const name = simd ? 'tesseract-core-simd-lstm' : 'tesseract-core-lstm';
    if (!fs.existsSync(path.join(DIR, name + '.wasm'))) throw new Error('OCR ki files nahi mili: vendor/tesseract folder project mein hona chahiye.');
    const T = await require(path.join(DIR, name + '.js'))({ wasmBinary: fs.readFileSync(path.join(DIR, name + '.wasm')), TesseractProgress() {}, print() {}, printErr() {} });
    T.FS.writeFile('/eng.traineddata', zlib.gunzipSync(fs.readFileSync(path.join(DIR, 'eng.traineddata.gz'))));
    const api = new T.TessBaseAPI();
    if (api.Init('/', 'eng', 1)) throw new Error('OCR shuru nahi hua');
    return { T, api };
  })();
}
async function recognize(img, psm, whitelist = '') {
  const { T, api } = await engine();
  T.FS.writeFile('/input', Buffer.concat([Buffer.from(`P5\n${img.w} ${img.h}\n255\n`), Buffer.from(img.d)]));
  api.SetVariable('tessedit_char_whitelist', whitelist); api.SetVariable('user_defined_dpi', '300'); api.SetPageSegMode(psm);
  if (api.SetImageFile(1, 0) === 1) throw new Error('OCR photo nahi padh saka');
  api.Recognize(null);
  return { text: api.GetUTF8Text().trim(), conf: api.MeanTextConf() };
}

// ---- photo ----
function toGray(im) {
  const { width: w, height: h, data, kind } = im, d = new Uint8Array(w * h);
  if (kind === 1) { const b = (w + 7) >> 3; for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) d[y * w + x] = data[y * b + (x >> 3)] >> (7 - (x & 7)) & 1 ? 255 : 0; }
  else { const n = data.length / (w * h) | 0; for (let i = 0, j = 0; i < d.length; i++, j += n) d[i] = n >= 3 ? (data[j] * 77 + data[j + 1] * 151 + data[j + 2] * 28) >> 8 : data[j]; }
  return { w, h, d };
}
// ghumana + size (+ panne ka modh seedha karna), ek hi baar (bilinear). bend: straighten() ka nateeja
function warp(g, rad, scale, bend) {
  const w = Math.round(g.w * scale), h = Math.round(g.h * scale), d = new Uint8Array(w * h).fill(255), c = Math.cos(rad) / scale, s = Math.sin(rad) / scale;
  const S = 16, W = Math.ceil(w / S) + 2, DX = new Float32Array(W * (Math.ceil(h / S) + 2)), DY = new Float32Array(DX.length);
  if (bend) for (let k = 0; k < DX.length; k++) {
    const x = (k % W) * S / w * 2 - 1, y = (k / W | 0) * S / h * 2 - 1; let X = x, Y = y;
    for (let i = 0; i < 3; i++) { const Y2 = y + bend.rows(X, Y) * 2, X2 = x + bend.cols(Y, X) * 2; X = X2; Y = Y2; }
    DX[k] = (X - x) * w / 2; DY[k] = (Y - y) * h / 2;
  }
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
    let u = x - w / 2, v = y - h / 2;
    if (bend) {
      const p = x / S, q = y / S, m = p | 0, n = q | 0, e = p - m, f = q - n, k = n * W + m;
      u += (DX[k] * (1 - e) + DX[k + 1] * e) * (1 - f) + (DX[k + W] * (1 - e) + DX[k + W + 1] * e) * f;
      v += (DY[k] * (1 - e) + DY[k + 1] * e) * (1 - f) + (DY[k + W] * (1 - e) + DY[k + W + 1] * e) * f;
    }
    const X = u * c - v * s + g.w / 2, Y = u * s + v * c + g.h / 2, i = Math.floor(X), j = Math.floor(Y);
    if (i < 0 || j < 0 || i >= g.w - 1 || j >= g.h - 1) continue;
    const a = X - i, b = Y - j, k = j * g.w + i;
    d[y * w + x] = (g.d[k] * (1 - a) + g.d[k + 1] * a) * (1 - b) + (g.d[k + g.w] * (1 - a) + g.d[k + g.w + 1] * a) * b;
  }
  return { w, h, d };
}
// Panna scanner par muda ya utha ho to lines jagah jagah alag tedhi hoti hain. Yahan wo modh nikalta hai jisse sabhi aadi lines ek saath seedhi hon.
// -> f(x, y): line kitni upar/neeche khiski hai (panne ki unchai ka hissa); x, y -1 se 1
function straighten(g, t) {
  const P = []; for (let y = 1; y < g.h - 1; y++) { let n = 0; for (let x = 0; x <= g.w; x++) { if (x < g.w && g.d[y * g.w + x] < t) n++; else { if (n >= 25) for (let i = x - n; i < x; i += 6) P.push(i / g.w * 2 - 1, y); n = 0; } } }
  const terms = [(x, y) => x, (x, y) => x * y, (x, y) => x * x, (x, y) => x * x * y, (x, y) => x * y * y, (x, y) => x * x * x], N = P.length / 2;
  const B = terms.map(f => Float32Array.from({ length: N }, (_, i) => f(P[2 * i], P[2 * i + 1] / g.h * 2 - 1)));
  const p = terms.map(() => 0), pos = Float32Array.from({ length: N }, (_, i) => P[2 * i + 1] + 200), H = new Float32Array(g.h + 400);
  const score = (k, d) => { H.fill(0); const b = B[k]; for (let i = 0; i < N; i++) { const v = pos[i] - d * b[i], j = Math.floor(v); if (j < 0 || j >= H.length - 1) continue; H[j] += j + 1 - v; H[j + 1] += v - j; } let s = 0; for (const v of H) s += v * v; return s; };
  for (const step of [2, 1, 1, 0.5, 0.25]) for (let k = 0; k < terms.length; k++) {
    let best = 0, bs = score(k, 0); for (let n = -10; n <= 10; n++) { const s = n && score(k, n * step); if (s > bs) { bs = s; best = n * step; } }
    if (best) { p[k] += best; for (let i = 0; i < N; i++) pos[i] -= best * B[k][i]; }
  }
  return (x, y) => { let s = 0; for (let k = 0; k < p.length; k++) s += p[k] * terms[k](x, y); return s / g.h; };
}
const quarter = g => { const w = g.w >> 1, h = g.h >> 1, d = new Uint8Array(w * h); for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) { const k = 2 * y * g.w + 2 * x; d[y * w + x] = Math.min(g.d[k], g.d[k + 1], g.d[k + g.w], g.d[k + g.w + 1]); } return { w, h, d }; };
function threshold(g) {      // Otsu
  const H = new Float64Array(256); for (const v of g.d) H[v]++;
  let sum = 0, sb = 0, wb = 0, best = -1, t = 128; for (let i = 0; i < 256; i++) sum += i * H[i];
  for (let i = 0; i < 256; i++) { wb += H[i]; if (!wb) continue; const wf = g.d.length - wb; if (!wf) break; sb += i * H[i]; const v = wb * wf * (sb / wb - (sum - sb) / wf) ** 2; if (v > best) { best = v; t = i; } }
  return Math.min(200, t + 15);
}
// har y (ya x) par, 4 pixel upar-neeche tak milakar, panne ka kitna hissa lambi seedhi line se dhaka hai
// (patli ya halki tedhi line ek hi pixel row mein nahi rehti, isliye padosi row bhi gini jati hain)
function runs(g, t, min, vertical) {
  const A = vertical ? g.w : g.h, B = vertical ? g.h : g.w, sa = vertical ? 1 : g.w, sb = vertical ? g.w : 1, out = new Float64Array(A), last = new Int32Array(B).fill(-99), R = 4;
  const add = (b, a) => { const from = Math.max(a - R, last[b] + R + 1, 0), to = Math.min(a + R, A - 1); for (let i = from; i <= to; i++) out[i]++; last[b] = a; };
  for (let a = 0; a < A; a++) { let n = 0; for (let b = 0; b <= B; b++) {
    const k = a * sa + b * sb, dark = b < B && (g.d[k] < t || a > 0 && g.d[k - sa] < t || a < A - 1 && g.d[k + sa] < t);
    if (dark) n++; else { if (n >= min) for (let i = b - n; i < b; i++) add(i, a); n = 0; }
  } }
  return out;
}
// photo kitni tedhi hai: jis kon par aadi lines sabse teekhi hon
function skew(g, t) {
  const pts = []; for (let y = 1; y < g.h - 1; y++) { let n = 0; for (let x = 0; x <= g.w; x++) { if (x < g.w && g.d[y * g.w + x] < t) n++; else { if (n >= 25) for (let i = x - n; i < x; i += 4) pts.push(i, y); n = 0; } } }
  const score = a => { const H = new Float64Array(g.h * 2), k = Math.tan(a); for (let i = 0; i < pts.length; i += 2) H[Math.round(pts[i + 1] - pts[i] * k) + (g.h >> 1)]++; let s = 0; for (const v of H) s += v * v; return s; };
  let best = 0, bs = -1; for (const [from, to, step] of [[-4, 4, 0.1], [-0.1, 0.1, 0.02]]) { const c = best; for (let d = from; d <= to + 1e-9; d += step) { const a = c + d * Math.PI / 180, s = score(a); if (s > bs) { bs = s; best = a; } } }
  return best;
}
const flip = g => { const d = new Uint8Array(g.d.length); for (let y = 0; y < g.h; y++) for (let x = 0; x < g.w; x++) d[x * g.h + y] = g.d[y * g.w + x]; return { w: g.h, h: g.w, d }; };
const peaks = (v, min) => { const r = []; let i = 0; while (i < v.length) { if (v[i] < min) { i++; continue; } let j = i, m = 0, s = 0; while (j < v.length && v[j] >= min) { m += v[j]; s += v[j] * j; j++; } r.push(s / m); i = j; } return r; };

// table ki row aur column lines
function grid(g, t) {
  const H = runs(g, t, g.w * 0.06, false), maxH = Math.max(...H); if (maxH < g.w * 0.5) return null;
  let ys = peaks(H, maxH * 0.45); if (ys.length < 20) return null;
  const y0 = Math.round(ys[0]), y1 = Math.round(ys[ys.length - 1]), band = { w: g.w, h: y1 - y0, d: g.d.subarray(y0 * g.w, y1 * g.w) };
  const V = runs(band, t, (y1 - y0) / ys.length * 1.6, true), xs = peaks(V, band.h * 0.25);
  // beech ki koi row line chhoot gayi ho to do din mil jayenge: aise mein padhna band
  const gaps = ys.slice(2).map((y, i) => y - ys[i + 1]).filter(v => v > 12), mid = [...gaps].sort((a, b) => a - b)[gaps.length >> 1];
  if (gaps.some(v => v > mid * 1.5)) return { bad: 'table ki kuch lines saaf nahi hain' };
  const near = (l, gap) => l.filter((v, i) => !i || v - l[i - 1] > gap);
  return { ys: near(ys, 12), xs: near(xs, 12) };
}
// ek khana: line hata kar sirf andar ka likha. Saath mein ank ki ginti aur bindu ki jagah
function cell(g, t, x0, y0, x1, y1) {
  const p = 3; x0 = Math.max(0, Math.round(x0 - p)); y0 = Math.max(0, Math.round(y0 - p)); x1 = Math.min(g.w, Math.round(x1 + p)); y1 = Math.min(g.h, Math.round(y1 + p));
  const w = x1 - x0, h = y1 - y0, d = new Uint8Array(w * h), seen = new Uint8Array(w * h), comps = [];
  for (let y = 0; y < h; y++) d.set(g.d.subarray((y0 + y) * g.w + x0, (y0 + y) * g.w + x1), y * w);
  const wipe = c => { for (const k of c.px) { const x = k % w, y = k / w | 0; for (let j = -2; j <= 2; j++) for (let i = -2; i <= 2; i++) { const X = x + i, Y = y + j; if (X >= 0 && Y >= 0 && X < w && Y < h && !c.keep?.(X, Y)) d[Y * w + X] = 255; } } };
  for (let k = 0; k < d.length; k++) {
    if (seen[k] || d[k] >= t) continue;
    const c = { px: [k], x0: w, x1: 0, y0: h, y1: 0 }; seen[k] = 1;
    for (let i = 0; i < c.px.length; i++) {
      const q = c.px[i], x = q % w, y = q / w | 0; c.x0 = Math.min(c.x0, x); c.x1 = Math.max(c.x1, x); c.y0 = Math.min(c.y0, y); c.y1 = Math.max(c.y1, y);
      for (const [X, Y] of [[x - 1, y], [x + 1, y], [x, y - 1], [x, y + 1], [x - 1, y - 1], [x + 1, y + 1], [x - 1, y + 1], [x + 1, y - 1]]) { const n = Y * w + X; if (X >= 0 && Y >= 0 && X < w && Y < h && !seen[n] && d[n] < t) { seen[n] = 1; c.px.push(n); } }
    }
    comps.push(c);
  }
  const inside = [];
  for (const c of comps) { if (c.x0 <= 8 && c.x1 <= 14 || c.x1 >= w - 9 && c.x0 >= w - 15 || c.y0 <= 8 && c.y1 <= 14 || c.y1 >= h - 9 && c.y0 >= h - 15 || c.x1 - c.x0 > w * 0.9 || c.y1 - c.y0 > h * 0.9 || c.px.length < 6) wipe(c); else inside.push(c); }
  const tall = Math.max(0, ...inside.map(c => c.y1 - c.y0 + 1)), big = inside.filter(c => c.y1 - c.y0 + 1 > tall * 0.6).sort((a, b) => a.x0 - b.x0);
  if (tall < 12) return { empty: true };
  const base = Math.max(...big.map(c => c.y1)), small = inside.filter(c => !big.includes(c));
  const dots = small.filter(c => { const cw = c.x1 - c.x0 + 1, ch = c.y1 - c.y0 + 1; return Math.abs(c.y1 - base) <= tall * 0.2 && cw <= tall * 0.35 && ch <= tall * 0.35 && c.px.length >= tall * tall * 0.006 && big.some(b => b.x0 > c.x0) && big.some(b => b.x1 < c.x1); });
  for (const c of small) if (!dots.includes(c)) wipe(c);
  const all = [...big, ...dots], X0 = Math.min(...all.map(c => c.x0)), X1 = Math.max(...all.map(c => c.x1)), Y0 = Math.min(...all.map(c => c.y0)), Y1 = Math.max(...all.map(c => c.y1));
  return { big, dots, tall, before: dots.length ? big.filter(b => b.x0 < dots[0].x0).length : null, img: { w, h, d }, box: [X0, Y0, X1 + 1, Y1 + 1] };
}
// kate hue likhe ko safed kinare ke saath, tay unchai par
function fit(c, height, pad) {
  const [x0, y0, x1, y1] = c.box, s = height / (y1 - y0), w = Math.round((x1 - x0) * s) + 2 * pad, h = height + 2 * pad, d = new Uint8Array(w * h).fill(255), g = c.img;
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
    const X = (x - pad) / s + x0, Y = (y - pad) / s + y0; if (X < x0 - 2 || Y < y0 - 2 || X > x1 + 2 || Y > y1 + 2 || X < 0 || Y < 0) continue;
    const i = Math.floor(X), j = Math.floor(Y); if (i >= g.w - 1 || j >= g.h - 1) continue;
    const a = X - i, b = Y - j, k = j * g.w + i;
    d[y * w + x] = (g.d[k] * (1 - a) + g.d[k + 1] * a) * (1 - b) + (g.d[k + g.w] * (1 - a) + g.d[k + g.w + 1] * a) * b;
  }
  return { w, h, d };
}
// ek ank ka 24 x 32 namuna, kaalapan average 0 aur lambai 1 (taaki do namunon ka guna = samanta, 1 = bilkul ek jaisa)
const GW = 24, GH = 32;
function glyph(c, b) {
  const g = c.img, H = b.y1 - b.y0 + 1, s = H / (GH - 4), cx = (b.x0 + b.x1 + 1) / 2, v = new Float32Array(GW * GH), mine = new Set(b.px);
  for (let y = 0; y < GH; y++) for (let x = 0; x < GW; x++) {
    let sum = 0; for (const oy of [0.25, 0.75]) for (const ox of [0.25, 0.75]) {
      const X = Math.floor(cx + (x + ox - GW / 2) * s), Y = Math.floor(b.y0 + (y + oy - 2) * s), k = Y * g.w + X;
      if (X < 0 || Y < 0 || X >= g.w || Y >= g.h) continue;
      if (mine.has(k)) sum += 255 - g.d[k];
    }
    v[y * GW + x] = sum;
  }
  return unit(v);
}
function unit(v) { let m = 0, n = 0; for (const x of v) m += x; m /= v.length; for (let i = 0; i < v.length; i++) { v[i] -= m; n += v[i] * v[i]; } n = Math.sqrt(n) || 1; for (let i = 0; i < v.length; i++) v[i] /= n; return v; }
const alike = (a, b) => { let s = 0; for (let i = 0; i < a.length; i++) s += a[i] * b[i]; return s; };
// OCR akela kabhi kabhi 7 ko 1 ya 2 ko 3 padhta hai. Isliye poore panne ke ankon se har ank ka average namuna banta hai
// aur har ank usi se milaya jata hai. Aise ek galat reading baaki sahi reading ke saamne tik nahi pati.
function learn(cells) {
  const G = cells.flatMap(c => c.big.map((b, i) => ({ v: c.glyphs[i], wide: isWide(c, b), label: c.ocr.length === c.big.length ? +c.ocr[i] : -1 }))).filter(g => !g.wide);
  let T;
  for (let round = 0; round < 6; round++) {
    T = Array.from({ length: 10 }, (_, d) => {
      let own = G.filter(g => g.label === d); if (own.length < 2) return null;
      let mean = own[0].v; for (let k = 0; k < 3; k++) {       // sabse alag dikhne wale hata kar average
        const m = new Float32Array(GW * GH); for (const g of own) for (let i = 0; i < m.length; i++) m[i] += g.v[i]; mean = unit(m);
        const sc = own.map(g => alike(g.v, mean)).sort((a, b) => a - b), cut = sc[sc.length * 0.2 | 0]; if (own.length > 5) own = own.filter(g => alike(g.v, mean) >= cut);
      }
      return mean;
    });
    for (const g of G) { const r = guess(T, g.v); if (r.score > 0.6) g.label = r.digit; }
  }
  return T;
}
function guess(T, v) {
  const s = T.map((t, d) => ({ d, s: t ? alike(t, v) : -1 })).sort((a, b) => b.s - a.s);
  return { digit: s[0].d, score: s[0].s, gap: s[0].s - s[1].s, next: s[1].d };
}
const isWide = (c, b) => b.x1 - b.x0 + 1 > c.tall * 0.85;
// "40" ya "64" mein do ank scan mein chipak jate hain: har jagah kaat kar dekho, jahan dono taraf sabse saaf ank bane wahi sahi
function split(c, b, T, n) {
  const w = c.img.w, W = b.x1 - b.x0 + 1; let best = null;
  const piece = (lo, hi) => { const px = b.px.filter(k => k % w >= lo && k % w < hi); if (px.length < 12) return null; let y0 = 1e9, y1 = 0, x0 = 1e9, x1 = 0; for (const k of px) { const x = k % w, y = k / w | 0; y0 = Math.min(y0, y); y1 = Math.max(y1, y); x0 = Math.min(x0, x); x1 = Math.max(x1, x); } return { px, x0, x1, y0, y1 }; };
  for (let x = Math.round(b.x0 + W * 0.25 / (n - 1)); x < b.x1 - W * 0.25; x++) {
    const l = piece(b.x0, x); let r = piece(x, b.x1 + 1); if (!l || !r || l.y1 - l.y0 < c.tall * 0.6 || r.y1 - r.y0 < c.tall * 0.6) continue;
    const gl = glyph(c, l), a = guess(T, gl); if (a.score < 0.5) continue;
    const rest = n > 2 ? split(c, r, T, n - 1) : { bs: [r], gs: [glyph(c, r)], s: 0 }; if (!rest) continue;
    const s = n > 2 ? Math.min(a.score, rest.s) : Math.min(a.score, guess(T, rest.gs[0]).score);
    if (!best || s > best.s) best = { bs: [l, ...rest.bs], gs: [gl, ...rest.gs], s };
  }
  return best;
}
function finish(c, T) {
  if (c.big.some(b => isWide(c, b))) {
    const bs = [], gs = [];
    c.big.forEach((b, i) => { const s = isWide(c, b) && split(c, b, T, b.x1 - b.x0 + 1 > c.tall * 1.6 ? 3 : 2); if (s && s.s > 0.6) { bs.push(...s.bs); gs.push(...s.gs); c.cut = true; } else { bs.push(b); gs.push(c.glyphs[i]); } });
    c.big = bs; c.glyphs = gs; if (c.dots.length) c.before = bs.filter(b => b.x0 < c.dots[0].x0).length;
  }
  const r = c.glyphs.map(v => guess(T, v)), digits = r.map(x => x.digit).join('');
  const wide = c.big.some(b => isWide(c, b)), sure = !wide && c.dots.length <= 1 && T.filter(Boolean).length === 10 && r.every(x => x.score > 0.8 && x.gap > 0.06);
  // namuna aur OCR dono ek hi kahein, ya namuna bahut saaf ho
  const stacked = Math.max(...c.big.map(b => b.y1)) - Math.min(...c.big.map(b => b.y0)) > c.tall * 1.5;
  const doubt = stacked || digits.length > 4 || !(sure && (digits === c.ocr || r.every(x => x.score > 0.86 && x.gap > 0.12)));
  const text = c.dots.length ? digits.slice(0, c.before) + '.' + digits.slice(c.before) : digits;
  return { text, doubt };
}
const part = (g, x0, y0, x1, y1) => { x0 = Math.max(0, Math.round(x0)); y0 = Math.max(0, Math.round(y0)); x1 = Math.min(g.w, Math.round(x1)); y1 = Math.min(g.h, Math.round(y1)); const w = x1 - x0, h = y1 - y0, d = new Uint8Array(w * h); for (let y = 0; y < h; y++) d.set(g.d.subarray((y0 + y) * g.w + x0, (y0 + y) * g.w + x1), y * w); return { w, h, d }; };
const inner = (g, a, b, c, d) => part(g, a + 5, b + 5, c - 5, d - 5);

// -> null: is panne par table nahi hai. Warna pdfText jaisa { lines, cells }
async function readPage(image) {
  const g = toGray(image), turns = g.w > g.h * 1.1 ? [1, 3] : [0, 2]; let bad = null;      // panna leta ya ulta scan hua ho to bhi
  for (const n of turns) { const r = await tryPage(turn(g, n)); if (r?.cells) return r; if (r?.bad) bad ||= r; }
  return bad;
}
function turn(g, n) {
  for (; n > 0; n--) { const d = new Uint8Array(g.d.length); for (let y = 0; y < g.h; y++) for (let x = 0; x < g.w; x++) d[x * g.h + g.h - 1 - y] = g.d[y * g.w + x]; g = { w: g.h, h: g.w, d }; }
  return g;
}
async function tryPage(g) {
  const small = quarter(g), t0 = threshold(small), a = skew(small, t0);
  const flat = warp(small, a, 1), bend = { rows: straighten(flat, t0), cols: straighten(flip(flat), t0) };
  g = warp(g, a, 2400 / g.w, bend);
  const t = threshold(g), G = grid(g, t); if (G?.bad) return G;
  if (!G || G.xs.length !== 12) return G && { bad: `table mein ${G.xs.length - 1} column mile, 11 hone chahiye` };
  const { xs, ys } = G, H = g.h, cells = [], doubts = [], nums = [];
  const head = []; for (let k = 0; k < 11; k++) head.push((await recognize(inner(g, xs[k], ys[0], xs[k + 1], ys[1]), 6)).text.replace(/\s+/g, ' '));
  if (head.filter(h => /DATE|MAX|MIN|^RF|^RH|^VP|^WS|^EP|^SS|mm|kmph|hr/.test(h)).length < 5) return { bad: 'table ka header padha nahi gaya' };
  const top = (await recognize(part(g, 0, Math.max(0, ys[0] - 420), g.w, ys[0] - 6), 6)).text;
  for (let r = 0; r + 1 < ys.length; r++) for (let k = 0; k < 11; k++) {
    const [x0, y0, x1, y1] = [xs[k], ys[r], xs[k + 1], ys[r + 1]], put = text => text && cells.push({ x0, x1, y0: H - y1, y1: H - y0, text });
    if (r === 0) { put(head[k] || '?'); continue; }
    if (k === 0) { put((await recognize(inner(g, x0, y0, x1, y1), 7)).text.replace(/\s+/g, ' ') || '?'); continue; }
    const c = cell(g, t, x0, y0, x1, y1); if (c.empty) continue;
    c.ocr = (await recognize(fit(c, 36, 14), 7, '0123456789.')).text.replace(/\D/g, ''); c.glyphs = c.big.map(b => glyph(c, b));
    nums.push({ c, r, k, put });
  }
  const T = learn(nums.map(n => n.c));
  for (const n of nums) {
    const v = finish(n.c, T); n.put(v.text);
    if (v.doubt) doubts.push({ row: n.r, col: n.k, text: v.text, ocr: n.c.ocr });
  }
  return { lines: top.split('\n').filter(l => l.trim()).map(text => ({ text })), cells, doubts, rows: ys.length - 1 };
}
module.exports = { readPage };
