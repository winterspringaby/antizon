# Antizon

Shop certified ethical brands from one search and one cart. Checkout happens on each brand's own store.

## How the catalog grows

A nightly GitHub Action (`.github/workflows/refresh.yml`) rebuilds the brand list and product index, then deploys to Netlify.

1. **`scripts/bcorp.mjs`** reads B Lab's public sitemap and visits each Certified B Corp company page at a polite pace (one page about every 0.6 s, honoring robots.txt). Pages are refreshed every 30 days, so lapsed certifications drop off.
2. **`scripts/stores.mjs`** keeps certified US and Canadian consumer brands with a website, then checks whether each site has a public Shopify product feed that its robots.txt allows.
3. **`scripts/products.mjs`** pulls up to 150 in-stock products per brand into `data/products.json` and writes `site/brands.json`. The 21 hand-picked brands in `data/seed.json` always come first and keep their notes, values and other certifications.

Crawl data persists between runs in the Actions cache. If a store is down one night, yesterday's products are kept.

## Site and API

- `site/` is the static front end.
- `netlify/functions/api.mjs` serves `/api/search`, `/api/brand`, `/api/picks`, `/api/product` and `/api/health` from the bundled index. Product details and variants are fetched live from the brand's store.
- If the API is unreachable, the site falls back to searching the original 21 stores through the proxy rules in `site/_redirects`.

## Setup

One secret is needed: **`NETLIFY_AUTH_TOKEN`**, a Netlify personal access token, added under Settings → Secrets and variables → Actions. Without it the workflow still builds the index but skips the deploy.

Run it by hand from the Actions tab ("Refresh brands and deploy" → Run workflow). The first full B Corp crawl takes two runs, because each run stops after about three hours and picks up where it left off.

## Local

```
npm test
DATA_DIR=data node scripts/products.mjs   # after bcorp/stores have run
```
