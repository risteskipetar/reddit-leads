// One thread at a time: its comments and subreddit rules, drafting a reply, the cleanup round,
// and status changes. The list the page gets leaves out comments and the draft history.
import { store } from './store.mjs';
import { threadComments, subredditInfo } from './reddit.mjs';
import { askClaude } from './claude.mjs';
import { getSettings } from './settings.mjs';
import { cleanUp } from './cleanup.mjs';
import { getProduct, readClaims } from './products.mjs';
import { httpError } from './http.mjs';
import { DRAFT_SYSTEM, DRAFT_SCHEMA, draftPrompt } from './prompts.mjs';

const DAY = 86_400_000;
const RULES_TTL = 7 * DAY;
const COMMENTS_TTL = 60 * 60_000;
const drafting = new Set();

export const keyOf = (product, fullname) => `${product}:${fullname}`;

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

/** A product's threads for the page, and its last pull. */
export async function listThreads(slug) {
  const data = await store.load();
  return {
    threads: Object.values(data.threads).filter((t) => t.product === slug).map(light),
    lastPull: data.pulls.filter((x) => x.product === slug).at(-1) || null,
  };
}

/** The thread's comments (fetched again after an hour) and its subreddit's rules (after a week). */
export async function context(key, { refresh = false } = {}) {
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

export async function draft(key, note) {
  if (drafting.has(key)) throw httpError(409, 'Already drafting this one.');
  drafting.add(key);
  try {
    const ctx = await context(key);
    const data = await store.load();
    const t = data.threads[key];
    const product = await getProduct(t.product);
    const claims = await readClaims(t.product);
    const previous = note && t.reply ? t.reply : null;
    const settings = await getSettings();
    const out = await askClaude({
      system: DRAFT_SYSTEM,
      prompt: draftPrompt({ product, claims, thread: t, comments: ctx.comments, rules: ctx.subreddit?.rules, previous, note, length: settings.replyLength }),
      schema: DRAFT_SCHEMA,
      model: settings.draftModel || undefined,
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
export async function cleanupReply(key, text) {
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

/** Saves the reply box, the link to your comment, or a status: new, posted or ignored. */
export async function update(key, patch) {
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
