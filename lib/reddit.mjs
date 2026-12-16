// Turns the providers' Reddit shapes into the tracker's one thread shape, looks up whether posts
// still take replies, and fetches the context a reply needs: the thread's comments and the
// subreddit's rules.
import { tregCall } from './treg.mjs';

const REDDIT = 'https://www.reddit.com';
const SEARCH = 'scrapecreators.reddit.search.posts';
const COMMENTS = 'crawl4ai.reddit.post.comments';
const SUBREDDIT = 'scrapecreators.x.v1-reddit-subreddit-details';
const DETAILS = 'tikhub.x.reddit-app-fetch-post-details-batch';

const iso = (seconds) => (seconds ? new Date(seconds * 1000).toISOString() : null);

function fromPost(p) {
  const url = p.permalink ? `${REDDIT}${p.permalink}` : p.url;
  return {
    fullname: p.name || `t3_${p.id}`,
    source: 'post',
    subreddit: p.subreddit,
    author: p.author,
    title: p.title || '',
    body: p.selftext || '',
    url,
    threadUrl: url,
    createdAt: p.created_at_iso || iso(p.created_utc ?? p.created),
    score: p.score ?? p.ups ?? 0,
    numComments: p.num_comments ?? 0,
    nsfw: Boolean(p.over_18),
  };
}

function fromComment(c) {
  return {
    fullname: c.id?.startsWith('t1_') ? c.id : `t1_${c.id}`,
    source: 'comment',
    subreddit: c.subreddit?.name,
    author: c.author,
    title: c.post?.title || '',
    body: c.body || '',
    url: c.url,
    threadUrl: c.post?.url || c.url,
    createdAt: c.created_at_iso,
    score: c.votes ?? 0,
    numComments: c.post?.num_comments ?? 0,
    nsfw: Boolean(c.post?.nsfw || c.subreddit?.nsfw),
  };
}

/** One keyword search, posts or comments. Returns { items, cost }. */
export async function search(query, { filter = 'posts', timeframe = 'month' } = {}) {
  const { data, cost } = await tregCall(SEARCH, {
    query: { query, sort: 'relevance', timeframe, filter, trim: 'true' },
  });
  if (data?.success === false) throw Object.assign(new Error(`Search for "${query}" failed`), { cost });
  const items = filter === 'comments' ? (data.comments || []).map(fromComment) : (data.posts || []).map(fromPost);
  return { items: items.filter((t) => t.subreddit && t.url), cost };
}

/**
 * Whether posts are locked or archived, which search results don't say. Takes up to 5 fullnames
 * (t3_…) and returns { states: Map(fullname → { locked, archived }), cost }. A post Reddit no
 * longer has is left out of the map.
 */
export async function postStates(fullnames) {
  const { data, cost } = await tregCall(DETAILS, { query: { post_ids: fullnames.join(','), need_format: 'false' } });
  const posts = data?.data?.postsInfoByIds;
  if (!Array.isArray(posts)) throw Object.assign(new Error(`Post lookup failed: ${String(data?.message || 'no posts in the answer').slice(0, 200)}`), { cost });
  const states = new Map();
  for (const p of posts) if (p?.id) states.set(p.id, { locked: Boolean(p.isLocked), archived: Boolean(p.isArchived) });
  return { states, cost };
}

/** Every comment on a thread, in reading order. */
export async function threadComments(threadUrl) {
  const { data, cost } = await tregCall(COMMENTS, { body: { url: threadUrl, limit: 150, sort: 'top' } });
  const rows = data?.rows || data?.data?.rows || [];
  return {
    cost,
    comments: rows.map((r) => ({
      author: r.author,
      score: r.score ?? 0,
      depth: r.depth ?? 0,
      text: r.text || '',
      createdAt: r.created,
      url: r.url,
    })),
  };
}

/** The subreddit's rules and size. Served from the provider's cache when under 7 days old. */
export async function subredditInfo(name) {
  const { data, cost } = await tregCall(SUBREDDIT, { query: { subreddit: name, cache_max_age: '7d' } });
  return {
    cost,
    info: {
      name: data?.display_name || name,
      rules: data?.rules || '',
      description: data?.description || '',
      subscribers: data?.subscribers ?? null,
      weeklyActive: data?.weekly_active_users ?? null,
    },
  };
}
