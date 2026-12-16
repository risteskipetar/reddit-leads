// Draws the page: the sidebar, then whichever screen is open in the main area.

import { state, $, esc, ago, cents, fitAll } from './core.js';
import { inView, renderThreads } from './threads.js';
import { renderProducts } from './products.js';
import { renderSettings } from './settings.js';

export const VIEWS = [
  { id: 'leads', label: 'Leads', icon: 'ti-target-arrow' },
  { id: 'mentions', label: 'Mentions', icon: 'ti-at' },
  { id: 'posted', label: 'Posted', icon: 'ti-message-check' },
  { id: 'ignored', label: 'Ignored', icon: 'ti-eye-off' },
];
export const SETUP = [
  { id: 'products', label: 'Products', icon: 'ti-box' },
  { id: 'settings', label: 'Settings', icon: 'ti-settings' },
];
export const isSetup = (view) => SETUP.some((v) => v.id === view);

export function renderSidebar() {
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
      : 'Searches Reddit through treg, about 8¢ a pull.';
}

export function renderMain() {
  if (state.view === 'products') return renderProducts();
  if (state.view === 'settings') return renderSettings();
  if (!state.products.length) {
    $('#main').innerHTML = `<div class="main__inner"><div class="empty"><i class="ti ti-box" aria-hidden="true"></i><h2>Add your first product</h2>
      <p>Tell it what you sell, or let Claude Code read your website, and it knows which Reddit threads to look for.</p>
      <button class="btn" type="button" data-action="new-product"><i class="ti ti-plus" aria-hidden="true"></i>New product</button></div></div>`;
    return;
  }
  renderThreads();
}

export function render() {
  renderSidebar();
  renderMain();
  fitAll();
}
