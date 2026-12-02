import type {
	EngineInterface,
	McpToolResult,
	PermissionRequestInput,
	PostToolUseInput,
} from "claude-code";
import { fieldsIn, fieldsOf, textOf } from "./json.js";
import type { JsonObject } from "./json.js";

/**
 * The wait for the person on a permission prompt or a plan. Loopback ends each call's wait within 100
 * seconds, saying it is still waiting, and a connection can be cut or go silent, so the call is made
 * again until the person decides or the prompt is behind them. Every call of one prompt carries the
 * same id, which Loopback knows it by: it answers any of them with the one decision, and no other
 * prompt with it.
 */

/** How long a call may go unanswered: past Loopback's own end of a wait, and short of the two minutes after which Claude Code moves a call to the background. */
const SILENT_S = 105;

/** How long to leave a call that failed before it is made again: longer each time it fails again. */
const PAUSE_S = 2;

/** How long the mod waits for the settings hook's call to come to its check, to be held back. */
const ARRIVES_MS = 1000;

/** How long the mod's first call has to fail as missing, once it is made. */
const MISSING_MS = 1000;

/** The longest the settings hook's call is held, short of the ten seconds its check has. */
const HELD_MS = 8000;

/** How long a prompt is waited on in a session with no terminal, where nobody else can end it. */
const UNATTENDED_MS = 3_600_000;

/** A prompt being waited on: whose it is, and what ends the wait once Claude Code is past it. */
export interface Waiting {
	readonly agent: string;
	readonly tool: string;
	/** The tool's input, as its JSON. */
	readonly input: string;
	/** Ends the wait. */
	readonly end: () => void;
	/** The wait's end. */
	readonly over: Promise<"over">;
	/** Says the settings hook's call has come to the mod's check, where it is held. */
	readonly arrive: () => void;
	/** That it has come. */
	readonly arrived: Promise<"arrived">;
	/** Says the mod's first call is made. */
	readonly send: () => void;
	/** That it is. */
	readonly sent: Promise<void>;
	/** Whether it is. */
	isSent: boolean;
	/** Says which of the two asks: the mod, true, or the settings hook, false. The first said stands. */
	readonly settle: (modAsks: boolean) => void;
	/** Which asks, once it is said. */
	readonly modAsks: Promise<boolean>;
	/** Whether the settings hook's call for this prompt has been held back already. */
	isHeld: boolean;
}

/** The prompts being waited on, the oldest first. */
const waits = new Set<Waiting>();

/** Begins the wait on the prompt `e` is for. */
export const beginWait = (e: PermissionRequestInput): Waiting => {
	const over = Promise.withResolvers<"over">();
	const arrived = Promise.withResolvers<"arrived">();
	const sent = Promise.withResolvers<void>();
	const modAsks = Promise.withResolvers<boolean>();

	const wait: Waiting = {
		agent: e.agent_id ?? "",
		tool: e.tool_name,
		input: JSON.stringify(e.tool_input),
		end: () => {
			waits.delete(wait);
			over.resolve("over");
		},
		over: over.promise,
		arrive: () => arrived.resolve("arrived"),
		arrived: arrived.promise,
		send: () => {
			wait.isSent = true;
			sent.resolve();
		},
		sent: sent.promise,
		isSent: false,
		settle: modAsks.resolve,
		modAsks: modAsks.promise,
		isHeld: false,
	};

	waits.add(wait);

	return wait;
};

/** Ends the oldest wait on a tool call that has run or failed: the terminal's prompt on it was answered. */
export const endCall = (e: PostToolUseInput) => {
	const input = JSON.stringify(e.tool_input);

	for (const wait of waits) {
		if (wait.agent === (e.agent_id ?? "") && wait.tool === e.tool_name && wait.input === input) {
			wait.end();

			return;
		}
	}
};

/** Ends the waits of an agent whose calls are all done, or of every agent; those of one tool, if it names one. */
export const endWaits = (agent?: string, tool?: string) => {
	for (const wait of waits) {
		if (
			(agent === undefined || wait.agent === agent) &&
			(tool === undefined || wait.tool === tool)
		) {
			wait.end();
		}
	}
};

/** The wait on the prompt the settings hook's own call, with `input`, is for, which holds none back yet. */
const waitFor = (input: JsonObject): Waiting | undefined => {
	const agent = textOf(input["agent"]) ?? "";

	for (const wait of waits) {
		if (
			!wait.isHeld &&
			wait.agent === agent &&
			(input["plan"] === undefined
				? wait.tool === input["tool"] && wait.input === input["input"]
				: wait.tool === "ExitPlanMode")
		) {
			return wait;
		}
	}

	return undefined;
};

/** Waits on Claude Code's clock, or not at all where it refuses. */
async function waited($: EngineInterface, ms: number): Promise<void> {
	try {
		await $.clock.sleep(ms);
	} catch {
		// What was to come after the wait comes now.
	}
}

/** Says the mod asks, once its first call has been out long enough not to be missing. */
async function settleOnceSent($: EngineInterface, wait: Waiting): Promise<void> {
	await wait.sent;
	await waited($, MISSING_MS);
	wait.settle(true);
}

/** Says the settings hook asks, where the mod's call couldn't be made in time: nothing once it is made. */
async function settleOnceHeldLong($: EngineInterface, wait: Waiting): Promise<void> {
	await waited($, HELD_MS);

	if (!wait.isSent) {
		wait.settle(false);
	}
}

/**
 * Whether the settings hook's own call, with `input`, is to be left out, as the mod asks for the same
 * prompt: exactly one of the two does. The call is held here until it is known which. It is kept where the
 * mod has no such prompt, as once it has stood down, and where no call of the mod's reaches Loopback.
 */
export async function isAsked($: EngineInterface, input: JsonObject): Promise<boolean> {
	const wait = waitFor(input);

	if (wait === undefined) {
		return false;
	}

	wait.isHeld = true;
	wait.arrive();
	void settleOnceSent($, wait);
	void settleOnceHeldLong($, wait);

	return await wait.modAsks;
}

/** The tool a prompt is put to the person with, and its input. */
interface Put {
	readonly tool: string;
	readonly args: JsonObject;
}

/** The tool a prompt is put to the person with, and its input, less the prompt's id. */
const putWith = (e: PermissionRequestInput): Put => {
	const from = { session: e.session_id, agent: e.agent_id ?? "", cwd: e.cwd };

	if (e.tool_name === "ExitPlanMode") {
		const { plan, planFilePath } = fieldsOf(e.tool_input);

		return {
			tool: "review_plan",
			args: { v: 1, plan: textOf(plan) ?? "", planFile: textOf(planFilePath) ?? "", ...from },
		};
	}

	return {
		tool: "ask_permission",
		args: { v: 1, tool: e.tool_name, input: JSON.stringify(e.tool_input), ...from },
	};
};

/** The longest pause, however long Loopback says to wait. */
const LONGEST_PAUSE_S = 60;

/** The pauses after one failure of the server's own, and the next: past them, the mod gives up. */
const DEFECT_PAUSES_S = [2, 4, 8, 16, 32];

/** How much Claude Code's own clock may give to pauses: its time is the hook's own, which has ten seconds. */
const CLOCK_S = 6;

/** The commands that wait, where the machine has them: every one but Windows, then Windows. */
const commandsFor = (seconds: number) => [
	["sleep", String(seconds)],
	["powershell", "-NoProfile", "-Command", `Start-Sleep -Seconds ${seconds}`],
];

/**
 * Pauses before a call is made again, by a command, as its time isn't the hook's own; or, where there is
 * none, by Claude Code's clock, which has given `clocked` seconds so far. The seconds its clock has given
 * since, or `spent` when it has none left to give.
 */
async function paused(
	$: EngineInterface,
	seconds: number,
	clocked: number,
): Promise<number | "spent"> {
	for (const command of commandsFor(seconds)) {
		try {
			// oxlint-disable-next-line no-await-in-loop -- the second is run only where the first can't be.
			const { exitCode } = await $.process.run(command, { timeoutMs: (seconds + 10) * 1000 });

			if (exitCode === 0) {
				return clocked;
			}
		} catch {
			// This machine has no such command.
		}
	}

	if (clocked + seconds > CLOCK_S) {
		return "spent";
	}

	await $.clock.sleep(seconds * 1000);

	return clocked + seconds;
}

/** The pause after the `failures`th failure one after another: twice the one before, a minute at most. */
const pauseAfterFailures = (failures: number) =>
	Math.min(PAUSE_S * 2 ** (failures - 1), LONGEST_PAUSE_S);

/**
 * How long to leave a failed call before it is made again: as long as Loopback says, and longer each time
 * after a dropped connection, or a failure of the server's own. Nothing for a refusal no second call would
 * change, and for a server that has gone on failing.
 */
const pauseAfter = (refusal: JsonObject, failures: number, defects: number): number | undefined => {
	const { code, retryAfter } = refusal;

	if (code === undefined) {
		return pauseAfterFailures(failures);
	}

	if (code === "server.defect") {
		return DEFECT_PAUSES_S[defects - 1];
	}

	// The seconds Loopback gives, as a number; a refusal that gives none is final.
	const seconds = Number(retryAfter ?? Number.NaN);

	return Number.isFinite(seconds)
		? Math.min(Math.max(Math.ceil(seconds), PAUSE_S), LONGEST_PAUSE_S)
		: undefined;
};

/** That a call has gone unanswered too long, by Claude Code's clock: free while a call is out. */
async function silent($: EngineInterface, answered: AbortSignal): Promise<"silent"> {
	try {
		await $.clock.sleep(SILENT_S * 1000, { signal: answered });

		return "silent";
	} catch {
		// Answered, or a clock that won't time it: neither says the call has gone silent.
		return await new Promise(() => {});
	}
}

/** When the wait on a prompt ends by itself: an hour on where there is no terminal, and never at one. */
async function lastUntil($: EngineInterface): Promise<number> {
	const surfaces = await $.session.surfaces();

	return surfaces.length === 0 ? Date.now() + UNATTENDED_MS : Infinity;
}

/** What Claude Code says of a call it has no such tool for: an older server's, which hides it from a mod. */
const MISSING = /no connected MCP tool/;

/** One call's answer: what came back, `missing` when Claude Code has no such tool, or that it was lost. */
async function callOnce(
	$: EngineInterface,
	server: string,
	tool: string,
	args: JsonObject,
): Promise<McpToolResult | "missing" | "lost"> {
	try {
		return await $.mcp.call(server, tool, args);
	} catch (error) {
		return MISSING.test(String(error)) ? "missing" : "lost";
	}
}

/** What a call came back with, as text. */
const textIn = ({ content }: McpToolResult) => content[0]?.text ?? "";

/** The server's name, while it is connected. */
async function connected($: EngineInterface, key: string): Promise<string | undefined> {
	try {
		const found = await $.mcp.connect(key);

		return found.isConnected ? found.server : undefined;
	} catch {
		return undefined;
	}
}

/**
 * What a wait comes to: the person's decision, as Claude Code takes it; `none`, so the terminal's prompt
 * decides, or has; Loopback's refusal of the call, which no second call would change; or `unreached`
 * when no call reached Loopback, so the settings hook's may.
 */
export type Outcome =
	| { readonly decision: JsonObject }
	| { readonly refusal: JsonObject }
	| "none"
	| "unreached";

/**
 * Waits for the person on the prompt `e` is for, as `wait` is ended or they decide. It asks only once the
 * settings hook's call is held back, so one prompt has one asker. It comes to `unreached`, and the settings
 * hook asks, where that call doesn't come to be held, as managed settings own it, and where Loopback isn't
 * connected or has no such tool for a mod.
 */
export async function decisionOn(
	$: EngineInterface,
	key: string,
	e: PermissionRequestInput,
	wait: Waiting,
): Promise<Outcome> {
	const { tool, args } = putWith(e);
	const prompt = { ...args, promptId: crypto.randomUUID() };
	let server: string | undefined;
	let reached = false;
	let clocked = 0;
	let failures = 0;
	let defects = 0;

	try {
		const first = await Promise.race([
			wait.over,
			wait.arrived,
			waited($, ARRIVES_MS).then(() => "unheld" as const),
		]);

		if (first === "over") {
			return "none";
		}

		if (first === "unheld") {
			return "unreached";
		}

		const until = await lastUntil($);

		for (;;) {
			// Looked up until it is found, and then only called: the call connects a server that has dropped,
			// where looking it up says it hasn't.
			// oxlint-disable-next-line no-await-in-loop -- each call is made once the one before it is over.
			server ??= await connected($, key);

			if (server !== undefined && !reached) {
				// The settings hook's call was held as long as it can be, so it asks.
				// oxlint-disable-next-line no-await-in-loop -- said at once where it is said at all.
				if (!(await Promise.race([wait.modAsks, Promise.resolve(true)]))) {
					return "unreached";
				}

				wait.send();
			}

			const answered = new AbortController();
			const began = Date.now();

			if (began >= until) {
				return "none";
			}

			const answer =
				server === undefined
					? "missing"
					: // oxlint-disable-next-line no-await-in-loop -- each call is made once the one before it is over.
						await Promise.race([
							wait.over,
							callOnce($, server, tool, prompt),
							silent($, answered.signal),
						]);

			answered.abort();

			if (answer === "missing" && !reached) {
				return "unreached";
			}

			reached = true;
			wait.settle(true);

			if (answer === "over") {
				return "none";
			}

			if (answer === "silent") {
				continue;
			}

			const isLost = answer === "lost" || answer === "missing";
			const said = isLost ? {} : fieldsIn(textIn(answer));
			let seconds: number | undefined;

			if (isLost || answer.isError) {
				failures += 1;
				defects += said["code"] === "server.defect" ? 1 : 0;
				seconds = pauseAfter(said, failures, defects);

				if (seconds === undefined) {
					return { refusal: said };
				}
			} else if (said["waiting"] === true) {
				failures = 0;
				defects = 0;

				// Loopback ends a wait after a while; one it ends at once is left a moment, so none is made in a rush.
				if (Date.now() - began > PAUSE_S * 1000) {
					continue;
				}

				seconds = PAUSE_S;
			} else {
				const { decision } = fieldsOf(said["hookSpecificOutput"]);

				return decision === undefined ? "none" : { decision: fieldsOf(decision) };
			}

			// oxlint-disable-next-line no-await-in-loop -- each call is made once the one before it is over.
			const given = await Promise.race([wait.over, paused($, seconds, clocked)]);

			if (given === "over" || given === "spent") {
				return "none";
			}

			clocked = given;
		}
	} finally {
		// Nothing once the mod asks; where it never did, the settings hook does.
		wait.settle(false);
		wait.end();
	}
}
