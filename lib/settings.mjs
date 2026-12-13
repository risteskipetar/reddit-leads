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
  draftModel: null, // null = Claude Code's default
  cleanupModel: null, // null = the same as draftModel
};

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
