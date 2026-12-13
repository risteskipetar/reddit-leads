// What the Settings screen shows, and how a change to it is checked before it's saved.
// The settings themselves are stored by lib/settings.mjs.
import { getSettings, saveSettings, mask, LOOK_BACK, DATE, MODELS, REPLY_LENGTHS } from './settings.mjs';
import { tregStatus } from './treg.mjs';
import { claudeStatus } from './claude.mjs';
import { cleanupRules } from './cleanup.mjs';
import { httpError } from './http.mjs';

// treg and Claude Code are checked when Settings opens and when the key changes; saving any other
// setting reuses the last check so it answers at once.
let lastCheck = null;

export async function settingsView({ fresh = true } = {}) {
  const s = await getSettings();
  if (fresh || !lastCheck) {
    const [treg, claude] = await Promise.all([tregStatus().catch((e) => ({ ok: false, error: e.message })), claudeStatus()]);
    lastCheck = { treg, claude };
  }
  const { treg, claude } = lastCheck;
  const rules = await cleanupRules();
  return {
    treg: { ...treg, savedKey: mask(s.tregToken) },
    claude,
    cleanup: s.cleanup !== false,
    lookBack: s.lookBack in LOOK_BACK ? s.lookBack : 'month',
    lookFrom: s.lookFrom || null,
    lookTo: s.lookTo || null,
    minMatch: s.minMatch ?? 50,
    scoreModel: s.scoreModel || 'sonnet',
    replyLength: REPLY_LENGTHS.includes(s.replyLength) ? s.replyLength : 'short',
    draftModel: s.draftModel || null,
    cleanupModel: s.cleanupModel || null,
    customRules: rules.custom,
  };
}

/** Checks a change from the Settings screen, saves it, and returns the screen's new view. */
export async function changeSettings(body) {
  const patch = {};
  if ('tregToken' in body) {
    const token = body.tregToken ? String(body.tregToken).trim() : null;
    if (token) {
      const check = await tregStatus(token);
      if (!check.ok) throw httpError(400, check.error);
    }
    patch.tregToken = token;
  }
  if ('cleanup' in body) patch.cleanup = Boolean(body.cleanup);
  if ('lookBack' in body) {
    if (!(body.lookBack in LOOK_BACK)) throw httpError(400, `Pick one of ${Object.keys(LOOK_BACK).join(', ')}.`);
    patch.lookBack = body.lookBack;
  }
  for (const k of ['lookFrom', 'lookTo']) {
    if (!(k in body)) continue;
    if (body[k] && !DATE.test(body[k])) throw httpError(400, 'Dates look like 2026-12-31.');
    patch[k] = body[k] || null;
  }
  const custom = { ...(await getSettings()), ...patch };
  if (custom.lookBack === 'custom') {
    const today = new Date().toISOString().slice(0, 10);
    if (!custom.lookFrom) throw httpError(400, 'Pick the first day to look from.');
    if (custom.lookFrom > today) throw httpError(400, 'The first day can’t be in the future.');
    if (custom.lookTo && custom.lookTo < custom.lookFrom) throw httpError(400, 'The last day comes before the first day.');
  }
  if ('minMatch' in body) {
    const n = Number(body.minMatch);
    if (!Number.isFinite(n) || n < 0 || n > 100) throw httpError(400, 'The match cut-off is a number from 0 to 100.');
    patch.minMatch = Math.round(n);
  }
  if ('scoreModel' in body) {
    if (!MODELS.includes(body.scoreModel)) throw httpError(400, `Pick one of ${MODELS.join(', ')}.`);
    patch.scoreModel = body.scoreModel;
  }
  if ('replyLength' in body) {
    if (!REPLY_LENGTHS.includes(body.replyLength)) throw httpError(400, `Pick one of ${REPLY_LENGTHS.join(', ')}.`);
    patch.replyLength = body.replyLength;
  }
  for (const k of ['draftModel', 'cleanupModel']) {
    if (!(k in body)) continue;
    if (body[k] && !MODELS.includes(body[k])) throw httpError(400, `Pick one of ${MODELS.join(', ')}, or leave it on the default.`);
    patch[k] = body[k] || null;
  }
  await saveSettings(patch);
  return settingsView({ fresh: 'tregToken' in body });
}
