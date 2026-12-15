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
permission prompts are then Claude Code's own, in the terminal. Nothing is blocked and nothing fails.
The mod waits three seconds at most before a question, and ten for what holds nothing up. Its wait for
you on a plan or a permission prompt has no limit at a terminal, whose prompt shows all the while.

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
  - Loopback lists `permission_denied` as for the app alone (`_meta.ui.visibility: ["app"]`). Claude
    Code honours that, keeping it from the model, and the plugin's hook still calls it.
  - The other four are listed, because the plugin's mod calls them, and Claude Code doesn't let a mod
    call a hidden tool.
  - The mod refuses the model's own call of `ask_permission`, `review_plan`, `terminal_answered` or
    `session_project`, on the plugin's server and on one of Loopback's you added yourself, so the model
    can't put a prompt to you, take an answer meant for the plugin, or close your prompts. Where Claude
    Code skips the mod, it can't.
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
- **A permission prompt you answered there** closes at once, as "Answered in the terminal.". Claude Code
  says when it no longer waits on you over a permission prompt (its `session.state` event, from 2.1.333),
  and the mod then tells Loopback which prompt you answered, through `terminal_answered` with the
  prompt's id, a second after its own first call for that prompt went out, so that call is in Loopback
  before it. Claude Code says so once every prompt it shows is answered, so a prompt it showed while
  you were answering another closes as below.
- **Otherwise it closes when the agent's turn ends**, as "Closed when the agent's turn ended.": the main
  agent's, or a subagent's when its own ends. An interrupt and an API error end a turn too. The main
  agent's turn leaves a subagent's asks open, as its prompt may still be waiting. So does a prompt the
  settings hook asked, which names no prompt; and every prompt, with a Loopback server before 0.8.3,
  which refuses the close: the mod then tells it no more closes in that session, printing nothing.
- **Until then the ask stays in your inbox.** An Allow you give it there
  comes too late for that call. The same command again is a new prompt, and asks you afresh.
  Where Claude Code skips the mod, an Allow given before the turn ends still reaches the next identical
  call in that turn, from the same directory.
- An ask closed so can't be answered any more, and nothing you do on it reaches the agent. The same
  call again asks you afresh. A plan review still owed to the agent, such as one you asked changes on
  that it hasn't seen yet, is left open for its next call, as a review can span turns. A permission
  prompt never is, as its call ended with its turn. One the hooks never close closes an hour after
  anything last waited on it.

For a plan or a permission prompt, Claude Code's own prompt still shows in the terminal while you're
asked in the inbox, and the first answer wins.

**If Claude Code was killed or restarted** while a prompt waited, the ask stays in your inbox, and an
answer you give it reaches no one. When the session is resumed, the first prompt the mod puts to Loopback
is preceded by the call that tells it a turn ended, so that old ask closes before the new one opens. It
names the session and the main agent alone: another session's prompts, and a subagent's, are untouched.

## The end of a turn

The mod tells Loopback each turn's end, the main agent's and a subagent's, as its `turn.complete` hook
runs, and the hook waits for Loopback's answer, ten seconds at most, and not at all when Loopback isn't
connected. A session with no terminal (`claude -p`) waits for the hook before it exits, so its last turn's
end reaches Loopback.

Claude Code doesn't wait for that hook to start the next turn: a prompt typed during a turn starts the
next one at once, and its first tool call can ask your permission before Loopback has heard the last
turn end (measured on 2.1.335). A turn's end closes the agent's open prompts, so a late one would close
the new turn's prompt too. So a plan or permission prompt of the agent's next turn is put to Loopback
once Loopback has heard that end: three seconds after the turn ended at most, and at once when Loopback
didn't answer the last call that told it a turn ended. Claude Code's own prompt shows in the terminal
meanwhile. The settings hook, where it asks in the mod's place, waits the same way.

What this leaves:

- **A turn's end that takes Loopback longer than three seconds** can still arrive after the next turn's
  prompt, and close it. The terminal's prompt then decides.
- **Managed settings that enable the plugin** leave the asking to its settings hook, whose call the mod
  can't hold, so it isn't held for a turn's end either. With no terminal (`claude -p`), a permission prompt
  waits for your answer in the inbox, where Claude Code alone would refuse the call at once. A plan
  review or permission ask you dismiss gives no decision, so the terminal's prompt decides.

## When the connection drops

The plugin keeps waiting for your answer to a plan or a permission prompt, however long you take:

- **One prompt, one id.** The plugin's mod makes a random id for each prompt and sends it with every
  call it makes for that prompt. Loopback answers each of those calls with your one answer, so a
  dropped connection doesn't lose it or ask you twice.
- **A wait that ends.** Loopback ends each call within about 100 seconds and says it is still waiting.
  The mod calls again. Claude Code would move a longer call to the background.
- **A connection that is cut.** The call fails, and the mod calls again after two seconds, then four,
  and so on, up to a minute apart.
- **A connection that goes silent.** Nothing fails, so the mod calls again after 105 seconds. An answer
  you give meanwhile can take that long to arrive. Claude Code may also note the silent call as a
  background task.
- **A call Loopback refuses.** If Loopback refuses the call outright, the mod prints one line and leaves
  the prompt to the terminal. If Loopback says when to try again, the mod waits that long, a minute at
  most, and calls again. If the server itself fails, the mod tries five more times, about a minute in
  all, then leaves the prompt to the terminal.
- **When it stops.** The mod stops when you answer in Loopback, when you answer in the terminal, when
  another hook decides or stops the turn, when the call has run or failed, when all of the agent's calls in that step are done (one you
  refused in the terminal among them), when ExitPlanMode is done, for a plan, or when the agent's turn or
  the session ends. In a session with no terminal (`claude -p`), it stops after an hour, and Claude Code
  refuses the call.
- **Where it can't pause.** The pause is a command, `sleep` or PowerShell. On a machine with neither, it
  uses Claude Code's clock for six seconds in all, then leaves the prompt to the terminal.

**Who asks.** Exactly one of the two asks for each prompt: the plugin's mod, or its own hook in
`hooks.json`. The mod runs on Claude Code's `classic.PermissionRequest` event. It asks only once it has
held back the hook's call. The hook asks instead, with no reconnecting, in these cases:

- **Managed settings enable the plugin.** The mod can't hold back the hook there, so it leaves the
  asking to it. The plugin then works as 0.8.4 did.
- **Managed settings load only managed mods (`allowManagedModsOnly`), and you enabled the plugin
  yourself.** Claude Code skips the mod. With `allowManagedHooksOnly`, it runs neither, and prompts stay
  in the terminal.
- **The hook's call doesn't reach the mod within a second.** This happens when Loopback is reconnecting
  as the prompt appears, when another hook beneath the mod is slow, or on a very busy machine. That one
  prompt is asked once, without reconnecting.
- **You added a server named `loopback` yourself**, in place of the plugin's.
- **The mod's own call doesn't reach Loopback.** Loopback isn't connected, or the server is older and hides
  these tools from a mod.

**Your other hooks still run.** Your own PermissionRequest hooks, your project's and other plugins' run
as they would without the mod:

- **A refusal always wins**, whether yours in Loopback or another hook's.
- **A hook that allows the call first** lets it go ahead.
- **What another hook changes is kept:** the input it rewrites, the rules it adds, and a stop.
- When another hook decides, the ask stays in your inbox until the agent's turn ends.

**After you answer in the terminal**, the mod stops waiting and the ask closes, as "Answering in the
terminal first" says. Where it stays in your inbox, until the command has finished or the turn ends, an
answer you give there does nothing: a Deny doesn't stop a command you allowed.

## What the hooks send

The [plugin README](../plugin/README.md#what-it-sends-loopback) lists each call and its fields. In Claude Code's
own terms:

- `plan` is `${tool_input.plan}`, and `${tool_response.plan}` once it has gone ahead; `planFile` is
  `${tool_input.planFilePath}`; `tool` is `${tool_name}`; and `input` is `${tool_input}`. The mod reads
  the same values from the event, and adds `promptId`.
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
installed from npm at the exact version `package.json` names, and `test/release.test.ts` holds the
install to that release's pin, so it fails when the install isn't the release published. Self-host
names the same release, so the plugin is tested against the server it ships with. A lockfile made
against a release before npm had it locks checksums npm's tarballs don't have:
`node scripts/refresh-checksums.ts` takes them again from npm and refuses any other change to the
lockfile.

**What the hooks rely on.** The `mcp_tool` hooks pass a call's whole input as `${tool_input}`, an
object, and a plan's file as `${tool_input.planFilePath}`. Both work on Claude Code 2.1.330, but Claude Code's docs describe substitution only for a leaf value. The cases in
`test/hooks.test.ts` that send real inputs through `hooks.json` are the tripwire: a Claude Code that
changes either breaks them.

`pnpm test` checks the server the plugin brings, its name and its `mcp_url` option, and runs each hook
as Claude Code does, with the event's JSON on stdin, in real repositories and worktrees. It reads
`plugin/hooks/hooks.json` as Claude Code matches it, to check which tools each permission hook covers
and how long each hook waits on Loopback. The mod's hooks run over a stand-in for Claude Code,
through every way Loopback can answer, refuse, fail or hang.
