import { resolve } from "node:path";
import { checkReleases, readRelease } from "@loopbacktools/server/release";
import type { Pin } from "@loopbacktools/server/release";
import { describe, expect, it } from "vitest";

/**
 * The plugin's tests check it against the server line (`@loopbacktools/contract`, `server` and
 * `client`), installed from npm at the version package.json names exactly. The install is held to
 * the release that was published, file by file, and to its pin: the version, the commit published
 * and the sha256 of the release's manifest, as the release's notes print it. A version alone can't
 * say which bytes it is; the pin can. Moving to another release changes the three versions in
 * package.json and this pin together.
 */
export const SERVER_RELEASE: Pin = {
	version: "0.8.5",
	commit: "42dc59d5368b03bc5c5c700d5dda551147c77dca",
	manifest: "a4bbb02448134801b251ca1e2b40ae5f9720547801435131cdf704d4f84e7089",
};

const root = resolve(import.meta.dirname, "..");

describe("the release the plugin is tested against", () => {
	it("the install is the server's release, as pinned", async () => {
		expect(await checkReleases(root, [{ release: readRelease(), pin: SERVER_RELEASE }])).toEqual(
			[],
		);
	});
});
