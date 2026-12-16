// Pull new: search Reddit for a product's phrases and names, drop every thread already in the
// tracker (whatever its status), too old or NSFW, then let Claude Code score what's left. Leads
// that pass are looked up once more, and the locked or archived ones go to Ignored.
// One pull per product at a time.
import { store } from './store.mjs';
import { search, postStates } from './reddit.mjs';
import { askClaude } from './claude.mjs';
import { getSettings, LOOK_BACK, DATE } from './settings.mjs';
import { getProduct } from './products.mjs';
import { keyOf } from './threads.mjs';
import { httpError } from './http.mjs';
import { SCORE_SYSTEM, SCORE_SCHEMA, scorePrompt, MENTION_SCHEMA, mentionPrompt } from './prompts.mjs';

const DAY = 86_400_000;
const pulling = new Set();

export const isPulling = (slug) => pulling.has(slug);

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

function textHas(t, term) {
  const squash = (s) => (s || '').toLowerCase().replace(/[^a-z0-9]/g, '');
  return squash(`${t.title} ${t.body}`).includes(squash(term));
}

// Runs fn over items, at most `size` at a time.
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

export async function pull(slug) {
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

    const minMatch = settings.minMatch ?? 50;
    const passes = (t) => (scores.get(t.key)?.match ?? 0) >= minMatch;

    // Search results don't say whether a thread still takes replies, so the leads that pass are
    // looked up, 5 to a call (about 0.1¢ a thread). A failed lookup leaves its leads in Leads.
    const passing = [...fresh.values()].filter((t) => t.kind === 'lead' && passes(t));
    const batches = [];
    for (let i = 0; i < passing.length; i += 5) batches.push(passing.slice(i, i + 5));
    const closedAs = new Map();
    let unchecked = 0;
    await pool(batches, 4, async (batch) => {
      try {
        const r = await postStates(batch.map((t) => t.fullname));
        cost += r.cost;
        for (const t of batch) {
          const s = r.states.get(t.fullname);
          if (s?.locked) closedAs.set(t.key, 'locked');
          else if (s?.archived) closedAs.set(t.key, 'archived');
        }
      } catch (e) {
        cost += e.cost || 0;
        unchecked += batch.length;
        console.error(e.message);
      }
    });

    const now = new Date().toISOString();
    let added = 0;
    let filtered = 0;
    for (const t of fresh.values()) {
      const s = scores.get(t.key);
      const closed = closedAs.get(t.key);
      const status = passes(t) && !closed ? 'new' : 'noise';
      if (status === 'new') added++;
      else if (!closed) filtered++;
      data.threads[t.key] = {
        ...t,
        match: s?.match ?? 0,
        why: s?.why || 'Not scored',
        status,
        ...(closed && { closed }),
        firstSeenAt: now,
        reply: '',
        drafts: [],
      };
    }

    const summary = {
      product: slug,
      at: now,
      searches: jobs.length,
      failed,
      found: fresh.size,
      added,
      filtered,
      closed: closedAs.size,
      unchecked,
      costUsd: Number(cost.toFixed(5)),
    };
    data.pulls.push(summary);
    data.pulls = data.pulls.slice(-200);
    await store.save();
    return summary;
  } finally {
    pulling.delete(slug);
  }
}
