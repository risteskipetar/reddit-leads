// Shared by every screen: the page's state, the call to the server, toasts and small helpers.
// Imports nothing, so any module can use it.

export const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);
export const $ = (sel, el = document) => el.querySelector(sel);

export const state = {
  editing: null, // product slug being edited, or 'new'
  editor: null, // { product, fillNote, slugAuto } while the form is open
  filling: false,
  saving: false,
  settings: null,
  savingKey: false,
  rulesEditor: null, // { text, loading, saving } while the cleanup rules are open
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

export async function api(path, { method = 'GET', body } = {}) {
  const res = await fetch(path, {
    method,
    headers: body ? { 'content-type': 'application/json' } : undefined,
    body: body ? JSON.stringify(body) : undefined,
  });
  const json = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(json.error || `The server answered ${res.status}.`);
  return json;
}

export const product = () => state.products.find((p) => p.slug === state.product);
export const thread = (key) => state.threads.find((t) => t.key === key);
export const hasReply = (t) => Boolean(t.reply && t.reply.trim());

export function toast(text, kind = 'ok') {
  const el = document.createElement('div');
  el.className = `toast toast--${kind}`;
  el.innerHTML = `<i class="ti ${kind === 'error' ? 'ti-alert-circle' : 'ti-circle-check'}" aria-hidden="true"></i><span>${esc(text)}</span>`;
  $('#toasts').append(el);
  setTimeout(() => el.remove(), kind === 'error' ? 9000 : 5000);
}

export function ago(iso) {
  if (!iso) return '';
  const s = (Date.now() - Date.parse(iso)) / 1000;
  if (s < 60) return 'just now';
  if (s < 3600) return `${Math.floor(s / 60)} min ago`;
  if (s < 86400) return `${Math.floor(s / 3600)} h ago`;
  if (s < 86400 * 30) return `${Math.floor(s / 86400)} d ago`;
  return new Date(iso).toLocaleDateString(undefined, { day: 'numeric', month: 'short', year: 'numeric' });
}

export const cents = (usd) => `${(usd * 100).toFixed(1)}¢`;
export const plural = (n, word) => `${n} ${word}${n === 1 ? '' : 's'}`;

// A labelled form field, used by the product form and Settings.
export function field(label, control, hint = '') {
  return `<label class="field"><span class="flabel">${label}</span>${control}${hint ? `<span class="hint">${hint}</span>` : ''}</label>`;
}

// Reply boxes grow with the draft so the whole reply reads without scrolling.
export function fit(textarea) {
  textarea.style.height = 'auto';
  textarea.style.height = `${Math.min(textarea.scrollHeight + 2, 520)}px`;
}
export const fitAll = () => document.querySelectorAll('textarea[data-reply]').forEach(fit);
