// Claude Code in print mode, on the claude.ai plan you're signed in with. Every way to point it
// somewhere else (an API key or token, a base URL, Bedrock, Vertex and the rest) is removed from its
// environment, and --restricted makes it ignore your settings files, so it can't fall back to API
// billing or another endpoint. The Settings check runs the same way. It gets no MCP servers and
// no tools unless a caller names one (only "Fill in from my website" does, WebFetch, as a fallback):
// Reddit text goes into the prompt, so the worst a hostile post can do is spoil a draft you read
// before posting.
import { spawn, execFile } from 'node:child_process';
import os from 'node:os';

// Claude Code takes its sign-in, endpoint and provider from ANTHROPIC_* variables and switches to
// Bedrock, Vertex and the like with CLAUDE_CODE_USE_*. What's left is the claude.ai sign-in, or
// CLAUDE_CODE_OAUTH_TOKEN, the plan token `claude setup-token` makes.
const OFF_PLAN = /^(ANTHROPIC_|CLAUDE_CODE_USE_)/;
export const planEnv = (env = process.env) => Object.fromEntries(Object.entries(env).filter(([k]) => !OFF_PLAN.test(k)));
const PLAN_METHODS = new Set(['claude.ai', 'oauth_token']);

export function askClaude({ system, prompt, schema, model, tools = [], timeoutMs = 300_000 }) {
  const args = [
    '-p',
    '--output-format', 'json',
    '--tools', tools.join(','),
    '--strict-mcp-config',
    '--restricted',
    '--no-session-persistence',
    '--system-prompt', system,
    '--json-schema', JSON.stringify(schema),
  ];
  if (tools.length) args.push('--allowedTools', tools.join(','));
  if (model) args.push('--model', model);

  return new Promise((resolve, reject) => {
    const child = spawn('claude', args, { cwd: os.tmpdir(), env: planEnv(), stdio: ['pipe', 'pipe', 'pipe'] });
    let out = '';
    let err = '';
    const timer = setTimeout(() => {
      child.kill('SIGTERM');
      reject(new Error('Claude Code took too long to answer. Try again.'));
    }, timeoutMs);

    child.stdout.on('data', (d) => (out += d));
    child.stderr.on('data', (d) => (err += d));
    child.on('error', (e) => {
      clearTimeout(timer);
      reject(new Error(`Couldn't start Claude Code: ${e.message}`));
    });
    child.on('close', (code) => {
      clearTimeout(timer);
      let res;
      try {
        res = JSON.parse(out);
      } catch {
        return reject(new Error(`Claude Code stopped (exit ${code}). ${err.trim().slice(0, 300)}`));
      }
      if (res.is_error || !res.structured_output) {
        return reject(new Error(`Claude Code couldn't answer: ${String(res.result || err || 'no output').slice(0, 300)}`));
      }
      resolve(res.structured_output);
    });

    child.stdin.end(prompt);
  });
}

/**
 * Whether Claude Code is installed and signed in, and how, seen the way askClaude runs it.
 * plan is true when calls run on a claude.ai plan; otherwise method and provider say where they go.
 */
export function claudeStatus() {
  return new Promise((resolve) => {
    execFile('claude', ['--restricted', 'auth', 'status'], { cwd: os.tmpdir(), env: planEnv(), timeout: 15_000 }, (err, stdout) => {
      if (err?.code === 'ENOENT') return resolve({ ok: false, error: 'Claude Code isn’t installed. Install it from claude.com/claude-code.' });
      try {
        const s = JSON.parse(stdout);
        if (!s.loggedIn) return resolve({ ok: false, error: 'Claude Code isn’t signed in. Run `claude` once and sign in.' });
        const provider = s.apiProvider || 'firstParty';
        resolve({ ok: true, method: s.authMethod, provider, plan: PLAN_METHODS.has(s.authMethod) && provider === 'firstParty' });
      } catch {
        resolve({ ok: false, error: 'Couldn’t read Claude Code’s sign-in status.' });
      }
    });
  });
}
