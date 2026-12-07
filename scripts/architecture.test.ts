import { readdir } from "node:fs/promises";
import { resolve } from "node:path";
import { afterAll, describe, expect, it } from "vitest";
import { ImportReader, MODULE, within } from "../tools/architecture/imports.ts";
import type { Import } from "../tools/architecture/imports.ts";

/**
 * The plugin is its hooks, which Claude Code runs as they are, with no install beside them, and the
 * scripts and tests that check them against the server they talk to:
 *
 *     plugin/hooks                  →  Node's own modules, and Claude Code's `claude-code` types
 *     scripts, without their tests  →  @loopbacktools/server/edge, /release, contract
 *
 * A hook that imported anything else, a package of ours or anyone's, would fail to load in every
 * session the plugin is installed in. Every file, tests and configs included, imports our packages
 * only by what they publish: a package's root, or the root with a key of its `exports` map. Imports
 * are read through the reader every Loopback repository shares (tools/architecture), so a path is
 * judged by where it leads, and every module a file names is seen, a type's included.
 */

const root = resolve(import.meta.dirname, "..");

const reader = new ImportReader(root);

/** The hooks, in the folder Claude Code installs. */
const HOOKS = "plugin/hooks";

afterAll(() => {
	reader.close();
});

/** A test, by its name: `*.test.<extension>`, for any extension a module can have. */
const TEST = /\.test\.[^./]+$/;

/** Our packages' names begin so. */
const OURS = "@loopbacktools/";

/** The package a specifier names: `@loopbacktools/server` of `@loopbacktools/server/edge`. */
const packageOf = (specifier: string) => specifier.split("/").slice(0, 2).join("/");

/** How a file names a module, for a rule's finding. */
const named = ({ specifier }: Import) => specifier ?? "a module named at run time";

/** Each file's imports, read at once, in file order. */
const importsOfAll = async (files: ReadonlyArray<string>) =>
	Promise.all(files.map(async (file) => ({ file, imports: await reader.importsOf(file) })));

/**
 * Every import in the hooks a hook can't load with nothing installed: a path out of `hooks`, a
 * package other than Node's own, or a module only the running code names. Claude Code's mod types
 * (`claude-code`) are allowed for their types alone, as Claude Code gives them as it loads the mod.
 */
const hookOffenders = async () => {
	const found: Array<string> = [];

	for (const { file, imports } of await importsOfAll(await reader.modulesIn(HOOKS))) {
		for (const one of imports) {
			const { specifier, target, loading } = one;
			const at = `${file}:${one.line} imports ${named(one)}`;

			if (target !== undefined) {
				if (!within(target, HOOKS)) {
					found.push(`${at}, outside the hooks`);
				}
			} else if (specifier === undefined) {
				found.push(at);
			} else if (
				!specifier.startsWith("node:") &&
				!(specifier === "claude-code" && loading === "type")
			) {
				found.push(at);
			}
		}
	}

	return found;
};

/** The modules of ours the scripts, without their tests, are built on. */
const SCRIPTS_ALLOWED: ReadonlySet<string> = new Set([
	"@loopbacktools/server/edge",
	"@loopbacktools/server/release",
	"@loopbacktools/contract",
	"@loopbacktools/messages/edge",
]);

/** Every import of ours in the scripts, without their tests, that they aren't built on. */
const scriptOffenders = async () => {
	const scripts = (await reader.modulesIn("scripts")).filter((file) => !TEST.test(file));
	const found: Array<string> = [];

	for (const { file, imports } of await importsOfAll(scripts)) {
		for (const one of imports) {
			const { specifier, target } = one;

			if (target !== undefined && !within(target, "scripts")) {
				found.push(`${file}:${one.line} imports ${named(one)}, outside the scripts`);
			} else if (specifier?.startsWith(OURS) === true && !SCRIPTS_ALLOWED.has(specifier)) {
				found.push(`${file}:${one.line} imports ${named(one)}`);
			}
		}
	}

	return found;
};

/** What one of our packages publishes, as specifiers, from its installed manifest. */
const publishedBy = async (name: string): Promise<ReadonlySet<string>> => {
	const { readFile } = await import("node:fs/promises");
	const text = await readFile(resolve(root, "node_modules", name, "package.json"), "utf8");
	// SAFETY: an installed package's manifest is JSON, and this reads only its `exports` map.
	// oxlint-disable-next-line typescript/no-unsafe-type-assertion -- a package's manifest, read as the one field this rule needs; checking it would add a refusal.
	const keys = Object.keys((JSON.parse(text) as { exports?: object }).exports ?? {});

	if (keys.length === 0) {
		throw new Error(`${name} publishes nothing in its exports map, so no rule can name it.`);
	}

	return new Set(keys.map((key) => (key === "." ? name : `${name}/${key.replace(/^\.\//, "")}`)));
};

/** Every module of the repository: the hooks, the scripts, the tests and the root's configs. */
const everywhere = async () => [
	...(await reader.modulesIn(HOOKS)),
	...(await reader.modulesIn("scripts")),
	...(await reader.modulesIn("test")),
	...(await readdir(root)).filter((name) => MODULE.test(name)),
];

describe("the plugin's parts", () => {
	it("let the hooks import only Node's own modules, their own files, and Claude Code's types", async () => {
		expect(await reader.modulesIn(HOOKS)).not.toEqual([]);
		expect(await hookOffenders()).toEqual([]);
	});

	it("let the scripts import only their own files and the modules of ours they are built on", async () => {
		expect(await scriptOffenders()).toEqual([]);
	});

	it("import our packages only by what they publish", async () => {
		const read = await importsOfAll(await everywhere());

		const ours = read.flatMap(({ file, imports }) =>
			imports.flatMap((one) =>
				one.specifier?.startsWith(OURS) === true
					? [{ file, line: one.line, specifier: one.specifier }]
					: [],
			),
		);

		const names = [...new Set(ours.map(({ specifier }) => packageOf(specifier)))];

		const published = new Map(
			await Promise.all(names.map(async (name) => [name, await publishedBy(name)] as const)),
		);

		expect(ours).not.toEqual([]);
		expect(
			ours.flatMap(({ file, line, specifier }) =>
				published.get(packageOf(specifier))?.has(specifier) === true
					? []
					: [`${file}:${line} imports ${specifier}, which ${packageOf(specifier)} doesn't publish`],
			),
		).toEqual([]);
	});
});
