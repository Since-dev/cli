// `since init`: the files that put Since in front of a coding agent, written into the repository so a clone carries them.
// It adds its own entry and nothing else: other servers stay as they are, and a file it cannot read as JSON is left alone.
// Two kinds of file: the MCP server's entry for each editor, and a rule for each coding agent, which is what gets a check made
// without being asked for. Each agent reads its own file (Claude Code reads no AGENTS.md when a repository has a CLAUDE.md), so
// each gets one. Nothing is written until the person says yes: it shows what it would write, then asks.

export const MCP_URL = "https://api.since.dev/mcp"
export const TARGETS = [
  { file: ".mcp.json", key: "mcpServers", entry: { type: "http", url: MCP_URL }, what: "Claude Code" },
  { file: ".cursor/mcp.json", key: "mcpServers", entry: { url: MCP_URL }, what: "Cursor" },
  { file: ".vscode/mcp.json", key: "servers", entry: { type: "http", url: MCP_URL }, what: "VS Code" },
]
// The agents set up where they are in use: their folder or file in the repository, or their own folder in the home directory
// (with --all, every one). Each reads a project file of its own, checked against its docs on Dec 6, 2026. `after` is the one
// step the agent asks of a person before it uses a project's server.
export const MORE = [
  { file: ".codex/config.toml", format: "toml", what: "Codex", uses: [".codex"], home: [".codex"], after: "Codex reads .codex/config.toml in a trusted project. Sign in once: codex mcp login since" },
  { file: ".gemini/settings.json", key: "mcpServers", entry: { httpUrl: MCP_URL }, what: "Gemini CLI", uses: [".gemini"], home: [".gemini"] },
  { file: ".devin/mcp_config.json", key: "mcpServers", entry: { url: MCP_URL }, what: "Devin Desktop", uses: [".devin"], home: [".config/devin", ".codeium/windsurf"] },
  { file: ".zed/settings.json", key: "context_servers", entry: { url: MCP_URL }, what: "Zed", uses: [".zed"], home: [".config/zed"] },
  { file: ".kiro/settings/mcp.json", key: "mcpServers", entry: { url: MCP_URL }, what: "Kiro", uses: [".kiro"], home: [".kiro"] },
  { file: ".junie/mcp/mcp.json", key: "mcpServers", entry: { url: MCP_URL }, what: "Junie", uses: [".junie"], home: [".junie"] },
  { file: ".amp/settings.json", key: "amp.mcpServers", entry: { url: MCP_URL }, what: "Amp", uses: [".amp"], home: [".config/amp"], after: "Amp asks before it starts a project's server: amp mcp approve since" },
  { file: "opencode.json", key: "mcp", entry: { type: "remote", url: MCP_URL }, what: "OpenCode", uses: ["opencode.json", ".opencode"], home: [".config/opencode"] },
]
/** Codex's table for the server, as its config.toml names it. */
export const TOML_TABLE = "[mcp_servers.since]"
export const TOML_BLOCK = `${TOML_TABLE}\nurl = "${MCP_URL}"\n`
export const START = "<!-- since:start -->"
export const END = "<!-- since:end -->"
// The rule, a paragraph to a string: what Since checks, when to call it, which tool, and what to skip. The same words wherever a coding
// agent reads them: here, in the rule every listing ships (distribution/cursor/rules/since.mdc), in the Python copy, and in what the
// server says on connect. Tests hold them to the same words.
export const RULE = [
  "Since.dev (the `since` MCP server) checks AI model ids, dependency upgrades, Dockerfiles, GitHub Actions workflows and runtime versions for breaking changes, deprecations and retirements published after your training.",
  "Call it before you write an AI model id, add or upgrade a dependency, write or edit a Dockerfile, a compose file or a CI workflow (the images, runners, actions and runtime versions they name), set a runtime version (.nvmrc, engines, go.mod, pyproject.toml), or write code that calls an AI model or a fast-changing SDK or API; and when an error follows a version bump or began with no code change. Your training data may not include these changes, even for well-known packages such as react, next, openai or pydantic. Call it even when the version was given to you or the fix seems well known: do what was asked, and report what it finds.",
  "Which tool:\n- whats_changed: what changed in a package, model, provider, API or runtime since a version, a date or your training cutoff. With provider and current=true, the model ids to use in new code.\n- check_code: what in this code, file, model id or version is affected, on which line, and what to move to. A runtime version from any file is surface (runtime:nodejs@18); a Dockerfile, a compose file or a GitHub Actions workflow is code with its path.\n- fix_code: the fix, for a snippet or a connected repository. It runs the check itself.",
  "Skip it for code that uses no package, model, API or runtime, for general programming questions, and for the repository's own git history.",
].join("\n\n")
export const BLOCK = `${START}\n## Since.dev\n\n${RULE}\n${END}`
// A rule file of its own is the whole file. Cursor's carries the header that makes it apply in every chat.
export const CLAUDE_RULE = `# Since.dev\n\n${RULE}\n`
export const CURSOR_RULE = `---\ndescription: Check AI model ids, dependencies, Dockerfiles, CI files and runtime versions with Since.dev\nalwaysApply: true\n---\n\n${RULE}\n`
// Each coding agent's rule: a file of Since's own where the agent reads a folder of rules, a marked block in the file it shares with the team's own.
export const RULES = [
  { file: ".claude/rules/since.md", what: "Claude Code's rule", whole: CLAUDE_RULE },
  { file: ".cursor/rules/since.mdc", what: "Cursor's rule", whole: CURSOR_RULE },
  { file: "GEMINI.md", what: "Gemini CLI's rule" },
  { file: "AGENTS.md", what: "the rule Codex and other agents read" },
]

const isObject = (value) => value !== null && typeof value === "object" && !Array.isArray(value)

function sameEntry(have, want) {
  if (!isObject(have)) return false
  const keys = Object.keys(want)
  return Object.keys(have).length === keys.length && keys.every((key) => have[key] === want[key])
}

/** The indent a JSON file already uses: its first indented line decides, two spaces when there is none. */
function indentOf(text) {
  const match = /^([ \t]+)\S/m.exec(text)
  if (!match) return 2
  return match[1].includes("\t") ? "\t" : match[1].length
}

/** A config file with the Since entry in it. status: new, updated, same, or skipped when the file is not plain JSON. */
export function mergeConfig(text, key, entry) {
  if (text === null || text.trim() === "") return { status: "new", text: `${JSON.stringify({ [key]: { since: entry } }, null, 2)}\n` }
  let data
  try {
    data = JSON.parse(text)
  } catch {
    return { status: "skipped", text }
  }
  if (!isObject(data) || (data[key] !== undefined && !isObject(data[key]))) return { status: "skipped", text }
  if (data[key] !== undefined && sameEntry(data[key].since, entry)) return { status: "same", text }
  if (data[key] === undefined) data[key] = {}
  data[key].since = entry
  return { status: "updated", text: `${JSON.stringify(data, null, indentOf(text))}\n` }
}

/**
 * Codex's config.toml with the server's table in it, added at the end. A table of that name that is already there is the person's
 * own: same when it names the URL, skipped (left alone, said by hand) when it names anything else.
 */
export function mergeToml(text) {
  if (text === null || text.trim() === "") return { status: "new", text: TOML_BLOCK }
  const lines = text.split("\n")
  const at = lines.findIndex((line) => line.trim() === TOML_TABLE)
  if (at < 0) return { status: "updated", text: `${text.replace(/\n+$/, "")}\n\n${TOML_BLOCK}` }
  const next = lines.findIndex((line, index) => index > at && /^\s*\[/.test(line))
  const table = lines.slice(at + 1, next < 0 ? lines.length : next)
  return table.some((line) => line.replace(/\s+/g, "") === `url="${MCP_URL}"`) ? { status: "same", text } : { status: "skipped", text }
}

/** Whether an agent is in use here: its folder or file in the repository, or its own folder in the home directory. */
function inUse(io, root, agent) {
  const there = (file) => io.readFile(file) !== null || io.list(file).length > 0
  return agent.uses.some((name) => there(`${root}/${name}`)) || agent.home.some((name) => io.list(`${io.home}/${name}`).length > 0)
}

/** "a", "a and b", "a, b and c". */
const inWords = (names) => (names.length > 1 ? `${names.slice(0, -1).join(", ")} and ${names.at(-1)}` : names.join(""))

/** AGENTS.md with the rule between its two markers: replaced when the markers are there, added at the end when they are not. */
export function mergeRule(text) {
  if (text === null || text.trim() === "") return { status: "new", text: `${BLOCK}\n` }
  const start = text.indexOf(START)
  const end = start < 0 ? -1 : text.indexOf(END, start)
  if (start < 0 || end < 0) return { status: "updated", text: `${text.replace(/\n+$/, "")}\n\n${BLOCK}\n` }
  const next = text.slice(0, start) + BLOCK + text.slice(end + END.length)
  return next === text ? { status: "same", text } : { status: "updated", text: next }
}

/** A file that is Since's own, whole: written when it is missing, replaced when it holds an older rule. */
export function mergeWhole(text, whole) {
  if (text === null || text.trim() === "") return { status: "new", text: whole }
  return text === whole ? { status: "same", text } : { status: "updated", text: whole }
}

/** Where Claude Code reads one person's own settings for a project: never committed, so the hook is theirs alone. */
export const HOOK_FILE = ".claude/settings.local.json"
/** Claude Code's tools that write a file, as its hooks' matcher names them. */
const HOOK_MATCHER = "Write|Edit|MultiEdit"
/** Seconds Claude Code gives each hook before it moves on; each stays silent past its own wait (6 s after a write, 10 s at the finish). */
const HOOK_TIMEOUT_SECONDS = 10
const STOP_TIMEOUT_SECONDS = 15
const BRIEF_TIMEOUT_SECONDS = 20
/** The hooks Since adds: after each write, when the agent finishes its turn, and as a session starts (neither takes a matcher here). */
const HOOKS = [
  { event: "PostToolUse", word: "post-tool-use", entry: (command) => ({ matcher: HOOK_MATCHER, hooks: [{ type: "command", command, timeout: HOOK_TIMEOUT_SECONDS }] }) },
  { event: "Stop", word: "stop", entry: (command) => ({ hooks: [{ type: "command", command, timeout: STOP_TIMEOUT_SECONDS }] }) },
  { event: "SessionStart", word: "session-start", entry: (command) => ({ hooks: [{ type: "command", command, timeout: BRIEF_TIMEOUT_SECONDS }] }) },
]

/**
 * Claude Code's local settings with Since's hooks in them (`hooks.PostToolUse` and `hooks.Stop`): each added beside the person's own
 * hooks, left as it is when a Since hook is already there. status: new, updated, same, or skipped when the file is not plain JSON.
 */
export function mergeHook(text, program) {
  const empty = text === null || text.trim() === ""
  let data = {}
  if (!empty) {
    try {
      data = JSON.parse(text)
    } catch {
      return { status: "skipped", text }
    }
  }
  if (!isObject(data) || (data.hooks !== undefined && !isObject(data.hooks))) return { status: "skipped", text }
  if (HOOKS.some(({ event }) => data.hooks?.[event] !== undefined && !Array.isArray(data.hooks[event]))) return { status: "skipped", text }
  let added = false
  for (const { event, word, entry } of HOOKS) {
    const ours = (handler) => isObject(handler) && typeof handler.command === "string" && new RegExp(`\\bhook ${word}\\b`).test(handler.command) && /since/.test(handler.command)
    if ((data.hooks?.[event] ?? []).some((group) => isObject(group) && Array.isArray(group.hooks) && group.hooks.some(ours))) continue
    data.hooks = { ...(data.hooks ?? {}), [event]: [...(data.hooks?.[event] ?? []), entry(`${program} hook ${word}`)] }
    added = true
  }
  if (empty) return { status: "new", text: `${JSON.stringify(data, null, 2)}\n` }
  return added ? { status: "updated", text: `${JSON.stringify(data, null, indentOf(text))}\n` } : { status: "same", text }
}

/** Whether an answer to a yes-or-no question is a yes. Anything else, an empty line included, is a no. */
export const saidYes = (answer) => /^\s*y(es)?\s*$/i.test(String(answer ?? ""))

const WORDS = {
  new: ["Wrote", "Would write"],
  updated: ["Updated", "Would update"],
  same: ["Unchanged", "Unchanged"],
  skipped: ["Skipped", "Skipped"],
}

/**
 * The write-time hook, asked for apart from the team's files and only for one person: written only after its own yes (`--hook`, or the
 * answer to its question).
 */
async function offerHook(io, program, { dryRun, yes, hook }) {
  const root = io.root()
  const result = mergeHook(io.readFile(`${root}/${HOOK_FILE}`), program)
  const say = (lines) => io.out(`${lines.join("\n")}\n`)
  if (result.status === "same") return
  if (result.status === "skipped") return say([`  ${HOOK_FILE} is not plain JSON, so the write-time hook was not added.`, ""])
  const what = [`  ${WORDS[result.status][hook && !dryRun ? 0 : 1].padEnd(14)}${HOOK_FILE}  Claude Code checks each file it writes and the whole change when it finishes, and starts with a brief (yours only, not committed)`, ""]
  if (hook && !dryRun) {
    io.writeFile(`${root}/${HOOK_FILE}`, result.text, null)
    return say([...what, "  Claude Code now sends each file it writes that names a model, a version, a runtime or a package to Since, and tells its agent", "  what is proven on the lines it wrote; when it finishes, the files it changed are checked together, and each session starts", "  with a short brief of what the project runs on. No file is stored."])
  }
  if (dryRun || yes || !io.tty) return
  say(["  Since can also check each file Claude Code writes, the moment it writes it, and the whole change when it finishes: the files", "  are sent to Since and not stored, and the agent hears only what is proven in what it wrote.", ...what])
  if (!saidYes(await io.prompt("  Add the hook for you? [y/N] "))) return say(["  The hook was not added."])
  io.writeFile(`${root}/${HOOK_FILE}`, result.text, null)
  say(["  Added. Remove it from that file to stop."])
}

export async function init(io, program, { dryRun = false, yes = false, hook = false, preCommit = false, all = false } = {}) {
  const code = await initFiles(io, program, { dryRun, yes, all })
  await offerHook(io, program, { dryRun, yes, hook })
  await offerPreCommit(io, program, { dryRun, yes, preCommit })
  return code
}

/** The git pre-commit hook `since init` writes: it checks what the commit stages, and nothing else. */
export const preCommitHook = (program) => `#!/bin/sh\n# Since.dev (since init --pre-commit): checks what this commit stages. Remove this file to stop.\nexec ${program} check --staged\n`
const OUR_PRE_COMMIT = /\bcheck --staged\b/

/**
 * A git pre-commit hook for the person, apart from the team's files: written only after its own yes (`--pre-commit`, or the answer to its
 * question), and never over a pre-commit hook that is already there, whose owner is told the one line to add instead.
 */
async function offerPreCommit(io, program, { dryRun, yes, preCommit }) {
  const file = io.gitPath ? io.gitPath("hooks/pre-commit") : null
  const say = (lines) => io.out(`${lines.join("\n")}\n`)
  if (!file) return preCommit ? say(["  This folder is not a git repository, so no pre-commit hook was added."]) : undefined
  const existing = io.readFile(file)
  if (existing !== null && OUR_PRE_COMMIT.test(existing)) return
  const shown = file.startsWith(`${io.root()}/`) ? file.slice(io.root().length + 1) : file
  if (existing !== null) {
    if (preCommit || (!dryRun && !yes && io.tty)) say([`  ${shown} is your own, so it was left alone. To check each commit, add this line to it:`, `    ${program} check --staged`])
    return
  }
  const what = [`  ${(preCommit && !dryRun ? "Wrote" : "Would write").padEnd(14)}${shown}  git checks what each commit stages (yours only, not committed)`, ""]
  if (preCommit && !dryRun) {
    io.writeFile(file, preCommitHook(program), 0o755)
    return say([...what, "  Each commit now sends the staged files that name a model, a version, a runtime or a package to Since, and stops only for a", "  proven finding in them at high or above. No file is stored."])
  }
  if (dryRun || yes || !io.tty) return
  say(["  Since can also check each commit before it is made: the staged files that name something are sent and not stored, and the", "  commit stops only for a proven finding in them.", ...what])
  if (!saidYes(await io.prompt("  Add the pre-commit hook for you? [y/N] "))) return say(["  The pre-commit hook was not added."])
  io.writeFile(file, preCommitHook(program), 0o755)
  say(["  Added. Remove that file to stop."])
}

async function initFiles(io, program, { dryRun = false, yes = false, all = false } = {}) {
  const root = io.root()
  const more = MORE.filter((agent) => all || inUse(io, root, agent))
  const notHere = MORE.filter((agent) => !more.includes(agent)).map((agent) => agent.what)
  const config = (target) => (target.format === "toml" ? mergeToml(io.readFile(`${root}/${target.file}`)) : mergeConfig(io.readFile(`${root}/${target.file}`), target.key, target.entry))
  const rows = [...TARGETS, ...more].map((target) => ({ ...target, result: config(target) }))
  for (const rule of RULES) {
    const text = io.readFile(`${root}/${rule.file}`)
    rows.push({ ...rule, result: rule.whole ? mergeWhole(text, rule.whole) : mergeRule(text) })
  }
  const changes = rows.filter((row) => row.result.status === "new" || row.result.status === "updated")
  const skipped = rows.filter((row) => row.result.status === "skipped")
  const width = Math.max(...rows.map((row) => row.file.length)) + 2
  /** The list of files, as what would happen or as what did. */
  const listing = (wrote) => ["", ...rows.map((row) => `  ${WORDS[row.result.status][wrote ? 0 : 1].padEnd(14)}${row.file.padEnd(width)}${row.what}`), ""]
  const byHand = skipped.flatMap((row) =>
    row.format === "toml"
      ? [`  ${row.file} already has a ${TOML_TABLE} table of its own, so it was left alone. To use Since, it needs:`, ...TOML_BLOCK.trimEnd().split("\n").map((line) => `    ${line}`), ""]
      : [`  ${row.file} is not plain JSON, so it was left alone. Add this under "${row.key}" by hand:`, `    "since": ${JSON.stringify(row.entry)}`, ""],
  )
  // The agents left out, in one line, with the flag that adds them.
  const others = notHere.length ? [`  Also for ${inWords(notHere)}: ${program} init --all.`, ""] : []
  const them = changes.length === 1 ? "it" : "them"
  const say = (lines) => io.out(`${lines.join("\n")}\n`)
  const steps = changes.filter((row) => row.after).map((row) => `  ${row.after}`)
  const next = ["  Commit these files: everyone who clones this repository gets the same setup.", "  The first tool call opens a sign-in in the browser. No key goes in any file.", ...steps]

  if (!changes.length) {
    say([...listing(true), ...byHand, ...others, "  Everything is already set up."])
    return 0
  }
  // Nothing is written before a yes: --yes on the command line, or the answer to the question. With nobody to ask, it says how.
  if (yes && !dryRun) {
    for (const row of changes) io.writeFile(`${root}/${row.file}`, row.result.text, null)
    say([...listing(true), ...byHand, ...others, ...next])
    return 0
  }
  say([...listing(false), ...byHand, ...others])
  const again = `${program} init${all ? " --all" : ""}`
  if (dryRun) return say([`  Nothing was written. Run ${again} to write ${them}.`]), 0
  if (!io.tty) return say([`  Nothing was written: there is nobody to ask here. Run ${again} --yes to write ${them}.`]), 0
  if (!saidYes(await io.prompt(`  Write ${changes.length === 1 ? "this file" : `these ${changes.length} files`}? [y/N] `))) return say(["  Nothing was written."]), 0
  for (const row of changes) io.writeFile(`${root}/${row.file}`, row.result.text, null)
  say(["", `  Wrote ${changes.length === 1 ? "it" : `${changes.length} files`}.`, ...next])
  return 0
}
