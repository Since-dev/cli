# since-dev

Find the code in a repository that is about to stop working: AI model IDs with a shutdown date, runtimes past end of life, dependencies with security advisories or breaking releases. Every finding comes with its file and line, its date, its replacement and its source. When a replacement model works differently (a default that changed, a setting it refuses), the finding says so under it.

```bash
npx since-dev
```

Run it inside any repository. A public GitHub repository needs no sign-in and no setup.

```
  since-dev-lab/demo-shop  main@fd7aa13  scanned just now
  3 with a date   1 undated   2 to review   4 dependencies and 7 files read
  Read from GitHub (main), not your working tree.

  20 days   claude-sonnet-4-5-20250929 on Claude API: retirement 2026-11-30
            src/ai/client.ts:6  and 1 more   use claude-sonnet-5-5
            https://platform.claude.com/docs/en/about-claude/model-deprecations

  passed    Node.js 20: end of life 2026-04-30
            .github/workflows/ci.yml   use 24
            https://endoflife.date/nodejs

  medium    GHSA-qw6h-vgh9-j6wx: express vulnerable to XSS via response.redirect()
            src/server.ts:1   use 4.20.0
            https://osv.dev/vulnerability/GHSA-qw6h-vgh9-j6wx

  review    openai: 27 changes in newer releases may reach this code
            src/ai/summarize.ts:7

  review    @anthropic-ai/sdk: 6 changes in newer releases may reach this code
            src/ai/client.ts:9  and 1 more

  Full report   https://since.dev/scan/since-dev-lab/demo-shop?utm_source=cli
  Next          npx since-dev init   your coding agent checks before it writes
```

That is the output for [a small demo repository](https://github.com/since-dev-lab/demo-shop) on November 10, 2026, with one row left out. To see all of it yourself: `npx since-dev since-dev-lab/demo-shop`.

## Run it

| With | Command |
| --- | --- |
| Node 18 or newer | `npx since-dev` |
| uv | `uvx since-dev` |
| pipx | `pipx run since-dev` |

To keep it, `npm install -g since-dev` or `pip install since-dev` gives you the command `since`. The npm and PyPI packages are the same CLI: no dependencies in either, and one set of tests holds both to the same output, character for character.

## Commands

| Command | What it does |
| --- | --- |
| `since` | Checks the repository you are in. It reads the `origin` remote to know which one. |
| `since <owner/repo>` | Checks any public GitHub repository. A GitHub URL works too. |
| `since init` | Sets up your coding agent to check before it writes. See below. |
| `since calendar` | What ends in the next 30 days: model retirements, runtime end of life, API removals. `--within 90d`, `--provider openai`. |
| `since changed <package>` | Breaking changes and deprecations of a package. `--since 4.19.2` lists only what changed after that version, and `--to 4.21.2` only up to the version you move to, with each release in between and how fully Since read it. `--ecosystem pypi` picks the registry. Needs a key. |
| `since stack <domain|org>` | What a company's public code names, by its website's domain or its GitHub organization: AI providers and models (each with whether it is retired or retiring), packages beside the newest release, runtimes past end of life, APIs and CI actions. `--since 2026-10-01` adds what it names now that it did not then. An organization not read yet is read in the next daily crawl, free. Needs a key; 20 credits a lookup. |
| `since check` | The same check for CI: exit 1 when a finding fails. See below. |
| `since login`, `since logout` | Sign in for private repositories, and remove the stored key. |
| `since watches` | What your workspace watches: each watched check, what it holds, until when, and the new findings it has sent. Needs a key. |
| `since watches remove <id>` | Stop watching one. It is deleted 30 days later, and until then it can be restored in the app. |

`--all` shows every finding (10 by default), `--json` prints the answer as JSON, `--within 30d` keeps only dates within that many days.

Findings are listed with the next deadline first, then dates that have passed, then security advisories with no date, then the ones marked `review`: Since found the name in your code but could not prove the change reaches it. When a dependency has many of those at one line, they print as one row with the count.

## Set up your coding agent

Coding agents write the model IDs and versions that were current when they were trained. This makes yours check first:

```bash
npx since-dev init
```

It shows the files it would write and asks before it writes them:

| File | For |
| --- | --- |
| `.mcp.json` | Claude Code |
| `.cursor/mcp.json` | Cursor |
| `.vscode/mcp.json` | VS Code |
| `.codex/config.toml` | Codex, when it is set up here |
| `.gemini/settings.json` | Gemini CLI, when it is set up here |
| `.devin/mcp_config.json` | Devin Desktop (formerly Windsurf), when it is set up here |
| `.zed/settings.json` | Zed, when it is set up here |
| `.kiro/settings/mcp.json` | Kiro, when it is set up here |
| `.junie/mcp/mcp.json` | Junie, when it is set up here |
| `.amp/settings.json` | Amp, when it is set up here |
| `opencode.json` | OpenCode, when it is set up here |
| `.claude/rules/since.md` | Claude Code's rule |
| `.cursor/rules/since.mdc` | Cursor's rule |
| `GEMINI.md` | Gemini CLI's rule, between two markers |
| `AGENTS.md` | The rule Codex and other agents read, between two markers |

The config files connect the Since.dev tools. Claude Code, Cursor and VS Code always get theirs; each other agent gets its file when it is in use here (its folder in the repository, or its own folder in your home directory), and `--all` writes every one. Codex reads its file in a trusted project and signs in with `codex mcp login since`; Amp asks you to approve a project's server once (`amp mcp approve since`). The last four files hold one short rule that says when to check: before the agent writes a model ID, adds or upgrades a dependency, or writes a runtime version. Connecting the tools alone leaves it to the agent to think of them. The rule is what makes it check without being asked.

`--yes` writes without asking, for a script. `--dry-run` only shows what it would write.

Commit the files and everyone who clones the repository gets the same setup. No key goes in any file: the first tool call opens a sign-in in the browser.

It only ever adds its own: the `since` entry in each config file, its two rule files, and its marked block in `GEMINI.md` and `AGENTS.md`. Everything else in those files stays as it is, a second run changes nothing, and a file it cannot read as plain JSON (Zed's settings often have comments), or a Codex `[mcp_servers.since]` table of your own, is left alone with the lines to add by hand.

## What it sends

- **A public GitHub repository:** only its name. Since reads the default branch from GitHub, so uncommitted work and other branches are not in the answer. It is free: 25 scans a day per address, and a scan is kept for an hour.
- **A private repository, after `since login`:** if the repository is connected to your Since workspace and your plan includes it, the answer comes from there. Otherwise the CLI sends the manifests it finds in the folder (`package.json`, `requirements*.txt`, `pyproject.toml`, `go.mod`, `Cargo.toml`, `Gemfile`, `composer.json`, `pom.xml`, `build.gradle`, `*.csproj`), each with the lockfiles beside it, 50 files at most unless you raise `--max-files`. This check never sends source files. They go together as one set of files (50 files at a time), so each version is read as the lockfile pins it, or as a fresh install would land when there is no lockfile. A set costs 2 credits for each file that names a package or runtime, at most 20.
- `--local` checks the manifests in the folder even when the repository is public, for work you have not pushed.
- `since init --hook` (or yes to its question) adds three hooks to Claude Code's settings for you alone (`.claude/settings.local.json`, never committed): after each file the agent writes, `since hook post-tool-use` sends that file to Since if it names a model, a version, a runtime or a package, and tells the agent only what is proven on the lines it wrote. It waits six seconds at most (a file with a model id just written takes about three), says nothing when the file is clean or Since is slow, never sends an unchanged file again and never says one note twice. The file is not stored. It costs 2 credits a file that names something, as a check of files does. When the agent finishes its turn, `since hook stop` checks the files it changed in the session, with the manifests and lockfiles beside them, as one set, and tells the agent what it has not been told already; `since hook stop --block` in the settings makes the agent fix it before it stops. Each session starts with `since hook session-start`'s brief: the project's runtimes and models with their dates and replacements, the packages a major release behind, and the totals, from one check a day of its manifests, runtime files and the files that name a model (sooner when those change).
- **Other coding agents.** `since hook <event> --client cursor|codex|gemini` reads each agent's own hook input and answers the way it takes it. Each agent can go on after its finish check but cannot take a note without going on, so `since hook stop` answers there only with `--block`.
  - **Cursor** runs Claude Code's hooks from `.claude/settings.local.json` by default ("Include Third-Party Plugins, Skills, and Other Configs"), so `since init --hook` covers it. To use Cursor's own hooks instead, put this in `~/.cursor/hooks.json` (and leave the Claude Code hooks off, or both run):
    `{"version": 1, "hooks": {"postToolUse": [{"command": "since hook post-tool-use --client cursor", "matcher": "Write", "timeout": 10}], "sessionStart": [{"command": "since hook session-start --client cursor", "timeout": 20}], "stop": [{"command": "since hook stop --client cursor --block", "timeout": 15}]}}`
  - **Codex** reads `~/.codex/hooks.json`, and runs a hook only after you trust it in `/hooks`:
    `{"hooks": {"PostToolUse": [{"matcher": "apply_patch|Edit|Write", "hooks": [{"type": "command", "command": "since hook post-tool-use --client codex", "timeout": 10}]}], "SessionStart": [{"hooks": [{"type": "command", "command": "since hook session-start --client codex", "timeout": 20}]}]}}`
  - **Gemini CLI** reads the `hooks` of `~/.gemini/settings.json` (timeouts in milliseconds):
    `{"hooks": {"AfterTool": [{"matcher": "write_file|replace", "hooks": [{"type": "command", "command": "since hook post-tool-use --client gemini", "timeout": 10000}]}], "SessionStart": [{"hooks": [{"type": "command", "command": "since hook session-start --client gemini", "timeout": 20000}]}]}}`
- `since check --to npm:express@4.21.2` asks whether a move of one of the folder's packages is clear for its code: the manifests and lockfiles, and the code files that import the package, go as one set, and the answer is the move's receipt. Clear means every release of the move was read in full and nothing in them reaches the code, said as nothing found in what was read; not clear names the release, the change and the line, and fails a check; not settled names what was not read.
- `since check --staged` checks what git has staged, as git will commit it: the staged files that name a model, a version, a runtime or a package, with the manifests and lockfiles nearest them, as one set. Only findings in the staged files count, so a commit is never held for what it did not touch. `since init --pre-commit` (or yes to its question) writes `.git/hooks/pre-commit` to run it, for you alone, and never over a pre-commit hook you already have.
- `--watch` (with `since` or `since check`) checks the manifests in the folder and keeps watching them for 90 days: Since keeps the packages, versions and runtime versions each one names, with the file and line, never the file itself, and tells your workspace's webhooks when something new reaches them. Each watch is named after the repository (`owner/repo` from the `origin` remote, else the folder's name), so a `package.json` in two projects is watched apart. Running it again renews the watches. Watching is free and needs a key.

## In CI

```yaml
- run: npx since-dev check --fail-on high
  env:
    SINCE_DEV_KEY: ${{ secrets.SINCE_DEV_KEY }}
```

With a key it checks the manifests of the checkout. Without one it reads the default branch of a public repository from GitHub, and says so.

| Exit code | Meaning |
| --- | --- |
| 0 | Nothing proven at or above `--fail-on` (`low`, `medium`, `high` by default, `critical`, or `none`). |
| 1 | At least one finding fails. A finding marked `review` never fails a run. |
| 2 | Something for you to fix: a refused key, a bad option, no manifests. |

If Since cannot be reached, or the free scans for the day are used up, the run passes with a note. An outage on our side never fails your build.

On GitHub Actions, [since-dev/check](https://github.com/since-dev/check) does the same with annotations on the files and a table in the run summary.

## Sign in

```bash
since login
```

It asks for your email, prints a link, and waits while you approve it in the browser. The key is stored in `~/.config/since/credentials.json`, readable only by you. Setting `SINCE_DEV_KEY` works as well and wins over the stored key. `since logout` removes the stored key.

## Develop

```bash
node --test test.mjs
python3 -m unittest test_cli
```

Each file in `fixtures/` is one run: the arguments, the folder, and the answers the API gives. `expected/` holds what that run prints, requests and writes. Both test suites replay every fixture and compare with the same expected file. After a change to the Node side, `UPDATE_EXPECTED=1 node --test test.mjs` rewrites the expected files: read the diff, then make the Python side match.

## License

MIT. The data comes from [Since.dev](https://since.dev): the [calendar](https://since.dev/calendar) of what ends when, and the [API](https://since.dev/docs) behind this CLI.
