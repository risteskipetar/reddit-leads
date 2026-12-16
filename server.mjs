#!/usr/bin/env node
// Reddit Leads: a local dashboard of Reddit threads worth replying to. This file is the HTTP server:
// who may call it and which route does what. The work happens in lib/: products, pulls, threads
// (comments, drafts, the cleanup round), settings, and the treg and Claude Code calls.
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import { httpError, readJson, send, serveStatic } from './lib/http.mjs';
import { productList, productDetail, saveProduct, fillFromSite } from './lib/products.mjs';
import { settingsView, changeSettings } from './lib/settings-api.mjs';
import { cleanupRules, saveCleanupRules, resetCleanupRules } from './lib/cleanup.mjs';
import { pull, isPulling } from './lib/pull.mjs';
import { listThreads, context, draft, cleanupReply, update } from './lib/threads.mjs';

const PORT = Number(process.env.LEADS_PORT || 43917);
const VERSION = 3;

// Started from a skill or launchd, PATH can miss where treg and claude live.
process.env.PATH = [path.join(os.homedir(), '.local/bin'), '/opt/homebrew/bin', '/usr/local/bin', process.env.PATH].join(':');

async function route(req, res) {
  const url = new URL(req.url, `http://${req.headers.host}`);
  const p = url.pathname;
  const m = p.match(/^\/api\/threads\/([^/]+)(\/context|\/draft|\/cleanup)?$/);
  const pm = p.match(/^\/api\/products\/([^/]+)$/);

  if (p === '/api/health') return send(res, 200, { ok: true, app: 'leads', version: VERSION });

  if (p === '/api/products' && req.method === 'GET') return send(res, 200, { products: await productList() });
  if (p === '/api/products' && req.method === 'POST') {
    const body = await readJson(req);
    return send(res, 200, { product: await saveProduct(String(body.slug || ''), body, { create: true }) });
  }
  if (pm && req.method === 'GET') return send(res, 200, { product: await productDetail(decodeURIComponent(pm[1])) });
  if (pm && req.method === 'PUT') return send(res, 200, { product: await saveProduct(decodeURIComponent(pm[1]), await readJson(req), { create: false }) });
  if (p === '/api/fill-product' && req.method === 'POST') return send(res, 200, await fillFromSite((await readJson(req)).url));

  if (p === '/api/settings' && req.method === 'GET') return send(res, 200, await settingsView());
  if (p === '/api/settings' && req.method === 'PUT') return send(res, 200, await changeSettings(await readJson(req)));
  if (p === '/api/cleanup-rules' && req.method === 'GET') return send(res, 200, await cleanupRules());
  if (p === '/api/cleanup-rules' && req.method === 'PUT') return send(res, 200, await saveCleanupRules((await readJson(req)).rules));
  if (p === '/api/cleanup-rules' && req.method === 'DELETE') return send(res, 200, await resetCleanupRules());

  if (p === '/api/threads' && req.method === 'GET') {
    const slug = url.searchParams.get('product');
    return send(res, 200, { ...(await listThreads(slug)), pulling: isPulling(slug) });
  }
  if (p === '/api/pull' && req.method === 'POST') return send(res, 200, await pull((await readJson(req)).product));

  if (m) {
    const key = decodeURIComponent(m[1]);
    if (m[2] === '/context' && req.method === 'GET') return send(res, 200, await context(key, { refresh: url.searchParams.has('refresh') }));
    if (m[2] === '/draft' && req.method === 'POST') return send(res, 200, await draft(key, ((await readJson(req)).note || '').trim()));
    if (m[2] === '/cleanup' && req.method === 'POST') return send(res, 200, await cleanupReply(key, (await readJson(req)).text));
    if (!m[2] && req.method === 'PATCH') return send(res, 200, { thread: await update(key, await readJson(req)) });
  }

  if (p.startsWith('/api/')) throw httpError(404, 'Unknown endpoint');
  if (req.method === 'GET') return serveStatic(res, p);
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
