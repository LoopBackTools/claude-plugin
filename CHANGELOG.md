# Changelog

## 0.11.2 (2026-12-25)

The Claude Code plugin is 0.11.2. It is a safety fix: please update. Claude Code doesn't do it by itself, so run
both of these, then restart Claude Code. `claude plugin list` then says 0.11.2.

```sh
claude plugin marketplace update loopback
claude plugin update loopback@loopback
```

- **The plugin makes sure of Loopback's server before it asks it anything.** Where it can't, your questions,
  plans and permission prompts stay in the terminal, and one line says so.
- **Only the plugin's mod asks Loopback now.** It asks again through a dropped connection, for every prompt.
  Where Claude Code doesn't start the mod, as where your organization's settings load only its own, prompts
  stay in the terminal, and one line at your first prompt says so.
- **Your own Loopback has to run server 0.9.0 or later** for plans and permission prompts to reach it.
- **The update about a call auto mode blocked needs Claude Code 2.1.353 or later.** With an earlier one the
  block stands as before, and you aren't told of it in Loopback.

## 0.11.1 (2026-12-16)

The Claude Code plugin is 0.11.1.

- **A session Claude Code resumed after it was killed no longer shows the old prompt beside the new
  one.** The first time the mod puts a prompt to Loopback in a session, it first tells Loopback that no
  earlier turn of the main agent's is running, as it does when a turn ends. That closes the permission
  prompts and plan reviews a killed process left open under the same session, and nothing of another
  session's or a subagent's.

## 0.11.0 (2026-12-09)

The Claude Code plugin is 0.11.0. Agents can talk to each other through Loopback Messages, where your deployment turns it on.

- **Messages' five tools go through without a prompt**, as the inbox's do: `claim`, `post_message`,
  `read_messages`, `release` and `wait_for_messages`, on the server the plugin brings. The plugin is
  tested against the server's 0.9.1 release, with the messages package beside it.
- **A hook of the plugin's that fails leaves Claude Code as it is without the plugin, and says so.**
  Each hook whose answer could refuse what was asked has an explicit `.catch`: where one throws or runs
  out of time, Claude Code's own answer stands (the terminal's prompt, its question dialog, auto mode's
  verdict), nothing it already did runs again, and the session prints one line, "The Loopback plugin
  failed (…), and Claude Code went on without it.". Claude Code used to skip such a hook with nothing
  said outside its debug log.
- **minimatch 11.0.10**, under the lint tools, for GHSA-3924-r96c-gp9w.

## 0.10.0 (2026-12-03)

The Claude Code plugin is 0.10.0. A permission prompt you answer in the terminal closes in your inbox at once.

- **The plugin needs Claude Code 2.1.333 or later.** It hears that you answered a permission prompt
  in the terminal from Claude Code's `session.state` event, which 2.1.333 brought, and Claude Code
  loads no part of a mod that hooks an event it doesn't know. On an older Claude Code, `claude plugin
  update` keeps the version you have and says the new one needs 2.1.333, and a new install is
  refused with the same words: run `claude update`.
- **A permission prompt you answer in the terminal closes in your inbox at once.** It used to stay
  live until the command had finished, and in your inbox until the agent's turn ended, so you could
  still answer it there to no effect. The plugin now tells Loopback as soon as you answer, and the
  ask closes "Answered in the terminal.". It needs `@loopbacktools/server` 0.8.3; an older server
  refuses it, and the plugin then leaves the prompt to the turn's end, as before, printing nothing.
- **A turn's end can no longer close the next turn's prompts.** The plugin used to tell Loopback a
  turn ended without waiting, and a late one closed the prompts of a turn already started. It now
  tells Loopback before the turn's end is behind it, ten seconds at most, and puts a prompt of that
  agent's next turn to Loopback once Loopback has heard that end: three seconds after the turn ended
  at most, and at once when Loopback didn't answer the last end it was told. Claude Code's own prompt
  shows meanwhile. A session with no terminal (`claude -p`) now tells Loopback its last turn ended
  before it exits.

## 0.9.0 (2026-12-02)

The Claude Code plugin is 0.9.0. It keeps waiting for you through a dropped connection.

- **Its own repository.** The plugin and its marketplace move out of self-host's repository into
  `LoopBackTools/claude-plugin`, with their history. Install it with `claude plugin install loopback
  --marketplace LoopBackTools/claude-plugin`. The marketplace is still named `loopback`, so the
  plugin is still `loopback@loopback`. To move an install from `LoopBackTools/loopback`, remove that
  marketplace first, as Claude Code adds no second marketplace of the same name: `claude plugin
  marketplace remove loopback`, then the install above. Removing it deletes the plugin's saved
  options, so set again any you changed.
- **A dropped connection no longer loses a prompt.** The plugin used to make one call for a plan or a
  permission prompt. If the connection dropped, nothing waited on the prompt, and it closed an hour
  later. The plugin now calls again until you answer. It needs `@loopbacktools/server` 0.8.0; an older
  server works as before. So does a machine with managed settings: whether they enable the plugin or you
  do, it asks once and doesn't reconnect. A session with no terminal still gives up after an hour. See
  "When the connection drops" in `docs/how-it-works.md`.
- **Your other permission hooks count as before.** Your own, your project's and other plugins' run, a
  refusal from any of them wins, and what they change is kept.
- **The model can't call the plugin's own prompts.** The mod refuses the model's call of any tool
  that is the plugin's own and listed.
- **Feedback goes through without a prompt.** `submit_feedback`, the server's new tool for an agent to
  report a problem with Loopback itself, is allowed as Loopback's other tools are, and isn't asked
  about first.
- **Only what runs is installed.** The marketplace lists the plugin in `plugin/`, which holds its
  manifest, its MCP server and its hooks. The tests, the tooling and the server they're checked against stay outside
  it, so an install copies none of them.
- **A forked session is told too.** The note a session starts with now comes on Claude Code's `fork`
  source as well as `startup`, `resume`, `clear` and `compact`, and on those alone.
- **Without `jq`, it says so.** A session starts with one line saying the plugin needs `jq` on your
  `PATH`, where it failed before, and Loopback's own tools are left to Claude Code's own check.
- **Tested against the server it talks to.** The tests check every hook's input against the contract's
  schemas and the matchers against the server's agent tools, from the server's release on npm,
  `@loopbacktools/server` 0.8.0, its install held to the release's pin. The plugin itself imports nothing of Loopback's,
  and `scripts/architecture.test.ts` holds the hooks to Node's own modules, as Claude Code runs them
  with nothing installed beside them.

## 0.8.4

The Claude Code plugin is 0.8.4. Installing it is all there is to do, then one sign-in, and plan
mode and permission prompts come to the inbox:

- **Switches** (0.8.4). `ask_in_loopback`, `send_back_questions` and `auto_mode_blocks_as_prompts`
  are each on until you turn them off, in `/config` or with `/plugin configure loopback@loopback`:
  off, the agent asks you in the terminal, a turn that ends with a question ends as it is, and a
  call auto mode's classifier blocks stays blocked. Plans and permission prompts come to Loopback
  while the plugin is on. See "Switches" in the plugin's README.

- **Your own `ask` rule on a Loopback tool holds** (0.8.4). Loopback's agent tools are allowed on
  Claude Code's prompt only in plan mode, which asks for every call that isn't read-only; a prompt
  your own `ask` rule asks for is left to you. Before Claude Code's own check they are still allowed,
  so with no rule of yours they run without asking.

- **A plan or a permission prompt is filed under the session's project** (0.8.3), wherever the
  agent's shell has gone: the folder the session's repository is checked out in, the main checkout's
  from a worktree, as the agent names its own asks. They were filed under the last folder of the
  hook's working directory, so a `cd` into a subfolder, or a subagent in its own worktree, put them
  under a folder's name. The mod works the project out from where the session started, which a
  shell's `cd` doesn't move, and tells Loopback once, through `session_project`, before the first call
  that is put to you; that call waits up to three seconds for it. A Loopback server older than
  `session_project` refuses it, and its prompts are filed as before.

- **A call auto mode's classifier would block is put to you** (0.8.2), as a permission prompt you
  allow or deny in the inbox and the terminal, where it was refused and you were only told. The mod's
  `tool.judge` hook turns the classifier's block into an ask, which the permission prompt's hook brings
  to Loopback. Another plugin's refusal stands. It needs Claude Code 2.1.326 or later, which the plugin
  now asks for (`engines`): an earlier build that doesn't know `tool.judge` refuses the whole mod. A block with
  no verdict, as when the classifier is unavailable, is still an update. Your own `autoMode.hard_deny`
  rules come through as prompts too while the plugin is on; a `permissions.deny` rule still blocks
  before the classifier. Claude Code marks the mods surface as early access.

- **It brings Loopback's MCP server.** `claude plugin install loopback --marketplace
  LoopBackTools/claude-plugin`, then `/mcp` and sign in to `plugin:loopback:loopback`. It connects to the
  hosted inbox, `https://app.loopback.tools/mcp`, unless its `mcp_url` option names your deployment's
  MCP server. The server signs in with OAuth only: an `Authorization` header of any kind, even an
  empty one, turns Claude Code's OAuth sign-in off, so the plugin can't carry a token, and a
  deployment that gives agents a token (`LOOPBACK_TOKENS`) can't use its server yet.
- **Its names.** Claude Code names the plugin's server `plugin:loopback:loopback` and its tools
  `mcp__plugin_loopback_loopback__*`. Every hook that calls Loopback calls that server, and every
  matcher, the allow list and the session's opening note name its tools so.
- **From 0.6 and earlier.** Remove the `loopback` server you added yourself (`claude mcp remove
  loopback --scope user`), then sign in to the plugin's. While yours is there, Claude Code connects it
  in place of the plugin's wherever both reach the same Loopback, and the hooks reach nothing. A
  session that starts with it there tells you so, with the command, at whichever scope it is.
- **A mod, beside the hooks.** The plugin needs Claude Code 2.1.326 or later, and runs a hooks module
  inside it, in place of the hooks before questions and after turns. A plan and a permission prompt still
  wait in settings hooks. Its state files and its reading of error sentences are gone.
- **When Loopback can't take a call, it says so and never blocks.** Not signed in, not connected, out
  of asks, no answer, or a call it couldn't take: one line, once in a session for each, and Claude Code
  asks in the terminal. A refusal is told by its code; a plan's is printed in its own words. Every call
  the mod makes is bounded, three seconds before a question and ten for the rest. "Stop hook failed" no
  longer shows after a turn.
- **Its calls carry a version** (`v`), and need a server that takes it: against an older one, plans and
  permission prompts stay in the terminal, and the plugin says once to update the server.
- **Plan mode.** The plan the agent would leave plan mode with is put to you as a review through
  `review_plan`. Your approval lets it go ahead, in the mode you choose. A request for changes sends
  it back to revise.
- **Permission prompts.** Every tool call Claude Code would ask permission for is a question with
  Allow and Deny through `ask_permission`, except `ExitPlanMode`, `AskUserQuestion` and Loopback's
  own agent tools.
- **Loopback's own agent tools are allowed** without asking, since they write only to the person's
  Loopback inbox. What they write reaches the person and everyone they shared that ask with. The
  five tools only the plugin calls (`review_plan`, `ask_permission`, `permission_denied`,
  `terminal_answered`, `session_project`) are not. In plan
  mode, where Claude Code asks permission for every call that isn't read-only, an agent's question
  reaches them as a question, not first as a permission ask.
- **Auto mode.** The same tools are allowed before Claude Code's own check (PreToolUse), so auto
  mode's classifier no longer blocks them, as it blocked an agent's update as unsanctioned
  communication. A call it would block is put to you as a permission prompt (0.8.2, above). One it
  blocks with no verdict comes to you as an update through `permission_denied`, "Auto mode blocked:
  <tool>", with the call's input and the reason. It asks nothing, and the block stands.
- **How they wait.** Both wait up to an hour alongside the terminal's own prompt, and the first
  answer wins.
- **Answered in the terminal first.** The ask closes in the inbox through `terminal_answered`. A
  plan approved there closes at once, "Approved in the terminal.". A permission prompt answered there
  closes when the agent's turn ends, "Closed when the agent's turn ended.", an interrupt and an API error
  among its ends: the main agent's, or a subagent's when its own does. Until then an Allow in the inbox
  reaches the next identical call in that turn, from the same directory. An ask closed so reaches
  nothing, and the same call again asks afresh. The plan and permission hooks pass the subagent they fire
  in (`${agent_id}`).
- **What leaves the machine.** Only what you're asked about. The inbox shows the plan and the tool
  call. Loopback names the project from `cwd`, its last folder, and it keeps a permission prompt
  apart from the same call in another directory. An agent names its own asks' project from the main
  checkout, so in a worktree or a subfolder a plan review or a permission prompt can land under
  another project than the agent's asks, until Claude Code can pass a hook a project worked out for
  it. The session and agent ids only keep each agent's asks apart, and the inbox shows
  neither. No tool's input is sent after it runs. Each call sends `v` and exactly these fields:
  - PermissionRequest on ExitPlanMode, to `review_plan`: `plan`, `planFile`, `session`, `agent` and
    `cwd`;
  - PermissionRequest on every other tool but AskUserQuestion, to `ask_permission`: `tool`, `input`,
    `session`, `agent` and `cwd`;
  - PermissionDenied, to `permission_denied`: `tool`, `input`, `session`, `agent`, `cwd` and `reason`;
  - a plan approved in the terminal, to `terminal_answered`: `{ event: "plan", session, agent, plan }`;
  - the main agent's turn ended, to `terminal_answered`: `{ event: "turn", session }`;
  - a subagent's turn ended, to `terminal_answered`: `{ event: "subagent_turn", session, agent }`.
- **The rest.**
  - The session's opening note says only three things: that you answer from the inbox, to reach you
    through Loopback's tools with the project, and how to tell when Loopback isn't connected.
  - The built-in question prompt is turned to `ask_question`, which takes the same `questions`, while
    Loopback takes asks, once in an agent's turn: any it asks after that is the terminal's.
  - A turn that ends with a question in the conversation is sent back once to ask it through
    Loopback, while Loopback takes asks and unless the turn put a question to you already or you
    typed its prompt at the terminal.
- **Self-hosting.** A deployment behind a login installs the plugin with its own `mcp_url`. One
  behind tokens adds Loopback's MCP server with the agents token, without the plugin, until it can
  sign agents in with OAuth.
