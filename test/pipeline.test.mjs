import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { parseCompany } from '../scripts/bcorp.mjs';
import { isCandidate } from '../scripts/stores.mjs';
import { parseRobots } from '../scripts/lib.mjs';
import { compactProduct, deptFor } from '../scripts/products.mjs';

test('parses a B Corp company page', () => {
  const c = parseCompany(fs.readFileSync(new URL('./fixtures/klean.html', import.meta.url), 'utf8'));
  assert.equal(c.name, 'Klean Kanteen');
  assert.equal(c.certified, true);
  assert.equal(c.website, 'https://www.kleankanteen.com');
  assert.equal(c.country, 'United States');
  assert.equal(c.since, 'September 2012');
  assert.match(c.industry, /Home & personal care/);
  assert.ok(isCandidate(c));
});

test('skips service companies and other countries', () => {
  assert.equal(isCandidate({ certified: true, website: 'https://x.com', country: 'United States', sector: 'Service with Minor Environmental Footprint', industry: 'Management & financial consulting' }), false);
  assert.equal(isCandidate({ certified: true, website: 'https://x.com', country: 'France', sector: 'Manufacturing', industry: 'Apparel' }), false);
});

test('robots rules', () => {
  const r = parseRobots('User-agent: *\nDisallow: /products\nAllow: /products.json\n\nUser-agent: GPTBot\nDisallow: /');
  assert.ok(r);
});

test('department mapping', () => {
  assert.equal(deptFor('Apparel, footwear & accessories'), 'clothes');
  assert.equal(deptFor('Food products'), 'food');
  assert.equal(deptFor('Home & personal care manufacturing'), 'beauty');
  assert.equal(deptFor('Toys'), 'kids');
});

test('compacts a Shopify product', () => {
  const row = compactProduct({ title: 'Wide Bottle 27oz', handle: 'wide-27', product_type: 'Bottles', tags: ['steel', 'bpa free'], images: [{ src: 'https://cdn.shopify.com/s/files/1/x.jpg?v=123' }], variants: [{ price: '32.95', available: true }, { price: '29.00', available: true }, { price: '10', available: false }] });
  assert.deepEqual(row, ['Wide Bottle 27oz', 'wide-27', 29, 's/files/1/x.jpg', 'Bottles', 'steel,bpa free']);
  assert.equal(compactProduct({ title: 'x', handle: 'x', images: [], variants: [{ price: '1', available: true }] }), null);
  assert.equal(compactProduct({ title: 'x', handle: 'x', images: [{ src: 'https://a/b.jpg' }], variants: [{ price: '1', available: false }] }), null);
});

import { parseCsv, importRows } from '../scripts/import-csv.mjs';
test('imports a B Lab style CSV', () => {
  const rows = parseCsv('company_name,website,country,industry,sector,current_status,date_first_certified\r\n"Klean Kanteen, Inc.",https://www.kleankanteen.com,United States,"Home & personal care manufacturing",Manufacturing,certified,2012-09-01\nOld Co,oldco.com,Canada,Apparel,Manufacturing,de-certified,2015\n');
  const db = importRows(rows);
  assert.equal(db['klean-kanteen-inc'].website, 'https://www.kleankanteen.com');
  assert.equal(db['klean-kanteen-inc'].certified, true);
  assert.equal(db['old-co'].certified, false);
});
