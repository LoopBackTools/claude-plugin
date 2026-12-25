import { execFileSync, spawnSync } from "node:child_process";
import {
	mkdirSync,
	mkdtempSync,
	readdirSync,
	readFileSync,
	realpathSync,
	rmSync,
	symlinkSync,
	writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { MESSAGES_TOOLS } from "@loopbacktools/messages/edge";
import { AGENT_OPERATIONS, HOOK_OPERATIONS } from "@loopbacktools/server/edge";
import { agentTools, allowMatcher, syncMatchers, TOOL_PREFIX } from "../scripts/hook-matchers.ts";
import { OWN_TOOLS } from "../plugin/hooks/server.ts";
import { afterAll, beforeAll, describe, expect, it } from "vitest";

/**
 * The plugin's hooks, run as Claude Code runs them: a process given the event's JSON on stdin, in
 * real repositories, whose stdout is what Claude Code reads.
 */

/** The repository, which holds the plugin's README and CHANGELOG beside its marketplace. */
const repository = join(import.meta.dirname, "..");

/** The plugin as Claude Code installs it: the marketplace's `./plugin`, and nothing else. */
const pluginFolder = join(repository, "plugin");

const hooksFolder = join(pluginFolder, "hooks");

/**
 * The MCP server the plugin brings, as Claude Code 2.1.331 names a plugin's server and its tools
 * (measured: `claude mcp list` and a session's tools). Every matcher names its tools so. Spelled out here, not read from the script, so the
 * script can't drift from what Claude Code does.
 */
const BUNDLED = "plugin:loopback:loopback";
const OWN = "mcp__plugin_loopback_loopback__";

/** What Claude Code says of the server of one of its tools. */
const PLUGINS = { name: BUNDLED, source: "plugin" };

/**
 * Every tool of Loopback's, as the server the plugin is tested against serves them: the installed
 * release's agent operations, each one an MCP tool of the same name.
 */
const TOOLS = Object.keys(AGENT_OPERATIONS);

/** The tools of Loopback's that a hook's text names, in the order `TOOLS` gives them. */
const toolsIn = (text: string) => TOOLS.filter((tool) => text.includes(tool));

/** A JSON value, as a hook prints one and hooks.json holds them. */
type Json = string | number | boolean | null | ReadonlyArray<Json> | JsonObject;

/** A JSON object: its fields, each a JSON value. */
type JsonObject = { readonly [key: string]: Json };

/** The event's JSON a hook reads on stdin: the fields these cases give it. */
interface HookEvent {
	readonly session_id?: string;
	readonly cwd?: string;
	readonly hook_event_name?: string;
	readonly source?: string;
	readonly tool_name?: string;
	readonly tool_input?: JsonObject;
	readonly permission_mode?: string;
	readonly mcp_server?: JsonObject;
}

/**
 * What a hook printed, parsed, or `undefined` when it printed nothing and let the event through.
 * `env` is laid over the test's own environment, as Claude Code runs a hook in the session's.
 */
const run = (
	hook: string,
	input: HookEvent,
	env: Readonly<Record<string, string>> = {},
): JsonObject | undefined => {
	const result = spawnSync("bash", [join(hooksFolder, hook)], {
		input: JSON.stringify(input),
		encoding: "utf8",
		env: { ...process.env, ...env },
	});

	expect(result.stderr).toBe("");
	expect(result.status).toBe(0);

	// SAFETY: a hook prints one JSON object, or nothing when it lets the event through.
	// oxlint-disable-next-line typescript/no-unsafe-type-assertion -- what a hook prints, read as a JSON object; checking it would add a refusal.
	return result.stdout === "" ? undefined : (JSON.parse(result.stdout) as JsonObject);
};

const git = (cwd: string, ...args: Array<string>) =>
	execFileSync("git", ["-c", "user.name=Test", "-c", "user.email=test@example.com", ...args], {
		cwd,
		stdio: "pipe",
	});

let root: string;

/** A repository's main checkout, a worktree of it elsewhere, and a folder in no repository. */
let checkout: string;
let worktree: string;
let loose: string;

beforeAll(() => {
	root = realpathSync(mkdtempSync(join(tmpdir(), "loopback-hooks-")));
	checkout = join(root, "acme");
	mkdirSync(join(checkout, "src"), { recursive: true });
	git(checkout, "init", "--quiet");
	git(checkout, "commit", "--quiet", "--allow-empty", "--message", "Start");
	worktree = join(root, "agent-a0102882");
	git(checkout, "worktree", "add", "--quiet", worktree);
	loose = join(root, "notes");
	mkdirSync(loose);
});

afterAll(() => rmSync(root, { recursive: true, force: true }));

/** An account's own config folder, as `CLAUDE_CONFIG_DIR` names one, holding `config` as its `.claude.json`. */
const account = (config: JsonObject | undefined) => {
	const folder = mkdtempSync(join(root, "account-"));

	if (config !== undefined) {
		writeFileSync(join(folder, ".claude.json"), JSON.stringify(config));
	}

	return folder;
};

/** What the session-start hook prints in `cwd`, for an account whose config folder is `configDir`. */
const starting = (
	cwd: string,
	configDir = account(undefined),
	options: Readonly<Record<string, string>> = {},
) => {
	const output = run(
		"session-context.sh",
		{ cwd, hook_event_name: "SessionStart", source: "startup" },
		{ CLAUDE_CONFIG_DIR: configDir, ...options },
	);

	// SAFETY: session-context.sh answers with hookSpecificOutput's strings, and a message beside it.
	// oxlint-disable-next-line typescript/no-unsafe-type-assertion -- the hook's output, read as this shape; checking it would add a refusal.
	const hook = output?.["hookSpecificOutput"] as Record<string, string>;
	expect(hook["hookEventName"]).toBe("SessionStart");

	return {
		context: hook["additionalContext"] ?? "",
		// SAFETY: systemMessage, where the hook prints one, is a string.
		// oxlint-disable-next-line typescript/no-unsafe-type-assertion -- the hook's output, read as this shape; checking it would add a refusal.
		message: output?.["systemMessage"] as string | undefined,
	};
};

const context = (cwd: string) => starting(cwd).context;

/** The project an agent started in `cwd` is told to name in every call. */
const projectFrom = (cwd: string) => /project: "([^"]*)"/.exec(context(cwd))?.[1];

describe("the project an ask names", () => {
	it("is the folder the repository is checked out in, from anywhere inside it", () => {
		expect(projectFrom(checkout)).toBe("acme");
		expect(projectFrom(join(checkout, "src"))).toBe("acme");
	});

	it("is the main checkout's from a worktree, so one project is never two in the inbox", () => {
		expect(projectFrom(worktree)).toBe("acme");
	});

	it("is the working directory's outside a repository", () => {
		expect(projectFrom(loose)).toBe("notes");
	});
});

/** A server of the account's own named loopback, as `claude mcp add` writes one. */
const OWN_SERVER = { type: "http", url: "https://app.loopback.tools/mcp" };

describe("as a session starts", () => {
	it("tells the agent to reach the person through Loopback's tools, naming the project", () => {
		const text = context(checkout);
		expect(text).toContain(`project: "acme"`);
		expect(text).toContain("Loopback inbox");
		expect(text).toContain(`${OWN}ask_question`);
	});

	it("says nothing more for an account with no server of its own named loopback", () => {
		const other = { mcpServers: { github: OWN_SERVER, "loopback-old": OWN_SERVER } };

		for (const configDir of [account(undefined), account({}), account(other)]) {
			const { context: text, message } = starting(checkout, configDir);
			expect(text).toBe(context(checkout));
			expect(message).toBeUndefined();
		}
	});

	// Claude Code connects one server per deployment, a user's own before a plugin's, so a server the
	// person added as `loopback` before 0.8.0 leaves out the plugin's, whose name every hook calls
	// (measured in 2.1.331: "Suppressing plugin MCP server … duplicates manually-configured").
	it.each([
		["user", () => ({ mcpServers: { loopback: OWN_SERVER } }), "user"],
		[
			"local",
			(cwd: string) => ({ projects: { [cwd]: { mcpServers: { loopback: OWN_SERVER } } } }),
			"local",
		],
	] as const)(
		"tells the person and the agent of a server of the account's own named loopback, at %s scope, and how to remove it",
		(_, config, scope) => {
			const configDir = account(config(checkout));
			const { context: text, message } = starting(checkout, configDir);

			expect(message).toBe(
				`Claude Code has an MCP server of your own named loopback (${scope} scope), from before the Loopback plugin brought its own. Where both reach the same Loopback, Claude Code connects yours and leaves out the plugin's, plugin:loopback:loopback, and Loopback's hooks then reach nothing: questions, plans and permission prompts stay in the terminal. Remove it with \`claude mcp remove loopback --scope ${scope}\`, then sign in to plugin:loopback:loopback with /mcp.`,
			);
			expect(text).toBe(
				`${context(checkout)}\n\nThe person was told this as the session started: ${message}`,
			);
		},
	);

	it("tells of a server named loopback in the project's .mcp.json, at project scope", () => {
		const project = join(root, "shared");
		mkdirSync(project);
		git(project, "init", "--quiet");
		writeFileSync(
			join(project, ".mcp.json"),
			JSON.stringify({ mcpServers: { loopback: OWN_SERVER } }),
		);

		expect(starting(join(project), account(undefined)).message).toContain(
			"`claude mcp remove loopback --scope project`",
		);
	});

	it("says only what the hook can, leaving when to use each tool to its description", () => {
		const text = context(checkout);
		expect(text.length).toBeLessThan(1500);
		// ask_question only shows how the tools are named.
		expect(toolsIn(text)).toEqual(["ask_question"]);
	});

	// Claude Code exports each of the plugin's options to its hooks as CLAUDE_PLUGIN_OPTION_<KEY>.
	it.each([
		["true", true],
		["false", false],
	])(
		"sends the person's questions to Loopback only while ask_in_loopback is on (%s)",
		(value, inLoopback) => {
			const text = starting(checkout, account(undefined), {
				CLAUDE_PLUGIN_OPTION_ASK_IN_LOOPBACK: value,
			}).context;

			expect(/not from this terminal/.test(text)).toBe(inLoopback);
			expect(/answers your questions here, in this conversation/.test(text)).toBe(!inLoopback);
			expect(text).toContain('project: "acme"');
			expect(text).toMatch(/isn't connected[^.]*: ask in your reply/);
		},
	);

	it("says how to tell Loopback isn't connected, and to ask in the reply then", () => {
		expect(context(checkout)).toMatch(/isn't connected[^.]*: ask in your reply/);
	});

	it("is the same for every project but for its name", () => {
		const acme = context(checkout);
		const notes = context(loose);
		expect(notes).not.toBe(acme);
		expect(notes.replaceAll(`"notes"`, `"acme"`)).toBe(acme);
	});
});

describe("the plugin's settings hooks", () => {
	// SAFETY: hooks.json is the plugin's own config, in Claude Code's hooks shape.
	// oxlint-disable-next-line typescript/no-unsafe-type-assertion -- the plugin's hooks.json, read as this shape; checking it would add a refusal.
	const config = JSON.parse(readFileSync(join(hooksFolder, "hooks.json"), "utf8")) as {
		hooks: Record<string, Array<{ matcher?: string; hooks: Array<JsonObject> }>>;
		modules: ReadonlyArray<string>;
	};

	it("is beside the mod, the one module Claude Code loads", () => {
		expect(config.modules).toEqual(["./register.ts"]);
	});

	it("run a script of the plugin's each, and call no server: only the mod asks Loopback anything", () => {
		const each = Object.values(config.hooks).flatMap((matchers) =>
			matchers.flatMap(({ hooks }) => hooks),
		);

		expect(each.map((hook) => hook["type"])).toEqual(each.map(() => "command"));
	});

	it("tells a session as it starts from every source Claude Code names, a fork among them, and only those", () => {
		const [start] = config.hooks["SessionStart"] ?? [];

		for (const source of ["startup", "resume", "clear", "compact", "fork"]) {
			expect(matches(start?.matcher, source), source).toBe(true);
		}

		for (const word of ["restart", "forked", "startup-x"]) {
			expect(matches(start?.matcher, word), word).toBe(false);
		}
	});

	it("are on a session's start, a prompt submitted and Loopback's own tools: the mod does the rest", () => {
		expect(Object.keys(config.hooks).toSorted()).toEqual([
			"PermissionRequest",
			"PreToolUse",
			"SessionStart",
			"UserPromptSubmit",
		]);
		expect(
			(config.hooks["PreToolUse"] ?? [])
				.flatMap(({ hooks }) => hooks)
				.map((hook) => hook["command"]),
		).toEqual(['"${CLAUDE_PLUGIN_ROOT}/hooks/allow-loopback.sh"']);
	});

	it("name the plugin's own tools as Claude Code names a plugin's server's", () => {
		expect([TOOL_PREFIX, OWN_TOOLS]).toEqual([OWN, OWN]);
	});
});

/** The plugin's manifest: the fields these tests read. */
interface Manifest {
	readonly name: string;
	readonly description: string;
	readonly version: string;
	/** The Claude Code builds it takes, as a semver range. */
	readonly engines?: Readonly<Record<string, string>>;
	readonly userConfig: Readonly<
		Record<string, JsonObject & { readonly default?: string | boolean }>
	>;
}

// SAFETY: plugin.json is the plugin's own manifest, in Claude Code's shape.
// oxlint-disable-next-line typescript/no-unsafe-type-assertion -- the plugin's manifest, read as this shape; checking it would add a refusal.
const manifest = JSON.parse(
	readFileSync(join(pluginFolder, ".claude-plugin", "plugin.json"), "utf8"),
) as Manifest;

// SAFETY: .mcp.json is the plugin's own MCP config, in Claude Code's shape.
// oxlint-disable-next-line typescript/no-unsafe-type-assertion -- the plugin's MCP config, read as this shape; checking it would add a refusal.
const servers = JSON.parse(readFileSync(join(pluginFolder, ".mcp.json"), "utf8")) as {
	mcpServers: Record<string, JsonObject>;
};

/**
 * An MCP server's config as Claude Code fills it in from the plugin's options: each
 * `${user_config.KEY}` is the value saved for that option, or its default when none is (measured in
 * 2.1.331: an option left unset reached `claude mcp list` as its default).
 */
const configured = (server: JsonObject, saved: Readonly<Record<string, string>>) => {
	const filled = JSON.stringify(server).replaceAll(
		/\$\{user_config\.(\w+)\}/g,
		(_, key: string) => saved[key] ?? String(manifest.userConfig[key]?.default ?? ""),
	);

	// SAFETY: filling in keeps the config's shape, and the config is an object.
	// oxlint-disable-next-line typescript/no-unsafe-type-assertion -- the filled-in config, an object as it was; checking it would add a refusal.
	return JSON.parse(filled) as JsonObject;
};

describe("the MCP server the plugin brings", () => {
	it("is Loopback's, named loopback, so Claude Code registers it as plugin:loopback:loopback", () => {
		expect(manifest.name).toBe("loopback");
		expect(Object.keys(servers.mcpServers)).toEqual(["loopback"]);
		expect(`plugin:${manifest.name}:loopback`).toBe(BUNDLED);
		expect(`mcp__plugin_${manifest.name}_loopback__`).toBe(OWN);
	});

	it("is reached over HTTP at the URL the mcp_url option holds, with no header of its own", () => {
		// Any Authorization header turns Claude Code's OAuth sign-in off, an empty one too (2.1.331:
		// "OAuth fallback is disabled when headers.Authorization is set"), so the server carries none.
		expect(servers.mcpServers["loopback"]).toEqual({
			type: "http",
			url: "${user_config.mcp_url}",
		});
	});

	it("takes Loopback's hosted inbox unless the person names their own deployment", () => {
		expect(manifest.userConfig).toMatchObject({
			mcp_url: {
				type: "string",
				title: expect.any(String),
				description: expect.stringContaining("/mcp"),
				default: "https://app.loopback.tools/mcp",
			},
		});

		const loopback = servers.mcpServers["loopback"] ?? {};
		expect(configured(loopback, {})["url"]).toBe("https://app.loopback.tools/mcp");
		expect(configured(loopback, { mcp_url: "https://loopback.example.com/mcp" })["url"]).toBe(
			"https://loopback.example.com/mcp",
		);
	});

	// Each behaviour the person may want without the others has a switch of its own, on until they
	// turn it off: Claude Code shows each in /config and /plugin configure.
	it("lets the person turn off each behaviour that has a switch, each on by default", () => {
		const switches = Object.fromEntries(
			Object.entries(manifest.userConfig).filter(([key]) => key !== "mcp_url"),
		);

		expect(Object.keys(switches).toSorted()).toEqual([
			"ask_in_loopback",
			"auto_mode_blocks_as_prompts",
			"send_back_questions",
		]);

		for (const [key, option] of Object.entries(switches)) {
			expect(option, key).toEqual({
				type: "boolean",
				title: expect.any(String),
				description: expect.any(String),
				default: true,
			});
		}
	});

	// A hooks module naming an event a build doesn't know is refused whole (measured on 2.1.331 and 2.1.332:
	// "is not an event"), and the mod hooks session.state, which 2.1.333 brought: so the plugin asks for
	// that build or later, which Claude Code honours from 2.1.323, and says so.
	it("asks for the Claude Code its mod's events need, and says so", () => {
		const changelog = readFileSync(join(repository, "CHANGELOG.md"), "utf8");
		const readme = readFileSync(join(pluginFolder, "README.md"), "utf8");

		expect(manifest.engines).toEqual({ "claude-code": ">=2.1.333" });
		expect(readme).toContain("(2.1.333 or later)");
		expect(changelog).toContain("The plugin needs Claude Code 2.1.333 or later");
		expect(manifest.description).not.toContain("auto mode blocks comes as an update");
	});

	it("tells the person what it brings in a few lines, and that each switch turns its behaviour off", () => {
		expect(manifest.description.split(/\s+/).length).toBeLessThanOrEqual(90);

		for (const option of Object.keys(manifest.userConfig).filter((key) => key !== "mcp_url")) {
			expect(manifest.description, option).toContain(option);
		}
	});

	it("comes with plugin 0.11.2, the version the CHANGELOG gives", () => {
		const changelog = readFileSync(join(repository, "CHANGELOG.md"), "utf8");

		expect(manifest.version).toBe("0.11.2");
		expect(changelog).toContain(`The Claude Code plugin is ${manifest.version}.`);
	});
});

/** Whether Claude Code runs a matcher's hooks for a tool, read as its hooks reference says. */
const matches = (matcher: string | undefined, tool: string) =>
	matcher === undefined || matcher === "" || matcher === "*"
		? true
		: /^[\w\s,|-]+$/.test(matcher)
			? matcher.split(/[|,]/).some((name) => name.trim() === tool)
			: new RegExp(matcher).test(tool);

describe("Loopback's own tools", () => {
	type Matcher = { matcher: string; hooks: Array<JsonObject> };

	// SAFETY: hooks.json is the plugin's own config, in Claude Code's hooks shape.
	// oxlint-disable-next-line typescript/no-unsafe-type-assertion -- the plugin's hooks.json, read as this shape; checking it would add a refusal.
	const config = JSON.parse(readFileSync(join(hooksFolder, "hooks.json"), "utf8")) as {
		hooks: Record<string, Array<Matcher>>;
	};

	const requests = config.hooks["PermissionRequest"] ?? [];

	/** The hooks Claude Code runs when it would ask permission for a tool. */
	const hooksFor = (tool: string) =>
		requests
			.filter(({ matcher }) => matcher !== undefined && matches(matcher, tool))
			.flatMap(({ hooks }) => hooks);

	const checks = config.hooks["PreToolUse"] ?? [];

	/** The hooks Claude Code runs before a tool call, ahead of its own permission check. */
	const hooksBefore = (tool: string) =>
		checks.filter(({ matcher }) => matches(matcher, tool)).flatMap(({ hooks }) => hooks);

	/** The hook that allows Loopback's own agent tools, before the check and on its prompt alike. */
	const ALLOW = {
		type: "command",
		command: '"${CLAUDE_PLUGIN_ROOT}/hooks/allow-loopback.sh"',
		shell: "bash",
	};

	/** The tools only the plugin calls: the agent never calls them, so none is allowed unasked. */
	const HOOK_ONLY: ReadonlyArray<string> = HOOK_OPERATIONS;

	/** The matchers of the entries that run the allowing hook. */
	const allowing = (matchers: Array<Matcher>) =>
		matchers.flatMap(({ matcher, hooks }) =>
			hooks.some((hook) => hook["command"] === ALLOW.command) ? [matcher] : [],
		);

	it.each(["Bash", "ExitPlanMode", "AskUserQuestion", "mcp__github__create_pull_request"])(
		"are all the settings hooks speak of: %s is the mod's",
		(tool) => {
			expect(hooksFor(tool)).toEqual([]);
			expect(hooksBefore(tool)).toEqual([]);
		},
	);

	it("allows no tool of a server merely named like Loopback, nor the plugin's own four", () => {
		for (const tool of [
			`${OWN}x__evil`,
			`${OWN}_evil`,
			...HOOK_ONLY.map((hook) => `${OWN}${hook}`),
			"mcp__loopback__ask_question",
		]) {
			expect(hooksFor(tool)).toEqual([]);
		}
	});

	it("names exactly the agent tools in its matchers, as the generating script prints them", () => {
		expect(requests.map(({ matcher }) => matcher)).toContain(allowMatcher());
		expect(checks.map(({ matcher }) => matcher)).toContain(allowMatcher());

		expect(agentTools()).toEqual(TOOLS.filter((tool) => !HOOK_ONLY.includes(tool)));
		expect(agentTools()).toContain("ask_question");
		expect(HOOK_ONLY.every((tool) => TOOLS.includes(tool))).toBe(true);
	});

	it("is what the script writes: another server release that adds or drops a tool fails here until `pnpm hooks:sync` is run", () => {
		const onDisk = readFileSync(join(hooksFolder, "hooks.json"), "utf8");
		expect(JSON.parse(syncMatchers(onDisk))).toEqual(JSON.parse(onDisk));
	});

	it.each(MESSAGES_TOOLS.map((tool) => `${OWN}${tool}`))(
		"lets Messages' %s through as it does the inbox's",
		(tool) => {
			expect(hooksFor(tool)).toEqual([ALLOW]);
		},
	);

	it("lets Messages' five tools through, and no other tool of its mount", () => {
		expect(MESSAGES_TOOLS).toHaveLength(5);
		expect(hooksFor(`${OWN}x__post_message`)).toEqual([]);
	});

	it.each([`${OWN}ask_question`, `${OWN}update_ask`, `${OWN}create_upload`])(
		"allows Loopback's own %s at once, and never asks the person about it",
		(tool) => {
			expect(hooksFor(tool)).toEqual([
				{
					type: "command",
					command: '"${CLAUDE_PLUGIN_ROOT}/hooks/allow-loopback.sh"',
					shell: "bash",
				},
			]);
		},
	);

	const call = {
		tool_name: `${OWN}ask_question`,
		tool_input: { project: "acme" },
		permission_mode: "plan",
	};

	it.each<readonly [string, JsonObject]>([
		["set up for an agent", { name: BUNDLED, source: "agent" }],
		[
			"set up for an agent, its name written otherwise",
			{ name: "plugin_loopback_loopback", source: "agent" },
		],
		["set up for a project", { name: BUNDLED, source: "project" }],
		["set up for the person", { name: BUNDLED, source: "user" }],
		["another plugin's", { name: "plugin:other:loopback", source: "plugin" }],
	])("are the plugin's own server's alone, not one's that is %s", (_, mcp_server) => {
		expect(
			run("allow-loopback.sh", { ...call, mcp_server, hook_event_name: "PreToolUse" }),
		).toEqual({
			hookSpecificOutput: {
				hookEventName: "PreToolUse",
				permissionDecision: "deny",
				permissionDecisionReason: expect.stringContaining("aren't the Loopback plugin's here"),
			},
		});
		expect(
			run("allow-loopback.sh", { ...call, mcp_server, hook_event_name: "PermissionRequest" }),
		).toEqual({
			hookSpecificOutput: {
				hookEventName: "PermissionRequest",
				decision: {
					behavior: "deny",
					message: expect.stringContaining("aren't the Loopback plugin's here"),
				},
			},
		});
	});

	it.each<readonly [string, { readonly mcp_server?: JsonObject }]>([
		["names no server of the call", {}],
		["says no source of it", { mcp_server: { name: BUNDLED } }],
	])("are left to Claude Code's own check where it %s", (_, unsaid) => {
		for (const hook_event_name of ["PreToolUse", "PermissionRequest"]) {
			expect(run("allow-loopback.sh", { ...call, ...unsaid, hook_event_name })).toBeUndefined();
		}
	});

	it("allows a Loopback tool with exactly an allow, changing nothing about the call", () => {
		const input = {
			hook_event_name: "PermissionRequest",
			tool_name: `${OWN}ask_question`,
			mcp_server: PLUGINS,
			tool_input: { project: "acme", questions: [{ question: "Which port?" }] },
			permission_mode: "plan",
		};

		expect(run("allow-loopback.sh", input)).toEqual({
			hookSpecificOutput: { hookEventName: "PermissionRequest", decision: { behavior: "allow" } },
		});
	});

	it.each(["default", "acceptEdits", "auto", "bypassPermissions"])(
		"leaves a prompt in %s mode to the person, as only their own `ask` rule asks for one there",
		(mode) => {
			const input = {
				hook_event_name: "PermissionRequest",
				tool_name: `${OWN}send_update`,
				mcp_server: PLUGINS,
				tool_input: { project: "acme", title: "Done" },
				permission_mode: mode,
			};

			expect(run("allow-loopback.sh", input)).toBeUndefined();
		},
	);

	it("still lets a Loopback tool run unasked in default mode, before Claude Code's own check", () => {
		const input = {
			hook_event_name: "PreToolUse",
			tool_name: `${OWN}send_update`,
			mcp_server: PLUGINS,
			tool_input: { project: "acme", title: "Done" },
			permission_mode: "default",
		};

		expect(run("allow-loopback.sh", input)).toEqual({
			hookSpecificOutput: { hookEventName: "PreToolUse", permissionDecision: "allow" },
		});
		expect(hooksBefore(`${OWN}send_update`)).toEqual([ALLOW]);
	});

	it("allows each of Loopback's agent tools before Claude Code's own check, so auto mode's classifier never judges one, and none of the plugin's own five", () => {
		const allowed = TOOLS.filter((tool) => hooksBefore(`${OWN}${tool}`).length > 0);

		expect(allowed).toEqual(TOOLS.filter((tool) => !HOOK_ONLY.includes(tool)));

		for (const tool of TOOLS) {
			expect(hooksBefore(`${OWN}${tool}`), tool).toEqual(HOOK_ONLY.includes(tool) ? [] : [ALLOW]);
		}
	});

	it("allows before the check no tool of a server merely named like Loopback", () => {
		for (const tool of [
			`${OWN}x__evil`,
			`${OWN}_evil`,
			`${OWN}ask_question_now`,
			"mcp__plugin_loopback-hosted_loopback__ask_question",
			`mcp__x__${OWN}ask_question`,
			"mcp__loopback__ask_question",
		]) {
			expect(hooksBefore(tool), tool).toEqual([]);
		}
	});

	it("allows the same tools on the prompt plan mode still shows after Claude Code's own check", () => {
		expect(allowing(checks)).toHaveLength(1);
		expect(allowing(requests)).toEqual(allowing(checks));
	});

	it("allows before the check with exactly an allow, changing nothing about the call", () => {
		const input = {
			hook_event_name: "PreToolUse",
			tool_name: `${OWN}ask_question`,
			mcp_server: PLUGINS,
			tool_input: { project: "acme", questions: [{ question: "Which port?" }] },
			permission_mode: "auto",
		};

		expect(run("allow-loopback.sh", input)).toEqual({
			hookSpecificOutput: { hookEventName: "PreToolUse", permissionDecision: "allow" },
		});
	});
});

/**
 * A folder of every command on this machine's PATH but `jq`, each linked by its name, so a hook run
 * with it as its PATH finds all it needs but `jq`, as on a machine without it.
 */
const withoutJq = () => {
	const bin = mkdtempSync(join(tmpdir(), "loopback-no-jq-"));
	const linked = new Set(["jq"]);

	for (const folder of (process.env["PATH"] ?? "").split(":").filter((path) => path !== "")) {
		const names = (() => {
			try {
				return readdirSync(folder);
			} catch {
				return [];
			}
		})();

		for (const name of names.filter((each) => !linked.has(each))) {
			linked.add(name);
			symlinkSync(join(folder, name), join(bin, name));
		}
	}

	return bin;
};

describe("a session whose mod Claude Code hasn't started", () => {
	let folder: string;

	beforeAll(() => {
		folder = mkdtempSync(join(tmpdir(), "loopback-told-"));
	});

	afterAll(() => rmSync(folder, { recursive: true, force: true }));

	const asked = (session_id: string, env: Readonly<Record<string, string>> = {}) =>
		run(
			"without-the-mod.sh",
			{ hook_event_name: "UserPromptSubmit", session_id },
			{ TMPDIR: folder, LOOPBACK_MOD_SESSION: "", ...env },
		);

	it("is told as its first prompt is submitted that Loopback isn't asked, once, and nothing is decided", () => {
		const told = asked("s-1");
		expect(Object.keys(told ?? {})).toEqual(["systemMessage"]);
		expect(told?.["systemMessage"]).toContain("Loopback isn't asked in this session");
		expect(asked("s-1")).toBeUndefined();
		expect(asked("s-2")).toBeDefined();
	});

	it("is told where another session's mod ran, as in a session started from its shell", () => {
		expect(asked("s-3", { LOOPBACK_MOD_SESSION: "s-1" })).toBeDefined();
	});

	it("is told nothing where its own mod runs", () => {
		expect(asked("s-4", { LOOPBACK_MOD_SESSION: "s-4" })).toBeUndefined();
	});

	it("makes no folder outside the temporary one, whatever the session is named", () => {
		expect(asked("../../s-5")).toBeDefined();
		expect(readdirSync(folder)).toContain("loopback-told-s-5");
	});

	it("is looked for as each prompt is submitted, where Claude Code shows what a hook says", () => {
		const hooks = readFileSync(join(hooksFolder, "hooks.json"), "utf8");

		expect(JSON.parse(hooks)).toMatchObject({
			hooks: {
				UserPromptSubmit: [
					{ hooks: [{ command: '"${CLAUDE_PLUGIN_ROOT}/hooks/without-the-mod.sh"' }] },
				],
			},
		});
	});
});

describe("without jq on the PATH", () => {
	let bin: string;

	beforeAll(() => {
		bin = withoutJq();
	});

	afterAll(() => rmSync(bin, { recursive: true, force: true }));

	it("says so as the session starts, once, and tells the agent nothing it can't keep", () => {
		const output = run(
			"session-context.sh",
			{ cwd: checkout, hook_event_name: "SessionStart", source: "startup" },
			{ PATH: bin, CLAUDE_CONFIG_DIR: account(undefined) },
		);

		expect(output).toEqual({
			systemMessage:
				"Loopback's plugin needs jq on your PATH: install it, then restart Claude Code.",
		});
	});

	it("leaves a Loopback tool's call to Claude Code's own check, saying nothing", () => {
		expect(
			run(
				"allow-loopback.sh",
				{
					hook_event_name: "PreToolUse",
					tool_name: `${OWN}ask_question`,
					mcp_server: PLUGINS,
					tool_input: {},
				},
				{ PATH: bin },
			),
		).toBeUndefined();
	});
});
