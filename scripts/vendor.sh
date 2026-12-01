#!/usr/bin/env bash
# Vendors the server line (@loopbacktools/contract, server and client) from loopback-server into
# vendor/ until it is on npm, as self-host and hosted vendor it. The plugin imports none of it: its
# tests check it against the server's agent tools and the contract's hook inputs. The tarballs are
# committed with vendor/SOURCE, one line: the repository's name, the commit packed, and the pin its
# pack script printed, which test/release.test.ts holds the install to. The line is packed with
# `pnpm pack:unreleased` while the server's contract's revision is open.
#
# Either take what self-host vendored, so the plugin is tested against the server it ships with:
#
#     scripts/vendor.sh <path to loopback>
#
# or pack the line afresh from loopback-server's clean checkout:
#
#     scripts/vendor.sh <path to loopback-server>
#
# A source with uncommitted changes is refused: its commit wouldn't say what was vendored. Only the
# tarballs its SOURCE line names are copied, by their exact names, and vendor/ is cleared of every
# other first, so a tarball left over from an earlier pack can't ride along. The stamp, the pin a
# pack prints last, and the SOURCE line are read and written by the server's own readers
# (scripts/vendor-source.ts, through @loopbacktools/server/release), never a pattern of this
# script's: so a line whose commit packed isn't its pin's, or whose pin isn't as the packer prints
# it, is refused.
#
# Afterwards, where the version changed (the line's names its commit while it is unreleased), point
# the overrides in pnpm-workspace.yaml at the new tarballs by hand, then:
#
#     pnpm install
#     pnpm install --frozen-lockfile --config.modules-cache-max-age=0
#
# The second prunes node_modules/.pnpm: pnpm keeps the copies an install no longer uses for a week,
# and the release test, which says whether the install is what was vendored, finds those old copies
# and fails on them until they are gone.
set -euo pipefail

repo="$(cd "$(dirname "$0")/.." && pwd)"
vendor="$repo/vendor"
source_text="$repo/scripts/vendor-source.ts"

# What a repository's line is, set in the caller's `packages` and `script`: the packages it packs, and
# the script that packs them. The server line guards its contract's open revision, so it is packed
# unreleased.
line_of() {
	case "$1" in
	loopback-server)
		packages="contract server client"
		script=pack:unreleased
		;;
	*)
		packages=""
		script=""
		;;
	esac
}

# The tarballs one SOURCE line names, a name a line: the packages its repository's line packs, at the
# version its pin says, as `pnpm pack` names them.
tarballs_of() {
	local line="$1" packages script version
	line_of "${line%% *}"
	version="$(node "$source_text" versions <<<"$line" | sed -nE 's/^[^ ]+ //p')" || return 1
	if [ -z "$packages" ] || [ -z "$version" ]; then
		echo "✗ Can't tell which tarballs this SOURCE line names: $line" >&2
		return 1
	fi
	for package in $packages; do echo "loopbacktools-$package-$version.tgz"; done
}

# Each tarball to copy, as "<folder>/<name>", and the SOURCE lines naming them.
copies=()
source_lines=()

# Adds the tarballs `line` names, from `folder`, refusing one that isn't there.
take() {
	local line="$1" folder="$2" names name
	names="$(tarballs_of "$line")" || exit 1
	for name in $names; do
		if [ ! -f "$folder/$name" ]; then
			echo "✗ $folder/$name is missing, which this line names: $line" >&2
			exit 1
		fi
		copies+=("$folder/$name")
	done
	source_lines+=("$line")
}

# Refuses a checkout with changes, under the paths given or anywhere.
refuse_dirty() {
	local checkout="$1"
	shift
	if [ -n "$(git -C "$checkout" status --porcelain -- "$@")" ]; then
		echo "✗ $checkout has uncommitted changes: commit them first, so vendor/SOURCE names what was vendored." >&2
		git -C "$checkout" status --short -- "$@" >&2
		exit 1
	fi
}

[ $# -eq 1 ] || {
	echo "usage: scripts/vendor.sh <loopback> | <loopback-server>" >&2
	exit 2
}
name="$(node -p 'require(process.argv[1]).name' "$1/package.json")"
case "$name" in
loopback)
	selfhost="$1"
	refuse_dirty "$selfhost" vendor
	while IFS= read -r line || [ -n "$line" ]; do
		if [ "${line%% *}" = loopback-server ]; then take "$line" "$selfhost/vendor"; fi
	done <"$selfhost/vendor/SOURCE"
	;;
loopback-server)
	checkout="$1"
	refuse_dirty "$checkout"
	line_of "$name"
	# The pack script refuses a dirty checkout too, writes the line's tarballs to release/, and prints
	# the pin last, which the server's `readPin` reads and its `sourceLine` writes down.
	printed="$(pnpm --dir "$checkout" --silent "$script")"
	if ! line="$(node "$source_text" line "$name" "$(git -C "$checkout" rev-parse HEAD)" <<<"$printed")"; then
		echo "✗ pnpm $script in $checkout printed no pin vendor/SOURCE can record." >&2
		exit 1
	fi
	take "$line" "$checkout/release"
	;;
*)
	echo "✗ $1 is $name, neither self-host's repository nor loopback-server." >&2
	exit 1
	;;
esac

# The server's line, once.
if [ "${#source_lines[@]}" -ne 1 ] || [ "${source_lines[0]%% *}" != loopback-server ]; then
	echo "✗ Expected one SOURCE line, loopback-server's, not ${#source_lines[@]} lines." >&2
	exit 1
fi
rm -f "$vendor"/loopbacktools-*.tgz
cp "${copies[@]}" "$vendor/"
printf '%s\n' "${source_lines[@]}" >"$vendor/SOURCE"

echo "vendored:"
cat "$vendor/SOURCE"
ls "$vendor"/loopbacktools-*.tgz
echo "next: point pnpm-workspace.yaml at any renamed tarball, then pnpm install, and"
echo "      pnpm install --frozen-lockfile --config.modules-cache-max-age=0 to prune the old copies."
