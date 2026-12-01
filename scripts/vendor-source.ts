/**
 * How scripts/vendor.sh reads and writes the text a line's pin is told in: through the server's own
 * readers (`@loopbacktools/server/release`), never a pattern of its own that a change to the packer
 * would leave behind. Each reads its input on stdin, and a refusal is told on stderr, as
 * `vendor: <why>`, with exit 1.
 *
 *     node scripts/vendor-source.ts line <repository> <commit packed> < what its pack printed
 *
 * prints vendor/SOURCE's line for a line just packed (`sourceLine`), from the pin its pack printed
 * last (`readPin`), refused unless the commit packed is the pin's; and
 *
 *     node scripts/vendor-source.ts versions < vendor/SOURCE
 *
 * prints each line's repository and version, `<repository> <version>` a line, as `readSource` reads
 * them, refused for a line that isn't as `sourceLine` writes it.
 */
import { readFileSync } from "node:fs";
import {
	PinRefusal,
	readPin,
	readSource,
	runReleaseScript,
	sourceLine,
} from "@loopbacktools/server/release";

const [command, repo, packed] = process.argv.slice(2);

/** What the command prints, from what it read on stdin. */
const output = (input: string): string => {
	if (command === "line" && repo !== undefined && packed !== undefined) {
		return sourceLine({ repo, packed, pin: readPin(input) });
	}

	if (command === "versions") {
		return readSource(input)
			.map((line) => `${line.repo} ${line.pin.version}`)
			.join("\n");
	}

	throw new PinRefusal(
		"usage: vendor-source.ts line <repository> <commit packed> | vendor-source.ts versions",
	);
};

await runReleaseScript("vendor", async () => {
	const printed = output(readFileSync(0, "utf8"));
	// oxlint-disable-next-line no-console -- the script's answer is its output, which vendor.sh reads: the console stays quiet on a closed pipe, where a direct write to the stream would crash with EPIPE
	console.log(printed);
});
