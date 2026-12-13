// Products: each one is a folder in products/ with product.json (what to search Reddit for) and
// claims.md (the only facts a draft may use). products/ is git-ignored, so a fresh clone has none
// until the first product is saved.
import path from 'node:path';
import { readFile, readdir, writeFile, mkdir } from 'node:fs/promises';
import { existsSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { askClaude } from './claude.mjs';
import { readSite } from './site.mjs';
import { httpError } from './http.mjs';
import { FILL_SYSTEM, FILL_SCHEMA, fillPrompt, fillPromptWithFetch } from './prompts.mjs';

const PRODUCTS = path.join(path.dirname(fileURLToPath(import.meta.url)), '..', 'products');
const SLUG = /^[a-z0-9][a-z0-9-]{0,40}$/;
const FIELDS = ['name', 'short', 'site', 'pitch', 'audience', 'leadQueries', 'mentionQueries'];
// Fields older product files carried before these became general settings; dropped on load and save.
const OLD_FIELDS = ['timeframe', 'maxAgeDays', 'lookBack', 'minMatch', 'scoreModel', 'draftModel'];

async function loadProducts() {
  const dirs = await readdir(PRODUCTS, { withFileTypes: true }).catch((e) => {
    if (e.code === 'ENOENT') return [];
    throw e;
  });
  const products = [];
  for (const d of dirs) {
    if (!d.isDirectory()) continue;
    try {
      const p = JSON.parse(await readFile(path.join(PRODUCTS, d.name, 'product.json'), 'utf8'));
      products.push({ slug: d.name, ...p });
    } catch (e) {
      console.error(`Skipping products/${d.name}: ${e.message}`);
    }
  }
  return products.sort((a, b) => a.name.localeCompare(b.name));
}

/** The product menu and the Products screen: one line per product. */
export async function productList() {
  return (await loadProducts()).map(({ slug, name, short, site, leadQueries, mentionQueries }) => ({
    slug, name, short: short || name, site: site || '', searches: leadQueries?.length || 0, names: mentionQueries?.length || 0,
  }));
}

export async function getProduct(slug) {
  const product = (await loadProducts()).find((p) => p.slug === slug);
  if (!product) throw httpError(404, `No product called "${slug}" in products/`);
  return product;
}

export const readClaims = (slug) => readFile(path.join(PRODUCTS, slug, 'claims.md'), 'utf8').catch(() => '');

export async function productDetail(slug) {
  const p = await getProduct(slug);
  for (const k of OLD_FIELDS) delete p[k];
  return { ...p, claims: await readClaims(slug) };
}

export async function saveProduct(slug, body, { create }) {
  if (!SLUG.test(slug)) throw httpError(400, 'The folder name can only use lower-case letters, numbers and dashes.');
  const dir = path.join(PRODUCTS, slug);
  if (create && existsSync(dir)) throw httpError(409, `There's already a product in products/${slug}. Pick another folder name.`);
  if (!create && !existsSync(dir)) throw httpError(404, `No product called "${slug}" in products/`);

  const list = (v) => (Array.isArray(v) ? v : String(v || '').split('\n')).map((s) => String(s).trim()).filter(Boolean);
  const product = {
    name: String(body.name || '').trim(),
    short: String(body.short || '').trim() || String(body.name || '').trim(),
    site: String(body.site || '').trim(),
    pitch: String(body.pitch || '').trim(),
    audience: String(body.audience || '').trim(),
    leadQueries: list(body.leadQueries),
    mentionQueries: list(body.mentionQueries),
  };
  if (!product.name) throw httpError(400, 'Give the product a name.');
  if (!product.pitch) throw httpError(400, 'Say what the product is. Claude Code reads it to judge which threads fit.');
  if (!product.leadQueries.length) throw httpError(400, 'Add at least one search phrase.');

  await mkdir(dir, { recursive: true });
  await writeFile(path.join(dir, 'product.json'), `${JSON.stringify(Object.fromEntries(FIELDS.map((k) => [k, product[k]])), null, 2)}\n`);
  await writeFile(path.join(dir, 'claims.md'), `${String(body.claims || '').trim()}\n`);
  return productDetail(slug);
}

/** "Fill in from my website": reads the site, and Claude Code drafts every field of a new product. */
export async function fillFromSite(url) {
  if (!url?.trim()) throw httpError(400, 'Enter the website first.');
  let pages = [];
  try {
    pages = await readSite(url.trim());
  } catch (e) {
    throw httpError(400, e.message);
  }
  const words = pages.reduce((n, p) => n + p.text.length, 0);
  // A page built by JavaScript comes back nearly empty; then Claude Code reads it with WebFetch.
  const out =
    words > 1500
      ? await askClaude({ system: FILL_SYSTEM, prompt: fillPrompt(url, pages), schema: FILL_SCHEMA })
      : await askClaude({ system: FILL_SYSTEM, prompt: fillPromptWithFetch(url), schema: FILL_SCHEMA, tools: ['WebFetch'], timeoutMs: 420_000 });
  return { ...out, site: url.trim(), pagesRead: words > 1500 ? pages.map((p) => p.url) : ['read with WebFetch'] };
}
