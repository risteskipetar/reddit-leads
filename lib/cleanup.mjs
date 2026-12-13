// The cleanup round: a second Claude Code pass that edits each finished draft with the cleanup
// rules (the unslop rules), on its own, after the draft is written. The rules ship with the app in
// prompts/cleanup-rules.md. Editing them in Settings saves your copy as cleanup-rules.md in the
// app's root (kept out of git), which wins until you reset it.
import { readFile, writeFile, unlink } from 'node:fs/promises';
import { existsSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { askClaude } from './claude.mjs';

const ROOT = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');
const DEFAULT_RULES = path.join(ROOT, 'prompts', 'cleanup-rules.md');
const YOUR_RULES = path.join(ROOT, 'cleanup-rules.md');

export async function cleanupRules() {
  const custom = existsSync(YOUR_RULES);
  return { custom, rules: (await readFile(custom ? YOUR_RULES : DEFAULT_RULES, 'utf8')).trim() };
}

export async function saveCleanupRules(text) {
  const rules = String(text || '').trim();
  if (rules.length < 40) throw Object.assign(new Error('The rules are nearly empty. Write some, or reset to the default.'), { status: 400 });
  await writeFile(YOUR_RULES, `${rules}\n`);
  return cleanupRules();
}

export async function resetCleanupRules() {
  if (existsSync(YOUR_RULES)) await unlink(YOUR_RULES);
  return cleanupRules();
}

const SCHEMA = {
  type: 'object',
  properties: {
    reply: { type: 'string' },
    changes: { type: 'array', items: { type: 'string' }, maxItems: 6 },
  },
  required: ['reply', 'changes'],
};

/** Runs the cleanup rules over one finished reply. Returns { reply, changes, customRules }. */
export async function cleanUp(text, { model } = {}) {
  const { rules, custom } = await cleanupRules();
  const out = await askClaude({
    system: `You edit writing with the rules below. Follow them.\n\n<rules>\n${rules}\n</rules>\n\nReturn JSON only.`,
    prompt: `Edit the Reddit comment below with the rules. It is written by the founder of a product, in first person, and they will post it from their own account.

Keep:
- every fact, number and claim you leave in, unchanged in meaning. Add no new facts.
- the plain statement that the writer makes the product, wherever it is (you may reword it).
- plain Reddit formatting: short paragraphs, a list only if it already has one, no headings, no bold, no links that weren't there.
- the length: the same or shorter.

Also cut what makes a comment read like an ad: stock disclaimers ("so weigh this accordingly", "take this with a grain of salt"), a run of features listed one after another, and a closing paragraph of plans or limits that the rest of the comment doesn't need.

"changes" lists up to 6 short notes on what you changed (for example "Removed parentheses around the requirements"). If nothing needed changing, return the text as it is and an empty list.

<comment>
${text}
</comment>`,
    schema: SCHEMA,
    model,
  });
  return { ...out, customRules: custom };
}
