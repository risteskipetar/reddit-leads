// Reddit data through treg, which holds the provider keys and bills the team's treg balance.
// With a key saved in Settings (or TREG_TOKEN in the environment) it calls treg over HTTP, so the
// treg CLI isn't needed. Without one it falls back to the CLI and whoever is signed in there.
import { execFile } from 'node:child_process';
import { getSettings } from './settings.mjs';

async function auth() {
  const s = await getSettings();
  const token = s.tregToken || process.env.TREG_TOKEN || null;
  const base = (s.tregUrl || process.env.TREG_URL || 'https://treg.to').replace(/\/+$/, '');
  if (token) return { mode: 'http', token, base, source: s.tregToken ? 'settings' : 'env' };
  return { mode: 'cli', source: 'cli' };
}

function friendly(status, text, endpoint) {
  if (status === 401 || status === 403) return 'treg didn’t accept the key. Check it in Settings.';
  if (status === 402) return 'Your treg balance is too low for this call. Top it up at treg.to, then try again.';
  return `treg ${endpoint} failed (${status}): ${String(text).slice(0, 200)}`;
}

async function callHttp(a, endpoint, { query = {}, body } = {}) {
  const qs = new URLSearchParams(Object.entries(query).filter(([, v]) => v !== undefined && v !== null).map(([k, v]) => [k, String(v)]));
  const res = await fetch(`${a.base}/call/${endpoint}${qs.size ? `?${qs}` : ''}`, {
    method: body ? 'POST' : 'GET',
    headers: { 'X-Treg-Token': a.token, 'X-Treg-Client': 'leads-dashboard', ...(body ? { 'content-type': 'application/json' } : {}) },
    body: body ? JSON.stringify(body) : undefined,
    signal: AbortSignal.timeout(190_000),
  });
  const cost = Number(res.headers.get('x-treg-cost-micro') || 0) / 1e6;
  const text = await res.text();
  if (!res.ok) throw Object.assign(new Error(friendly(res.status, text, endpoint)), { cost });
  try {
    return { data: JSON.parse(text), cost };
  } catch {
    throw Object.assign(new Error(`treg ${endpoint} returned something that isn't JSON`), { cost });
  }
}

function callCli(endpoint, { query = {}, body } = {}) {
  const args = ['call', endpoint];
  for (const [k, v] of Object.entries(query)) if (v !== undefined && v !== null) args.push('-p', `${k}=${v}`);
  if (body) args.push('--data', JSON.stringify(body));
  return new Promise((resolve, reject) => {
    execFile('treg', args, { timeout: 190_000, maxBuffer: 64 * 1024 * 1024 }, (err, stdout, stderr) => {
      const cost = Number(stderr.match(/charged \$([\d.]+)/)?.[1] ?? 0);
      if (err?.code === 'ENOENT') return reject(new Error('No treg key yet. Add one in Settings.'));
      if (err) {
        const why = (stderr || err.message).trim().split('\n').slice(-3).join(' ').slice(0, 300);
        return reject(Object.assign(new Error(`treg ${endpoint} failed: ${why}`), { cost }));
      }
      try {
        resolve({ data: JSON.parse(stdout), cost });
      } catch {
        reject(Object.assign(new Error(`treg ${endpoint} returned something that isn't JSON`), { cost }));
      }
    });
  });
}

export async function tregCall(endpoint, opts = {}) {
  const a = await auth();
  return a.mode === 'http' ? callHttp(a, endpoint, opts) : callCli(endpoint, opts);
}

/** Which treg identity is in use, and its balance. Checks a key before it is saved when given one. */
export async function tregStatus(candidateToken) {
  const a = candidateToken ? { mode: 'http', token: candidateToken, base: (await auth()).base || 'https://treg.to', source: 'candidate' } : await auth();
  if (a.mode === 'http') {
    const base = a.base || 'https://treg.to';
    const headers = { 'X-Treg-Token': a.token };
    const orgs = await fetch(`${base}/orgs`, { headers, signal: AbortSignal.timeout(15_000) });
    if (orgs.status === 401 || orgs.status === 403) return { ok: false, source: a.source, error: 'treg didn’t accept this key.' };
    if (!orgs.ok) return { ok: false, source: a.source, error: `treg answered ${orgs.status}. Try again in a minute.` };
    const list = await orgs.json();
    const org = list.find((o) => o.active) || list[0];
    let balanceUsd = null;
    if (org?.org_id) {
      const b = await fetch(`${base}/orgs/${org.org_id}/balance?limit=1`, { headers, signal: AbortSignal.timeout(15_000) });
      if (b.ok) balanceUsd = (await b.json()).balance_usd ?? null;
    }
    return { ok: true, source: a.source, team: org?.name || null, balanceUsd };
  }
  return new Promise((resolve) => {
    execFile('treg', ['balance'], { timeout: 20_000 }, (err, stdout) => {
      if (err?.code === 'ENOENT') return resolve({ ok: false, source: 'none', error: 'No treg key yet.' });
      if (err) return resolve({ ok: false, source: 'cli', error: 'The treg CLI isn’t signed in. Add a key here, or run `treg login`.' });
      resolve({ ok: true, source: 'cli', team: null, balanceUsd: Number(stdout.match(/Balance\s+\$([\d.]+)/)?.[1] ?? NaN) || null });
    });
  });
}
