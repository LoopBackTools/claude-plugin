import type {
	CatchHandler,
	EngineInterface,
	Events,
	Hook,
	HookFailure,
	Matcher,
	McpServer,
	Next,
	On,
	ValueMatcher,
} from "claude-code";
import { Predicate } from "effect";

/**
 * Claude Code's side of the mod's hooks, as its types say it runs them: each event passed through the
 * hooks registered on it, in order, to Claude Code's own behaviour; and a hook that fails answered for
 * by its `.catch` handler, or skipped.
 */

/**
 * How a test makes the mod's hooks on an event fail: each throwing at its start, or each overrunning its
 * budget once its call of `next` has settled.
 */
export type Failing = "at its start" | "once next settles";

/** A hook as registered: the calls it is for, and whether its registration carries a `.catch`. */
interface Registered<Event extends keyof Events> {
	readonly matcher: Matcher | ValueMatcher | undefined;
	readonly hook: Hook<Event>;
	readonly caught: boolean;
}

/** The hooks registered on each event, in the order they run. */
type Hooks = { readonly [Event in keyof Events]: Array<Registered<Event>> };

/** How long a handler has, as Claude Code gives it a fresh budget: what the mod reads on `next.error`. */
const GRACE_MS = 5000;

/**
 * `hook` as Claude Code runs it, failing as `failing` says. Where it fails, `handler` answers with a
 * `next` that replays the hook's last call, nothing beneath running again, or runs what is beneath once,
 * where the hook made none. With no handler, or one that fails or answers nothing, the hook is skipped:
 * its last `next` result stands, or what is beneath runs in its place.
 */
const asRun =
	<Event extends keyof Events>(
		hook: Hook<Event>,
		handler: CatchHandler<Event> | undefined,
		failing: () => Failing | undefined,
	): Hook<Event> =>
	async ($, e, next) => {
		const how = failing();
		const overran = new Error("The hook overran its budget.");
		let last: Promise<Events[Event]["result"]> | undefined;

		const tracked: Next<Event> = Object.assign(
			(input: Events[Event]["input"]) => {
				const settled = next(input);
				last = settled;

				return how === "once next settles"
					? settled.then(() => {
							throw overran;
						})
					: settled;
			},
			{ origin: next.origin },
		);

		try {
			if (how === "at its start") {
				throw new Error("The hook threw.");
			}

			return await hook($, e, tracked);
		} catch (error) {
			// The handler runs once the hook's call has settled.
			await last?.then(
				() => undefined,
				() => undefined,
			);

			const failure: HookFailure =
				error === overran
					? { kind: "timeout", budget: GRACE_MS }
					: { kind: "throw", message: String(error), budget: GRACE_MS };

			const called = last !== undefined;

			const replay = Object.assign((input: Events[Event]["input"]) => (last ??= next(input)), {
				origin: next.origin,
				called,
				error: failure,
			});

			const answered =
				handler === undefined ? undefined : await handler($, e, replay).catch(() => undefined);

			return answered ?? (await (last ?? next(e)));
		}
	};

/** What a hook is registered for: the tools it names, or the engine's value. */
const named = (matcher: Matcher | ValueMatcher | undefined) =>
	matcher !== undefined && "key" in matcher ? matcher.key : String(matcher?.tool);

/** The session's servers where the plugin brought Loopback's, and it is connected. */
export const OWN: ReadonlyArray<McpServer> = [
	{ name: "plugin:loopback:loopback", scope: "plugin", state: "connected" },
];

/**
 * Claude Code, holding the mod's hooks: `on` registers them, to be failed as `failing` says, and `fire`
 * passes an event through them.
 */
export const claudeCode = (
	failing: (event: keyof Events) => Failing | undefined = () => undefined,
) => {
	const hooks: Hooks = {
		"classic.PermissionDenied": [],
		"classic.PermissionRequest": [],
		"classic.PostToolBatch": [],
		"classic.PostToolUse": [],
		"classic.PostToolUseFailure": [],
		"prompt.submit": [],
		"session.end": [],
		"session.state": [],
		"state.set": [],
		"tool.call": [],
		"tool.check": [],
		"tool.judge": [],
		"turn.complete": [],
	};

	const on: On = (event, ...registered) => {
		const [matcher, hook] =
			registered.length === 1 ? [undefined, registered[0]] : [registered[0], registered[1]];

		// Claude Code loads no mod that registers two hooks on an event for every call of it.
		if (matcher === undefined && hooks[event].some((each) => each.matcher === undefined)) {
			throw new Error(`on("${event}") is registered twice without a matcher`);
		}

		const at =
			hooks[event].push({
				matcher,
				hook: asRun(hook, undefined, () => failing(event)),
				caught: false,
			}) - 1;

		return {
			catch: (handler) => {
				hooks[event][at] = {
					matcher,
					hook: asRun(hook, handler, () => failing(event)),
					caught: true,
				};
			},
		};
	};

	/** Passes `e`, raised by `plugin`, through the hooks on `event` for `tool`, to `core`, Claude Code's own behaviour. */
	const fire = async <Event extends keyof Events>(
		$: EngineInterface,
		event: Event,
		e: Events[Event]["input"],
		core: () => Promise<Events[Event]["result"]>,
		tool = "",
		plugin = "engine",
	) => {
		const matching = hooks[event].filter(
			({ matcher }) =>
				matcher === undefined ||
				"key" in matcher ||
				(Predicate.isString(matcher.tool) ? matcher.tool === tool : matcher.tool.test(tool)),
		);

		const from = (at: number): Promise<Events[Event]["result"]> =>
			matching[at]?.hook(
				$,
				e,
				Object.assign(() => from(at + 1), { origin: { plugin } }),
			) ?? core();

		return await from(0);
	};

	/** Each hook registered: its event, the tools it is for, and whether it carries a `.catch`. */
	const registered = () =>
		Object.entries(hooks).flatMap(([event, each]) =>
			each.map(({ matcher, caught }) => ({ event, tool: named(matcher), caught })),
		);

	return { on, fire, registered };
};
