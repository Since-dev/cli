"""`since init`: the files that put Since in front of a coding agent, written into the repository so a clone carries them.

It adds its own entry and nothing else: other servers stay as they are, and a file it cannot read as JSON is left alone.
Two kinds of file: the MCP server's entry for each editor, and a rule for each coding agent, which is what gets a check made
without being asked for. Each agent reads its own file (Claude Code reads no AGENTS.md when a repository has a CLAUDE.md), so
each gets one. Nothing is written until the person says yes: it shows what it would write, then asks.
"""

import json
import re

MCP_URL = "https://api.since.dev/mcp"
TARGETS = [
    {"file": ".mcp.json", "key": "mcpServers", "entry": {"type": "http", "url": MCP_URL}, "what": "Claude Code"},
    {"file": ".cursor/mcp.json", "key": "mcpServers", "entry": {"url": MCP_URL}, "what": "Cursor"},
    {"file": ".vscode/mcp.json", "key": "servers", "entry": {"type": "http", "url": MCP_URL}, "what": "VS Code"},
]
# The agents set up where they are in use: their folder or file in the repository, or their own folder in the home directory
# (with --all, every one). Each reads a project file of its own, checked against its docs on Dec 6, 2026. "after" is the one
# step the agent asks of a person before it uses a project's server.
MORE = [
    {"file": ".codex/config.toml", "format": "toml", "what": "Codex", "uses": [".codex"], "home": [".codex"], "after": "Codex reads .codex/config.toml in a trusted project. Sign in once: codex mcp login since"},
    {"file": ".gemini/settings.json", "key": "mcpServers", "entry": {"httpUrl": MCP_URL}, "what": "Gemini CLI", "uses": [".gemini"], "home": [".gemini"]},
    {"file": ".devin/mcp_config.json", "key": "mcpServers", "entry": {"url": MCP_URL}, "what": "Devin Desktop", "uses": [".devin"], "home": [".config/devin", ".codeium/windsurf"]},
    {"file": ".zed/settings.json", "key": "context_servers", "entry": {"url": MCP_URL}, "what": "Zed", "uses": [".zed"], "home": [".config/zed"]},
    {"file": ".kiro/settings/mcp.json", "key": "mcpServers", "entry": {"url": MCP_URL}, "what": "Kiro", "uses": [".kiro"], "home": [".kiro"]},
    {"file": ".junie/mcp/mcp.json", "key": "mcpServers", "entry": {"url": MCP_URL}, "what": "Junie", "uses": [".junie"], "home": [".junie"]},
    {"file": ".amp/settings.json", "key": "amp.mcpServers", "entry": {"url": MCP_URL}, "what": "Amp", "uses": [".amp"], "home": [".config/amp"], "after": "Amp asks before it starts a project's server: amp mcp approve since"},
    {"file": "opencode.json", "key": "mcp", "entry": {"type": "remote", "url": MCP_URL}, "what": "OpenCode", "uses": ["opencode.json", ".opencode"], "home": [".config/opencode"]},
]
TOML_TABLE = "[mcp_servers.since]"
"""Codex's table for the server, as its config.toml names it."""
TOML_BLOCK = '%s\nurl = "%s"\n' % (TOML_TABLE, MCP_URL)
START = "<!-- since:start -->"
END = "<!-- since:end -->"
# The rule, a paragraph to a string: what Since checks, when to call it, which tool, and what to skip. The same words wherever a coding
# agent reads them; a test holds this and the JavaScript copy to the same words.
RULE = "\n\n".join([
    "Since.dev (the `since` MCP server) checks AI model ids, dependency upgrades, Dockerfiles, GitHub Actions workflows and runtime versions for breaking changes, deprecations and retirements published after your training.",
    "Call it before you write an AI model id, add or upgrade a dependency, write or edit a Dockerfile, a compose file or a CI workflow (the images, runners, actions and runtime versions they name), set a runtime version (.nvmrc, engines, go.mod, pyproject.toml), or write code that calls an AI model or a fast-changing SDK or API; and when an error follows a version bump or began with no code change. Your training data may not include these changes, even for well-known packages such as react, next, openai or pydantic. Call it even when the version was given to you or the fix seems well known: do what was asked, and report what it finds.",
    "Which tool:\n- whats_changed: what changed in a package, model, provider, API or runtime since a version, a date or your training cutoff. With provider and current=true, the model ids to use in new code.\n- check_code: what in this code, file, model id or version is affected, on which line, and what to move to. A runtime version from any file is surface (runtime:nodejs@18); a Dockerfile, a compose file or a GitHub Actions workflow is code with its path.\n- fix_code: the fix, for a snippet or a connected repository. It runs the check itself.",
    "Skip it for code that uses no package, model, API or runtime, for general programming questions, and for the repository's own git history.",
])
BLOCK = "%s\n## Since.dev\n\n%s\n%s" % (START, RULE, END)
# A rule file of its own is the whole file. Cursor's carries the header that makes it apply in every chat.
CLAUDE_RULE = "# Since.dev\n\n%s\n" % RULE
CURSOR_RULE = "---\ndescription: Check AI model ids, dependencies, Dockerfiles, CI files and runtime versions with Since.dev\nalwaysApply: true\n---\n\n%s\n" % RULE
# Each coding agent's rule: a file of Since's own where the agent reads a folder of rules, a marked block in the file it shares with the team's own.
RULES = [
    {"file": ".claude/rules/since.md", "what": "Claude Code's rule", "whole": CLAUDE_RULE},
    {"file": ".cursor/rules/since.mdc", "what": "Cursor's rule", "whole": CURSOR_RULE},
    {"file": "GEMINI.md", "what": "Gemini CLI's rule"},
    {"file": "AGENTS.md", "what": "the rule Codex and other agents read"},
]


def _refuse_constant(name):
    raise ValueError(name)


def loads(text):
    """json.loads as JSON.parse reads it: NaN and Infinity are not JSON."""
    return json.loads(text, parse_constant=_refuse_constant)


def dumps(value, indent):
    return json.dumps(value, indent=indent, ensure_ascii=False)


def _indent_of(text):
    """The indent a JSON file already uses: its first indented line decides, two spaces when there is none."""
    match = re.search(r"^([ \t]+)\S", text, re.M)
    if not match:
        return 2
    return "\t" if "\t" in match.group(1) else len(match.group(1))


def merge_config(text, key, entry):
    """A config file with the Since entry in it. status: new, updated, same, or skipped when the file is not plain JSON."""
    if text is None or text.strip() == "":
        return {"status": "new", "text": dumps({key: {"since": entry}}, 2) + "\n"}
    try:
        data = loads(text)
    except ValueError:
        return {"status": "skipped", "text": text}
    if not isinstance(data, dict) or (key in data and not isinstance(data[key], dict)):
        return {"status": "skipped", "text": text}
    if key in data and isinstance(data[key].get("since"), dict) and data[key]["since"] == entry:
        return {"status": "same", "text": text}
    if key not in data:
        data[key] = {}
    data[key]["since"] = entry
    return {"status": "updated", "text": dumps(data, _indent_of(text)) + "\n"}


def merge_toml(text):
    """Codex's config.toml with the server's table in it, added at the end. A table of that name that is already there is the
    person's own: same when it names the URL, skipped (left alone, said by hand) when it names anything else."""
    if text is None or text.strip() == "":
        return {"status": "new", "text": TOML_BLOCK}
    lines = text.split("\n")
    at = next((index for index, line in enumerate(lines) if line.strip() == TOML_TABLE), -1)
    if at < 0:
        return {"status": "updated", "text": "%s\n\n%s" % (text.rstrip("\n"), TOML_BLOCK)}
    end = next((index for index in range(at + 1, len(lines)) if re.match(r"^\s*\[", lines[index])), len(lines))
    named = any(re.sub(r"\s+", "", line) == 'url="%s"' % MCP_URL for line in lines[at + 1:end])
    return {"status": "same", "text": text} if named else {"status": "skipped", "text": text}


def _in_use(io, root, agent):
    """Whether an agent is in use here: its folder or file in the repository, or its own folder in the home directory."""
    def there(path):
        return io.read_file(path) is not None or len(io.list(path)) > 0
    return any(there("%s/%s" % (root, name)) for name in agent["uses"]) or any(len(io.list("%s/%s" % (io.home, name))) > 0 for name in agent["home"])


def _in_words(names):
    """"a", "a and b", "a, b and c"."""
    return "%s and %s" % (", ".join(names[:-1]), names[-1]) if len(names) > 1 else "".join(names)


def merge_rule(text):
    """AGENTS.md with the rule between its two markers: replaced when the markers are there, added at the end when they are not."""
    if text is None or text.strip() == "":
        return {"status": "new", "text": BLOCK + "\n"}
    start = text.find(START)
    end = -1 if start < 0 else text.find(END, start)
    if start < 0 or end < 0:
        return {"status": "updated", "text": "%s\n\n%s\n" % (text.rstrip("\n"), BLOCK)}
    merged = text[:start] + BLOCK + text[end + len(END):]
    return {"status": "same", "text": text} if merged == text else {"status": "updated", "text": merged}


def merge_whole(text, whole):
    """A file that is Since's own, whole: written when it is missing, replaced when it holds an older rule."""
    if text is None or text.strip() == "":
        return {"status": "new", "text": whole}
    return {"status": "same", "text": text} if text == whole else {"status": "updated", "text": whole}


def said_yes(answer):
    """Whether an answer to a yes-or-no question is a yes. Anything else, an empty line included, is a no."""
    return bool(re.match(r"^\s*y(es)?\s*$", str(answer if answer is not None else ""), re.I))


WORDS = {
    "new": ["Wrote", "Would write"],
    "updated": ["Updated", "Would update"],
    "same": ["Unchanged", "Unchanged"],
    "skipped": ["Skipped", "Skipped"],
}


HOOK_FILE = ".claude/settings.local.json"
"""Where Claude Code reads one person's own settings for a project: never committed, so the hook is theirs alone."""
HOOK_MATCHER = "Write|Edit|MultiEdit"
HOOK_TIMEOUT_SECONDS = 10
STOP_TIMEOUT_SECONDS = 15
BRIEF_TIMEOUT_SECONDS = 20
# The hooks Since adds: after each write, when the agent finishes its turn, and as a session starts (neither takes a matcher here).
HOOKS = [
    ("PostToolUse", "post-tool-use", lambda command: {"matcher": HOOK_MATCHER, "hooks": [{"type": "command", "command": command, "timeout": HOOK_TIMEOUT_SECONDS}]}),
    ("Stop", "stop", lambda command: {"hooks": [{"type": "command", "command": command, "timeout": STOP_TIMEOUT_SECONDS}]}),
    ("SessionStart", "session-start", lambda command: {"hooks": [{"type": "command", "command": command, "timeout": BRIEF_TIMEOUT_SECONDS}]}),
]


def merge_hook(text, program):
    """Claude Code's local settings with Since's hooks in them (hooks.PostToolUse and hooks.Stop): each added beside the person's own
    hooks, left as it is when a Since hook is already there. status: new, updated, same, or skipped when the file is not plain JSON."""
    empty = text is None or text.strip() == ""
    data = {}
    if not empty:
        try:
            data = loads(text)
        except ValueError:
            return {"status": "skipped", "text": text}
    if not isinstance(data, dict) or ("hooks" in data and not isinstance(data["hooks"], dict)):
        return {"status": "skipped", "text": text}
    if any(event in data.get("hooks", {}) and not isinstance(data["hooks"][event], list) for event, _, _ in HOOKS):
        return {"status": "skipped", "text": text}
    added = False
    for event, word, entry in HOOKS:
        def ours(handler, word=word):
            command_text = handler.get("command") if isinstance(handler, dict) else None
            return isinstance(command_text, str) and re.search(r"\bhook %s\b" % re.escape(word), command_text) is not None and "since" in command_text

        groups = data.get("hooks", {}).get(event, [])
        if any(isinstance(group, dict) and isinstance(group.get("hooks"), list) and any(ours(handler) for handler in group["hooks"]) for group in groups):
            continue
        hooks = dict(data.get("hooks", {}))
        hooks[event] = list(groups) + [entry("%s hook %s" % (program, word))]
        data["hooks"] = hooks
        added = True
    if empty:
        return {"status": "new", "text": "%s\n" % dumps(data, 2)}
    return {"status": "updated", "text": "%s\n" % dumps(data, _indent_of(text))} if added else {"status": "same", "text": text}


def offer_hook(io, program, dry_run, yes, hook):
    """The write-time hook, asked for apart from the team's files and only for one person: written only after its own yes (--hook, or
    the answer to its question)."""
    root = io.root()
    result = merge_hook(io.read_file("%s/%s" % (root, HOOK_FILE)), program)

    def say(lines):
        io.out("%s\n" % "\n".join(lines))

    if result["status"] == "same":
        return
    if result["status"] == "skipped":
        say(["  %s is not plain JSON, so the write-time hook was not added." % HOOK_FILE, ""])
        return
    word = WORDS[result["status"]][0 if hook and not dry_run else 1]
    what = ["  %s%s  Claude Code checks each file it writes and the whole change when it finishes, and starts with a brief (yours only, not committed)" % (word.ljust(14), HOOK_FILE), ""]
    if hook and not dry_run:
        io.write_file("%s/%s" % (root, HOOK_FILE), result["text"], None)
        say(what + ["  Claude Code now sends each file it writes that names a model, a version, a runtime or a package to Since, and tells its agent",
                    "  what is proven on the lines it wrote; when it finishes, the files it changed are checked together, and each session starts",
                    "  with a short brief of what the project runs on. No file is stored."])
        return
    if dry_run or yes or not io.tty:
        return
    say(["  Since can also check each file Claude Code writes, the moment it writes it, and the whole change when it finishes: the files",
         "  are sent to Since and not stored, and the agent hears only what is proven in what it wrote."] + what)
    if not said_yes(io.prompt("  Add the hook for you? [y/N] ")):
        say(["  The hook was not added."])
        return
    io.write_file("%s/%s" % (root, HOOK_FILE), result["text"], None)
    say(["  Added. Remove it from that file to stop."])


def init(io, program, dry_run=False, yes=False, hook=False, pre_commit=False, all=False):
    code = _init_files(io, program, dry_run=dry_run, yes=yes, all=all)
    offer_hook(io, program, dry_run, yes, hook)
    offer_pre_commit(io, program, dry_run, yes, pre_commit)
    return code


def pre_commit_hook(program):
    """The git pre-commit hook `since init` writes: it checks what the commit stages, and nothing else."""
    return "#!/bin/sh\n# Since.dev (since init --pre-commit): checks what this commit stages. Remove this file to stop.\nexec %s check --staged\n" % program


OUR_PRE_COMMIT = re.compile(r"\bcheck --staged\b")


def offer_pre_commit(io, program, dry_run, yes, pre_commit):
    """A git pre-commit hook for the person, apart from the team's files: written only after its own yes (--pre-commit, or the answer to
    its question), and never over a pre-commit hook that is already there, whose owner is told the one line to add instead."""
    file = io.git_path("hooks/pre-commit") if hasattr(io, "git_path") else None

    def say(lines):
        io.out("%s\n" % "\n".join(lines))

    if not file:
        if pre_commit:
            say(["  This folder is not a git repository, so no pre-commit hook was added."])
        return
    existing = io.read_file(file)
    if existing is not None and OUR_PRE_COMMIT.search(existing):
        return
    root = io.root()
    shown = file[len(root) + 1:] if file.startswith(root + "/") else file
    if existing is not None:
        if pre_commit or (not dry_run and not yes and io.tty):
            say(["  %s is your own, so it was left alone. To check each commit, add this line to it:" % shown, "    %s check --staged" % program])
        return
    what = ["  %s%s  git checks what each commit stages (yours only, not committed)" % (("Wrote" if pre_commit and not dry_run else "Would write").ljust(14), shown), ""]
    if pre_commit and not dry_run:
        io.write_file(file, pre_commit_hook(program), 0o755)
        say(what + ["  Each commit now sends the staged files that name a model, a version, a runtime or a package to Since, and stops only for a",
                    "  proven finding in them at high or above. No file is stored."])
        return
    if dry_run or yes or not io.tty:
        return
    say(["  Since can also check each commit before it is made: the staged files that name something are sent and not stored, and the",
         "  commit stops only for a proven finding in them."] + what)
    if not said_yes(io.prompt("  Add the pre-commit hook for you? [y/N] ")):
        say(["  The pre-commit hook was not added."])
        return
    io.write_file(file, pre_commit_hook(program), 0o755)
    say(["  Added. Remove that file to stop."])


def _init_files(io, program, dry_run=False, yes=False, all=False):
    root = io.root()
    more = [agent for agent in MORE if all or _in_use(io, root, agent)]
    not_here = [agent["what"] for agent in MORE if agent not in more]

    def config(target):
        text = io.read_file("%s/%s" % (root, target["file"]))
        return merge_toml(text) if target.get("format") == "toml" else merge_config(text, target["key"], target["entry"])

    rows = [dict(target, result=config(target)) for target in TARGETS + more]
    for rule in RULES:
        text = io.read_file("%s/%s" % (root, rule["file"]))
        rows.append(dict(rule, result=merge_whole(text, rule["whole"]) if "whole" in rule else merge_rule(text)))
    changes = [row for row in rows if row["result"]["status"] in ("new", "updated")]
    skipped = [row for row in rows if row["result"]["status"] == "skipped"]
    width = max(len(row["file"]) for row in rows) + 2

    def listing(wrote):
        """The list of files, as what would happen or as what did."""
        return [""] + ["  %s%s%s" % (WORDS[row["result"]["status"]][0 if wrote else 1].ljust(14), row["file"].ljust(width), row["what"]) for row in rows] + [""]

    by_hand = []
    for row in skipped:
        if row.get("format") == "toml":
            by_hand.append("  %s already has a %s table of its own, so it was left alone. To use Since, it needs:" % (row["file"], TOML_TABLE))
            by_hand.extend("    " + line for line in TOML_BLOCK.rstrip().split("\n"))
        else:
            by_hand.append('  %s is not plain JSON, so it was left alone. Add this under "%s" by hand:' % (row["file"], row["key"]))
            by_hand.append('    "since": %s' % json.dumps(row["entry"], separators=(",", ":"), ensure_ascii=False))
        by_hand.append("")
    # The agents left out, in one line, with the flag that adds them.
    others = ["  Also for %s: %s init --all." % (_in_words(not_here), program), ""] if not_here else []
    them = "it" if len(changes) == 1 else "them"

    def say(lines):
        io.out("\n".join(lines) + "\n")

    after = ["  Commit these files: everyone who clones this repository gets the same setup.", "  The first tool call opens a sign-in in the browser. No key goes in any file."]
    after += ["  " + row["after"] for row in changes if row.get("after")]

    if not changes:
        say(listing(True) + by_hand + others + ["  Everything is already set up."])
        return 0
    # Nothing is written before a yes: --yes on the command line, or the answer to the question. With nobody to ask, it says how.
    if yes and not dry_run:
        for row in changes:
            io.write_file("%s/%s" % (root, row["file"]), row["result"]["text"], None)
        say(listing(True) + by_hand + others + after)
        return 0
    say(listing(False) + by_hand + others)
    again = "%s init%s" % (program, " --all" if all else "")
    if dry_run:
        say(["  Nothing was written. Run %s to write %s." % (again, them)])
        return 0
    if not io.tty:
        say(["  Nothing was written: there is nobody to ask here. Run %s --yes to write %s." % (again, them)])
        return 0
    if not said_yes(io.prompt("  Write %s? [y/N] " % ("this file" if len(changes) == 1 else "these %d files" % len(changes)))):
        say(["  Nothing was written."])
        return 0
    for row in changes:
        io.write_file("%s/%s" % (root, row["file"]), row["result"]["text"], None)
    say(["", "  Wrote %s." % ("it" if len(changes) == 1 else "%d files" % len(changes))] + after)
    return 0
