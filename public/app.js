// Leads dashboard. Plain JS: the server owns the data, this file draws it and sends changes.

const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);
const $ = (sel, el = document) => el.querySelector(sel);

const VIEWS = [
  { id: 'leads', label: 'Leads', icon: 'ti-target-arrow' },
  { id: 'mentions', label: 'Mentions', icon: 'ti-at' },
  { id: 'posted', label: 'Posted', icon: 'ti-message-check' },
  { id: 'ignored', label: 'Ignored', icon: 'ti-eye-off' },
];
const SETUP = [
  { id: 'products', label: 'Products', icon: 'ti-box' },
  { id: 'settings', label: 'Settings', icon: 'ti-settings' },
];
const isSetup = (view) => SETUP.some((v) => v.id === view);

const state = {
  editing: null, // product slug being edited, or 'new'
  editor: null, // { product, fillNote } while the form is open
  filling: false,
  saving: false,
  settings: null,
  products: [],
  product: localStorage.getItem('leads.product'),
  view: localStorage.getItem('leads.view') || 'leads',
  filter: 'new',
  sort: localStorage.getItem('leads.sort') || 'match',
  threads: [],
  lastPull: null,
  pulling: false,
  open: new Set(),
  expanded: new Set(),
  posting: new Set(),
  ctx: {},
  busy: {},
  notes: {},
};

// ---------- data ----------

async function api(path, { method = 'GET', body } = {}) {
  const res = await fetch(path, {
    method,
    headers: body ? { 'content-type': 'application/json' } : undefined,
    body: body ? JSON.stringify(body) : undefined,
  });
  const json = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(json.error || `The server answered ${res.status}.`);
  return json;
}

const product = () => state.products.find((p) => p.slug === state.product);
const thread = (key) => state.threads.find((t) => t.key === key);
const hasReply = (t) => Boolean(t.reply && t.reply.trim());

async function loadProducts() {
  const { products } = await api('/api/products');
  state.products = products;
  if (!products.some((p) => p.slug === state.product)) state.product = products[0]?.slug || null;
}

async function loadThreads() {
  if (!state.product) return;
  const r = await api(`/api/threads?product=${encodeURIComponent(state.product)}`);
  state.threads = r.threads;
  state.lastPull = r.lastPull;
  state.pulling = r.pulling;
  if (r.pulling) setTimeout(() => loadThreads().then(render), 4000);
}

function replaceThread(t) {
  const i = state.threads.findIndex((x) => x.key === t.key);
  if (i >= 0) state.threads[i] = { ...state.threads[i], ...t };
}

// ---------- formatting ----------

function ago(iso) {
  if (!iso) return '';
  const s = (Date.now() - Date.parse(iso)) / 1000;
  if (s < 60) return 'just now';
  if (s < 3600) return `${Math.floor(s / 60)} min ago`;
  if (s < 86400) return `${Math.floor(s / 3600)} h ago`;
  if (s < 86400 * 30) return `${Math.floor(s / 86400)} d ago`;
  return new Date(iso).toLocaleDateString(undefined, { day: 'numeric', month: 'short', year: 'numeric' });
}

const cents = (usd) => `${(usd * 100).toFixed(1)}¢`;

function inView(t, view) {
  if (view === 'leads') return t.kind === 'lead' && t.status === 'new';
  if (view === 'mentions') return t.kind === 'mention' && t.status === 'new';
  if (view === 'posted') return t.status === 'posted';
  return t.status === 'ignored' || t.status === 'noise';
}

const splitByReply = () => state.view === 'leads' || state.view === 'mentions';

function visible() {
  let list = state.threads.filter((t) => inView(t, state.view));
  if (splitByReply()) {
    // An open card stays put when drafting moves it from New to Drafted.
    list = list.filter((t) => state.open.has(t.key) || (state.filter === 'drafted' ? hasReply(t) : !hasReply(t)));
  }
  const newest = (a, b) => Date.parse(b.createdAt || 0) - Date.parse(a.createdAt || 0);
  if (state.view === 'posted') return list.sort((a, b) => Date.parse(b.postedAt || 0) - Date.parse(a.postedAt || 0));
  // Your own ignores first, newest first; then what Claude Code sorted out, closest calls first.
  if (state.view === 'ignored') {
    return list.sort((a, b) => (b.ignoredAt ? 1 : 0) - (a.ignoredAt ? 1 : 0) || Date.parse(b.ignoredAt || 0) - Date.parse(a.ignoredAt || 0) || b.match - a.match);
  }
  return list.sort(state.sort === 'newest' ? newest : (a, b) => b.match - a.match || newest(a, b));
}

// ---------- toasts ----------

function toast(text, kind = 'ok') {
  const el = document.createElement('div');
  el.className = `toast toast--${kind}`;
  el.innerHTML = `<i class="ti ${kind === 'error' ? 'ti-alert-circle' : 'ti-circle-check'}" aria-hidden="true"></i><span>${esc(text)}</span>`;
  $('#toasts').append(el);
  setTimeout(() => el.remove(), kind === 'error' ? 9000 : 5000);
}

// ---------- sidebar ----------

function renderSidebar() {
  const sel = $('#product');
  sel.innerHTML = state.products.length
    ? state.products.map((p) => `<option value="${esc(p.slug)}" ${p.slug === state.product ? 'selected' : ''}>${esc(p.short)}</option>`).join('')
    : '<option value="">No products yet</option>';
  sel.disabled = !state.products.length;

  const navBtn = (v, n) => `<button type="button" data-view="${v.id}" ${v.id === state.view ? 'aria-current="page"' : ''}>
      <i class="ti ${v.icon}" aria-hidden="true"></i>${v.label}<span class="count">${n || ''}</span></button>`;
  const trouble = state.settings && (!state.settings.treg.ok || !state.settings.claude.ok);
  $('#nav').innerHTML = `${VIEWS.map((v) => navBtn(v, state.threads.filter((t) => inView(t, v.id)).length)).join('')}
    <div class="nav__label">Setup</div>
    ${SETUP.map((v) => navBtn(v, v.id === 'settings' && trouble ? '<i class="ti ti-alert-circle warn" title="Something needs setting up"></i>' : '')).join('')}`;

  const btn = $('#pull');
  btn.setAttribute('aria-busy', state.pulling ? 'true' : 'false');
  btn.disabled = !state.product;
  btn.innerHTML = state.pulling
    ? '<span class="spin" aria-hidden="true"></span><span>Pulling…</span>'
    : '<i class="ti ti-refresh" aria-hidden="true"></i><span>Pull new</span>';

  const lp = state.lastPull;
  $('#last-pull').textContent = state.pulling
    ? 'Searching Reddit, then Claude Code sorts what it finds. About a minute.'
    : lp
      ? `Last pull ${ago(lp.at)} · ${lp.added} new · ${cents(lp.costUsd)}`
      : 'Searches Reddit through treg, about 3¢ a pull.';
}

// ---------- main ----------

const COPY = {
  leads: (p) => ['Leads', `Threads where someone could use ${p?.short || 'your product'}. You reply from your own account.`],
  mentions: (p) => ['Mentions', `Posts and comments that name ${p?.name || 'your product'}.`],
  posted: () => ['Posted', 'Replies you posted, with a link to each one.'],
  ignored: () => ['Ignored', 'Threads you ignored, and the ones Claude Code sorted out as a poor fit.'],
};

function emptyHTML() {
  const pulled = Boolean(state.lastPull);
  const [icon, title, text] = (() => {
    if (state.view === 'leads' && !pulled && state.settings && !state.settings.treg.ok) return ['ti-plug-connected', 'Connect treg first', 'Pulls search Reddit through treg. Add your treg key in Settings, then choose Pull new.'];
    if (state.view === 'leads' && state.filter === 'drafted') return ['ti-pencil', 'No drafts', 'Open a thread and choose Draft reply.'];
    if (state.view === 'leads' && !pulled) return ['ti-radar-2', 'No threads yet', `Pull new searches Reddit for threads where someone could use ${product()?.short || 'your product'}, then Claude Code keeps the good ones.`];
    if (state.view === 'leads') return ['ti-check', 'Nothing new', 'Every thread so far is drafted, posted or ignored. Pull new to search again.'];
    if (state.view === 'mentions' && state.filter === 'drafted') return ['ti-pencil', 'No drafts', 'Open a mention and choose Draft reply.'];
    if (state.view === 'mentions') return ['ti-at', 'No mentions', 'Each pull also searches posts and comments for your product’s name.'];
    if (state.view === 'posted') return ['ti-message-check', 'Nothing posted yet', 'After you post a reply on Reddit, choose Mark posted so it’s tracked here.'];
    return ['ti-eye-off', 'Nothing ignored', 'Threads you ignore, and ones Claude Code sorts out, land here.'];
  })();
  return `<div class="empty"><i class="ti ${icon}" aria-hidden="true"></i><h2>${title}</h2><p>${esc(text)}</p></div>`;
}

function renderMain() {
  if (state.view === 'products') return renderProducts();
  if (state.view === 'settings') return renderSettings();
  if (!state.products.length) {
    $('#main').innerHTML = `<div class="main__inner"><div class="empty"><i class="ti ti-box" aria-hidden="true"></i><h2>Add your first product</h2>
      <p>Tell it what you sell, or let Claude Code read your website, and it knows which Reddit threads to look for.</p>
      <button class="btn" type="button" data-action="new-product"><i class="ti ti-plus" aria-hidden="true"></i>New product</button></div></div>`;
    return;
  }
  const [title, sub] = COPY[state.view](product());
  const inThis = state.threads.filter((t) => inView(t, state.view));
  const nDrafted = inThis.filter(hasReply).length;
  const list = visible();

  const seg = splitByReply()
    ? `<div class="seg" role="group" aria-label="Filter">
        <button type="button" data-filter="new" aria-pressed="${state.filter === 'new'}">New<span class="count">${inThis.length - nDrafted}</span></button>
        <button type="button" data-filter="drafted" aria-pressed="${state.filter === 'drafted'}">Drafted<span class="count">${nDrafted}</span></button>
      </div>`
    : '';
  const sort =
    state.view === 'leads' || state.view === 'mentions'
      ? `<select class="select" id="sort" aria-label="Sort">
          <option value="match" ${state.sort === 'match' ? 'selected' : ''}>Best match</option>
          <option value="newest" ${state.sort === 'newest' ? 'selected' : ''}>Newest</option>
        </select>`
      : '';

  $('#main').innerHTML = `<div class="main__inner">
    <header class="head"><div><h1>${esc(title)}</h1><p>${esc(sub)}</p></div><div class="spacer"></div><div class="toolbar">${seg}${sort}</div></header>
    <section class="list">${list.length ? list.map(cardHTML).join('') : emptyHTML()}</section>
  </div>`;
}

// Reply boxes grow with the draft so the whole reply reads without scrolling.
function fit(textarea) {
  textarea.style.height = 'auto';
  textarea.style.height = `${Math.min(textarea.scrollHeight + 2, 520)}px`;
}
const fitAll = () => document.querySelectorAll('textarea[data-reply]').forEach(fit);

function render() {
  renderSidebar();
  renderMain();
  fitAll();
}

function replaceCard(key) {
  const el = document.querySelector(`article[data-key="${CSS.escape(key)}"]`);
  const t = thread(key);
  if (el && t) el.outerHTML = cardHTML(t);
  renderSidebar();
  fitAll();
}

// ---------- cards ----------

function ruleChip(check) {
  if (check === 'ok') return '<span class="chip chip--ok">Rules allow it</span>';
  if (check === 'careful') return '<span class="chip chip--careful">Check the rules</span>';
  if (check === 'not_allowed') return '<span class="chip chip--no">Not allowed here</span>';
  return '';
}

function cardHTML(t) {
  const open = state.open.has(t.key);
  const full = state.expanded.has(t.key);
  const body = t.body || '';
  const long = body.length > 320 || body.split('\n').length > 4;
  const isComment = t.source === 'comment';
  const title = isComment ? `Comment in “${t.title || 'a thread'}”` : t.title;

  let foot = '';
  if (t.status === 'new') {
    foot = `<button class="btn btn--ghost btn--sm" type="button" data-action="ignore" data-key="${esc(t.key)}"><i class="ti ti-eye-off" aria-hidden="true"></i>Ignore</button>
      <button class="btn btn--sm" type="button" data-action="reply" data-key="${esc(t.key)}" aria-expanded="${open}">
        <i class="ti ${open ? 'ti-chevron-up' : 'ti-message-2'}" aria-hidden="true"></i>${open ? 'Close' : hasReply(t) ? 'Open draft' : 'Reply'}</button>`;
  } else if (t.status === 'posted') {
    foot = `${t.commentUrl ? `<a class="btn btn--ghost btn--sm" href="${esc(t.commentUrl)}" target="_blank" rel="noopener"><i class="ti ti-external-link" aria-hidden="true"></i>Your comment</a>` : ''}
      <button class="btn btn--ghost btn--sm" type="button" data-action="restore" data-key="${esc(t.key)}">Move back</button>`;
  } else {
    foot = `<button class="btn btn--sm" type="button" data-action="restore" data-key="${esc(t.key)}"><i class="ti ti-arrow-back-up" aria-hidden="true"></i>Restore</button>`;
  }

  const statusChip =
    t.status === 'posted'
      ? `<span class="chip chip--posted">Posted ${esc(ago(t.postedAt))}</span>`
      : t.status === 'noise'
        ? '<span class="chip">Sorted out</span>'
        : t.status === 'ignored'
          ? '<span class="chip">Ignored</span>'
          : hasReply(t)
            ? '<span class="chip">Drafted</span>'
            : '';

  return `<article class="card ${open ? 'is-open' : ''}" data-key="${esc(t.key)}">
    <div class="meta">
      <span class="sub">r/${esc(t.subreddit)}</span><span>·</span><span>u/${esc(t.author)}</span><span>·</span><span>${esc(ago(t.createdAt))}</span>
      ${isComment ? '<span class="chip">Comment</span>' : ''}
      <span class="spacer"></span>${statusChip}
      ${t.kind === 'lead' ? `<span class="chip chip--match" title="How well Claude Code thinks it fits">${t.match} match</span>` : ''}
    </div>
    <h3 class="title"><a href="${esc(t.url)}" target="_blank" rel="noopener">${esc(title)}<i class="ti ti-external-link" aria-hidden="true"></i></a></h3>
    ${body ? `<p class="body ${long && !full ? 'is-clamped' : ''}">${esc(body)}</p>` : ''}
    ${long ? `<button class="more" type="button" data-action="toggle-body" data-key="${esc(t.key)}"><i class="ti ${full ? 'ti-chevron-up' : 'ti-chevron-down'}" aria-hidden="true"></i>${full ? 'Show less' : 'Show more'}</button>` : ''}
    ${t.why ? `<p class="why"><i class="ti ti-sparkles" aria-hidden="true"></i><span>${esc(t.why)}</span></p>` : ''}
    ${t.status === 'posted' && hasReply(t) ? `<details class="box"><summary><i class="ti ti-chevron-right chev" aria-hidden="true"></i>What you posted</summary><div class="box__body"><p class="body">${esc(t.reply)}</p></div></details>` : ''}
    <div class="foot">
      <div class="stats"><span title="Points"><i class="ti ti-arrow-big-up" aria-hidden="true"></i>${t.score ?? 0}</span><span title="Comments"><i class="ti ti-message" aria-hidden="true"></i>${t.numComments ?? 0}</span></div>
      <span class="spacer"></span>${foot}
    </div>
    ${open && t.status === 'new' ? replyHTML(t) : ''}
  </article>`;
}

function contextHTML(t) {
  const ctx = state.ctx[t.key];
  if (!ctx || ctx.loading) {
    return `<div class="status-line"><span class="spin" aria-hidden="true"></span>Loading the comments and r/${esc(t.subreddit)} rules…</div>`;
  }
  const sub = ctx.subreddit;
  const rules = sub?.rules
    ? `<details class="box"><summary><i class="ti ti-chevron-right chev" aria-hidden="true"></i>r/${esc(sub.name)} rules${sub.subscribers ? `<span class="muted small">· ${sub.subscribers.toLocaleString()} members</span>` : ''}</summary>
        <div class="box__body"><p class="rules">${esc(sub.rules)}</p></div></details>`
    : `<p class="hint">Couldn’t load r/${esc(t.subreddit)}’s rules. Read them on Reddit before you post.</p>`;

  let comments;
  if (ctx.commentsError && !ctx.comments) {
    comments = `<div class="status-line"><i class="ti ti-alert-circle" aria-hidden="true"></i>${esc(ctx.commentsError)}
      <button class="btn btn--ghost btn--sm" type="button" data-action="retry-context" data-key="${esc(t.key)}">Retry</button></div>`;
  } else {
    const rows = ctx.comments || [];
    comments = `<details class="box"><summary><i class="ti ti-chevron-right chev" aria-hidden="true"></i>${rows.length} comment${rows.length === 1 ? '' : 's'}
        <span class="spacer"></span><button class="btn btn--ghost btn--sm" type="button" data-action="retry-context" data-key="${esc(t.key)}" title="Load the comments again">Refresh</button></summary>
      <div class="box__body"><div class="comments">${
        rows.length
          ? rows.map((c) => `<div class="comment" style="margin-left:${Math.min(c.depth, 4) * 14}px">
              <div class="comment__meta">u/${esc(c.author)} · ${c.score} point${Math.abs(c.score) === 1 ? '' : 's'} · ${esc(ago(c.createdAt))}</div>
              <p class="comment__text">${esc(c.text.trim().replace(/\n{3,}/g, '\n\n'))}</p></div>`).join('')
          : '<p class="hint">No comments yet.</p>'
      }</div></div></details>`;
  }
  return `<div class="ctx">${rules}${comments}</div>`;
}

function cleanedHTML(t) {
  if (t.cleanupError) return `<p class="hint warn-text"><i class="ti ti-alert-circle" aria-hidden="true"></i> ${esc(t.cleanupError)}</p>`;
  if (!t.cleaned) return '';
  const n = t.cleaned.changes.length;
  return `<details class="box"><summary><i class="ti ti-chevron-right chev" aria-hidden="true"></i><i class="ti ti-eraser ai" aria-hidden="true"></i>Cleaned up<span class="muted small">· ${n ? `${n} change${n === 1 ? '' : 's'}` : 'nothing to change'}</span></summary>
    <div class="box__body">
      ${n ? `<ul class="changes">${t.cleaned.changes.map((c) => `<li>${esc(c)}</li>`).join('')}</ul>` : ''}
      <p class="label">Before cleanup</p>
      <p class="body small">${esc(t.cleaned.raw)}</p>
    </div></details>`;
}

function replyHTML(t) {
  const busy = state.busy[t.key];
  const posting = state.posting.has(t.key);
  const replied = hasReply(t);
  const cleanupOn = state.settings?.cleanup !== false;
  const draftBtn =
    busy === 'draft'
      ? `<button class="btn" type="button" aria-busy="true"><span class="spin ai" aria-hidden="true"></span>${cleanupOn ? 'Drafting, then cleaning up…' : 'Drafting with Claude Code…'}</button>`
      : `<button class="btn" type="button" data-action="draft" data-key="${esc(t.key)}" ${busy ? 'disabled' : ''}><i class="ti ti-sparkles ai" aria-hidden="true"></i>${replied ? 'Redraft' : 'Draft reply'}</button>`;
  const cleanBtn =
    busy === 'cleanup'
      ? `<button class="btn btn--sm" type="button" aria-busy="true"><span class="spin ai" aria-hidden="true"></span>Cleaning up…</button>`
      : `<button class="btn btn--sm" type="button" data-action="cleanup" data-key="${esc(t.key)}" title="Run the cleanup rules over what's in the box, your own writing included" ${busy ? 'disabled' : ''}><i class="ti ti-eraser ai" aria-hidden="true"></i>Clean up</button>`;

  return `<div class="reply">
    ${contextHTML(t)}
    ${t.ruleCheck ? `<div class="rulecheck">${ruleChip(t.ruleCheck)}<span>${esc(t.ruleNote || '')}</span></div>` : ''}
    ${cleanedHTML(t)}
    <textarea class="textarea" data-reply="${esc(t.key)}" aria-label="Your reply" placeholder="Draft a reply with Claude Code, or write your own. Say you make it whenever you mention it.">${esc(t.reply || '')}</textarea>
    <div class="actions">
      ${draftBtn}
      <input class="input" data-note="${esc(t.key)}" value="${esc(state.notes[t.key] || '')}" placeholder="${replied ? 'What to change: shorter, no price, answer only the first question…' : 'Anything to steer the draft (optional)'}" aria-label="Instructions for the draft">
    </div>
    <div class="actions">
      <button class="btn btn--sm" type="button" data-action="copy" data-key="${esc(t.key)}"><i class="ti ti-copy" aria-hidden="true"></i>Copy</button>
      <a class="btn btn--sm" href="${esc(t.url)}" target="_blank" rel="noopener"><i class="ti ti-brand-reddit" aria-hidden="true"></i>Open on Reddit</a>
      ${replied ? cleanBtn : ''}
      <span class="spacer"></span>
      ${posting ? '' : `<button class="btn btn--sm" type="button" data-action="mark-posted" data-key="${esc(t.key)}"><i class="ti ti-check" aria-hidden="true"></i>Mark posted</button>`}
    </div>
    ${posting ? `<div class="posted-row">
      <input class="input" data-posted="${esc(t.key)}" placeholder="Link to your comment (optional)" aria-label="Link to your comment">
      <button class="btn btn--sm" type="button" data-action="save-posted" data-key="${esc(t.key)}">Save</button>
      <button class="btn btn--ghost btn--sm" type="button" data-action="cancel-posted" data-key="${esc(t.key)}">Cancel</button>
    </div>` : ''}
    <p class="hint">Drafts use Claude Code on your own plan. Copy the reply, open the thread and post it yourself.</p>
  </div>`;
}

// ---------- products ----------

const slugify = (s) => String(s || '').toLowerCase().normalize('NFKD').replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 40);
const lines = (v) => (Array.isArray(v) ? v.join('\n') : v || '');
const plural = (n, word) => `${n} ${word}${n === 1 ? '' : 's'}`;

const CLAIMS_TEMPLATE = `# Your product: what a reply may say

## What it is
-

## Price and requirements
-

## What it does
-

## Honest limits (say them when they matter to the poster)
-

## Never
- Pose as a customer or a neutral user. Always say the founder makes it.
- Invent features, user counts, results or reviews.
- Link anywhere but the product's site, and only where the subreddit allows links.
`;

function renderProducts() {
  if (state.editing) return renderEditor();
  const cards = state.products
    .map((p) => `<article class="card card--row">
      <div class="grow">
        <h3 class="title">${esc(p.name)}</h3>
        <div class="meta">${p.site ? `<span>${esc(p.site.replace(/^https?:\/\//, '').replace(/\/$/, ''))}</span><span>·</span>` : ''}<span>${plural(p.searches, 'search phrase')}</span><span>·</span><span>${plural(p.names, 'brand name')}</span></div>
      </div>
      ${p.slug === state.product ? '<span class="chip">Selected</span>' : ''}
      <button class="btn btn--sm" type="button" data-action="edit-product" data-key="${esc(p.slug)}"><i class="ti ti-pencil" aria-hidden="true"></i>Edit</button>
    </article>`)
    .join('');
  $('#main').innerHTML = `<div class="main__inner">
    <header class="head"><div><h1>Products</h1><p>What each product searches Reddit for, and the facts its replies may use.</p></div><div class="spacer"></div>
      <button class="btn" type="button" data-action="new-product"><i class="ti ti-plus" aria-hidden="true"></i>New product</button></header>
    <section class="list">${cards || '<div class="empty"><i class="ti ti-box" aria-hidden="true"></i><h2>No products yet</h2><p>Add one to start finding threads.</p></div>'}</section>
  </div>`;
}

const LOOK_BACK = [
  ['week', 'Past week'],
  ['month', 'Past month'],
  ['3months', 'Past 3 months'],
  ['6months', 'Past 6 months'],
  ['year', 'Past year'],
  ['2years', 'Past 2 years'],
  ['all', 'Any time'],
  ['custom', 'Between two dates…'],
];
const MATCH = [
  ['80', 'Clear asks only · 80 and up'],
  ['50', 'Good fits · 50 and up'],
  ['30', 'Loose fits too · 30 and up'],
  ['0', 'Keep everything'],
];
// A cut-off typed into settings.json by hand keeps its own option.
const matchOptions = (n) => (n == null || MATCH.some(([v]) => v === String(n)) ? MATCH : [...MATCH, [String(n), `Custom · ${n} and up`]]);
const SORT_MODELS = [
  ['haiku', 'Haiku · quickest'],
  ['sonnet', 'Sonnet · recommended'],
  ['opus', 'Opus'],
  ['fable', 'Fable'],
];
const DRAFT_MODELS = [
  ['', 'Claude Code’s default'],
  ['fable', 'Fable'],
  ['opus', 'Opus'],
  ['sonnet', 'Sonnet'],
  ['haiku', 'Haiku'],
];
const CLEANUP_MODELS = [['', 'Same as replies'], ...DRAFT_MODELS.slice(1)];

const isoDay = (d) => d.toISOString().slice(0, 10);
const daysAgo = (n) => isoDay(new Date(Date.now() - n * 86_400_000));

function select(name, options, value) {
  const opts = options.some(([v]) => v === value) ? options : [...options, [value, value]];
  return `<select class="select" name="${name}" data-setting="${name}">${opts.map(([v, label]) => `<option value="${esc(v)}" ${v === value ? 'selected' : ''}>${esc(label)}</option>`).join('')}</select>`;
}

function field(label, control, hint = '') {
  return `<label class="field"><span class="flabel">${label}</span>${control}${hint ? `<span class="hint">${hint}</span>` : ''}</label>`;
}

function renderEditor() {
  const { product: p, fillNote } = state.editor;
  const isNew = state.editing === 'new';
  const v = (k) => esc(p[k] ?? '');
  const fillBtn = state.filling
    ? '<button class="btn" type="button" aria-busy="true"><span class="spin ai" aria-hidden="true"></span>Reading your site…</button>'
    : '<button class="btn" type="button" data-action="fill-product"><i class="ti ti-sparkles ai" aria-hidden="true"></i>Fill in from my website</button>';
  const note = fillNote
    ? `<div class="note"><i class="ti ti-info-circle" aria-hidden="true"></i><div>
        <p>Filled in from ${fillNote.pages.length === 1 && fillNote.pages[0].startsWith('read') ? 'your site' : plural(fillNote.pages.length, 'page')}. Check every fact before you save: drafts will repeat them.</p>
        ${fillNote.unclear?.length ? `<p class="dim">Your site doesn’t say:</p><ul class="changes">${fillNote.unclear.map((u) => `<li>${esc(u)}</li>`).join('')}</ul>` : ''}
      </div></div>`
    : '';

  $('#main').innerHTML = `<div class="main__inner main__inner--form">
    <header class="head"><div>
      <button class="btn btn--ghost btn--sm back" type="button" data-action="cancel-product"><i class="ti ti-arrow-left" aria-hidden="true"></i>Products</button>
      <h1>${isNew ? 'New product' : esc(p.name || 'Edit product')}</h1>
      <p>${isNew ? 'Fill it in from your website, or type it yourself.' : 'Changes apply from the next pull and the next draft.'}</p>
    </div></header>
    <form id="product-form" class="form" autocomplete="off" novalidate>
      <section class="group">
        <div class="field"><span class="flabel">Website</span>
          <div class="row"><input class="input" name="site" value="${v('site')}" placeholder="https://yourproduct.com" inputmode="url" spellcheck="false">${fillBtn}</div>
          <span class="hint">Claude Code reads your home page and up to 7 pages like pricing, features and FAQ, then fills in everything below. Nothing is saved until you choose ${isNew ? 'Add product' : 'Save changes'}.</span>
        </div>
        ${note}
      </section>
      <section class="group">
        <div class="grid2">
          ${field('Name', `<input class="input" name="name" value="${v('name')}" placeholder="Acme Invoices">`)}
          ${field('Short name', `<input class="input" name="short" value="${v('short')}" placeholder="Acme">`, 'Shown in the product menu.')}
        </div>
        ${field('Folder name', `<input class="input mono" name="slug" value="${v('slug')}" ${isNew ? '' : 'readonly'} spellcheck="false" placeholder="acme-invoices">`, isNew ? 'Where it’s saved: products/&lt;folder name&gt;. Threads are filed under it, so it can’t change later.' : 'Threads are filed under it, so it can’t change.')}
        ${field('What it is', `<textarea class="textarea textarea--sm" name="pitch" rows="3" placeholder="A Mac app that turns long videos into vertical clips…">${v('pitch')}</textarea>`, 'Claude Code reads this to judge which threads fit.')}
        ${field('Who it’s for', `<textarea class="textarea textarea--sm" name="audience" rows="2" placeholder="Podcasters and streamers who…">${v('audience')}</textarea>`)}
      </section>
      <section class="group">
        <h2 class="subhead">What to search for</h2>
        ${field('Search phrases, one per line', `<textarea class="textarea" name="leadQueries" rows="8" spellcheck="false" placeholder="opusclip alternative&#10;podcast into shorts">${esc(lines(p.leadQueries))}</textarea>`, 'What someone types when looking for a tool like yours. Each phrase is one search, about 0.2¢ a pull.')}
        ${field('Brand names, one per line', `<textarea class="textarea textarea--sm" name="mentionQueries" rows="3" spellcheck="false" placeholder="Your Product&#10;yourproduct">${esc(lines(p.mentionQueries))}</textarea>`, 'For the Mentions tab. Each name is two searches: posts and comments.')}
      </section>
      <section class="group">
        <h2 class="subhead">Facts for replies</h2>
        ${field('What a reply may say', `<textarea class="textarea textarea--code" name="claims" rows="20" spellcheck="false">${v('claims')}</textarea>`, 'The only facts a draft may use. Keep it in step with your site: price, requirements, what it does and doesn’t do.')}
      </section>
      <div class="form__foot">
        <button class="btn btn--ghost" type="button" data-action="cancel-product">Cancel</button>
        <span class="spacer"></span>
        <button class="btn btn--primary" type="submit" ${state.saving ? 'aria-busy="true"' : ''}>${state.saving ? '<span class="spin" aria-hidden="true"></span>Saving…' : isNew ? 'Add product' : 'Save changes'}</button>
      </div>
    </form>
  </div>`;
}

// Copies what's typed into state, so a redraw (busy states) keeps it.
function syncForm() {
  const f = $('#product-form');
  if (!f || !state.editor) return;
  for (const [k, val] of new FormData(f)) state.editor.product[k] = val;
}

async function saveProductForm() {
  syncForm();
  const p = state.editor.product;
  const isNew = state.editing === 'new';
  state.saving = true;
  renderMain();
  try {
    const r = isNew
      ? await api('/api/products', { method: 'POST', body: p })
      : await api(`/api/products/${encodeURIComponent(state.editing)}`, { method: 'PUT', body: p });
    await loadProducts();
    if (isNew) {
      state.product = r.product.slug;
      localStorage.setItem('leads.product', state.product);
      await loadThreads();
    }
    state.editing = null;
    state.editor = null;
    toast(isNew ? `${r.product.short} added. Choose Pull new to find its threads.` : 'Saved. The next pull and draft use it.');
  } catch (e) {
    toast(e.message, 'error');
  } finally {
    state.saving = false;
    render();
  }
}

// ---------- settings ----------

async function loadSettings() {
  state.settings = await api('/api/settings');
}

function renderSettings() {
  const s = state.settings;
  if (!s) {
    $('#main').innerHTML = '<div class="main__inner"><div class="status-line"><span class="spin" aria-hidden="true"></span>Checking treg and Claude Code…</div></div>';
    loadSettings().then(render, (e) => toast(e.message, 'error'));
    return;
  }
  const t = s.treg;
  const source = { settings: `Using the key saved here (${esc(t.savedKey)})`, env: 'Using TREG_TOKEN from the environment', cli: 'Using your treg CLI sign-in' }[t.source] || '';
  const tregLine = t.ok
    ? `<span class="chip chip--ok">Connected</span><span>${source}${t.team ? ` · ${esc(t.team)}` : ''}${t.balanceUsd != null ? ` · $${t.balanceUsd.toFixed(2)} left` : ''}</span>`
    : `<span class="chip chip--no">Not connected</span><span>${esc(t.error || '')}</span>`;
  const c = s.claude;
  const claudeLine = !c.ok
    ? `<span class="chip chip--no">Not ready</span><span>${esc(c.error)}</span>`
    : c.apiKey
      ? '<span class="chip chip--careful">API key</span><span>Claude Code is signed in with an API key, so sorting and drafts are billed to the API, not a plan.</span>'
      : '<span class="chip chip--ok">Signed in</span><span>Sorting and drafts run on your claude.ai plan. No API credits.</span>';

  const custom = s.lookBack === 'custom';
  const dates = custom
    ? `<div class="daterange">
        ${field('From', `<input class="input" type="date" data-setting="lookFrom" value="${esc(s.lookFrom || '')}" max="${isoDay(new Date())}">`)}
        ${field('To', `<input class="input" type="date" data-setting="lookTo" value="${esc(s.lookTo || '')}" max="${isoDay(new Date())}">`, 'Leave empty for today.')}
      </div>
      <p class="hint">Reddit’s search only narrows to the past week, month or year, or all time. For a range further back a pull searches all time and keeps the threads posted between these dates, so a short range long ago can turn up only a few.</p>`
    : '';

  const r = state.rulesEditor;
  const rules = r
    ? `<div class="rules-editor">
        ${r.loading ? '<div class="status-line"><span class="spin" aria-hidden="true"></span>Loading the rules…</div>'
          : `<textarea class="textarea textarea--code" id="rules-text" rows="22" spellcheck="false" aria-label="Cleanup rules">${esc(r.text)}</textarea>
        <div class="row">
          <button class="btn" type="button" data-action="save-rules" ${r.saving ? 'aria-busy="true"' : ''}>${r.saving ? '<span class="spin" aria-hidden="true"></span>Saving…' : 'Save rules'}</button>
          <button class="btn btn--ghost" type="button" data-action="cancel-rules">Cancel</button>
          <span class="spacer"></span>
          ${s.customRules ? '<button class="btn btn--ghost" type="button" data-action="reset-rules">Reset to default</button>' : ''}
        </div>`}
      </div>`
    : '';

  $('#main').innerHTML = `<div class="main__inner main__inner--form">
    <header class="head"><div><h1>Settings</h1><p>For every product. Changes save as you make them and apply from the next pull or draft.</p></div><div class="spacer"></div>
      <button class="btn btn--ghost btn--sm" type="button" data-action="refresh-settings"><i class="ti ti-refresh" aria-hidden="true"></i>Check again</button></header>

    <section class="group">
      <h2 class="subhead">treg</h2>
      <p class="hint">Reddit searches, comments and subreddit rules come through treg and are paid from your treg balance, about 3¢ a pull.</p>
      <div class="status-row">${tregLine}</div>
      <form id="treg-form" class="row" autocomplete="off">
        <input class="input" type="password" name="tregToken" placeholder="${t.savedKey ? 'Paste a new key to replace it' : 'Paste a treg key'}" spellcheck="false" aria-label="treg key">
        <button class="btn" type="submit" ${state.savingKey ? 'aria-busy="true"' : ''}>${state.savingKey ? '<span class="spin" aria-hidden="true"></span>Checking…' : 'Save key'}</button>
        ${t.savedKey ? '<button class="btn btn--ghost" type="button" data-action="remove-key">Remove key</button>' : ''}
      </form>
      <p class="hint">Make a key just for the dashboard with <code>treg org agent-new leads --cap 300</code>: its own key, limited to 300 calls a day, that you can revoke on its own. The key is checked with treg before it’s saved and never shown again in full. With no key here, the dashboard uses the treg CLI’s sign-in if there is one.</p>
    </section>

    <section class="group">
      <h2 class="subhead">Claude Code</h2>
      <p class="hint">Sorts the threads, checks mentions, drafts replies and cleans them up. Nothing gets tools except "Fill in from my website", which may read your site.</p>
      <div class="status-row">${claudeLine}</div>
    </section>

    <section class="group">
      <h2 class="subhead">Pulls</h2>
      <div class="grid2 grid2--fixed">
        ${field('How far back to look', select('lookBack', LOOK_BACK, s.lookBack),
          'A pull only brings in threads posted within this time. Older threads still get read, especially ones Google ranks, so a longer time finds more to answer.')}
        ${field('Which threads to keep', select('minMatch', matchOptions(s.minMatch), String(s.minMatch)),
          'Claude Code scores every thread from 0 to 100 for how well your product fits it: the “match” on each card. Threads below your choice go to Ignored as sorted out, where you can still restore them.')}
      </div>
      ${dates}
    </section>

    <section class="group">
      <h2 class="subhead">Models</h2>
      <p class="hint">Which Claude model does each job. Bigger models are more careful, take longer and use more of your plan.</p>
      <div class="grid2 grid2--fixed">
        ${field('Sorting threads', select('scoreModel', SORT_MODELS, s.scoreModel),
          'Scores every thread and checks mentions on each pull, about 40 at a time. Sonnet is quick and accurate enough.')}
        ${field('Writing replies', select('draftModel', DRAFT_MODELS, s.draftModel || ''),
          'Writes each draft and its rule check.')}
        ${field('Cleanup round', select('cleanupModel', CLEANUP_MODELS, s.cleanupModel || ''),
          'Edits each draft with the cleanup rules.')}
      </div>
    </section>

    <section class="group">
      <h2 class="subhead">Cleanup round</h2>
      <label class="switch-row">
        <input type="checkbox" id="cleanup-toggle" ${s.cleanup ? 'checked' : ''}><span class="switch" aria-hidden="true"></span>
        <span><span class="switch-row__title">Clean up every draft</span>
        <span class="hint">After a draft is written, a second Claude Code round edits it with the cleanup rules. It removes AI tells and keeps every fact. It adds about 10 seconds to each draft. Clean up in the reply panel runs the same round on demand.</span></span>
      </label>
      <div class="status-row">
        <span class="chip">${s.customRules ? 'Your rules' : 'Default rules'}</span>
        <span>${s.customRules ? 'Using the rules you edited.' : 'Using the unslop rules that come with the dashboard.'}</span>
        <span class="spacer"></span>
        ${r ? '' : '<button class="btn btn--sm" type="button" data-action="edit-rules"><i class="ti ti-pencil" aria-hidden="true"></i>Edit rules</button>'}
      </div>
      ${rules}
    </section>
  </div>`;
}

// ---------- actions ----------

async function loadContext(key, refresh = false) {
  state.ctx[key] = { ...(state.ctx[key] || {}), loading: true };
  replaceCard(key);
  try {
    const ctx = await api(`/api/threads/${encodeURIComponent(key)}/context${refresh ? '?refresh=1' : ''}`);
    state.ctx[key] = { ...ctx, loading: false };
  } catch (e) {
    state.ctx[key] = { loading: false, comments: null, commentsError: e.message, subreddit: null };
  }
  replaceCard(key);
}

async function patch(key, body) {
  const { thread: t } = await api(`/api/threads/${encodeURIComponent(key)}`, { method: 'PATCH', body });
  replaceThread(t);
  return t;
}

const actions = {
  'toggle-body'(key) {
    state.expanded.has(key) ? state.expanded.delete(key) : state.expanded.add(key);
    replaceCard(key);
  },
  reply(key) {
    if (state.open.has(key)) {
      state.open.delete(key);
      return render();
    }
    state.open.add(key);
    if (!state.ctx[key]) loadContext(key);
    else replaceCard(key);
  },
  'retry-context'(key) {
    loadContext(key, true);
  },
  async ignore(key) {
    await patch(key, { status: 'ignored' });
    state.open.delete(key);
    render();
    toast('Ignored. It won’t come back in a pull.');
  },
  async restore(key) {
    await patch(key, { status: 'new' });
    render();
    toast('Moved back to new.');
  },
  async draft(key) {
    state.busy[key] = 'draft';
    replaceCard(key);
    try {
      const note = (state.notes[key] || '').trim();
      const r = await api(`/api/threads/${encodeURIComponent(key)}/draft`, { method: 'POST', body: { note } });
      replaceThread(r.thread);
      state.notes[key] = '';
      if (!r.draft.mentionsProduct) toast('This draft doesn’t mention the product: Claude Code thinks it isn’t a fit here.');
    } catch (e) {
      toast(e.message, 'error');
    } finally {
      delete state.busy[key];
      replaceCard(key);
    }
  },
  async cleanup(key) {
    const text = document.querySelector(`[data-reply="${CSS.escape(key)}"]`)?.value || '';
    if (!text.trim()) return toast('There’s nothing to clean up yet.', 'error');
    state.busy[key] = 'cleanup';
    replaceCard(key);
    try {
      const r = await api(`/api/threads/${encodeURIComponent(key)}/cleanup`, { method: 'POST', body: { text } });
      replaceThread(r.thread);
      const n = r.thread.cleaned?.changes.length || 0;
      toast(n ? `Cleaned up: ${n} change${n === 1 ? '' : 's'}.` : 'Nothing needed changing.');
    } catch (e) {
      toast(e.message, 'error');
    } finally {
      delete state.busy[key];
      replaceCard(key);
    }
  },
  async copy(key) {
    const text = document.querySelector(`[data-reply="${CSS.escape(key)}"]`)?.value || '';
    if (!text.trim()) return toast('There’s no reply to copy yet.', 'error');
    await navigator.clipboard.writeText(text);
    toast('Reply copied.');
  },
  'new-product'() {
    state.view = 'products';
    localStorage.setItem('leads.view', state.view);
    state.editing = 'new';
    state.editor = {
      product: { site: '', name: '', short: '', slug: '', pitch: '', audience: '', leadQueries: '', mentionQueries: '', claims: CLAIMS_TEMPLATE },
      fillNote: null,
      slugAuto: true,
    };
    render();
    $('#main').scrollTop = 0;
    $('#product-form [name="site"]')?.focus();
  },
  async 'edit-product'(slug) {
    const { product: p } = await api(`/api/products/${encodeURIComponent(slug)}`);
    state.editing = slug;
    state.editor = { product: p, fillNote: null, slugAuto: false };
    renderMain();
    $('#main').scrollTop = 0;
  },
  'cancel-product'() {
    state.editing = null;
    state.editor = null;
    renderMain();
  },
  async 'fill-product'() {
    syncForm();
    const p = state.editor.product;
    if (!p.site?.trim()) {
      $('#product-form [name="site"]')?.focus();
      return toast('Enter your website first.', 'error');
    }
    if ((p.name || p.pitch) && !confirm('Replace what’s in the form with what Claude Code finds on your site?')) return;
    state.filling = true;
    renderMain();
    try {
      const r = await api('/api/fill-product', { method: 'POST', body: { url: p.site } });
      Object.assign(p, { name: r.name, short: r.short, site: r.site, pitch: r.pitch, audience: r.audience, leadQueries: r.leadQueries, mentionQueries: r.mentionQueries, claims: r.claims });
      if (state.editing === 'new' && state.editor.slugAuto) p.slug = slugify(r.short || r.name);
      state.editor.fillNote = { pages: r.pagesRead, unclear: r.unclear };
      toast('Filled in. Check the facts before you save.');
    } catch (e) {
      toast(e.message, 'error');
    } finally {
      state.filling = false;
      renderMain();
    }
  },
  async 'refresh-settings'() {
    state.settings = null;
    renderMain();
  },
  async 'edit-rules'() {
    state.rulesEditor = { loading: true };
    renderMain();
    try {
      const r = await api('/api/cleanup-rules');
      state.rulesEditor = { text: r.rules };
    } catch (e) {
      state.rulesEditor = null;
      toast(e.message, 'error');
    }
    renderMain();
    $('#rules-text')?.focus();
  },
  'cancel-rules'() {
    state.rulesEditor = null;
    renderMain();
  },
  async 'save-rules'() {
    const text = $('#rules-text')?.value || '';
    state.rulesEditor = { text, saving: true };
    renderMain();
    try {
      await api('/api/cleanup-rules', { method: 'PUT', body: { rules: text } });
      state.settings = { ...state.settings, customRules: true };
      state.rulesEditor = null;
      toast('Rules saved. The next cleanup round uses them.');
    } catch (e) {
      state.rulesEditor = { text };
      toast(e.message, 'error');
    }
    renderMain();
  },
  async 'reset-rules'() {
    if (!confirm('Go back to the default cleanup rules? Your edited rules will be deleted.')) return;
    const r = await api('/api/cleanup-rules', { method: 'DELETE' });
    state.settings = { ...state.settings, customRules: false };
    state.rulesEditor = state.rulesEditor ? { text: r.rules } : null;
    renderMain();
    toast('Back to the default rules.');
  },
  async 'remove-key'() {
    if (!confirm('Remove the saved treg key? Pulls will use the treg CLI’s sign-in, if there is one.')) return;
    state.settings = await api('/api/settings', { method: 'PUT', body: { tregToken: null } });
    render();
    toast('Key removed.');
  },
  'mark-posted'(key) {
    state.posting.add(key);
    replaceCard(key);
    document.querySelector(`[data-posted="${CSS.escape(key)}"]`)?.focus();
  },
  'cancel-posted'(key) {
    state.posting.delete(key);
    replaceCard(key);
  },
  async 'save-posted'(key) {
    const commentUrl = document.querySelector(`[data-posted="${CSS.escape(key)}"]`)?.value || '';
    const reply = document.querySelector(`[data-reply="${CSS.escape(key)}"]`)?.value ?? thread(key)?.reply ?? '';
    await patch(key, { status: 'posted', commentUrl, reply });
    state.posting.delete(key);
    state.open.delete(key);
    render();
    toast('Marked posted.');
  },
};

document.addEventListener('click', async (e) => {
  const viewBtn = e.target.closest('[data-view]');
  if (viewBtn) {
    state.view = viewBtn.dataset.view;
    state.filter = 'new';
    if (state.view === 'products') Object.assign(state, { editing: null, editor: null });
    if (state.view === 'settings') Object.assign(state, { settings: null, rulesEditor: null }); // re-check every visit
    localStorage.setItem('leads.view', state.view);
    render();
    $('#main').scrollTop = 0;
    return;
  }
  const filterBtn = e.target.closest('[data-filter]');
  if (filterBtn) {
    state.filter = filterBtn.dataset.filter;
    return renderMain();
  }
  const a = e.target.closest('[data-action]');
  if (!a || !actions[a.dataset.action]) return;
  e.preventDefault();
  try {
    await actions[a.dataset.action](a.dataset.key);
  } catch (err) {
    toast(err.message, 'error');
  }
});

document.addEventListener('input', (e) => {
  const reply = e.target.dataset.reply;
  if (reply) {
    const t = thread(reply);
    if (t) t.reply = e.target.value;
    fit(e.target);
  }
  if (e.target.dataset.note) state.notes[e.target.dataset.note] = e.target.value;

  // A new product's folder name follows its short name until you type one yourself.
  const form = e.target.closest('#product-form');
  if (form && state.editing === 'new' && state.editor) {
    if (e.target.name === 'slug') state.editor.slugAuto = false;
    if ((e.target.name === 'short' || e.target.name === 'name') && state.editor.slugAuto) {
      const el = (n) => form.elements.namedItem(n);
      el('slug').value = slugify(el('short').value || el('name').value);
    }
  }
});

document.addEventListener('submit', async (e) => {
  if (e.target.id === 'product-form') {
    e.preventDefault();
    return saveProductForm();
  }
  if (e.target.id === 'treg-form') {
    e.preventDefault();
    const token = e.target.tregToken.value.trim();
    if (!token) return toast('Paste a key first.', 'error');
    state.savingKey = true;
    renderMain();
    try {
      state.settings = await api('/api/settings', { method: 'PUT', body: { tregToken: token } });
      toast('treg accepted the key. It’s saved.');
    } catch (err) {
      toast(err.message, 'error');
    } finally {
      state.savingKey = false;
      render();
    }
  }
});

// Save the reply when the field loses focus; no redraw, so the click that blurred it still lands.
document.addEventListener('change', async (e) => {
  const key = e.target.dataset.reply;
  if (key) {
    try {
      await patch(key, { reply: e.target.value });
      renderSidebar();
    } catch (err) {
      toast(err.message, 'error');
    }
    return;
  }
  if (e.target.dataset.setting) {
    const name = e.target.dataset.setting;
    const label = e.target.closest('.field')?.querySelector('.flabel')?.textContent || 'Setting';
    const body = { [name]: e.target.value };
    // Choosing a date range starts from the last one used, or the past 3 months up to today.
    if (name === 'lookBack' && e.target.value === 'custom') {
      body.lookFrom = state.settings.lookFrom || daysAgo(91);
      body.lookTo = state.settings.lookTo || '';
    }
    try {
      state.settings = await api('/api/settings', { method: 'PUT', body });
      const shown = e.target.selectedOptions?.[0]?.text.replace('…', '') || e.target.value || 'today';
      toast(`${label}: ${shown}. Saved.`);
      if (name === 'lookBack') renderMain();
    } catch (err) {
      toast(err.message, 'error');
      renderMain();
    }
    return;
  }
  if (e.target.id === 'cleanup-toggle') {
    try {
      state.settings = await api('/api/settings', { method: 'PUT', body: { cleanup: e.target.checked } });
      toast(e.target.checked ? 'Every draft now gets a cleanup round.' : 'Drafts skip the cleanup round. Clean up still works on demand.');
    } catch (err) {
      e.target.checked = !e.target.checked;
      toast(err.message, 'error');
    }
    return;
  }
  if (e.target.id === 'sort') {
    state.sort = e.target.value;
    localStorage.setItem('leads.sort', state.sort);
    renderMain();
  }
  if (e.target.id === 'product') {
    state.product = e.target.value;
    localStorage.setItem('leads.product', state.product);
    Object.assign(state, { open: new Set(), expanded: new Set(), posting: new Set(), ctx: {}, busy: {}, notes: {} });
    await loadThreads();
    render();
  }
});

document.addEventListener('keydown', (e) => {
  if (e.key === 'Enter' && e.target.dataset.note) {
    e.preventDefault();
    actions.draft(e.target.dataset.note);
  }
  if (e.key === 'Enter' && e.target.dataset.posted) {
    e.preventDefault();
    actions['save-posted'](e.target.dataset.posted);
  }
});

$('#pull').addEventListener('click', async () => {
  if (!state.product) return toast('Add a product first, in Products.', 'error');
  if (state.pulling) return;
  state.pulling = true;
  renderSidebar();
  try {
    const r = await api('/api/pull', { method: 'POST', body: { product: state.product } });
    toast(`${r.added} new thread${r.added === 1 ? '' : 's'} · ${r.filtered} sorted out · ${cents(r.costUsd)}`);
    if (r.failed.length) toast(`These searches failed: ${r.failed.join(', ')}. The next pull tries them again.`, 'error');
    await loadThreads();
  } catch (e) {
    toast(e.message, 'error');
  } finally {
    state.pulling = false;
    render();
  }
});

(async function start() {
  try {
    await loadProducts();
    await loadThreads();
  } catch (e) {
    toast(e.message, 'error');
  }
  render();
  // Settings are checked in the background so the sidebar can flag a missing treg key.
  if (state.view !== 'settings') {
    loadSettings().then(() => {
      renderSidebar();
      if (!state.threads.length && !isSetup(state.view)) renderMain();
    }, () => {});
  }
  setInterval(() => !state.pulling && renderSidebar(), 60_000);
})();
