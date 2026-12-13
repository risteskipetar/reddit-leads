#!/usr/bin/env node
// Leads: a local dashboard of Reddit threads worth replying to. It pulls threads through treg,
// lets Claude Code (on your own plan) sort and draft, and keeps everything in tracker.json.
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import { readFile, readdir, writeFile, mkdir } from 'node:fs/promises';
import { existsSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { createStore } from './lib/store.mjs';
import { search, threadComments, subredditInfo } from './lib/reddit.mjs';
import { askClaude, claudeStatus } from './lib/claude.mjs';
import { tregStatus } from './lib/treg.mjs';
import { getSettings, saveSettings, mask } from './lib/settings.mjs';
import { cleanUp, cleanupRules, saveCleanupRules, resetCleanupRules } from './lib/cleanup.mjs';
import { readSite } from './lib/site.mjs';
import {
  SCORE_SYSTEM, SCORE_SCHEMA, scorePrompt, MENTION_SCHEMA, mentionPrompt,
  DRAFT_SYSTEM, DRAFT_SCHEMA, draftPrompt, FILL_SYSTEM, FILL_SCHEMA, fillPrompt, fillPromptWithFetch,
} from './lib/prompts.mjs';

const ROOT = path.dirname(fileURLToPath(import.meta.url));
const PUBLIC = path.join(ROOT, 'public');
const PRODUCTS = path.join(ROOT, 'products');
const PORT = Number(process.env.LEADS_PORT || 43917);
const VERSION = 2;

// Started from a skill or launchd, PATH can miss where treg and claude live.
process.env.PATH = [path.join(os.homedir(), '.local/bin'), '/opt/homebrew/bin', '/usr/local/bin', process.env.PATH].join(':');

const store = createStore(path.join(ROOT, 'tracker.json'));
const pulling = new Set();
const drafting = new Set();
const DAY = 86_400_000;
const RULES_TTL = 7 * DAY;
const COMMENTS_TTL = 60 * 60_000;

// ---------- products ----------

async function loadProducts() {
  // products/ is git-ignored, so a fresh clone has none until the first product is saved.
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

async function getProduct(slug) {
  const product = (await loadProducts()).find((p) => p.slug === slug);
  if (!product) throw httpError(404, `No product called "${slug}" in products/`);
  return product;
}

const readClaims = (slug) => readFile(path.join(PRODUCTS, slug, 'claims.md'), 'utf8').catch(() => '');

const SLUG = /^[a-z0-9][a-z0-9-]{0,40}$/;
const FIELDS = ['name', 'short', 'site', 'pitch', 'audience', 'leadQueries', 'mentionQueries'];
// Fields older product files carried before these became general settings; dropped on load and save.
const OLD_FIELDS = ['timeframe', 'maxAgeDays', 'lookBack', 'minMatch', 'scoreModel', 'draftModel'];

// How far back a pull looks: the Reddit search window, and the age cut-off after it (comment
// search ignores the window, so the cut-off still matters). A general setting, as are the models.
const LOOK_BACK = { week: 7, month: 30, '3months': 91, '6months': 182, year: 365, '2years': 730, all: Infinity, custom: null };
const DATE = /^\d{4}-\d{2}-\d{2}$/;

// Reddit's search only filters by a recent period (week, month, year or all time), so a pull asks
// for the smallest period that covers the window and drops threads posted outside it.
const searchPeriod = (days) => (days <= 7 ? 'week' : days <= 31 ? 'month' : days <= 365 ? 'year' : 'all');

function pullWindow(s) {
  if (s.lookBack === 'custom' && DATE.test(s.lookFrom || '')) {
    const from = Date.parse(`${s.lookFrom}T00:00:00Z`);
    const to = DATE.test(s.lookTo || '') ? Date.parse(`${s.lookTo}T23:59:59Z`) : Infinity;
    return { timeframe: searchPeriod((Date.now() - from) / DAY), from, to };
  }
  const days = LOOK_BACK[s.lookBack] ?? 30;
  return { timeframe: searchPeriod(days), from: Number.isFinite(days) ? Date.now() - days * DAY : -Infinity, to: Infinity };
}
const MODELS = ['haiku', 'sonnet', 'opus', 'fable'];

async function productDetail(slug) {
  const p = await getProduct(slug);
  for (const k of OLD_FIELDS) delete p[k];
  return { ...p, claims: await readClaims(slug) };
}

async function saveProduct(slug, body, { create }) {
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

async function fillFromSite(url) {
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

// ---------- settings ----------

// treg and Claude Code are checked when Settings opens and when the key changes; saving any other
// setting reuses the last check so it answers at once.
let lastCheck = null;

async function settingsView({ fresh = true } = {}) {
  const s = await getSettings();
  if (fresh || !lastCheck) {
    const [treg, claude] = await Promise.all([tregStatus().catch((e) => ({ ok: false, error: e.message })), claudeStatus()]);
    lastCheck = { treg, claude };
  }
  const { treg, claude } = lastCheck;
  const rules = await cleanupRules();
  return {
    treg: { ...treg, savedKey: mask(s.tregToken) },
    claude,
    cleanup: s.cleanup !== false,
    lookBack: s.lookBack in LOOK_BACK ? s.lookBack : 'month',
    lookFrom: s.lookFrom || null,
    lookTo: s.lookTo || null,
    minMatch: s.minMatch ?? 50,
    scoreModel: s.scoreModel || 'sonnet',
    draftModel: s.draftModel || null,
    cleanupModel: s.cleanupModel || null,
    customRules: rules.custom,
  };
}

// ---------- helpers ----------

function httpError(status, message) {
  return Object.assign(new Error(message), { status });
}

const keyOf = (product, fullname) => `${product}:${fullname}`;

// What the list needs; comments and the draft history stay on the server.
function light(t) {
  const { comments, drafts, ...rest } = t;
  const last = drafts?.at(-1);
  const lastCheck = [...(drafts || [])].reverse().find((d) => d.ruleCheck);
  // The before/after of the last cleanup, shown only while the reply is still that cleaned text.
  const cleaned = last?.raw && last.reply === t.reply ? { raw: last.raw, changes: last.changes || [] } : null;
  return {
    ...rest,
    draftCount: drafts?.length || 0,
    ruleCheck: lastCheck?.ruleCheck || null,
    ruleNote: lastCheck?.ruleNote || null,
    cleaned,
    cleanupError: last?.cleanupError || null,
    commentsLoaded: Boolean(comments),
  };
}

function textHas(t, term) {
  const squash = (s) => (s || '').toLowerCase().replace(/[^a-z0-9]/g, '');
  return squash(`${t.title} ${t.body}`).includes(squash(term));
}

async function pool(items, size, fn) {
  const results = [];
  let next = 0;
  await Promise.all(
    Array.from({ length: Math.min(size, items.length) }, async () => {
      while (next < items.length) {
        const i = next++;
        results[i] = await fn(items[i], i);
      }
    }),
  );
  return results;
}

// ---------- pull ----------

async function pull(slug) {
  if (pulling.has(slug)) throw httpError(409, 'A pull is already running for this product.');
  pulling.add(slug);
  try {
    const product = await getProduct(slug);
    const data = await store.load();
    const settings = await getSettings();
    const { timeframe, from, to } = pullWindow(settings);
    const jobs = [
      ...(product.leadQueries || []).map((q) => ({ q, kind: 'lead', filter: 'posts' })),
      ...(product.mentionQueries || []).flatMap((q) => [
        { q, kind: 'mention', filter: 'posts' },
        { q, kind: 'mention', filter: 'comments' },
      ]),
    ];

    let cost = 0;
    const failed = [];
    const found = await pool(jobs, 4, async (job) => {
      try {
        const r = await search(job.q, { filter: job.filter, timeframe });
        cost += r.cost;
        return r.items.map((t) => ({ ...t, kind: job.kind, matchedQuery: job.q }));
      } catch (e) {
        cost += e.cost || 0;
        failed.push(job.q);
        console.error(e.message);
        return [];
      }
    });

    // New threads only: not in the tracker under any status, not too old, not NSFW, and for
    // mentions, the name really appears (search matches loosely).
    const fresh = new Map();
    for (const t of found.flat()) {
      const key = keyOf(slug, t.fullname);
      if (data.threads[key] || fresh.has(key)) continue;
      if (t.nsfw) continue;
      const posted = t.createdAt ? Date.parse(t.createdAt) : null;
      if (posted && (posted < from || posted > to)) continue;
      if (t.kind === 'mention' && !textHas(t, t.matchedQuery)) continue;
      fresh.set(key, { ...t, key, product: slug });
    }

    const leads = [...fresh.values()].filter((t) => t.kind === 'lead');
    const scores = new Map();
    for (let i = 0; i < leads.length; i += 40) {
      const batch = leads.slice(i, i + 40);
      const out = await askClaude({
        system: SCORE_SYSTEM,
        prompt: scorePrompt(product, batch),
        schema: SCORE_SCHEMA,
        model: settings.scoreModel || 'sonnet',
      });
      for (const s of out.scores || []) if (batch[s.i]) scores.set(batch[s.i].key, s);
    }

    // A name like "Licking Spoons" is also an everyday phrase, so each mention is checked.
    const mentions = [...fresh.values()].filter((t) => t.kind === 'mention');
    for (let i = 0; i < mentions.length; i += 40) {
      const batch = mentions.slice(i, i + 40);
      const out = await askClaude({
        system: SCORE_SYSTEM,
        prompt: mentionPrompt(product, batch),
        schema: MENTION_SCHEMA,
        model: settings.scoreModel || 'sonnet',
      });
      for (const c of out.checks || []) {
        if (batch[c.i]) scores.set(batch[c.i].key, { match: c.aboutProduct ? 100 : 0, why: c.why });
      }
    }

    const now = new Date().toISOString();
    const minMatch = settings.minMatch ?? 50;
    let added = 0;
    let filtered = 0;
    for (const t of fresh.values()) {
      const s = scores.get(t.key);
      const match = s?.match ?? 0;
      const status = match >= minMatch ? 'new' : 'noise';
      status === 'new' ? added++ : filtered++;
      data.threads[t.key] = {
        ...t,
        match,
        why: s?.why || 'Not scored',
        status,
        firstSeenAt: now,
        reply: '',
        drafts: [],
      };
    }

    const summary = { product: slug, at: now, searches: jobs.length, failed, found: fresh.size, added, filtered, costUsd: Number(cost.toFixed(5)) };
    data.pulls.push(summary);
    data.pulls = data.pulls.slice(-200);
    await store.save();
    return summary;
  } finally {
    pulling.delete(slug);
  }
}

// ---------- context and drafts ----------

async function context(key, { refresh = false } = {}) {
  const data = await store.load();
  const t = data.threads[key];
  if (!t) throw httpError(404, 'That thread is no longer in the tracker.');
  let cost = 0;
  let commentsError = null;

  const stale = !t.comments || Date.now() - Date.parse(t.comments.fetchedAt) > COMMENTS_TTL;
  if (refresh || stale) {
    try {
      const r = await threadComments(t.threadUrl);
      cost += r.cost;
      t.comments = { fetchedAt: new Date().toISOString(), rows: r.comments };
    } catch (e) {
      cost += e.cost || 0;
      commentsError = "Reddit didn't send the comments. Retry, or open the thread.";
      console.error(e.message);
    }
  }

  const sub = t.subreddit.toLowerCase();
  const cached = data.subreddits[sub];
  if (!cached || Date.now() - Date.parse(cached.fetchedAt) > RULES_TTL) {
    try {
      const r = await subredditInfo(t.subreddit);
      cost += r.cost;
      data.subreddits[sub] = { ...r.info, fetchedAt: new Date().toISOString() };
    } catch (e) {
      cost += e.cost || 0;
      console.error(e.message);
    }
  }

  await store.save();
  return {
    comments: t.comments?.rows || null,
    commentsFetchedAt: t.comments?.fetchedAt || null,
    commentsError,
    subreddit: data.subreddits[sub] || null,
    costUsd: Number(cost.toFixed(5)),
  };
}

async function draft(key, note) {
  if (drafting.has(key)) throw httpError(409, 'Already drafting this one.');
  drafting.add(key);
  try {
    const ctx = await context(key);
    const data = await store.load();
    const t = data.threads[key];
    const product = await getProduct(t.product);
    const claims = await readClaims(t.product);
    const previous = note && t.reply ? t.reply : null;
    const out = await askClaude({
      system: DRAFT_SYSTEM,
      prompt: draftPrompt({ product, claims, thread: t, comments: ctx.comments, rules: ctx.subreddit?.rules, previous, note }),
      schema: DRAFT_SCHEMA,
      model: (await getSettings()).draftModel || undefined,
    });
    const entry = { at: new Date().toISOString(), note: note || '', ...out };

    // Second round: the cleanup rules edit the finished draft on its own, as a separate pass.
    if ((await getSettings()).cleanup !== false) {
      try {
        const c = await cleanUp(out.reply, { model: await cleanupModel() });
        Object.assign(entry, { raw: out.reply, reply: c.reply, changes: c.changes, customRules: c.customRules });
      } catch (e) {
        entry.cleanupError = `The cleanup round failed, so this is the first draft: ${e.message}`;
      }
    }

    t.drafts = [...(t.drafts || []), entry];
    t.reply = entry.reply;
    await store.save();
    return { thread: light(t), draft: entry };
  } finally {
    drafting.delete(key);
  }
}

// The cleanup round's model: its own setting, else the replies model, else Claude Code's default.
async function cleanupModel() {
  const s = await getSettings();
  return s.cleanupModel || s.draftModel || undefined;
}

/** Runs only the cleanup round, on whatever is in the reply box (your own writing included). */
async function cleanupReply(key, text) {
  if (!text?.trim()) throw httpError(400, 'There’s nothing to clean up yet.');
  if (drafting.has(key)) throw httpError(409, 'Already working on this one.');
  drafting.add(key);
  try {
    const data = await store.load();
    const t = data.threads[key];
    if (!t) throw httpError(404, 'That thread is no longer in the tracker.');
    const c = await cleanUp(text, { model: await cleanupModel() });
    t.drafts = [...(t.drafts || []), { at: new Date().toISOString(), note: 'cleanup', raw: text, reply: c.reply, changes: c.changes, customRules: c.customRules }];
    t.reply = c.reply;
    await store.save();
    return { thread: light(t) };
  } finally {
    drafting.delete(key);
  }
}

async function update(key, patch) {
  const data = await store.load();
  const t = data.threads[key];
  if (!t) throw httpError(404, 'That thread is no longer in the tracker.');
  const now = new Date().toISOString();
  if (typeof patch.reply === 'string') t.reply = patch.reply;
  if (typeof patch.commentUrl === 'string') t.commentUrl = patch.commentUrl.trim() || null;
  if (patch.status) {
    if (!['new', 'posted', 'ignored'].includes(patch.status)) throw httpError(400, `Unknown status "${patch.status}"`);
    t.status = patch.status;
    if (patch.status === 'posted') t.postedAt = now;
    if (patch.status === 'ignored') t.ignoredAt = now;
    if (patch.status === 'new') {
      delete t.postedAt;
      delete t.ignoredAt;
      if (typeof patch.commentUrl !== 'string') delete t.commentUrl;
    }
  }
  await store.save();
  return light(t);
}

// ---------- http ----------

const TYPES = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.css': 'text/css; charset=utf-8', '.svg': 'image/svg+xml' };

async function serveStatic(req, res, pathname) {
  const file = path.normalize(path.join(PUBLIC, pathname === '/' ? 'index.html' : pathname));
  if (!file.startsWith(PUBLIC)) throw httpError(404, 'Not found');
  const body = await readFile(file).catch(() => null);
  if (!body) throw httpError(404, 'Not found');
  res.writeHead(200, { 'content-type': TYPES[path.extname(file)] || 'application/octet-stream', 'cache-control': 'no-store' });
  res.end(body);
}

async function readJson(req) {
  let raw = '';
  for await (const chunk of req) {
    raw += chunk;
    if (raw.length > 1_000_000) throw httpError(413, 'Request too large');
  }
  if (!raw) return {};
  try {
    return JSON.parse(raw);
  } catch {
    throw httpError(400, 'Request body is not JSON');
  }
}

function send(res, status, body) {
  res.writeHead(status, { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store' });
  res.end(JSON.stringify(body));
}

async function route(req, res) {
  const url = new URL(req.url, `http://${req.headers.host}`);
  const p = url.pathname;
  const m = p.match(/^\/api\/threads\/([^/]+)(\/context|\/draft|\/cleanup)?$/);
  const pm = p.match(/^\/api\/products\/([^/]+)$/);

  if (p === '/api/health') return send(res, 200, { ok: true, app: 'leads', version: VERSION });

  if (p === '/api/products' && req.method === 'GET') {
    const products = await loadProducts();
    return send(res, 200, {
      products: products.map(({ slug, name, short, site, leadQueries, mentionQueries }) => ({
        slug, name, short: short || name, site: site || '', searches: leadQueries?.length || 0, names: mentionQueries?.length || 0,
      })),
    });
  }
  if (p === '/api/products' && req.method === 'POST') {
    const body = await readJson(req);
    return send(res, 200, { product: await saveProduct(String(body.slug || ''), body, { create: true }) });
  }
  if (pm && req.method === 'GET') return send(res, 200, { product: await productDetail(decodeURIComponent(pm[1])) });
  if (pm && req.method === 'PUT') return send(res, 200, { product: await saveProduct(decodeURIComponent(pm[1]), await readJson(req), { create: false }) });
  if (p === '/api/fill-product' && req.method === 'POST') return send(res, 200, await fillFromSite((await readJson(req)).url));

  if (p === '/api/settings' && req.method === 'GET') return send(res, 200, await settingsView());
  if (p === '/api/cleanup-rules' && req.method === 'GET') return send(res, 200, await cleanupRules());
  if (p === '/api/cleanup-rules' && req.method === 'PUT') return send(res, 200, await saveCleanupRules((await readJson(req)).rules));
  if (p === '/api/cleanup-rules' && req.method === 'DELETE') return send(res, 200, await resetCleanupRules());
  if (p === '/api/settings' && req.method === 'PUT') {
    const body = await readJson(req);
    const patch = {};
    if ('tregToken' in body) {
      const token = body.tregToken ? String(body.tregToken).trim() : null;
      if (token) {
        const check = await tregStatus(token);
        if (!check.ok) throw httpError(400, check.error);
      }
      patch.tregToken = token;
    }
    if ('cleanup' in body) patch.cleanup = Boolean(body.cleanup);
    if ('lookBack' in body) {
      if (!(body.lookBack in LOOK_BACK)) throw httpError(400, `Pick one of ${Object.keys(LOOK_BACK).join(', ')}.`);
      patch.lookBack = body.lookBack;
    }
    for (const k of ['lookFrom', 'lookTo']) {
      if (!(k in body)) continue;
      if (body[k] && !DATE.test(body[k])) throw httpError(400, 'Dates look like 2026-12-31.');
      patch[k] = body[k] || null;
    }
    const custom = { ...(await getSettings()), ...patch };
    if (custom.lookBack === 'custom') {
      const today = new Date().toISOString().slice(0, 10);
      if (!custom.lookFrom) throw httpError(400, 'Pick the first day to look from.');
      if (custom.lookFrom > today) throw httpError(400, 'The first day can’t be in the future.');
      if (custom.lookTo && custom.lookTo < custom.lookFrom) throw httpError(400, 'The last day comes before the first day.');
    }
    if ('minMatch' in body) {
      const n = Number(body.minMatch);
      if (!Number.isFinite(n) || n < 0 || n > 100) throw httpError(400, 'The match cut-off is a number from 0 to 100.');
      patch.minMatch = Math.round(n);
    }
    if ('scoreModel' in body) {
      if (!MODELS.includes(body.scoreModel)) throw httpError(400, `Pick one of ${MODELS.join(', ')}.`);
      patch.scoreModel = body.scoreModel;
    }
    for (const k of ['draftModel', 'cleanupModel']) {
      if (!(k in body)) continue;
      if (body[k] && !MODELS.includes(body[k])) throw httpError(400, `Pick one of ${MODELS.join(', ')}, or leave it on the default.`);
      patch[k] = body[k] || null;
    }
    await saveSettings(patch);
    return send(res, 200, await settingsView({ fresh: 'tregToken' in body }));
  }

  if (p === '/api/threads' && req.method === 'GET') {
    const slug = url.searchParams.get('product');
    const data = await store.load();
    const threads = Object.values(data.threads).filter((t) => t.product === slug).map(light);
    const lastPull = data.pulls.filter((x) => x.product === slug).at(-1) || null;
    return send(res, 200, { threads, lastPull, pulling: pulling.has(slug) });
  }

  if (p === '/api/pull' && req.method === 'POST') {
    const { product } = await readJson(req);
    return send(res, 200, await pull(product));
  }

  if (m) {
    const key = decodeURIComponent(m[1]);
    if (m[2] === '/context' && req.method === 'GET') return send(res, 200, await context(key, { refresh: url.searchParams.has('refresh') }));
    if (m[2] === '/draft' && req.method === 'POST') {
      const { note } = await readJson(req);
      return send(res, 200, await draft(key, (note || '').trim()));
    }
    if (m[2] === '/cleanup' && req.method === 'POST') return send(res, 200, await cleanupReply(key, (await readJson(req)).text));
    if (!m[2] && req.method === 'PATCH') return send(res, 200, { thread: await update(key, await readJson(req)) });
  }

  if (p.startsWith('/api/')) throw httpError(404, 'Unknown endpoint');
  if (req.method === 'GET') return serveStatic(req, res, p);
  throw httpError(405, 'Method not allowed');
}

// The server listens on this machine only, but any website open in the browser can still send
// requests to localhost. So it answers only to its own address (which stops DNS rebinding), and the
// API only to its own page: a request another site starts would spend treg credit or Claude usage.
const OWN = new Set([`localhost:${PORT}`, `127.0.0.1:${PORT}`]);

function allowed(req) {
  if (!OWN.has(req.headers.host)) return false;
  if (!req.url.startsWith('/api/')) return true;
  const site = req.headers['sec-fetch-site'];
  if (site && site !== 'same-origin' && site !== 'none') return false;
  const origin = req.headers.origin;
  return !origin || OWN.has(origin.replace(/^http:\/\//, ''));
}

const server = http.createServer(async (req, res) => {
  try {
    if (!allowed(req)) throw httpError(403, `Only the dashboard's own page, at http://localhost:${PORT}, can use this server.`);
    await route(req, res);
  } catch (e) {
    if (!e.status) console.error(e);
    send(res, e.status || 500, { error: e.message });
  }
});
server.requestTimeout = 0; // pulls and drafts wait on Claude Code for a minute or more
server.listen(PORT, '127.0.0.1', () => console.log(`Leads on http://localhost:${PORT}`));
