// The thread screens (Leads, Mentions, Posted, Ignored): which threads each one shows, the list,
// Pull new, and everything you do to a thread: reply, draft, clean up, copy, ignore, mark posted.

import { state, $, esc, api, toast, cents, product, thread, hasReply, fit, fitAll } from './core.js';
import { cardHTML } from './cards.js';
import { render, renderMain, renderSidebar } from './render.js';

// ---------- data ----------

export async function loadThreads() {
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

async function patch(key, body) {
  const { thread: t } = await api(`/api/threads/${encodeURIComponent(key)}`, { method: 'PATCH', body });
  replaceThread(t);
  return t;
}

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

// ---------- the list ----------

export function inView(t, view) {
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

const COPY = {
  leads: (p) => ['Leads', `Threads where someone could use ${p?.short || 'your product'}. You reply from your own account.`],
  mentions: (p) => ['Mentions', `Posts and comments that name ${p?.name || 'your product'}.`],
  posted: () => ['Posted', 'Replies you posted, with a link to each one.'],
  ignored: () => ['Ignored', 'Threads you ignored, the ones Claude Code sorted out as a poor fit, and leads locked or archived on Reddit.'],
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

export function renderThreads() {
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
  const sort = splitByReply()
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

// Redraws one card in place, so the rest of the list (and what's typed in it) stays as it is.
function replaceCard(key) {
  const el = document.querySelector(`article[data-key="${CSS.escape(key)}"]`);
  const t = thread(key);
  if (el && t) el.outerHTML = cardHTML(t);
  renderSidebar();
  fitAll();
}

// ---------- actions ----------

export async function pull() {
  if (!state.product) return toast('Add a product first, in Products.', 'error');
  if (state.pulling) return;
  state.pulling = true;
  renderSidebar();
  try {
    const r = await api('/api/pull', { method: 'POST', body: { product: state.product } });
    toast(`${r.added} new thread${r.added === 1 ? '' : 's'} · ${r.filtered} sorted out${r.closed ? ` · ${r.closed} locked or archived` : ''} · ${cents(r.costUsd)}`);
    if (r.failed.length) toast(`These searches failed: ${r.failed.join(', ')}. The next pull tries them again.`, 'error');
    if (r.unchecked) toast(`Couldn’t check whether ${r.unchecked} new thread${r.unchecked === 1 ? ' is' : 's are'} locked. ${r.unchecked === 1 ? 'It’s' : 'They’re'} in Leads anyway.`, 'error');
    await loadThreads();
  } catch (e) {
    toast(e.message, 'error');
  } finally {
    state.pulling = false;
    render();
  }
}

export const actions = {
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

// ---------- events ----------

export function onInput(e) {
  const reply = e.target.dataset.reply;
  if (reply) {
    const t = thread(reply);
    if (t) t.reply = e.target.value;
    fit(e.target);
  }
  if (e.target.dataset.note) state.notes[e.target.dataset.note] = e.target.value;
}

export async function onChange(e) {
  // Save the reply when the field loses focus; no redraw, so the click that blurred it still lands.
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
  if (e.target.id === 'sort') {
    state.sort = e.target.value;
    localStorage.setItem('leads.sort', state.sort);
    renderMain();
  }
}

export function onKeydown(e) {
  if (e.key === 'Enter' && e.target.dataset.note) {
    e.preventDefault();
    actions.draft(e.target.dataset.note);
  }
  if (e.key === 'Enter' && e.target.dataset.posted) {
    e.preventDefault();
    actions['save-posted'](e.target.dataset.posted);
  }
}
