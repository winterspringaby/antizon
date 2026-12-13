// Antizon API: /api/search, /api/brand, /api/product, /api/picks
// Loads the product index built by scripts/products.mjs (bundled via netlify.toml included_files).
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

export const config = { path: '/api/*' };

const STOP = new Set('the a an and or for with of to in on by from at new best pack set count oz fl inch size small medium large xl men mens women womens kid kids amazon basics basic brand premium pro max mini plus lb lbs ml cm mm x color colors free hand hands wireless bluetooth compatible value durable portable quality edition version model original idea ideas use'.split(' '));
const SYN = { onesie: 'bodysuit', onesy: 'bodysuit', romper: 'bodysuit', tee: 'shirt', tshirt: 'shirt', tees: 'shirt', sneaker: 'shoe', trainer: 'shoe', earbud: 'headphone', macbook: 'laptop', notebook: 'laptop', ipad: 'tablet', novel: 'book', paperback: 'book', hardcover: 'book', moisturiser: 'moisturizer', couch: 'sofa', duvet: 'bedding', comforter: 'bedding', purse: 'handbag', tote: 'bag', backpack: 'bag', jean: 'pant', trouser: 'pant', sweatpant: 'pant', jogger: 'pant', legging: 'legging', hoody: 'hoodie', sunblock: 'sunscreen', espresso: 'coffee' };
export function norm(w) {
  w = w.toLowerCase();
  if (SYN[w]) return SYN[w];
  if (w.length > 4 && w.endsWith('ies')) w = w.slice(0, -3) + 'y';
  else if (w.length > 4 && /(ch|sh|x|ss)es$/.test(w)) w = w.slice(0, -2);
  else if (w.length > 3 && w.endsWith('s') && !w.endsWith('ss')) w = w.slice(0, -1);
  return SYN[w] || w;
}
export function toks(s) {
  return String(s || '').toLowerCase().replace(/t-shirt/g, 'tshirt').split(/[^a-z]+/).filter(w => w.length > 1 && !STOP.has(w)).map(norm).filter(w => !STOP.has(w));
}

let DB = null;
function findData() {
  const here = path.dirname(fileURLToPath(import.meta.url));
  const tries = [
    process.env.ANTIZON_DATA,
    path.join(process.cwd(), 'data/products.json'),
    path.join(here, '../../data/products.json'),
    path.join(here, 'data/products.json'),
    process.env.LAMBDA_TASK_ROOT && path.join(process.env.LAMBDA_TASK_ROOT, 'data/products.json')
  ].filter(Boolean);
  for (const p of tries) if (fs.existsSync(p)) return p;
  throw new Error('products.json not found');
}
export function load(file) {
  const raw = JSON.parse(fs.readFileSync(file || findData(), 'utf8'));
  const brands = raw.brands.map((b, i) => ({ ...b, i, certified: (b.certs || []).length > 0, nt: toks(b.n) }));
  const byId = new Map(brands.map(b => [b.id, b]));
  const items = raw.items; // [brandIdx, title, handle, price, img, type, tags]
  const index = new Map();
  const add = (tok, id, w) => { let m = index.get(tok); if (!m) index.set(tok, m = new Map()); m.set(id, Math.max(m.get(id) || 0, w)); };
  items.forEach((it, id) => {
    const parts = String(it[1]).split(/\s(?:in|with|for|-|–|—|\||\/)\s/i); const head = toks(parts[0]);
    head.forEach((t, i) => add(t, id, i === head.length - 1 ? 5 : 3));
    for (const t of toks(parts.slice(1).join(' '))) add(t, id, 1);
    for (const t of toks(it[5])) add(t, id, 2);
    for (const t of toks(String(it[6]).replace(/,/g, ' '))) add(t, id, 1);
    for (const t of brands[it[0]].nt) add(t, id, 1);
  });
  const byBrand = new Map();
  items.forEach((it, id) => { const b = brands[it[0]].id; if (!byBrand.has(b)) byBrand.set(b, []); byBrand.get(b).push(id); });
  DB = { built: raw.built, cdn: raw.cdn || 'https://cdn.shopify.com/', brands, byId, items, index, byBrand };
  return DB;
}
const db = () => DB || load();

function out(id) {
  const d = db(); const it = d.items[id]; const b = d.brands[it[0]];
  const img = it[4] ? (/^https:/.test(it[4]) ? it[4] : d.cdn + it[4]) : '';
  return { k: b.id + '|' + it[2], s: b.id, h: it[2], t: it[1], price: it[3], img: img ? img + (img.includes('?') ? '&' : '?') + 'width=480' : '' };
}
function brandOk(b, f) {
  if (f.dept && b.dept !== f.dept) return false;
  if (f.cert && !b.certified) return false;
  if (f.vals.length && !f.vals.every(v => (b.v || []).includes(v))) return false;
  return true;
}
export function search(q, f = { vals: [] }, limit = 36) {
  const d = db(); const qt = [...new Set(toks(q))];
  if (!qt.length) return [];
  const scores = new Map(), hits = new Map();
  for (const t of qt) {
    const post = d.index.get(t); if (!post) continue;
    for (const [id, w] of post) { scores.set(id, (scores.get(id) || 0) + w); hits.set(id, (hits.get(id) || 0) + 1); }
  }
  const need = Math.max(1, Math.ceil(qt.length * 0.6));
  let ids = [...scores.keys()].filter(id => hits.get(id) >= need && brandOk(d.brands[d.items[id][0]], f));
  ids.sort((a, b) => (hits.get(b) - hits.get(a)) || (scores.get(b) - scores.get(a)));
  // keep any one brand from filling the page: at most 3 per brand in each pass
  const res = [], per = new Map(), rest = [];
  for (const id of ids) { const b = d.items[id][0]; const n = per.get(b) || 0; if (n < 3) { res.push(id); per.set(b, n + 1); } else rest.push(id); if (res.length >= limit) break; }
  for (const id of rest) { if (res.length >= limit) break; res.push(id); }
  return res.map(out);
}
export function brandItems(id, q, limit = 120) {
  const d = db(); let ids = d.byBrand.get(id) || [];
  const qt = toks(q);
  if (qt.length) ids = ids.filter(i => { const tt = new Set([...toks(d.items[i][1]), ...toks(d.items[i][5]), ...toks(String(d.items[i][6]).replace(/,/g, ' '))]); return qt.every(t => tt.has(t)); });
  return ids.slice(0, limit).map(out);
}
export function picks(f = { vals: [] }, n = 16) {
  const d = db(); const day = Math.floor(Date.now() / 864e5);
  const bs = d.brands.filter(b => brandOk(b, f) && d.byBrand.get(b.id));
  bs.sort((a, b) => ((b.seed ? 1 : 0) - (a.seed ? 1 : 0)) || (((a.i * 7919 + day) % 97) - ((b.i * 7919 + day) % 97)));
  return bs.slice(0, n).map(b => { const ids = d.byBrand.get(b.id); return out(ids[(day + b.i) % ids.length]); });
}

const pcache = new Map();
async function product(bid, handle) {
  const b = db().byId.get(bid);
  if (!b || !/^[\w-]+$/.test(handle)) return null;
  const key = bid + '|' + handle; const c = pcache.get(key);
  if (c && c.t > Date.now() - 300000) return c.v;
  const ctl = new AbortController(); const tm = setTimeout(() => ctl.abort(), 8000);
  try {
    const r = await fetch(`https://${b.d}/products/${handle}.js`, { headers: { 'User-Agent': 'AntizonBot/1.0 (+https://antizon.netlify.app/bot)', Accept: 'application/json' }, signal: ctl.signal });
    if (!r.ok) return null;
    const j = await r.json();
    const v = { title: j.title, description: j.description, images: (j.images || []).slice(0, 12), options: j.options, variants: (j.variants || []).map(x => ({ id: x.id, title: x.title, available: x.available, price: x.price, option1: x.option1, option2: x.option2, option3: x.option3 })) };
    pcache.set(key, { t: Date.now(), v }); if (pcache.size > 500) pcache.delete(pcache.keys().next().value);
    return v;
  } catch { return null; } finally { clearTimeout(tm); }
}

const json = (body, status = 200, maxAge = 300) => new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json', 'Cache-Control': `public, max-age=${maxAge}` } });

export default async (req) => {
  const url = new URL(req.url);
  const route = url.pathname.replace(/^\/api\/?/, '').replace(/\/$/, '');
  const p = url.searchParams;
  const f = { dept: p.get('dept') || '', cert: p.get('cert') === '1', vals: (p.get('vals') || '').split(',').filter(Boolean) };
  try {
    if (route === 'search') return json({ items: search(p.get('q') || '', f, Math.min(60, Number(p.get('limit')) || 36)), built: db().built });
    if (route === 'brand') return json({ items: brandItems(p.get('id') || '', p.get('q') || '') });
    if (route === 'picks') return json({ items: picks(f, Math.min(40, Number(p.get('n')) || 16)) });
    if (route === 'product') { const v = await product(p.get('b') || '', p.get('h') || ''); return v ? json(v, 200, 120) : json({ error: 'not found' }, 404, 30); }
    if (route === 'health') { const d = db(); return json({ built: d.built, brands: d.brands.length, items: d.items.length }, 200, 60); }
    return json({ error: 'unknown route' }, 404, 60);
  } catch (e) {
    return json({ error: 'server error' }, 500, 0);
  }
};
