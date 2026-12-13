// Import a B Corp list supplied as CSV (for example a data export from B Lab) into data/bcorp.json.
// Usage: node scripts/import-csv.mjs data/bcorp-import.csv
// Column names are matched loosely: company_name/name, website, country/hq_country, industry, sector,
// current_status/status, date_certified/certified_since, and an optional profile url column.
import fs from 'node:fs';
import { readJson, writeJson } from './lib.mjs';

export function parseCsv(text) {
  const rows = []; let row = [], f = '', q = false;
  for (let i = 0; i < text.length; i++) {
    const c = text[i];
    if (q) { if (c === '"') { if (text[i + 1] === '"') { f += '"'; i++; } else q = false; } else f += c; }
    else if (c === '"') q = true;
    else if (c === ',') { row.push(f); f = ''; }
    else if (c === '\n' || c === '\r') { if (c === '\r' && text[i + 1] === '\n') i++; row.push(f); f = ''; if (row.some(x => x !== '')) rows.push(row); row = []; }
    else f += c;
  }
  row.push(f); if (row.some(x => x !== '')) rows.push(row);
  return rows;
}
const slugify = s => String(s).toLowerCase().normalize('NFKD').replace(/[̀-ͯ]/g, '').replace(/&/g, ' and ').replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '');

export function importRows(rows) {
  const [head, ...body] = rows;
  const h = head.map(x => x.trim().toLowerCase().replace(/[^a-z0-9]+/g, '_'));
  const col = (...names) => { for (const n of names) { const i = h.indexOf(n); if (i >= 0) return i; } return -1; };
  const C = { name: col('company_name', 'name', 'company'), web: col('website', 'company_website', 'url_website'), country: col('country', 'hq_country', 'headquarters_country'),
    city: col('city', 'hq_city'), state: col('state', 'province', 'hq_province', 'hq_state'), ind: col('industry', 'industry_category'), sec: col('sector'),
    status: col('current_status', 'status', 'certification_status'), since: col('date_first_certified', 'date_certified', 'certified_since', 'first_certified'), url: col('profile_url', 'b_corp_profile', 'directory_url') };
  if (C.name < 0 || C.web < 0) throw new Error('CSV needs at least a company name and a website column');
  const out = {};
  for (const r of body) {
    const g = i => (i >= 0 ? String(r[i] || '').trim() : '');
    const name = g(C.name); if (!name) continue;
    const status = g(C.status).toLowerCase();
    const slug = slugify(name);
    const url = /^https:\/\/(www\.)?bcorporation\.net\//.test(g(C.url)) ? g(C.url) : `https://www.bcorporation.net/en-us/find-a-b-corp/company/${slug}`;
    out[slug] = { name, certified: !status || status === 'certified', website: g(C.web), country: g(C.country), hq: [g(C.city), g(C.state), g(C.country)].filter(Boolean).join(', '),
      industry: g(C.ind), sector: g(C.sec), since: g(C.since), url, desc: '', fetched: Date.now(), source: 'csv' };
  }
  return out;
}

export function main(file = process.argv[2] || 'data/bcorp-import.csv') {
  if (!fs.existsSync(file)) { console.log('no import file at', file); return; }
  const add = importRows(parseCsv(fs.readFileSync(file, 'utf8')));
  const db = readJson('bcorp.json', {});
  let n = 0; for (const [k, v] of Object.entries(add)) { if (!db[k] || db[k].source === 'csv') { db[k] = v; n++; } }
  writeJson('bcorp.json', db);
  console.log(`imported ${n} companies (${Object.values(add).filter(v => v.certified).length} currently certified) from ${file}`);
}
if (import.meta.url === `file://${process.argv[1]}`) main();
