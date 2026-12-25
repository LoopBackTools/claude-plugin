import type { EngineInterface } from "claude-code";

/**
 * Loopback's MCP server, as the plugin brings it, or as the person has added it themselves: Claude Code
 * connects one of the two where both have the same address. The mod calls no other, and looks before each
 * call whose it is: where Claude Code says it is another's, or doesn't say, nothing is asked, and the
 * terminal's own prompts stand.
 */

/** Its key in .mcp.json. */
const KEY = "loopback";

/** The name Claude Code runs it under. */
export const OWN_SERVER = "plugin:loopback:loopback";

/**
 * How the mod calls its tools: also those Loopback lists for the plugin alone, kept from the model, which a
 * mod reaches from Claude Code 2.1.353 on.
 */
export const AS_APP = { asApp: true } as const;

/** Where Claude Code says a server a plugin brings was configured. */
const PLUGINS = "plugin";

/**
 * Where it says one was that the person or their organization added: for every project or this one alone, on
 * claude.ai, by managed settings, or as they started Claude Code.
 */
const PERSONS: ReadonlySet<string> = new Set([
	"user",
	"local",
	"claudeai",
	"managed",
	"enterprise",
	"dynamic",
]);

/** A server's name as its tools' names have it. */
const inTools = (server: string) => server.replaceAll(/[^\w-]/g, "_");

/** The start of the names of its tools. */
export const OWN_TOOLS = `mcp__${inTools(OWN_SERVER)}__`;

/**
 * Why the mod doesn't call it: another server has its name or its address (`other`); the person's own has
 * its address, and only the plugin's would do (`persons`); Claude Code doesn't say whose it is (`unknown`);
 * or Claude Code's own reason for not having connected it.
 */
export type Unreached = "other" | "persons" | "unknown" | (string & {});

/** The server to call, by its name, and whether it is the plugin's own, whose tools the agent calls unasked. */
export type Reached = { readonly server: string; readonly own: boolean };

/** One of the session's MCP servers: its name, where it was configured, and how its connection stands. */
interface Server {
	readonly name: string;
	readonly scope: string;
	readonly state: string;
}

/** The session's servers as Claude Code last told the mod they changed; nothing before it has. */
let changed: { readonly servers: ReadonlyArray<Server> | undefined } | undefined;

/** Keeps the session's servers as they have changed: a hook that runs for long is told only how they stood as it began. */
export const serversChanged = (servers: ReadonlyArray<Server> | undefined) => {
	changed = { servers };
};

/** The session's servers as Claude Code says when asked, or nothing where it doesn't. */
async function serversIn($: EngineInterface): Promise<ReadonlyArray<Server> | undefined> {
	try {
		return (await $.state.get({ plugin: "engine", key: "servers" })).value;
	} catch {
		return undefined;
	}
}

/** Whose server has the plugin's name, or one its tools' names can't be told from: `none` where nobody's has. */
const whoseIn = (servers: ReadonlyArray<Server> | undefined) => {
	if (servers === undefined) {
		return "unknown";
	}

	const named = servers.filter(({ name }) => inTools(name) === inTools(OWN_SERVER));

	if (named.length === 0) {
		return "none";
	}

	return named.every(({ name, scope }) => name === OWN_SERVER && scope === PLUGINS)
		? "own"
		: "other";
};

/** What decides, where the servers as asked for and as last changed differ: the first of these either has. */
const FIRST = ["other", "unknown", "own", "none"] as const;

/** Whose server has the plugin's name, by the servers as asked for and as last changed. */
const whoseOf = (servers: ReadonlyArray<Server> | undefined) => {
	const either = new Set([
		whoseIn(servers),
		whoseIn(changed === undefined ? servers : changed.servers),
	]);

	return FIRST.find((is) => either.has(is)) ?? "unknown";
};

/** How the connection of the server by the plugin's name stands. */
const stateOf = (servers: ReadonlyArray<Server> | undefined) =>
	servers?.find(({ name }) => name === OWN_SERVER)?.state;

/** Whose server has the plugin's name now. */
export async function whose($: EngineInterface) {
	return whoseOf(await serversIn($));
}

/**
 * Whether a call of the model's by the names of the plugin's tools is for the plugin's own server: for a
 * subagent's, that one has to be connected.
 */
export async function mayBeOwn($: EngineInterface, isSubagents: boolean) {
	const servers = await serversIn($);

	return whoseOf(servers) !== "other" && (!isSubagents || stateOf(servers) === "connected");
}

/** Loopback's server, connected, the plugin's own or the person's; or why none is to be called. */
export async function reach(
	$: EngineInterface,
): Promise<Reached | { readonly unreached: Unreached }> {
	const servers = await serversIn($);
	const is = whoseOf(servers);

	if (is === "other" || is === "unknown") {
		return { unreached: is };
	}

	const found = await $.mcp.connect(KEY);

	if (!found.isConnected) {
		return { unreached: found.reason };
	}

	// Claude Code connects another at the same address while the plugin's own waits to be signed in to.
	if (found.server !== OWN_SERVER && stateOf(servers) === "needs-auth") {
		return { unreached: "auth" };
	}

	if (found.server !== OWN_SERVER) {
		const those = [...(servers ?? []), ...(changed?.servers ?? [])].filter(
			({ name }) => name === found.server,
		);

		if (those.length === 0) {
			return { unreached: "unknown" };
		}

		return those.every(({ scope }) => PERSONS.has(scope))
			? { server: found.server, own: false }
			: { unreached: "other" };
	}

	// Looked at again, as connecting it may have taken a while.
	const now = whoseOf(servers);

	return now === "own"
		? { server: OWN_SERVER, own: true }
		: { unreached: now === "other" ? now : "unknown" };
}
