import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { checkReleases, readRelease, readSource } from "@loopbacktools/server/release";
import { describe, expect, it } from "vitest";

/**
 * The plugin's tests check it against the server line (`@loopbacktools/contract`, `server` and
 * `client`), packed by loopback-server and vendored into `vendor/`. The install is held to it, file by
 * file, and to the pin its pack printed, which `vendor/SOURCE` records on one line, as the server's
 * `readSource` reads it: the repository's name, the commit packed, and the pin as printed.
 */

const root = resolve(import.meta.dirname, "..");

/** What `vendor/SOURCE` records: the server line alone. */
const vendored = readSource(readFileSync(resolve(root, "vendor/SOURCE"), "utf8"));

describe("the release the plugin is tested against", () => {
	it("vendor/SOURCE records the server line alone", () => {
		expect(vendored.map((line) => line.repo)).toEqual(["loopback-server"]);
	});

	it("the install is the server's release", async () => {
		const [server] = vendored;

		if (server === undefined) {
			throw new Error("vendor/SOURCE has no line for loopback-server");
		}

		expect(await checkReleases(root, [{ release: readRelease(), pin: server.pin }])).toEqual([]);
	});
});
