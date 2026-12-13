// Step 3: build the product index -> data/products.json (for the search function)
// and site/brands.json (brand directory for the front end).
import fs from 'node:fs';
import path from 'node:path';
import { politeFetch, readJson, writeJson, pool, textOf } from './lib.mjs';

const PER_BRAND = Number(process.env.PER_BRAND || 150);
const PAGES = Number(process.env.PRODUCT_PAGES || 2);
const CONCURRENCY = Number(process.env.PRODUCT_CONCURRENCY || 10);
const SITE = path.resolve(process.env.SITE_DIR || 'site');

export function deptFor(industry = '', name = '') {
  const s = (industry + ' ' + name).toLowerCase();
  if (/toy|baby|child|kid/.test(s)) return 'kids';
  if (/pet/.test(s)) return 'pets';
  if (/food|beverage|agricult|coffee|tea|wine|beer|spirit|snack|chocolate|grocer/.test(s)) return 'food';
  if (/personal care|cosmetic|beauty|skin|hair|soap|health/.test(s)) return 'beauty';
  if (/apparel|footwear|accessor|textile|cloth|jewel|fashion/.test(s)) return 'clothes';
  if (/sport|outdoor|bicycle|recreation/.test(s)) return 'outdoor';
  if (/book|media|publish|print/.test(s)) return 'books';
  if (/electronic|technology hardware|computer/.test(s)) return 'electronics';
  if (/household|home|furniture|paper|kitchen|cleaning|garden|candle/.test(s)) return 'home';
  return 'makers';
}
const CUR = { 'united states': 'USD', canada: 'CAD', 'united kingdom': 'GBP', australia: 'AUD' };

const CDN = 'https://cdn.shopify.com/';
export function compactProduct(p) {
  const vs = (p.variants || []).filter(v => v.available !== false);
  if (!vs.length) return null;
  const handle = String(p.handle || '');
  if (!/^[\w-]+$/.test(handle)) return null;
  const prices = vs.map(v => parseFloat(v.price)).filter(n => isFinite(n));
  let img = String((p.images && p.images[0] && p.images[0].src) || '');
  if (img.startsWith('//')) img = 'https:' + img;
  if (!/^https:\/\//.test(img)) return null;
  if (img.startsWith(CDN)) img = img.slice(CDN.length); // stored short; the API adds the prefix back
  img = img.replace(/\?v=\d+$/, '');
  const tags = Array.isArray(p.tags) ? p.tags : String(p.tags || '').split(',');
  return [String(p.title || '').slice(0, 140), handle, prices.length ? Math.min(...prices) : null, img, String(p.product_type || '').slice(0, 60), tags.map(t => String(t).trim()).filter(t => t && t.length < 30).slice(0, 8).join(',')];
}

async function fetchProducts(domain) {
  const out = [];
  for (let page = 1; page <= PAGES && out.length < PER_BRAND; page++) {
    const res = await politeFetch(`https://${domain}/products.json?limit=250&page=${page}`, { gapMs: 1200, timeoutMs: 25000, accept: 'application/json' });
    if (!res.ok) break;
    let j; try { j = await res.json(); } catch { break; }
    const ps = (j && j.products) || [];
    for (const p of ps) { const c = compactProduct(p); if (c) out.push(c); if (out.length >= PER_BRAND) break; }
    if (ps.length < 250) break;
  }
  return out;
}

export async function main() {
  const bcorp = readJson('bcorp.json', {});
  const stores = readJson('stores.json', {});
  const seeds = readJson('seed.json', []);
  const prev = readJson('products.json', null);
  const prevByBrand = new Map();
  if (prev) prev.items.forEach(it => { const id = prev.brands[it[0]].id; if (!prevByBrand.has(id)) prevByBrand.set(id, []); prevByBrand.get(id).push(it.slice(1)); });

  // Brand list: curated seeds first, then B Corps with an indexable store (deduped by domain).
  const brands = []; const byDomain = new Map();
  for (const s of seeds) {
    const st = stores['seed:' + s.id];
    if (!st || !st.ok) continue;
    const b = { id: s.id, n: s.name, d: st.domain, dept: s.dept, cur: s.cur || 'USD', v: s.values || [], certs: s.certs || [], b: s.blurb || '', seed: true };
    brands.push(b); byDomain.set(st.domain.replace(/^www\./, ''), b);
  }
  for (const [slug, st] of Object.entries(stores)) {
    if (slug.startsWith('seed:') || !st.ok) continue;
    const c = bcorp[slug]; if (!c || !c.certified) continue;
    const cert = ['bcorp', c.url, c.since];
    const key = st.domain.replace(/^www\./, '');
    const existing = byDomain.get(key);
    if (existing) { if (!existing.certs.some(x => x[0] === 'bcorp')) existing.certs.unshift(cert); continue; }
    const b = { id: slug, n: c.name, d: st.domain, dept: deptFor(c.industry, c.name), cur: CUR[String(c.country).toLowerCase()] || 'USD', v: [], certs: [cert], b: c.desc ? textOf(c.desc).replace(/^.{0,80}?is a Certified B Corporation\.?\s*/i, '').slice(0, 220) : '', ind: c.industry, hq: c.hq };
    brands.push(b); byDomain.set(key, b);
  }
  console.log('brands to index:', brands.length);

  let ok = 0, kept = 0;
  const results = await pool(brands, CONCURRENCY, async b => {
    try {
      const items = await fetchProducts(b.d);
      if (items.length) { ok++; return items; }
    } catch (e) { /* fall back to yesterday's products below */ }
    const old = prevByBrand.get(b.id);
    if (old && old.length) { kept++; return old; }
    return [];
  });

  const outBrands = [], items = [];
  brands.forEach((b, i) => {
    const its = results[i] || [];
    if (!its.length || its.error) return;
    const idx = outBrands.length; b.count = its.length; outBrands.push(b);
    for (const it of its) items.push([idx, ...it]);
  });
  writeJson('products.json', { v: 1, built: new Date().toISOString(), cdn: CDN, brands: outBrands, items });
  fs.mkdirSync(SITE, { recursive: true });
  fs.writeFileSync(path.join(SITE, 'brands.json'), JSON.stringify({ built: new Date().toISOString(), brands: outBrands }));
  // Static demo mode: the whole index ships with the site, and each store gets proxy rules for live product details.
  fs.writeFileSync(path.join(SITE, 'catalog.json'), JSON.stringify({ v: 1, built: new Date().toISOString(), cdn: CDN, brands: outBrands, items }));
  const rules = ['# Generated by scripts/products.mjs', '/catalog  https://catalog.shopify.com/api/ucp/mcp  200', ''];
  for (const b of outBrands) {
    if (!/^[\w-]+$/.test(b.id) || !/^[a-z0-9.-]+$/.test(b.d)) continue;
    rules.push(`/s/${b.id}/search/suggest.json  https://${b.d}/search/suggest.json  200`, `/s/${b.id}/products/*  https://${b.d}/products/:splat  200`, `/s/${b.id}/products.json  https://${b.d}/products.json  200`);
  }
  rules.push('/s/*  /404.html  404');
  fs.writeFileSync(path.join(SITE, '_redirects'), rules.join('\n') + '\n');
  console.log(`indexed ${outBrands.length} brands, ${items.length} products (${ok} fresh, ${kept} from the last run)`);
}

if (import.meta.url === `file://${process.argv[1]}`) main().catch(e => { console.error(e); process.exit(1); });
