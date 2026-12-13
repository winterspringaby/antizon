// Shared helpers for the Antizon data pipeline: polite fetching, robots.txt, files.
import fs from 'node:fs';
import path from 'node:path';

export const UA = 'AntizonBot/1.0 (+https://antizon.netlify.app/bot; ethical-shopping search index)';
export const DATA = path.resolve(process.env.DATA_DIR || 'data');
fs.mkdirSync(DATA, { recursive: true });

export const sleep = ms => new Promise(r => setTimeout(r, ms));

export function readJson(name, fallback) {
  try { return JSON.parse(fs.readFileSync(path.join(DATA, name), 'utf8')); } catch { return fallback; }
}
export function writeJson(name, value, pretty = false) {
  const file = path.join(DATA, name);
  fs.writeFileSync(file + '.tmp', JSON.stringify(value, null, pretty ? 1 : 0));
  fs.renameSync(file + '.tmp', file);
}

// One request at a time per host, with a minimum gap between requests to the same host.
const lastHit = new Map();
export async function politeFetch(url, { gapMs = 700, timeoutMs = 20000, retries = 2, accept = '*/*' } = {}) {
  const host = new URL(url).host;
  for (let attempt = 0; ; attempt++) {
    const wait = (lastHit.get(host) || 0) + gapMs - Date.now();
    if (wait > 0) await sleep(wait);
    lastHit.set(host, Date.now());
    const ctl = new AbortController();
    const t = setTimeout(() => ctl.abort(), timeoutMs);
    try {
      const res = await fetch(url, { headers: { 'User-Agent': UA, Accept: accept }, redirect: 'follow', signal: ctl.signal });
      if ((res.status === 429 || res.status >= 500) && attempt < retries) {
        const ra = Number(res.headers.get('retry-after'));
        await sleep(Math.min(60000, (isFinite(ra) && ra > 0 ? ra * 1000 : 5000 * (attempt + 1))));
        continue;
      }
      return res;
    } catch (e) {
      if (attempt >= retries) throw e;
      await sleep(3000 * (attempt + 1));
    } finally { clearTimeout(t); }
  }
}

// Minimal robots.txt support: rules for "*" and "AntizonBot"; longest match wins; Allow beats Disallow on ties.
const robotsCache = new Map();
export async function robotsAllows(origin, pathname) {
  if (!robotsCache.has(origin)) {
    let rules = [];
    try {
      const res = await politeFetch(origin + '/robots.txt', { retries: 1, timeoutMs: 10000 });
      if (res.ok) rules = parseRobots(await res.text());
    } catch { /* no robots.txt reachable: treat as allowed */ }
    robotsCache.set(origin, rules);
  }
  const rules = robotsCache.get(origin);
  let best = null;
  for (const r of rules) {
    if (!r.path) continue;
    if (matchRule(r.path, pathname) && (!best || r.path.length > best.path.length || (r.path.length === best.path.length && r.allow))) best = r;
  }
  return !best || best.allow;
}
export function parseRobots(txt) {
  const groups = []; let cur = null; let lastWasAgent = false;
  for (let line of txt.split(/\r?\n/)) {
    line = line.replace(/#.*/, '').trim(); if (!line) continue;
    const m = line.match(/^([A-Za-z-]+)\s*:\s*(.*)$/); if (!m) continue;
    const key = m[1].toLowerCase(), val = m[2].trim();
    if (key === 'user-agent') {
      if (!lastWasAgent) { cur = { agents: [], rules: [] }; groups.push(cur); }
      cur.agents.push(val.toLowerCase()); lastWasAgent = true;
    } else {
      lastWasAgent = false;
      if (!cur) continue;
      if (key === 'allow' || key === 'disallow') cur.rules.push({ allow: key === 'allow', path: val });
    }
  }
  const mine = groups.filter(g => g.agents.some(a => a === 'antizonbot'));
  const chosen = mine.length ? mine : groups.filter(g => g.agents.includes('*'));
  return chosen.flatMap(g => g.rules);
}
function matchRule(rule, p) {
  const anchored = rule.endsWith('$');
  const body = (anchored ? rule.slice(0, -1) : rule).split('*').map(s => s.replace(/[.+?^${}()|[\]\\]/g, '\\$&')).join('.*');
  return new RegExp('^' + body + (anchored ? '$' : '')).test(p);
}

// Run async jobs with limited concurrency (different hosts can run in parallel).
export async function pool(items, n, fn) {
  let i = 0; const out = new Array(items.length);
  await Promise.all(Array.from({ length: Math.min(n, items.length) }, async () => {
    while (i < items.length) { const k = i++; try { out[k] = await fn(items[k], k); } catch (e) { out[k] = { error: String(e && e.message || e) }; } }
  }));
  return out;
}

export function hostOf(u) {
  try { return new URL(/^https?:/i.test(u) ? u : 'https://' + u).hostname.toLowerCase(); } catch { return ''; }
}
export function decodeEntities(s) {
  return String(s).replace(/&amp;/g, '&').replace(/&#x27;|&#39;/g, "'").replace(/&quot;/g, '"').replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&nbsp;/g, ' ');
}
export function textOf(html) {
  return decodeEntities(String(html).replace(/<!--.*?-->/g, '').replace(/<[^>]+>/g, ' ')).replace(/\s+/g, ' ').trim();
}
