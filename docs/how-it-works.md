# How the plugin works

The plugin brings Loopback's MCP server, which you sign in to once, the hooks that use it, and a mod: a
hooks module Claude Code runs as part of itself. This page is for anyone changing the plugin or
checking what it does. To install and use it, the [plugin README](../plugin/README.md) is enough.

## Questions

- **When a session starts**, the agent is told that you answer from your Loopback inbox, not the
  terminal, and to reach you through Loopback's tools, naming the project. It is also told how to
  tell when Loopback isn't connected, and to ask in its reply then. When to use each tool is in the
  tool's own description.
- **Claude Code's built-in question prompt** (`AskUserQuestion`) is turned to Loopback. The plugin
  first asks Loopback whether it takes asks, for three seconds at most. If it does, the agent is told
  to ask with `ask_question`, which takes the same `questions`. If it doesn't, the prompt asks you in
  the terminal, as without the plugin. One question is turned away in a turn: any the agent asks
  after it, as when `ask_question` failed, asks you in the terminal. Claude Code shows a question
  turned away as an error, and the agent takes one more step to ask it in Loopback.
- **A turn that ends with a question in the conversation** is sent back once, to ask it through
  Loopback, while Loopback takes asks. One you typed at the terminal isn't: you are there, so the
  question waits for you in the conversation. A turn that put a question to you, in Loopback or in
  the terminal's prompt, is left alone: an `ask_question`, `request_review`, `request_action` or
  `update_ask`, as Loopback's server lists them. An update asks you nothing, so it doesn't count.

## When Loopback can't take a call

The plugin prints one line, once in a session for each reason: not signed in, not connected, out of
asks (in Loopback's own words), no answer, or a call Loopback couldn't take. Questions, plans and
permission prompts are then Claude Code's own, in the terminal. Nothing is blocked, nothing fails,
and every call the mod makes is bounded: three seconds before a question, ten seconds for what holds
nothing up.

## Plans

When the agent would leave plan mode, its plan comes to you as a review, through `review_plan`:

- **Approve it**, and the agent goes ahead with the plan as you approved it. Your comment and notes
  are added to the plan under "Notes from review". It works on in the mode you choose with your
  approval: asking first, accepting edits, or `auto`.
- **Request changes**, and the agent revises the plan and puts it to you again, as the review's next
  round.
- **Ask it something**, and it answers before you decide.

## Permission prompts

When Claude Code would ask your permission for a tool call, the call comes to you as a question with
Allow and Deny, through `ask_permission`. It might be a command, an edit, a fetch or another MCP
server's tool. Only Allow allows: words without it deny, and the agent reads them. `ExitPlanMode` and
`AskUserQuestion` are left to the hooks above, and Loopback's own agent tools to the next section.

## Loopback's own tools

Loopback's agent tools are allowed without asking you. They write only to your Loopback inbox, so
asking your permission for one would only ask you twice. What they write reaches you, and everyone
you shared that ask with: an update on a shared ask reaches your colleagues too. The five tools only
the plugin calls (`review_plan`, `ask_permission`, `permission_denied`, `terminal_answered` and
`session_project`) are not, and the agent has no use for them. Nor is a command a Loopback tool
hands back, such as the upload `create_upload` gives. One hook allows the agent tools twice, from
one list:

- **Before Claude Code's own check** (PreToolUse), so in auto mode its classifier never judges one.
  Without this, it blocks an agent's update to you as unsanctioned communication.
- **On the prompt plan mode still shows** after that (PermissionRequest), as it asks permission for
  every call that isn't read-only. Without this, an agent's question would reach you first as a
  permission ask. A prompt your own `ask` rule asks for, in any other mode, is left to you.

The tools, by who calls them:

- **The agent:** `ask_question`, `request_review`, `request_action`, `send_update`, `update_ask`,
  `close_ask`, `search_asks`, `read_ask`, `create_upload` and `open_inbox`. Each tool's description
  says when to use it.
- **The plugin:** `review_plan`, `ask_permission`, `permission_denied`, `terminal_answered` and
  `session_project`.
  - Loopback lists `review_plan`, `ask_permission` and `permission_denied` as for the app alone
    (`_meta.ui.visibility: ["app"]`). Claude Code honours that, keeping them from the model, and the
    plugin's hooks still call them.
  - `terminal_answered` and `session_project` stay listed, because the plugin's mod calls them, and
    Claude Code doesn't let a mod call a hidden tool.
  - A client that doesn't read `_meta.ui` lists all five.
  - A call that names a version of the plugin's calls the server doesn't serve is refused
    (`plugin.version_unsupported`).

Claude Code names the plugin's server `plugin:loopback:loopback`, and its tools
`mcp__plugin_loopback_loopback__ask_question` and the rest. Every hook that calls Loopback calls that
server, and only its agent tools are allowed without asking.

## Auto mode

- **A call auto mode's classifier would block is put to you** as a permission prompt, as any other
  is: Allow or Deny, in your inbox and in the terminal. The mod's `tool.judge` hook (Claude Code
  2.1.326 and later) turns the classifier's block into an ask, so the prompt's own hook
  (PermissionRequest) brings it to Loopback; the terminal's dialog shows the classifier's reason.
  Another plugin's refusal stands. A call it allows runs as before. Where nobody can be asked, as in
  a session with no terminal, the ask is a block. Your own `autoMode.hard_deny` rules come through as
  prompts too while the plugin is on, as the classifier's verdict doesn't say which rule it matched:
  a `permissions.deny` rule still blocks before the classifier is asked. Claude Code marks the mods
  surface `tool.judge` belongs to as early access, which may change between its releases.
- **When auto mode blocks a call with no verdict** (PermissionDenied), as when its classifier is
  unavailable, you're told in an update through `permission_denied`, "Auto mode blocked: <tool>", with
  the call's input and the reason. It asks nothing, and the block stands: Claude Code isn't asked to
  retry the call, and the agent carries on as it would.

## Answering in the terminal first

When you answer in the terminal first, the ask in your inbox closes, through `terminal_answered`:

- **A plan you approved there** closes its review at once, as "Approved in the terminal.", with the
  plan it went ahead with.
- **A permission prompt you answered there** closes when the agent's turn ends, as "Closed when the
  agent's turn ended.": the main agent's, or a subagent's when its own ends. An interrupt and an API
  error end a turn too. The main agent's turn leaves a subagent's asks open, as its prompt may still
  be waiting.
- **Until then the ask stays in your inbox.** An Allow you give it there before the turn ends
  reaches the next identical call in that turn, from the same directory, as the same call again
  rejoins its ask. Once the turn's end closes it, nothing you give it reaches a call: the close voids
  any answer no call took, so the same call in a later turn asks you afresh.
- An ask closed so can't be answered any more, and nothing you do on it reaches the agent. The same
  call again asks you afresh. A plan review still owed to the agent, such as one you asked changes on
  that it hasn't seen yet, is left open for its next call, as a review can span turns. A permission
  prompt never is, as its call ended with its turn. One the hooks never close closes an hour after
  anything last waited on it.

For a plan or a permission prompt, Claude Code's own prompt still shows in the terminal while you're
asked in the inbox, and the first answer wins. With no terminal (`claude -p`), a permission prompt
waits for your answer in the inbox, where Claude Code alone would refuse the call at once. A plan
review or permission ask you dismiss gives no decision, so the terminal's prompt decides. The plan
and permission hooks wait up to an hour. A deployment's own limit on a wait can end it sooner; then
the agent calls again and rejoins the same ask.

## What the hooks send

The [plugin README](../plugin/README.md#what-it-sends-loopback) lists each call and its fields. In Claude Code's
own terms:

- `plan` is `${tool_input.plan}`, and `${tool_response.plan}` once it has gone ahead; `planFile` is
  `${tool_input.planFilePath}`; `tool` is `${tool_name}`; and `input` is `${tool_input}`.
- `session` is `${session_id}`, and `agent` is `${agent_id}`, empty for the main agent.
- `cwd` is `${cwd}`.
- A plan review's answer names the file as the call's own `planFile`, never one stored with the ask.
- A sharee is view-only on a hook's ask: someone a permission prompt or a plan is shared with who
  answers it is refused with 403 `ask.denied`. The owner keeps answering.

## The project an ask names

An agent names its own asks' project as Loopback's instructions say: the folder the session's
repository is checked out in, the main checkout's from a worktree, or the working directory's outside
a repository. A hook can't name its call's project that way, as Claude Code fills a hook's call in
from the event alone, and its `cwd` moves wherever the agent's shell goes. So the mod works the
project out by the same rule from where the session started, which a shell's `cd` doesn't move (a
`/cd` does), and tells Loopback once, through `session_project`, before the first call that is put to
you. A plan review, a permission prompt and a blocked call's update then appear under the agent's own
project, a subagent's in its own worktree too. The first such call waits up to three seconds for
Loopback to hear it; one that can't wait so long, and any call against a Loopback server older than
`session_project`, is filed under the last folder of its `cwd`.

## Working on the plugin

The repository is the plugin and its marketplace: `.claude-plugin/marketplace.json` lists the plugin
in `plugin/` (`"source": "./plugin"`), whose manifest is `plugin/.claude-plugin/plugin.json`. Try a
change with `claude plugin marketplace add <this checkout>`, in a Claude Code account you keep for it
(`CLAUDE_CONFIG_DIR`), as one with Loopback's marketplace already added refuses a second of its name.

You need Node 24.22 or later (or 22.23 or later) and pnpm 11:

```sh
pnpm install
pnpm typecheck && pnpm lint && pnpm format:check && pnpm test
```

The plugin imports nothing of Loopback's. Its tests check it against the server it talks to: every
hook's input against the contract's schemas, and the matchers against the server's agent tools
(`pnpm hooks:sync` writes them into `plugin/hooks/hooks.json`). The server release they read is
vendored in `vendor/`, pinned in `vendor/SOURCE`, and `test/release.test.ts` fails when the install
isn't that release. `scripts/vendor.sh <path to loopback>` takes the release self-host vendors, so the
plugin is tested against the server it ships with.

**What the hooks rely on.** The `mcp_tool` hooks pass a call's whole input as `${tool_input}`, an
object, and a plan's file as `${tool_input.planFilePath}`. Both work on Claude Code 2.1.330, but Claude Code's docs describe substitution only for a leaf value. The cases in
`test/hooks.test.ts` that send real inputs through `hooks.json` are the tripwire: a Claude Code that
changes either breaks them.

`pnpm test` checks the server the plugin brings, its name and its `mcp_url` option, and runs each hook
as Claude Code does, with the event's JSON on stdin, in real repositories and worktrees. It reads
`plugin/hooks/hooks.json` as Claude Code matches it, to check which tools each permission hook covers
and how long each hook waits on Loopback. The mod's hooks run over a stand-in for Claude Code,
through every way Loopback can answer, refuse, fail or hang.
