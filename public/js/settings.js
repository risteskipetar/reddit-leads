// The Settings screen: the treg key, Claude Code's status, how pulls run, the models, and the
// cleanup round with its editable rules. Every setting saves as it changes.

import { state, $, esc, api, toast, field } from './core.js';
import { render, renderMain } from './render.js';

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
const REPLY_LENGTHS = [
  ['short', 'Short · two to four sentences'],
  ['medium', 'Medium · a paragraph or two'],
  ['detailed', 'Detailed · up to about 200 words'],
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

export async function loadSettings() {
  state.settings = await api('/api/settings');
}

const PROVIDERS = { bedrock: 'Amazon Bedrock', vertex: 'Google Vertex AI', foundry: 'Microsoft Foundry' };

// Signed in, but not on a plan. The app removes the variables that point Claude Code elsewhere, so
// this is a Console login, or a provider your organization's managed settings choose.
function offPlanLine(c) {
  const provider = PROVIDERS[c.provider];
  if (provider) return `<span class="chip chip--careful">${provider}</span><span>Claude Code is set to use ${provider}, so sorting and drafts are billed there, not to a plan.</span>`;
  if (c.method === 'api_key') return '<span class="chip chip--careful">API key</span><span>Claude Code is signed in with an API key, so sorting and drafts are billed to the API, not a plan.</span>';
  return `<span class="chip chip--careful">Not a plan</span><span>Claude Code is signed in another way (${esc(c.method || 'unknown')}), so sorting and drafts may not run on your plan.</span>`;
}

export function renderSettings() {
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
    : c.plan
      ? `<span class="chip chip--ok">Signed in</span><span>Sorting and drafts run on your claude.ai plan${c.method === 'oauth_token' ? ', through the token from claude setup-token' : ''}. No API credits.</span>`
      : offPlanLine(c);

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
      <p class="hint">Reddit searches, comments and subreddit rules come through treg and are paid from your treg balance, about 8¢ a pull.</p>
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
      <h2 class="subhead">Replies</h2>
      <div class="grid2 grid2--fixed">
        ${field('Reply length', select('replyLength', REPLY_LENGTHS, s.replyLength),
          'How long drafts run. Short reads most like a regular comment. For one longer draft, type “longer” next to Redraft instead.')}
      </div>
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

export const actions = {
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
};

// ---------- events ----------

export async function onSubmit(e) {
  if (e.target.id !== 'treg-form') return;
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

export async function onChange(e) {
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
  }
}
