// The Products screen: the list of products, the product form, and "Fill in from my website".

import { state, $, esc, api, toast, plural, field } from './core.js';
import { render, renderMain } from './render.js';
import { loadThreads } from './threads.js';

const slugify = (s) => String(s || '').toLowerCase().normalize('NFKD').replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 40);
const lines = (v) => (Array.isArray(v) ? v.join('\n') : v || '');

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

export async function loadProducts() {
  const { products } = await api('/api/products');
  state.products = products;
  if (!products.some((p) => p.slug === state.product)) state.product = products[0]?.slug || null;
}

export function renderProducts() {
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

export const actions = {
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
};

// ---------- events ----------

// A new product's folder name follows its short name until you type one yourself.
export function onInput(e) {
  const form = e.target.closest('#product-form');
  if (!form || state.editing !== 'new' || !state.editor) return;
  if (e.target.name === 'slug') state.editor.slugAuto = false;
  if ((e.target.name === 'short' || e.target.name === 'name') && state.editor.slugAuto) {
    const el = (n) => form.elements.namedItem(n);
    el('slug').value = slugify(el('short').value || el('name').value);
  }
}

export function onSubmit(e) {
  if (e.target.id !== 'product-form') return;
  e.preventDefault();
  saveProductForm();
}
