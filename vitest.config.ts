import { defineConfig } from "vitest/config";

/**
 * The hooks run as Claude Code runs them, as processes in real repositories, so every test runs on
 * Node; the release check holds the install to what `vendor/SOURCE` pins.
 */
export default defineConfig({
	test: {
		environment: "node",
		include: ["test/**/*.test.ts", "scripts/**/*.test.ts", "tools/architecture/**/*.test.ts"],
	},
});
