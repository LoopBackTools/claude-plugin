/**
 * The part of Claude Code's mods API the mod uses, as the types Claude Code 2.1.333 writes for a mod
 * say it (`.claude-plugin/types/claude-code/index.d.ts`), which it writes on the machine it runs on and
 * publishes in no package. So it is a copy: when `engines` in plugin.json moves to a later Claude
 * Code, copy the parts the mod uses again from the file that version writes, and name the version
 * here.
 */
import type { JsonObject } from "../plugin/hooks/json.ts";

/** Claude Code's answer to connecting an MCP server: the name it runs under, or why it doesn't. */
export type McpConnectResult =
	| { readonly isConnected: true; readonly server: string }
	| { readonly isConnected: false; readonly reason: string; readonly message: string };

/** One of the session's MCP servers: its name, where it was configured, and how its connection stands. */
export interface McpServer {
	readonly name: string;
	readonly scope: string;
	readonly state: "connected" | "pending" | "failed" | "needs-auth" | "disabled";
}

export interface McpToolResult {
	readonly content: ReadonlyArray<{ readonly type: string; readonly text?: string }>;
	readonly isError: boolean;
}

/** The mods API, `$`. */
export interface EngineInterface {
	readonly clock: {
		readonly sleep: (ms: number, options?: { readonly signal?: AbortSignal }) => Promise<void>;
	};
	readonly env: {
		/** Sets a variable for whatever Claude Code starts from then on, or says why not. */
		readonly set: (name: string, value: string) => Promise<{ readonly deny?: string }>;
	};
	readonly mcp: {
		readonly connect: (server: string) => Promise<McpConnectResult>;
		/** `asApp`, from 2.1.353 on, also calls a tool its server keeps from the model. */
		readonly call: (
			server: string,
			tool: string,
			args?: JsonObject,
			options?: { readonly asApp?: boolean },
		) => Promise<McpToolResult>;
	};
	readonly state: {
		/** The session's servers, as they stood when the hook that asks began; nothing where the host doesn't say. */
		readonly get: (ref: {
			readonly plugin: "engine";
			readonly key: "servers";
		}) => Promise<{ readonly value: ReadonlyArray<McpServer> | undefined }>;
	};
	readonly process: {
		/** Runs a command by its argument vector, no shell, in `cwd` (the session's when absent). */
		readonly run: (
			argv: ReadonlyArray<string>,
			init?: { readonly cwd?: string; readonly timeoutMs?: number },
		) => Promise<{ readonly exitCode: number; readonly stdout: string; readonly stderr: string }>;
	};
	readonly prompt: {
		readonly submit: (prompt: { readonly text: string }) => Promise<{ readonly drop?: string }>;
	};
	readonly session: {
		readonly id: () => Promise<string>;
		/** Every surface the session draws on: none in a session with no terminal (`-p`). It never rejects. */
		readonly surfaces: () => Promise<ReadonlyArray<string>>;
		/** Where the session started, or where `/cd` or a worktree took it: a shell's `cd` doesn't move it. */
		readonly root: () => Promise<string>;
		/** The directory the session runs in. */
		readonly cwd: () => Promise<string>;
	};
	readonly ui: { readonly log: (text: string) => void };
}

/** What AskUserQuestion, ExitPlanMode and any other tool's call carries. */
export interface ToolCallInput {
	readonly tool: string;
	readonly agentId?: string;
}

export interface ToolCallResult {
	readonly deny?: string;
	readonly isError?: boolean;
	readonly result?: unknown;
}

export interface ToolCheckInput {
	readonly tool: string;
	readonly input: unknown;
	readonly agentId?: string;
}

export interface ToolCheckResult {
	readonly decision: "allow" | "ask" | "deny";
	readonly reason?: string;
}

/**
 * `tool.judge`'s question: `tool.check`'s, about a real call auto mode is about to ask its classifier
 * about (Claude Code 2.1.326 and later).
 */
export type ToolJudgeInput = ToolCheckInput & { readonly tool_use_id: string };

/**
 * A verdict on one call. From the classifier, `allow` and `deny` are its verdict and `ask` says it gave
 * none; from a hook, `ask` puts the call to a person, a deny where nobody can be asked.
 */
export interface ToolJudgeResult {
	readonly decision: "allow" | "ask" | "deny";
	readonly reason?: string;
	readonly plugin?: string;
}

/** Where a prompt came from; `composer` is the person's own Enter at the terminal. */
export interface PromptOrigin {
	readonly kind: string;
}

export interface PromptSubmitInput {
	readonly text: string;
	/** The turn it was typed over or delivered into, when one was running. */
	readonly turnId?: string;
	readonly origin: PromptOrigin;
}

/** The prompt that entered, or why it didn't. */
export interface PromptSubmitResult {
	readonly text?: string;
	readonly drop?: string;
}

export interface TurnCompleteInput {
	readonly answer: string;
	readonly reason: "answer" | "aborted" | "refusal" | "error";
	readonly agentId?: string;
}

/** A permission prompt Claude Code is about to show, as its settings hook hears it. */
export interface PermissionRequestHookInput {
	readonly tool_name: string;
	readonly tool_input: unknown;
	readonly session_id: string;
	readonly cwd: string;
	readonly agent_id?: string;
	/** For an MCP tool: its server, and where that was configured. */
	readonly mcp_server?: { readonly name: string; readonly source: string };
}

/** A call auto mode blocked, as its settings hook hears it. */
export interface PermissionDeniedHookInput {
	readonly tool_name: string;
	readonly tool_input: unknown;
	readonly session_id: string;
	readonly cwd: string;
	readonly agent_id?: string;
	readonly reason: string;
}

/** The decision a hook gives on one, or none, and what else it says. */
interface PermissionRequestResult {
	readonly decision?: JsonObject;
	readonly block?: string;
	readonly preventContinuation?: boolean;
	readonly stopReason?: string;
}

/** A tool call that ran, as its settings hook hears it. */
export interface PostToolUseHookInput {
	readonly tool_name: string;
	readonly tool_input: unknown;
	readonly agent_id?: string;
}

/** A tool call that failed, as its settings hook hears it. */
export interface PostToolUseFailureHookInput {
	readonly tool_name: string;
	readonly tool_input: unknown;
	readonly agent_id?: string;
}

/** A batch of an agent's tool calls, each of which has run, failed or been refused. */
export interface PostToolBatchHookInput {
	readonly agent_id?: string;
}

/**
 * What the session is doing: `busy` while a turn or a background agent runs, `waiting` while a prompt
 * waits on the person, and what it waits on then, or `idle` (Claude Code 2.1.333 and later).
 */
export interface SessionState {
	readonly status: "busy" | "waiting" | "idle";
	readonly waitingFor?:
		| "permission prompt"
		| "input needed"
		| "dialog open"
		| "goal proposal"
		| "sandbox request"
		| "worker request";
}

/** A line to show, or nothing. */
export interface Line {
	readonly text?: string;
}

/** Each event the mod hears: what it carries, and what its hooks answer. */
export interface Events {
	readonly "classic.PermissionDenied": {
		readonly input: PermissionDeniedHookInput;
		readonly result: JsonObject;
	};
	readonly "classic.PermissionRequest": {
		readonly input: PermissionRequestHookInput;
		readonly result: PermissionRequestResult;
	};
	readonly "classic.PostToolUse": {
		readonly input: PostToolUseHookInput;
		readonly result: JsonObject;
	};
	readonly "classic.PostToolBatch": {
		readonly input: PostToolBatchHookInput;
		readonly result: JsonObject;
	};
	readonly "classic.PostToolUseFailure": {
		readonly input: PostToolUseFailureHookInput;
		readonly result: JsonObject;
	};
	readonly "prompt.submit": {
		readonly input: PromptSubmitInput;
		readonly result: PromptSubmitResult;
	};
	readonly "session.end": { readonly input: { readonly reason: string }; readonly result: Line };
	readonly "session.state": {
		readonly input: SessionState;
		readonly result: { readonly status: SessionState["status"] };
	};
	/** The session's servers have changed: the engine's own value, to a hook that names it. */
	readonly "state.set": {
		readonly input: { readonly value: ReadonlyArray<McpServer> | undefined };
		readonly result: JsonObject;
	};
	readonly "tool.call": { readonly input: ToolCallInput; readonly result: ToolCallResult };
	readonly "tool.check": { readonly input: ToolCheckInput; readonly result: ToolCheckResult };
	readonly "tool.judge": { readonly input: ToolJudgeInput; readonly result: ToolJudgeResult };
	readonly "turn.complete": { readonly input: TurnCompleteInput; readonly result: Line };
}

/** What lies beneath a hook, and who raised the event: `engine` for the model's own call. */
export type Next<Event extends keyof Events> = ((
	e: Events[Event]["input"],
) => Promise<Events[Event]["result"]>) & { readonly origin: { readonly plugin: string } };

export type Hook<Event extends keyof Events> = (
	$: EngineInterface,
	e: Events[Event]["input"],
	next: Next<Event>,
) => Promise<Events[Event]["result"]>;

/** Which calls a hook on a tool's event runs for. */
export interface Matcher {
	readonly tool: string | RegExp;
}

/** Which of the engine's own values a hook on `state.set` hears. */
export interface ValueMatcher {
	readonly plugin: "engine";
	readonly key: "servers";
}

/** What an event's hooks answer. */
export type EventResult<Event extends keyof Events> = Events[Event]["result"];

/** Why a hook failed, as its `.catch` handler reads it on `next.error`. */
export interface HookFailure {
	readonly kind: "throw" | "timeout";
	/** What was thrown, or for a timeout what the last `next()` rejected with; absent for a timeout with nothing rejected. */
	readonly message?: string;
	/** The grace the handler runs under, in milliseconds; past it, the hook is absent as if it had no handler. */
	readonly budget: number;
}

/**
 * What `next` carries into a `.catch` handler and nowhere else: why the hook failed, and whether it had
 * called `next` before it did. There `next` is replay-safe: when `called`, `next(e)` resolves to what the
 * hook's last call settled to, nothing beneath running again; when not, it runs the hooks beneath once.
 */
export interface Caught {
	readonly error: HookFailure;
	/** True when the failed hook had called `next()` at least once; the handler runs once that call settled. */
	readonly called: boolean;
}

/**
 * The handler `on(...).catch(handler)` takes: the hook's `($, e, next)`, run afresh when it throws or
 * overruns its budget. Its answer is the hook's result, `undefined` the hook absent.
 */
export type CatchHandler<Event extends keyof Events> = (
	$: EngineInterface,
	e: Events[Event]["input"],
	next: Next<Event> & Caught,
) => Promise<Events[Event]["result"] | undefined>;

export interface Registration<Event extends keyof Events> {
	/**
	 * Sets the handler run when the hook throws or overruns its budget. Without one, a hook that fails is
	 * skipped: the hooks beneath run in its place, or its last `next` result stands.
	 */
	readonly catch: (handler: CatchHandler<Event>) => void;
}

/** Registers a hook on an event, for the calls a matcher names, or every one. */
export type On = <Event extends keyof Events>(
	event: Event,
	...registered:
		| readonly [hook: Hook<Event>]
		| readonly [matcher: Matcher | ValueMatcher, hook: Hook<Event>]
) => Registration<Event>;
