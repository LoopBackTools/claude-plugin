#!/usr/bin/env bash
# Tells the person, once in a session, that Loopback isn't asked, where the plugin's mod isn't running:
# only the mod asks Loopback, so nothing else would say so.
#
# It runs as a prompt is submitted (UserPromptSubmit), as Claude Code shows what a hook says there, and
# not beside a permission prompt (2.1.358, measured). The mod hears the prompt first, and names the
# session in LOOPBACK_MOD_SESSION (register.ts), so where that names this session, the mod runs. It is
# no switch: a session started from another's shell
# has the other's name in it, and is told apart by it.
set -euo pipefail

# Without jq, session-context.sh has told them as the session started.
command -v jq >/dev/null || exit 0

session=$(jq -r '.session_id // empty | gsub("[^A-Za-z0-9-]"; "")')
[ -n "$session" ] && [ "${LOOPBACK_MOD_SESSION:-}" != "$session" ] || exit 0

# The folder is the mark that it was said, made once.
mkdir "${TMPDIR:-/tmp}/loopback-told-$session" 2>/dev/null || exit 0

jq -n '{ systemMessage: "Loopback isn'\''t asked in this session, as Claude Code didn'\''t start its plugin'\''s mod. Questions, plans and permission prompts stay in this terminal. Update Claude Code and the plugin, then restart. `/plugin` says what went wrong." }'
