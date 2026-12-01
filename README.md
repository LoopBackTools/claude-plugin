# Loopback for Claude Code

The Claude Code plugin for [Loopback](https://loopback.tools): Claude Code's questions, plans and
permission prompts in your Loopback inbox. It needs Claude Code (2.1.326 or later).

```sh
claude plugin install loopback --marketplace LoopBackTools/claude-plugin
```

[plugin/README.md](plugin/README.md) covers signing in, what the plugin does, its switches, what it
sends Loopback, and using it with your own deployment.

## Working on it

The repository is the plugin and its marketplace. `.claude-plugin/marketplace.json` lists the plugin
in `plugin/`, whose manifest is `plugin/.claude-plugin/plugin.json`. You need Node 24.22 or later
(or 22.23 or later) and pnpm 11:

```sh
pnpm install
pnpm typecheck && pnpm lint && pnpm format:check && pnpm test
```

[How it works](docs/how-it-works.md) covers each hook, trying a change, and the tests.

MIT licensed.
