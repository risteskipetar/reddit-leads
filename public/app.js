// Reddit Leads dashboard. Plain JavaScript modules with no build step: the server owns the data,
// the page draws it and sends changes. Each screen lives in js/; this file starts the page and
// passes clicks, typing and form events to the screen they belong to.

import { state, $, toast } from './js/core.js';
import { render, renderMain, renderSidebar, isSetup } from './js/render.js';
import * as threads from './js/threads.js';
import * as products from './js/products.js';
import * as settings from './js/settings.js';

// Buttons name what they do with data-action; each screen supplies its own.
const actions = { ...threads.actions, ...products.actions, ...settings.actions };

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
  threads.onInput(e);
  products.onInput(e);
});

document.addEventListener('submit', (e) => {
  products.onSubmit(e);
  settings.onSubmit(e);
});

document.addEventListener('change', async (e) => {
  if (e.target.id === 'product') return switchProduct(e.target.value);
  threads.onChange(e);
  settings.onChange(e);
});

document.addEventListener('keydown', threads.onKeydown);

$('#pull').addEventListener('click', threads.pull);

async function switchProduct(slug) {
  state.product = slug;
  localStorage.setItem('leads.product', state.product);
  Object.assign(state, { open: new Set(), expanded: new Set(), posting: new Set(), ctx: {}, busy: {}, notes: {} });
  await threads.loadThreads();
  render();
}

(async function start() {
  try {
    await products.loadProducts();
    await threads.loadThreads();
  } catch (e) {
    toast(e.message, 'error');
  }
  render();
  // Settings are checked in the background so the sidebar can flag a missing treg key.
  if (state.view !== 'settings') {
    settings.loadSettings().then(() => {
      renderSidebar();
      if (!state.threads.length && !isSetup(state.view)) renderMain();
    }, () => {});
  }
  setInterval(() => !state.pulling && renderSidebar(), 60_000);
})();
