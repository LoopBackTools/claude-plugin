/**
 * The web APIs the mod uses from the environment a hooks module runs in, as the types Claude Code 2.1.333
 * writes for a mod declare them (`.claude-plugin/types/claude-code/index.d.ts`): ES2023 and these, no Node.
 * Only tsconfig.hooks.json reads this file, as the tests run on Node, whose own declarations they use.
 * Those the mod doesn't call are left out, so it can't come to call one unchecked.
 */

interface AbortSignal {
	readonly aborted: boolean;
	throwIfAborted(): void;
	addEventListener(type: "abort", listener: () => void, options?: { once?: boolean }): void;
	removeEventListener(type: "abort", listener: () => void): void;
}

interface AbortController {
	readonly signal: AbortSignal;
	abort(): void;
}

declare const AbortController: {
	prototype: AbortController;
	new (): AbortController;
};

declare const crypto: {
	randomUUID(): string;
};
