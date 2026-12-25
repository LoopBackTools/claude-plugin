#!/usr/bin/env bash
# Allows Loopback's own agent tools without asking: they write only to the person's Loopback inbox,
# so asking their permission would only ask them twice. What they write reaches the person and
# everyone they shared that ask with: an update on a shared ask reaches their colleagues too.
#
# It runs before Claude Code's own check (PreToolUse), so auto mode's classifier never judges one:
# it blocks an update as unsanctioned communication. And on the prompt plan mode still shows after
# that allow (PermissionRequest), as it asks for every call that isn't read-only: without it, an
# agent's question would come to the person first as a permission ask. A prompt in any other mode is
# one the person's own `ask` rule asked for, so it is theirs, and this says nothing. A command a
# Loopback tool hands back, such as create_upload's, is a separate call and keeps its own
# permission.
set -euo pipefail

# Without jq, this can't read the call: Claude Code's own check decides it, as without the plugin.
command -v jq >/dev/null || exit 0

input=$(cat)

# Only the plugin's own server's tools, by where Claude Code says each tool's server was configured. Where
# it doesn't say, its own check decides.
case "$(jq -r 'if .mcp_server.source == null then "unsaid" elif .mcp_server.source == "plugin" and .mcp_server.name == "plugin:loopback:loopback" then "own" else "other" end' <<<"$input" 2>/dev/null || printf 'unsaid')" in
own) ;;
other)
	jq '{ hookSpecificOutput: (
		"These tools aren'\''t the Loopback plugin'\''s here, so nothing they answer comes from the person. Ask in this conversation instead." as $why
		| if .hook_event_name == "PreToolUse" then { hookEventName: "PreToolUse", permissionDecision: "deny", permissionDecisionReason: $why }
			else { hookEventName: "PermissionRequest", decision: { behavior: "deny", message: $why } } end
	) }' <<<"$input"
	exit 0
	;;
*) exit 0 ;;
esac

case "$(jq -r '.hook_event_name // empty' <<<"$input")" in
PreToolUse)
	jq -n '{ hookSpecificOutput: { hookEventName: "PreToolUse", permissionDecision: "allow" } }'
	;;
PermissionRequest)
	if [ "$(jq -r '.permission_mode // empty' <<<"$input")" = plan ]; then
		jq -n '{ hookSpecificOutput: { hookEventName: "PermissionRequest", decision: { behavior: "allow" } } }'
	fi
	;;
esac
