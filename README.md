# Reddit Leads

A local dashboard of Reddit threads worth replying to. It finds threads where someone could use your product, keeps track of which ones you've answered or ignored, and drafts replies with Claude Code on your own plan. You read the draft, then post it yourself from your own account. Every draft says you make the product; it never poses as a customer.

![The dashboard with a drafted reply, the subreddit rule check and the cleanup round](.github/screenshot.png)

<sub>The example product, Acme Invoices, with made-up threads.</sub>

Brought to you by:

<p>
  <a href="https://aniya.app"><picture><source media="(prefers-color-scheme: dark)" srcset=".github/brand/aniyax-logo-for-dark.png"><img src=".github/brand/aniyax-logo-for-light.png" alt="AniyaX" height="40"></picture></a>
  &nbsp;&nbsp;&nbsp;&nbsp;
  <a href="https://lickingspoons.com"><picture><source media="(prefers-color-scheme: dark)" srcset=".github/brand/licking-spoons-logo-for-dark.svg"><img src=".github/brand/licking-spoons-logo-for-light.svg" alt="Licking Spoons Creator Studio" height="40"></picture></a>
</p>

- [AniyaX](https://aniya.app): AI for X posts and replies, in your own voice.
- [Licking Spoons Creator Studio](https://lickingspoons.com): a Mac app that turns long videos into vertical clips, on the Claude or ChatGPT plan you already pay for.

## What you need

- Node 20 or later. There are no packages to install.
- [Claude Code](https://claude.com/claude-code), signed in with a claude.ai plan. Sorting threads and writing drafts then use your plan, not API credits.
- A [treg](https://treg.to) account with a little balance, for Reddit data. A pull costs about 8¢.
- A Mac for `./open.sh`. On Linux or Windows, `npm start` should work, but it hasn't been tested there.

## How to run it

1. **Check Node.** Run `node -v`. It should say v20 or later.
2. **Sign in to Claude Code.** Install it, run `claude` once and sign in with your claude.ai account. `claude auth status` should show you signed in.
3. **Get a treg key.** Make an account at [treg.to](https://treg.to), add some balance and create an API key. If you have the treg CLI, `treg org agent-new leads --cap 300` makes a key just for this app, limited to 300 calls a day.
4. **Clone the repo.**
   ```bash
   git clone https://github.com/risteskipetar/reddit-leads.git
   cd reddit-leads
   ```
5. **Start it.** Run `./open.sh`. It starts the server on http://localhost:43917 and opens the page. (Elsewhere: `npm start`, then open that address.)
6. **Add your treg key.** Open **Settings**, paste the key and save. The app checks it with treg first and shows your balance. Check that the Claude Code line says it's signed in.
7. **Add your product.** Open **Products**, choose **New product**, enter your website and choose **Fill in from my website**. Claude Code reads your site and fills in the pitch, the search phrases and the facts replies may use. Check the facts, fix what's wrong, then **Save**.
8. **Pull threads.** Choose **Pull new**. It takes about a minute: treg searches Reddit, then Claude Code scores every thread for how well your product fits.
9. **Reply.** Open a thread and choose **Draft reply**. Edit the draft, or type what to change and press Enter. Then **Copy**, **Open on Reddit**, post it yourself, and choose **Mark posted**.

To stop or restart the server:

```bash
./open.sh restart    # after changing server.mjs or lib/
./open.sh stop
LEADS_PORT=5050 ./open.sh   # on another port
```

### Open it from Claude Code (optional)

Save this as `~/.claude/skills/open-leads-dashboard/SKILL.md`, with the path to your clone, and `/open-leads-dashboard` opens the dashboard from any folder:

````markdown
---
name: open-leads-dashboard
description: Open the local Reddit leads dashboard, starting its server first if it isn't running.
---

Run `~/code/reddit-leads/open.sh`. It starts the server if needed and opens http://localhost:43917.
If it fails, read the last lines of `~/code/reddit-leads/server.log` and say what went wrong.
````

## How it works

- **Pull new** searches Reddit through treg, skips every thread already in the tracker, then Claude Code scores what's left. Threads under the match cut-off go to Ignored as "Sorted out", so you can still check them. Leads that pass are looked up once more, and the ones locked or archived on Reddit go to Ignored too, since nobody can reply there.
- **Mentions** are posts and comments that name the product. Claude Code checks each one is really about the product, not the same words used for something else.
- **Reply** loads the thread's comments and the subreddit's rules (rules are cached for 7 days). **Draft reply** asks Claude Code for a reply that reads like a comment, not an ad: something useful about the poster's problem first, then the product in a sentence that says you made it, with one or two of its facts and no prices unless they asked. It then checks the reply against the subreddit's rules.
- **Cleanup round**: after each draft, a second Claude Code pass edits it with the cleanup rules ([prompts/cleanup-rules.md](prompts/cleanup-rules.md)) to take out the habits that make writing read as AI, and anything that still reads like an ad. The panel shows what changed and the text before cleanup. **Clean up** runs the same pass on whatever is in the box, your own writing included. Turn the automatic round off in Settings.
- **Copy**, **Open on Reddit**, post it yourself, then **Mark posted** (paste the link to your comment if you want it tracked). **Ignore** hides a thread for good; **Restore** brings it back.

Claude Code runs with no MCP servers and no tools, so Reddit text can't make it do anything but write a draft. Every `ANTHROPIC_*` and `CLAUDE_CODE_USE_*` variable (API keys, tokens, base URLs, Bedrock, Vertex and the rest) is removed from its environment and your Claude Code settings files are skipped, so it runs on your claude.ai plan and nowhere else. The one exception is "Fill in from my website", which may use WebFetch to read your site when its pages are built by JavaScript.

The server listens on your machine only, and the API answers only the dashboard's own page, so another website open in your browser can't start a pull or a draft.

## Products

**Products** in the sidebar lists your products. **New product** opens a form; enter your website and choose **Fill in from my website**: the server reads your home page and up to 7 pages like pricing, features and FAQ, and Claude Code fills in the name, pitch, audience, search phrases, brand names and the facts replies may use. It also lists what your site doesn't say. Check the facts, then save.

Each product is a folder in `products/<folder name>/` with `product.json` (name, pitch, audience, search phrases, brand names) and `claims.md` (the only facts a draft may use). `products/` is git-ignored, so your products stay on your machine. [examples/acme-invoices](examples/acme-invoices) shows both files for a made-up product; to start from it, copy it:

```bash
cp -R examples/acme-invoices products/my-product
```

You can edit the files by hand; the server reads them fresh, so a page reload is enough. Don't rename a folder after a pull: threads are filed under it.

## Settings

- **treg**: paste a key, and it's checked with treg before it's saved. It's stored in `settings.json` (owner-only, git-ignored) and never sent back to the page in full. `TREG_TOKEN` in the environment works too, and without either the app uses the treg CLI's sign-in if it's installed.
- **Claude Code**: shows whether it's signed in, and warns when it isn't on your claude.ai plan (an API key, or Bedrock, Vertex or Foundry set by your organization).
- **Pulls**, for every product: how far back a pull looks (past week, month, 3 months, 6 months, year, 2 years, any time, or between two dates) and which threads to keep, by Claude Code's 0 to 100 match score. Reddit's search only narrows to the past week, month or year, or all time, so for other windows a pull searches the smallest period that covers it and keeps the threads posted inside it.
- **Replies**: how long drafts run: Short (two to four sentences, the default), Medium or Detailed. For one longer draft, type "longer" next to Redraft.
- **Models**: one each for sorting threads, writing replies and the cleanup round (Haiku, Sonnet, Opus or Fable; replies can use Claude Code's default, and the cleanup round the replies model).
- **Cleanup round**: on or off, and **Edit rules**. The rules that ship with the app are in `prompts/cleanup-rules.md`. Your edits are saved as `cleanup-rules.md` in the app's root (git-ignored) and win until you choose **Reset to default**.

Every setting saves as you change it.

## Files

| Path | What it is |
|---|---|
| `products/<folder>/` | `product.json` and `claims.md` for each of your products. Git-ignored. |
| `examples/acme-invoices/` | An example product to copy. |
| `tracker.json` | Every thread ever pulled, with status, drafts (before and after cleanup) and comments; the subreddit rules cache; a log of pulls. Git-ignored. |
| `settings.json` | The treg key and every setting on the Settings screen. Owner-only, git-ignored. |
| `cleanup-rules.md` | Your edited cleanup rules, if you edited them. Git-ignored. |
| `prompts/cleanup-rules.md` | The cleanup rules that ship with the app. |
| `server.mjs`, `lib/` | The local server. `server.mjs` holds the routes; `lib/` has one file per job: products, pulls, threads and drafts, settings, treg and Claude Code calls, the website reader, the tracker. No dependencies. |
| `public/` | The dashboard page: `app.js` starts it, and `js/` has one module per screen, loaded by the browser with no build step. |
| `open.sh` | Starts, restarts or stops the server and opens the page. |
| `server.log` | The server's output. Git-ignored. |

## Contributing

Fixes and improvements are welcome. To send one:

1. **Fork** this repo on GitHub, then clone your fork.
2. **Make a branch** for your change: `git checkout -b fix/what-it-fixes`.
3. **Make the change and try it** in the dashboard. Run `./open.sh restart` after changing `server.mjs` or `lib/`; changes in `public/` only need a page reload.
4. **Push the branch to your fork and open a pull request** against `main` here. Say what it changes and how you checked it, with a screenshot if the page changed.
5. **Wait for review.** `main` is protected: every pull request needs the maintainer's approval, and only [Petar Risteski](https://github.com/risteskipetar) can approve and merge.

Please keep to these:

- No dependencies. The server runs on Node alone, and the page is plain HTML, CSS and JavaScript.
- Keep the reply rules: every draft says the poster makes the product, it never poses as a customer, and nothing is posted to Reddit without a person posting it.
- Don't commit your `products/`, `tracker.json`, `settings.json` or keys.
- For a bigger change, open an issue first so we can agree on it before you build it.

## License

[MIT](LICENSE)
