# Loopback for Claude Code

[Loopback](https://loopback.tools) is an inbox for what coding agents need from
you. This plugin sends Claude Code's questions, the plan it would leave plan mode with, and its
permission prompts to your Loopback inbox, so you answer them there instead of at the terminal. The
terminal can still answer first.

It needs Claude Code (2.1.333 or later).

## Install

```sh
claude plugin install loopback --marketplace LoopBackTools/claude-plugin
```

In a Claude Code session, the same is `/plugin marketplace add LoopBackTools/claude-plugin`, then
`/plugin install loopback@loopback`.

Then sign in to Loopback: run `/mcp` in Claude Code, choose `plugin:loopback:loopback`, and sign in
in your browser. From the shell, `claude mcp login plugin:loopback:loopback` does the same. You sign
in once for each Claude Code account. With several accounts, install and sign in once for each, with
`CLAUDE_CONFIG_DIR` set to that account's directory.

The plugin takes effect in sessions you start after installing it.

### Moving an existing install

Until 0.8.4 the plugin was installed from self-host's repository, `LoopBackTools/loopback`, whose
marketplace has the same name. Claude Code won't add a second marketplace of one name, so remove
the old one first, then install as above. Removing it uninstalls the plugin and deletes its saved
options, so set again any you changed:

```sh
claude plugin marketplace remove loopback
```

Until 0.8.0 you added Loopback's MCP server yourself, as `loopback`. Remove it, once for each account,
or Claude Code connects it in place of the plugin's server and the plugin's hooks reach nothing:

```sh
claude mcp remove loopback --scope user
```

## What it does

- **Questions.** Each session starts with the agent told that you answer from your Loopback inbox,
  and to ask you there. Claude Code's own question prompt (`AskUserQuestion`) goes to Loopback too.
- **A question left in the conversation.** If a turn ends by asking you something in its reply, the
  plugin sends the turn back once, so the agent asks it in Loopback. It leaves alone a turn you typed
  at the terminal, since you are there to answer.
- **Plans.** When the agent would leave plan mode, the plan comes to you as a review. Approve it and
  choose the mode it works on in, request changes, or ask it something before you decide.
- **Permission prompts.** When Claude Code would ask your permission for a call, the call comes to
  you with Allow and Deny. Only Allow allows. Words without it deny, and the agent reads them.
- **Auto mode.** A call auto mode's classifier would block comes to you as a permission prompt. When
  auto mode blocks a call without a verdict, as when its classifier is unavailable, you get an
  update saying so, and the block stands.
- **Loopback's own tools run without asking.** They only write to Loopback, so asking your
  permission for one would ask you twice. What they write reaches you and anyone you've shared that
  ask with. If your own permission rules say to ask for one, you are asked.
- **Answering at the terminal.** If you answer at the terminal first, the ask in your inbox closes at
  once: a plan's, and a permission prompt's. With a Loopback server before 0.8.3, a permission
  prompt's closes when the agent's turn ends.
- **When Loopback can't take a call,** the plugin prints one line saying why, and Claude Code asks
  you in the terminal as it would without the plugin. Nothing is blocked.

[How it works](../docs/how-it-works.md) covers each hook in detail.

## Switches

Each switch is on until you turn it off. Turn one off in `/config`, with
`/plugin configure loopback@loopback`, or as you install, with `--config <switch>=false`. A change
takes effect in the next session.

| Switch                        | On                                                                               | Off                                                        |
| ----------------------------- | -------------------------------------------------------------------------------- | ---------------------------------------------------------- |
| `ask_in_loopback`             | The agent asks you in Loopback, and Claude Code's question prompt goes there too | The agent and Claude Code's prompt ask you in the terminal |
| `send_back_questions`         | A turn that ends asking you something is sent back to ask it in Loopback         | The turn ends as it is                                     |
| `auto_mode_blocks_as_prompts` | A call auto mode's classifier would block comes to you as a permission prompt    | The block stands, and you get an update saying so          |

Plans and permission prompts go to Loopback while the plugin is on. To keep them in the terminal,
turn the plugin off with `/plugin disable loopback@loopback`.

## What it sends Loopback

The plugin sends Loopback only what you are asked about or told, and `v`, the version of its calls.
Before a question, it asks Loopback whether it takes asks (`open_inbox`), naming nothing.

| When                                  | Calls               | Sends                                                  |
| ------------------------------------- | ------------------- | ------------------------------------------------------ |
| Claude Code would leave plan mode     | `review_plan`       | `{ v, plan, planFile, session, agent, cwd, promptId }` |
| Claude Code would ask permission      | `ask_permission`    | `{ v, tool, input, session, agent, cwd, promptId }`    |
| Auto mode blocked a call              | `permission_denied` | `{ v, tool, input, session, agent, cwd, reason }`      |
| You approved a plan in the terminal   | `terminal_answered` | `{ v, event: "plan", session, agent, plan }`           |
| The main agent's turn ended           | `terminal_answered` | `{ v, event: "turn", session }`                        |
| A subagent's turn ended               | `terminal_answered` | `{ v, event: "subagent_turn", session, agent }`        |
| You answered a prompt in the terminal | `terminal_answered` | `{ v, event: "prompt", session, agent, promptId }`     |
| A call is first put to you            | `session_project`   | `{ v, session, project }`                              |

- `plan` is the plan, and `planFile` its file. `tool` is the tool's name, and `input` the call's
  whole input. These are what your inbox shows you.
- `session` and `agent` are Claude Code's ids for the session and for a subagent or teammate
  (empty for the main agent). They keep each agent's asks apart, and your inbox shows neither.
- `promptId` is a random id, one for each prompt. It lets the plugin call again after a dropped
  connection without asking you twice, and close that prompt's ask once you answer it in the terminal. The settings hook, which asks where Claude Code skips the
  plugin's mod, sends none.
- `cwd` is the working directory. Your inbox shows paths relative to it, and the same call from
  another directory asks you afresh.
- `project` is the session's project: the folder its repository is checked out in (the main
  checkout's, from a worktree), or the working directory outside a repository.
- Nothing is sent about a call after it runs.

## Your own deployment

The plugin connects to Loopback's hosted inbox, `https://app.loopback.tools/mcp`. To use your own
deployment, set its MCP server in the `mcp_url` option as you install:

```sh
claude plugin install loopback --marketplace LoopBackTools/claude-plugin \
  --config mcp_url=https://loopback.example.com/mcp
```

Change it later with `/plugin configure loopback@loopback`. The plugin signs in with OAuth only, so
your deployment must sign agents in with OAuth (see "Agents sign in with OAuth" in self-host's
[hosting guide](https://github.com/LoopBackTools/loopback/blob/main/docs/hosting.md)). A deployment
that gives agents a token through `LOOPBACK_TOKENS` can't use the plugin yet. Its agents connect as
any MCP client does, without the plugin (see
[Connect an agent](https://github.com/LoopBackTools/loopback#connect-an-agent)).

## Requirements

- Claude Code 2.1.333 or later. On an older one, Claude Code keeps the plugin version you have and
  says the new one needs 2.1.333, and refuses a new install, saying the same: run `claude update`.
- `jq` and `git` on your `PATH`.
- A Loopback inbox: the hosted one, or a deployment that signs agents in with OAuth.

MIT licensed.
