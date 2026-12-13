// Step 1: B Lab's public directory -> data/bcorp.json
// Reads the public sitemap, then visits each US-English company page at a polite pace.
// Pages are re-read every REFRESH_DAYS; companies that leave the sitemap are dropped.
// bcorporation.net robots.txt: "Content-Signal: search=yes, ai-train=no" — we build a search index and link back.
import { politeFetch, readJson, writeJson, textOf, decodeEntities, robotsAllows } from './lib.mjs';

const BASE = 'https://www.bcorporation.net';
const REFRESH_DAYS = Number(process.env.BCORP_REFRESH_DAYS || 30);
const MAX_PAGES = Number(process.env.BCORP_MAX_PAGES || 12000);
const GAP = Number(process.env.BCORP_GAP_MS || 600);
const DEADLINE = Date.now() + Number(process.env.BCORP_MINUTES || 300) * 60000;

export function parseCompany(html) {
  const field = label => {
    const m = html.match(new RegExp('<span>' + label + '</span><div class="opacity-60">([\\s\\S]*?)</div></div>'));
    return m ? m[1] : '';
  };
  const title = decodeEntities((html.match(/<title>([^<]*)<\/title>/) || [])[1] || '');
  const name = textOf((html.match(/<h1[^>]*>([\s\S]*?)<\/h1>/) || [])[1] || title.split(' - ')[0]);
  const webBlock = field('Website');
  const website = (webBlock.match(/href="([^"]+)"/) || [])[1] || textOf(webBlock);
  const hq = textOf(field('Headquarters'));
  const country = hq.includes(',') ? hq.split(',').pop().trim() : hq;
  const desc = decodeEntities((html.match(/<meta name="description" content="([^"]*)"/) || [])[1] || '');
  return {
    name,
    certified: /Certified B Corporation/i.test(title),
    website: website && !/bcorporation\.net/.test(website) ? website.trim() : '',
    hq, country,
    since: textOf(field('Certified Since')),
    industry: textOf(field('Industry')),
    sector: textOf(field('Sector')),
    desc: desc.slice(0, 300)
  };
}

export async function main() {
  const db = readJson('bcorp.json', {});
  if (!(await robotsAllows(BASE, '/en-us/find-a-b-corp/'))) throw new Error('robots.txt disallows the directory');
  const res = await politeFetch(BASE + '/sitemap.xml', { timeoutMs: 60000 });
  if (!res.ok) throw new Error('sitemap ' + res.status);
  const xml = await res.text();
  const slugs = [...new Set([...xml.matchAll(/<loc>[^<]*\/en-us\/find-a-b-corp\/company\/([^/<]+)\/?<\/loc>/g)].map(m => m[1]))];
  console.log('sitemap companies:', slugs.length);
  if (slugs.length < 1000) throw new Error('sitemap looks wrong; refusing to prune');

  const live = new Set(slugs);
  let dropped = 0;
  for (const s of Object.keys(db)) if (!live.has(s)) { delete db[s]; dropped++; }

  const stale = Date.now() - REFRESH_DAYS * 864e5;
  const todo = slugs.filter(s => !db[s] || db[s].fetched < stale).sort((a, b) => (db[a]?.fetched || 0) - (db[b]?.fetched || 0)).slice(0, MAX_PAGES);
  console.log('to fetch:', todo.length, 'dropped:', dropped);

  let n = 0, fail = 0;
  for (const slug of todo) {
    if (Date.now() > DEADLINE) { console.log('time budget reached; continuing next run'); break; }
    const url = `${BASE}/en-us/find-a-b-corp/company/${slug}/`;
    try {
      const r = await politeFetch(url, { gapMs: GAP, accept: 'text/html' });
      if (r.status === 404) { delete db[slug]; continue; }
      if (!r.ok) { fail++; if (fail > 200 && fail > n) throw new Error('too many failures (status ' + r.status + ')'); continue; }
      const info = parseCompany(await r.text());
      db[slug] = { ...info, url, fetched: Date.now() };
      if (++n % 250 === 0) { writeJson('bcorp.json', db); console.log('fetched', n); }
    } catch (e) {
      fail++; console.warn('fail', slug, e.message);
      if (fail > 200 && fail > n) throw e;
    }
  }
  writeJson('bcorp.json', db);
  const vals = Object.values(db);
  console.log(`done: ${n} fetched, ${fail} failed; total ${vals.length}, certified ${vals.filter(v => v.certified).length}, with website ${vals.filter(v => v.website).length}`);
}

if (import.meta.url === `file://${process.argv[1]}`) main().catch(e => { console.error(e); process.exit(1); });
