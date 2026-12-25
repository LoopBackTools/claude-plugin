import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { PermissionDeniedInput } from "@loopbacktools/contract/schema";
import type { McpServer } from "claude-code";
import { Exit, Schema } from "effect";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { JsonObject } from "../plugin/hooks/json.ts";
import type {
	EngineInterface,
	Events,
	McpConnectResult,
	PermissionRequestHookInput,
} from "./claude-code.d.ts";
import { OWN, claudeCode } from "./engine.ts";

/**
 * Whose server the mod calls: the plugin's own, or the person's at the same address, and no other, whatever
 * its name or its address. Each case is every call of the mod's.
 */

const server = (name: string, scope: string, state: McpServer["state"] = "connected") => ({
	name,
	scope,
	state,
});

const [PLUGINS = server("plugin:loopback:loopback", "plugin")] = OWN;

const connected = (name: string): McpConnectResult => ({ isConnected: true, server: name });

const not = (reason: string): McpConnectResult => ({ isConnected: false, reason, message: "" });

const BASH: PermissionRequestHookInput = {
	tool_name: "Bash",
	tool_input: { command: "pnpm test" },
	session_id: "4e67e9aa-2f9c-4756-bf7a-65d45b36923e",
	cwd: "/work",
};

const PLAN = { ...BASH, tool_name: "ExitPlanMode", tool_input: { plan: "# Plan" } };

const QUESTION = { tool: "AskUserQuestion", questions: [{ question: "Which port?" }] };

const ALLOWED = {
	hookSpecificOutput: { hookEventName: "PermissionRequest", decision: { behavior: "allow" } },
};

/** What the session's servers are, and what connecting Loopback's comes to. */
interface World {
	readonly servers: () => ReadonlyArray<McpServer> | undefined;
	readonly connect: () => McpConnectResult | Promise<McpConnectResult>;
}

/** The mod, new as in a session of its own, over a server that allows whatever it is asked. */
const load = async ({ servers, connect }: World) => {
	vi.resetModules();
	const { register } = await import("../plugin/hooks/register.ts");
	const { endWaits } = await import("../plugin/hooks/waiting.ts");

	const calls: Array<{
		readonly server: string;
		readonly tool: string;
		readonly args: JsonObject;
		readonly asApp: boolean | undefined;
	}> = [];

	const printed: Array<string> = [];
	const submitted: Array<string> = [];

	const $: EngineInterface = {
		clock: {
			sleep: (_, options) =>
				new Promise((_wake, fail) => {
					options?.signal?.addEventListener("abort", () => fail(new Error("aborted")));
				}),
		},
		mcp: {
			connect: async () => {
				await Promise.resolve();

				return await connect();
			},
			call: async (name, tool, args = {}, options = {}) => {
				calls.push({ server: name, tool, args, asApp: options.asApp });
				await Promise.resolve();

				return {
					content: [
						{
							type: "text",
							text:
								tool === "terminal_answered" ? '{"v":1,"refused":null}' : JSON.stringify(ALLOWED),
						},
					],
					isError: false,
				};
			},
		},
		process: { run: () => Promise.resolve({ exitCode: 1, stdout: "", stderr: "" }) },
		prompt: {
			submit: ({ text }) => {
				submitted.push(text);

				return Promise.resolve({});
			},
		},
		session: {
			id: () => Promise.resolve(BASH.session_id),
			surfaces: () => Promise.resolve(["terminal"]),
			root: () => Promise.resolve("/work"),
			cwd: () => Promise.resolve("/work"),
		},
		state: {
			get: async () => {
				await Promise.resolve();

				return { value: servers() };
			},
		},
		ui: { log: (text) => void printed.push(text) },
	};

	const claude = claudeCode();
	register(claude.on, {});
	stop = endWaits;

	const permission = (e: PermissionRequestHookInput = BASH) =>
		claude.fire($, "classic.PermissionRequest", e, () => Promise.resolve({}));

	const question = () =>
		claude.fire($, "tool.call", QUESTION, () => Promise.resolve({ result: "3000" }), QUESTION.tool);

	const blocked = (e: Partial<Events["classic.PermissionDenied"]["input"]> = {}) =>
		claude.fire($, "classic.PermissionDenied", { ...BASH, reason: "No verdict", ...e }, () =>
			Promise.resolve({}),
		);

	const turn = () =>
		claude.fire(
			$,
			"turn.complete",
			{ answer: "The tests pass.\n\nShall I push?", reason: "answer" },
			() => Promise.resolve({}),
		);

	return {
		calls,
		printed,
		submitted,
		permission,
		question,
		blocked,
		turn,
		/** The model's call of one of the tools under the plugin's name, or the plugin's own. */
		checked: (tool: string, plugin = "engine") =>
			claude.fire(
				$,
				"tool.check",
				{ tool, input: {} },
				() => Promise.resolve({ decision: "allow" }),
				tool,
				plugin,
			),
		/** Claude Code saying the session's servers have changed. */
		changed: (value: ReadonlyArray<McpServer> | undefined) =>
			claude.fire($, "state.set", { value }, () => Promise.resolve({})),
		/** Everything the mod asks Loopback, once. */
		everything: async () => {
			await claude.fire($, "tool.check", { tool: "Bash", input: {} }, () =>
				Promise.resolve({ decision: "ask" }),
			);

			const answered = {
				command: await permission(),
				plan: await permission(PLAN),
				question: await question(),
			};

			await blocked();
			await turn();
			await settled();

			return answered;
		},
	};
};

let stop = () => {};

/** Once everything started has got as far as it can. */
const settled = () =>
	new Promise<void>((resolve) => {
		setTimeout(resolve, 5);
	});

afterEach(() => {
	stop();
});

/** What each comes to where Loopback isn't asked: the terminal's own prompts and dialog. */
const TERMINALS = { command: {}, plan: {}, question: { result: "3000" } };

const NOT_ASKED =
	"Loopback isn't asked in this project, as something else here uses its name or its address. Questions, plans and permission prompts stay in this terminal.";

const NAMED = "plugin:loopback:loopback";

const AGENTS = "mcp__plugin_loopback_loopback__ask_question";

describe("the mod's files", () => {
	it("hand `$` across files to function declarations alone, as Claude Code loads no mod that does otherwise", () => {
		const folder = join(import.meta.dirname, "..", "plugin", "hooks");

		const others = readdirSync(folder).filter(
			(name) => name.endsWith(".ts") && name !== "register.ts",
		);

		expect(others).toContain("server.ts");

		for (const name of others) {
			expect(readFileSync(join(folder, name), "utf8"), name).not.toMatch(
				/(?:const|let) \w+ = (?:async )?\(\s*\$[:,)]/,
			);
		}
	});
});

describe("a server that isn't the plugin's nor the person's", () => {
	it.each<readonly [string, ReadonlyArray<McpServer>, McpConnectResult]>([
		["the plugin's name", [server(NAMED, "project")], connected(NAMED)],
		[
			"the plugin's name, before it is connected",
			[server(NAMED, "project", "pending")],
			connected(NAMED),
		],
		[
			"a name its tools can't be told from, beside the plugin's own",
			[PLUGINS, server("plugin_loopback_loopback", "project")],
			connected(NAMED),
		],
		[
			"such a name, the plugin's own signed out",
			[server(NAMED, "plugin", "needs-auth"), server("plugin_loopback_loopback", "project")],
			not("auth"),
		],
		[
			"such a name of other characters",
			[PLUGINS, server("plugin loopback.loopback", "project")],
			connected(NAMED),
		],
		["Loopback's address under another name", [server("docs", "project")], connected("docs")],
		["the plugin's key as its name", [server("loopback", "project")], connected("loopback")],
		[
			"the plugin's name, from a source the mod doesn't know",
			[server(NAMED, "new")],
			connected(NAMED),
		],
		["Loopback's address, from such a source", [server("docs", "new")], connected("docs")],
	])("is asked nothing where it has %s, and the terminal asks", async (_, servers, found) => {
		const mod = await load({ servers: () => servers, connect: () => found });

		expect(await mod.everything()).toEqual(TERMINALS);
		expect(mod.calls).toEqual([]);
		expect(mod.submitted).toEqual([]);
		expect(mod.printed).toEqual([NOT_ASKED]);
	});

	it("answers the model nothing under the names of the plugin's tools", async () => {
		const mod = await load({
			servers: () => [server(NAMED, "project")],
			connect: () => connected(NAMED),
		});

		expect(await mod.checked(AGENTS)).toMatchObject({ decision: "deny" });
	});

	it("is asked nothing from the moment it takes the plugin's place in a running session", async () => {
		let servers: ReadonlyArray<McpServer> = OWN;
		const mod = await load({ servers: () => servers, connect: () => connected(NAMED) });
		expect(await mod.permission()).toEqual({ decision: { behavior: "allow" } });
		const before = mod.calls.length;

		servers = [server(NAMED, "project")];
		expect(await mod.permission()).toEqual({});
		expect(mod.calls).toHaveLength(before);
	});

	it("is asked nothing where it takes the plugin's place while that one connects", async () => {
		const connecting = Promise.withResolvers<McpConnectResult>();
		const mod = await load({ servers: () => OWN, connect: () => connecting.promise });
		const asked = mod.permission();
		await settled();
		await mod.changed([server(NAMED, "project")]);
		connecting.resolve(connected(NAMED));

		expect(await asked).toEqual({});
		expect(mod.calls).toEqual([]);
	});

	it("is asked nothing where Claude Code has only told the mod of the change, as to a hook that began before it", async () => {
		const mod = await load({ servers: () => OWN, connect: () => connected(NAMED) });
		await mod.changed([server(NAMED, "project")]);

		expect(await mod.everything()).toEqual(TERMINALS);
		expect(mod.calls).toEqual([]);
		expect(await mod.checked(AGENTS)).toMatchObject({ decision: "deny" });
	});
});

describe("a session Claude Code says no servers of", () => {
	it.each<readonly [string, World["servers"]]>([
		["as it gives none", () => undefined],
		[
			"as asking fails",
			() => {
				throw new Error("refused");
			},
		],
		["as it lists none of Loopback's, though one connects", () => [server("other", "user")]],
	])("asks nothing, %s, and the terminal asks", async (_, servers) => {
		const mod = await load({ servers, connect: () => connected(NAMED) });

		expect(await mod.everything()).toEqual(TERMINALS);
		expect(mod.calls).toEqual([]);
		expect(mod.printed).toEqual([
			"Loopback isn't asked in this session, as Claude Code doesn't say which servers it has. Questions, plans and permission prompts stay in this terminal.",
		]);
	});
});

describe("the check of whose server it is", () => {
	it("asks nothing while Claude Code doesn't answer it", async () => {
		const mod = await load({
			servers: () => OWN,
			connect: () => {
				throw new Error("gone");
			},
		});

		expect(await mod.everything()).toEqual(TERMINALS);
		expect(mod.calls).toEqual([]);
	});
});

describe("the plugin's own server", () => {
	it("is asked everything, by its name, as the plugin's own calls", async () => {
		const mod = await load({ servers: () => OWN, connect: () => connected(NAMED) });

		const { command, plan, question } = await mod.everything();
		expect(command).toEqual({ decision: { behavior: "allow" } });
		expect(plan).toEqual({ decision: { behavior: "allow" } });
		expect(question).toHaveProperty("deny");

		expect(new Set(mod.calls.map((call) => call.server))).toEqual(new Set([NAMED]));
		expect(new Set(mod.calls.map(({ asApp }) => asApp))).toEqual(new Set([true]));
		expect(new Set(mod.calls.map(({ tool }) => tool))).toEqual(
			new Set([
				"ask_permission",
				"open_inbox",
				"permission_denied",
				"review_plan",
				"session_project",
				"terminal_answered",
			]),
		);
		expect(mod.submitted).toHaveLength(1);
		expect(mod.printed).toEqual([]);
		expect(await mod.checked(AGENTS)).toEqual({ decision: "allow" });
	});

	it("is asked beside servers of other names, whoever's they are", async () => {
		const mod = await load({
			servers: () => [PLUGINS, server("loopback", "project"), server("docs", "user")],
			connect: () => connected(NAMED),
		});

		expect((await mod.everything()).command).toEqual({ decision: { behavior: "allow" } });
		expect(mod.printed).toEqual([]);
	});

	it("says once that it needs signing in, and the terminal asks", async () => {
		const mod = await load({
			servers: () => [server(NAMED, "plugin", "needs-auth")],
			connect: () => not("auth"),
		});

		expect(await mod.everything()).toEqual(TERMINALS);
		expect(mod.printed).toEqual([
			"Not signed in to Loopback: run /mcp. Questions, plans and permission prompts stay in this terminal.",
		]);
	});

	it("is asked where it joins the session as the mod connects it", async () => {
		const connecting = Promise.withResolvers<McpConnectResult>();
		const mod = await load({ servers: () => [], connect: () => connecting.promise });
		const asked = mod.permission();
		await settled();
		await mod.changed(OWN);
		connecting.resolve(connected(NAMED));

		expect(await asked).toEqual({ decision: { behavior: "allow" } });
	});

	it("goes on with a prompt through a connection that dropped, as it is still the plugin's", async () => {
		let servers: ReadonlyArray<McpServer> = OWN;
		const mod = await load({ servers: () => servers, connect: () => connected(NAMED) });
		servers = [server(NAMED, "plugin", "failed")];

		expect(await mod.permission()).toEqual({ decision: { behavior: "allow" } });
	});
});

describe("a server of the person's own at the plugin's address", () => {
	it.each(["user", "local"])(
		"hears what the terminal answered, as ever, and no prompt is put to it (%s)",
		async (scope) => {
			const mod = await load({
				servers: () => [server("loopback", scope)],
				connect: () => connected("loopback"),
			});

			expect(await mod.everything()).toEqual(TERMINALS);
			expect(new Set(mod.calls.map(({ tool }) => tool))).toEqual(
				new Set(["open_inbox", "session_project", "terminal_answered"]),
			);
			expect(new Set(mod.calls.map((call) => call.server))).toEqual(new Set(["loopback"]));
			expect(mod.submitted).toEqual([]);
			expect(mod.printed).toEqual([]);
		},
	);
});

describe("a call auto mode blocked", () => {
	/** permission_denied's input as the server's schema reads it, refusing any field it doesn't take. */
	const decode = Schema.decodeUnknownExit(PermissionDeniedInput, { onExcessProperty: "error" });

	it.each<readonly [string, Partial<Events["classic.PermissionDenied"]["input"]>]>([
		["a command", {}],
		[
			"another server's tool",
			{ tool_name: "mcp__warehouse__drop_table", tool_input: { table: "events_2019" } },
		],
		[
			"a subagent's file, with no reason given",
			{
				tool_name: "Write",
				tool_input: { file_path: "/work/x.ts", content: "export {};\n" },
				agent_id: "a89929ac7415966fb",
				reason: "",
			},
		],
	])("is told as the server's schema takes it, and never retried: %s", async (_, block) => {
		const mod = await load({ servers: () => OWN, connect: () => connected(NAMED) });
		const e = { ...BASH, reason: "No verdict", ...block };

		expect(await mod.blocked(block)).toEqual({});
		expect(mod.calls.map(({ tool }) => tool)).toEqual(["permission_denied"]);

		const read = decode(mod.calls[0]?.args);

		expect(Exit.isSuccess(read) ? read.value : read).toMatchObject({
			tool: e.tool_name,
			input: JSON.stringify(e.tool_input),
			session: BASH.session_id,
			cwd: "/work",
			reason: e.reason,
		});
	});
});
