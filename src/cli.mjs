// The whole CLI: run(argv, io) returns the exit code. Everything it touches (network, files, clock, terminal) comes in
// through io, so the tests replay it from fixtures, and since_dev/cli.py prints the same text from the same fixtures.
//
// Exit codes: 0 done. `check`: 1 when a finding fails, 2 when the caller has something to fix, 0 when Since could not be
// reached (an outage never fails a build). Every other command: 1 when it could not finish, 2 for a usage error.

import { createHash } from "node:crypto"
import { init } from "./init.mjs"
import { MAX_CHARACTERS, MAX_SET_FILES, checkBody, fileSets, filesToSend, findManifests, importingFiles, isLockfile, parseRepo } from "./local.mjs"
import { BRIEF_TIMEOUT_MS, HOOK_TIMEOUT_MS, namesSomething, nearestDeclarations, postToolUse, sessionStart, STOP_TIMEOUT_MS, stopHook } from "./hook.mjs"
import { briefAnswer, claudeEvents, CLIENTS, stopAnswer, writeAnswer } from "./clients.mjs"
import * as text from "./render.mjs"

export const VERSION = "0.10.0"
const DEFAULT_API = "https://api.since.dev"
const SITE = "https://since.dev"
const APP = "https://app.since.dev"
const COMMANDS = ["check", "calendar", "changed", "stack", "init", "login", "logout", "watches", "hook", "help", "version"]
const SWITCHES = ["all", "json", "local", "watch", "staged", "dry-run", "yes", "hook", "pre-commit", "block", "no-color", "help", "version"]
const OPTIONS = ["fail-on", "within", "provider", "ecosystem", "since", "to", "email", "max-files", "client"]
const FAIL_ON = ["low", "medium", "high", "critical", "none"]
const MAX_PAGES = 10
const MAX_WAIT_MS = 60_000

export function parseArgs(argv) {
  const args = { command: null, positional: [], flags: {}, error: null }
  for (let index = 0; index < argv.length; index++) {
    const word = argv[index]
    if (word === "-h") args.flags.help = true
    else if (word === "-v") args.flags.version = true
    else if (word.startsWith("--")) {
      const equals = word.indexOf("=")
      const name = equals < 0 ? word.slice(2) : word.slice(2, equals)
      if (SWITCHES.includes(name) && equals < 0) args.flags[name] = true
      else if (OPTIONS.includes(name)) {
        const value = equals < 0 ? argv[++index] : word.slice(equals + 1)
        if (value === undefined || value === "") {
          args.error = `--${name} needs a value.`
          return args
        }
        args.flags[name] = value
      } else {
        args.error = `Unknown option: ${word}`
        return args
      }
    } else if (args.command === null && args.positional.length === 0 && COMMANDS.includes(word)) args.command = word
    else args.positional.push(word)
  }
  return args
}

function help(p) {
  const usage = [
    ["", "check this repository (reads the origin remote)"],
    [" <owner/repo>", "check a public GitHub repository"],
    [" check", "the same for CI: exit 1 when a finding fails"],
    [" calendar", "what ends in the next 30 days"],
    [" changed <package>", "breaking changes and deprecations of a package"],
    [" stack <domain|org>", "what a company's public code names, and how current it is"],
    [" init", "set up your coding agent to check before it writes"],
    [" login", "sign in, for private repositories"],
    [" logout", "remove the stored key"],
    [" watches", "list what this workspace watches"],
    [" watches remove <id>", "stop watching one"],
    [" hook post-tool-use", "run by your coding agent after each write: what it wrote, checked"],
    [" hook stop", "run by your coding agent when it finishes: the whole change, checked"],
    [" hook session-start", "run by your coding agent as a session starts: this project's brief"],
  ]
  const options = [
    ["--all", "show every finding; init: set up every coding agent"],
    ["--json", "print the answer as JSON"],
    ["--local", "check the manifests in this folder, not GitHub"],
    ["--watch", "check: keep watching the manifests here"],
    ["--fail-on <level>", "check: low, medium, high (default), critical or none"],
    ["--within <days>", "only dates within this many days, as 30d"],
    ["--provider <name>", "calendar: one provider, as openai"],
    ["--ecosystem <name>", "changed: the registry, as npm (default) or pypi"],
    ["--since <version>", "changed: only what changed after this version; stack: a date, YYYY-MM-DD"],
    ["--to <version>", "changed: up to this version, with how each release was read"],
    ["--to <package@version>", "check: is the move clear for this folder's code, as --to npm:express@4.21.2"],
    ["--email <address>", "login: the email to sign in with"],
    ["--dry-run", "init: show what would be written"],
    ["--yes", "init: write without asking"],
    ["--hook", "init: also add the write-time hooks for Claude Code, for you only"],
    ["--block", "hook stop: the agent fixes what is found before it stops"],
    ["--client <name>", "hook: claude (default), cursor, codex or gemini"],
    ["--pre-commit", "init: also add a git pre-commit hook that runs check --staged"],
    ["--staged", "check: only what git has staged, for a pre-commit hook"],
    ["--max-files <n>", "how many manifests and lockfiles to send (default 50)"],
    ["--no-color", "plain text"],
  ]
  const width = Math.max(...usage.map(([words]) => p.length + words.length)) + 3
  const lines = [`since-dev ${VERSION}: what in this repository is about to stop working`, "", "Usage"]
  for (const [words, what] of usage) lines.push(`  ${(p + words).padEnd(width)}${what}`)
  lines.push("", "Options")
  for (const [words, what] of options) lines.push(`  ${words.padEnd(21)}${what}`)
  lines.push("", `Docs  ${SITE}/docs#cli`, "")
  return lines.join("\n")
}

const isObject = (value) => value !== null && typeof value === "object" && !Array.isArray(value)
const clamp = (value, low, high) => Math.min(high, Math.max(low, value))
const wholeNumber = (value) => (typeof value === "number" && Number.isFinite(value) ? Math.trunc(value) : null)

function readJson(content) {
  if (content === null) return null
  try {
    const data = JSON.parse(content)
    return isObject(data) ? data : null
  } catch {
    return null
  }
}

function credentialsPath(io) {
  if (io.platform === "win32" && io.env.APPDATA) return `${io.env.APPDATA}\\since\\credentials.json`
  return `${io.env.XDG_CONFIG_HOME || `${io.home}/.config`}/since/credentials.json`
}

/** The key to call with: SINCE_DEV_KEY, or the one `login` stored. A stored key only ever goes to the API it came from. */
function readKey(io, api) {
  const fromEnv = String(io.env.SINCE_DEV_KEY ?? "").trim()
  if (fromEnv) return { value: fromEnv, source: "env" }
  const stored = readJson(io.readFile(credentialsPath(io)))
  if (stored && typeof stored.api_key === "string" && stored.api_key && (stored.api || DEFAULT_API) === api) {
    return { value: stored.api_key, source: "file" }
  }
  return null
}

function encodeQuery(query) {
  return Object.entries(query)
    .filter(([, value]) => value !== undefined && value !== null && value !== "")
    .map(([name, value]) => `${name}=${encodeURIComponent(String(value))}`)
    .join("&")
}

/** One request. status 0 means Since could not be reached; json is the answer when it is a JSON object. */
export async function call(ctx, method, path, { query, body, key, timeoutMs } = {}) {
  const search = query ? encodeQuery(query) : ""
  const headers = { "User-Agent": `since-cli/${VERSION} (${ctx.io.runtime})`, Accept: "application/json" }
  if (body !== undefined) headers["Content-Type"] = "application/json"
  if (key) headers.Authorization = `Bearer ${key.value}`
  let answer
  try {
    answer = await ctx.io.fetch({
      method,
      url: `${ctx.api}${path}${search ? `?${search}` : ""}`,
      headers,
      body: body === undefined ? null : JSON.stringify(body),
      ...(timeoutMs ? { timeoutMs } : {}),
    })
  } catch {
    return { status: 0, json: null, retryAfter: null }
  }
  const retryAfter = Number.parseInt(String(answer.retryAfter ?? ""), 10)
  return { status: answer.status, json: readJson(answer.text ?? null), retryAfter: Number.isFinite(retryAfter) ? retryAfter : null }
}

const errorOf = (answer) => (answer.json && typeof answer.json.error === "string" ? answer.json.error : null)

/** Say why a request did not answer, and return the exit code that goes with it. */
function refuse(ctx, answer) {
  const { io, p, check } = ctx
  const message = answer.json && typeof answer.json.message === "string" ? answer.json.message : null
  if (answer.status === 0 || answer.status >= 500) {
    const what = errorOf(answer) === "busy" ? "Since is still busy." : "Since could not be reached."
    io.err(`${what} Try again in a minute.${check ? " Nothing was checked, so this run passes." : ""}\n`)
    return check ? 0 : 1
  }
  if (answer.status === 401) {
    io.err(
      ctx.key && ctx.key.source === "env"
        ? `Since refused the key in SINCE_DEV_KEY. Create a new one at ${APP}/api-keys\n`
        : `Since refused the stored key. Sign in again: ${p} login\n`,
    )
  } else if (answer.status === 429) {
    const seconds = wholeNumber(answer.json ? answer.json.retryAfterSec : null) ?? answer.retryAfter
    // A shared CI address runs out of free scans through no fault of the build, so a limit passes a check like an outage does.
    io.err(`${message ?? "Too many requests."}${seconds ? ` Try again in ${text.wait(seconds)}.` : ""}${check ? " Nothing was checked, so this run passes." : ""}\n`)
    return check ? 0 : 1
  } else io.err(`${message ?? `Since answered ${answer.status}.`}\n`)
  return check ? 2 : 1
}

/**
 * The free scan of a public GitHub repository. A busy answer is waited out up to three times. A connection that drops is
 * asked again twice: a long scan can outlast a connection, and asking again costs nothing, since a scan still running is
 * joined and a finished one is served.
 */
async function publicScan(ctx, fullName) {
  let waits = 0
  let drops = 0
  for (;;) {
    const answer = await call(ctx, "POST", "/v1/scan", { body: { repo: fullName } })
    if (answer.status === 200 && answer.json && isObject(answer.json.repository)) return { result: answer.json }
    if (answer.status === 503 && errorOf(answer) === "busy" && waits < 3) {
      waits += 1
      const seconds = clamp(answer.retryAfter ?? 20, 1, 60)
      ctx.io.err(`Since is busy. Trying again in ${text.wait(seconds)}.\n`)
      await ctx.io.sleep(seconds * 1000)
      continue
    }
    if (answer.status === 0 && drops < 2) {
      drops += 1
      ctx.io.err("The connection dropped before the answer came. Asking again.\n")
      continue
    }
    return { answer }
  }
}

/** One keyed check, whole: waits while a connected repository is still being read, then follows every page (pages are free). */
async function checkAll(ctx, body) {
  const started = ctx.io.now()
  let answer = await call(ctx, "POST", "/v1/check", { body, key: ctx.key })
  while (answer.status === 200 && answer.json && answer.json.scanning && Array.isArray(answer.json.findings) && !answer.json.findings.length) {
    const seconds = clamp(wholeNumber(answer.json.scanning.retryAfterSec) ?? 10, 1, 30)
    if (ctx.io.now() - started + seconds * 1000 > MAX_WAIT_MS) break
    ctx.io.err(`Since is still reading this repository. Trying again in ${text.wait(seconds)}.\n`)
    await ctx.io.sleep(seconds * 1000)
    answer = await call(ctx, "POST", "/v1/check", { body, key: ctx.key })
  }
  if (answer.status !== 200 || !answer.json || !Array.isArray(answer.json.findings)) return answer
  const whole = answer.json
  for (let page = 1; page < MAX_PAGES && typeof whole.nextCursor === "string" && whole.nextCursor; page++) {
    const next = await call(ctx, "POST", "/v1/check", { body: { ...body, cursor: whole.nextCursor }, key: ctx.key })
    if (next.status !== 200 || !next.json || !Array.isArray(next.json.findings)) break
    whole.findings = whole.findings.concat(next.json.findings)
    whole.nextCursor = next.json.nextCursor ?? null
  }
  if (whole.nextCursor) whole.truncated = true
  return answer
}

/** A repository connected to the caller's workspace, checked where Since already has its code. */
async function connectedCheck(ctx, fullName) {
  const repos = await call(ctx, "GET", "/v1/repos", { key: ctx.key })
  if (repos.status !== 200 || !repos.json) return { exit: refuse(ctx, repos) }
  const list = Array.isArray(repos.json.repos) ? repos.json.repos : []
  const repo = list.find((entry) => String(entry.fullName).toLowerCase() === fullName.toLowerCase())
  if (!repo) return {}
  const answer = await checkAll(ctx, { repo: repo.id, detail: "summary" })
  if (answer.status === 403 && errorOf(answer) === "impact_api_not_in_plan") return {}
  if (answer.status !== 200 || !answer.json) return { exit: refuse(ctx, answer) }
  return { answer: answer.json, repo }
}

/** The longest watch name the API takes, in UTF-16 code units as it counts them. */
const WATCH_NAME_MAX = 100

/**
 * What a watch of this folder is called: owner/repo from the origin remote, else the folder's own name. Always a name the API takes:
 * on one line, at most 100 characters (cut at a whole character), and never a bare true or false, which the API reads as turning
 * watching on or off: a folder named false is watched as ./false.
 */
export function watchName(io) {
  const repo = parseRepo(io.origin())
  const raw = repo ? `${repo.owner}/${repo.name}` : io.cwd.split(/[\\/]/).filter(Boolean).pop() || ""
  let name = ""
  for (const character of raw.replace(/[\u0000-\u001f\u007f]+/g, " ").trim()) {
    if (name.length + character.length > WATCH_NAME_MAX) break
    name += character
  }
  name = name.trim() || "this folder"
  return /^(?:true|false)$/i.test(name) ? `./${name}` : name
}

/**
 * The manifests in this folder, each with the lockfiles beside it, sent together as sets of files, so the versions read are the installed
 * ones and a range with no lockfile is read as a fresh install would land. With --watch, each manifest is sent and watched on its own,
 * under the folder's name: a watch keeps one file.
 */
async function localCheck(ctx, noOrigin) {
  const { io, p, check } = ctx
  if (!ctx.key) {
    io.err(
      noOrigin
        ? `This folder has no GitHub origin. Name a public repository, as ${p} owner/repo, or sign in to check the files here: ${p} login\n`
        : `Checking the files in this folder needs a key. Sign in first: ${p} login\n`,
    )
    return check ? 2 : 1
  }
  const found = findManifests(io)
  if (!found.length) {
    io.err("No manifests in this folder (package.json, pyproject.toml, go.mod and the like).\n")
    return check ? 2 : 1
  }
  if (!ctx.args.flags.watch) return localSets(ctx, found)
  const files = []
  const notes = []
  const watch = watchName(io)
  let last = null
  if (found.length > ctx.maxFiles) {
    notes.push(`${text.plural(found.length, "manifest")} found, the first ${ctx.maxFiles} checked (each one costs credits). Raise it with --max-files.`)
  }
  for (const file of found.slice(0, ctx.maxFiles)) {
    const content = io.readFile(`${io.cwd}/${file}`)
    if (content === null) notes.push(`${file}: could not be read.`)
    else if (content.length > MAX_CHARACTERS) notes.push(`${file}: over ${text.num(MAX_CHARACTERS)} characters, not sent.`)
    else {
      const answer = await checkAll(ctx, { ...checkBody(file, content), watch })
      if (answer.status === 200 && answer.json && Array.isArray(answer.json.findings)) files.push({ path: file, answer: answer.json })
      else if (answer.status === 401 || answer.status === 402) return refuse(ctx, answer)
      else {
        last = answer
        const message = answer.json && typeof answer.json.message === "string" ? answer.json.message : null
        notes.push(`${file}: ${answer.status === 0 || answer.status >= 500 ? "Since could not be reached." : message ?? `Since answered ${answer.status}.`}`)
      }
    }
  }
  if (!files.length && last) return refuse(ctx, last)
  return report(ctx, { kind: "local", files, notes })
}

/** A move as `--to` gives it: `npm:express@4.21.2`, or `express@4.21.2` with the registry read from the folder's manifests. */
function moveOf(io, value, manifests) {
  const match = /^(?:([a-z][a-z0-9]*):)?(.+)@([^@\s]+)$/i.exec(String(value).trim())
  if (!match) return null
  const named = { npm: "npm", pypi: "pypi", cargo: "cargo", go: "go", gem: "rubygems", rubygems: "rubygems", composer: "packagist", packagist: "packagist", maven: "maven", nuget: "nuget" }
  const ecosystem = match[1] ? named[match[1].toLowerCase()] ?? match[1].toLowerCase()
    : manifests.some((file) => file.endsWith("package.json")) ? "npm" : manifests.some((file) => /requirements[^/]*\.txt$|pyproject\.toml$/.test(file)) ? "pypi" : null
  return ecosystem ? { ecosystem, name: match[2], version: match[3] } : null
}

/**
 * `since check --to <package@version>`: the receipt of a move of one of the folder's packages (Feature 7). The manifests and lockfiles, and
 * the code files that import the package, go as one set of files with `to`; the answer says clear, not clear (the change and the line) or
 * not settled (what was not read). In a check, not clear fails the run.
 */
async function receiptCheck(ctx) {
  const { io, p, c, check, args } = ctx
  if (!ctx.key) {
    io.err(`Checking a move needs a key. Sign in first: ${p} login\n`)
    return check ? 2 : 1
  }
  const manifests = findManifests(io)
  const move = moveOf(io, args.flags.to, manifests)
  if (!move) {
    io.err(`--to takes the package and the version moved to, as ${p} check --to npm:express@4.21.2\n`)
    return 2
  }
  const files = []
  let size = 0
  const add = (file) => {
    if (files.length >= MAX_SET_FILES || files.some((other) => other.path === file.path) || size + file.content.length > MAX_CHARACTERS) return
    files.push(file)
    size += file.content.length
  }
  for (const path of filesToSend(io, manifests)) {
    const content = io.readFile(`${io.cwd}/${path}`)
    if (content !== null && content.length <= MAX_CHARACTERS) add({ path, content })
  }
  for (const file of importingFiles(io, move.name, move.ecosystem)) add(file)
  if (!files.length) {
    io.err("No manifests in this folder (package.json, pyproject.toml, go.mod and the like).\n")
    return check ? 2 : 1
  }
  const answer = await checkAll(ctx, { files, detail: "summary", to: `${move.ecosystem}:${move.name}@${move.version}` })
  if (answer.status !== 200 || !answer.json || !isObject(answer.json.receipt)) return refuse(ctx, answer)
  const receipt = answer.json.receipt
  if (args.flags.json) {
    io.out(`${JSON.stringify(answer.json, null, 2)}\n`)
    return check && receipt.verdict === "not_clear" ? 1 : 0
  }
  const verdict = { clear: "Clear", not_clear: "Not clear", not_settled: "Not settled" }[receipt.verdict] ?? String(receipt.verdict)
  const lines = ["", `  ${c.bold(`${receipt.package?.name ?? move.name} ${receipt.from ?? "?"} to ${receipt.to ?? move.version}`)}  ${verdict}  ${text.plural(files.length, "file")} checked`, "",
    `  ${receipt.sentence}`]
  const listed = isObject(receipt.releases) && Array.isArray(receipt.releases.list) ? receipt.releases.list : []
  if (listed.length) {
    lines.push("")
    for (const release of listed.slice(0, 20)) {
      const how = release.read === "full" ? "read in full" : release.read === "partial" ? `read in part${Array.isArray(release.notRead) && release.notRead.length ? ` (not ${release.notRead.join(", ")})` : ""}`
        : release.read === "reading" ? "still being read" : "could not be read"
      lines.push(`  ${String(release.version).padEnd(14)}${how}`)
    }
    if (listed.length > 20) lines.push(`  ${text.plural(listed.length - 20, "more release")}`)
  }
  for (const entry of Array.isArray(receipt.reaching) ? receipt.reaching : []) {
    const place = Array.isArray(entry.where) ? entry.where.find((where) => where && where.file) : null
    lines.push("", `  ${String(entry.release ?? "").padEnd(14)}${entry.title}${entry.state === "needs_review" ? " (to review)" : ""}`)
    if (place) lines.push(`  ${"".padEnd(14)}${place.file}${typeof place.line === "number" ? `:${place.line}` : ""}`)
  }
  lines.push("")
  io.out(lines.join("\n"))
  return check && receipt.verdict === "not_clear" ? 1 : 0
}

/**
 * `since check --staged`, for a git pre-commit hook: the staged files that name a model, a version, a runtime or a package, as git has
 * staged them, with the manifests and lockfiles nearest them, checked as one set. Only findings in the staged files count, so a commit
 * is never held for what it did not touch.
 */
async function stagedCheck(ctx) {
  const { io, p, check } = ctx
  if (!ctx.key) {
    io.err(`Checking staged files needs a key. Sign in first: ${p} login\n`)
    return check ? 2 : 1
  }
  const root = (io.root() ?? io.cwd).replace(/\/+$/, "")
  const staged = (io.staged?.() ?? []).filter((path) => !path.split("/").some((part) => part === "node_modules" || part === ".git"))
  const read = (path) => (staged.includes(path) ? io.stagedFile(path) : io.readFile(`${root}/${path}`))
  const named = []
  for (const path of staged) {
    const content = read(path)
    if (content !== null && content.trim() && content.length <= MAX_CHARACTERS && namesSomething(path, content)) named.push({ path, content })
  }
  if (!named.length) {
    io.out("Nothing staged names a model, a version, a runtime or a package.\n")
    return 0
  }
  const files = []
  let size = 0
  const add = (file) => {
    if (files.length >= MAX_SET_FILES || files.some((other) => other.path === file.path) || size + file.content.length > MAX_CHARACTERS) return
    files.push(file)
    size += file.content.length
  }
  for (const file of named) add(file)
  const notes = named.length > files.length ? [`${text.plural(named.length, "staged file")} name something; the first ${files.length} were checked.`] : []
  for (const file of named) {
    for (const path of nearestDeclarations(io, root, file.path)) {
      const content = read(path)
      if (content !== null && content.trim()) add({ path, content })
    }
  }
  const answer = await checkAll(ctx, { files, detail: "summary" })
  if (answer.status !== 200 || !answer.json || !Array.isArray(answer.json.findings)) return refuse(ctx, answer)
  const mine = new Set(named.map((file) => file.path))
  const findings = answer.json.findings.filter((finding) => (Array.isArray(finding.where) ? finding.where : []).some((place) => mine.has(place?.file)))
  const kept = { ...answer.json, findings }
  return report(ctx, { kind: "local", staged: true, files: [{ path: null, answer: kept }], drafts: [{ files: files.map((file) => file.path), answer: kept }], notes })
}

/** The folder's manifests and the lockfiles beside them, in sets of files. */
async function localSets(ctx, found) {
  const { io } = ctx
  const listed = filesToSend(io, found)
  const notes = []
  if (listed.length > ctx.maxFiles) notes.push(`${text.plural(listed.length, "file")} found, the first ${ctx.maxFiles} sent. Raise it with --max-files.`)
  const entries = []
  for (const path of listed.slice(0, ctx.maxFiles)) {
    const content = io.readFile(`${io.cwd}/${path}`)
    if (content === null) notes.push(`${path}: could not be read.`)
    else if (content.length > MAX_CHARACTERS) {
      notes.push(`${path}: over ${text.num(MAX_CHARACTERS)} characters, not sent${isLockfile(path) ? "; its manifest was read as a fresh install would land" : ""}.`)
    } else entries.push({ path, content })
  }
  const drafts = []
  let last = null
  for (const set of fileSets(entries)) {
    const answer = await checkAll(ctx, { files: set, detail: "summary" })
    const paths = set.map((file) => file.path)
    if (answer.status === 200 && answer.json && Array.isArray(answer.json.findings)) drafts.push({ files: paths, answer: answer.json })
    else if (answer.status === 401 || answer.status === 402) return refuse(ctx, answer)
    else {
      last = answer
      const message = answer.json && typeof answer.json.message === "string" ? answer.json.message : null
      notes.push(`${paths.join(", ")}: ${answer.status === 0 || answer.status >= 500 ? "Since could not be reached." : message ?? `Since answered ${answer.status}.`}`)
    }
  }
  if (!drafts.length && last) return refuse(ctx, last)
  return report(ctx, { kind: "local", files: drafts.map((draft) => ({ path: null, answer: draft.answer })), drafts, notes })
}

/** The files git shows changed or new under the project folder, as paths inside it. */
function changedPaths(io, cwd) {
  if (typeof cwd !== "string" || !io.changed) return []
  const base = cwd.replace(/\/+$/, "")
  const root = (io.root() ?? base).replace(/\/+$/, "")
  return (io.changed() ?? []).flatMap((path) => {
    const full = `${root}/${path}`
    return full.startsWith(`${base}/`) ? [full.slice(base.length + 1)] : []
  })
}

/** Where a project's brief is kept between sessions: by its folder, never its contents. */
const briefPath = (io, cwd) => `${io.home}/.cache/since-dev/briefs/${createHash("sha256").update(String(cwd)).digest("hex").slice(0, 32)}.json`

/** `since hook session-start`: the project's brief, said at the start of each session, checked again once a day or when its files change. */
async function briefCommand(ctx, event, client) {
  const { io } = ctx
  const file = briefPath(io, event.cwd)
  let cache = {}
  try {
    const saved = JSON.parse(io.readFile(file) ?? "null")
    if (saved && typeof saved === "object" && !Array.isArray(saved)) cache = saved
  } catch {}
  const before = JSON.stringify(cache)
  const card = await sessionStart(ctx, event, cache, (body) => call(ctx, "POST", "/v1/check", { body, key: ctx.key, timeoutMs: BRIEF_TIMEOUT_MS }))
  const output = card ? briefAnswer(client, card) : null
  if (JSON.stringify(cache) !== before) {
    try {
      io.writeFile(file, JSON.stringify(cache), 0o600)
    } catch {}
  }
  if (output) io.out(`${JSON.stringify(output)}\n`)
  return 0
}

/** A hook event's session file: what this session's hook checked and said, kept a day. */
const hookStatePath = (io, session) => `${io.home}/.cache/since-dev/hooks/${String(session).replace(/[^A-Za-z0-9_-]/g, "").slice(0, 80) || "session"}.json`

/**
 * `since hook <event>`, run by a coding agent's hooks (Claude Code). It reads the event from stdin and always exits 0: a check that cannot
 * answer in time says nothing, so the hook never stops the agent.
 */
async function hookCommand(ctx, name) {
  const { io } = ctx
  if (name !== "post-tool-use" && name !== "stop" && name !== "session-start") {
    io.err(`${ctx.p} hook takes post-tool-use, stop or session-start.\n`)
    return 0
  }
  let event = null
  try {
    event = JSON.parse(io.stdin())
  } catch {
    return 0
  }
  if (!ctx.key || !event || typeof event !== "object") return 0
  const client = ctx.args.flags.client ?? "claude"
  // The agent's own event, as the hooks read it: one write, or each file a patch touched.
  const events = claudeEvents(client, event)
  if (!events.length) return 0
  event = events[0]
  if (name === "session-start") return briefCommand(ctx, event, client)
  // Only Claude Code takes a finish note without going on: for the others the finish check runs only when the team chose to block, so no
  // check is paid for that nobody would read.
  if (name === "stop" && client !== "claude" && !ctx.args.flags.block) return 0
  const file = hookStatePath(io, event.session_id)
  let state = { files: {}, notes: [] }
  try {
    const saved = JSON.parse(io.readFile(file) ?? "null")
    if (saved && typeof saved === "object" && saved.files && Array.isArray(saved.notes)) state = saved
  } catch {}
  let output = null
  if (name === "stop") {
    const changed = changedPaths(io, event.cwd)
    const note = await stopHook(ctx, event, state, (body) => call(ctx, "POST", "/v1/check", { body, key: ctx.key, timeoutMs: STOP_TIMEOUT_MS }), changed)
    if (note) output = stopAnswer(client, note, Boolean(ctx.args.flags.block))
  } else {
    const note = await postToolUse(ctx, events.length > 1 ? events : event, state, (body) => call(ctx, "POST", "/v1/check", { body, key: ctx.key, timeoutMs: HOOK_TIMEOUT_MS }))
    if (note) output = writeAnswer(client, note)
  }
  try {
    io.writeFile(file, JSON.stringify(state), 0o600)
  } catch {}
  if (output) io.out(`${JSON.stringify(output)}\n`)
  return 0
}

/** Print what was found and return the exit code. */
function report(ctx, data) {
  const { io, args, p, c, check } = ctx
  const all = Boolean(args.flags.all)
  let items
  if (data.kind === "scan") items = text.scanItems(Array.isArray(data.result.findings) ? data.result.findings : [])
  else if (data.kind === "repo") items = text.checkItems(data.answer.findings, null, p)
  else items = data.files.flatMap((file) => text.checkItems(file.answer.findings, file.path, p))
  if (ctx.within !== null) items = items.filter((item) => item.daysLeft !== null && item.daysLeft <= ctx.within)
  items = text.order(items)
  const failing = check ? items.filter((item) => text.fails(item, ctx.failOn)) : []
  const exit = failing.length ? 1 : 0
  if (args.flags.json) {
    const whole = data.kind === "scan" ? data.result : data.kind === "repo" ? data.answer : data.drafts ? { drafts: data.drafts } : { files: data.files }
    io.out(`${JSON.stringify(whole, null, 2)}\n`)
    return exit
  }

  const lines = [""]
  const notes = []
  const footer = []
  const counts = text.countsLine(items, ctx.within)
  const more = `${p}${check ? " check" : ""}${args.positional.length ? ` ${args.positional[0]}` : ""} --all`
  if (data.kind === "scan") {
    const result = data.result
    const repository = result.repository
    const summary = isObject(result.summary) ? result.summary : {}
    const sha = String(repository.headSha ?? "").slice(0, 7)
    const branch = String(repository.defaultBranch ?? "")
    const parsed = Date.parse(String(result.scannedAt ?? ""))
    const scanned = text.ago(Number.isFinite(parsed) ? io.now() - parsed : null)
    const head = [c.bold(String(repository.fullName)), sha ? `${branch}@${sha}` : branch, scanned ? `scanned ${scanned}` : "", currentAsOf(io, result.asOf)]
    lines.push(`  ${head.filter(Boolean).join("  ")}`)
    const dependencies = wholeNumber(summary.dependencies) ?? 0
    const files = wholeNumber(summary.files) ?? 0
    lines.push(`  ${counts}   ${text.num(dependencies)} ${dependencies === 1 ? "dependency" : "dependencies"} and ${text.plural(files, "file")} read`)
    if (data.fromTree) lines.push(c.dim(`  Read from GitHub (${branch}), not your working tree.`))
    const coverage = isObject(result.coverage) && Array.isArray(result.coverage.notes) ? result.coverage.notes : []
    for (const note of coverage) notes.push(String(note))
    footer.push(`  ${"Full report".padEnd(14)}${SITE}/scan/${repository.fullName}?utm_source=cli`)
  } else if (data.kind === "repo") {
    lines.push(`  ${[c.bold(String(data.repo.fullName)), String(data.repo.defaultBranch ?? ""), "connected repository", currentAsOf(io, answerAsOf([data.answer]))].filter(Boolean).join("  ")}`)
    lines.push(`  ${counts}   ${text.num(wholeNumber(data.answer.checkedCount) ?? 0)} checked`)
    for (const note of text.answerNotes([data.answer])) notes.push(note)
  } else {
    const checked = data.files.reduce((sum, file) => sum + (wholeNumber(file.answer.checkedCount) ?? 0), 0)
    // Sets of files count the files sent; watched manifests, the manifests.
    const sent = data.drafts ? text.plural(data.drafts.reduce((sum, draft) => sum + draft.files.length, 0), "file") : text.plural(data.files.length, "manifest")
    lines.push(`  ${[c.bold(data.staged ? "Staged" : "This folder"), `${sent} checked`, currentAsOf(io, answerAsOf(data.files.map((file) => file.answer)))].filter(Boolean).join("  ")}`)
    lines.push(`  ${counts}   ${text.num(checked)} checked`)
    for (const note of data.notes) notes.push(note)
    // A file --watch could not watch says why, as the answer words it.
    for (const file of data.files) {
      if (isObject(file.answer.watch) && file.answer.watch.status !== "watching") notes.push(`${file.path}: ${file.answer.watch.message}`)
    }
    for (const note of text.answerNotes(data.files.map((file) => file.answer))) notes.push(note)
    // A staged check reads the code it stages: the note is for the manifests-only checks.
    if (!data.staged) notes.push(`Only ${data.drafts ? "manifests and lockfiles" : "manifests"} were checked. Connect the repository to check its code too: ${APP}?utm_source=cli`)
  }
  lines.push("")
  for (const line of text.findingLines(items, all, c, more)) lines.push(line)
  if (data.kind === "local") for (const line of watchingLines(ctx, data.files)) lines.push(line)
  for (const note of notes) lines.push(`  ${note}`)
  if (notes.length) lines.push("")
  for (const line of footer) lines.push(line)
  if (!check) lines.push(`  ${"Next".padEnd(14)}${p} init   your coding agent checks before it writes`)
  else if (ctx.failOn !== "none") {
    const level = ctx.failOn === "critical" ? "at critical" : `at ${ctx.failOn} or above`
    lines.push(failing.length ? `  ${"Failed".padEnd(14)}${text.plural(failing.length, "finding")} ${level}` : `  ${"Passed".padEnd(14)}nothing ${level}`)
  }
  lines.push("")
  io.out(lines.join("\n"))
  return exit
}

/** What --watch made of the manifests: how many are watched, until when and where new findings go. Nothing when none is watched. */
function watchingLines(ctx, files) {
  const watched = files.filter((file) => isObject(file.answer.watch) && file.answer.watch.status === "watching")
  if (!watched.length) return []
  const watches = watched.map((file) => file.answer.watch)
  const until = watches.map((watch) => String(watch.expiresAt ?? "").slice(0, 10)).filter(Boolean).sort()[0]
  const name = watches.find((watch) => typeof watch.name === "string" && watch.name)?.name
  const webhooks = Math.max(0, ...watches.map((watch) => (isObject(watch.delivery) ? wholeNumber(watch.delivery.webhooks) ?? 0 : 0)))
  const email = watches.some((watch) => isObject(watch.delivery) && watch.delivery.email === true)
  const where = webhooks
    ? `New findings go to ${text.plural(webhooks, "webhook endpoint")}${email ? " and by email" : ""}. List them: ${ctx.p} watches`
    : email ? `New findings go by email. List them: ${ctx.p} watches`
    : `Nothing tells you about new findings yet. Add a webhook: ${APP}/api-keys#webhooks`
  return [`  ${"Watching".padEnd(14)}${text.plural(watched.length, "manifest")}${name ? ` of ${name}` : ""}${until ? ` until ${until}` : ""}`, `${" ".repeat(16)}${where}`, ""]
}

/** The oldest `coverage.asOf` of the answers: what they are all current as of. */
function answerAsOf(answers) {
  const known = answers.map((answer) => (isObject(answer) && isObject(answer.coverage) ? answer.coverage.asOf : null)).filter((at) => typeof at === "string" && at).sort()
  return known[0] ?? null
}

/** "current as of 22 min ago": how far the sources an answer read had been read, when it says. */
function currentAsOf(io, at) {
  const parsed = Date.parse(String(at ?? ""))
  const ago = text.ago(Number.isFinite(parsed) ? io.now() - parsed : null)
  return ago ? `current as of ${ago}` : ""
}

/** `since`, `since <owner/repo>` and `since check`: find the repository, then the cheapest way to read it. */
async function repoCommand(ctx) {
  const { io, args, p, check } = ctx
  const given = args.positional.length ? args.positional[0] : null
  const fromTree = given === null
  const repo = parseRepo(fromTree ? io.origin() : given)
  const stop = check ? 2 : 1
  if (!fromTree && !repo) {
    io.err(`${given} is not a repository. Use owner/repo or a GitHub URL.\n`)
    return 2
  }
  if (!fromTree && args.flags.local) {
    io.err("--local checks the folder you are in, so it takes no repository name.\n")
    return 2
  }
  if (args.flags.to !== undefined) {
    if (!fromTree || args.flags.watch || args.flags.staged) {
      io.err(`--to checks a move of a package in the folder you are in, so it takes ${!fromTree ? "no repository name" : args.flags.watch ? "no --watch" : "no --staged"}.\n`)
      return 2
    }
    return receiptCheck(ctx)
  }
  if (args.flags.staged) {
    if (!fromTree || args.flags.watch) {
      io.err(`--staged checks what git has staged in the folder you are in, so it takes ${args.flags.watch ? "no --watch" : "no repository name"}.\n`)
      return 2
    }
    return stagedCheck(ctx)
  }
  // A watch keeps what the manifests here hold, read from this folder: a connected repository is watched already, by connecting it.
  if (args.flags.watch) {
    if (!fromTree) {
      io.err("--watch watches the manifests in the folder you are in, so it takes no repository name.\n")
      return 2
    }
    if (!ctx.key) {
      io.err(`Watching needs a key. Sign in first: ${p} login\n`)
      return check ? 2 : 1
    }
    return localCheck(ctx, false)
  }
  // In CI with a key, and whenever --local asks: the checkout itself, not the default branch on GitHub.
  if (fromTree && (args.flags.local || (check && ctx.key))) return localCheck(ctx, false)
  if (!repo || repo.host !== "github.com") {
    if (fromTree) return localCheck(ctx, true)
    io.err(`${given} is not on GitHub. Run ${p} inside its folder to check its manifests.\n`)
    return stop
  }

  const fullName = `${repo.owner}/${repo.name}`
  // A first scan takes up to a minute, and a silent terminal reads as a hung one.
  // Run inside a repository, the name comes from its origin remote: say so, or the name looks like part of the command.
  io.err(`Reading ${fromTree ? `this folder's repository (${fullName})` : fullName} on GitHub. A first scan can take a minute.\n`)
  const scan = await publicScan(ctx, fullName)
  if (scan.result) return report(ctx, { kind: "scan", result: scan.result, fromTree })
  // The free scan said no (not public, too big, or today's scans are used up): with a key there is still a way to answer
  // for the folder you are in, so say why and take it. Without one, or when Since itself is down, this is the end.
  const refusal = errorOf(scan.answer)
  const down = scan.answer.status === 0 || scan.answer.status >= 500
  if (refusal !== "not_found") {
    if (down || !ctx.key || !fromTree) return refuse(ctx, scan.answer)
    const why = scan.answer.json && typeof scan.answer.json.message === "string" ? `${scan.answer.json.message} ` : ""
    io.err(`${why}Checking with your key instead.\n`)
  }
  if (!ctx.key) {
    io.err(
      fromTree
        ? `${fullName} is not a public GitHub repository. For a private one, sign in and run this again: ${p} login\n`
        : `GitHub serves no public repository named ${fullName}. For a private one, sign in first: ${p} login\n`,
    )
    return stop
  }
  const connected = await connectedCheck(ctx, fullName)
  if (connected.answer) return report(ctx, { kind: "repo", answer: connected.answer, repo: connected.repo })
  if (connected.exit !== undefined) return connected.exit
  if (fromTree) return localCheck(ctx, false)
  io.err(`${fullName} is private and Since cannot read it from here. Run ${p} inside its folder.\n`)
  return stop
}

async function calendarCommand(ctx) {
  const { io, args, p, c } = ctx
  const within = ctx.within ?? 30
  const provider = args.flags.provider ?? null
  const answer = await call(ctx, "GET", "/v1/calendar", { query: { within: `${within}d`, provider, limit: args.flags.all ? 500 : 15 } })
  if (answer.status !== 200 || !answer.json || !Array.isArray(answer.json.entries)) return refuse(ctx, answer)
  if (args.flags.json) {
    io.out(`${JSON.stringify(answer.json, null, 2)}\n`)
    return 0
  }
  const entries = answer.json.entries
  const lines = ["", `  ${c.bold(`Ending in the next ${text.plural(within, "day")}`)}${provider ? `  ${provider}` : ""}`, ""]
  if (!entries.length) lines.push("  Nothing on the calendar in that time.")
  for (const line of text.calendarLines(entries, SITE, c)) lines.push(line)
  lines.push("")
  if (answer.json.nextCursor) lines.push(`  ${"More".padEnd(14)}${p} calendar${provider ? ` --provider ${provider}` : ""} --all`)
  lines.push(`  ${"Calendar".padEnd(14)}${SITE}/calendar?utm_source=cli`, "")
  io.out(lines.join("\n"))
  return 0
}

async function changedCommand(ctx) {
  const { io, args, p, c } = ctx
  const name = args.positional[0]
  if (!ctx.key) {
    io.err(`${p} changed needs a key. Sign in first: ${p} login\n`)
    return 1
  }
  const ecosystem = args.flags.ecosystem ?? "npm"
  const since = args.flags.since ?? null
  const to = args.flags.to ?? null
  const all = Boolean(args.flags.all)
  const answer = await call(ctx, "GET", "/v1/changes", { query: { package: name, ecosystem, since, to, limit: all ? 200 : 20 }, key: ctx.key })
  if (answer.status !== 200 || !answer.json || !Array.isArray(answer.json.changes)) return refuse(ctx, answer)
  if (args.flags.json) {
    io.out(`${JSON.stringify(answer.json, null, 2)}\n`)
    return 0
  }
  const changes = text.uniqueChanges(answer.json.changes)
  const found = isObject(answer.json.package) ? answer.json.package : {}
  const head = [c.bold(String(found.name ?? name)), String(found.ecosystem ?? ecosystem), found.latest ? `latest ${found.latest}` : ""]
  const lines = ["", `  ${head.filter(Boolean).join("  ")}`]
  const range = since && to ? ` from ${since} to ${to}` : since ? ` since ${since}` : ""
  lines.push(`  ${changes.length ? text.plural(changes.length, "change") : "No changes recorded"}${range}${answer.json.nextCursor ? ", and more" : ""}`, "")
  for (const line of text.changeLines(changes, c)) lines.push(line)
  if (changes.length) lines.push("")
  // A move (--to) lists its releases and how each was read: what Since has and has not read, never a verdict on the move.
  const releases = to && isObject(answer.json.releases) ? answer.json.releases : null
  const moved = releases ? text.releaseLines(releases, since, to, all) : null
  if (moved) lines.push(...moved.lines, "")
  const notes = []
  if (answer.json.reading) {
    notes.push(`Since is reading ${to ? "some of these releases" : "newer releases of this package"} now. Run this again in a few minutes to include them.`)
  }
  for (const note of notes) lines.push(`  ${note}`)
  if (notes.length) lines.push("")
  if (answer.json.nextCursor || (moved && moved.more)) {
    const flags = `${since ? ` --since ${since}` : ""}${to ? ` --to ${to}` : ""}${ecosystem !== "npm" ? ` --ecosystem ${ecosystem}` : ""}`
    lines.push(`  ${"More".padEnd(14)}${p} changed ${name}${flags} --all`, "")
  }
  io.out(lines.join("\n"))
  return 0
}

/**
 * A company's public stack (`GET /v1/stack`, Feature 8): by its website's domain or its GitHub organization, what its public code names
 * and how current each piece is, and with --since what it names now that it did not then.
 */
async function stackCommand(ctx) {
  const { io, args, p, c } = ctx
  const target = args.positional[0]
  if (!ctx.key) {
    io.err(`${p} stack needs a key. Sign in first: ${p} login\n`)
    return 1
  }
  const since = args.flags.since ?? null
  const query = target.includes(".") ? { domain: target, since } : { org: target, since }
  const answer = await call(ctx, "GET", "/v1/stack", { query, key: ctx.key })
  if (answer.status !== 200 || !isObject(answer.json) || !Array.isArray(answer.json.organizations)) return refuse(ctx, answer)
  if (args.flags.json) {
    io.out(`${JSON.stringify(answer.json, null, 2)}\n`)
    return 0
  }
  const json = answer.json
  const row = (label, value) => `  ${label.padEnd(14)}${value}`
  const lines = ["", `  ${c.bold(json.organizations.map((org) => `${org.login} (${org.domain})`).join(", "))}`]
  if (json.indexing) {
    lines.push(`  ${json.note}`, "")
    io.out(lines.join("\n"))
    return 0
  }
  const repositories = json.coverage.repositories
  lines.push(`  ${text.num(repositories)} public ${repositories === 1 ? "repository" : "repositories"} read, as of ${String(json.asOf).slice(0, 10)}`, "")
  if (json.providers.length) lines.push(row("AI providers", json.providers.map((provider) => provider.name).join(", ")))
  for (const model of json.models) {
    const standing = model.status === "current" ? "" : `  ${model.status}${model.retiresOn ? ` ${model.retiresOn}` : ""}${model.replacement ? `, move to ${model.replacement}` : ""}`
    lines.push(row("Model", `${model.id}${standing}`))
  }
  for (const runtime of json.runtimes) {
    lines.push(row("Runtime", `${runtime.name}${runtime.version ? ` ${runtime.version}` : ""}${runtime.ended ? `  past end of life${runtime.endsOn ? ` since ${runtime.endsOn}` : ""}` : ""}`))
  }
  const behind = json.packages.filter((pkg) => pkg.current === false).length
  lines.push(row("Packages", `${text.num(json.packages.length)}${behind ? `, ${text.num(behind)} behind the newest release` : ""}`))
  if (json.apis.length) lines.push(row("APIs", json.apis.join(", ")))
  if (json.actions.length) lines.push(row("CI actions", json.actions.map((action) => (action.version ? `${action.name}@${action.version}` : action.name)).join(", ")))
  if (json.changed) {
    const words = (named) => [...named.providers, ...named.models, ...named.packages].join(", ")
    const from = json.changed.month ? `since ${json.changed.month}` : `since ${json.changed.since}`
    lines.push("", row("Added", `${words(json.changed.added) || "nothing"} (${from})`), row("Dropped", words(json.changed.removed) || "nothing"))
  }
  lines.push("", `  ${json.note}`, "")
  io.out(lines.join("\n"))
  return 0
}

/** Sign in without a password: Since emails nothing here, the person approves the link in a browser and the key comes back. */
async function loginCommand(ctx) {
  const { io, args, p } = ctx
  let email = String(args.flags.email ?? "").trim()
  if (!email && io.tty) email = String(await io.prompt("Email: ")).trim()
  if (!email) {
    io.err(`Give the email to sign in with: ${p} login --email you@example.com\n`)
    return 2
  }
  const start = await call(ctx, "POST", "/v1/agent/register", { body: { email, client_name: "since-cli" } })
  const setup = start.json && isObject(start.json.setup) ? start.json.setup : null
  if (start.status !== 200 || !setup || typeof start.json.claim_token !== "string") return refuse(ctx, start)
  const link = String(setup.verification_uri_complete ?? setup.verification_uri)
  // The approval page shows an eight-character code in two halves: print it the way the person will see it there.
  const code = String(setup.user_code ?? "")
  io.out(`\n  Open this link to approve the sign-in:\n    ${link}\n  Code: ${code.length === 8 ? `${code.slice(0, 4)}-${code.slice(4)}` : code}\n\n`)
  if (io.tty) io.open(link)
  let interval = clamp(wholeNumber(setup.interval) ?? 5, 1, 60)
  const deadline = io.now() + clamp(wholeNumber(setup.expires_in) ?? 900, 30, 3600) * 1000
  while (io.now() + interval * 1000 <= deadline) {
    await io.sleep(interval * 1000)
    const answer = await call(ctx, "POST", "/v1/agent/token", { body: { claim_token: start.json.claim_token } })
    if (answer.status === 200 && answer.json && typeof answer.json.api_key === "string") {
      const file = credentialsPath(io)
      const stored = { api: ctx.api, api_key: answer.json.api_key, key_name: answer.json.key_name ?? null, key_prefix: answer.json.key_prefix ?? null }
      io.writeFile(file, `${JSON.stringify(stored, null, 2)}\n`, 0o600)
      io.out(`  Signed in. The key is stored in ${file}\n\n`)
      return 0
    }
    const code = errorOf(answer)
    if (code === "slow_down") interval += 5
    else if (code === "expired_token") break
    else if (code === "access_denied") {
      io.err("The sign-in was declined.\n")
      return 1
    } else if (code !== "authorization_pending" && answer.status !== 0 && answer.status < 500) return refuse(ctx, answer)
  }
  io.err(`The link expired before it was approved. Run ${p} login again.\n`)
  return 1
}

/** How a watch arrived, as the list says it: the API, the CLI, or MCP, with the client that made it when known. */
const doorWords = (watch) => (watch.door === "cli" ? "CLI" : `${String(watch.door ?? "api").toUpperCase()}${typeof watch.client === "string" && watch.client ? ` (${watch.client})` : ""}`)

/** `since watches`: what this workspace watches, and how to stop each. */
async function watchesCommand(ctx) {
  const { io, args, p, c } = ctx
  if (!ctx.key) {
    io.err(`${p} watches needs a key. Sign in first: ${p} login\n`)
    return 1
  }
  const answer = await call(ctx, "GET", "/v1/watches", { key: ctx.key })
  if (answer.status !== 200 || !answer.json || !Array.isArray(answer.json.watches)) return refuse(ctx, answer)
  if (args.flags.json) {
    io.out(`${JSON.stringify(answer.json, null, 2)}\n`)
    return 0
  }
  const { watches } = answer.json
  const ended = Array.isArray(answer.json.ended) ? answer.json.ended : []
  const indent = " ".repeat(16)
  const lines = ["", `  ${c.bold("Watches")}  ${wholeNumber(answer.json.active) ?? watches.length} of ${wholeNumber(answer.json.limit) ?? 100}`, ""]
  if (!watches.length) lines.push(`  Nothing watched yet. Add --watch to ${p} check, or watch: true to a check.`, "")
  for (const watch of watches) {
    lines.push(`  ${String(watch.subject)}${typeof watch.name === "string" && watch.name ? `  ${watch.name}` : ""}`)
    lines.push(`${indent}${[String(watch.input), doorWords(watch), `${text.num(wholeNumber(watch.watchedCount) ?? 0)} watched`, `until ${String(watch.expiresAt ?? "").slice(0, 10)}`].join("  ")}`)
    const sent = Array.isArray(watch.sent) ? watch.sent : []
    const count = wholeNumber(watch.sentCount) ?? sent.length
    lines.push(`${indent}${count && sent.length ? `Found ${text.num(count)}: ${String(sent[0].headline)}` : "Nothing new found yet"}`)
    lines.push(`${indent}Remove: ${p} watches remove ${String(watch.id)}`, "")
  }
  if (ended.length) lines.push(`  Ended in the last 30 days: ${text.num(ended.length)}. What each kept is deleted 30 days after it ended.`, "")
  io.out(lines.join("\n"))
  return 0
}

/** `since watches remove <id>`: stop watching one. */
async function removeWatchCommand(ctx, id) {
  const { io } = ctx
  if (!ctx.key) {
    io.err(`${ctx.p} watches needs a key. Sign in first: ${ctx.p} login\n`)
    return 1
  }
  const answer = await call(ctx, "DELETE", `/v1/watches/${encodeURIComponent(id)}`, { key: ctx.key })
  if (answer.status !== 200 || !answer.json || typeof answer.json.subject !== "string") return refuse(ctx, answer)
  const { subject, name } = answer.json
  io.out(`Stopped watching ${subject}${typeof name === "string" && name ? ` (${name})` : ""}. What it kept is deleted on ${String(answer.json.deletedForGoodAt ?? "").slice(0, 10)}.\n`)
  return 0
}

function logoutCommand(ctx) {
  const { io } = ctx
  const removed = io.remove(credentialsPath(io))
  io.out(removed ? `Signed out. The key is gone from this computer; delete it for good at ${APP}/api-keys\n` : "No stored key.\n")
  return 0
}

export async function run(argv, io) {
  const args = parseArgs(argv)
  const p = io.program
  const usage = (message) => {
    io.err(`${message}\nRun ${p} --help for the commands.\n`)
    return 2
  }
  if (args.error) return usage(args.error)
  if (args.flags.version || args.command === "version") {
    io.out(`since-dev ${VERSION}\n`)
    return 0
  }
  if (args.flags.help || args.command === "help") {
    io.out(help(p))
    return 0
  }
  const command = args.command
  const words = args.positional
  if (command === "stack") {
    if (words.length !== 1) return usage(words.length ? `Too many words: ${words[1]}` : `${p} stack needs a company's domain or GitHub organization, as ${p} stack acme.com`)
    if (args.flags.since !== undefined && !/^\d{4}-\d{2}-\d{2}$/.test(args.flags.since)) return usage("stack: --since takes a date, as 2026-10-01.")
  } else if (command === "changed") {
    if (words.length !== 1) return usage(words.length ? `Too many words: ${words[1]}` : `${p} changed needs a package name, as ${p} changed react`)
    if (args.flags.to !== undefined && args.flags.since === undefined) return usage("--to needs --since, the version you move from.")
  } else if (command === "watches") {
    if (words.length && words[0] !== "remove") return usage(`Unknown command: watches ${words[0]}`)
    if (words[0] === "remove" && words.length !== 2) return usage(words.length > 2 ? `Too many words: ${words[2]}` : `${p} watches remove needs a watch's id, as ${p} watches lists them.`)
  } else if (command === "hook") {
    if (words.length !== 1) return usage(words.length > 1 ? `Too many words: ${words[1]}` : `${p} hook needs the hook's event, as ${p} hook post-tool-use`)
    if (args.flags.client !== undefined && !CLIENTS.includes(args.flags.client)) return usage(`--client takes ${CLIENTS.slice(0, -1).join(", ")} or ${CLIENTS.at(-1)}.`)
  } else if (command === null || command === "check") {
    if (words.length > 1) return usage(`Too many words: ${words[1]}`)
    if (command === null && words.length === 1 && !words[0].includes("/")) return usage(`Unknown command: ${words[0]}`)
  } else if (words.length) return usage(`Too many words: ${words[0]}`)

  const failOn = args.flags["fail-on"] ?? "high"
  if (!FAIL_ON.includes(failOn)) return usage("--fail-on takes low, medium, high, critical or none.")
  let within = null
  if (args.flags.within !== undefined) {
    if (!/^\d{1,4}d?$/.test(args.flags.within) || Number.parseInt(args.flags.within, 10) < 1) return usage("--within takes a number of days, as 30d.")
    within = Number.parseInt(args.flags.within, 10)
  }
  let maxFiles = 50
  if (args.flags["max-files"] !== undefined) {
    if (!/^\d{1,3}$/.test(args.flags["max-files"]) || Number.parseInt(args.flags["max-files"], 10) < 1) return usage("--max-files takes a number from 1 to 999.")
    maxFiles = Number.parseInt(args.flags["max-files"], 10)
  }

  const api = String(io.env.SINCE_API_URL || DEFAULT_API).replace(/\/+$/, "")
  const color = Boolean(io.tty) && !args.flags["no-color"] && !io.env.NO_COLOR && io.env.TERM !== "dumb"
  const ctx = { io, args, p, api, c: text.palette(color), check: command === "check", key: readKey(io, api), failOn, within, maxFiles }
  if (command === "hook") return hookCommand(ctx, words[0])
  if (command === "calendar") return calendarCommand(ctx)
  if (command === "changed") return changedCommand(ctx)
  if (command === "stack") return stackCommand(ctx)
  if (command === "init") return init(io, p, { dryRun: Boolean(args.flags["dry-run"]), yes: Boolean(args.flags.yes), hook: Boolean(args.flags.hook), preCommit: Boolean(args.flags["pre-commit"]), all: Boolean(args.flags.all) })
  if (command === "login") return loginCommand(ctx)
  if (command === "logout") return logoutCommand(ctx)
  if (command === "watches") return words.length ? removeWatchCommand(ctx, words[1]) : watchesCommand(ctx)
  return repoCommand(ctx)
}
