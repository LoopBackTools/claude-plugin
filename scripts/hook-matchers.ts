/**
 * What hooks.json says of Loopback's tools, generated: the matcher that names them, from the server the
 * plugin is tested against: its agent operations, less the plugin's own (`HOOK_OPERATIONS`), and the
 * tools of the Messages mount it serves beside them (`MESSAGES_TOOLS`).
 * allow-loopback.sh allows them before Claude Code's own check and on the prompt it still shows, from
 * the one list. Run after moving to another server release:
 *
 *     pnpm hooks:sync
 *
 * test/hooks.test.ts fails while hooks.json differs from what this prints.
 */
import { readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { MESSAGES_TOOLS } from "@loopbacktools/messages/edge";
import { AGENT_OPERATIONS, HOOK_OPERATIONS } from "@loopbacktools/server/edge";

interface Entry {
	matcher: string;
	hooks: ReadonlyArray<{ type: string; command?: string }>;
}

/** The start of the names Claude Code gives its tools: `mcp__plugin_<plugin>_<server>__`. */
export const TOOL_PREFIX = "mcp__plugin_loopback_loopback__";

interface Config {
	hooks: Record<string, Array<Entry>>;
}

/** The tools an agent calls, which hooks.json allows at once. */
export const agentTools = (): ReadonlyArray<string> =>
	Object.keys(AGENT_OPERATIONS).filter((tool) => !HOOK_OPERATIONS.some((own) => own === tool));

/**
 * The tools hooks.json allows at once: the inbox's agent tools and the five Messages mounts on the
 * same server, from the messages package of the server line the plugin is tested against.
 */
export const allowedTools = (): ReadonlyArray<string> => [...agentTools(), ...MESSAGES_TOOLS];

/** The tools' full names, as Claude Code names the plugin's own server's tools, anchored at the end. */
const own = () => `${TOOL_PREFIX}(${allowedTools().join("|")})$`;

/**
 * Matches exactly Loopback's agent tools and Messages' on the plugin's own server: a server named `loopback__x`,
 * and one the person added as `loopback` themselves, are not it.
 */
export const allowMatcher = () => `^${own()}`;

/** Whether an entry runs allow-loopback.sh, which allows Loopback's agent tools. */
const allows = (entry: Entry) =>
	entry.hooks.some((hook) => hook.command?.endsWith('/allow-loopback.sh"') === true);

/**
 * hooks.json's text with its matchers of Loopback's tools as this script prints them; the file's own if
 * they are.
 */
export const syncMatchers = (text: string): string => {
	// SAFETY: hooks.json is the plugin's own config, in Claude Code's hooks shape.
	// oxlint-disable-next-line typescript/no-unsafe-type-assertion -- the plugin's hooks.json, read as this shape; checking it would add a refusal.
	const config = JSON.parse(text) as Config;

	for (const entry of Object.values(config.hooks).flat()) {
		if (allows(entry)) {
			entry.matcher = allowMatcher();
		}
	}

	return `${JSON.stringify(config, null, "\t")}\n`;
};

if (import.meta.main) {
	const path = join(import.meta.dirname, "..", "plugin", "hooks", "hooks.json");
	writeFileSync(path, syncMatchers(readFileSync(path, "utf8")));
}
