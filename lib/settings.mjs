// settings.json in the app's root: the treg key, the cleanup switch, and how pulls and drafts run. Written owner-only (0600)
// and kept out of git; the key never goes back to the browser, only its last four characters.
import { readFile, writeFile, rename, chmod } from 'node:fs/promises';
import { existsSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const FILE = path.join(path.dirname(fileURLToPath(import.meta.url)), '..', 'settings.json');
const DEFAULTS = {
  tregToken: null,
  tregUrl: 'https://treg.to',
  cleanup: true,
  lookBack: 'month', // week, month, 3months, 6months, year, 2years, all or custom
  lookFrom: null, // custom range, YYYY-MM-DD
  lookTo: null, // custom range end; empty = today
  minMatch: 50, // threads Claude Code scores below this go to Ignored as sorted out
  scoreModel: 'sonnet',
  replyLength: 'short', // short, medium or detailed
  draftModel: null, // null = Claude Code's default
  cleanupModel: null, // null = the same as draftModel
};

// How far back a pull looks, in days. Reddit's search only filters by a recent period, so a pull
// searches the smallest one that covers this and drops threads posted outside it (lib/pull.mjs).
export const LOOK_BACK = { week: 7, month: 30, '3months': 91, '6months': 182, year: 365, '2years': 730, all: Infinity, custom: null };
export const DATE = /^\d{4}-\d{2}-\d{2}$/;
export const MODELS = ['haiku', 'sonnet', 'opus', 'fable'];
export const REPLY_LENGTHS = ['short', 'medium', 'detailed'];

let cache = null;

export async function getSettings() {
  if (!cache) cache = { ...DEFAULTS, ...(existsSync(FILE) ? JSON.parse(await readFile(FILE, 'utf8')) : {}) };
  return cache;
}

export async function saveSettings(patch) {
  const next = { ...(await getSettings()), ...patch };
  await writeFile(`${FILE}.tmp`, JSON.stringify(next, null, 2), { mode: 0o600 });
  await rename(`${FILE}.tmp`, FILE);
  await chmod(FILE, 0o600);
  cache = next;
  return next;
}

export const mask = (token) => (token ? `····${token.slice(-4)}` : null);
