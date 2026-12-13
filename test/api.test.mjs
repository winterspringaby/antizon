import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { load, search, brandItems, picks } from '../netlify/functions/api.mjs';
import handler from '../netlify/functions/api.mjs';

const file = path.join(os.tmpdir(), 'antizon-products-test.json');
fs.writeFileSync(file, JSON.stringify({
  built: '2026-12-12', cdn: 'https://cdn.shopify.com/',
  brands: [
    { id: 'klean', n: 'Klean Kanteen', d: 'www.kleankanteen.com', dept: 'home', v: ['pf'], certs: [['bcorp', 'https://www.bcorporation.net/x', 'Sept 2012']], seed: true },
    { id: 'kotn', n: 'Kotn', d: 'kotn.com', dept: 'clothes', v: ['org'], certs: [] },
    { id: 'acme-socks', n: 'Acme Socks', d: 'acme.example', dept: 'clothes', v: [], certs: [['bcorp', 'https://www.bcorporation.net/y', '2020']] }
  ],
  items: [
    [0, 'Insulated Water Bottle 20oz', 'bottle-20', 34, 's/files/a.jpg', 'Bottles', 'steel'],
    [0, 'Food Canister', 'canister', 22, 's/files/b.jpg', 'Food storage', ''],
    [1, 'Organic Cotton Crew Tee', 'crew-tee', 30, 's/files/c.jpg', 'T-Shirts', 'organic'],
    [2, 'Organic Cotton Socks', 'socks', 14, 'https://img.example/d.jpg', 'Socks', 'organic'],
    [1, 'Organic Cotton Sweatpants', 'sweats', 70, 's/files/e.jpg', 'Pants', 'organic']
  ]
}));
load(file);

test('search ranks title matches and expands synonyms', () => {
  const r = search('water bottles', { vals: [] });
  assert.equal(r[0].h, 'bottle-20');
  assert.match(r[0].img, /^https:\/\/cdn\.shopify\.com\/s\/files\/a\.jpg\?width=480$/);
  assert.equal(search('t-shirt', { vals: [] })[0].h, 'crew-tee');
  assert.equal(search('joggers', { vals: [] })[0].h, 'sweats');
});

test('filters by department, certification and values', () => {
  assert.deepEqual(search('organic cotton', { cert: true, vals: [] }).map(x => x.s), ['acme-socks']);
  assert.equal(search('organic cotton', { dept: 'home', vals: [] }).length, 0);
  assert.deepEqual([...new Set(search('organic', { vals: ['org'] }).map(x => x.s))], ['kotn']);
});

test('brand items and picks', () => {
  assert.equal(brandItems('kotn').length, 2);
  assert.deepEqual(brandItems('kotn', 'pants').map(x => x.h), ['sweats']);
  const p = picks({ vals: [] }, 10);
  assert.equal(p.length, 3);
  assert.equal(p[0].s, 'klean');
});

test('HTTP routes', async () => {
  let r = await handler(new Request('https://x/api/search?q=socks'));
  assert.equal(r.status, 200);
  assert.equal((await r.json()).items[0].h, 'socks');
  r = await handler(new Request('https://x/api/health'));
  assert.equal((await r.json()).brands, 3);
  r = await handler(new Request('https://x/api/product?b=nope&h=x'));
  assert.equal(r.status, 404);
  r = await handler(new Request('https://x/api/product?b=klean&h=../../etc'));
  assert.equal(r.status, 404);
});
