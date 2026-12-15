import {
	PermissionInput,
	PlanReviewInput,
	TerminalAnsweredInput,
} from "@loopbacktools/contract/schema";
import { Exit, Schema } from "effect";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { JsonObject } from "../plugin/hooks/json.ts";
import { register } from "../plugin/hooks/register.ts";
import { endWaits } from "../plugin/hooks/waiting.ts";
import { claudeCode } from "./engine.ts";
import type {
	EngineInterface,
	Events,
	McpConnectResult,
	McpToolResult,
	EventResult,
	PermissionRequestHookInput,
	TurnCompleteInput,
} from "./claude-code.d.ts";

/**
 * The mod's wait for the person on a permission prompt and a plan: one prompt, however often its call is
 * made again, through a connection that is cut or goes silent.
 */

const CONNECTED: McpConnectResult = { isConnected: true, server: "plugin:loopback:loopback" };

const ALLOW = { behavior: "allow" };

const says = (text: string, isError = false): McpToolResult => ({
	content: [{ type: "text", text }],
	isError,
});

const decided = (decision: JsonObject) =>
	says(JSON.stringify({ hookSpecificOutput: { hookEventName: "PermissionRequest", decision } }));

const WAITING = says('{"v":1,"waiting":true}');

const DROPPED = says(
	'MCP server "plugin:loopback:loopback" never answered tool "ask_permission".',
	true,
);

/** Loopback's refusal of a call for now, saying when to make it again. */
const later = (retryAfter: number) =>
	says(JSON.stringify({ v: 1, code: "core.retry_later", message: "Busy.", retryAfter }), true);

const BASH: PermissionRequestHookInput = {
	tool_name: "Bash",
	tool_input: { command: "pnpm test", description: "Run the tests" },
	session_id: "4e67e9aa-2f9c-4756-bf7a-65d45b36923e",
	cwd: "/work",
};

const PLAN: PermissionRequestHookInput = {
	...BASH,
	tool_name: "ExitPlanMode",
	tool_input: { plan: "# Plan", planFilePath: "/plans/a.md" },
};

/** Once everything started has got as far as it can, the short waits run out among it. */
const settled = () =>
	new Promise<void>((resolve) => {
		setTimeout(resolve, 60);
	});

/** Where the mod runs, where not at a terminal of the person's own. */
interface World {
	/** What the session draws on. */
	readonly surfaces?: ReadonlyArray<string>;
	/** What the command that pauses exits with. */
	readonly exitCode?: number;
	/** Whether Claude Code's clock refuses its long waits, or every wait. */
	readonly clockFails?: boolean | "always";
	/** Whether the settings hook's call passes the mod's check, as its calls do unless managed settings own it. */
	readonly hold?: "held" | "unheld";
	/** How Loopback answers what the terminal answered, by the call's input. */
	readonly terminal?: (args: JsonObject) => Promise<McpToolResult>;
}

/** The mod over a Loopback that answers its waiting calls with `answers`, one by one, the last for good. */
const load = (
	answers: ReadonlyArray<() => Promise<McpToolResult>>,
	connect: () => Promise<McpConnectResult> = () => Promise.resolve(CONNECTED),
	commands: ReadonlyArray<string> = ["sleep"],
	{
		surfaces = ["terminal"],
		exitCode = 0,
		clockFails = false,
		hold = "held",
		terminal = () => Promise.resolve(says('{"v":1,"refused":null}')),
	}: World = {},
) => {
	const calls: Array<{ readonly tool: string; readonly args: JsonObject }> = [];

	/** The input of each terminal_answered call. */
	const told: Array<JsonObject> = [];

	const printed: Array<string> = [];

	/** The longest holds of the settings hook's call, each run out by its call. */
	const holds: Array<() => void> = [];

	const sleeps: Array<{
		readonly seconds: number;
		readonly by: string;
		readonly wake: () => void;
	}> = [];

	const $: EngineInterface = {
		clock: {
			sleep: (ms, options) =>
				new Promise((wake, fail) => {
					if (clockFails === "always") {
						fail(new Error("refused"));

						return;
					}

					// The short waits for the settings hook's call run out by themselves, a little later.
					if (ms <= 1000) {
						setTimeout(wake, 20);

						return;
					}

					// The longest the settings hook's call is held, which runs out where a test says.
					if (ms === 8000) {
						holds.push(() => wake());

						return;
					}

					if (clockFails) {
						fail(new Error("refused"));

						return;
					}

					options?.signal?.addEventListener("abort", () => fail(new Error("aborted")));
					sleeps.push({ seconds: ms / 1000, by: "clock", wake });
				}),
		},
		mcp: {
			connect,
			call: (_, tool, args = {}) => {
				if (tool === "terminal_answered") {
					told.push(args);

					return terminal(args);
				}

				if (tool !== "ask_permission" && tool !== "review_plan") {
					return Promise.resolve(says(""));
				}

				calls.push({ tool, args });
				const answer = answers[Math.min(calls.length, answers.length) - 1];

				return answer === undefined ? Promise.reject(new Error("no answer")) : answer();
			},
		},
		process: {
			run: ([command = "", ...args]) => {
				if (command === "git") {
					return Promise.resolve({ exitCode: 1, stdout: "", stderr: "" });
				}

				if (!commands.includes(command)) {
					return Promise.reject(new Error("ENOENT"));
				}

				return new Promise((resolve) => {
					sleeps.push({
						seconds: Number(args.join(" ").match(/\d+/)?.[0]),
						by: command,
						wake: () => resolve({ exitCode, stdout: "", stderr: "" }),
					});
				});
			},
		},
		prompt: { submit: () => Promise.resolve({}) },
		session: {
			id: () => Promise.resolve(BASH.session_id),
			surfaces: () => Promise.resolve(surfaces),
			root: () => Promise.resolve("/work"),
			cwd: () => Promise.resolve("/work"),
		},
		ui: { log: (text) => void printed.push(text) },
	};

	const claude = claudeCode();

	register(claude.on, {});

	/** Passes `e`, raised by `plugin`, through the hooks on `event` for `tool`, to `core`. */
	const fire = <Event extends keyof Events>(
		event: Event,
		e: Events[Event]["input"],
		core: () => Promise<Events[Event]["result"]>,
		tool = "",
		plugin = "engine",
	) => claude.fire($, event, e, core, tool, plugin);

	let beneath = 0;
	let hookAsked = 0;

	/** The settings hook's own call for `e`, as hooks.json fills it in: asked unless the mod's check refuses it. */
	const settingsHook = async (e: PermissionRequestHookInput) => {
		const plan = e.tool_name === "ExitPlanMode";
		const from = { v: 1, session: e.session_id, agent: e.agent_id ?? "", cwd: e.cwd };

		const verdict = await fire(
			"tool.check",
			{
				tool: `mcp__plugin_loopback_loopback__${plan ? "review_plan" : "ask_permission"}`,
				input: plan
					? { ...from, plan: "# Plan", planFile: "/plans/a.md" }
					: { ...from, tool: e.tool_name, input: JSON.stringify(e.tool_input) },
			},
			() => Promise.resolve({ decision: "allow" }),
			`mcp__plugin_loopback_loopback__${plan ? "review_plan" : "ask_permission"}`,
			"hook:PermissionRequest",
		);

		hookAsked += verdict.decision === "allow" ? 1 : 0;
	};

	return {
		calls,
		sleeps,
		holds,
		printed,
		/** The input of each terminal_answered call of `event`. */
		told: (event: string) => told.filter((args) => args["event"] === event),
		/** Claude Code saying what it is doing: waiting on the person, and on what, or not. */
		state: (
			status: "busy" | "waiting" | "idle",
			waitingFor?: "permission prompt" | "dialog open",
		) =>
			fire("session.state", waitingFor === undefined ? { status } : { status, waitingFor }, () =>
				Promise.resolve({ status }),
			),
		settingsHook,
		beneath: () => beneath,
		/** How often the settings hook asked Loopback. */
		hookAsked: () => hookAsked,
		/** Claude Code about to ask the person, the other hooks beneath giving `core`. */
		ask: (
			e: PermissionRequestHookInput = BASH,
			core:
				| EventResult<"classic.PermissionRequest">
				| Promise<EventResult<"classic.PermissionRequest">> = {},
		) =>
			fire("classic.PermissionRequest", e, async () => {
				beneath += 1;

				if (hold === "held") {
					await settingsHook(e);
				} else {
					hookAsked += 1;
				}

				return await core;
			}),
		batch: (agent_id?: string) =>
			fire("classic.PostToolBatch", agent_id === undefined ? {} : { agent_id }, () =>
				Promise.resolve({}),
			),
		planCalled: (agentId?: string) => {
			const call = { tool: "ExitPlanMode" };

			return fire(
				"tool.call",
				agentId === undefined ? call : { ...call, agentId },
				() => Promise.resolve({ isError: true }),
				"ExitPlanMode",
			);
		},
		ended: () => fire("session.end", { reason: "clear" }, () => Promise.resolve({})),
		ran: (e: PermissionRequestHookInput = BASH) =>
			fire("classic.PostToolUse", e, () => Promise.resolve({})),
		failed: (e: PermissionRequestHookInput = BASH) =>
			fire("classic.PostToolUseFailure", e, () => Promise.resolve({})),
		turn: (agentId?: string) => {
			const turn: TurnCompleteInput = { answer: "Done.", reason: "answer" };

			return fire("turn.complete", agentId === undefined ? turn : { ...turn, agentId }, () =>
				Promise.resolve({}),
			);
		},
		checked: (tool: string, plugin: string, input: JsonObject = {}) =>
			fire(
				"tool.check",
				{ tool, input },
				() => Promise.resolve({ decision: "allow" }),
				tool,
				plugin,
			),
	};
};

const never = () => new Promise<McpToolResult>(() => {});

// A wait a test leaves on is the mod's until it is ended.
afterEach(() => {
	endWaits();
});

describe("the mod's wait on a permission prompt", () => {
	it("gives Claude Code the person's decision, the settings hook never asking too", async () => {
		const mod = load([() => Promise.resolve(decided(ALLOW))]);

		expect(await mod.ask()).toEqual({ decision: ALLOW });
		expect(mod.beneath()).toBe(1);
		expect(mod.calls).toEqual([
			{
				tool: "ask_permission",
				args: {
					v: 1,
					tool: "Bash",
					input: '{"command":"pnpm test","description":"Run the tests"}',
					session: BASH.session_id,
					agent: "",
					cwd: "/work",
					promptId: expect.stringMatching(/^[0-9a-f-]{36}$/),
				},
			},
		]);
	});

	it("calls again with the same id after a wait that ran out, then a cut, until the decision", async () => {
		const mod = load([
			() => Promise.resolve(WAITING),
			() => Promise.resolve(DROPPED),
			() => Promise.resolve(decided(ALLOW)),
		]);

		const asked = mod.ask();
		await settled();
		mod.sleeps.findLast(({ by }) => by === "sleep")?.wake();
		await settled();
		mod.sleeps.findLast(({ by }) => by === "sleep")?.wake();

		expect(await asked).toEqual({ decision: ALLOW });
		expect(mod.calls).toHaveLength(3);
		expect(new Set(mod.calls.map(({ args }) => args["promptId"])).size).toBe(1);
	});

	it("calls again with the same id when a connection has gone silent, before Claude Code moves the call on", async () => {
		const mod = load([never, () => Promise.resolve(decided(ALLOW))]);

		const asked = mod.ask();
		await settled();
		const silence = mod.sleeps.find(({ seconds }) => seconds > 100 && seconds < 120);
		expect(silence?.by).toBe("clock");
		silence?.wake();

		expect(await asked).toEqual({ decision: ALLOW });
		expect(mod.calls[1]?.args["promptId"]).toBe(mod.calls[0]?.args["promptId"]);
	});

	it.each(["request.invalid", "plugin.version_unsupported", "server.not_configured"])(
		"stops at a refusal, %s, leaving it to the terminal, with one line printed",
		async (code) => {
			const refusal = { v: 1, code, message: "Refused.", retryAfter: null, next: null };
			const mod = load([() => Promise.resolve(says(JSON.stringify(refusal), true))]);

			expect(await mod.ask()).toEqual({});
			expect(await mod.ask()).toEqual({});
			expect(mod.calls).toHaveLength(2);
			// The opening call's own waits are no pause of the wait on the person.
			expect(mod.sleeps.filter(({ by, seconds }) => by === "sleep" && seconds < 60)).toEqual([]);
			expect(mod.beneath()).toBe(2);
			expect(mod.printed).toHaveLength(1);
		},
	);

	it("calls again after a refusal that says when to", async () => {
		const busy = { v: 1, code: "core.retry_later", message: "Busy.", retryAfter: 1, next: null };

		const mod = load([
			() => Promise.resolve(says(JSON.stringify(busy), true)),
			() => Promise.resolve(decided(ALLOW)),
		]);

		const asked = mod.ask();
		await settled();
		mod.sleeps.findLast(({ seconds }) => seconds < 60)?.wake();

		expect(await asked).toEqual({ decision: ALLOW });
		expect(mod.printed).toEqual([]);
	});

	it("waits as long as a refusal says to before it calls again, a minute at most", async () => {
		const mod = load([
			() => Promise.resolve(later(7)),
			() => Promise.resolve(later(600)),
			() => Promise.resolve(decided(ALLOW)),
		]);

		const asked = mod.ask();
		await settled();
		mod.sleeps.at(-1)?.wake();
		await settled();
		mod.sleeps.at(-1)?.wake();

		expect(await asked).toEqual({ decision: ALLOW });
		expect(mod.sleeps.filter(({ by }) => by === "sleep").map(({ seconds }) => seconds)).toEqual([
			7, 60,
		]);
	});

	it("calls again after the server's own failure, waiting longer each time, then leaves it to the terminal", async () => {
		const defect = says(
			JSON.stringify({ v: 1, code: "server.defect", message: "It broke.", retryAfter: null }),
			true,
		);

		const mod = load([() => Promise.resolve(defect)]);
		const asked = mod.ask();

		for (let turn = 0; turn < 8; turn += 1) {
			// oxlint-disable-next-line no-await-in-loop -- each pause starts once the one before it ends.
			await settled();
			mod.sleeps.at(-1)?.wake();
		}

		expect(await asked).toEqual({});
		expect(mod.sleeps.filter(({ by }) => by === "sleep").map(({ seconds }) => seconds)).toEqual([
			2, 4, 8, 16, 32,
		]);
		expect(mod.calls).toHaveLength(6);
		expect(new Set(mod.calls.map(({ args }) => args["promptId"])).size).toBe(1);
		expect(mod.printed).toHaveLength(1);
		expect(mod.beneath()).toBe(1);
	});

	it("counts the server's failures afresh once it has answered", async () => {
		const defect = says(
			JSON.stringify({ v: 1, code: "server.defect", message: "It broke." }),
			true,
		);

		const mod = load([
			() => Promise.resolve(defect),
			() => Promise.resolve(WAITING),
			() => Promise.resolve(defect),
			() => Promise.resolve(decided(ALLOW)),
		]);

		const asked = mod.ask();

		for (let turn = 0; turn < 4; turn += 1) {
			// oxlint-disable-next-line no-await-in-loop -- as above.
			await settled();
			mod.sleeps.findLast(({ by }) => by === "sleep")?.wake();
		}

		expect(await asked).toEqual({ decision: ALLOW });
		expect(mod.sleeps.filter(({ by }) => by === "sleep").map(({ seconds }) => seconds)).toEqual([
			2, 2, 2,
		]);
	});

	it("calls again after an outage Claude Code still says it isn't connected for, as the call is what connects it", async () => {
		let looked = 0;

		const mod = load(
			[() => Promise.resolve(DROPPED), () => Promise.resolve(decided(ALLOW))],
			() => {
				looked += 1;

				// The first is the call that opens the session's prompts, the second the prompt's own.
				return Promise.resolve(
					looked <= 2 ? CONNECTED : { isConnected: false, reason: "failed", message: "" },
				);
			},
		);

		const asked = mod.ask();
		await settled();
		mod.sleeps.findLast(({ by }) => by === "sleep")?.wake();
		await settled();

		expect(mod.calls).toHaveLength(2);
		expect(await asked).toEqual({ decision: ALLOW });
	});

	it("gives each prompt an id of its own, two at once and the same command later", async () => {
		const mod = load([() => Promise.resolve(decided(ALLOW))]);
		await Promise.all([mod.ask(), mod.ask()]);
		await mod.ask();

		expect(new Set(mod.calls.map(({ args }) => args["promptId"])).size).toBe(3);
	});

	it("decides nothing on an answer of nothing, the settings hook never asking too", async () => {
		const mod = load([() => Promise.resolve(says(""))]);

		expect(await mod.ask()).toEqual({});
		expect(mod.beneath()).toBe(1);
		expect(mod.calls).toHaveLength(1);
	});

	it.each([
		[
			"isn't connected",
			() => Promise.resolve({ isConnected: false, reason: "failed", message: "" } as const),
		],
		["can't be looked up", () => Promise.reject(new Error("gone"))],
	])("is the settings hook's when Loopback %s", async (_, connect) => {
		const mod = load([never], connect);

		expect(await mod.ask(BASH, { decision: { behavior: "deny" } })).toEqual({
			decision: { behavior: "deny" },
		});
		expect(mod.beneath()).toBe(1);
		expect(mod.calls).toEqual([]);
	});

	it("is the settings hook's when the mod can't call the tool, as with an older server, which hides it", async () => {
		const mod = load([() => Promise.reject(new Error('no connected MCP tool "ask_permission"'))]);

		await mod.ask();
		expect(mod.beneath()).toBe(1);
	});

	it("is never handed to the settings hook once a call may have reached Loopback", async () => {
		const mod = load([
			() => Promise.resolve(DROPPED),
			() => Promise.reject(new Error("not connected")),
			() => Promise.resolve(decided(ALLOW)),
		]);

		const asked = mod.ask();
		await settled();
		mod.sleeps.findLast(({ seconds }) => seconds < 60)?.wake();
		await settled();
		mod.sleeps.findLast(({ seconds }) => seconds < 60)?.wake();

		expect(await asked).toEqual({ decision: ALLOW });
		expect(mod.beneath()).toBe(1);
	});

	it.each([
		["sleep", ["sleep", "powershell"]],
		["powershell", ["powershell"]],
		["clock", []],
	])(
		"pauses after a failed call by %s, where the commands there are are %j",
		async (by, commands) => {
			const mod = load(
				[() => Promise.resolve(DROPPED), () => Promise.resolve(decided(ALLOW))],
				undefined,
				commands,
			);

			const asked = mod.ask();
			await settled();
			const paused = mod.sleeps.findLast(({ seconds }) => seconds < 60);
			expect(paused?.by).toBe(by);
			paused?.wake();

			expect(await asked).toEqual({ decision: ALLOW });
			expect(mod.beneath()).toBe(1);
		},
	);

	it("leaves it to the terminal, and never to the settings hook, once it can pause no more", async () => {
		const mod = load([() => Promise.resolve(DROPPED)], undefined, []);
		const asked = mod.ask();

		// The opening call's own waits (three seconds, and ten) are no pause of the wait on the person.
		const pauses = () =>
			mod.sleeps.filter(({ seconds }) => seconds < 7 && Math.ceil(seconds) !== 3);

		for (let turn = 0; turn < 12; turn += 1) {
			// oxlint-disable-next-line no-await-in-loop -- each pause starts once the one before it ends.
			await settled();
			pauses().at(-1)?.wake();
		}

		expect(await asked).toEqual({});
		expect(mod.beneath()).toBe(1);
		expect(pauses().reduce((sum, { seconds }) => sum + seconds, 0)).toBeLessThan(10);
	});

	it.each([
		["ran", (mod: ReturnType<typeof load>) => mod.ran()],
		["failed", (mod: ReturnType<typeof load>) => mod.failed()],
		["was refused, its turn over", (mod: ReturnType<typeof load>) => mod.turn()],
	])("ends once the call %s, with no call after it", async (_, end) => {
		const mod = load([never]);
		const asked = mod.ask();
		await settled();
		await end(mod);

		expect(await asked).toEqual({});
		expect(mod.calls).toHaveLength(1);
		expect(mod.beneath()).toBe(1);
	});

	it("goes on through another call's end, and another agent's turn's", async () => {
		const mod = load([never]);
		let ended = false;
		void mod.ask().then(() => {
			ended = true;
		});
		await settled();
		await mod.ran({ ...BASH, tool_input: { command: "ls" } });
		await mod.turn("agent-2");
		await settled();

		expect(ended).toBe(false);
	});

	it("leaves a question of Claude Code's own, and Loopback's agent tools, to the hooks beneath", async () => {
		const mod = load([never]);

		await mod.ask({ ...BASH, tool_name: "AskUserQuestion" });
		await mod.ask({ ...BASH, tool_name: "mcp__plugin_loopback_loopback__ask_question" });

		expect(mod.calls).toEqual([]);
		expect(mod.beneath()).toBe(2);
	});
});

describe("the mod's wait on a plan", () => {
	it("puts the plan to the person as review_plan does, with an id, and gives their decision whole", async () => {
		const decision = { behavior: "allow", updatedInput: { plan: "# Plan 2" } };
		const mod = load([() => Promise.resolve(WAITING), () => Promise.resolve(decided(decision))]);

		const asked = mod.ask(PLAN);
		await settled();
		mod.sleeps.findLast(({ by }) => by === "sleep")?.wake();

		expect(await asked).toEqual({ decision });
		expect(mod.calls[0]).toEqual({
			tool: "review_plan",
			args: {
				v: 1,
				plan: "# Plan",
				planFile: "/plans/a.md",
				session: BASH.session_id,
				agent: "",
				cwd: "/work",
				promptId: expect.stringMatching(/^[0-9a-f-]{36}$/),
			},
		});
		expect(mod.calls[1]).toEqual(mod.calls[0]);
	});
});

describe("the hooks beneath the mod's", () => {
	const DENY = { behavior: "deny", message: "Not here." };

	it("refuse the call where one of them does, whatever the person answers in Loopback", async () => {
		const first = load([never]);
		expect(await first.ask(BASH, { decision: DENY })).toEqual({ decision: DENY });

		// One still deciding when the person's Allow comes is waited for, and its refusal stands.
		const slow = Promise.withResolvers<EventResult<"classic.PermissionRequest">>();
		const second = load([() => Promise.resolve(decided(ALLOW))]);
		const asked = second.ask(BASH, slow.promise);
		await settled();
		slow.resolve({ decision: DENY });
		expect(await asked).toEqual({ decision: DENY });
	});

	it("allow the call where one of them does, ending the mod's wait", async () => {
		const mod = load([never, never]);

		expect(await mod.ask(BASH, { decision: ALLOW })).toEqual({ decision: ALLOW });
		await settled();
		expect(mod.calls).toHaveLength(1);
	});

	it("stand where the person gives no decision in Loopback", async () => {
		const mod = load([() => Promise.resolve(says(""))]);

		expect(await mod.ask(BASH, { decision: DENY })).toEqual({ decision: DENY });
	});

	it("leave out the plugin's own settings hook while the mod asks, for that call alone", async () => {
		const mod = load([never]);
		void mod.ask();
		await settled();
		expect(mod.hookAsked()).toBe(0);
		expect(mod.calls).toHaveLength(1);

		await mod.settingsHook({ ...BASH, tool_input: { command: "ls" } });
		await mod.settingsHook({ ...BASH, agent_id: "agent-2" });
		expect(mod.hookAsked()).toBe(2);
	});

	it("leave out the settings hook of a plan while the mod puts it", async () => {
		const mod = load([never]);
		void mod.ask(PLAN);
		await settled();

		expect(mod.hookAsked()).toBe(0);
		expect(mod.calls).toHaveLength(1);
	});

	it.each([
		["once the mod's call is sent, and the mod asks alone", true, 0, 1],
		["before the mod's call is sent, and the settings hook asks alone", false, 1, 0],
	])("are asked once where the longest hold runs out %s", async (_, isSent, hookAsked, calls) => {
		const looked = Promise.withResolvers<McpConnectResult>();
		const mod = load([never], () => looked.promise);
		void mod.ask();

		await vi.waitFor(() => {
			expect(mod.holds).toHaveLength(1);
		});

		if (isSent) {
			looked.resolve(CONNECTED);

			await vi.waitUntil(() => mod.calls.length === 1, { interval: 1 });
		}

		mod.holds[0]?.();
		await settled();
		looked.resolve(CONNECTED);
		await settled();

		expect(mod.hookAsked()).toBe(hookAsked);
		expect(mod.calls).toHaveLength(calls);
	});

	it("are asked once where Claude Code's clock refuses every wait", async () => {
		const mod = load([never], undefined, undefined, { clockFails: "always" });
		void mod.ask();
		await settled();

		expect(mod.hookAsked() + mod.calls.length).toBe(1);
	});

	it.each(["late", "at once"])(
		"keep the plugin's own settings hook where no call of the mod's reaches Loopback, said %s",
		async (when) => {
			const missing = Promise.withResolvers<McpToolResult>();
			const mod = load([() => missing.promise]);
			const asked = mod.ask();

			if (when === "at once") {
				await Promise.resolve();
			}

			missing.reject(new Error('no connected MCP tool "ask_permission" on a server named "x"'));

			expect(await asked).toEqual({});
			expect(mod.hookAsked()).toBe(1);
		},
	);

	it("leave the asking to the settings hook alone where the mod can't hold it back, as managed settings own it", async () => {
		const mod = load([never], undefined, undefined, { hold: "unheld" });

		expect(await mod.ask(BASH, { decision: ALLOW })).toEqual({ decision: ALLOW });
		expect(mod.hookAsked()).toBe(1);
		expect(mod.calls).toEqual([]);
	});

	it("leave the asking to a settings hook whose call comes after the mod has stood down", async () => {
		const answered = Promise.withResolvers<EventResult<"classic.PermissionRequest">>();
		const mod = load([never], undefined, undefined, { hold: "unheld" });
		const asked = mod.ask(BASH, answered.promise);
		await settled();
		await mod.settingsHook(BASH);

		expect(mod.hookAsked()).toBe(2);
		expect(mod.calls).toEqual([]);
		answered.resolve({});
		expect(await asked).toEqual({});
	});

	it("keep the plugin's own settings hook where Loopback isn't found connected in time, the mod not asking after", async () => {
		const looked = Promise.withResolvers<McpConnectResult>();
		const mod = load([never], () => looked.promise);
		const asked = mod.ask();
		await settled();
		looked.resolve({ isConnected: false, reason: "failed", message: "" });

		expect(await asked).toEqual({});
		expect(mod.hookAsked()).toBe(1);
		expect(mod.calls).toEqual([]);
	});

	it.each([
		[
			"their allow keeps what another rewrote and added",
			{ behavior: "allow" },
			{
				decision: {
					behavior: "allow",
					updatedInput: { command: "pnpm test --dry-run" },
					updatedPermissions: [{ type: "addRules" }],
				},
				stopReason: "Noted.",
			},
			{
				decision: {
					behavior: "allow",
					updatedInput: { command: "pnpm test --dry-run" },
					updatedPermissions: [{ type: "addRules" }],
				},
				stopReason: "Noted.",
			},
		],
		[
			"their deny beats another's allow",
			{ behavior: "deny", message: "No." },
			{ decision: { behavior: "allow" } },
			{ decision: { behavior: "deny", message: "No." } },
		],
		[
			"another's deny beats their allow",
			{ behavior: "allow" },
			{ decision: { behavior: "deny", message: "Not here." }, stopReason: "Why." },
			{ decision: { behavior: "deny", message: "Not here." }, stopReason: "Why." },
		],
		[
			"another's refusal is the one given, where both refuse",
			{ behavior: "deny", message: "No." },
			{ decision: { behavior: "deny", message: "Not here." } },
			{ decision: { behavior: "deny", message: "Not here." } },
		],
		[
			"another's rewrite stands, where both rewrite",
			{ behavior: "allow", updatedInput: { command: "theirs" } },
			{ decision: { behavior: "allow", updatedInput: { command: "another's" } } },
			{ decision: { behavior: "allow", updatedInput: { command: "another's" } } },
		],
		[
			"what another says with no decision is kept",
			{ behavior: "allow" },
			{ stopReason: "Noted." },
			{ decision: { behavior: "allow" }, stopReason: "Noted." },
		],
		[
			"rules from both are added",
			{ behavior: "allow", updatedPermissions: [{ type: "setMode" }] },
			{ decision: { behavior: "allow", updatedPermissions: [{ type: "addRules" }] } },
			{
				decision: {
					behavior: "allow",
					updatedPermissions: [{ type: "setMode" }, { type: "addRules" }],
				},
			},
		],
	])("merge with the person's answer: %s", async (_, theirs, other, merged) => {
		const slow = Promise.withResolvers<EventResult<"classic.PermissionRequest">>();
		const mod = load([() => Promise.resolve(decided(theirs))]);
		const asked = mod.ask(BASH, slow.promise);
		await settled();
		slow.resolve(other);

		expect(await asked).toEqual(merged);
	});

	it("merge with the person's approval of a plan: the plan they approved stands, notes from review and all", async () => {
		const theirs = {
			behavior: "allow",
			updatedInput: {
				plan: "# Plan\n\n## Notes from review\n\nKeep it small.",
				planFilePath: "/plans/a.md",
			},
		};

		const slow = Promise.withResolvers<EventResult<"classic.PermissionRequest">>();
		const mod = load([() => Promise.resolve(decided(theirs))]);
		const asked = mod.ask(PLAN, slow.promise);
		await settled();
		slow.resolve({ decision: { behavior: "allow", updatedInput: { plan: "# Another's" } } });

		expect(await asked).toEqual({ decision: theirs });
	});

	it.each([{ preventContinuation: true, stopReason: "Stop." }, { block: "No." }])(
		"end the mod's wait where one says %j, which stands as it is",
		async (says_) => {
			const mod = load([never]);

			expect(await mod.ask(BASH, says_)).toEqual(says_);
		},
	);
});

describe("a session with no terminal", () => {
	const HOUR_MS = 3_600_000;

	it.each([
		["is waited on for an hour, and no longer", [], true],
		["is waited on without end at a terminal", ["terminal"], false],
	])("%s", async (_, surfaces, ends) => {
		const now = vi.spyOn(Date, "now");
		const began = Date.now();
		const mod = load([() => Promise.resolve(WAITING)], undefined, undefined, { surfaces });
		let ended = false;

		void mod.ask().then(() => {
			ended = true;
		});

		await settled();
		now.mockReturnValue(began + HOUR_MS - 10_000);
		mod.sleeps.findLast(({ by }) => by === "sleep")?.wake();
		await settled();
		expect(ended).toBe(false);

		now.mockReturnValue(began + HOUR_MS + 1000);
		mod.sleeps.findLast(({ by }) => by === "sleep")?.wake();
		await settled();
		expect(ended).toBe(ends);
		now.mockRestore();
	});
});

describe("a prompt answered in the terminal", () => {
	it("ends the wait once the agent's calls are all done, a refused one among them", async () => {
		const mod = load([never]);
		const asked = mod.ask();
		await settled();
		await mod.batch();

		expect(await asked).toEqual({});
		expect(mod.calls).toHaveLength(1);
	});

	it("ends the wait on a helper agent's alone, when its calls are done", async () => {
		const mod = load([never]);
		let mainEnded = false;

		void mod.ask().then(() => {
			mainEnded = true;
		});

		const helper = mod.ask({ ...BASH, agent_id: "agent-2" });
		await settled();
		await mod.batch("agent-2");

		expect(await helper).toEqual({});
		expect(mainEnded).toBe(false);
	});

	it("ends a plan's wait once ExitPlanMode is done, whatever became of it, before another plan's begins", async () => {
		const mod = load([never]);
		const first = mod.ask(PLAN);
		await settled();
		await mod.planCalled();
		expect(await first).toEqual({});

		void mod.ask({ ...PLAN, tool_input: { plan: "# Plan 2", planFilePath: "/plans/a.md" } });
		await settled();
		expect(mod.calls.map(({ args }) => args["plan"])).toEqual(["# Plan", "# Plan 2"]);
	});

	it("ends the wait with the session", async () => {
		const mod = load([never]);
		const asked = mod.ask();
		await settled();
		await mod.ended();

		expect(await asked).toEqual({});
	});

	it("ends one wait, not both, where two calls are the same and one has run", async () => {
		const mod = load([never]);
		const ended: Array<number> = [];

		for (const nth of [1, 2]) {
			void mod.ask().then(() => ended.push(nth));
		}

		await settled();
		await mod.ran();
		await settled();

		expect(ended).toEqual([1]);
	});
});

describe("a call that comes back other than answered", () => {
	it("is never handed to the settings hook where it was interrupted, as it may have reached Loopback", async () => {
		const mod = load([
			() => Promise.reject(new Error("The tool call was interrupted before a result")),
		]);

		void mod.ask();
		await settled();

		expect(mod.hookAsked()).toBe(0);
	});

	it("is left to itself, and not made again at once, where Claude Code's clock refuses to time it", async () => {
		const mod = load([never], undefined, undefined, { clockFails: true });
		void mod.ask();
		await settled();

		expect(mod.calls).toHaveLength(1);
	});

	it("is left as long by the next way there is, where the command that pauses fails", async () => {
		const mod = load([() => Promise.resolve(DROPPED)], undefined, ["sleep", "powershell"], {
			exitCode: 1,
		});

		void mod.ask();
		await settled();
		mod.sleeps.findLast(({ by }) => by === "sleep")?.wake();
		await settled();
		expect(mod.sleeps.at(-1)?.by).toBe("powershell");
		mod.sleeps.at(-1)?.wake();
		await settled();
		expect(mod.sleeps.at(-1)?.by).toBe("clock");
		expect(mod.calls).toHaveLength(1);
	});

	it("pauses before the next call where Loopback says at once that it is waiting", async () => {
		const mod = load([() => Promise.resolve(WAITING), never]);
		void mod.ask();
		await settled();
		expect(mod.calls).toHaveLength(1);
		mod.sleeps.findLast(({ by }) => by === "sleep")?.wake();
		await settled();
		expect(mod.calls).toHaveLength(2);
	});

	it("is left longer each time it fails one after another, a minute at most", async () => {
		const mod = load([() => Promise.resolve(DROPPED)]);
		void mod.ask();

		for (let turn = 0; turn < 7; turn += 1) {
			// oxlint-disable-next-line no-await-in-loop -- each pause starts once the one before it ends.
			await settled();
			mod.sleeps.findLast(({ by }) => by === "sleep")?.wake();
		}

		await settled();
		expect(
			mod.sleeps
				.filter(({ by }) => by === "sleep")
				.map(({ seconds }) => seconds)
				.slice(0, 7),
		).toEqual([2, 4, 8, 16, 32, 60, 60]);
	});

	it("counts the server's own failures through a drop between them", async () => {
		const defect = says(
			JSON.stringify({ v: 1, code: "server.defect", message: "It broke." }),
			true,
		);

		const mod = load(
			Array.from(
				{ length: 12 },
				(_, nth) => () => Promise.resolve(nth % 2 === 0 ? defect : DROPPED),
			),
		);

		const asked = mod.ask();

		for (let turn = 0; turn < 14; turn += 1) {
			// oxlint-disable-next-line no-await-in-loop -- as above.
			await settled();
			mod.sleeps.findLast(({ by }) => by === "sleep")?.wake();
		}

		expect(await asked).toEqual({});
		expect(mod.printed).toHaveLength(1);
	});
});

/** Whether the server's schemas take the mod's input, field for field. */
const decodePermission = Schema.decodeUnknownExit(PermissionInput, { onExcessProperty: "error" });
const decodePlan = Schema.decodeUnknownExit(PlanReviewInput, { onExcessProperty: "error" });

/** Whether the server's schema takes what the mod tells it of a prompt the terminal answered. */
const decodeAnswered = Schema.decodeUnknownExit(TerminalAnsweredInput, {
	onExcessProperty: "error",
});

describe("what the mod sends as it waits", () => {
	it.each([
		["a permission prompt", BASH, (args: JsonObject) => Exit.isSuccess(decodePermission(args))],
		["a plan", PLAN, (args: JsonObject) => Exit.isSuccess(decodePlan(args))],
	])("fits the server's schema for %s, its id among it", async (_, prompt, fits) => {
		const mod = load([() => Promise.resolve(decided(ALLOW))]);
		await mod.ask(prompt);
		const args = mod.calls[0]?.args ?? {};

		expect(fits(args)).toBe(true);
		expect(fits({ ...args, promptId: "short" })).toBe(false);
	});

	it.each([
		["the session's", BASH],
		["a subagent's", { ...BASH, agent_id: "a1" }],
	])(
		"fits the server's schema for terminal_answered when the terminal answers %s prompt",
		async (_, prompt) => {
			const mod = load([never]);
			const asked = mod.ask(prompt);
			await settled();
			await mod.state("waiting", "permission prompt");
			await mod.state("busy");
			await asked;
			const sent = mod.told("prompt");

			expect(sent).toHaveLength(1);
			expect(Exit.isSuccess(decodeAnswered(sent[0])), JSON.stringify(sent)).toBe(true);
			expect(Exit.isSuccess(decodeAnswered({ ...sent[0], promptId: "short" }))).toBe(false);
		},
	);
});

describe("the tools the mod waits with", () => {
	it.each(["ask_permission", "review_plan"])(
		"%s is refused to the model, and to no one else",
		async (name) => {
			const mod = load([never]);
			const tool = `mcp__plugin_loopback_loopback__${name}`;

			expect(await mod.checked(tool, "engine")).toMatchObject({ decision: "deny" });
			expect(await mod.checked(tool, "loopback")).toEqual({ decision: "allow" });
			expect(await mod.checked(tool, "hook:PermissionRequest")).toEqual({ decision: "allow" });
		},
	);

	it("are refused to the model under any name the person gave a server of Loopback's, the plugin's other two by their fields", async () => {
		const mod = load([never]);

		expect(
			await mod.checked("mcp__inbox__terminal_answered", "engine", { event: "turn", session: "s" }),
		).toMatchObject({ decision: "deny" });
		expect(
			await mod.checked("mcp__inbox__session_project", "engine", { session: "s", project: "acme" }),
		).toMatchObject({ decision: "deny" });
		expect(await mod.checked("mcp__other__terminal_answered", "engine", { text: "Hi." })).toEqual({
			decision: "allow",
		});
	});

	it("are refused to the model under any name the person gave a server of Loopback's", async () => {
		const mod = load([never]);
		const call = { session: "s", cwd: "/work", tool: "Bash", input: "{}" };

		expect(await mod.checked("mcp__loopback__ask_permission", "engine")).toMatchObject({
			decision: "deny",
		});
		expect(await mod.checked("mcp__loopback__ask_permission", "engine", call)).toMatchObject({
			decision: "deny",
		});
		expect(
			await mod.checked("mcp__inbox__review_plan", "engine", {
				session: "s",
				cwd: "/work",
				plan: "p",
			}),
		).toMatchObject({ decision: "deny" });
		expect(
			await mod.checked("mcp__other__ask_permission", "engine", { question: "May I?" }),
		).toEqual({
			decision: "allow",
		});
	});

	it.each(["terminal_answered", "session_project"])(
		"%s is refused to the model too, and not to the mod",
		async (name) => {
			const mod = load([never]);

			for (const server of ["plugin_loopback_loopback", "loopback"]) {
				// oxlint-disable-next-line no-await-in-loop -- one call at a time.
				expect(await mod.checked(`mcp__${server}__${name}`, "engine")).toMatchObject({
					decision: "deny",
				});
			}

			expect(await mod.checked(`mcp__plugin_loopback_loopback__${name}`, "loopback")).toEqual({
				decision: "allow",
			});
		},
	);

	it("are refused to the model where the check itself fails, and the settings hook's call is let through", async () => {
		const mod = load([never]);

		const broken = {
			get session(): string {
				throw new Error("broken");
			},
			cwd: "/work",
		};

		const tool = "mcp__plugin_loopback_loopback__ask_permission";

		expect(await mod.checked("mcp__inbox__ask_permission", "engine", broken)).toMatchObject({
			decision: "deny",
		});
		expect(
			await mod.checked(tool, "hook:PermissionRequest", {
				get agent(): string {
					throw new Error("broken");
				},
			}),
		).toEqual({
			decision: "allow",
		});
	});

	it("leaves the model Loopback's other tools", async () => {
		const mod = load([never]);

		expect(await mod.checked("mcp__plugin_loopback_loopback__ask_question", "engine")).toEqual({
			decision: "allow",
		});
	});
});

/** Loopback's answer to terminal_answered while it takes new asks. */
const TAKEN = says('{"v":1,"refused":null}');

/** What a server before revision 5 answers a close of one prompt: a call it can't read. */
const UNREAD = says(
	JSON.stringify({
		v: 1,
		code: "request.invalid",
		message: "Input validation error: Invalid arguments for tool terminal_answered: event",
		retryAfter: null,
	}),
	true,
);

/** A call of another command than BASH's, as another prompt's. */
const BUILD: PermissionRequestHookInput = { ...BASH, tool_input: { command: "pnpm build" } };

/** Whether `promise` has settled yet, once everything started has got as far as it can. */
const hasSettled = async (promise: Promise<unknown>) => {
	let done = false;

	void promise.then(
		() => {
			done = true;
		},
		() => {
			done = true;
		},
	);

	await settled();

	return done;
};

describe("a permission prompt answered in the terminal", () => {
	it("ends the wait as soon as the terminal is answered, not once the call has run, and closes its ask in Loopback", async () => {
		const mod = load([never]);
		const asked = mod.ask();
		await settled();
		expect(mod.calls).toHaveLength(1);

		await mod.state("waiting", "permission prompt");
		expect(await hasSettled(asked)).toBe(false);
		await mod.state("busy");
		expect(await asked).toEqual({});
		expect(mod.told("prompt")).toEqual([
			{
				v: 1,
				session: BASH.session_id,
				event: "prompt",
				agent: "",
				promptId: mod.calls[0]?.args["promptId"],
			},
		]);
		expect(mod.printed).toEqual([]);
	});

	it("closes a subagent's prompt as that subagent's", async () => {
		const mod = load([never]);
		const asked = mod.ask({ ...BASH, agent_id: "a1" });
		await settled();
		await mod.state("waiting", "permission prompt");
		await mod.state("idle");
		await asked;
		expect(mod.told("prompt")).toMatchObject([{ agent: "a1" }]);
	});

	it("leaves a wait begun since Claude Code last said it waited, as it may not have shown that prompt yet", async () => {
		const mod = load([never]);
		const first = mod.ask();
		await settled();
		await mod.state("waiting", "permission prompt");
		const second = mod.ask(BUILD);
		await settled();
		await mod.state("busy");

		await first;
		expect(await hasSettled(second)).toBe(false);
		expect(mod.told("prompt")).toHaveLength(1);
		await mod.ran(BUILD);
		await second;
	});

	it.each<readonly [string, ReadonlyArray<readonly ["busy" | "waiting" | "idle", "dialog open"?]>]>(
		[
			["it never said it waited", [["busy"], ["idle"]]],
			["it waited on something else", [["waiting", "dialog open"], ["busy"]]],
		],
	)("leaves the wait where %s on a permission prompt", async (_, states) => {
		const mod = load([never]);
		const asked = mod.ask();
		await settled();

		for (const [status, waitingFor] of states) {
			// oxlint-disable-next-line no-await-in-loop -- Claude Code says one state after another.
			await mod.state(status, waitingFor);
		}

		expect(await hasSettled(asked)).toBe(false);
		expect(mod.told("prompt")).toEqual([]);
		await mod.ran();
		await asked;
	});

	it("closes nothing where no call of the mod's put it to Loopback, and the settings hook asks it neither", async () => {
		const mod = load([never], () => new Promise<McpConnectResult>(() => {}));
		const asked = mod.ask();
		await settled();
		expect(mod.calls).toEqual([]);

		await mod.state("waiting", "permission prompt");
		await mod.state("busy");
		await asked;
		expect(mod.told("prompt")).toEqual([]);
		expect(mod.hookAsked()).toBe(0);
	});

	it("puts a plan answered in the terminal to no such close: ExitPlanMode closes its review", async () => {
		const mod = load([never]);
		const asked = mod.ask(PLAN);
		await settled();
		await mod.state("waiting", "permission prompt");
		await mod.state("busy");
		await asked;
		expect(mod.told("prompt")).toEqual([]);
	});

	it("closes no more prompts, printing nothing, once a server before revision 5 refuses it as a call it can't read", async () => {
		const mod = load([never], undefined, undefined, {
			terminal: (args) => Promise.resolve(args["event"] === "prompt" ? UNREAD : TAKEN),
		});

		for (const e of [BASH, BUILD]) {
			const asked = mod.ask(e);
			// oxlint-disable-next-line no-await-in-loop -- one prompt after another, as Claude Code shows them.
			await settled();
			// oxlint-disable-next-line no-await-in-loop -- one prompt after another, as Claude Code shows them.
			await mod.state("waiting", "permission prompt");
			// oxlint-disable-next-line no-await-in-loop -- one prompt after another, as Claude Code shows them.
			await mod.state("busy");
			// oxlint-disable-next-line no-await-in-loop -- one prompt after another, as Claude Code shows them.
			await asked;
		}

		expect(mod.told("prompt")).toHaveLength(1);
		expect(mod.printed).toEqual([]);
	});

	it("goes on closing prompts, printing nothing, where a close fails otherwise", async () => {
		const mod = load([never], undefined, undefined, {
			terminal: (args) =>
				args["event"] === "prompt" ? Promise.reject(new Error("gone")) : Promise.resolve(TAKEN),
		});

		for (const e of [BASH, BUILD]) {
			const asked = mod.ask(e);
			// oxlint-disable-next-line no-await-in-loop -- one prompt after another, as Claude Code shows them.
			await settled();
			// oxlint-disable-next-line no-await-in-loop -- one prompt after another, as Claude Code shows them.
			await mod.state("waiting", "permission prompt");
			// oxlint-disable-next-line no-await-in-loop -- one prompt after another, as Claude Code shows them.
			await mod.state("busy");
			// oxlint-disable-next-line no-await-in-loop -- one prompt after another, as Claude Code shows them.
			await asked;
		}

		expect(mod.told("prompt")).toHaveLength(2);
		expect(mod.printed).toEqual([]);
	});
});

describe("a prompt in the turn after one that ended", () => {
	it("is put to Loopback once Loopback has heard that turn's end, which would close it otherwise", async () => {
		const heard = Promise.withResolvers<McpToolResult>();
		const mod = load([never], undefined, undefined, { terminal: () => heard.promise });
		const ended = mod.turn();
		void mod.ask();
		await settled();
		expect(mod.calls).toEqual([]);

		heard.resolve(TAKEN);
		await ended;
		await settled();
		expect(mod.calls).toHaveLength(1);
	});

	it("is put to Loopback three seconds after that turn ended at most, where Loopback hasn't heard it", async () => {
		const mod = load([never], undefined, undefined, { terminal: never });
		void mod.turn();
		void mod.ask();
		await settled();
		expect(mod.calls).toEqual([]);

		const held = mod.sleeps.filter(({ by, seconds }) => by === "clock" && seconds < 10);
		expect(held.map(({ seconds }) => Math.ceil(seconds))).toEqual([3]);
		held[0]?.wake();
		await settled();
		expect(mod.calls).toHaveLength(1);
	});

	it("is put to Loopback at once where Loopback didn't answer the last call that told it a turn ended", async () => {
		const mod = load([never], undefined, undefined, { terminal: never });
		const first = mod.turn();
		await settled();
		mod.sleeps.find(({ seconds }) => seconds === 10)?.wake();
		await first;

		void mod.turn();
		void mod.ask();
		await settled();
		expect(mod.calls).toHaveLength(1);
	});

	it("waits for its own agent's last turn alone", async () => {
		const mod = load([never], undefined, undefined, {
			terminal: (args) => (args["event"] === "subagent_turn" ? never() : Promise.resolve(TAKEN)),
		});

		await mod.turn();
		void mod.turn("a1");
		void mod.ask();
		void mod.ask({ ...BUILD, agent_id: "a1" });
		await settled();
		expect(mod.calls.map(({ args }) => args["agent"])).toEqual([""]);
	});

	it("holds the settings hook's call too, where it asks in the mod's place", async () => {
		const heard = Promise.withResolvers<McpToolResult>();

		const mod = load([never], undefined, undefined, {
			hold: "unheld",
			terminal: () => heard.promise,
		});

		void mod.turn();
		// The settings hook's call didn't reach the mod's check in time, so the mod stood down.
		await mod.ask();
		const before = mod.hookAsked();

		const late = mod.settingsHook(BASH);
		await settled();
		expect(mod.hookAsked()).toBe(before);

		heard.resolve(TAKEN);
		await late;
		expect(mod.hookAsked()).toBe(before + 1);
		expect(mod.calls).toEqual([]);
	});
});

describe("the first prompt of a mod's life", () => {
	it("tells Loopback first that no earlier turn of the session is running, as a killed process left its prompts open", async () => {
		const mod = load([never]);
		void mod.ask();
		await settled();
		expect(mod.told("turn")).toEqual([{ v: 1, event: "turn", session: BASH.session_id }]);
		expect(mod.calls).toHaveLength(1);
	});

	it("tells it once, as the next prompt's end is told by its turn's", async () => {
		const mod = load([never]);
		void mod.ask();
		await settled();
		void mod.ask();
		await settled();
		expect(mod.told("turn")).toHaveLength(1);
	});

	it("tells it for the main agent's scope alone: a subagent's first prompt tells nothing, and can't close another agent's", async () => {
		const mod = load([never]);
		void mod.ask({ ...BASH, agent_id: "a1" });
		await settled();
		expect(mod.told("turn")).toEqual([]);
		expect(mod.told("subagent_turn")).toEqual([]);
	});

	it("tells it again in the next session", async () => {
		const mod = load([never]);
		void mod.ask();
		await settled();
		await mod.ended();
		void mod.ask();
		await settled();
		expect(mod.told("turn")).toHaveLength(2);
	});
});
