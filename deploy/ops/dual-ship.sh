#!/usr/bin/env bash
# Ship a release artifact to EVERY host in hosts.conf, not just the one DNS
# currently points at.
#
# WHY THIS EXISTS. A second host kept as a rollback target — DNS can be pointed
# back at it with no server-side action — is only a real rollback if it has kept
# receiving every release. Ship one place and forget the other, and "rolling back" means
# silently handing users an OLDER build than the one they were just on: a
# desktop client mid-update-check gets offered a stale signature, a phone gets
# an OTA manifest for a version it already has (or worse, one newer than the
# bundle actually on disk there). This script makes forgetting the second host
# require deliberately skipping a step, not just an oversight.
#
# Only pushes/installs artifacts you already built locally exactly as before —
# it does not change what gets built, just how many places it lands.
#
# Usage:
#   dual-ship.sh webapp        <dist-tarball.tar.gz>
#   dual-ship.sh mobile        <enc-bundle.zip> <version> <sessionKey> <checksum>
#   dual-ship.sh mobile-lite   <enc-bundle.zip> <version> <sessionKey> <checksum>
#   dual-ship.sh mobile-notes  <enc-bundle.zip> <version> <sessionKey> <checksum> [--lower-native-min]
#   dual-ship.sh installer     <setup.exe> <sig-file> <version> <notes>
#   dual-ship.sh installer-lite <setup.exe> <sig-file> <version> <notes>
#   dual-ship.sh backend       <src-tarball.tar.gz>
#   DUAL_SHIP_PREFLIGHT_ONLY=1 dual-ship.sh backend <src-tarball.tar.gz>
#                              (only the migration pre-flight: a rollback check
#                               that builds and ships nothing — README.md)
#   dual-ship.sh apk           <Puca-x.y.z.apk> <version>
#   dual-ship.sh apk-lite      <Puca-Lite-x.y.z.apk> <version>
#   dual-ship.sh apk-notes     <Puca-Notes-x.y.z.apk> <version>
#   dual-ship.sh decky         <puca-decky-x.y.z.zip> <puca-decky.json>
#                              (Púca for Steam Deck, its own version: made by
#                               `npm run release` in integrations/decky)
#
# The *-lite subcommands ship the build with NO remote control (see
# CLAUDE.md's "Lite variant" section) ALONGSIDE the corresponding full one —
# under INSTALLER_NAME_LITE / APK_PREFIX_LITE / MOBILE_BUNDLE_PREFIX_LITE, a
# separate latest-lite.json / mobile-update-lite.json — never overwriting the
# full artifact. There is no lite webapp or lite backend: both are shared
# unconditionally; only the desktop installer and the two mobile channels
# differ between the variants. A release that ships lite always ships full
# too — full is not lite's dependency, but every release described in
# CLAUDE.md's Deploying section produces both, and shipping one without the
# other just means half your users are one version behind.
#
# Each subcommand loops over every host, then verifies by running curl ON
# that host against its own loopback — never from wherever this script
# happens to run.
set -euo pipefail

HERE="$(cd "$(dirname "$0")" && pwd)"
# hosts.conf is gitignored (it names your servers), so a fresh clone has none
# and used to die here with a bare "No such file or directory" from `source`.
# Say what to do instead — the prerequisites are in deploy/ops/README.md.
if [ ! -f "$HERE/hosts.conf" ]; then
	echo "dual-ship.sh: $HERE/hosts.conf is missing." >&2
	echo "  Copy deploy/ops/hosts.conf.example to deploy/ops/hosts.conf and fill in your hosts and domains," >&2
	echo "  create the deploy keypair, and seed deploy/ops/known_hosts with ssh-keyscan." >&2
	echo "  See 'Before your first release' in deploy/ops/README.md." >&2
	exit 78
fi
# shellcheck source=hosts.conf
source "$HERE/hosts.conf"

FAILED=()
# The download page is rendered from its template into here before it ships
# (see render_download_page); cleaned up on exit.
PAGE_DIR="$(mktemp -d)"
trap 'rm -rf "$PAGE_DIR"' EXIT

ssh_to() { ssh "${SSH_OPTS[@]}" "${1#*:}" "${@:2}"; }
# The label:target entry is only needed by ssh_to's own stripping; every
# scp_to call site already builds its destination as "${entry#*:}:/path"
# itself, so scp_to just has to drop that redundant leading arg and forward
# the rest untouched. The first version re-appended a stripped-but-pathless
# target too, corrupting the scp invocation into "src dest bare-host" — three
# positional args scp cannot make sense of.
scp_to() { shift; scp "${SSH_OPTS[@]}" "$@"; }
# TLS on the loopback self-checks: `-k` unless hosts.conf pins a CA.
#
# Every self-check below is `curl --resolve <host>:443:127.0.0.1` run over SSH
# ON the target box, against that box's own Caddy. `-k` is load-bearing rather
# than lazy: a deployment fronted by Cloudflare serves an Origin CA certificate
# on the origin, and that CA is deliberately not in any system trust store — so
# dropping the flag outright would fail every check on every host.
#
# What that means for a reader, spelled out because nothing here used to say it:
# the trust boundary on these checks is the SSH SESSION, not TLS. The connection
# never leaves the box's loopback interface, and the property the checks
# actually establish is a sha256 of the served bytes against the local artifact,
# which TLS was not providing anyway. Do not copy `-k` into a check that runs
# over a network — the CDN verification in verify_cdn_exe runs from the
# operator's machine and correctly does NOT use it.
#
# Set ORIGIN_CA in hosts.conf (see hosts.conf.example) to a CA bundle present on
# every host and these checks verify the certificate instead. The negative
# control for that pin is trivial and worth running once: point ORIGIN_CA at an
# unrelated CA and confirm the checks FAIL. If they still pass, the pin is doing
# nothing.
if [ -n "${ORIGIN_CA:-}" ]; then
	CURL_TLS="--cacert '$ORIGIN_CA'"
else
	CURL_TLS="-k"
fi


# label:target -> just the label, for readable output.
label_of() { echo "${1%%:*}"; }

# The download page to publish with whatever we are shipping.
#
# Prefer an untracked local page when one exists (.gitignore covers
# index.local.html). Otherwise the TRACKED template is used — it is generic,
# so its deployment-specific text carries tokens filled in from hosts.conf
# here: __API_HOST__ ("The app connects to ..."), __APP_HOST__ and
# __DOWNLOAD_HOST__ (the address typed into Decky to install the plugin); the
# one token that is not a host, __APP_QR_SVG__, is made below. Either way
# the result is RENDERED into $PAGE_DIR and then checked for a leftover
# placeholder domain (require_no_placeholder_domain) before it goes anywhere:
# this is the one artefact whose content end users actually read, and the
# first version of this script shipped the template verbatim — every user of
# a fresh deployment was told to connect to chat.example.com.
#
# Sets PAGE (the rendered file) and PAGE_SOURCE (which file it came from, for
# messages). Not a $(...) function: globals set in a subshell are lost.
render_download_page() {
	if [ -f "$HERE/../download-site/index.local.html" ]; then
		PAGE_SOURCE="$HERE/../download-site/index.local.html"
	else
		PAGE_SOURCE="$HERE/../download-site/index.html"
	fi
	PAGE="$PAGE_DIR/index.html"
	sed -e "s|__API_HOST__|$API_HOST|g" -e "s|__APP_HOST__|$APP_HOST|g" -e "s|__DOWNLOAD_HOST__|$DOWNLOAD_HOST|g" "$PAGE_SOURCE" > "$PAGE"
	# __APP_QR_SVG__ (the "iPhone & iPad" section's QR code of the web app's
	# address) is a whole inline SVG, not a host, so it is made rather than
	# substituted: deploy/ops/make-qr-svg.mjs, no library, no network, nothing
	# for the page to fetch. awk's index/substr, not sed or gsub: the SVG is
	# long and a replacement string is special to both. A page without the token
	# (an operator's own index.local.html) skips all of this.
	if grep -q '__APP_QR_SVG__' "$PAGE"; then
		local qr qr_rc=0
		qr="$(node "$HERE/make-qr-svg.mjs" "https://$APP_HOST" "$APP_HOST")" || qr_rc=$?
		if [ "$qr_rc" -ne 0 ] || [ -z "$qr" ]; then
			echo "REFUSING: $PAGE_SOURCE wants a QR code of https://$APP_HOST and deploy/ops/make-qr-svg.mjs could not make one"
			echo "(node exited $qr_rc and printed ${#qr} bytes; it needs node on PATH and an address of at most 106 bytes)."
			echo "Remove __APP_QR_SVG__ from the page to ship without it."
			exit 1
		fi
		QR_SVG="$qr" awk '{ i = index($0, "__APP_QR_SVG__"); if (i) $0 = substr($0, 1, i - 1) ENVIRON["QR_SVG"] substr($0, i + 14); print }' "$PAGE" > "$PAGE.qr" 			&& mv "$PAGE.qr" "$PAGE"
	fi
	# The "Install with one tap" button on the iPhone & iPad section links
	# $WEB_CLIP_PATH, which the backend serves from a file rendered HERE, per
	# deployment, from the web app's address (deploy/ops/make-web-clip-profile.mjs).
	# Same refusal rule as the QR code: a page that promises a profile and cannot
	# have one made must not ship. WEB_CLIP_PROFILE is set (and the file written)
	# only when the page links the route; an operator's own page without it skips
	# all of this, and so does every subcommand that ships no page.
	WEB_CLIP_PROFILE=""
	if grep -qF "$WEB_CLIP_PATH" "$PAGE"; then
		local icon="$HERE/../../frontend/public/apple-touch-icon.png" prof_err
		WEB_CLIP_PROFILE="$PAGE_DIR/ios-web-clip.mobileconfig"
		if ! prof_err="$(node "$HERE/make-web-clip-profile.mjs" "https://$APP_HOST/" "$icon" 2>&1 >"$WEB_CLIP_PROFILE")" 			|| [ ! -s "$WEB_CLIP_PROFILE" ]; then
			echo "REFUSING: $PAGE_SOURCE links $WEB_CLIP_PATH (the iPhone one-tap install) and deploy/ops/make-web-clip-profile.mjs could not render the profile:"
			echo "  ${prof_err:-no output}"
			echo "(it needs node on PATH and the 180x180 icon at frontend/public/apple-touch-icon.png)."
			echo "Remove the link from the page to ship without it."
			exit 1
		fi
	fi
}

# Where the backend serves the rendered iPhone profile (src/update_routes.rs).
# The download page links this on the API host. It is the backend, not the
# download host's Caddy, that serves it: iOS only offers to install a profile
# sent as application/x-apple-aspen-config, and a stock Caddy/mime database does
# not know `.mobileconfig` — so this needs no change to the production Caddyfile.
WEB_CLIP_PATH="/api/ios-web-clip"
WEB_CLIP_TYPE="application/x-apple-aspen-config"

# Put the rendered profile on EVERY host and prove each one answers with it, as
# iOS needs it: status 200, the aspen-config type, the bytes we rendered. Runs
# before any artifact is uploaded (it is part of ensure_download_dirs), so the
# run is still all-or-nothing, and before the page that links it. A backend older
# than the route answers 404 — ship the backend first (the check says so).
ship_web_clip_profile() {
	[ -n "${WEB_CLIP_PROFILE:-}" ] || return 0
	local entry label want code ctype served_sha
	want="$(sha256sum "$WEB_CLIP_PROFILE" | cut -d' ' -f1)"
	for entry in "${HOSTS[@]}"; do
		label="$(label_of "$entry")"
		scp_to "$entry" "$WEB_CLIP_PROFILE" "${entry#*:}:/tmp/puca-web-clip-dual.mobileconfig" 			&& ssh_to "$entry" "set -e
				mv /tmp/puca-web-clip-dual.mobileconfig $INSTALL_DIR/ios-web-clip.mobileconfig
				chmod 644 $INSTALL_DIR/ios-web-clip.mobileconfig" || {
			echo "FAIL  $label: cannot place the iPhone profile in $INSTALL_DIR — nothing else has been uploaded to any host"
			exit 1
		}
		code="$(remote_code "$entry" "$API_HOST" "$WEB_CLIP_PATH" 2>/dev/null || true)"
		ctype="$(ssh_to "$entry" "curl -s $CURL_TLS --resolve '$API_HOST:443:127.0.0.1' -D - -o /dev/null 'https://$API_HOST$WEB_CLIP_PATH' --max-time 20" 2>/dev/null | tr -d '\015' | sed -n 's/^[Cc]ontent-[Tt]ype: *//p' | head -1 || true)"
		# piped straight into sha256sum: a $(...) capture would drop trailing newlines
		served_sha="$(remote_body "$entry" "$API_HOST" "$WEB_CLIP_PATH" 2>/dev/null | sha256sum | cut -d' ' -f1 || true)"
		if [ "$code" = 200 ] && [ "$ctype" = "$WEB_CLIP_TYPE" ] && [ "$served_sha" = "$want" ]; then
			echo "PASS  $label serves the iPhone profile at $WEB_CLIP_PATH as $WEB_CLIP_TYPE"
		else
			echo "FAIL  $label: $API_HOST$WEB_CLIP_PATH answered status '${code:-none}', type '${ctype:-none}', hash match: $([ "$served_sha" = "$want" ] && echo yes || echo NO)."
			echo "      A phone would not offer to install it. The backend serves the route from src/update_routes.rs"
			echo "      (404 = a backend older than 'Install with one tap'): ship the backend to EVERY host first,"
			echo "      then this. Nothing but the profile file has been uploaded; no artifact and no page."
			exit 1
		fi
	done
}

# Refuse to publish a page that still names a placeholder domain. The same
# shape as deploy/migrate/render-turn-conf.sh's placeholder guard: a page
# that reads "connects to chat.example.com" looks finished and points every
# user at a domain that is not yours.
# A token nobody substituted is the other way this page lies to a visitor: it
# renders literally, so the "Open in your browser" button points at
# https://__APP_HOST__ and simply fails. Same class as the placeholder domain
# below, caught the same way — before it goes anywhere.
require_no_unsubstituted_token() {
	local page="$1" found
	found="$(grep -oE '__[A-Z_]+__' "$page" | sort -u | tr '\n' ' ' || true)"
	if [ -n "$found" ]; then
		echo "REFUSING: $PAGE_SOURCE still contains unsubstituted token(s): $found"
		echo "Every __TOKEN__ on the download page must be filled from deploy/ops/hosts.conf"
		echo "by render_download_page. Add the missing sed expression there, or remove the token."
		exit 1
	fi
}

require_no_placeholder_domain() {
	local page="$1" found
	found="$(grep -oiE '([a-z0-9-]+\.)*example\.(com|org|net)' "$page" | sort -u | head -3 | tr '\n' ' ' || true)"
	if [ -n "$found" ]; then
		echo "REFUSING: $PAGE_SOURCE still names a placeholder domain: $found"
		echo "This page is what your users read before installing. Create deploy/download-site/index.local.html"
		echo "from the tracked template with your real hosts (or keep the __API_HOST__ token — it is filled"
		echo "from hosts.conf), then ship again."
		exit 1
	fi
}

# Every host must have the directories the uploads below land in — a host
# added to hosts.conf after provisioning, or one built by hand from the guide,
# used to fail mid-loop with a bare `cd: no such file` AFTER the artifacts
# were built and after some hosts had already been updated: exactly the
# split-field state hosts.conf.example warns about. So: every host, before the
# first upload to any of them, and the run is all-or-nothing.
ensure_download_dirs() {
	local entry
	for entry in "${HOSTS[@]}"; do
		if ! ssh_to "$entry" "mkdir -p '$INSTALL_DIR/downloads/mobile'"; then
			echo "FAIL  $(label_of "$entry"): cannot create $INSTALL_DIR/downloads — nothing has been uploaded to any host"
			exit 1
		fi
	done
	ship_web_clip_profile
}

# Refuse to ship an artifact the page does not advertise.
#
# The APK gate has existed since the page sat on 0.5.56 through six releases of
# OTAs. The installer had no such gate, and the page's own comment conceded it:
# "the installer link is not, so keep it in step by hand." So a Windows-only
# release published a new installer while the live page kept advertising the
# previous version number — the identical failure, in the other column. Both
# facts are checked: the exact installer filename being uploaded, and the
# version label a human reads before clicking it.
#
# grep -F for the filename: a version is full of dots and `0.8.136` as a REGEX
# also matches `0X8Y136`. The version label needs a real regex, though — a plain
# substring test for "v0.8.13" MATCHES a page that says "v0.8.136", so shipping
# an older build past a newer page would sail through the gate that exists to
# stop exactly that. version_on_page pins both ends.
require_page_advertises() {
	local page="$1" version="$2" artifact="$3" what="$4"
	require_no_unsubstituted_token "$page"
	require_no_placeholder_domain "$page"
	if ! grep -qF "$artifact" "$page"; then
		echo "REFUSING: $PAGE_SOURCE does not link $artifact."
		echo "Update the $what href there first — the page and the artifact ship together."
		exit 1
	fi
	if ! version_on_page "$(cat "$page")" "$version"; then
		echo "REFUSING: $PAGE_SOURCE does not name v$version."
		echo "Update the version label (the .meta line) there first, or the live page keeps"
		echo "advertising the previous release to everyone who visits it."
		exit 1
	fi
}

# Does this text name exactly v<version>, not a longer version that starts with
# it? `v0.8.13` must not match `v0.8.136`. The dots are escaped so they are not
# regex wildcards, and the match must end at a character that cannot continue a
# version number.
version_on_page() {
	local text="$1" version="$2" escaped
	escaped="${version//./\\.}"
	# grep -c, never -q: -q exits at the first match and SIGPIPEs the writer,
	# which under `pipefail` reads as a failed pipeline.
	[ "$(printf '%s\n' "$text" | grep -cE "v${escaped}([^0-9.]|\$)" || true)" -gt 0 ]
}

# Publish the page alongside the artifact, and confirm the LIVE page names the
# version — the served page, not the file we uploaded, because a correct file
# in the wrong place looks identical to a successful deploy.
ship_download_page() {
	local entry="$1" page="$2" version="$3" label="$4" tag="$5"
	scp_to "$entry" "$page" "${entry#*:}:$INSTALL_DIR/downloads/index.html"
	ssh_to "$entry" "chmod 644 $INSTALL_DIR/downloads/index.html"
	local served
	served="$(remote_body "$entry" "$DOWNLOAD_HOST" / || true)"
	if version_on_page "$served" "$version"; then
		echo "PASS  $label download page advertises v$version"
	else
		echo "FAIL  $label download page does not name v$version"
		FAILED+=("$label:$tag-page")
	fi
}

# Publish an artifact's SHA-256 beside it. The Windows installers are not
# code-signed (a certificate is deferred — the download page says so), so a
# checksum the user can compare is the compensating control: SHA256SUMS.txt at
# the download root, one `<sha>  <path>` line per artifact in sha256sum
# format, upserted so a re-ship replaces its line. Then verified through the
# download host like everything else here — the file the user fetches, not
# the one that was written.
#   record_sha256 <entry> <label> <sha> <path-relative-to-downloads>
record_sha256() {
	local entry="$1" label="$2" sha="$3" rel="$4"
	ssh_to "$entry" "set -e
		cd $INSTALL_DIR/downloads
		{ [ -f SHA256SUMS.txt ] && awk -v r='$rel' '\$2 != r' SHA256SUMS.txt || true; echo '$sha  $rel'; } | sort -k2 > SHA256SUMS.txt.new
		mv SHA256SUMS.txt.new SHA256SUMS.txt
		chmod 644 SHA256SUMS.txt"
	local served
	served="$(remote_body "$entry" "$DOWNLOAD_HOST" /SHA256SUMS.txt || true)"
	if printf '%s\n' "$served" | grep -qF "$sha  $rel"; then
		echo "PASS  $label SHA256SUMS.txt lists $rel"
	else
		echo "FAIL  $label SHA256SUMS.txt does not list $rel with the shipped hash"
		FAILED+=("$label:sha256sums")
	fi
}

# The release notes and the privacy statement ship beside the installers, so
# the download page links files this deployment serves rather than a
# repository the operator may not own — a fork's users should read the fork's
# changelog. Served as plain text by deploy/download-site/Caddyfile.snippet.
ship_release_docs() {
	local entry="$1" f
	for f in CHANGELOG.md docs/PRIVACY.md; do
		if [ ! -f "$HERE/../../$f" ]; then
			echo "WARN  $f not found in this checkout; the download page's link to it will 404"
			continue
		fi
		scp_to "$entry" "$HERE/../../$f" "${entry#*:}:$INSTALL_DIR/downloads/$(basename "$f")"
		ssh_to "$entry" "chmod 644 $INSTALL_DIR/downloads/$(basename "$f")"
	done
}

# Run curl ON the target host against ITS OWN loopback, not from wherever
# this script happens to execute.
#
# The first version verified with `curl --resolve host:443:<box-ip>` run from
# the CALLER's machine — and every box here has the Cloudflare origin lock
# applied (deploy/cloudflare/origin-firewall.sh), which exists specifically to
# drop non-Cloudflare traffic on 80/443. That made verification depend on the
# caller's current source IP happening to be exempt, which it never durably
# is. Confirmed live: a caller whose IP had simply changed since an earlier,
# unrelated check got a connection timeout against a host that was actually
# completely healthy — indistinguishable from a real outage from the output
# alone. Piped through `| grep | head`/`| sha256sum`, curl's own timeout
# (nonzero) got masked by `pipefail`'s "last command in the pipe wins" rule,
# since head/sha256sum both exit 0 on empty input — so the failure surfaced as
# a silent `set -e` abort with no message, not a clear error.
#
# Loopback traffic never crosses the public interface the origin lock
# filters, so this is deterministic regardless of whatever network the
# tester's own machine is on.
remote_body() {
	local entry="$1" host="$2" path="$3"
	ssh_to "$entry" "curl -s $CURL_TLS --resolve '${host}:443:127.0.0.1' 'https://${host}${path}' --max-time 20"
}
# Confirms the box we just shipped to is the one whose Caddy answers, by
# reading the $HOST_HEADER label it sets on itself. Catches a host whose
# Caddy is serving a DIFFERENT vhost config than expected.
remote_host_label() {
	local entry="$1"
	ssh_to "$entry" "curl -s $CURL_TLS -I --resolve '$API_HOST:443:127.0.0.1' https://$API_HOST/ --max-time 20 \
		| grep -i '^$HOST_HEADER:' | cut -d' ' -f2- | tr -d '\r\n'"
}
# The one property `-k` throws away: WHICH certificate the box is serving.
#
# The self-checks deliberately skip verification (see the CURL_TLS block), so
# nothing else here would notice a host answering on 443 with a certificate for
# somebody else's name — a stray vhost, a half-finished migration, a box that
# was re-imaged and picked up a default. This asserts the name without needing
# the issuing CA in a trust store, which is exactly the gap.
#
# A wildcard is accepted, because that is what a Cloudflare Origin CA
# certificate normally carries: `example.com, *.example.com` covers
# `chat.example.com` and matching only the exact name would fail every
# perfectly healthy host of that shape.
remote_cert_names() {
	local entry="$1" host="$2"
	ssh_to "$entry" "command -v openssl >/dev/null 2>&1 || exit 3
		echo | openssl s_client -connect 127.0.0.1:443 -servername '$host' 2>/dev/null \
			| openssl x509 -noout -subject -ext subjectAltName 2>/dev/null"
}

remote_code() {
	local entry="$1" host="$2" path="$3"
	ssh_to "$entry" "curl -s $CURL_TLS -o /dev/null -w '%{http_code}' --resolve '${host}:443:127.0.0.1' 'https://${host}${path}' --max-time 20"
}

# The bytes a phone would download from the download host, hashed ON the host
# and compared with the bundle that was signed. The three OTA paths used to
# ask only for a 200, so a host answering the bundle's URL with OTHER bytes (a
# per-path reroot or rewrite in a hand-edited Caddyfile, while SHA256SUMS.txt
# still came from the right root) read as shipped while every phone refused
# the update. The installer and APK paths already compared hashes; this is
# the same check. BOTH must hold: the status first, because the hash alone
# passed a proxy that answers the right archive under a 404 or 500 (the body
# matches; the phone's downloader refuses anything but a 200), and the bytes,
# because a 200 alone passed OTHER bytes.
#   verify_served_bundle <entry> <label> <what> <path under downloads> <local sha> <FAILED id>
verify_served_bundle() {
	local entry="$1" label="$2" what="$3" rel="$4" sha="$5" id="$6" served code
	code="$(remote_code "$entry" "$DOWNLOAD_HOST" "/$rel" || true)"
	if [ "$code" != "200" ]; then
		echo "FAIL  $label $what answered HTTP ${code:-<none>}, not 200, at https://$DOWNLOAD_HOST/$rel:"
		echo "      a phone's downloader refuses anything but a 200, whatever the body is"
		FAILED+=("$label:$id")
		return
	fi
	served="$(ssh_to "$entry" "curl -s $CURL_TLS --resolve '$DOWNLOAD_HOST:443:127.0.0.1' 'https://$DOWNLOAD_HOST/$rel' --max-time 120 | sha256sum | cut -d' ' -f1" || true)"
	if [ "$served" = "$sha" ]; then
		echo "PASS  $label $what served byte-identical ($sha)"
	else
		echo "FAIL  $label $what served sha256 ${served:-<none>} (HTTP $code), expected $sha:"
		echo "      https://$DOWNLOAD_HOST/$rel is not the bundle that was signed, and every phone will refuse it"
		FAILED+=("$label:$id")
	fi
}

cmd_webapp() {
	local tarball="${1:?usage: dual-ship.sh webapp <tarball>}"
	# The API base is BAKED at build time from frontend/.env.production, which
	# is GITIGNORED — a build from a fresh clone/worktree silently falls back
	# to localhost:3000 and every login breaks with "failed to fetch". Shipped
	# exactly that way as 0.8.24/0.8.25 on 2026-08-03 (web, desktop AND mobile
	# broken until a rebuilt 0.8.26): the hash verification below can't catch
	# it, because the hash of a wrong build matches itself. Refuse any bundle
	# whose index.html entry chunk doesn't name the production API. The mobile
	# OTA can't be checked here (it arrives pre-encrypted) but is zipped from
	# the same dist/, so this gate covers it in practice — build webapp first.
	# grep -c, NOT grep -q: -q exits at the first match and SIGPIPEs tar, and
	# under `pipefail` that reads as a failed pipeline — the first version of
	# this guard refused every GOOD bundle. -c drains the stream to EOF.
	local entry_rel matches
	entry_rel="$(tar xzOf "$tarball" ./index.html 2>/dev/null | grep -oE 'assets/index-[A-Za-z0-9_-]+\.js' | head -1 || true)"
	matches="$(tar xzOf "$tarball" "./${entry_rel:-nonexistent}" 2>/dev/null | grep -c "$API_HOST" || true)"
	if [ -z "$entry_rel" ] || [ "${matches:-0}" -eq 0 ]; then
		echo "REFUSING to ship: bundle entry '${entry_rel:-<none found>}' does not contain $API_HOST."
		echo "Was it built without frontend/.env.production (gitignored — fresh clones/worktrees lack it)?"
		exit 1
	fi
	echo "PASS  bundle preflight: entry $entry_rel bakes the production API base ($matches occurrences)"
	# Púca Notes is a SECOND page in the same tarball (dist/notes/, its own
	# build — vite.notes.config.ts), with its own entry chunk that the check
	# above never looks at. Same failure shape, same refusal: a Notes page built
	# against localhost would sign nobody in. The page is REQUIRED: the ship
	# below empties webapp/ before it extracts, so a tarball without notes/
	# would DELETE the live page the download page links, the Tasks view opens
	# and docs/NOTES.md points people at. Its asset paths are /notes/assets/...
	local notes_entry notes_matches
	notes_entry="$(tar xzOf "$tarball" ./notes/index.html 2>/dev/null | grep -oE 'assets/index-[A-Za-z0-9_-]+\.js' | head -1 || true)"
	if [ -z "$notes_entry" ]; then
		echo "REFUSING to ship: the tarball carries no Notes page (./notes/index.html naming an entry chunk)."
		echo "This ship empties webapp/ first, so it would delete the live /notes/ page. Build with"
		echo "'npm run build' (it runs vite.notes.config.ts too) and tar dist/ again."
		exit 1
	fi
	if [ -n "$notes_entry" ]; then
		notes_matches="$(tar xzOf "$tarball" "./notes/$notes_entry" 2>/dev/null | grep -c "$API_HOST" || true)"
		if [ "${notes_matches:-0}" -eq 0 ]; then
			echo "REFUSING to ship: Notes entry 'notes/$notes_entry' does not contain $API_HOST."
			echo "Was the Notes build (vite.notes.config.ts) run without frontend/.env.production?"
			exit 1
		fi
		echo "PASS  bundle preflight: Notes entry notes/$notes_entry bakes the production API base ($notes_matches occurrences)"
	fi
	local local_sha
	local_sha="$(sha256sum "$tarball" | cut -d' ' -f1)"
	for entry in "${HOSTS[@]}"; do
		local label; label="$(label_of "$entry")"
		echo "=== webapp -> $label ==="
		scp_to "$entry" "$tarball" "${entry#*:}:/tmp/webapp-dual.tar.gz"
		ssh_to "$entry" 'set -e
			cd '"$INSTALL_DIR"'
			[ -d webapp ] && cp -a webapp "webapp.bak-dual-$(date +%Y%m%d-%H%M%S)"
			rm -rf webapp/*
			tar xzf /tmp/webapp-dual.tar.gz -C webapp --no-same-owner
			find webapp -exec touch {} +
			rm -f /tmp/webapp-dual.tar.gz'
		# Find-then-hash runs entirely ON the host over loopback, in one SSH
		# call — never as a multi-step pipeline on the machine running this
		# script (see remote_body's header for why that was unreliable).
		local served_sha local_entry_sha entry_js
		served_sha="$(ssh_to "$entry" '
			JS=$(curl -s '"$CURL_TLS"' --resolve '"$APP_HOST"':443:127.0.0.1 https://'"$APP_HOST"'/ --max-time 20 \
				| grep -oE "assets/index-[A-Za-z0-9_-]+\.js" | head -1)
			curl -s '"$CURL_TLS"' --resolve '"$APP_HOST"':443:127.0.0.1 "https://'"$APP_HOST"'/$JS" --max-time 20 | sha256sum | cut -d" " -f1
			echo "$JS" >&2
		' 2>/tmp/dual-ship-entry-js)"
		entry_js="$(cat /tmp/dual-ship-entry-js 2>/dev/null)"; rm -f /tmp/dual-ship-entry-js
		local_entry_sha="$(tar xzOf "$tarball" "./$entry_js" 2>/dev/null | sha256sum | cut -d' ' -f1 || echo mismatch)"
		if [ -n "$entry_js" ] && [ "$served_sha" = "$local_entry_sha" ]; then
			echo "PASS  $label serving $entry_js (hash matches)"
		else
			echo "FAIL  $label — served hash does not match the tarball (bundle: '${entry_js:-<none found>}')"
			FAILED+=("$label:webapp")
		fi
	done
}

# The manifest's version is a hand-typed argument with no tie to the bytes it
# points at, and the installed app records that label as "what I am now
# running": one slip — or a compromised host attaching a higher number to an
# old signed bundle — read every genuine later release as "already have it"
# and locked the phone out of OTA until an APK reinstall (0.9.810 audit,
# C-04). encrypt-bundle.mjs writes the bundle's OWN version beside it
# (`<bundle>.version`, from the version.json vite emits); this is the one
# place the two can be compared that no OTA can replace, so refuse here.
refuse_mislabelled_bundle() {
	local bundle="$1" version="$2" built
	if [ -f "$bundle.version" ]; then
		built="$(tr -d '[:space:]' < "$bundle.version")"
		[ "$built" = "$version" ] || {
			echo "REFUSING: the manifest says $version but $bundle was built as $built (per $bundle.version)."
			echo "Pass the version the bundle was built with, or rebuild the bundle."
			exit 1
		}
	elif [ "${PUCA_ALLOW_UNVERIFIED_BUNDLE:-0}" = "1" ]; then
		echo "WARNING: shipping $bundle with NO .version sidecar — the manifest version $version is"
		echo "         not verified against the bytes (PUCA_ALLOW_UNVERIFIED_BUNDLE=1)."
	else
		# Fail closed, like the two length checks above: an optional check is one
		# that is not running on the day it matters.
		echo "REFUSING: no $bundle.version sidecar, so the manifest version $version is not tied to"
		echo "the bytes. Rebuild through encrypt-bundle.mjs (its 4th argument is the build's"
		echo "version.json), or re-run with PUCA_ALLOW_UNVERIFIED_BUNDLE=1 to accept an unverified label."
		exit 1
	fi
}

# WHICH APP a signed bundle is for. encrypt-bundle.mjs writes `<bundle>.channel`
# ("puca", or "notes" with --notes). Púca's OTA must never carry the Notes app's
# bundle and the Notes OTA must never carry Púca's: the two apps embed different
# keys, so the phones would refuse the bundle anyway — this refuses it HERE,
# before a manifest nobody can use is published. An absent sidecar reads as
# "puca" (every bundle signed before the sidecar existed was a Púca one) for
# the Púca channels, and as a refusal for the Notes one.
refuse_wrong_channel() {
	local bundle="$1" want="$2" got
	if [ ! -f "$bundle.channel" ]; then
		if [ "$want" = "puca" ]; then return 0; fi
		echo "REFUSING: no $bundle.channel, so nothing says this is a Púca Notes bundle."
		echo "Sign it with: node deploy/mobile/encrypt-bundle.mjs --notes <zip> <notes key> <out.enc.zip> <version.json>"
		exit 1
	fi
	got="$(tr -d '[:space:]' < "$bundle.channel")"
	if [ "$got" != "$want" ]; then
		echo "REFUSING: $bundle was signed for the '$got' app (per $bundle.channel), and this subcommand ships '$want'."
		[ "$got" = "notes" ] && echo "Ship a Púca Notes bundle with: dual-ship.sh mobile-notes ..."
		[ "$want" = "notes" ] && echo "Ship a Púca bundle with: dual-ship.sh mobile / mobile-lite ..."
		exit 1
	fi
}

# The signature must verify under the public key the TARGET app embeds — the
# check each phone's updater makes, run here before anything is uploaded.
# Two keys exist now (Púca's and Púca Notes'), both RSA-2048, so the length
# checks above cannot tell them apart; a bundle signed with the other app's
# key passes those and is then refused by every phone.
refuse_unverifiable_bundle() {
	local bundle="$1" session_key="$2" checksum="$3" config="$4" app="$5" out
	if ! command -v node >/dev/null 2>&1; then
		echo "REFUSING: node is not on PATH, and it is needed to verify $bundle against $config."
		exit 1
	fi
	if ! out="$(node "$HERE/../mobile/verify-bundle.mjs" "$bundle" "$session_key" "$checksum" "$config" 2>&1)"; then
		echo "REFUSING: $bundle does not verify under the key $app embeds ($config):"
		printf '%s\n' "$out" | sed 's/^/  /'
		echo "Re-sign it with $app's private key (deploy/mobile/README.md)."
		exit 1
	fi
	echo "PASS  $out"
}

# a > b, both MAJOR.MINOR.PATCH (sort -V, as check-versions.sh does).
ver_gt() { [ "$1" != "$2" ] && [ "$(printf '%s\n%s\n' "$1" "$2" | sort -V | tail -1)" = "$1" ]; }

# The native.min a ?variant=notes answer carries — only from a manifest TAGGED
# "variant":"notes" (an old backend answers with Púca's, which has none).
# Empty when there is none.
notes_served_min() {
	local body="$1" tagged
	# grep -c, not -q: -q SIGPIPEs the writer under pipefail.
	tagged="$(printf '%s' "$body" | grep -cE '"variant"[[:space:]]*:[[:space:]]*"notes"' || true)"
	[ "${tagged:-0}" -gt 0 ] || return 0
	printf '%s' "$body" | grep -oE '"min"[[:space:]]*:[[:space:]]*"[0-9]+\.[0-9]+\.[0-9]+"' | head -1 | grep -oE '[0-9]+\.[0-9]+\.[0-9]+' || true
}

# The native.version (the newest native APK) a TAGGED ?variant=notes answer
# carries, from inside its "native" block — the manifest's own top-level
# "version" is the bundle's. The file is served as written, over several
# lines, so it is flattened first. Empty when there is none.
notes_served_native_version() {
	local body="$1" tagged
	tagged="$(printf '%s' "$body" | grep -cE '"variant"[[:space:]]*:[[:space:]]*"notes"' || true)"
	[ "${tagged:-0}" -gt 0 ] || return 0
	printf '%s' "$body" | tr -d '\r\n' | grep -oE '"native"[[:space:]]*:[[:space:]]*[{][^}]*[}]' | head -1 \
		| grep -oE '"version"[[:space:]]*:[[:space:]]*"[0-9]+\.[0-9]+\.[0-9]+"' | head -1 | grep -oE '[0-9]+\.[0-9]+\.[0-9]+' || true
}

cmd_mobile() {
	local bundle="${1:?enc bundle}" version="${2:?version}" session_key="${3:?sessionKey}" checksum="${4:?checksum}"
	# Same lengths verify.sh and the original ship enforce — a manifest with
	# either wrong silently ships an unusable OTA every installed app rejects.
	[ "${#session_key}" -eq 369 ] || { echo "REFUSING: sessionKey is ${#session_key} chars, expected 369"; exit 1; }
	[ "${#checksum}" -eq 512 ] || { echo "REFUSING: checksum is ${#checksum} chars, expected 512"; exit 1; }
	refuse_mislabelled_bundle "$bundle" "$version"
	refuse_wrong_channel "$bundle" puca
	refuse_unverifiable_bundle "$bundle" "$session_key" "$checksum" "$HERE/../../frontend/capacitor.config.ts" "Púca"
	ensure_download_dirs
	local bundle_sha; bundle_sha="$(sha256sum "$bundle" | cut -d' ' -f1)"
	for entry in "${HOSTS[@]}"; do
		local label; label="$(label_of "$entry")"
		echo "=== mobile OTA $version -> $label ==="
		scp_to "$entry" "$bundle" "${entry#*:}:$INSTALL_DIR/downloads/mobile/$MOBILE_BUNDLE_PREFIX-$version.enc.zip"
		record_sha256 "$entry" "$label" "$bundle_sha" "mobile/$MOBILE_BUNDLE_PREFIX-$version.enc.zip"
		ssh_to "$entry" "set -e
			cd $INSTALL_DIR
			[ -f mobile-update.json ] && cp -a mobile-update.json mobile-update.json.bak-dual-\$(date +%Y%m%d-%H%M%S)
			cat > mobile-update.json <<'MEOF'
{
  \"version\": \"$version\",
  \"url\": \"https://$DOWNLOAD_HOST/mobile/$MOBILE_BUNDLE_PREFIX-$version.enc.zip\",
  \"sessionKey\": \"$session_key\",
  \"checksum\": \"$checksum\",
  \"variant\": \"full\"
}
MEOF
			chown $SERVICE_USER:$SERVICE_USER mobile-update.json"
		local check seen_version
		check="$(remote_body "$entry" "$API_HOST" /api/mobile-updates/check)"
		seen_version="$(printf '%s' "$check" | grep -oE '"version":[[:space:]]*"[^"]*"' | head -1 | grep -oE '[0-9][0-9.]*' | head -1 || true)"
		if [ "$seen_version" = "$version" ]; then
			echo "PASS  $label OTA endpoint reports $seen_version"
		else
			echo "FAIL  $label OTA endpoint reports '$seen_version', expected $version"
			FAILED+=("$label:mobile")
		fi
		verify_served_bundle "$entry" "$label" "bundle" "mobile/$MOBILE_BUNDLE_PREFIX-$version.enc.zip" "$bundle_sha" mobile-bundle
	done
}

# Same shape as cmd_mobile, for the build with no remote control. Writes a
# SEPARATE manifest (mobile-update-lite.json) that only
# GET /api/mobile-updates/check?variant=lite serves — see
# src/update_routes.rs. Never touches mobile-update.json or the full bundle,
# so running this alone cannot regress an existing full install.
#
# The "variant":"lite" field in the manifest is what the app's own
# bundleVariantMatches (frontend/src/components/updateGate.utils.ts) checks
# before installing ANY downloaded bundle — belt and braces on top of the
# endpoint split: even a manifest served from the wrong file, or copy-pasted
# by hand, still gets refused client-side if the tag doesn't match the build
# that's asking.
cmd_mobile_lite() {
	local bundle="${1:?enc bundle}" version="${2:?version}" session_key="${3:?sessionKey}" checksum="${4:?checksum}"
	[ "${#session_key}" -eq 369 ] || { echo "REFUSING: sessionKey is ${#session_key} chars, expected 369"; exit 1; }
	[ "${#checksum}" -eq 512 ] || { echo "REFUSING: checksum is ${#checksum} chars, expected 512"; exit 1; }
	refuse_mislabelled_bundle "$bundle" "$version"
	refuse_wrong_channel "$bundle" puca
	refuse_unverifiable_bundle "$bundle" "$session_key" "$checksum" "$HERE/../../frontend/capacitor.config.ts" "Púca"
	ensure_download_dirs
	local bundle_sha; bundle_sha="$(sha256sum "$bundle" | cut -d' ' -f1)"
	for entry in "${HOSTS[@]}"; do
		local label; label="$(label_of "$entry")"
		echo "=== mobile OTA (lite) $version -> $label ==="
		# Snapshot the FULL endpoint before touching anything, so "the full
		# channel was not disturbed" can be PROVEN by comparison afterwards.
		# The first version of this check accepted any 200-or-404 answer —
		# and 404 is exactly what a deleted full manifest produces, so it
		# could not detect the one regression it existed to rule out.
		local full_before full_after
		full_before="$(remote_code "$entry" "$API_HOST" /api/mobile-updates/check):$(remote_body "$entry" "$API_HOST" /api/mobile-updates/check)"
		scp_to "$entry" "$bundle" "${entry#*:}:$INSTALL_DIR/downloads/mobile/$MOBILE_BUNDLE_PREFIX_LITE-$version.enc.zip"
		record_sha256 "$entry" "$label" "$bundle_sha" "mobile/$MOBILE_BUNDLE_PREFIX_LITE-$version.enc.zip"
		ssh_to "$entry" "set -e
			cd $INSTALL_DIR
			[ -f mobile-update-lite.json ] && cp -a mobile-update-lite.json mobile-update-lite.json.bak-dual-\$(date +%Y%m%d-%H%M%S)
			cat > mobile-update-lite.json <<'MEOF'
{
  \"version\": \"$version\",
  \"url\": \"https://$DOWNLOAD_HOST/mobile/$MOBILE_BUNDLE_PREFIX_LITE-$version.enc.zip\",
  \"sessionKey\": \"$session_key\",
  \"checksum\": \"$checksum\",
  \"variant\": \"lite\"
}
MEOF
			chown $SERVICE_USER:$SERVICE_USER mobile-update-lite.json"
		local check seen_version tag_hits
		check="$(remote_body "$entry" "$API_HOST" "/api/mobile-updates/check?variant=lite")"
		seen_version="$(printf '%s' "$check" | grep -oE '"version":[[:space:]]*"[^"]*"' | head -1 | grep -oE '[0-9][0-9.]*' | head -1 || true)"
		# The version alone cannot prove the LITE manifest answered: both
		# variants ship the same version number, so a backend that predates
		# the variant-aware route ignores the query param, serves the FULL
		# manifest, and still matches on version — a false PASS while every
		# lite phone silently stops updating (the client refuses a full
		# manifest, fail-closed, and is then never offered anything else).
		# The variant tag is the only discriminator, so demand it.
		# grep -c, not -q: -q SIGPIPEs the writer under pipefail (see the
		# webapp preflight above for the history).
		tag_hits="$(printf '%s' "$check" | grep -cE '"variant"[[:space:]]*:[[:space:]]*"lite"' || true)"
		if [ "$seen_version" != "$version" ]; then
			echo "FAIL  $label lite OTA endpoint reports '$seen_version', expected $version"
			FAILED+=("$label:mobile-lite")
		elif [ "${tag_hits:-0}" -eq 0 ]; then
			echo "FAIL  $label ?variant=lite answered version $seen_version WITHOUT \"variant\":\"lite\" —"
			echo "      this host's backend predates the variant-aware route and is serving the FULL"
			echo "      manifest on the lite channel. Ship the backend here, then re-run mobile-lite."
			FAILED+=("$label:mobile-lite-variant")
		else
			echo "PASS  $label lite OTA endpoint reports $seen_version with variant:lite"
		fi
		# Confirm the FULL endpoint was NOT disturbed by this ship — the two
		# manifests live in different files specifically so one can never
		# clobber the other, and comparing the endpoint's answer before vs
		# after is what actually proves that in practice, rather than by
		# inspecting the code. (Status-only checks cannot: a deleted full
		# manifest and a never-shipped one both answer 404.)
		full_after="$(remote_code "$entry" "$API_HOST" /api/mobile-updates/check):$(remote_body "$entry" "$API_HOST" /api/mobile-updates/check)"
		if [ "$full_after" = "$full_before" ]; then
			echo "PASS  $label full OTA endpoint undisturbed"
		else
			echo "FAIL  $label full OTA endpoint CHANGED during a lite ship (HTTP ${full_before%%:*} -> ${full_after%%:*}; bodies compared)"
			FAILED+=("$label:mobile-lite-isolation")
		fi
		verify_served_bundle "$entry" "$label" "lite bundle" "mobile/$MOBILE_BUNDLE_PREFIX_LITE-$version.enc.zip" "$bundle_sha" mobile-lite-bundle
	done
}

# Púca Notes' Android app: its OWN OTA channel. Same shape as cmd_mobile_lite,
# with three differences that are the point of it:
#   - the bundle must be a Notes one: `<bundle>.channel` = notes, and it must
#     verify under the key frontend/notes-app/capacitor.config.ts embeds (a
#     different key from Púca's);
#   - the manifest goes to mobile-update-notes.json, which only
#     GET /api/mobile-updates/check?variant=notes serves (src/update_routes.rs),
#     tagged "variant":"notes" — the Notes app refuses anything else, and a
#     backend that predates the route answers ?variant=notes with Púca's FULL
#     manifest, which is why the tag is DEMANDED below, not just the version;
#   - the manifest ALWAYS carries a "native" block saying which APK the bundle
#     needs:
#       min      the oldest Notes APK that can run this bundle. NOT a flag: it
#                comes from the bundle's `.native-min` sidecar, which
#                encrypt-bundle.mjs --notes writes from the build's
#                version.json, which the build takes from the TRACKED
#                frontend/notes-app/native-min.json. It used to be a
#                --native-min flag, which applied only to the release that
#                passed it: the next release, shipped without the flag,
#                published no floor and old APKs applied web code calling a
#                plugin they lacked. It is refused when newer than the release
#                (every Notes app would refuse the update), and when LOWER than
#                what any host already serves, unless --lower-native-min says
#                that is deliberate (a floor raised by mistake).
#       version  the newest Notes APK whose NATIVE layer changed — the app's
#                "A new Púca Notes app (X) is available" nudge. NOT a flag (a
#                stray --native-version is ignored with a warning): it
#                comes from the bundle's `.native-latest` sidecar, which
#                encrypt-bundle.mjs --notes writes from the build's
#                version.json, which takes it from native-min.json "latest"
#                (sealed to a fingerprint of the native layer by
#                frontend/scripts/notes-native-min.mjs). It used to be
#                `--native-version "$VER"` on every release, and every release
#                rebuilds the APK, so every installed app was told to reinstall
#                every release although almost none changed natively. Refused
#                when newer than the release (no such APK is on the page) or
#                older than its own min. It MAY be lower than a host serves:
#                the first release after the change publishes 0.9.827 where
#                hosts served 0.9.830, and that is the fix, not a regression.
#     download_url points at the page's #notes-app section.
# Never touches mobile-update.json or mobile-update-lite.json, and PROVES it by
# comparing both endpoints before and after.
cmd_mobile_notes() {
	local bundle="${1:?usage: dual-ship.sh mobile-notes <enc.zip> <version> <sessionKey> <checksum> [--lower-native-min]}"
	local version="${2:?version}" session_key="${3:?sessionKey}" checksum="${4:?checksum}"
	shift 4
	local native_min="" native_version="" lower_native_min=0
	while [ $# -gt 0 ]; do
		case "$1" in
			--native-version)
				# TRANSITION: ignored, loudly, not refused. The out-of-repo
				# release tools pass --native-version "$VER", and mobile-notes is
				# the LAST step of their ship-clients.sh: a refusal here would
				# abort a release after every other surface had shipped. Once
				# they stop passing it (release-tools.patch), make this a
				# refusal like --native-min below.
				[ $# -ge 2 ] && [ -n "$2" ] || { echo "REFUSING: --native-version needs a value (and is ignored anyway: see below)"; exit 2; }
				# A following flag is not a value: swallowing it as one would
				# silently drop e.g. --lower-native-min.
				case "$2" in --*) echo "REFUSING: --native-version needs a value, got the flag '$2'"; exit 2 ;; esac
				echo "WARNING: --native-version $2 IGNORED. native.version is the newest Notes APK whose NATIVE layer changed,"
				echo "         recorded as \"latest\" in frontend/notes-app/native-min.json; it rides in $bundle.native-latest."
				echo "         Passing the release number told every installed Notes app to reinstall after every release."
				echo "         Stop passing it: a later release refuses it."
				shift 2 ;;
			--lower-native-min) lower_native_min=1; shift ;;
			--native-min)
				echo "REFUSING: --native-min is gone. The floor is frontend/notes-app/native-min.json: raise \"min\" there,"
				echo "rebuild (node scripts/build-notes-app.mjs --ota) and re-sign; it rides in $bundle.native-min."
				exit 2 ;;
			*) echo "REFUSING: unknown option '$1' (expected --lower-native-min)"; exit 2 ;;
		esac
	done
	: "${MOBILE_BUNDLE_PREFIX_NOTES:?MOBILE_BUNDLE_PREFIX_NOTES is not set in hosts.conf (see hosts.conf.example)}"
	# Every value below is pasted into a JSON file on the host: hold each one
	# to the shape it must have, so nothing else can ride along.
	[[ "$version" =~ ^[0-9]+\.[0-9]+\.[0-9]+$ ]] || { echo "REFUSING: '$version' is not a MAJOR.MINOR.PATCH version"; exit 1; }
	[ "${#session_key}" -eq 369 ] || { echo "REFUSING: sessionKey is ${#session_key} chars, expected 369"; exit 1; }
	[ "${#checksum}" -eq 512 ] || { echo "REFUSING: checksum is ${#checksum} chars, expected 512"; exit 1; }
	[[ "$session_key" =~ ^[A-Za-z0-9+/=]+:[A-Za-z0-9+/=]+$ ]] || { echo "REFUSING: sessionKey is not base64:base64"; exit 1; }
	[[ "$checksum" =~ ^[0-9a-f]+$ ]] || { echo "REFUSING: checksum is not lowercase hex"; exit 1; }
	refuse_mislabelled_bundle "$bundle" "$version"
	refuse_wrong_channel "$bundle" notes
	refuse_unverifiable_bundle "$bundle" "$session_key" "$checksum" "$HERE/../../frontend/notes-app/capacitor.config.ts" "the Púca Notes app"
	# The native floor rides with the bundle; see the header above.
	if [ ! -f "$bundle.native-min" ]; then
		echo "REFUSING: no $bundle.native-min, so nothing says which Notes APKs can run this bundle."
		echo "Rebuild (cd frontend && node scripts/build-notes-app.mjs --ota) and re-sign with encrypt-bundle.mjs --notes."
		exit 1
	fi
	native_min="$(tr -d '[:space:]' < "$bundle.native-min")"
	[[ "$native_min" =~ ^[0-9]+\.[0-9]+\.[0-9]+$ ]] || { echo "REFUSING: $bundle.native-min says '$native_min', not a MAJOR.MINOR.PATCH version"; exit 1; }
	# Neither may be newer than the release: a typo (0.9.9160) or the NEXT
	# version would make every Notes install show "install the new app" and
	# never apply an update — and nothing else would ever notice.
	if ver_gt "$native_min" "$version"; then
		echo "REFUSING: native.min $native_min (from $bundle.native-min) is newer than this release ($version)."
		echo "Every Púca Notes app would refuse the update. Fix frontend/notes-app/native-min.json, rebuild and re-sign."
		exit 1
	fi
	# The newest native APK rides with the bundle the same way; see the header.
	if [ ! -f "$bundle.native-latest" ]; then
		echo "REFUSING: no $bundle.native-latest, so nothing says which Notes APK is the newest one worth installing."
		echo "Rebuild (cd frontend && node scripts/build-notes-app.mjs --ota) and re-sign with encrypt-bundle.mjs --notes."
		exit 1
	fi
	native_version="$(tr -d '[:space:]' < "$bundle.native-latest")"
	[[ "$native_version" =~ ^[0-9]+\.[0-9]+\.[0-9]+$ ]] || { echo "REFUSING: $bundle.native-latest says '$native_version', not a MAJOR.MINOR.PATCH version"; exit 1; }
	if ver_gt "$native_version" "$version"; then
		echo "REFUSING: native.version $native_version (from $bundle.native-latest) is newer than this release ($version): no such APK is on the page."
		echo "Fix frontend/notes-app/native-min.json \"latest\", rebuild and re-sign."
		exit 1
	fi
	if ver_gt "$native_min" "$native_version"; then
		echo "REFUSING: native.version $native_version (from $bundle.native-latest) is older than its native.min $native_min:"
		echo "the floor is itself a native change. Re-record frontend/notes-app/native-min.json \"latest\", rebuild and re-sign."
		exit 1
	fi
	# Deliberately NO "only goes up" rule here, unlike native.min: a lower
	# native.version than a host serves is what ends the per-release nudge.

	# The floor only goes UP. Read what every host serves now, BEFORE writing
	# anywhere: lowering it re-exposes every APK between the two versions to
	# web code calling a plugin they do not have.
	# A host that cannot be read cannot be proved safe: refuse rather than
	# guess. curl -s exits 0 on ANY status, so the status is read first. 404
	# means the backend has no manifest it can serve: EITHER no Notes manifest
	# yet (no floor to keep) OR a file it could not parse (src/update_routes.rs
	# answers 404 for both), and a corrupt manifest still carried a floor, so a
	# 404 probes the file and its presence refuses. 200 must carry a JSON
	# manifest; a 502/503 or an HTML error page from a backend mid-restart
	# proves nothing and used to read as "no floor".
	local entry served_code served_body served_min probe lowered=() json_re='^[[:space:]]*[{]'
	for entry in "${HOSTS[@]}"; do
		if ! served_code="$(remote_code "$entry" "$API_HOST" '/api/mobile-updates/check?variant=notes')"; then
			echo "REFUSING: could not read $(label_of "$entry")'s current Notes manifest, so nothing proves this release keeps its native.min."
			exit 1
		fi
		case "$served_code" in
			404)
				probe="$(ssh_to "$entry" "test -e '$INSTALL_DIR/mobile-update-notes.json' && echo present || echo absent")" || probe=""
				case "$probe" in
					absent) served_body="" ;;
					present)
						echo "REFUSING: $(label_of "$entry") answers 404 for its Notes manifest, but $INSTALL_DIR/mobile-update-notes.json exists on it: a manifest the backend cannot parse still carried a floor, and nothing proves this release keeps it."
						exit 1 ;;
					*)
						echo "REFUSING: could not tell whether $(label_of "$entry") has a Notes manifest file ($INSTALL_DIR/mobile-update-notes.json), so nothing proves this release keeps its native.min."
						exit 1 ;;
				esac ;;
			200)
				if ! served_body="$(remote_body "$entry" "$API_HOST" '/api/mobile-updates/check?variant=notes')"; then
					echo "REFUSING: could not read $(label_of "$entry")'s current Notes manifest, so nothing proves this release keeps its native.min."
					exit 1
				fi
				if [[ ! "$served_body" =~ $json_re ]]; then
					echo "REFUSING: $(label_of "$entry") answered its Notes manifest with something that is not JSON, so nothing proves this release keeps its native.min."
					exit 1
				fi ;;
			*)
				echo "REFUSING: $(label_of "$entry") answered HTTP ${served_code:-<none>} for its current Notes manifest (expected 200, or 404 before the first Notes OTA)."
				echo "Nothing proves this release keeps its native.min; wait for the host to answer and re-run."
				exit 1 ;;
		esac
		served_min="$(notes_served_min "$served_body")"
		if [ -n "$served_min" ] && ver_gt "$served_min" "$native_min"; then
			lowered+=("$(label_of "$entry") serves $served_min")
		fi
	done
	if [ "${#lowered[@]}" -gt 0 ]; then
		if [ "$lower_native_min" != 1 ]; then
			echo "REFUSING: this bundle's native.min $native_min is LOWER than a host already serves (${lowered[*]})."
			echo "Every APK in between would apply web code that calls a plugin it lacks. If the old floor was a mistake,"
			echo "re-run with --lower-native-min; otherwise raise frontend/notes-app/native-min.json, rebuild and re-sign."
			exit 1
		fi
		echo "WARNING: lowering native.min to $native_min (${lowered[*]}) — --lower-native-min was passed."
	fi
	local native_json=",
  \"native\": {
    \"min\": \"$native_min\",
    \"version\": \"$native_version\",
    \"download_url\": \"https://$DOWNLOAD_HOST/#notes-app\"
  }"
	ensure_download_dirs
	local bundle_sha; bundle_sha="$(sha256sum "$bundle" | cut -d' ' -f1)"
	for entry in "${HOSTS[@]}"; do
		local label; label="$(label_of "$entry")"
		echo "=== mobile OTA (Púca Notes) $version -> $label ==="
		local others_before others_after
		others_before="$(remote_code "$entry" "$API_HOST" /api/mobile-updates/check):$(remote_body "$entry" "$API_HOST" /api/mobile-updates/check)|$(remote_code "$entry" "$API_HOST" '/api/mobile-updates/check?variant=lite'):$(remote_body "$entry" "$API_HOST" '/api/mobile-updates/check?variant=lite')"
		scp_to "$entry" "$bundle" "${entry#*:}:$INSTALL_DIR/downloads/mobile/$MOBILE_BUNDLE_PREFIX_NOTES-$version.enc.zip"
		record_sha256 "$entry" "$label" "$bundle_sha" "mobile/$MOBILE_BUNDLE_PREFIX_NOTES-$version.enc.zip"
		ssh_to "$entry" "set -e
			cd $INSTALL_DIR
			[ -f mobile-update-notes.json ] && cp -a mobile-update-notes.json mobile-update-notes.json.bak-dual-\$(date +%Y%m%d-%H%M%S)
			cat > mobile-update-notes.json <<'MEOF'
{
  \"version\": \"$version\",
  \"url\": \"https://$DOWNLOAD_HOST/mobile/$MOBILE_BUNDLE_PREFIX_NOTES-$version.enc.zip\",
  \"sessionKey\": \"$session_key\",
  \"checksum\": \"$checksum\",
  \"variant\": \"notes\"$native_json
}
MEOF
			chown $SERVICE_USER:$SERVICE_USER mobile-update-notes.json"
		local check seen_version tag_hits
		check="$(remote_body "$entry" "$API_HOST" "/api/mobile-updates/check?variant=notes")"
		seen_version="$(printf '%s' "$check" | grep -oE '"version":[[:space:]]*"[^"]*"' | head -1 | grep -oE '[0-9][0-9.]*' | head -1 || true)"
		# grep -c, not -q: -q SIGPIPEs the writer under pipefail.
		tag_hits="$(printf '%s' "$check" | grep -cE '"variant"[[:space:]]*:[[:space:]]*"notes"' || true)"
		if [ "${tag_hits:-0}" -eq 0 ]; then
			echo "FAIL  $label ?variant=notes answered version '${seen_version:-<none>}' WITHOUT \"variant\":\"notes\" —"
			echo "      this host's backend predates the notes route and serves Púca's manifest (or nothing) on"
			echo "      the Notes channel; every Notes app refuses it. Ship the backend first, then re-run mobile-notes."
			FAILED+=("$label:mobile-notes-variant")
		elif [ "$seen_version" != "$version" ]; then
			echo "FAIL  $label notes OTA endpoint reports '$seen_version', expected $version"
			FAILED+=("$label:mobile-notes")
		else
			echo "PASS  $label notes OTA endpoint reports $seen_version with variant:notes"
		fi
		local seen_min
		seen_min="$(notes_served_min "$check")"
		if [ "${tag_hits:-0}" -gt 0 ] && [ "$seen_min" != "$native_min" ]; then
			echo "FAIL  $label notes OTA endpoint serves native.min '${seen_min:-<none>}', expected $native_min"
			FAILED+=("$label:mobile-notes-native-min")
		elif [ "${tag_hits:-0}" -gt 0 ]; then
			echo "PASS  $label notes OTA endpoint serves native.min $native_min"
		fi
		local seen_native_version
		seen_native_version="$(notes_served_native_version "$check")"
		if [ "${tag_hits:-0}" -gt 0 ] && [ "$seen_native_version" != "$native_version" ]; then
			echo "FAIL  $label notes OTA endpoint serves native.version '${seen_native_version:-<none>}', expected $native_version"
			FAILED+=("$label:mobile-notes-native-version")
		elif [ "${tag_hits:-0}" -gt 0 ]; then
			echo "PASS  $label notes OTA endpoint serves native.version $native_version"
		fi
		others_after="$(remote_code "$entry" "$API_HOST" /api/mobile-updates/check):$(remote_body "$entry" "$API_HOST" /api/mobile-updates/check)|$(remote_code "$entry" "$API_HOST" '/api/mobile-updates/check?variant=lite'):$(remote_body "$entry" "$API_HOST" '/api/mobile-updates/check?variant=lite')"
		if [ "$others_after" = "$others_before" ]; then
			echo "PASS  $label full and lite OTA endpoints undisturbed"
		else
			echo "FAIL  $label the full or lite OTA endpoint CHANGED during a Notes ship (bodies compared)"
			FAILED+=("$label:mobile-notes-isolation")
		fi
		verify_served_bundle "$entry" "$label" "notes bundle" "mobile/$MOBILE_BUNDLE_PREFIX_NOTES-$version.enc.zip" "$bundle_sha" mobile-notes-bundle
	done
}

# Build an updater manifest LOCALLY, as a file, and ship it. Never build one
# with a heredoc inside an ssh command string.
#
# WHY. Both installer paths used to do:
#     ssh_to "$entry" "... cat > latest.json <<JEOF
#     { \"notes\": \"$notes\", ... }
#     JEOF"
# The delimiter was UNQUOTED (contrast the mobile paths, which correctly use
# <<'MEOF'), and the whole body sat inside a double-quoted string handed to
# ssh. So the body was expanded TWICE: once here, and again by the REMOTE
# shell — running as root, on every host. A release-notes string containing a
# backtick or $( ) therefore executed as root everywhere. That is not an
# exotic input: it is what an ordinary changelog line looks like the first
# time someone writes "fixed `useEffect` ordering" or "bumped $PATH handling".
# The notes string comes straight from argv, so this was reachable by anyone
# who could talk the operator into shipping their changelog text.
#
# json.dump also fixes a second, quieter bug in the same lines: the heredoc
# pasted $notes between two literal quotes with no escaping, so a notes string
# containing a double quote, a backslash or a newline silently produced a
# manifest no client could parse — a release that looks successful here and
# breaks every updater.
#
# Values travel through the ENVIRONMENT, so nothing is re-parsed as shell.
#
# Pick an interpreter that actually RUNS, not merely one that is on PATH:
# Windows ships a `python3` App-Execution-Alias stub in WindowsApps that
# resolves to a real path, satisfies `command -v`, and then exits with
# "Python was not found" the moment you use it. Probing with -c is the only
# check that distinguishes the stub from an interpreter.
PY=""
for _cand in python3 python py; do
	if command -v "$_cand" >/dev/null 2>&1 && "$_cand" -c '' >/dev/null 2>&1; then
		PY="$_cand"; break
	fi
done
if [ -z "$PY" ]; then
	echo "REFUSING: no working python found (tried python3, python, py)." >&2
	echo "It is needed to build the updater manifests safely." >&2
	exit 1
fi

# Hand the interpreter a path IT understands.
#
# On Git Bash/MSYS — how this script is normally run — the shell's /tmp is
# %LOCALAPPDATA%\Temp, but a native Windows python resolves the same "/tmp/x"
# string to C:\tmp\x, a different directory that often exists. So `mktemp`
# followed by a python write followed by `scp` silently ships a MISSING or
# STALE manifest: the shell and the interpreter are looking at two different
# files, and nothing errors. Command-line arguments get mangled into Windows
# form by MSYS automatically; values passed through the ENVIRONMENT (which is
# what makes this injection-proof) do not, so translate explicitly.
# cygpath is absent on Linux/macOS, where the path is already native.
to_native_path() {
	if command -v cygpath >/dev/null 2>&1; then cygpath -w "$1"; else printf '%s' "$1"; fi
}
build_installer_manifest() {
	local out="$1" version="$2" notes="$3" pub_date="$4" sig="$5" url="$6"
	PUCA_OUT="$(to_native_path "$out")" PUCA_VERSION="$version" PUCA_NOTES="$notes" \
	PUCA_PUB_DATE="$pub_date" PUCA_SIG="$sig" PUCA_URL="$url" \
	"$PY" -c '
import json, os
m = {
    "version": os.environ["PUCA_VERSION"],
    "notes": os.environ["PUCA_NOTES"],
    "pub_date": os.environ["PUCA_PUB_DATE"],
    "platforms": {"windows-x86_64": {
        "signature": os.environ["PUCA_SIG"],
        "url": os.environ["PUCA_URL"],
    }},
}
with open(os.environ["PUCA_OUT"], "w", encoding="utf-8", newline="\n") as f:
    json.dump(m, f, indent=2)
'
}

# Same, for the plain app-version.json the in-app banner reads.
build_app_version_json() {
	local out="$1" version="$2" notes="$3" download_url="$4"
	PUCA_OUT="$(to_native_path "$out")" PUCA_VERSION="$version" PUCA_NOTES="$notes" PUCA_DL="$download_url" \
	"$PY" -c '
import json, os
m = {
    "version": os.environ["PUCA_VERSION"],
    "download_url": os.environ["PUCA_DL"],
    "notes": os.environ["PUCA_NOTES"],
}
with open(os.environ["PUCA_OUT"], "w", encoding="utf-8", newline="\n") as f:
    json.dump(m, f, indent=2)
'
}

cmd_installer() {
	local exe="${1:?setup.exe}" sig_file="${2:?sig file}" version="${3:?version}" notes="${4:?notes}"
	# The page ships with the installer, and refuses first — same rule the APK
	# has had since 0.5.56 sat on the page through six releases. The installer
	# href carries no version, so BOTH facts are checked: the filename it links
	# and the version label a human reads next to it.
	render_download_page; local page="$PAGE"
	require_page_advertises "$page" "$version" "$INSTALLER_NAME" "Windows"
	ensure_download_dirs
	local sig; sig="$(cat "$sig_file")"
	local local_sha; local_sha="$(sha256sum "$exe" | cut -d' ' -f1)"
	local pub_date; pub_date="$(date -u +%Y-%m-%dT%H:%M:%SZ)"
	# THE UPDATER MANIFEST POINTS AT A VERSIONED NAME, NEVER THE STABLE ONE.
	#
	# Cloudflare caches .exe at the edge (measured: Cache-Control max-age=14400,
	# a 4-hour TTL) while latest.json is no-store — so after a release, a
	# client's fresh manifest carried the NEW signature while the stable
	# $INSTALLER_NAME URL still served the PREVIOUS release's bytes from the
	# edge. Signature verification then fails on every retry until the TTL
	# expires — surfaced to users as "This update could not be installed", and
	# invisible to this script because its per-host verification deliberately
	# runs over loopback, which bypasses the CDN entirely (a machine sat
	# unupdatable on 0.8.117 for exactly this on 2026-08-31). A versioned URL
	# has never been fetched before a release exists, so it can never be
	# stale. The stable name is still uploaded — it is what the download page
	# links for humans, where an edge-TTL of staleness is tolerable.
	local versioned="${INSTALLER_NAME%.exe}-$version.exe"
	local tmp_latest tmp_appver
	tmp_latest="$(mktemp)"; tmp_appver="$(mktemp)"
	build_installer_manifest "$tmp_latest" "$version" "$notes" "$pub_date" "$sig" \
		"https://$DOWNLOAD_HOST/$versioned"
	build_app_version_json "$tmp_appver" "$version" "$notes" "https://$DOWNLOAD_HOST"
	for entry in "${HOSTS[@]}"; do
		local label; label="$(label_of "$entry")"
		echo "=== installer $version -> $label ==="
		scp_to "$entry" "$exe" "${entry#*:}:/tmp/Puca-Setup-dual.exe"
		scp_to "$entry" "$tmp_latest" "${entry#*:}:/tmp/puca-latest-dual.json"
		scp_to "$entry" "$tmp_appver" "${entry#*:}:/tmp/puca-appver-dual.json"
		ssh_to "$entry" "set -e
			cd $INSTALL_DIR/downloads
			[ -f $INSTALLER_NAME ] && cp -a $INSTALLER_NAME $INSTALLER_NAME.bak-dual-\$(date +%Y%m%d-%H%M%S)
			[ -f latest.json ] && cp -a latest.json latest.json.bak-dual-\$(date +%Y%m%d-%H%M%S)
			cp /tmp/Puca-Setup-dual.exe $versioned
			mv /tmp/Puca-Setup-dual.exe $INSTALLER_NAME
			chmod 644 $INSTALLER_NAME $versioned
			mv /tmp/puca-latest-dual.json latest.json
			mv /tmp/puca-appver-dual.json $INSTALL_DIR/app-version.json
			chmod 644 latest.json $INSTALL_DIR/app-version.json"
		ship_download_page "$entry" "$page" "$version" "$label" "installer"
		local served_sha
		served_sha="$(ssh_to "$entry" "curl -s $CURL_TLS --resolve $DOWNLOAD_HOST:443:127.0.0.1 https://$DOWNLOAD_HOST/$INSTALLER_NAME --max-time 120 | sha256sum | cut -d' ' -f1")"
		if [ "$served_sha" = "$local_sha" ]; then
			echo "PASS  $label installer hash matches"
		else
			echo "FAIL  $label installer hash mismatch"
			FAILED+=("$label:installer")
		fi
		record_sha256 "$entry" "$label" "$local_sha" "$INSTALLER_NAME"
		record_sha256 "$entry" "$label" "$local_sha" "$versioned"
		ship_release_docs "$entry"
	done
	rm -f "$tmp_latest" "$tmp_appver"
	verify_cdn_exe "$versioned" "$local_sha" "installer" "$INSTALLER_NAME"
}

# Fetch the updater's exe through the CDN — the path CLIENTS actually take —
# and hash-compare. The loopback checks above prove each ORIGIN is right;
# this proves the edge is handing out the same bytes the manifest's
# signature was made for, which is the exact thing that silently broke on
# 2026-08-31. Runs ONCE (the edge is global, not per-host), from this
# machine over normal DNS — that traffic goes THROUGH Cloudflare, so the
# origin lock does not apply to it (only direct-to-origin checks are the
# trap CLAUDE.md warns about). The stable page name is checked too, but only
# WARNS when stale: its edge copy lags by up to the cache TTL by design, and
# a human who grabs the previous installer just auto-updates on first run.
verify_cdn_exe() {
	local versioned="$1" local_sha="$2" tag="$3" stable="$4"
	local cdn_sha
	cdn_sha="$(curl -sL "https://$DOWNLOAD_HOST/$versioned" --max-time 300 | sha256sum | cut -d' ' -f1 || true)"
	if [ "$cdn_sha" != "$local_sha" ]; then
		# One retry after a minute: Cloudflare negative-caches a 404 for a few
		# minutes, so any probe of the versioned URL from before this ship
		# (a curious curl, a client that raced the upload) leaves a brief
		# window where the edge answers with the cached error. Measured live
		# on this check's very first run, 2026-08-31.
		echo "  ...  CDN bytes for $versioned don't match yet (negative-cache window?) — retrying in 60s"
		sleep 60
		cdn_sha="$(curl -sL "https://$DOWNLOAD_HOST/$versioned" --max-time 300 | sha256sum | cut -d' ' -f1 || true)"
	fi
	if [ "$cdn_sha" = "$local_sha" ]; then
		echo "PASS  CDN serves the versioned $tag correctly ($versioned)"
	else
		echo "FAIL  CDN returned wrong bytes for $versioned — the UPDATER url is bad; do not trust this release until this passes"
		FAILED+=("cdn:$tag-versioned")
	fi
	local stable_sha
	stable_sha="$(curl -sL "https://$DOWNLOAD_HOST/$stable" --max-time 300 | sha256sum | cut -d' ' -f1 || true)"
	if [ "$stable_sha" = "$local_sha" ]; then
		echo "PASS  CDN serves the stable page name fresh ($stable)"
	else
		echo "WARN  CDN still serves an older $stable at the edge (expected for up to its cache TTL; page downloads lag, the updater does not)"
	fi
}

# Same shape as cmd_installer, for the build with no remote control. Writes
# latest-lite.json instead of latest.json — the desktop Tauri updater reads
# whichever URL was baked into the binary at build time (tauri.conf.json vs
# tauri.lite.conf.json), so this needs no query-param trick the way mobile
# does; each variant only ever asks for its own manifest.
#
# Deliberately does NOT touch app-version.json: that file drives the
# in-browser fallback download page, is identical for both variants (same
# version number, same notes — see CLAUDE.md), and the frontend already
# appends ?variant=lite itself before opening it (api/appVersion.ts). Writing
# it twice would only risk the two ships disagreeing about its content.
cmd_installer_lite() {
	local exe="${1:?setup.exe}" sig_file="${2:?sig file}" version="${3:?version}" notes="${4:?notes}"
	render_download_page; local page="$PAGE"
	require_page_advertises "$page" "$version" "$INSTALLER_NAME_LITE" "lite Windows"
	ensure_download_dirs
	local sig; sig="$(cat "$sig_file")"
	local local_sha; local_sha="$(sha256sum "$exe" | cut -d' ' -f1)"
	local pub_date; pub_date="$(date -u +%Y-%m-%dT%H:%M:%SZ)"
	# Versioned updater URL for the same reason as cmd_installer (see its
	# header comment): the stable name can be stale at the CDN edge for its
	# whole cache TTL, and a fresh manifest + stale exe = signature failure
	# on every client until the edge expires.
	local versioned="${INSTALLER_NAME_LITE%.exe}-$version.exe"
	local tmp_latest; tmp_latest="$(mktemp)"
	build_installer_manifest "$tmp_latest" "$version" "$notes" "$pub_date" "$sig" \
		"https://$DOWNLOAD_HOST/$versioned"
	for entry in "${HOSTS[@]}"; do
		local label; label="$(label_of "$entry")"
		echo "=== installer (lite) $version -> $label ==="
		scp_to "$entry" "$exe" "${entry#*:}:/tmp/Puca-Lite-Setup-dual.exe"
		scp_to "$entry" "$tmp_latest" "${entry#*:}:/tmp/puca-latest-lite-dual.json"
		ssh_to "$entry" "set -e
			cd $INSTALL_DIR/downloads
			[ -f $INSTALLER_NAME_LITE ] && cp -a $INSTALLER_NAME_LITE $INSTALLER_NAME_LITE.bak-dual-\$(date +%Y%m%d-%H%M%S)
			[ -f latest-lite.json ] && cp -a latest-lite.json latest-lite.json.bak-dual-\$(date +%Y%m%d-%H%M%S)
			cp /tmp/Puca-Lite-Setup-dual.exe $versioned
			mv /tmp/Puca-Lite-Setup-dual.exe $INSTALLER_NAME_LITE
			chmod 644 $INSTALLER_NAME_LITE $versioned
			mv /tmp/puca-latest-lite-dual.json latest-lite.json
			chmod 644 latest-lite.json"
		ship_download_page "$entry" "$page" "$version" "$label" "installer-lite"
		local served_sha
		served_sha="$(ssh_to "$entry" "curl -s $CURL_TLS --resolve $DOWNLOAD_HOST:443:127.0.0.1 https://$DOWNLOAD_HOST/$INSTALLER_NAME_LITE --max-time 120 | sha256sum | cut -d' ' -f1")"
		if [ "$served_sha" = "$local_sha" ]; then
			echo "PASS  $label lite installer hash matches"
		else
			echo "FAIL  $label lite installer hash mismatch"
			FAILED+=("$label:installer-lite")
		fi
		record_sha256 "$entry" "$label" "$local_sha" "$INSTALLER_NAME_LITE"
		record_sha256 "$entry" "$label" "$local_sha" "$versioned"
		ship_release_docs "$entry"
	done
	rm -f "$tmp_latest"
	verify_cdn_exe "$versioned" "$local_sha" "installer-lite" "$INSTALLER_NAME_LITE"
}

# Refuse to ship a backend whose migration BYTES don't match what a target
# database already recorded. sqlx checksums the embedded migration files and
# compares them against _sqlx_migrations at startup; a mismatch panics
# (VersionMismatch) and the service crash-loops. This exact failure took the
# primary down on 2026-08-03: the tarball was built from a FRESH worktree
# checkout, which materialises uniform CRLF — but prod's recorded byte history
# is MIXED (migrations 1-13 applied from CRLF bytes, 14+ from LF), so versions
# 14+ mismatched and the primary crash-looped until a binary rollback. Only a tree
# that byte-matches every host's recorded checksums may ship; this makes that
# a hard gate instead of tribal knowledge (see .gitattributes for the history).
#
# ROLLBACKS. A database a NEWER release migrated has applied versions an older
# tarball does not carry. A backend whose startup migrator sets
# ignore_missing (src/migrator.rs, every release after 0.9.815) boots over
# that, so such a version is allowed — but only when it is newer than every
# migration the tarball carries (a gap in the middle is a different lineage,
# not a rollback) and only when the tarball's own source says its migrator
# tolerates it. A migration the tarball DOES carry must still byte-match: that
# check is what stops the crash-loop above, and ignore_missing does not relax
# it. See "Rolling back the backend" in deploy/ops/README.md.
#
# Both files are read the same way: `//` comments are cut first, so neither a
# commented-out set_ignore_missing nor a comment naming app_migrator() counts
# (that binary would refuse the newer database and crash-loop). ONE awk over
# the file, no pipe: `grep -v … | grep -q` under pipefail ends in 141 when -q
# stops reading before the writer is done (the real main.rs is past 50 KB), and
# that refused every legitimate rollback. The patterns say [(] rather than \(
# so awk -v's escape processing leaves them alone.
code_names() { # <file> <ERE> -> how many lines name it outside // comments
	awk -v re="$2" '{ sub(/\/\/.*/, "") } $0 ~ re { n++ } END { print n + 0 }' "$1"
}
tarball_tolerates_newer_db() { # <tarball> <extract-dir>
	local tarball="$1" tmp="$2"
	tar xzf "$tarball" -C "$tmp" src/migrator.rs 2>/dev/null || return 1
	tar xzf "$tarball" -C "$tmp" src/main.rs 2>/dev/null || return 1
	[ "$(code_names "$tmp/src/migrator.rs" 'set_ignore_missing[(]true[)]')" -gt 0 ] || return 1
	# The binary must actually USE that migrator (not a comment naming it).
	[ "$(code_names "$tmp/src/main.rs" 'app_migrator[(][)]')" -gt 0 ] || return 1
}

verify_migrations_against() {
	local entry="$1" tarball="$2"
	local label; label="$(label_of "$entry")"
	local tmp; tmp="$(mktemp -d)"
	# Checked: this runs on the left of `||` (cmd_backend), where errexit is off.
	if ! tar xzf "$tarball" -C "$tmp" migrations; then
		echo "FAIL  $label: could not extract migrations/ from $tarball"
		rm -rf "$tmp"; return 1
	fi
	local tolerant=0 newest=0 v
	if tarball_tolerates_newer_db "$tarball" "$tmp"; then tolerant=1; fi
	for v in "$tmp"/migrations/[0-9]*_*.sql; do
		[ -e "$v" ] || continue
		v="$(basename "$v")"; v="${v%%_*}"; v=$((10#$v))
		if [ "$v" -gt "$newest" ]; then newest="$v"; fi
	done
	# Reading the history is a CHECKED step. It used to be a bare `$(ssh …)`
	# whose status nothing read: this function runs on the left of `||`, so
	# errexit is off in it, and a failed read (postgres down, a DB_NAME naming
	# no database, sudo refused, ssh 255) left nothing on stdout, zero rows
	# "matched", and the pre-flight printed PASS for a history nobody had seen
	# (the rollback check, DUAL_SHIP_PREFLIGHT_ONLY, included). The remote side
	# prints __END__ only after every step has succeeded, so a missing marker is
	# the one signal, whatever failed and wherever.
	#
	# A database with no _sqlx_migrations table is its own case, on purpose: a
	# freshly provisioned host (provision.sh makes an EMPTY database) that the
	# backend will migrate from nothing on first start. That passes with a NOTE
	# only where no backend is installed yet, and returns 3, not 0: nothing was
	# compared, so the caller must not print "byte-match". Where a backend IS
	# installed, a database with no migration history is either not the one it
	# runs on (DB_NAME is wrong) or one it has never managed to start against;
	# either way the check would be comparing nothing, so it refuses.
	local recorded
	recorded="$(ssh_to "$entry" "set -e
		none=\$(sudo -u postgres psql -X -d $DB_NAME -v ON_ERROR_STOP=1 -t -A -c \"SELECT to_regclass('_sqlx_migrations') IS NULL\")
		if [ \"\$none\" = t ]; then
			if [ -e $INSTALL_DIR/$SERVICE_NAME ]; then echo __NO_TABLE_INSTALLED__; else echo __NO_TABLE__; fi
		else
			sudo -u postgres psql -X -d $DB_NAME -v ON_ERROR_STOP=1 -t -A -c \"SELECT version, encode(checksum,'hex') FROM _sqlx_migrations ORDER BY version\"
		fi
		echo __END__")" || recorded=""
	if [ "${recorded##*$'\n'}" != "__END__" ]; then
		echo "FAIL  $label: could not read _sqlx_migrations from database '$DB_NAME' (ssh or psql failed; its"
		echo "      error is above). This host's migration history was NOT checked. Is postgres up, and does"
		echo "      DB_NAME in hosts.conf name the database $SERVICE_NAME runs on?"
		rm -rf "$tmp"; return 1
	fi
	recorded="${recorded%__END__}"
	case "$recorded" in
		__NO_TABLE__*)
			echo "NOTE  $label: database '$DB_NAME' has no _sqlx_migrations table and no backend is installed at"
			echo "      $INSTALL_DIR/$SERVICE_NAME: a fresh host, which the backend migrates from empty on first start."
			rm -rf "$tmp"; return 3 ;;
		__NO_TABLE_INSTALLED__*)
			echo "FAIL  $label: database '$DB_NAME' has no _sqlx_migrations table, but a backend is installed at"
			echo "      $INSTALL_DIR/$SERVICE_NAME. Either DB_NAME in hosts.conf names some other database,"
			echo "      or the backend installed there has never started against it: check its .env"
			echo "      DATABASE_URL and \`journalctl -u $SERVICE_NAME\`. Once it has run and migrated, this passes."
			rm -rf "$tmp"; return 1 ;;
	esac
	local fails=0 ver sum f local_sum
	while IFS='|' read -r ver sum; do
		[ -n "$ver" ] || continue
		f="$(ls "$tmp"/migrations/"$(printf '%03d' "$ver")"_*.sql 2>/dev/null | head -1)"
		if [ -z "$f" ]; then
			if [ "$ver" -gt "$newest" ] && [ "$tolerant" = 1 ]; then
				echo "NOTE  $label: applied version $ver is newer than this tarball (a rollback); its migrator tolerates that (ignore_missing)"
				continue
			fi
			echo "FAIL  $label: no migration file for applied version $ver in the tarball"
			if [ "$ver" -gt "$newest" ]; then
				echo "      This tarball's migrator does not tolerate a newer database (it predates"
				echo "      ignore_missing, src/migrator.rs): it would refuse to start. Rolling back to"
				echo "      it needs the database dump taken before the newer release shipped."
			fi
			fails=1
			continue
		fi
		local_sum="$(sha384sum "$f" | cut -d' ' -f1)"
		if [ "$local_sum" != "$sum" ]; then
			echo "FAIL  $label: migration v$ver ($(basename "$f")) does not byte-match this host's database (line endings?)"
			fails=1
		fi
	done <<< "$recorded"
	rm -rf "$tmp"
	return "$fails"
}

cmd_backend() {
	local src_tarball="${1:?src tarball}"
	local primary="${HOSTS[0]}"
	local primary_label; primary_label="$(label_of "$primary")"

	echo "=== pre-flight: migration checksums vs every host's database ==="
	local preflight_failed=0
	local vrc
	for entry in "${HOSTS[@]}"; do
		# `|| vrc=$?` keeps errexit off inside the check, as the old `if` did.
		vrc=0; verify_migrations_against "$entry" "$src_tarball" || vrc=$?
		case "$vrc" in
			0) echo "PASS  $(label_of "$entry") migrations byte-match" ;;
			3) echo "PASS  $(label_of "$entry") nothing to compare (fresh host, no migration history yet)" ;;
			*) preflight_failed=1 ;;
		esac
	done
	if [ "$preflight_failed" -ne 0 ]; then
		echo "REFUSING to ship: a host failed the pre-flight above. A history that could not be read"
		echo "cannot be proved safe; one that does not match would crash-loop the backend at startup"
		echo "(VersionMismatch or VersionMissing)."
		echo "A checksum FAIL: build the tarball from a tree whose migrations byte-match"
		echo "production (the long-lived main checkout — NOT a fresh clone/worktree, which"
		echo "re-materialises line endings). A missing-version FAIL: see 'Rolling back the"
		echo "backend' in deploy/ops/README.md."
		exit 1
	fi
	if [ "${DUAL_SHIP_PREFLIGHT_ONLY:-0}" = 1 ]; then
		echo "PASS  pre-flight only (DUAL_SHIP_PREFLIGHT_ONLY=1): nothing was built or shipped."
		exit 0
	fi

	# The tarball must say which commit it is. build.rs takes PUCA_GIT_COMMIT,
	# else a SOURCE_COMMIT file beside Cargo.toml, else git, and a tarball has
	# no .git: without the file, GET /source (the AGPL section 13 offer) serves
	# "commit":"unknown", a source offer that points at nothing. 0.9.8 shipped
	# like that and was shipped again; 0.9.817 shipped like that and nobody
	# noticed until the 0.9.818 ship read /source. So it is refused here,
	# before anything is built, and checked on every host after the install.
	local source_commit
	source_commit="$(tar -xzOf "$src_tarball" SOURCE_COMMIT 2>/dev/null || tar -xzOf "$src_tarball" ./SOURCE_COMMIT 2>/dev/null || true)"
	source_commit="$(printf '%s' "$source_commit" | tr -d '[:space:]')"
	if ! [[ "$source_commit" =~ ^[0-9a-f]{40}$ ]]; then
		echo "REFUSING to ship: $src_tarball carries no SOURCE_COMMIT (a 40-hex commit id at its top level)."
		echo "Without it the backend's GET /source says \"commit\":\"unknown\" and the AGPL source offer points at nothing."
		echo "  git rev-parse HEAD > SOURCE_COMMIT      # gitignored; delete it after packing"
		echo "  tar --exclude=target -czf src.tar.gz Cargo.toml Cargo.lock build.rs src migrations crates SOURCE_COMMIT"
		exit 1
	fi
	echo "PASS  the tarball names its commit: $source_commit"

	echo "=== building ONCE on $primary_label, then copying the binary ==="
	echo "    (verified identical OS/glibc/arch across every host in hosts.conf —"
	echo "     re-check that assumption before trusting this if a host ever changes.)"
	scp_to "$primary" "$src_tarball" "${primary#*:}:/root/dual-src.tar.gz"
	ssh_to "$primary" 'set -e
		rm -rf /root/dual-build && mkdir -p /root/dual-build && cd /root/dual-build
		tar xzf /root/dual-src.tar.gz --no-same-owner --touch
		find . -exec touch {} +
		export PATH=/root/.cargo/bin:$PATH
		# Never a nightly compiler: curve25519-dalek 4.x compiles its AVX-512
		# backend only on nightly, and that backend can compute a scalar
		# multiplication wrongly on an attacker-chosen point (RUSTSEC-2026-0620,
		# accepted in .cargo/audit.toml on exactly this condition).
		if rustc --version | grep -qi nightly; then
			echo "REFUSING to build: $(rustc --version) is a nightly toolchain (see RUSTSEC-2026-0620 in .cargo/audit.toml)" >&2
			exit 1
		fi
		rustc --version
		time cargo build --release'

	local built="/tmp/puca-dual-bin"
	rm -f "$built"
	scp "${SSH_OPTS[@]}" "${primary#*:}:/root/dual-build/target/release/puca" "$built"
	local bin_sha; bin_sha="$(sha256sum "$built" | cut -d' ' -f1)"
	echo "binary sha256: $bin_sha"

	for entry in "${HOSTS[@]}"; do
		local label; label="$(label_of "$entry")"
		echo "=== installing backend -> $label ==="
		scp_to "$entry" "$built" "${entry#*:}:/tmp/puca-dual-bin"
		ssh_to "$entry" 'set -e
			install -o '"$SERVICE_USER"' -g '"$SERVICE_USER"' -m 755 /tmp/puca-dual-bin '"$INSTALL_DIR/$SERVICE_NAME"'
			rm -f /tmp/puca-dual-bin
			systemctl restart '"$SERVICE_NAME"'
			sleep 4
			systemctl is-active '"$SERVICE_NAME"
		local health
		health="$(remote_body "$entry" "$API_HOST" /)"
		if printf '%s' "$health" | grep -q "Backend Online"; then
			echo "PASS  $label backend healthy"
		else
			echo "FAIL  $label backend did not respond as expected: $health"
			FAILED+=("$label:backend")
		fi
		# The binary actually running must name the commit it was built from.
		local source_body
		source_body="$(remote_body "$entry" "$API_HOST" /source)"
		if printf '%s' "$source_body" | grep -qF "\"commit\":\"$source_commit\""; then
			echo "PASS  $label GET /source names $source_commit"
		else
			echo "FAIL  $label GET /source does not name $source_commit: $source_body"
			FAILED+=("$label:source")
		fi
	done
	rm -f "$built"
}

# A new APK is only reachable through the download page, whose Android link is
# hand-written HTML — the file without the link (or the link without the file)
# strands users on whatever the page last pointed at. It said 0.5.56 across six
# releases of OTAs. So the page and the APK ship TOGETHER, and shipping refuses
# to start until the page in this checkout actually links the version being
# shipped.
cmd_apk() {
	local apk="${1:?usage: dual-ship.sh apk <APK> <version>}" version="${2:?version}"
	render_download_page; local page="$PAGE"
	require_no_unsubstituted_token "$page"
	require_no_placeholder_domain "$page"
	if ! grep -qF "$APK_PREFIX-$version.apk" "$page"; then
		echo "REFUSING: $PAGE_SOURCE does not link $APK_PREFIX-$version.apk."
		echo "Update the Android href + the version label there first — the page and the APK ship together."
		exit 1
	fi
	ensure_download_dirs
	local local_sha; local_sha="$(sha256sum "$apk" | cut -d' ' -f1)"
	for entry in "${HOSTS[@]}"; do
		local label; label="$(label_of "$entry")"
		echo "=== apk $version -> $label ==="
		scp_to "$entry" "$apk" "${entry#*:}:$INSTALL_DIR/downloads/mobile/$APK_PREFIX-$version.apk"
		ssh_to "$entry" "chmod 644 $INSTALL_DIR/downloads/mobile/$APK_PREFIX-$version.apk"
		ship_download_page "$entry" "$page" "$version" "$label" "apk"
		local served_sha
		served_sha="$(ssh_to "$entry" "curl -s $CURL_TLS --resolve $DOWNLOAD_HOST:443:127.0.0.1 'https://$DOWNLOAD_HOST/mobile/$APK_PREFIX-$version.apk' --max-time 120 | sha256sum | cut -d' ' -f1")"
		if [ "$served_sha" = "$local_sha" ]; then
			echo "PASS  $label apk hash matches"
		else
			echo "FAIL  $label apk hash mismatch"
			FAILED+=("$label:apk")
		fi
		record_sha256 "$entry" "$label" "$local_sha" "mobile/$APK_PREFIX-$version.apk"
		local page_links
		page_links="$(remote_body "$entry" "$DOWNLOAD_HOST" / | grep -c "$APK_PREFIX-$version.apk" || true)"
		if [ "${page_links:-0}" -gt 0 ]; then
			echo "PASS  $label download page links the new APK"
		else
			echo "FAIL  $label download page does not link $APK_PREFIX-$version.apk"
			FAILED+=("$label:apk-page")
		fi
	done
}

# Same shape as cmd_apk, for the build with no remote control. Same
# page-must-already-link-it refusal, checked against APK_PREFIX_LITE. Each
# APK subcommand guards only ITS OWN link — apk does not require the lite
# link and apk-lite does not require the full one, deliberately: a full-only
# release (an operator who never adopted lite) must stay shippable. What
# keeps the two Android links moving together is the release process
# shipping both variants at the same version, plus check-versions.sh
# flagging a lite surface that trails once lite is deployed — not a
# cross-gate here.
cmd_apk_lite() {
	local apk="${1:?usage: dual-ship.sh apk-lite <APK> <version>}" version="${2:?version}"
	render_download_page; local page="$PAGE"
	require_no_unsubstituted_token "$page"
	require_no_placeholder_domain "$page"
	if ! grep -qF "$APK_PREFIX_LITE-$version.apk" "$page"; then
		echo "REFUSING: $PAGE_SOURCE does not link $APK_PREFIX_LITE-$version.apk."
		echo "Update the lite Android href + version label there first — the page and the APK ship together."
		exit 1
	fi
	ensure_download_dirs
	local local_sha; local_sha="$(sha256sum "$apk" | cut -d' ' -f1)"
	for entry in "${HOSTS[@]}"; do
		local label; label="$(label_of "$entry")"
		echo "=== apk (lite) $version -> $label ==="
		scp_to "$entry" "$apk" "${entry#*:}:$INSTALL_DIR/downloads/mobile/$APK_PREFIX_LITE-$version.apk"
		ssh_to "$entry" "chmod 644 $INSTALL_DIR/downloads/mobile/$APK_PREFIX_LITE-$version.apk"
		ship_download_page "$entry" "$page" "$version" "$label" "apk-lite"
		local served_sha
		served_sha="$(ssh_to "$entry" "curl -s $CURL_TLS --resolve $DOWNLOAD_HOST:443:127.0.0.1 'https://$DOWNLOAD_HOST/mobile/$APK_PREFIX_LITE-$version.apk' --max-time 120 | sha256sum | cut -d' ' -f1")"
		if [ "$served_sha" = "$local_sha" ]; then
			echo "PASS  $label lite apk hash matches"
		else
			echo "FAIL  $label lite apk hash mismatch"
			FAILED+=("$label:apk-lite")
		fi
		record_sha256 "$entry" "$label" "$local_sha" "mobile/$APK_PREFIX_LITE-$version.apk"
		local page_links
		page_links="$(remote_body "$entry" "$DOWNLOAD_HOST" / | grep -c "$APK_PREFIX_LITE-$version.apk" || true)"
		if [ "${page_links:-0}" -gt 0 ]; then
			echo "PASS  $label download page links the new lite APK"
		else
			echo "FAIL  $label download page does not link $APK_PREFIX_LITE-$version.apk"
			FAILED+=("$label:apk-lite-page")
		fi
	done
}

# Púca Notes' Android app: a THIRD APK, not a variant of Púca — its own
# applicationId, installed beside Púca. Its web layer updates over the air
# (mobile-notes, above) from the first OTA-capable APK on; the APK still ships
# with EVERY release under the same version, so a fresh install from the
# download page starts current and never needs a native.min prompt on day one
# — and installs from before the OTA existed have only this path. Same
# refuse-until-linked rule against APK_PREFIX_NOTES, and the same
# independence from the other APK gates as apk-lite explains.
cmd_apk_notes() {
	local apk="${1:?usage: dual-ship.sh apk-notes <APK> <version>}" version="${2:?version}"
	: "${APK_PREFIX_NOTES:?APK_PREFIX_NOTES is not set in hosts.conf (see hosts.conf.example)}"
	render_download_page; local page="$PAGE"
	require_no_unsubstituted_token "$page"
	require_no_placeholder_domain "$page"
	if ! grep -qF "$APK_PREFIX_NOTES-$version.apk" "$page"; then
		echo "REFUSING: $PAGE_SOURCE does not link $APK_PREFIX_NOTES-$version.apk."
		echo "Update the Púca Notes Android href there first — the page and the APK ship together."
		exit 1
	fi
	ensure_download_dirs
	local local_sha; local_sha="$(sha256sum "$apk" | cut -d' ' -f1)"
	for entry in "${HOSTS[@]}"; do
		local label; label="$(label_of "$entry")"
		echo "=== apk (notes) $version -> $label ==="
		scp_to "$entry" "$apk" "${entry#*:}:$INSTALL_DIR/downloads/mobile/$APK_PREFIX_NOTES-$version.apk"
		ssh_to "$entry" "chmod 644 $INSTALL_DIR/downloads/mobile/$APK_PREFIX_NOTES-$version.apk"
		ship_download_page "$entry" "$page" "$version" "$label" "apk-notes"
		local served_sha
		served_sha="$(ssh_to "$entry" "curl -s $CURL_TLS --resolve $DOWNLOAD_HOST:443:127.0.0.1 'https://$DOWNLOAD_HOST/mobile/$APK_PREFIX_NOTES-$version.apk' --max-time 120 | sha256sum | cut -d' ' -f1")"
		if [ "$served_sha" = "$local_sha" ]; then
			echo "PASS  $label notes apk hash matches"
		else
			echo "FAIL  $label notes apk hash mismatch"
			FAILED+=("$label:apk-notes")
		fi
		record_sha256 "$entry" "$label" "$local_sha" "mobile/$APK_PREFIX_NOTES-$version.apk"
		local page_links
		page_links="$(remote_body "$entry" "$DOWNLOAD_HOST" / | grep -c "$APK_PREFIX_NOTES-$version.apk" || true)"
		if [ "${page_links:-0}" -gt 0 ]; then
			echo "PASS  $label download page links the new notes APK"
		else
			echo "FAIL  $label download page does not link $APK_PREFIX_NOTES-$version.apk"
			FAILED+=("$label:apk-notes-page")
		fi
	done
}

# Púca for Steam Deck (integrations/decky, docs/STEAM_DECK.md): the Decky
# plugin's zip, and the manifest its own updater reads. The plugin has its own
# version, not Púca's; `npm run release -- --key <release key>` in
# integrations/decky builds, signs and checks both (scripts/sign-update.mjs).
#
# Installed plugins look for steam-deck/puca-decky.json on the download site
# their Púca server names, and install what it offers only when its signature
# verifies under the key they carry (src/update.ts). So this refuses to
# publish unless scripts/verify_update.py passes against the release the
# download site offers NOW: a release the installed plugins would refuse,
# published, strands every Deck on the old version with no word why, and so
# does one that is not newer than what they have.
#
# Each host gets the versioned zip, the stable steam-deck/puca-decky.zip that
# the download page links (the address people type into Decky's "Install
# Plugin from URL"), and the manifest LAST: a plugin that reads it always
# finds the zip it names.
cmd_decky() {
	local zip="${1:?usage: dual-ship.sh decky <puca-decky-x.y.z.zip> <puca-decky.json>}" manifest="${2:?usage: dual-ship.sh decky <zip> <manifest>}"
	local name; name="$(basename "$zip")"
	if ! [[ "$name" =~ ^puca-decky-[0-9]+(\.[0-9]+){1,3}\.zip$ ]]; then
		echo "REFUSING: $name is not named puca-decky-<version>.zip"
		exit 1
	fi
	local version="${name#puca-decky-}"; version="${version%.zip}"
	local verify="$HERE/../../integrations/decky/scripts/verify_update.py"
	if [ ! -f "$verify" ]; then
		echo "REFUSING: $verify is missing; it is what proves installed plugins will accept this release."
		exit 1
	fi
	render_download_page; local page="$PAGE"
	require_page_advertises "$page" "$version" "steam-deck/puca-decky.zip" "Steam Deck plugin"
	ensure_download_dirs

	# The release the download site offers now carries the key every
	# installed plugin holds. Read it from the first host, over its loopback.
	local first="${HOSTS[0]}" installed="$PAGE_DIR/published-puca-decky.zip" code against=()
	code="$(ssh_to "$first" "curl -s $CURL_TLS -o /dev/null -w '%{http_code}' --resolve $DOWNLOAD_HOST:443:127.0.0.1 'https://$DOWNLOAD_HOST/steam-deck/puca-decky.zip' --max-time 60" || true)"
	case "$code" in
		200)
			ssh_to "$first" "curl -s $CURL_TLS --resolve $DOWNLOAD_HOST:443:127.0.0.1 'https://$DOWNLOAD_HOST/steam-deck/puca-decky.zip' --max-time 120" > "$installed"
			against=(--installed "$installed")
			;;
		404)
			echo "INFO  no Steam Deck plugin is published yet: this is the first"
			;;
		*)
			echo "REFUSING: could not read the published Steam Deck plugin from $(label_of "$first") (HTTP ${code:-none})."
			echo "Without it nothing shows that installed plugins will accept this release."
			exit 1
			;;
	esac
	if ! "$PY" "$verify" "$zip" "$manifest" "${against[@]}"; then
		echo "REFUSING: integrations/decky/scripts/verify_update.py did not pass (above)."
		exit 1
	fi

	local local_sha manifest_sha entry label served path
	local_sha="$(sha256sum "$zip" | cut -d' ' -f1)"
	manifest_sha="$(sha256sum "$manifest" | cut -d' ' -f1)"
	for entry in "${HOSTS[@]}"; do
		if ! ssh_to "$entry" "mkdir -p '$INSTALL_DIR/downloads/steam-deck'"; then
			echo "FAIL  $(label_of "$entry"): cannot create $INSTALL_DIR/downloads/steam-deck — nothing has been uploaded to any host"
			exit 1
		fi
	done
	for entry in "${HOSTS[@]}"; do
		label="$(label_of "$entry")"
		echo "=== Steam Deck plugin $version -> $label ==="
		scp_to "$entry" "$zip" "${entry#*:}:$INSTALL_DIR/downloads/steam-deck/$name"
		ssh_to "$entry" "set -e; cd '$INSTALL_DIR/downloads/steam-deck'; chmod 644 '$name'; cp '$name' puca-decky.zip.new; mv puca-decky.zip.new puca-decky.zip"
		scp_to "$entry" "$manifest" "${entry#*:}:$INSTALL_DIR/downloads/steam-deck/puca-decky.json.new"
		ssh_to "$entry" "set -e; cd '$INSTALL_DIR/downloads/steam-deck'; chmod 644 puca-decky.json.new; mv puca-decky.json.new puca-decky.json"
		ship_download_page "$entry" "$page" "$version" "$label" "decky"
		for path in "steam-deck/$name" steam-deck/puca-decky.zip; do
			served="$(ssh_to "$entry" "curl -s $CURL_TLS --resolve $DOWNLOAD_HOST:443:127.0.0.1 'https://$DOWNLOAD_HOST/$path' --max-time 120 | sha256sum | cut -d' ' -f1")"
			if [ "$served" = "$local_sha" ]; then
				echo "PASS  $label serves /$path"
			else
				echo "FAIL  $label /$path is not the zip being shipped"
				FAILED+=("$label:decky-zip")
			fi
		done
		served="$(ssh_to "$entry" "curl -s $CURL_TLS --resolve $DOWNLOAD_HOST:443:127.0.0.1 'https://$DOWNLOAD_HOST/steam-deck/puca-decky.json' --max-time 60 | sha256sum | cut -d' ' -f1")"
		if [ "$served" = "$manifest_sha" ]; then
			echo "PASS  $label serves the update manifest for $version"
		else
			echo "FAIL  $label steam-deck/puca-decky.json is not the manifest being shipped"
			FAILED+=("$label:decky-manifest")
		fi
		record_sha256 "$entry" "$label" "$local_sha" "steam-deck/$name"
	done
}

main() {
	local sub="${1:-}"; shift || true
	case "$sub" in
		webapp)         cmd_webapp "$@" ;;
		mobile)         cmd_mobile "$@" ;;
		mobile-lite)    cmd_mobile_lite "$@" ;;
		mobile-notes)   cmd_mobile_notes "$@" ;;
		installer)      cmd_installer "$@" ;;
		installer-lite) cmd_installer_lite "$@" ;;
		backend)        cmd_backend "$@" ;;
		apk)            cmd_apk "$@" ;;
		apk-lite)       cmd_apk_lite "$@" ;;
		apk-notes)      cmd_apk_notes "$@" ;;
		decky)          cmd_decky "$@" ;;
		*) echo "usage: dual-ship.sh {webapp|mobile|mobile-lite|mobile-notes|installer|installer-lite|backend|apk|apk-lite|apk-notes|decky} ..." >&2; exit 2 ;;
	esac

	# Independent of what was shipped: confirm each host identifies as itself,
	# and report which one the PUBLIC domain currently resolves to. The second
	# line is the answer to "is the app talking to the new box?".
	echo
	echo "=== host identity ==="
	for entry in "${HOSTS[@]}"; do
		local label; label="$(label_of "$entry")"
		local seen; seen="$(remote_host_label "$entry" || true)"
		if [ "$seen" = "$label" ]; then
			echo "PASS  $label self-identifies correctly"
		else
			echo "FAIL  $label reports $HOST_HEADER '${seen:-<none>}'"
			FAILED+=("$label:identity")
		fi
		local certnames rc=0 wildcard
		certnames="$(remote_cert_names "$entry" "$API_HOST")" || rc=$?
		wildcard="*.${API_HOST#*.}"
		if [ "$rc" = "3" ]; then
			echo "INFO  $label no openssl on the box — served certificate name unchecked"
		elif [ -z "$certnames" ]; then
			echo "INFO  $label could not read the served certificate — name unchecked"
		elif [ "$(printf '%s\n' "$certnames" | grep -cF -e "$API_HOST" -e "$wildcard" || true)" -gt 0 ]; then
			echo "PASS  $label serves a certificate naming $API_HOST"
		else
			echo "FAIL  $label serves a certificate for something else:"
			printf '%s\n' "$certnames" | sed 's/^/        /'
			FAILED+=("$label:cert-name")
		fi
	done
	# Double quotes, NOT single: inside $( ) the quoting restarts, so a
	# single-quoted '^$HOST_HEADER:' greps for that literal string and always
	# reports <unknown>. Line 77's copy sits inside an outer double-quoted
	# string, where the same single quotes are literal and the variable DOES
	# expand -- the two forms are not interchangeable.
	local live; live="$(curl -sI https://$API_HOST/ --max-time 20 2>/dev/null | grep -i "^$HOST_HEADER:" | cut -d' ' -f2- | tr -d '\r\n' || true)"
	echo "LIVE  $API_HOST is currently served by: ${live:-<unknown>}"

	echo
	if [ "${#FAILED[@]}" -eq 0 ]; then
		echo "ALL HOSTS CONFIRMED."
	else
		echo "FAILED on: ${FAILED[*]}"
		echo "Do NOT consider this release shipped until every host is fixed and re-verified —"
		echo "a host silently left behind is exactly the stale-rollback problem this script exists to prevent."
		exit 1
	fi
}

main "$@"
