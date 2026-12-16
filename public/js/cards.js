// A thread's card, and the reply panel that opens inside it: the thread's comments and subreddit
// rules, the rule check, the cleanup round's changes and the reply box. Only builds HTML.

import { state, esc, ago, hasReply } from './core.js';

// Why a pull put a lead in Ignored without Claude Code sorting it out.
const CLOSED = { locked: 'Locked on Reddit', archived: 'Archived on Reddit' };

function ruleChip(check) {
  if (check === 'ok') return '<span class="chip chip--ok">Rules allow it</span>';
  if (check === 'careful') return '<span class="chip chip--careful">Check the rules</span>';
  if (check === 'not_allowed') return '<span class="chip chip--no">Not allowed here</span>';
  return '';
}

export function cardHTML(t) {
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
        ? `<span class="chip">${CLOSED[t.closed] || 'Sorted out'}</span>`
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
