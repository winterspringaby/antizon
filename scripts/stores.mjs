// Step 2: which certified brands run a store Antizon can index? -> data/stores.json
// A brand qualifies if its website serves Shopify's public product feed (/products.json)
// and its robots.txt allows that path. Rechecked every STORE_RECHECK_DAYS.
import { politeFetch, robotsAllows, readJson, writeJson, pool, hostOf } from './lib.mjs';

const COUNTRIES = (process.env.COUNTRIES || 'United States,Canada').split(',').map(s => s.trim().toLowerCase());
const RECHECK_DAYS = Number(process.env.STORE_RECHECK_DAYS || 14);
const CONCURRENCY = Number(process.env.STORE_CONCURRENCY || 8);
const DEADLINE = Date.now() + Number(process.env.STORE_MINUTES || 90) * 60000;
const CONSUMER = /food|beverage|apparel|footwear|accessor|textile|cloth|personal care|cosmetic|beauty|household|home|furniture|paper|toy|game|sport|outdoor|jewel|pet|baby|child|kitchen|cleaning|book|print|wine|beer|coffee|tea|candle|gift|bicycle|garden/i;

export function isCandidate(b) {
  if (!b || !b.certified || !b.website) return false;
  if (COUNTRIES.length && !COUNTRIES.includes(String(b.country).toLowerCase())) return false;
  const sector = String(b.sector || '');
  if (/^service/i.test(sector) && !CONSUMER.test(b.industry || '')) return false;
  return true;
}

export async function checkStore(website) {
  const host = hostOf(website);
  if (!host) return { ok: false, reason: 'bad website' };
  const origin = 'https://' + host;
  if (!(await robotsAllows(origin, '/products.json'))) return { ok: false, reason: 'robots' };
  let res;
  try { res = await politeFetch(origin + '/products.json?limit=1', { gapMs: 1000, timeoutMs: 15000, retries: 1, accept: 'application/json' }); }
  catch (e) { return { ok: false, reason: 'unreachable' }; }
  if (!res.ok) return { ok: false, reason: 'status ' + res.status };
  const ct = res.headers.get('content-type') || '';
  if (!ct.includes('json')) return { ok: false, reason: 'not json' };
  let j; try { j = await res.json(); } catch { return { ok: false, reason: 'bad json' }; }
  if (!j || !Array.isArray(j.products)) return { ok: false, reason: 'no products array' };
  if (!j.products.length) return { ok: false, reason: 'empty' };
  const finalHost = hostOf(res.url) || host;
  if (!(await robotsAllows('https://' + finalHost, '/products.json'))) return { ok: false, reason: 'robots' };
  return { ok: true, domain: finalHost };
}

export async function main() {
  const bcorp = readJson('bcorp.json', {});
  const seeds = readJson('seed.json', []);
  const stores = readJson('stores.json', {});
  const stale = Date.now() - RECHECK_DAYS * 864e5;

  const jobs = [];
  for (const [slug, b] of Object.entries(bcorp)) {
    if (!isCandidate(b)) { delete stores[slug]; continue; }
    if (!stores[slug] || stores[slug].checked < stale || stores[slug].website !== b.website) jobs.push({ id: slug, website: b.website });
  }
  for (const s of seeds) if (!stores['seed:' + s.id] || stores['seed:' + s.id].checked < stale) jobs.push({ id: 'seed:' + s.id, website: s.domain });
  // spread hosts so parallel workers hit different sites
  jobs.sort(() => Math.random() - 0.5);
  console.log('candidates to check:', jobs.length);

  let done = 0;
  await pool(jobs, CONCURRENCY, async job => {
    if (Date.now() > DEADLINE) return;
    const r = await checkStore(job.website);
    stores[job.id] = { ...r, website: job.website, checked: Date.now() };
    if (++done % 100 === 0) { writeJson('stores.json', stores); console.log('checked', done); }
  });
  writeJson('stores.json', stores);
  const vals = Object.values(stores);
  const reasons = {};
  for (const v of vals) if (!v.ok) reasons[v.reason] = (reasons[v.reason] || 0) + 1;
  console.log(`stores: ${vals.filter(v => v.ok).length} indexable of ${vals.length}`, reasons);
}

if (import.meta.url === `file://${process.argv[1]}`) main().catch(e => { console.error(e); process.exit(1); });
