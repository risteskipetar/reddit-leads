// Claude Code in print mode, on the claude.ai plan you're signed in with (the API key is
// removed from its environment so it can't fall back to API billing). It gets no MCP servers and
// no tools unless a caller names one (only "Fill in from my website" does, WebFetch, as a fallback):
// Reddit text goes into the prompt, so the worst a hostile post can do is spoil a draft you read
// before posting.
import { spawn, execFile } from 'node:child_process';
import os from 'node:os';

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

  const env = { ...process.env };
  delete env.ANTHROPIC_API_KEY;

  return new Promise((resolve, reject) => {
    const child = spawn('claude', args, { cwd: os.tmpdir(), env, stdio: ['pipe', 'pipe', 'pipe'] });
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

/** Whether Claude Code is installed and signed in, and how. */
export function claudeStatus() {
  return new Promise((resolve) => {
    execFile('claude', ['auth', 'status'], { timeout: 15_000 }, (err, stdout) => {
      if (err?.code === 'ENOENT') return resolve({ ok: false, error: 'Claude Code isn’t installed. Install it from claude.com/claude-code.' });
      try {
        const s = JSON.parse(stdout);
        if (!s.loggedIn) return resolve({ ok: false, error: 'Claude Code isn’t signed in. Run `claude` once and sign in.' });
        resolve({ ok: true, method: s.authMethod, apiKey: s.authMethod !== 'claude.ai' });
      } catch {
        resolve({ ok: false, error: 'Couldn’t read Claude Code’s sign-in status.' });
      }
    });
  });
}
