import type {
	Caught,
	EngineInterface,
	EventResult,
	HookFailure,
	On,
	PermissionRequestHookInput,
} from "claude-code";
import { asks } from "./asking.js";
import { fieldsIn, fieldsOf, textOf } from "./json.js";
import type { Json, JsonObject } from "./json.js";
import { AS_APP, mayBeOwn, OWN_TOOLS, reach, serversChanged } from "./server.js";
import type { Unreached } from "./server.js";
import { beginWait, decisionOn, endCall, endShownWaits, endWaits, showWaits } from "./waiting.js";

/**
 * The plugin's mod: what Claude Code does that the settings hooks beside it can't follow. It turns
 * Claude Code's own question to Loopback's ask_question, puts a call auto mode's classifier would
 * block to the person as a permission prompt, tells Loopback the session's project and what the
 * terminal answered, and sends back a turn that ends by asking the person in the conversation, but
 * not one they typed at the terminal, where they are. It waits for the person on a plan or a permission
 * prompt, through a dropped connection (waiting.ts), as Claude Code shows its own prompt beside it. It
 * calls Loopback by the plugin's own server or the person's, and no other of its name (server.ts). It decides nothing for the person, and prints one line, once, for each reason Loopback can't take a call. The person can turn off the
 * question's turn, the send-back and the classifier's prompt each on its own (`Switches`).
 */

/** The version of the plugin's calls. */
const VERSION = 1;

/** How long a call that holds nothing up may go without an answer. */
const CALL_MS = 10_000;

/** How long a question waits to hear that Loopback takes asks. */
const CHECK_MS = 3000;

/** How long a permission prompt waits for Loopback to hear the session's project. */
const NAMING_MS = 3000;

/**
 * How long after an agent's turn ended a prompt of its next turn waits for Loopback to hear that end: as
 * long as Claude Code holds a turn's first request for its start's hooks.
 */
const HEARD_MS = 3000;

/** How long after a prompt's first call its close waits, so it reaches Loopback after that call. */
const SENT_MS = 1000;

/** Why Loopback can't take a call: the cause, which is said once, and the line that says it. */
interface Unable {
	readonly cause: string;
	/** Nothing where there is nothing to tell them. */
	readonly line?: string;
}

/** What Loopback answered a call with, and whether by the plugin's own server, or why it couldn't take it. */
type Answer = { readonly text: string; readonly own: boolean } | { readonly unable: Unable };

/** What goes without Loopback. */
const STAYS = "Questions, plans and permission prompts stay in this terminal.";

const NOT_SIGNED_IN = "Not signed in to Loopback: run /mcp.";

const NOT_CONNECTED = "Not connected to Loopback: run /mcp to see why.";

const NO_ANSWER: Unable = { cause: "no-answer", line: `Loopback didn't answer. ${STAYS}` };

const NOT_TAKEN: Unable = {
	cause: "not-taken",
	line: `Loopback couldn't take the plugin's call. If it goes on, update the Loopback server. ${STAYS}`,
};

/** Why Loopback isn't asked, by why its server isn't called. */
const unreachedBy = (reason: Unreached): Unable => {
	const cause = `connect.${reason}`;

	switch (reason) {
		case "auth":
			return { cause, line: `${NOT_SIGNED_IN} ${STAYS}` };
		case "missing":
			return NOT_TAKEN;
		case "other":
			return {
				cause,
				line: `Loopback isn't asked in this project, as something else here uses its name or its address. ${STAYS}`,
			};
		case "persons":
			// They have Loopback, as they added it themselves: the terminal asks there, as ever.
			return { cause };
		case "unknown":
			return {
				cause,
				line: `Loopback isn't asked in this session, as Claude Code doesn't say which servers it has. ${STAYS}`,
			};
		default:
			return { cause, line: `${NOT_CONNECTED} ${STAYS}` };
	}
};

/** What is said where a hook of the plugin's fails, and Claude Code goes on as it does without the plugin. */
const failedWith = ({ kind, message }: HookFailure): Unable => {
	const why =
		kind === "timeout"
			? "it took too long"
			: (message?.split("\n")[0]?.slice(0, 120) ?? "an error");

	return {
		cause: "hook-failed",
		line: `The Loopback plugin failed (${why}), and Claude Code went on without it. If it happens again, update the plugin.`,
	};
};

/** What the agent is told when its question is turned to Loopback. */
const REDIRECT =
	"Ask this with Loopback's ask_question instead: it takes the same questions. Name the same project as in your other calls.";

/** What the agent is told when its turn asked the person in the conversation. */
const SENT_BACK =
	"You ended your turn asking the person something in this conversation, but they answer from their Loopback inbox, not this terminal. Put that question to them with Loopback's ask_question tool, with any choices you offered as its options, or use its request_review tool if you are asking them to look at something, or its request_action tool if you need them to do something. Name the same project as in your other calls.";

/**
 * The person's switches for the plugin, its `userConfig` (plugin.json), as Claude Code hands them to
 * the mod with their defaults filled in. Each is on unless the person turned it off.
 */
interface Switches {
	/** Turn Claude Code's own question prompt to Loopback. */
	readonly askInLoopback: boolean;
	/** Send back a turn that ends by asking the person in the conversation. */
	readonly sendBackQuestions: boolean;
	/** Put a call auto mode's classifier would block to the person as a permission prompt. */
	readonly autoModeBlocksAsPrompts: boolean;
}

/** Whether the person left the switch `key` on: anything but an explicit `false` is on. */
const switchedOn = (options: JsonObject, key: string) => options[key] !== false;

/** What the mod keeps of the session it runs in. */
interface Session {
	/** The causes said. */
	readonly said: Set<string>;
	/** Whether a question has been put to the person in the main agent's turn. */
	asked: boolean;
	/** The agents whose turn has had a question turned to Loopback, by id, empty for the main one. */
	readonly redirected: Set<string>;
	/** Whether the main agent's turn is one the mod sent back. */
	sentBack: boolean;
	/** Whether the person is typing at the terminal: theirs is the prompt the main agent's turn follows. */
	typed: boolean;
	/** Loopback being told the project of the session's root, by that root, until it has heard it. */
	naming: { readonly root: string; readonly told: Promise<boolean> } | undefined;
	/**
	 * The end of each agent's last turn, by its id, empty for the main one: when it ended, and Loopback
	 * hearing it, which a prompt of that agent's next turn waits for (`endHeard`).
	 */
	readonly ends: Map<string, { readonly at: number; readonly heard: Promise<boolean> }>;
	/** Whether Loopback answered the last call that told it what the terminal answered. */
	reachable: boolean;
	/**
	 * Whether Loopback has been told that no earlier turn of the main agent's is running, before the first
	 * prompt this mod put to it: a process Claude Code killed left its prompts open under the same session.
	 */
	opened: boolean;
	/** Whether Loopback closes one prompt's ask as the terminal answers it: a server before it refuses that. */
	closesPrompts: boolean;
}

/**
 * Why Loopback refused a call, by its code. What isn't a refusal as this version of the plugin reads
 * one, such as an older server's or a dropped connection's, has words no one reads here.
 */
const refusedBy = (refusal: JsonObject): Unable => {
	const code = textOf(refusal["code"]);
	const message = textOf(refusal["message"]);

	if (code === undefined || message === undefined) {
		return NOT_TAKEN;
	}

	if (code === "plugin.version_unsupported") {
		return {
			cause: code,
			line: `This plugin is older than the Loopback server takes: update the plugin. ${STAYS}`,
		};
	}

	// A plan's refusal says what to do about it, such as where to subscribe: its own words alone.
	return { cause: code, line: code.startsWith("plan.") ? message : `${message} ${STAYS}` };
};

/** Prints why Loopback can't take a call, the first time in the session. */
const say = ($: EngineInterface, { said }: Session, { cause, line }: Unable) => {
	if (line !== undefined && !said.has(cause)) {
		said.add(cause);
		$.ui.log(line);
	}
};

/**
 * What a hook that fails comes to, as its `.catch` says. Each of the plugin's hooks at an event whose answer
 * could refuse what was asked only adds to what Claude Code does, so where one fails Claude Code goes on as
 * it would without the plugin: what the hook's call of `next` settled to stands, nothing beneath running
 * again, or, where it made none, what is beneath runs, once. None refuses in its place, and the person is
 * told once in the session. The guard on the plugin's own tools has a `.catch` of its own.
 */
const withoutThePlugin = async <Input, Result>(
	$: EngineInterface,
	session: Session,
	e: Input,
	next: ((e: Input) => Promise<Result>) & Caught,
): Promise<Result> => {
	say($, session, failedWith(next.error));

	return await next(e);
};

/** Calls one of Loopback's tools, by the plugin's own server alone where `ownOnly`, for as long as that takes. It never throws. */
const ask = async (
	$: EngineInterface,
	tool: string,
	args: JsonObject,
	ownOnly = false,
): Promise<Answer> => {
	try {
		const found = await reach($);

		if ("unreached" in found) {
			return { unable: unreachedBy(found.unreached) };
		}

		if (ownOnly && !found.own) {
			return { unable: unreachedBy("persons") };
		}

		const result = await $.mcp.call(found.server, tool, args, AS_APP);
		const text = result.content[0]?.text ?? "";

		return result.isError ? { unable: refusedBy(fieldsIn(text)) } : { text, own: found.own };
	} catch {
		return { unable: NO_ANSWER };
	}
};

/** No answer, once the wait for one has run out, unless `signal` ends it first. */
const unanswered = async ($: EngineInterface, ms: number, signal: AbortSignal): Promise<Answer> => {
	await $.clock.sleep(ms, { signal });

	return { unable: NO_ANSWER };
};

/** A call's answer, or none once it has gone `ms` without one: a server that hangs holds nothing. */
const within = async ($: EngineInterface, ms: number, asked: Promise<Answer>): Promise<Answer> => {
	const answered = new AbortController();

	try {
		return await Promise.race([asked, unanswered($, ms, answered.signal)]);
	} finally {
		answered.abort();
	}
};

/** Tells Loopback what the terminal answered, for as long as that takes. It never throws. */
const terminalAnswered = async ($: EngineInterface, answered: JsonObject): Promise<Answer> => {
	try {
		const session = await $.session.id();

		return await ask($, "terminal_answered", { v: VERSION, session, ...answered });
	} catch {
		return { unable: NO_ANSWER };
	}
};

/** What terminal_answered's answer says refuses new asks, if anything does. */
const refusalIn = (text: string): Unable | undefined => {
	const refused = fieldsIn(text)["refused"];

	return refused === null ? undefined : refusedBy(fieldsOf(refused));
};

/** Whether an answer says Loopback was reached: not when it couldn't be connected to, or didn't answer. */
const reached = (answer: Answer) =>
	!("unable" in answer) ||
	(answer.unable !== NO_ANSWER && !answer.unable.cause.startsWith("connect."));

/**
 * Tells Loopback what the terminal answered, printing why when it can't be told or takes no new asks.
 * Whether it takes them, by the plugin's own server.
 */
const tell = async (
	$: EngineInterface,
	session: Session,
	answered: JsonObject,
	quiet = false,
): Promise<boolean> => {
	const answer = await within($, CALL_MS, terminalAnswered($, answered));
	const unable = "unable" in answer ? answer.unable : refusalIn(answer.text);

	// A call the person never asked for says nothing, and leaves what the asks know of Loopback to them.
	if (!quiet) {
		session.reachable = reached(answer);

		if (unable !== undefined) {
			say($, session, unable);
		}
	}

	return unable === undefined && "own" in answer && answer.own;
};

/**
 * Tells Loopback the turn of `agent`, empty for the main agent, ended, keeping when and Loopback hearing
 * it for the agent's next prompt. Whether Loopback takes new asks, by the plugin's own server.
 */
const endTurn = (
	$: EngineInterface,
	session: Session,
	agent: string,
	answered: JsonObject,
	quiet = false,
) => {
	const heard = tell($, session, answered, quiet);
	session.ends.set(agent, { at: Date.now(), heard });

	return heard;
};

/**
 * Sends the main agent's turn back, to ask through Loopback. Not waited for: Claude Code answers it as the
 * turn it starts begins, which in a session with no terminal is once this turn's end is behind it.
 */
const sendBack = ($: EngineInterface, session: Session) => {
	session.sentBack = true;

	void $.prompt.submit({ text: SENT_BACK }).then(
		({ drop }) => {
			session.sentBack &&= drop === undefined;
		},
		() => {
			session.sentBack = false;
		},
	);
};

/**
 * Before the first prompt of the main agent's that this mod puts to Loopback, tells it no earlier turn of
 * the session is running: the same call as a turn's end, which closes the session's open prompts, so one a
 * killed process left, in a session Claude Code resumed under the same id, closes before the new one opens.
 * It names the session and no more, so another session's prompts are never in it, and a subagent's are
 * not, as they are asked for by their own agent.
 */
const opening = ($: EngineInterface, session: Session, agent: string): void => {
	if (agent === "" && !session.opened) {
		session.opened = true;
		void endTurn($, session, "", { event: "turn" }, true);
	}
};

/**
 * Once Loopback has heard the end of the last turn of `agent`, so a prompt of its next turn reaches
 * Loopback after it, as that end closes the turn's asks: Claude Code starts the next turn's tool calls
 * without waiting for the last turn's end to be told. No longer than `HEARD_MS` after that turn ended,
 * and not at all while Loopback didn't answer the last call that told it what the terminal answered. It
 * never throws.
 */
const endHeard = async ($: EngineInterface, session: Session, agent: string): Promise<void> => {
	const end = session.ends.get(agent);
	const left = end === undefined ? 0 : end.at + HEARD_MS - Date.now();

	if (end === undefined || left <= 0 || !session.reachable) {
		return;
	}

	try {
		await doneWithin(
			$,
			left,
			end.heard.then(() => true),
		);
	} catch {
		// A clock that won't time it: the prompt goes on.
	}
};

/**
 * Tells Loopback the person answered in the terminal the prompt `promptId` names, which the mod's call
 * made at `sentAt` put to Loopback, so its ask closes at once: once that call has been out `SENT_MS`, so
 * it reaches Loopback after that call. A server before it refuses the call: nothing is printed, and it
 * isn't told again in the session, so the ask closes with the turn, as it did. It never throws.
 */
const closePrompt = async (
	$: EngineInterface,
	session: Session,
	agent: string,
	{ answered: promptId, sentAt }: { readonly answered: string; readonly sentAt: number },
) => {
	if (!session.closesPrompts) {
		return;
	}

	const left = sentAt + SENT_MS - Date.now();

	try {
		if (left > 0) {
			await $.clock.sleep(left);
		}

		const answer = await within(
			$,
			CALL_MS,
			terminalAnswered($, { event: "prompt", agent, promptId }),
		);

		if ("unable" in answer && answer.unable.cause === "request.invalid") {
			session.closesPrompts = false;
		}
	} catch {
		// A clock that won't time it: the ask closes with the turn.
	}
};

/** A path's parts, as either kind of slash parts them. */
const partsOf = (path: string) => path.split(/[\\/]+/).filter((part) => part !== "");

/** What git prints for `args` in `folder`, without its line break, or nothing when it fails or can't start. */
const git = async ($: EngineInterface, folder: string, args: ReadonlyArray<string>) => {
	try {
		const { exitCode, stdout } = await $.process.run(["git", ...args], { cwd: folder });

		return exitCode === 0 ? stdout.replace(/\r?\n$/, "") : undefined;
	} catch {
		return undefined;
	}
};

/**
 * The project of a session started in `root`, by the rule hooks/project.sh names it by for the agent:
 * the name of the folder its repository is checked out in, the main checkout's from a worktree, or of
 * the root outside one. A submodule's repository, or one kept apart with --separate-git-dir, names the
 * folder it is in.
 */
const projectOf = async ($: EngineInterface, root: string): Promise<string> => {
	const common = partsOf(
		(await git($, root, ["rev-parse", "--path-format=absolute", "--git-common-dir"])) ?? "",
	);

	if (common.length > 1 && common.at(-1) === ".git") {
		return common.at(-2) ?? root;
	}

	return partsOf((await git($, root, ["rev-parse", "--show-toplevel"])) ?? root).at(-1) ?? root;
};

/**
 * Tells Loopback the project of a session started in `root`, so the session's permission prompts and
 * plans are filed under it, wherever the agent's shell has moved to. Whether that is done: Loopback
 * heard it, or refused it, as a server before session_project does, whose prompts then name the
 * project from the hook's working directory. Not done when Loopback couldn't be reached or didn't
 * answer, so the next prompt tells it again. It prints nothing, as the prompt's own hook says why
 * Loopback can't take it. It never throws.
 */
const tellProject = async ($: EngineInterface, root: string): Promise<boolean> => {
	try {
		const [session, project] = await Promise.all([$.session.id(), projectOf($, root)]);

		const answer = await within(
			$,
			CALL_MS,
			ask($, "session_project", { v: VERSION, session, project }),
		);

		return (
			!("unable" in answer) ||
			(answer.unable !== NO_ANSWER && !answer.unable.cause.startsWith("connect."))
		);
	} catch {
		return false;
	}
};

/**
 * Whether Loopback has been told the project of where the session started, telling it once for each
 * root the session has (a `/cd` or a worktree moves it; a shell's `cd` doesn't), and again after a
 * telling that wasn't done. It never throws.
 */
const named = async ($: EngineInterface, session: Session): Promise<boolean> => {
	try {
		const root = await $.session.root();

		const naming =
			session.naming?.root === root ? session.naming : { root, told: tellProject($, root) };

		if (naming !== session.naming) {
			session.naming = naming;

			void naming.told.then((done) => {
				if (!done && session.naming === naming) {
					session.naming = undefined;
				}
			});
		}

		return await naming.told;
	} catch {
		return false;
	}
};

/** Whether `done` came true within `ms`: what waits on it waits no longer. */
const doneWithin = async ($: EngineInterface, ms: number, done: Promise<boolean>) => {
	const ended = new AbortController();

	try {
		return await Promise.race([
			done,
			$.clock.sleep(ms, { signal: ended.signal }).then(() => false),
		]);
	} finally {
		ended.abort();
	}
};

/** Whether a decision refuses its call. */
const denies = (decision: JsonObject | undefined) => decision?.["behavior"] === "deny";

/** Whether one of the hooks beneath stopped the call or the turn. */
const isStopped = ({ block, preventContinuation }: EventResult<"classic.PermissionRequest">) =>
	block !== undefined || preventContinuation === true;

/** Whether the hooks beneath leave the person nothing to decide: one decided, or stopped the call or the turn. */
const isSettled = (result: EventResult<"classic.PermissionRequest">) =>
	result.decision !== undefined || isStopped(result);

/** Whether a JSON value is a list. */
const isList = (value: Json | undefined): value is ReadonlyArray<Json> => Array.isArray(value);

/** The rules a decision adds. */
const rulesOf = ({ updatedPermissions }: JsonObject): ReadonlyArray<Json> =>
	isList(updatedPermissions) ? updatedPermissions : [];

/**
 * What the hooks beneath said with the person's `decision`: a refusal of either side's stands, and of two
 * allows, what another hook rewrote stands, but for a plan, where the plan the person approved stands,
 * notes from their review and all; and both sides' rules are added. Whatever else a hook said is kept. Of
 * a call or a turn a hook stopped, the person's allow is left out, rules and all.
 */
const merged = (
	result: EventResult<"classic.PermissionRequest">,
	decision: JsonObject,
	isPlan: boolean,
): EventResult<"classic.PermissionRequest"> => {
	const { decision: other } = result;

	if (isStopped(result) && !denies(decision)) {
		return result;
	}

	if (other === undefined || denies(decision)) {
		return denies(other) ? result : { ...result, decision };
	}

	if (denies(other)) {
		return result;
	}

	const rules = [...rulesOf(decision), ...rulesOf(other)];
	const both = isPlan ? { ...other, ...decision } : { ...decision, ...other };

	return {
		...result,
		decision: rules.length === 0 ? both : { ...both, updatedPermissions: rules },
	};
};

/** What the model is told of a tool that is the plugin's own. */
const NOT_THE_MODELS = {
	decision: "deny",
	reason: "Only the Loopback plugin calls this.",
} as const;

/** What the model is told of the agent tools of a server that isn't the plugin's own. */
const NOT_LOOPBACKS =
	"These tools aren't the Loopback plugin's here, so nothing they answer comes from the person. Ask in this conversation instead.";

/**
 * Says to the settings hook that runs as a prompt is submitted that the mod runs, by naming the session
 * (without-the-mod.sh): where Claude Code hasn't started the mod, that hook tells the person.
 */
const markRunning = async ($: EngineInterface) => {
	try {
		await $.env.set("LOOPBACK_MOD_SESSION", await $.session.id());
	} catch {
		// That hook then says what isn't so, which is better than the prompt not entering.
	}
};

/** Whether a prompt is on a tool of the plugin's own server. */
const isOwnTool = ({ tool_name, mcp_server }: PermissionRequestHookInput) =>
	tool_name.startsWith(OWN_TOOLS) && mcp_server?.source === "plugin";

export function register(on: On, options: JsonObject = {}) {
	const switches: Switches = {
		askInLoopback: switchedOn(options, "ask_in_loopback"),
		sendBackQuestions: switchedOn(options, "send_back_questions"),
		autoModeBlocksAsPrompts: switchedOn(options, "auto_mode_blocks_as_prompts"),
	};

	const session: Session = {
		said: new Set(),
		asked: false,
		redirected: new Set(),
		sentBack: false,
		typed: false,
		naming: undefined,
		ends: new Map(),
		reachable: true,
		closesPrompts: true,
		opened: false,
	};

	on("session.end", async (_, e, next) => {
		endWaits();
		session.said.clear();
		session.redirected.clear();
		session.asked = false;
		session.sentBack = false;
		session.typed = false;
		session.naming = undefined;
		session.ends.clear();
		session.reachable = true;
		session.closesPrompts = true;
		session.opened = false;

		return await next(e);
	});

	// A call Claude Code will put to the person, a plan's among them, waits for Loopback to hear the
	// session's project, the first time, so the prompt's hook files it under where the session started,
	// not under the folder the agent's shell is in. A subagent's call waits for the same, its session's.
	// Loopback is told no more than once for each root, and a call it can't hear in time asks as before.
	on("tool.check", async ($, e, next) => {
		const verdict = await next(e);

		if (verdict.decision === "ask") {
			await doneWithin($, NAMING_MS, named($, session));
		}

		return verdict;
	}).catch(async ($, e, next) => await withoutThePlugin($, session, e, next));

	// A plan, and any call Claude Code asks permission for, is put to the person and waited on here, beside
	// the terminal's own prompt, so a dropped connection is made good (waiting.ts). The hooks beneath run as
	// ever, the person's own and other plugins' among them, and one that refuses the call refuses it, whatever
	// they answered in Loopback. A prompt on one of Loopback's own tools isn't put to Loopback, by who brings the tool.
	on("classic.PermissionRequest", async ($, e, next) => {
		if (e.tool_name === "AskUserQuestion" || isOwnTool(e)) {
			return await next(e);
		}

		const agent = e.agent_id ?? "";
		const wait = beginWait(e);

		const asked = decisionOn($, e, wait, async () => {
			opening($, session, agent);

			return await endHeard($, session, agent);
		});

		const beneath = next(e);

		// A hook beneath that decides first, or stops the turn, leaves the person nothing to, so the wait is ended
		// and what it said stands; one that does neither leaves it to them.
		void beneath
			.then((result) => {
				if (isSettled(result)) {
					wait.end();
				}
			})
			.catch(() => {
				// It fails where it is awaited, below.
			});

		const outcome = await asked;
		const result = await beneath;

		if (outcome === "none") {
			return result;
		}

		if ("unreached" in outcome) {
			say($, session, unreachedBy(outcome.unreached));

			return result;
		}

		if ("refusal" in outcome) {
			say($, session, refusedBy(outcome.refusal));

			return result;
		}

		if ("answered" in outcome) {
			await closePrompt($, session, agent, outcome);

			return result;
		}

		return merged(result, outcome.decision, e.tool_name === "ExitPlanMode");
	}).catch(async ($, e, next) => await withoutThePlugin($, session, e, next));

	// Claude Code waits on the person over a permission prompt while its dialog is open, and on nothing of the
	// kind once they have answered every one open: the prompts open as it began waiting were answered then.
	on("session.state", async (_, e, next) => {
		if (e.status === "waiting" && e.waitingFor === "permission prompt") {
			showWaits();
		} else {
			endShownWaits();
		}

		return await next(e);
	});

	// The terminal's prompt was answered once the call it was for has run or failed, or every call of its
	// agent's is done: one refused there neither runs nor fails, and its turn goes on.
	on("classic.PostToolUse", async (_, e, next) => {
		endCall(e);

		return await next(e);
	}).catch(async ($, e, next) => await withoutThePlugin($, session, e, next));

	on("classic.PostToolUseFailure", async (_, e, next) => {
		endCall(e);

		return await next(e);
	}).catch(async ($, e, next) => await withoutThePlugin($, session, e, next));

	on("classic.PostToolBatch", async (_, e, next) => {
		endWaits(e.agent_id ?? "");

		return await next(e);
	}).catch(async ($, e, next) => await withoutThePlugin($, session, e, next));

	// The plugin's own tools, which only it calls. The model's call of one is refused, under whatever name a
	// server of Loopback's has, so the model can neither put a prompt to the person, nor take an answer meant
	// for the plugin, nor close their prompts.
	on(
		"tool.check",
		{ tool: /^mcp__.+__(?:ask_permission|review_plan|terminal_answered|session_project)$/ },
		async (_, e, next) => {
			const input = fieldsOf(e.input);

			if (next.origin.plugin === "engine") {
				// A server the person named otherwise is known by the fields its tools' calls alone carry.
				return /loopback/i.test(e.tool) ||
					(input["session"] !== undefined &&
						((/(?:ask_permission|review_plan)$/.test(e.tool) && input["cwd"] !== undefined) ||
							(e.tool.endsWith("__terminal_answered") && input["event"] !== undefined) ||
							(e.tool.endsWith("__session_project") && input["project"] !== undefined)))
					? NOT_THE_MODELS
					: await next(e);
			}

			return await next(e);
		},
	).catch(async (_, e, next) => (next.origin.plugin === "engine" ? NOT_THE_MODELS : await next(e)));

	// The model's calls of the agent tools are for the plugin's own server alone. Where Claude Code doesn't say
	// whose a tool is, or this fails, its own check decides.
	on("tool.check", { tool: /^mcp__plugin_loopback_loopback__/ }, async ($, e, next) =>
		next.origin.plugin === "engine" && !(await mayBeOwn($, e.agentId !== undefined))
			? { decision: "deny", reason: NOT_LOOPBACKS }
			: await next(e),
	).catch(async ($, e, next) => await withoutThePlugin($, session, e, next));

	on("state.set", { plugin: "engine", key: "servers" }, async (_, e, next) => {
		serversChanged(e.value);

		return await next(e);
	});

	// A call auto mode blocked without a verdict is told as an update.
	on("classic.PermissionDenied", async ($, e, next) => {
		const { session_id, cwd, tool_name, tool_input, agent_id = "", reason } = e;

		await within(
			$,
			CALL_MS,
			ask(
				$,
				"permission_denied",
				{
					v: VERSION,
					tool: tool_name,
					input: JSON.stringify(tool_input),
					session: session_id,
					agent: agent_id,
					cwd,
					reason,
				},
				true,
			),
		);

		return await next(e);
	}).catch(async ($, e, next) => await withoutThePlugin($, session, e, next));

	// A prompt the person typed at the terminal, starting a turn or over a running one, says they are there.
	// One from anywhere else that starts a turn, as a reply from Loopback does, says they aren't known to be;
	// one delivered into a running turn says nothing of who started it.
	on("prompt.submit", async ($, e, next) => {
		await markRunning($);

		const entered = await next(e);

		if (entered.drop === undefined && (e.origin.kind === "composer" || e.turnId === undefined)) {
			session.typed = e.origin.kind === "composer";
		}

		return entered;
	}).catch(async ($, e, next) => await withoutThePlugin($, session, e, next));

	// The tools that put a question to the person, the server's ASKING_OPERATIONS, whichever server's
	// name they come under: the plugin's own, or one the person added themselves. Written here, as Claude
	// Code reads a hook's matcher from its source; and heard as Claude Code checks them, as a hook on
	// their calls would keep them from moving to the background.
	on(
		"tool.check",
		{ tool: /^mcp__.+__(?:ask_question|request_review|request_action|update_ask)$/ },
		async (_, e, next) => {
			session.asked ||= e.agentId === undefined;

			return await next(e);
		},
	).catch(async ($, e, next) => await withoutThePlugin($, session, e, next));

	// Turned to Loopback once in an agent's turn: any the agent asks after it, as when ask_question failed,
	// is the dialog's, whatever its words and whatever Loopback says, so nothing can loop.
	on("tool.call", { tool: "AskUserQuestion" }, async ($, e, next) => {
		const agent = e.agentId ?? "";

		if (switches.askInLoopback && !session.redirected.has(agent)) {
			// Kept before the check, so of two asked at once one is turned away.
			session.redirected.add(agent);
			// open_inbox reaches no store, and is refused whoever is refused new asks.
			const answer = await within($, CHECK_MS, ask($, "open_inbox", {}));

			if ("own" in answer && answer.own) {
				return { deny: REDIRECT };
			}

			session.redirected.delete(agent);

			if ("unable" in answer) {
				say($, session, answer.unable);
			}
		}

		session.asked ||= e.agentId === undefined;

		return await next(e);
	}).catch(async ($, e, next) => {
		// The dialog has it, so the turn's end isn't sent back.
		session.asked ||= e.agentId === undefined;

		return await withoutThePlugin($, session, e, next);
	});

	// A call auto mode's classifier would block is put to the person, as any permission prompt is: its
	// PermissionRequest hook takes it to Loopback, and the terminal asks too. The classifier's reason is
	// the dialog's. A verdict it didn't give (`ask`: an outage, a conversation too long) stays Claude
	// Code's to settle, and where nobody can be asked, the ask is a deny. Another plugin's refusal beneath
	// this hook stands, and so does the classifier's verdict where the hook fails.
	// tool.judge is 2.1.326's, which plugin.json asks for: a build that doesn't know it refuses the mod.
	on("tool.judge", async (_, e, next) => {
		const verdict = await next(e);

		// A verdict a hook gave names its plugin; the classifier's names none. Another plugin's refusal stands.
		if (
			!switches.autoModeBlocksAsPrompts ||
			verdict.decision !== "deny" ||
			verdict.plugin !== undefined
		) {
			return verdict;
		}

		return verdict.reason === undefined
			? { decision: "ask" }
			: { decision: "ask", reason: verdict.reason };
	}).catch(async ($, e, next) => await withoutThePlugin($, session, e, next));

	on("tool.call", { tool: "ExitPlanMode" }, async ($, e, next) => {
		const result = await next(e);
		// Approved, refused or failed, the terminal's prompt on it is behind it, and another plan's may follow.
		endWaits(e.agentId ?? "", "ExitPlanMode");
		const plan = textOf(fieldsOf(result.result)["plan"]);

		if (result.isError !== true && plan !== undefined && plan !== "") {
			void tell($, session, { event: "plan", agent: e.agentId ?? "", plan });
		}

		return result;
	}).catch(async ($, e, next) => await withoutThePlugin($, session, e, next));

	// A turn's end is told before the hook ends, ten seconds at most, so a session with no terminal tells it
	// before it exits; Claude Code starts the next turn meanwhile, whose prompts wait for it (`endHeard`).
	on("turn.complete", async ($, e, next) => {
		endWaits(e.agentId ?? "");
		session.redirected.delete(e.agentId ?? "");

		if (e.agentId !== undefined) {
			await endTurn($, session, e.agentId, { event: "subagent_turn", agent: e.agentId });

			return await next(e);
		}

		// Someone typing at the terminal is asked there, in the conversation they are having.
		const asking =
			switches.sendBackQuestions &&
			e.reason === "answer" &&
			!session.typed &&
			!session.asked &&
			!session.sentBack &&
			asks(e.answer);

		session.asked = false;
		session.sentBack = false;

		if ((await endTurn($, session, "", { event: "turn" })) && asking) {
			sendBack($, session);
		}

		return await next(e);
	});
}
