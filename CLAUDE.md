# Púca — working agreement

A self-hosted, end-to-end encrypted chat, voice and video platform. Rust/axum backend (`src/`), React+TS frontend
(`frontend/src/`), Tauri desktop shell (`frontend/src-tauri/`), Capacitor
mobile, PostgreSQL. Messages, DMs, attachments and SFU media are end-to-end
encrypted.

**THIS IS THE REPOSITORY TO WORK IN.** Development moved here from the old
`sovereign` checkout on 2026-08-25. Releases ship from this worktree — verified:
a clean clone of this tree byte-matches every migration recorded on both
production hosts, which is the gate `dual-ship.sh` enforces before it will
deploy a backend. The `sovereign` checkout still exists and is still private;
treat it as the archive it is becoming, not as somewhere to make changes.

**This repository is PUBLISHED** to `github.com/Fossferous/Puca`, and the repository is
PUBLIC. Anything committed and pushed is read by strangers.

**PUSHING — read this before you type a git push.** This worktree shares one
object store with the private Sovereign history: `main`, several work/archive
branches, five tags, the stash and a filter-branch backup ref all point into
material that has never been published and must not be. Exactly one push is
legitimate:

```bash
git push puca            # == puca-public -> refs/heads/main, pinned in git config
```

`--all`, `--tags` and `--mirror` would publish the private history, and there is
no undo — GitHub keeps pushed objects fetchable by SHA. A `pre-push` hook
enforces this on the public remote and stays out of the way of every other one;
if it ever refuses a push, it is right and you are about to leak something.

The published history is ONE root commit on purpose. Everything before it named
the operator's servers, containers and home network, and pattern-based redaction
kept missing things — including a personal email in the author field of fourteen
commits, which no file grep can find. Do not reconstruct that history here.

- **Never commit a secret, and never commit infrastructure identity.** Keys,
  `.env`, keystores and `google-services.json` are gitignored and none has ever
  been committed — keep it that way. The same now applies to **server IPs, SSH
  targets, host keys and LAN topology**: the operator-only files that carried
  them (`deploy/ops/hosts.conf`, `known_hosts`, the ship scripts) are gitignored
  and ship as `.example` templates. Real values live in your untracked copies.
- **Personal data is not yours to publish.** No real names of other people, no
  `C:\Users\<you>\…` paths, no personal email addresses.
- Publishing the *code* is now fine. Pasting **secrets** into an external
  service still is not.

---

## Start of every session — run this first

```bash
git worktree list && git status -sb && git log --oneline -3
```

This file is loaded automatically, but nothing tells you whether ANOTHER
session is already working. That check does:

- **More than one worktree listed** → another session may be live. Do not work
  in a folder you did not open; if you are in the main checkout and another
  worktree exists for the task you were given, use that one.
- **Dirty working tree you did not create** → a session is mid-edit, or one
  ended badly. Ask before touching those files; do not stash or revert them.
- **On a `work/` branch you did not create** → you are inside someone else's
  task. Confirm before continuing.

If the task is substantial and the main checkout is busy, make your own space
rather than sharing:

```bash
git worktree add ../puca-<topic> -b work/<topic>
```

## Branching

**The trunk here is `puca-public`, NOT `main`.** It is what pushes to `main` on
GitHub. A local branch called `main` also exists and it is *the old private
Sovereign trunk* — a different, unrelated history that shares this object store.
`git switch main` silently moves you onto it, where nothing you do reaches the
public repo and everything you commit is on the wrong lineage. Check with
`git branch --show-current` if you are unsure.

Work happens on short-lived branches named `work/<topic>`, e.g. `work/push-notifications`.
One branch per task, merged back to the trunk as soon as it is green, then deleted.
Long-lived feature branches caused the mess this replaced: the trunk sat 309
commits stale for seven months while everything shipped from a branch, so CI
never ran and a release script would have rolled production back to December.

```bash
git switch puca-public                 # the trunk (NOT main)
git switch -c work/<topic>             # your branch
# ...work, commit...
git switch puca-public
git merge work/<topic>                 # merge back
git branch -d work/<topic>             # tidy up
git push puca                          # publish (pinned refspec; see the top)
```

Always run the gates after a merge, not just before it. Git resolves *textual*
conflicts; it cannot see *semantic* ones — one branch renaming a function while
another adds a call to the old name merges cleanly and breaks the build.

**A branch never edits `CHANGELOG.md`.** Its user-facing entry goes in a file of
its own, `changelog.d/<topic>.md` (format in `changelog.d/README.md`; `npm run
lint` checks it), and the release bump folds every fragment into the release
section and deletes it. Every branch used to add its bullet at the same place
in `## Unreleased`, so every merge conflicted there: one release that merged
five branches needed six hand resolutions of that section. For the same
reason, write nothing in a shared file that counts what other branches add
(this file used to say how many no-server scripts `gates.mjs` runs, and every
branch that added one changed the number).

**Done means reviewed and committed.** Before a session reports a task done, it
runs ONE independent review of its own branch: a fresh subagent given the diff
(`git diff puca-public...HEAD`) and the files, not the author's conclusions,
asked for real defects with a concrete failure scenario. Check each finding in
the code, fix what is real with a test that fails without the fix, and stop
after a round that finds only lows (list those). Then commit everything, so
nothing is left uncommitted, and report the SHAs and what the review found.
When the review came only after the merge, each release took a further round
trip: the 0.9.861 power-off's medium timer race was found then, after its
session had already reported done.

## Two sessions at once — use worktrees

Two sessions in the same folder share the same files on disk and will corrupt
each other's work. Branches do not prevent this. A worktree gives each session
its own directory backed by the same repository:

```bash
git worktree add ../puca-<topic> -b work/<topic>   # new folder + branch
git worktree list                                       # what exists
git worktree remove ../puca-<topic>                # when merged
```

Point the second Claude Code session at `../puca-<topic>`. Keep concurrent
sessions on **different areas of the codebase** — parallelism is safe when the
work does not overlap, not because merging is clever.

Each worktree needs its own `npm install` (`node_modules` is not shared).

**At most three heavy sessions at once on one machine.** Heavy means a session
running an emulator, a throwaway backend with LiveKit, or the full gates; the
rest wait their turn. With five at once plus the gates, vitest's real-time
tests time out and every run is slower.

**Keep throwaway test infrastructure out of `%TEMP%`.** Windows' Storage Sense
deletes files under Temp that have not changed for a day. On 2026-11-11 it took
part of a throwaway Postgres cluster's `base/` and `global/`, so every
`CREATE DATABASE` on it failed. Put a cluster, and any helper script you will
want again tomorrow, in a folder outside Temp (and outside the repo).

---

## Deploying

Production domains, the install path, the systemd unit, the service user
and the database name all live in **`deploy/ops/hosts.conf`, which is
gitignored** — every ship/verify script sources it. Do not copy real values
back into this file or any other tracked one; `hosts.conf.example` documents
each setting. There is no `/health` route: health is `GET /` returning 200.

Those settings exist because a deployment is usually older than the name the
project currently goes by. Point them at whatever your servers ALREADY run and
you can release from this repo without renaming a live `/opt` directory,
systemd unit, system user or database — none of which a user can see, and every
one of which is a way to take production down for nothing.

**EVERY host listed in `hosts.conf` must receive every release.** If you keep a
second box as a rollback target, that rollback is only real if it has kept
receiving every release — otherwise "rolling back" means downgrading every user
to whatever it was last given, without warning.

**The LAN waker does not ride a release, and `check-versions.sh` now says so.**
0.9.1 retired the query-string token and moved the waker to a header in the
SAME commit; the server half shipped, the waker half did not, and every surface
reported agreement for five days while the Wake button was dead — ~1,440
refusals a day, found by reading the journal on a hunch. The check now compares
a fingerprint of `crates/puca-waker` against the one `ship-waker.sh` records in
`/opt/<unit>/SOURCE_SHA`, and separately fails a waker that is running but
REFUSED. **Change that crate and the version check fails until you run
`ship-waker.sh`.** The fingerprint covers the whole root `Cargo.lock` too
(`deploy/ops/waker-source-sha.sh`), so a lockfile change that never reaches
the waker (0.9.867's lettre bump) fails it the same way: ship the waker in
that release.

**Ship with `deploy/ops/dual-ship.sh {webapp|mobile|mobile-lite|mobile-notes|installer|
installer-lite|backend|apk|apk-lite|apk-notes|decky} ...`, never a manual `scp`/`ssh` to one
box.** A single-host deploy leaves the others silently stale, which looks
identical to a successful release. dual-ship.sh refuses to report success
unless it verified EVERY host individually, over that host's own loopback — if
you run an origin lock (only your CDN may reach the origin), an external check
depends on the caller's source IP being exempt, and a changed source IP once
turned a perfectly healthy box into a connection timeout.

**The `*-lite` subcommands ship the Lite variant** (no remote-control code —
My Devices, Wake-on-LAN, remote file transfer, in-call screen-share control —
excluded at compile time, not just hidden). Lite is a separate artifact under
a separate name (`INSTALLER_NAME_LITE`, `MOBILE_BUNDLE_PREFIX_LITE`,
`APK_PREFIX_LITE` in `hosts.conf`), uploaded **alongside**, never over, the
full one — both variants ship the same version number. `apk-notes` ships
Púca Notes' own Android app (a third APK, not a variant: its own id) under
`APK_PREFIX_NOTES`, with the same page-must-link-it gate, and `mobile-notes`
ships its OTA bundle. **Púca Notes' steady-state rule: `mobile-notes` AND
`apk-notes` every release** — the OTA brings installed apps up to date, the APK
keeps a fresh install from the download page current. Notes APKs up to 0.9.815
have no updater: each existing install needs ONE manual install of the first
OTA-capable APK, after which it updates itself (docs/NOTES.md, *Updates over
the air*). `apk-lite` refuses to
publish until `deploy/download-site/index.html` actually links the exact lite
APK filename, the same page-and-APK-ship-together gate `apk` has. The
installer links carry no version in their filenames, so neither installer
subcommand has that gate — the page's own HTML comments say which names must
be kept in step by hand. **There is no lite webapp and no lite backend** —
the web app and the server are shared unconditionally between both variants,
so `webapp` and `backend` ship once and cover both.

**`decky` ships Púca for Steam Deck, on its OWN version** (`integrations/decky/
package.json`, not tauri.conf.json): `npm run release -- --key <mobile-updater-rsa.key>`
in `integrations/decky` builds, signs and checks `out/puca-decky-<ver>.zip` and
`out/puca-decky.json`, and `dual-ship.sh decky <zip> <json>` publishes them under
`downloads/steam-deck/` with a stable `puca-decky.zip` (what the page links and people
type into Decky). Installed plugins update themselves from there, and install only what
verifies under the key they carry, so the ship refuses a release the PUBLISHED one would
not accept, or one that is not newer (`integrations/decky/scripts/verify_update.py`, against the zip the
download site serves now). Ship the plugin when it changes, not every release; raise its
version first. Its update check asks the page for `downloadSite()` (docs/EMBEDDING.md,
new after 0.9.846): until a webapp with it ships, installed plugins see no updates.

**The download page's iPhone "Install with one tap" is a configuration profile the
BACKEND serves** (`GET /api/ios-web-clip`, `src/update_routes.rs`), not Caddy: iOS
offers a profile only as `application/x-apple-aspen-config`, and a stock mime
database has no `.mobileconfig`, so serving it from the download vhost would have
needed a production Caddyfile line. `dual-ship.sh` renders it per deployment from
`APP_HOST` and `frontend/public/apple-touch-icon.png` (`make-web-clip-profile.mjs`;
it refuses to ship a page that links the route if it cannot), puts it at
`$INSTALL_DIR/ios-web-clip.mobileconfig` on EVERY host and proves each host answers
it with the right type and bytes BEFORE any artifact or the page goes up.
**Ship the backend to every host before the first page ship that carries the link** (a
404 fails the ship by design, with that instruction). The profile is deliberately
unsigned (the operator's TLS certificate is the wrong kind and renews every couple of
months); the page says what "Not Verified" means.

Mobile OTA is variant-aware over one query param: the installed app requests
`GET /api/mobile-updates/check?variant=lite` (full omits the param), and
`src/update_routes.rs` resolves that to `mobile-update-lite.json` instead of
`mobile-update.json` on the server (env vars `MOBILE_UPDATE_FILE_LITE` /
`MOBILE_UPDATE_FILE` override the filenames; defaults match). `mobile-lite`
writes the lite manifest and verifies it through that same query param,
demanding the `"variant": "lite"` tag in the answer — the version number alone
proves nothing, since both variants ship the same one and a backend that
predates the variant-aware route answers `?variant=lite` with the full
manifest. Never assume the plain endpoint reflects a lite ship.

Púca Notes' Android app is the third channel: `?variant=notes` →
`mobile-update-notes.json` (`MOBILE_UPDATE_FILE_NOTES`), written by
`mobile-notes` and demanded back tagged `"variant": "notes"` — **ship the
backend before the first `mobile-notes`**, or that check fails by design. Its
bundles are signed with a SEPARATE key (`notes-updater-rsa.key` in the keys
directory; the Notes APK embeds only the public half), built with
`node scripts/build-notes-app.mjs --ota` and signed with
`encrypt-bundle.mjs --notes`. Every mobile subcommand now proves the bundle
verifies under the key the TARGET app embeds (`deploy/mobile/verify-bundle.mjs`)
and refuses the other app's `<bundle>.channel`. A change that adds a native
plugin or permission to the Notes app raises `min` in
`frontend/notes-app/native-min.json` (vitest and `build-notes-app.mjs` fail
until its recorded surface matches), and ANY change to the Notes native layer
fails the same gates until `latest` there is raised with
`node scripts/notes-native-min.mjs --record-latest <ver>`. Every `mobile-notes`
publishes the `min` floor, never lower than a host already serves, so older
APKs prompt for the new install instead of applying a bundle they cannot run.
`latest` becomes the manifest's `native.version` (the optional "new app
available" nudge), carried in the bundle's `.native-latest`; it MAY be lower
than what a host serves today (0.9.831 publishes 0.9.827 where hosts served
0.9.830), and a `--native-version` flag is ignored with a warning; `check-versions.sh` FAILS until the page
links an APK at least that new. The download page
(`deploy/download-site/index.html`) understands `?variant=lite` too, so the
client's own "no update path" fallback (`api/appVersion.ts`'s
`openDownloadPage`, which appends `?variant=lite` when `RC_ENABLED` is false)
lands a lite user on the lite tab, not the full one.

Confirm which box actually answered a request with
`curl -sI https://$API_HOST/ | grep -i "$HOST_HEADER"` (both from `hosts.conf`).
Remove a host's line from `hosts.conf` once that box is genuinely
decommissioned, so the ship scripts stop expecting it.

**Version** is authored in `frontend/src-tauri/tauri.conf.json` — but it is
not the only file that has to change, and believing otherwise cost a build.
`frontend/android/app/build.gradle` carries `versionName` and
`baseVersionCode` (which must be minor*10000+patch), and
`node scripts/check-lite-identity.mjs` FAILS the lite build until both match
the tauri version. That gate is the only thing standing between you and an APK
that lies about its version, so bump all three together. The `version`
fields in `frontend/package.json` and the root `Cargo.toml` are frozen fossils
(0.8.21) that nothing reads — do not bump them, and never read them as current.

Order: **client surfaces before the backend**, unless the client needs a server
change to exist first. A server-first deploy has caused a production incident
here before: the server started answering in a shape the shipped clients did not
understand yet.
The reverse also exists: a change that makes the server enforce something the client
used to hide (a collection's deny, 0.9.859) ships the backend first, because a new
client against an old server draws what the server still sends.

The steps below are what `dual-ship.sh` does per artifact, per host — read them
to understand the mechanics or to deploy by hand in an emergency; do not run
them against a single host as the normal path.

1. Run `deploy/ops/check-versions.sh --preflight` — is the version you are about
   to build still free? Other sessions ship too. Then bump the version and run
   all gates.
2. Build the installer with `npm run tauri:build`, which merges the
   untracked `frontend/src-tauri/tauri.release.json` (see
   `tauri.release.example.json`) so the binary's updater endpoint is YOUR
   download host — it prints the endpoint it baked in, every time, because a
   build against the tracked placeholder silently never finds an update. The
   Tauri signing key is **not** loose in the keys directory — it is inside the
   `key-backups/` bundles, and since 2026-09-02 there are **TWO**, deliberately:
   `puca-keys-<ts>.tar` holds `tauri-updater.key`, `puca-key-passwords-<ts>.tar`
   holds its `.password`. A key and its passphrase in one archive is a key with
   no passphrase, so `backup-keys.sh` splits them and refuses to write a bundle
   that carries both. Extract from both, export
   `TAURI_SIGNING_PRIVATE_KEY` / `TAURI_SIGNING_PRIVATE_KEY_PASSWORD`, build,
   then delete the extracted copies. Without it `npm run tauri:build` fails
   (`createUpdaterArtifacts: true`). Bundles made before that date are single
   tars and still restore fine — nothing reads them programmatically.
3. Webapp: build locally and ship as a tarball — **there is no npm on the
   container**.
4. Mobile OTA: every bundle must go through `deploy/mobile/encrypt-bundle.mjs`.
   An unsigned bundle is rejected by the installed app. The manifest must be
   written to **`/opt/puca/mobile-update.json`** — the app reads it via
   `GET /api/mobile-updates/check`, which the backend resolves relative to its
   working directory. `downloads/mobile-update.json` is a different file that
   nothing reads; publishing only there froze mobile on 0.6.15 for six
   releases. Verify with `curl https://chat.example.com/api/mobile-updates/check`,
   not by looking at the file.
5. Backend: built **on the server** (`cargo` lives under root's home there).
   Upload `src.tar.gz`, extract, build, install over `$INSTALL_DIR/$SERVICE_NAME`,
   restart. Migrations run automatically at startup. `dual-ship.sh backend`
   builds **once** (on the first host in `hosts.conf`) and copies the resulting
   binary to every other host rather than rebuilding per host. That is only safe
   while every host runs the same distribution, libc and architecture — verify
   that yourself for your own fleet, and re-verify it whenever a host is rebuilt
   or upgraded. It also removes any chance of two hosts ending up on subtly
   different builds of the same commit.
6. Verify every surface: served artifact hash must equal the local one. Verify
   through the endpoint the CLIENT actually calls, not the file you wrote — a
   correct file in the wrong place looks identical to a successful deploy. Run
   that verification **over the host's own loopback via ssh, never
   `--resolve` from your own machine** — the origin lock drops non-Cloudflare
   traffic, so an external check depends on your current source IP being
   exempt, which it may not be; a changed source IP once produced a timeout
   against a perfectly healthy box.

Keep a rollback of whatever you replace, and take a database dump before any
migration.

### Deploy traps that have cost real time

- **`Get-Process puca | Stop-Process` kills the user's DESKTOP app.** Since
  0.9.0 the desktop binary is `Puca.exe`, and PowerShell process names match
  case-insensitively, so the throwaway-stack scripts' "stop the debug
  backend" line closed the owner's running app on every harness run. Stop a
  test backend by the PID you started, or by its own path: for the renamed
  copy below, `Where-Object { $_.Path -like '*puca-rig-backend.exe' }`.
- **Every update of the full desktop app kills a debug backend.** This is the
  reverse of the trap above. Before it installs, Tauri's per-user installer runs
  `KillProcessCurrentUser "Puca.exe"`. That call matches image names
  case-insensitively, checks only the owner's user SID and calls
  `TerminateProcess(…, 1)`. So `target\debug\puca.exe` dies whenever the
  owner's desktop app takes an update, which is every release. It exits with
  code 1 and writes nothing to its log. (The Lite installer kills
  `Puca-Lite.exe` instead, so a Lite update leaves it alone.)
  - A Deck rig's backend died this way on 2026-10-24, ten seconds after the
    owner left a call and the pending 0.9.848 install ran.
  - It was first blamed on PID reuse. That cannot happen here: a living child
    keeps its dead parent's PID reserved.
  - Run a throwaway backend from a copy under another name
    (`cp target/debug/puca.exe <scratch>/puca-rig-backend.exe`), with the repo
    root as its working directory.
- **The backend tarball must carry `SOURCE_COMMIT`.** `GET /source` (AGPL §13)
  reports the commit `build.rs` embeds; a tarball has no `.git`, so write it
  first: `git rev-parse HEAD > SOURCE_COMMIT` and include the file in
  `src-<ver>.tar.gz` beside `Cargo.toml` (it is gitignored; delete it after).

- `tar -xzf` on the server needs `--no-same-owner`, or it fails applying a
  Windows uid. It also needs `--touch` plus `find … -exec touch {} +`, or stale
  mtimes make `cargo build` "finish" in 0.2s and reuse the **old binary**. A
  real backend rebuild takes ~50s — if you see 0.2s, you shipped nothing.
- SSH from the **Bash tool** needs `-i ~/.ssh/<your-deploy-key> -o IdentitiesOnly=yes`:
  Git Bash cannot see the Windows ssh-agent, and a deploy key with a
  non-default filename is never offered automatically. From **PowerShell**, plain `ssh` works
  via the agent. Never combine `IdentitiesOnly=yes` with an agent-only key.
- Git Bash has no `zip`; use `python -c "shutil.make_archive(...)"`.

---

## Gates — all of these, before shipping

```bash
cd frontend && npm run typecheck && npx vitest run && npm run build && npm run lint
cargo test                                   # repo root
cargo test --bin puca -- collection_tests differential_tests    # a collection's overwrites reach the channels inside it (docs/USER_GUIDE.md, Collections and permissions): the table of cases across all three resolvers, the monotonic law, loops, stream-only; needs TEST_DATABASE_URL (skips itself otherwise). The same rule at the handler level: `cargo test --bin puca mode_handlers::tests::db` (create announces to the viewer set, a move sweeps and refuses a loop, no SFU token or key for a denied room)
python3 scripts/check-sql-bind-types.py     # one SQL text, one bind type per parameter (sqlx caches statements by TEXT: a second width is an intermittent 22P03/08P01 in production). Asks rustc for every .bind() type (QueryBuilder and other runtime-built SQL must be described in its REVIEWED_RUNTIME_SQL); ~70 s; also in CI
cd frontend/android && ./gradlew testDebugUnitTest    # the pure-Java logic
cd frontend/notes-app/android && ./gradlew testDebugUnitTest   # Púca Notes' pure-Java logic (reminder plan/merge, token rule, geofence parity with Púca); needs a cap sync first (npm run notes:android) and ANDROID_HOME
cd frontend/notes-app/android && ./gradlew :app:connectedDebugAndroidTest   # on a HEADLESS emulator (-no-window -no-audio): the bridge-typing test the JVM cannot reach (PluginArgsBridgeTest)
cd integrations/decky && npm ci && npm run typecheck && npm test && npm run test:py && npm run package   # Púca for Steam Deck (the Decky plugin, docs/STEAM_DECK.md): its own toolchain and node_modules; `package` builds, then makes the zip Decky installs and refuses one Decky would not start
node frontend/e2e/feature-flows.mjs          # needs a backend + isolated DB
cd frontend && node e2e/games-live.mjs          # card games as ACTIVITIES, BOTH halves, no reload after sign-in: on by default, the launcher, every page seeing an activity start (notice, tile, sidebar marks) within 2.5 s, the owner's switch off/on reaching everyone live, four players (one a 390x844 phone) and a spectator, >=10 Hold'em hands + >=5 Blackjack rounds (the 1.5 s deal pause measured), grace drops, every received frame scanned for leaked cards, an old-client socket sent no game or switch frame; needs APP= / API= against a throwaway backend (header of the file), ~12 min
cd frontend && APP= API= OUT= node e2e/server-gone-live.mjs   # a server going with no moderator doing it, for real clients on a throwaway backend (header of the file): the owner disbands it, or the same account leaves it on another device (a 390x844 phone), every frame read off each page's socket: gone from the rail with no reload and said why, never as a kick; a call on it ends and says so, on screen or from another server, and what they were writing is in a notice; the device that pressed goes on to its next server and says nothing; a device asleep through it catches up on waking with no bare "Not a member" on screen; CONTROLS: a call on the owner's OTHER server goes on with audio still arriving and that server still carries messages, the people left on a server stay, a member of a different server is sent nothing; OLD_APP= (a bundle built before the change) walks an older client on this server; LK_API= LK_KEY= LK_SECRET= with the backend on a loopback-only LiveKit adds the same on sfu_mode rooms, by what ListParticipants says; silent (--mute-audio)
cd frontend && APP= API= OUT= [OLD_APP= LK_API= LK_KEY= LK_SECRET=] node e2e/channel-gone-live.mjs   # a channel, voice room or collection deleted under people in it, real clients, and what the SERVER says afterwards (the account's voice room from OwnVoiceState on a fresh socket; LiveKit's ListParticipants): calls end and say so once, the server has nobody left in the room (OLD_APP, a build that never leaves by itself; a card-table player on a raw socket; a phone with its sockets cut, LiveKit session alive), a collection's voice room, a mode's main channel (mode stays on); CONTROLS: a room beside it, another server's call; needs APP= / API= against a throwaway backend (header of the file), ~6 min. The Rust side (`cargo test --bin puca mode_handlers::tests`) pins the rest: people taken out together hear no UserLeft of each other, the tail runs when the request is gone, and a delete that failed empties nothing
cd frontend && APP= API= OUT= PGDB= PGPORT= [OLD_APP= LK_API= LK_KEY= LK_SECRET=] node e2e/newcomer-voice-key-live.mjs   # a newcomer is handed the keys of the voice channels that existed before them (components/useChannelKeyUpkeep.ts), every verdict read from the DATABASE (channel_keys at each channel's current epoch, servers.member_generation): with the owner's page open a joiner holds the sfu_mode voice room's and the text channel's current key, minted for the new generation (CONTROL: a collection gets no rows); with nobody online a second joiner holds nothing (the positive control) until the owner signs in on a fresh device and opens the server (the catch-up), which mints no first key for a room nobody used (CONTROL: the ordinary MemberJoined re-wrap does); with LK_* on a loopback-only LiveKit each newcomer's real join (one in FIREFOX, the reported browser) is issued its SFU token with no "Channel encryption key unavailable", the Edge one ACTIVE in LiveKit with its microphone (Firefox's media prints SKIP: no loopback ICE candidate on Windows), and no sign-in or join writes a key; OLD_APP= a 0.9.860 build (d8157eda) is the NEGATIVE CONTROL and must fail every voice check while the text key still reaches the first joiner; backend with STUN_SERVERS= (header of the file), ~5 min
cd frontend && APP= API= OUT= node e2e/modes-walk.mjs          # server modes (docs/SERVER_MODES.md), owner on a 1280x800 desktop and a member on a 390x844 coarse-pointer phone: defined in the real Modes tab, a real background and accent; switched from the real selector with the phone not reloading (channels, label, notice, background and the accent as a set token all arrive live); hidden channels still in the API's list, and a real #mention of one opening it; a voice room under a ticked collection hidden with it, warned about, called back and disconnected; Join from the notice (not offered to someone already there), Call everyone back, by a role holding only Move Members too, a member's real voice call ended by turning off with the warning first and the toast after, the notice cleared for those who still had one; the real personal-switch checkbox; a picture over the size limit and a GIF; a role holding Switch Modes (bit 31) switches and stays positive when edited; every run of real text on the picture at 4.5:1 over every pixel actually rendered behind it (a screenshot with the text made transparent) and the accent at 4.5:1 / 3:1 on all eight themes, with high contrast and the personal switch taking the look away and a theme change mapping the picture again (a bright picture and a dark one, and the theme's own text colours as the control that must FAIL); with LK_API= LK_KEY= LK_SECRET= PGDB= PGPORT= and the backend on a loopback-only LiveKit it adds ~6 min on sfu_mode channels, asking LiveKit's ListParticipants who is in each sfu_<id> room (SFU_ONLY=1 runs just that): a switch takes everyone out, a client that ignores being told and a session whose socket died among them, a channel shared with the next mode keeps the very same session, Call everyone back moves them, the auto-off counts a person in a call and a session with no room entry and not a stream-only account; needs APP= / API= against a throwaway backend (header of the file); silent (--mute-audio)
cd frontend && node e2e/games-walk.mjs          # the activities and the card table's layout: 1280x800 + 390x844 coarse pointer, the launcher's sheet, the notice and the tile, keyboard-open raise sheet, 44 px targets, 460 px overflow controls, all eight themes with and without high contrast for the table AND the activity surfaces (picker, notice, tile, sidebar marks; one screenshot each); same env
cd frontend && node e2e/sidebar-toggles-walk.mjs   # the BUILT bundle's cascade through a real backend, 1280x800 and a 390x844 phone: a voice channel under a collection drawn once, as a voice row that joins and shows who is in it (control: an injected # row must fail); a collection of voice rooms opens, says what it holds, edits, deletes (naming its rooms), hides with Hide Muted Channels; a drag keeps the one voice order; another member's list hears of a delete and a reorder with no reload, and a delete closes what they had open of it (a channel, a collection, a call, on the server they are looking at or not; controls: looking elsewhere and an unrelated delete keep the call); a manager who cannot see all of a collection is refused and told why (control: the owner's question names the hidden room); an open collection's header follows a rename, an emptied topic stays empty, a save does not undo another manager's move; a cancelled Create Subchannel leaves no parent behind; a channel under a nested collection has one row and that collection is not offered as a parent; modes read Parent Collection, and Edit Channel's real "No parent (top level)" takes a text channel and a voice room out of their collection, on the phone too with no reload, and a voice room out of the mode with it; a delete seen by another member: their call in a room of it ends with a toast naming the room, on the server in view or another, and what they were writing in a channel of it goes in a notice, the next channel's box empty and Enter posting nothing; a channel under a collection a member is denied is not listed to them at all and is refused (404) when asked for by number (controls: the same member had a row before the deny; a channel inside with its own allow is listed and drawn at the top); every switch on Server Settings > Overview and Modes a real one (control: the bare dot forced back must fail) on all eight themes x contrast at 3:1, 44 px, real clicks, real taps, real Tab and Space, and Save reaching the server; the server menu's own switch, Edit Channel's checkboxes (controls: collapsed, see-through, not what a click hits) and a sweep of every form group's checkboxes, Login and Notes' sign-in among them; needs APP= / API= (a build against a throwaway backend, header of the file)
cd frontend && APP= API= OUT= node e2e/sidebar-hide-hover-active-walk.mjs   # the channel list's folds, the who-is-in-it card and Active in your servers in the BUILT bundle through a real backend (header of the file), 1280x800 with a real mouse and 390x844 with real touches: the Text Channels and Voice Channels headings and each collection fold from the mouse, a finger and the keyboard, a folded group keeps the open channel, every unread one and (voice) every room with somebody in it and says how many it holds back, per server on this device only; a mouse resting on a voice row or Tab to it opens a card naming who is in the room or 'Nobody is here', a phone opens none, Space/Enter taken by a hotkey joins nothing; the panel under the member list lists the voice channels with people in them in EVERY server the account is in (a room appears and goes with no reload, a page loaded mid-call shows it), never a server the account is not in nor a channel it may not view, a row goes to its server without joining, and Settings > Appearance turns it and its reads off; all eight themes x contrast (words 4.5:1) and 44 px on touch; the same walk against a bundle without the change is the negative control; silent (--mute-audio), no LiveKit
cd frontend && APP= API= OUT= node e2e/mobile-ui-sweep-walk.mjs   # the phone sweep (2026-11-12) on the BUILT bundle through a real backend (header of the file), 390x844 and 360x800 with real taps (what elementFromPoint hits): every field a phone types into at 16px (composer, sign-in password, emoji search, Server Settings description; CONTROL: a field forced to 15px) and the empty composer's placeholder on one line; the bottom bar on the theme, every label 4.5:1 on all eight themes x contrast; a tap on a setting's name or hint toggles it; the header's checklist button unstyled like the pin (CONTROL: a bare button); a long name's message time whole, on one line, in the window; a long address's link card wrapped inside it; Tasks' empty state off the edges and Chat leaving Tasks; the @ list across the composer with 44 px rows; on a mesh call the LIVE badge clear of the fullscreen button (in the in-app fullscreen too, with a side safe area) and nothing in the phone's voice bar overlapping, the room's whole name in the bar (the badge its lock) and in the call view's header, and SIDEWAYS watching the stream with a camera on the camera strip clear of the floating call bar; Friends' Add Friend whole with no sideways scroll and its search box its row's width; the header's search box saying its whole word and the channel name four letters wide under pressure; with <html data-keyboard-up> the bottom bar gone and the chat at the keyboard (CONTROL: a focused box with no keyboard keeps it); as Android a message, member and channel taking no text selection and a field inside a message keeping it, as an iPhone selection kept; --text-faint and an offline member's name 4.5:1 on all eight themes x contrast; a just-tapped checklist button with :hover forced painting no box; a single click on a Settings hint's selected words toggling it; on the owner's 1280x800 desktop, Friends' All and Pending search boxes take their row at rest and focused (Chat.css's chat-header width held them at 200 px); and `stick` (ONLY=stick, ~4 min more; needs `npx playwright install webkit`): as an iPhone in WebKit (its keyboard a shrunk visual viewport), as Android in Chromium (its keyboard a resized page) and on a 1280x800 desktop, the newest message stays at the message box with the keyboard up, after every keystroke up to the box's 200 px ceiling, with the other side's typing indicator up, as a message and a link card arrive, after your own send and with the keyboard down again (CONTROLS: a reader 400 px up and one wheel notch up keep their exact scrollTop through all of it; the bundle before components/repinOnResize.ts and growToFit.ts fails 8 checks); the same walk against a bundle without the changes is the negative control; silent (--mute-audio), no LiveKit, ~6 min
cd frontend && APP= API= [OLD_APP=] [OLD_TYPER_APP=] node e2e/typing-resume-live.mjs   # "X is typing" names only people typing now (components/typingIndicator.ts), the real web client through a throwaway backend (header of the file), a 390x844 touch viewer and a desktop typer typing real keys: live (gone within 1 s of their message), away (a hidden page back 1.5 s after the message shows nobody), room (a typer in one channel not named in the next), held/abandon (the page held by the debugger with its socket open, as iOS suspends a Home Screen app: no held ping brings back a typer who stopped 20 s before), stop and still (CONTROLS: shown within 1 s, gone 5 to 6.3 s after the last ping), next (a short message then straight on: back within 1.5 s of their first key and shown while they type, the ping after the message); OLD_APP= the viewer from before the change must fail live, away, room, held and abandon; OLD_TYPER_APP= a composer that does not start its 3 s over at an answered send must fail next; silent (--mute-audio), ~5 min
cd frontend && SERIAL=emulator-NNNN API= node e2e/android-phone-sweep-live.mjs   # the same sweep on the REAL debug APK on a HEADLESS emulator (only an emulator-NNNN serial is accepted), the phone's own gestures through adb: Android's Back closes the long-press message menu and then Settings with the app staying in front, and with nothing open leaves the app (CONTROL); the newest message stays at the message box through the REAL soft keyboard (a real tap raises it, words typed through adb grow the box to its ceiling, Enter sends, Back closes it; CONTROL: a reader a real finger scrolled up keeps their scrollTop), which passes before the fix too because the Android WebView keeps a list at its end by itself: a guard, with mobile-ui-sweep-walk.mjs's `stick` as the negative control; a real long press opens the message menu and selects no words; a tap on the message box raises the soft keyboard and the bottom bar steps aside, Back closes the keyboard with the box still focused and the bar comes back; needs a throwaway backend and the local cleartext debug overlay (header of android-share-live.mjs), silent (-no-audio)
cd frontend && SERIAL=emulator-NNNN API= APP= [APK=] [OLD=1] node e2e/android-typing-resume-live.mjs   # the same on the REAL debug APK on a HEADLESS emulator (only an emulator-NNNN serial is accepted), sent away with Android's Home key and back with am start, what the page handled read from a recorder put in before the app's script (DevTools detached while away): shown while they type and gone within 1 s of their message; Home for 20 s while they type 7 s and send, back 1.5 s after: their message there and nobody typing (PREMISE: message and pings handled while hidden), then typing now shown again and gone 5 to 6.3 s after the last ping; OLD=1 with the debug APK from before the change (APK= installs it, uninstalling first) is the NEGATIVE CONTROL and fails live (4.5 s) and away (3.0 s); env as android-share-live.mjs's header (a throwaway backend, the debug APK built against API with the local uncommitted cleartext overlay; adb reverse of the API port is done here), APP the web app of this tree against the same API; ~3 min
cd frontend && SERIAL=emulator-NNNN API= [APK=] [OLD=1] [OUT=] node e2e/android-reply-scroll-live.mjs   # a tap while scrolling never replies to or quotes a message by itself (components/touchMessageActions.ts; the owner's report of 2026-11-30), the REAL debug APK on a HEADLESS emulator (only an emulator-NNNN serial is accepted), every gesture a real one through adb input, what each press came down on and clicked read from a recorder in the page: six taps where a closed bar's Reply or Quote would be (measured with :hover forced through DevTools), each after a flick, come down on the message (PREMISE), set no reply, quote nothing and open that message's bar; two taps in one place (25 ms and 1 s apart), the second on the Reply the first opened, set nothing; flicks and a slow drag draw no bar, and an open bar closes when the list scrolls; POSITIVE CONTROLS: a tap opens the bar and a real tap on its Reply sets the reply, on its Quote quotes (each what a tap there hits), and the long-press menu's Reply sets the reply; OLD=1 with the debug APK from before the change (APK= installs it, uninstalling first) is the NEGATIVE CONTROL: a tap that came down on the words is clicked on the Reply or Quote its own hover drew, and scrolling draws bars; env as android-share-live.mjs's header (a throwaway backend, the debug APK built against API with the local uncommitted cleartext overlay; adb reverse of the API port is done here); ~4 min
cd frontend && SERIAL=emulator-NNNN API= APP= [APK=] [OLD=1] [OUT=] node e2e/android-reopen-toasts-live.mjs   # a pile of messages landing as the app comes back (within 30 s of it, each within 1.5 s of the conversation's last) is one card per conversation that counts, not a card per message (components/messageToastStack.ts; the owner's report of 2026-12-03, "the screen will be filled with popups saying they sent a message"), the REAL debug APK on a HEADLESS emulator (only an emulator-NNNN serial is accepted) and a headless Edge sender sending five DMs and four messages in a channel the phone does not have open, the phone reaching API through a relay in the walk that HOLDS what the server sends to the app's socket while the phone is away (the network's part: Doze, a carrier NAT, TCP's backoff; REST and the native delivery socket pass), what the page handled and drew read from a recorder put in before the app's script (message blips counted and silenced): Home 25 s, handed over 1.5 s after the return (PREMISE: all nine frames handled visible, after it) is two cards, the DM's "5 new messages" and the channel's "4 new messages", two on screen at most and one blip per conversation (PREMISE: blips are played and counted); the same handed over 6 s late and after the power key; CONTROLS: the app open, and again past the 30 s settle window, a card and a blip per message (nine, four at a time); away with nothing held, the frames handled hidden, one Android notification per conversation and no card; OLD=1 with the debug APK from before the change (APK= installs it, uninstalling first) is the NEGATIVE CONTROL and fails all three (nine cards, four at a time, nine blips); env as android-share-live.mjs's header (a throwaway backend, the debug APK built against API with the local uncommitted cleartext overlay; adb reverse of the API port onto the relay is done here), APP the web app against the same API; ~6 min
cd frontend && SERIAL=emulator-NNNN API= [APK=] [OLD=1] [OUT=] node e2e/android-keepalive-off-live.mjs   # a page that starts with "Deliver in the background" off tells the native keep-alive service so (api/mobileApp.ts `declared`: a fresh page's first declaration always goes out, all-off included, after a 3 s settle window for the geofence reason): the REAL debug APK on a HEADLESS emulator (only an emulator-NNNN serial is accepted), the switch turned off and on by real taps in Settings > Notifications, what runs read from `dumpsys activity services` and the shade (id 4712): "Connected" left by the page before a reload, and "In a voice call" left by a reload mid-call, are gone within 12 s of the reload with the switch stored off; CONTROLS: the switch itself stops and starts the service, and force-stop takes it down with a fresh start leaving it down; OLD=1 with the debug APK from before the change (APK= installs it, uninstalling first) is the NEGATIVE CONTROL and fails both reloads; env as android-share-live.mjs's header (a throwaway backend, the debug APK built against API with the local uncommitted cleartext overlay; adb reverse of the API port is done here); ~3 min
cd frontend && SERIAL=emulator-NNNN node e2e/android-share-live.mjs   # the ANDROID APP shares its screen (api/nativeScreenShare.ts, SovereignScreenSharePlugin.java + ScreenShareService.java: MediaProjection -> JPEG over a private WebMessagePort -> a track in the page, so the call's own E2EE carries it) to a headless desktop viewer: the real debug APK on a HEADLESS emulator (only an emulator-NNNN serial is accepted), Android's consent answered through uiautomator (Cancel starts nothing, Share entire screen starts), both panels Encrypted, the viewer's decoded picture compared with adb screencap (an 8x16 likeness, never framesDecoded), the app in the background still sharing, the phone turned sideways and back TURNS times (default 5), each way still the phone's screen (likeness), Stop sharing from the notification and from the app; WALK=1 does it at 390x844 with real touches and measures Share, the arrow and the settings dialog; SFU=1 over a loopback-only LiveKit (header of the file, which also says how the debug APK reaches a cleartext throwaway backend)
cd frontend && SERIAL=emulator-NNNN API= APP= OUT= [SFU=1] node e2e/android-control-live.mjs   # CONTROL of a phone that shares its screen (api/phoneControl.ts, the APK's :phone-control AccessibilityService; docs/REMOTE_CONTROL.md, Controlling a phone): the real DEBUG APK on a HEADLESS emulator and a headless Edge viewer (APP may be the BUILT bundle served by vite preview: the walk reads the viewer through its page and the REST API only), every effect read back from the phone (uiautomator dumps, screencaps, its own log): with the service off the prompt says how and Allow cannot be pressed, its button lands on Púca's entry in Android's settings, a cancel takes the prompt down and asking again at once is held off (no prompt); a Deny grants nothing and a click then changes nothing; the page's Allow alone starts nothing, Android's own dialog asks naming the viewer, and its Cancel grants nothing and a click then changes nothing (NEGATIVE CONTROLS); allowed (the page, then Android's dialog): the orange frame (screencap), the notification's Stop control, the viewer's Back / Home / Recents from the sealed HostInfo, and a click taps a Settings row, Back goes back, a drag scrolls, Home, a right-click long-presses an icon, typing fills Settings' search, and sideways a click still lands; input injected straight into the phone's plugin from its own page lands during a session (POSITIVE CONTROL) and nowhere after a revoke or on a new share (NEGATIVE CONTROLS, the native gate itself); revoked from the notification, from the frame's own Stop, by stopping the share from its notification (the next share gives no control back), and by locking the phone (nothing resumes on unlock). Env: a throwaway backend at API (CORS for APP's origin, https://localhost, capacitor://localhost), the debug APK built with VITE_API_URL=API PUCA_ALLOW_LOCAL_BUILD=1 and the local uncommitted cleartext overlay (android-share-live.mjs's header), `adb -s SERIAL reverse` of the API port; SFU=1 adds the backend's LIVEKIT_* on a loopback-only LiveKit and `adb reverse` of its port. It CANNOT see: a real phone (Android 13+ restricted settings for a sideloaded APK, OEM settings, a real finger cancelling an injected gesture, the native dialog on OEM themes), Android 14's one-app share callbacks, Android 7, which input lane carried the input, or a release APK (no WebView DevTools). It uses its own adb forward port (9617) and checks it is still its own: adb forwards are global and another emulator's walk took 9349 over. A uiautomator dump unbinds every other accessibility service while it runs, so each dump pauses the session (PhoneControl) and the walk waits for the service to come back. ~40 min on a loaded machine
cd frontend && JAVA_HOME="/c/Program Files/Android/Android Studio/jbr" PATH="/c/Program Files/Android/Android Studio/jbr/bin:$PATH" node scripts/check-apk-control.mjs --full <full.apk> --lite <lite.apk>   # run against the two BUILT RELEASE APKs (full and Lite of the same version, out/) before shipping either: control of a phone (the :phone-control module) is in the full APK's manifest, dex and web bundle and in none of Lite's; every detector must fire on the full APK first (aapt2, apkanalyzer, python's zipfile). apkanalyzer needs Java 11+ (the JBR above; a Java 8 first on PATH fails with UnsupportedClassVersionError); exit 0 pass, 1 a check failed or a tool threw, 2 a tool or argument missing. Not wired into gates.mjs or dual-ship.sh: it needs both built APKs
cd frontend && APP= API= [SFU=1 LK_API= LK_KEY= LK_SECRET=] [OUT=] node e2e/camera-switch-live.mjs   # switching cameras in an encrypted call in the REAL app (api/rtc/media.ts switchCamera, the camera menu; docs/USER_GUIDE.md, Cameras: front, rear and the camera menu): a 390x844 touch phone with an iPhone's three cameras as Safari lists them (each a canvas of its own colour, and like a phone it will not open two at once) and a 1280x800 desktop with two webcams, on a vite dev server against a throwaway backend (header of the file): the phone starts on the front camera mirrored; a real tap on Flip puts the plain Back Camera on, asked for EXACTLY, not mirrored, the desktop's tile changes colour and the call stays Encrypted on both sides; the menu from a tap on the self-view lists all three by name, the ultra wide switches, Flip goes back to the front; camera off and on opens the camera last used and the desktop's tile of it is that camera, live (mesh: the phone added no second video transceiver; SFU=1: voice-connected appears only once LiveKit is connected); full screen keeps Flip and Turn Off Camera and mirrors only the front camera; the desktop's Flip goes to the other webcam and its menu works by mouse and keyboard; Settings > Voice & Video's choice is the next call's camera; every control 44 px, on screen and what a tap hits, words 4.5:1 and icons 3:1 on all eight themes x contrast; SFU=1 on a loopback-only LiveKit: LiveKit must list the phone's camera, and after Flip it is still ONE publication, the same one (swapped, not republished), opened encrypted; NEGATIVE CONTROLS: the bundle from before the fix fails the flip checks; silent (--mute-audio)
cd frontend && SERIAL=emulator-NNNN API= APP= [SFU=1] [OUT=] node e2e/android-camera-flip-live.mjs   # the ANDROID APP's camera, front and rear, as the other side sees it: the real debug APK on a HEADLESS emulator (only an emulator-NNNN serial is accepted; its two virtual cameras are told apart by Android's own android.lens.facing) and a headless Edge viewer, every press a real touch (adb input tap): starts on the front camera (facingMode user) mirrored, the viewer's picture matching the phone's preview (8x16 likeness); Flip puts the rear camera on (facingMode environment, its label, not mirrored, the viewer's picture changes and frames keep coming) and both panels stay Encrypted (SFU=1: opened encrypted); Flip back; the camera menu lists every camera by name and a tap on the back one switches, remembered across camera off and on; every control on screen, 44 px and what a tap hits. Env as android-share-live.mjs's header (the debug APK built against the throwaway API, the local uncommitted cleartext overlay, adb reverse of the API port). NEGATIVE CONTROL: a debug APK from before the fix fails the flip checks. After the camera is turned off and on again the viewer's TILE must show the camera that is on (it stayed frozen or black on mesh calls before); OFF_ON=1 runs only that, and on mesh also checks there is ONE video transceiver between them. CANNOT see a real phone's cameras (several rear lenses, OEM camera stacks)
cd frontend && SERIAL=emulator-NNNN API= APP= [APK=] [REFUSE=1] [OUT=] node e2e/android-stream-fullscreen-live.mjs   # a stream and a camera in FULLSCREEN in the ANDROID APP (components/mediaFullscreen.ts route 0; the owner's report of 2026-11-20, parts of Púca around and over the picture): the real debug APK on a HEADLESS emulator (only an emulator-NNNN serial is accepted) watching a headless Edge's canvas share and fake camera on an encrypted mesh call, every press a real touch (adb input tap) and Android's own Back: the stream's Fullscreen and a camera's (the stage's camera strip) fill the app's view, the view is the whole screen (the WebView's bounds are the display's: status and navigation bars hidden), all 45 points across it are the picture or its own controls, none of the voice bar, stage header, bottom tabs, chat header or composer painted, the picture still live, Exit fullscreen what a tap at its centre hits and a tap on it gives the layout and the bars back; sideways the same, and Back gives the sideways takeover back; upright, Back leaves fullscreen with the app still in front and in the call; NEGATIVE CONTROLS: APK= the debug APK from before the fix fails 9 (bars kept, no Exit, Back closes the app), and with REFUSE=1 (the page's requestFullscreen refusing, as a WebView may) fails 9 (the voice bar and stage header over the picture); env as android-share-live.mjs's header (a throwaway backend with STUN_SERVERS= empty, a vite of this tree as APP, the debug APK built against API with the local uncommitted cleartext overlay, adb reverse of the API port); ~4 min
cd frontend && node e2e/own-voice-2device.mjs   # Leave / Move here: ONE account on a desktop, a 390x844 phone and (step 8) an 820x1180 tablet context plus a second account in the call; the tablet sends `kind=mobile&form=tablet` and the other devices call it 'your tablet' (the phone, with no form, stays 'your phone'), mesh and (with LK_*) SFU; needs APP= / API= against a throwaway backend (header of the file)
cd frontend && node e2e/voice-firefox-2peer.mjs   # a mesh call between Chromium and FIREFOX in the REAL app (rtc/scriptTransform.ts, the iPhone's path, against createEncodedStreams) through a real backend, "Require encryption for calls" at its default: both panels say Encrypted, Firefox wraps every sender and receiver in an RTCRtpScriptTransform and Chromium none, each hears the other (audio energy arriving under enforcement = decrypted; CONTROL: one side muted, the other measures none), each camera renders on the other side, and no description is refused or connection rebuilt; needs APP= PGPORT= PGDB= against a throwaway stack, and Firefox (npx playwright install firefox); silent (--mute-audio, media.volume_scale 0)
cd frontend && node e2e/host-share-start-live.mjs   # an embedding host's screen share (docs/EMBEDDING.md, startShare) through the REAL voice panel while it is still starting: a Stop while the host supplies the picture (nothing announced, the picture let go of), a Stop while the server answers and the picture ending then the way it does in production, the source closing and the browser firing `ended` (not live, the announcement taken back, the answer and the panel say the picture ended), two starts at once (the second refused), and the control: left alone it goes live, and a Stop in the very next step is taken; then the Share DIALOG's own start through the real dialog: its X disabled and a host's start refused while it works, a host's Stop during it, the dialog left open over a live share capturing nothing over it, Share pressed behind the open dialog starting nothing, the arrow pressed behind a quick launch still in the picker past the 30 s starting backstop not turning it into the settings dialog, ONE real 61 s wait for the two stale-start rules (a start still in the picker is never stale; a start replaced as stale takes nothing of the host's share down), and a hang-up while the server answers being a quiet 'left the call', a Go Live whose publish throws, through the dialog and from a host: the announcement taken back, the picture let go of, the panel saying why, the host answered and never rejected, Share working again; and the small player opened over a text channel at 1280x800 clear of the composer (Send is what a click at its middle hits) (components/shareStarts.ts; ~4 min); needs APP= / API= against a throwaway backend (header of the file)
cd frontend && node e2e/stream-only-live.mjs   # an automated streaming account (docs/STREAM_ONLY.md) set up in the REAL role editor (1280x800 and 390x844 touch) and driven by the docs/AUTOMATION.md data-testids alone on a mesh call: only its opened voice channel listed, text refused, no microphone ever asked for, "No microphone" in the owner's roster, its share received, No receive stopping the owner's audio to it (control: received before), no silent-mic warning after 26 s; its join/leave never SPOKEN (speechSynthesis replaced by a recorder; a person's is, the control); Open streams automatically is Off by default, so its share does NOT open by itself (the negative control: for the owner, and for a new device joining while it is live, both holding it live and knowing it is stream-only) and opens by itself only once the viewer chooses From stream-only accounts (owner's small player with the chat kept, a person choosing it while live, a 390x844 phone that chose it in the real select, on joining; a person's share not; closed stays closed); needs APP= / API= against a throwaway backend (header of the file)
cd frontend && npm run check:installer-hooks # NSIS hook macros compile and every migrate call names the OLD binary (needs makensis; Tauri caches one under LOCALAPPDATA/tauri/NSIS); its relaunch RUN prints SKIP (never a pass) when Windows Defender has NAMED a detection for its stand-alone test installer in its own log (Program:Win32/Contebrew.A!ml on this machine since 2026-11-08), and then the real installers are scanned before shipping (`MpCmdRun -Scan -ScanType 3 -File <installer> -DisableRemediation`); nothing is excluded or changed in Defender
node scripts/gen-third-party-notices.mjs      # regenerates THIRD_PARTY_NOTICES.md; exits 1 on a dependency with no licence — commit the result before a release
cd frontend && node e2e/ice-url-real-browser.mjs   # real RTCPeerConnection; no server needed
cd frontend && node e2e/h264-profile-real-browser.mjs   # real encoder choice per H.264 profile; no server needed
cd frontend && node e2e/stream-stats-real-browser.mjs   # Show Stream Stats' reducer on REAL getStats reports (bundles the real module), and a freeze IN PROGRESS on a real Edge loopback read by the real sampler once a second (WebRTC counts a freeze only when it ends; api/rtc/streamStats.ts FreezeWatch): every frame dropped at the receiver (packets still arriving) reads "Frozen for N s" within 4 s and counts up while Chromium's freezeCount stays put, then clears with the first decoded frame and Chromium books one freeze; a freeze whose sender stops for 9 s turns into a pause (no media for 5 s) and its packets back with no picture are frozen again, counted from their return (Chromium books it all as one pause); CONTROLS: a sender that stops drawing (Chromium: a pause), a disabled sender track (black frames), a canvas at a frame every 1.25 s, and a frame every 2 s held back 4.5 s (packets and no frame, under three of its own frames) are never frozen, each premise read from Chromium's counters (the 0.9.865 reducer swapped in by hand fails the freeze checks; the script has no built-in old copy); silent; no server needed, ~2 min
cd frontend && node e2e/share-quality-live-real-browser.mjs   # a LIVE share re-sized up and down in a real browser (own tab only); no server needed
cd frontend && node e2e/app-dialogs-real-browser.mjs [outdir]   # the desktop app's questions, which are IN the page (components/AppDialogs.tsx; api/appDialogs.ts says why: a native dialog stops the page's JavaScript, and a released push-to-talk closing the microphone is page JavaScript), the real module under a fake Tauri shell with real keys and a real mouse: on screen and what elementFromPoint hits at 1280x800 and over a fullscreen element, a timer and a released push-to-talk running behind one (a native confirm as the control that stops them), nothing until OK, Cancel and Escape refuse, the Enter that asked and a held Enter are no answer, a press inside a question is not a press outside the composer behind it, a message of several lines kept in a textarea (Enter answers, Shift+Enter a line, a held Enter and an IME's Enter and Escape no answer, through the browser's own composition, and a character an IME passes on after a bare 229 is typed), a press on a notice's X or words no press outside the composer and the X leaving the focus where it is, Escape over the picture viewer closing only the question whichever heard it first, all eight themes x contrast with NotesDialog measured too (its old --bg-floating surface a control that must fail on Light), 44 px on touch; the old plugin's window.confirm and an un-awaited askConfirm are the NEGATIVE CONTROLS and must fail; silent; no server needed
cd frontend && node e2e/light-surfaces-real-browser.mjs [outdir]   # the Light theme's surfaces read back from the real stylesheet (Púca's, the Notes page's, and Púca's with Notes open; e2e/theme-surfaces/skeleton.mjs renders the real JSX, so no fixture goes stale), all eight themes x contrast at 1280x800 and a 390x844 touchscreen: every run of words 4.5:1 and every icon-only control 3:1 on each surface in its list; real components on their props to the same bar and painted as the skeleton says; the screen's own ink against its paper; EVERY component in the app on Light, read where it is drawn (its call sites, what a parent puts around its children, JSX held in a local or made by a helper, a portal on the page), in every arm of every branch and every value a class from data can take, with opacity counted, with and without high contrast, at both sizes and again at both with every :hover and :focus on (a tap leaves a phone's on): the same 4.5:1 and 3:1, past two explained entries that must stay in use; a colour it cannot read fails the run. on Light, every text field of a form stands apart from what it is on at 1.05:1 or more, with and without high contrast (control: `--input-bg` must find Server Settings' Server Name flat); a real mouse resting on each of the call header's buttons holds their words at 4.5:1 on all eight themes x contrast (control: VoiceStage.css's own hover must fail on Light); and on the OTHER seven themes, where the Light sweep does not reach (the same sweep still finds places below the bar there), three places wherever the sweep draws them, all eight themes x contrast, at rest and hovered at 1280x800 and at rest and tapped at 390x844: a message link's words, every word on anything painted with one of the brand's fills (found by what it is painted with, marked on Dark and Yellow and carried from the rest page to the hovered ones; read on every colour its paint has, dimmed as drawn, brightness() counted, whatever the words' own colour; any other colour-changing filter fails the place), and the device list's danger button; NEGATIVE CONTROLS: Light's colours as they were (0.9.855) fail on every surface and in the sweep, and on the screen; Light as it was before the sweep's bar was raised (2026-11-14) fails it at every place fixed then; the hovered sweep finds Log Out going white on pink, and the tapped one finds mobile.css's touch reset at its old weight emptying the card table's Sit; the words raised on every theme fail on dark and yellow as they were; the three other-theme places as they were (OLD_OTHER: a link in --brand-primary, a done task faded to 0.6, the fills as the brand itself, Create Channel through the lavender, the device list's #f04747) fail on all seven, on Purple/Green/Orange/Yellow (the lavender gradient on all seven) and on all seven; the card table's and the activities' primary buttons brightened under the pointer as they were fail on Yellow and Green (a filter is read); silent; no server needed, ~7 min
cd frontend && node e2e/notes-dialog-escape-real-browser.mjs   # one REAL Escape closes only the top of two stacked NotesDialogs (jsdom cannot show the microtask checkpoint between listeners); no server needed
cd frontend && node e2e/user-menu-move-to-real-browser.mjs   # right-click a member > Move to, and the server icon's Notification Settings: every listed item is ON SCREEN and is what document.elementFromPoint hits, real mouse at desktop and real taps at 390x844 (never locator.click(), which scrolls a clipped menu and false-passed the invisible flyout); and the mode selector's menu: from REAL keys the first enabled item takes the focus (role=menu, arrows, Home, End, Escape back to the selector, Tab on from it, a held Enter pressing nothing), from a mouse or a finger the menu itself does and Enter and Space press nothing (control: the keyboard's Enter does press Off), a right click's menu as the negative control, 44 px and a real tap at 390x844; after a mouse's or a finger's menu closes the focus is on nothing (a key's menu gives it back) and Tab goes on from the selector in Edge and Firefox; a hold on Space or Enter through the real hotkeys registry presses nothing, with its down and up still arriving and typing untouched, in Edge, Firefox and WebKit (FIREFOX=0 / WEBKIT=0 skip them; `npx playwright install firefox webkit`); no server needed
cd frontend && node e2e/paste-html-real-browser.mjs     # a pasted checklist's clipboard HTML is READ in real Chromium and nothing in it loads, runs or stalls the parser (jsdom fetches nothing and is not Chromium's parser); no server needed
cd frontend && node e2e/photo-metadata-real-browser.mjs   # every format the seal strips (api/fileMetadata.ts) through the REAL seal + /upload path (api/attachments.ts bundled, real WebCrypto), each one's planted metadata found going in (the control) and gone from the recipient's copy: a JPEG/PNG/WebP photo's EXIF with Chromium's decoder giving the SAME PIXELS, still upright (control: without the Orientation tag the decode lies down), a damaged JPEG refused; an animated GIF (every frame the same in WebCodecs, still looping) and one with a byte that starts no block after its last frame (padding, no trailer; a stray 0x00 before one frame more) shown by the engine as the frames before that byte and sent as exactly those (NEGATIVE CONTROL: the same frame more with no stray byte IS shown); an AVIF the same pixels; an MP4, a MOV, the MP4 with a dashcam's freeGPS block and gps index and vendors' boxes (sefd, a Pittasoft free box, htka, meco, udat), a WebM, an MKV and a MediaRecorder WebM with the same first and last frames from a muted, seeked <video>; a TIFF's strip the same bytes; an SVG drawn the same and, opened as a document, running nothing and asking nothing of anyone where the original did (NEGATIVE CONTROLS: each planted way of asking); a Mermaid/draw.io/Excalidraw diagram (HTML labels, an embedded font, draw.io's SVG icons as base64 and percent-encoded data: URLs) drawn the same pixel for pixel, each screenshot in the same place, draw.io's copy of the diagram in `content` and editors' own attributes gone and a data-* attribute its own CSS selects on kept (NEGATIVE CONTROLS: without its labels, font, icons or styled data-* it is drawn differently); a 256 MB video, a 256 MB TIFF and a 128 MB GIF sent peer to peer and fixed without being read whole; no server, silent, no request leaves the machine (docs/SECURITY_MODEL.md, Photos are stripped of metadata)
cd frontend && node e2e/plaintext-disk-real-browser.mjs   # decrypted attachments on the REAL disk (headless Edge, eight throwaway profiles at once, simulated memory pressure; Chromium honours one pressure event per ~30 s): hosted plaintext lands in blob_storage (positive control) and is gone within seconds of release with no GC forced from outside, a blob the page still holds stays (negative control), cached ciphertext is an OPFS file and never a blob, sign-out takes plaintext that IS on disk off it, avatars from authedMedia are data: URLs that keep no released picture on disk beside them (control: page blobs kept alive there DO); a parked Notes picture, a pasted picture's chip and a clip's Download gone within 3.5 s of being let go (the old way as the control); SMALL files let go of while others in their SHARED host worker are still shown gone too, judged page file by page file (NEGATIVE CONTROL: a worker whose collect does nothing keeps them); ONLY=<group>[,<group>] runs some; no server needed, ~35 s (docs/SECURITY_MODEL.md, Decrypted attachments on your own storage)
cd frontend && node e2e/modes-look-real-browser.mjs [outdir]   # a server mode's background (docs/SERVER_MODES.md, The look) in a REAL browser: the real tone curve over real decoded pictures (e2e/mode-scenes.mjs, six drawn from nothing), under the real themes, read back from a screenshot: every text colour at 4.5:1 over EVERY rendered pixel, all eight themes, 1280x800 and a 390x844 phone's scale; more colour and tonal range than the old veil left, printed per picture; a bright moon does not dim the night picture; a picture that cannot be read gives none; a data: URL, never a blob:; it renders under all five CSPs; the cost at 6x CPU throttle; an unrevealed spoiler beside the real LinkPreview on all eight themes: nothing of its code, fences, quotes, links, mentions, a third-party picture's placeholder or a file sent after a `[` the words left open (`:[`; it was one link with the bars in its label, drawn in the clear) is painted, no link card, and the first press only reveals and asks no other site for anything (NEGATIVE CONTROL: the hiding rule taken out of the stylesheet); NEGATIVE CONTROLS on the same check: the old veil at the most it could show, a curve that goes too far, the theme's own text colours; the halo kept off the REAL spoiler through the real parser (nothing painted at rest or hovered on all eight themes, revealed keeps it) and off the composer's list, with the reset taken out as the negative control; the address a link opens, on one theme: a real press on a message's real link and on its real card, each opening a real tab answered locally, lands on the whole address for a bracket the address opened, a `_` in the words before it, straight after a colon, in < > or quotes, a capital scheme and a bracket in a link's target (NEGATIVE CONTROL: the same presses through src/tests/fixtures/messageParserAsItWas.ts must not both land there); no server
cd frontend && node e2e/spoiler-keyboard-real-browser.mjs   # a ||spoiler|| as a control, real keys: Tab lands on it, Enter and Space reveal and hide it, Space does not scroll, a held key does not flicker, hidden links take no Tab, a real click goes through inert; a push-to-talk bound to Space or Enter (the real registry) is never answered by a spoiler; Chromium's accessibility tree before and after (one button "Spoiler", the words in none of the tree until revealed); the ring on all eight themes with and without High Contrast at 3:1; every preview surface and a DM toast print "Spoiler", never the words, a ref or a key, the words AROUND a spoiler exactly as typed (`my_file_name` stays `my_file_name`), and revealing in the message changes none; forced colours (light and dark): hidden words paint nothing at rest, hovered or focused, revealed ones read at 4.5:1; NEGATIVE CONTROLS: the 0.9.856 spoiler (src/tests/fixtures/spoilerAt856.tsx), a spoiler that ignores defaultPrevented, the previews with the covering taken out, a toast of the raw body, a preview that rewrites `_` to `*`, the stylesheet without its ring or its forced-colors block; no server, silent, ~25 s
cd frontend && node e2e/game-sounds-offline-real-browser.mjs   # every card-table sound rendered in a real browser's OfflineAudioContext (a buffer, never a speaker; --mute-audio): it renders, peaks near the game level and under the join chime, and is over in time; no server needed
cd frontend && node e2e/poker-table-real-browser.mjs <outdir> [baseURL]   # the Poker table as a table (e2e/poker-table-harness.html, fixture-fed): five face-down board slots naming no card, the flop turning card by card (no animation with reduced motion), main + side pots with felt contrast, seats around the oval with nothing on anything, 1280x800 and 390x844; needs a vite dev server
cd frontend && node e2e/notes-walk.mjs                  # Púca Notes end to end; needs a dist built against a throwaway backend + serve-dist (header of the file)
cd frontend && node e2e/notes-desktop-embed.mjs         # Púca Notes INSIDE the desktop app, under a fake Tauri shell, AND its sticky notes (docs/STICKY_NOTES.md): each a real same-origin popup the main page draws into (bound before window.open, the app's theme and sheets copied, nothing in Púca's document), Ctrl+B there reaching the grid's card in bold, a Ctrl+N draft making ONE note in the same window, Ctrl+W through sticky_close, a restart bringing the note back with Notes mounted hidden and not shown, the shell's new-note event mounting Notes, Ctrl+D asking in the window, Win+Shift+N registered while signed in and released at sign-out with every sticky window and key; Ctrl+N/W are handed to the page (headless Chromium reserves them; WebView2 does not); needs the main bundle built against a throwaway backend into its own --outDir + serve-dist (header of the file); NEGATIVE CONTROL: a bundle from before sticky notes fails every positive sticky check
cd frontend && APP= API= node e2e/notes-local-model-live.mjs [outdir]   # Púca Notes' *Ask your local model* (docs/NOTES.md) in the BUILT bundle under a fake desktop shell with a stand-in model (no real model, no outside network): off by default and offered only once turned on, Test through the shell, the dialog lists exactly the notes sent and nothing goes before Ask, the answer streams and Stop and closing stop it, an answer of Markdown images, links and raw HTML shown character for character as text with not one request to its addresses (CONTROL: an <img> the walk adds IS fetched), Copy and Add as a note the only write-backs, no question or answer in any storage (CONTROL: a token the walk writes is found), another machine's address refused until confirmed for it; needs the main bundle built against a throwaway backend + serve-dist (header of the file); silent, ~20 s
cd frontend && node e2e/member-popup-scroll.mjs <outdir>   # member profile popup: last role reachable by wheel (1280x720, 1280x460) and touch (390x844 sheet); needs API= and APP= against a throwaway backend (header of the file)
cd frontend && node e2e/user-context-menu-reach.mjs <outdir> [baseURL]   # right-click user menu: Move to / Roles lists reachable by wheel and touch, menu inside the window (fixture harness, no backend; needs a vite dev server)
cd frontend && node e2e/device-stage-real-browser.mjs [outdir]   # the REAL remote-control stage at 390x844 touch against a stand-in host (e2e/device-stage/fakeSession.ts, built by vite.stageharness.config.ts): a tap keeps the keyboard bar's field focused (negative control: a mouse click does not), and the keyboard opens by itself only when the host reports a caret appearing or moving on the tapped line (the owner's 2026-11-20 'a lot of clicks seem to needlessly bring the keyboard up and change zoom'; 'the keyboard came up' read as the bar mounted with its field the activeElement, what raises the Android WebView's IME; touch mode, real touches, carets in the shapes puca-input sends): a button beside a focused text box on its line (left and right), taps on and beside the line a Chromium window's hidden caret was left on (msaa, 0 px wide), a long press on a button on a caret's line and a pinch over the text box raise no keyboard and no zoom; closed with its button it stays closed for taps that move the caret in that text, 6 s later and on another line; while typing, a tap on a button a second after the caret last moved and a focused button reported by its box ('field') move no picture (CONTROLS: a tap the caret moves to raises it and zooms, Chromium's caret shown again in place raises it, a text box taking the focus after a close raises it, the text caret moving out of view moves the picture, a tap into another text box while typing keeps the bar's field focused, a tap on the desktop or a title bar raises nothing; the stage before the fix fails 14; ONLY=taps runs just these), a zoom-follow switch lands in place as soon as the new screen's picture arrives (before the confirmation) and keeps a pinch made meanwhile, and the trackpad pointer crosses with it (or, from another screen, lands in view); and the monitor-hop arrow on a phone (the owner's "This button is too big", 2026-11-14), reached by real two-finger pans and by the trackpad pointer, at 390x844 and sideways 844x390 with the mouse pad and a pinned key: all four arrows PAINT at most 36 px a side (NEGATIVE CONTROL: the chip without its touch-layout class, the pill as it was, paints 164x44 and fails), see-through, chevron 3:1 over a white picture, in a 44 px target elementFromPoint hits to its corners, on its own edge pointing that way; sideways each slides out from under the L/M/R row and the scroll column (CONTROL: its centred spot is under them) and steps aside when a real finger drags the row onto it, but not for the feedback line or the older-agent band; pressed (:active forced) it neither moves nor fades; paused, it clears the banner; a real tap leaves focus in a field being typed into, switches screens and sends nothing to the PC (POSITIVE CONTROL: a tap on the picture does); two fingers carry the view into the FAR (bottom-right) corner, upright and sideways, and the right and down arrows come up (components/deviceStagePinch.ts: one step per touch event, not per finger; the stage from before it stops 80 to 210 px short and offers none); the zoom-follow checks read which screen is on the stage from the picture's own shape, and the switch is held by the stand-in until the second pinch is done (both read the stand-in's state too early under load before); as an iPhone Home Screen app (a 34 px home-indicator inset through DevTools' Emulation.setSafeAreaInsetsOverride, so the page's own env(safe-area-inset-bottom) reads it; Edge 157 has it, and an Edge without it fails the run) a host's refusal in the phone's feedback line is drawn clear of the down arrow's 44 px target, and so it is with no inset and while paused (clear of the paused banner and of the arrow lifted over it), the arrow staying where it was (0.9.864's line sat a fixed 96 px off the bottom: 35 px of the target under it on the Home Screen app, 1 px in a tab; paused, 27 px of the lifted arrow and the banner's top 20 px); the line moved ONTO the arrow does not move it (POSITIVE CONTROL: an element of an obstacle class in that place moves it, -86 px); and the Android app's soft keyboard played in the page (section 10, ONLY=ime; the owner's RuneLite report of 2026-12-03, "it often brings up the keyboard for no reason" and "the keyboard text following is flaky": the native keyboard tier through a SovereignApp plugin header, Android's Back, and Chromium's tap rule, a tap with a text field focused shows the keyboard): after Back, clicks on the picture and the pad's L bring no keyboard back and reach the PC (CONTROLS: typing, a tap keeps it up; Tap to type raises it again); in a WebView RESIZED for the keyboard (Android 14 and older) the caret is followed; a host that answers there is no caret (RuneLite) keeps the picture on the stage, the zoom chosen and the typing going through, and the trackpad pointer is still followed; OLD_STAGE_DIST=<a harness built before the change> adds the NEGATIVE CONTROLS (the keyboard back on a tap after Back; no caret followed in the resized WebView); CPU_THROTTLE=<n> runs every page n times slower (it passes 5 of 5 at 6); no server needed
cd frontend && node e2e/device-stage-desktop-real-browser.mjs [outdir]   # the REAL stage on a DESKTOP, real mouse and keyboard (the device-stage harness): a hover moves the remote pointer (control: paused, nothing), a notch down is -120, every bar menu inside the window and what elementFromPoint hits at 1280x800 and 900x700, a press outside an open menu clicks nothing over there (control: with none open it does), Esc forwarded, Ctrl+Alt+Home pauses and the banner's Resume is hit, the pointer drawn here in the host's shape (control: switched off, the host draws it), the elevated-window banner on screen and unclipped; no server needed
cd frontend && node e2e/device-stage-pinned-keys-real-browser.mjs [outdir]   # PINNED KEYS on the REAL stage (the device-stage harness, stand-in host): at 390x844 with real touches, More > Pinned keys… opens the editor inside the window (44 px controls, what a tap hits), pinning F5, Ctrl + C, Win + Shift + S and Ctrl + Alt + Del through it, moving one up and unpinning one gives exactly that cluster in that order; a held touch on Ctrl + C is ControlLeft down, KeyC down and nothing more until the finger lifts, then KeyC up, ControlLeft up; Ctrl + Alt + Del is ONE {t:'sas'}; no press on a pin moves or clicks the remote pointer (NEGATIVE CONTROL: the same tap on the bare picture does); the keyboard bar keeps its field through a press; dragged by its grip and reloaded, the same pins at the same place; Show pinned keys off and on; at 1280x800 Keyboard > Pinned keys…, a typed key reaches nothing while the editor is open, also once the focus has fallen to the page (CONTROL: after Escape it does), a mouse press on F5 is F5 down/up with no click; every word in the editor and on the keys at 4.5:1 on all eight themes x contrast (CONTROL: the help text in its surface's colour fails); no server, silent
cd frontend && node e2e/device-stage-window-picker-real-browser.mjs [outdir]   # ONE WINDOW on the REAL stage (the device-stage harness, its stand-in host offering windows and an icon the agent's own PNG writer made, pinned byte for byte by window_pick.rs): desktop 1280x800 Screen > Show one window… (search focused, typing, arrows, Enter; closes only on the host's confirmation; chip; picture in the window's shape; a click at its middle a move to (0.5,0.5); opens at Fit after a zoom), keys reach nothing while it is open (CONTROL: closed they do), Whole screen from chip and menu, a refusal, minimised and front notes, a failed list and Refresh; phone 390x844 real touches (Display sheet's 44 px row, bottom sheet raising no keyboard, 44 px rows that a tap hits, the strip inside the bottom bar, the picture above it, a pinch still zooming); every word 4.5:1 and icon 3:1 on all eight themes x contrast with a highlighted and a chosen row (CONTROL: muted words in the surface colour fail); NEGATIVE CONTROL: a host that does not offer it shows nothing; no server, silent
cd frontend && APP= API= OUT= [ONLY=] node e2e/return-pill-live.mjs   # the way back to a minimised remote-control session (components/DeviceStageReturn.tsx; the owner's "Blocks textbox", 2026-11-22) in the REAL app built with the stage's half of the session layer played by the device-stage stand-in (VITE_API_URL=$API PUCA_ALLOW_LOCAL_BUILD=1 npx vite build --config vite.appstage.config.ts, then DIST=e2e-artifacts/app-stage-dist node e2e/serve-dist.mjs; `window.__appStage.start(name)` brings a session up), against a throwaway backend (header of the file): on a 1280x800 and a 900x700 desktop (a channel beside the member list and with none, a grown message box, a call, the update banners, the Devices and Friends views) and on 390x844, 360x800 and 844x390 phones with real touches (keyboard down, up as the Android app gets it, and down again; a call; the Channels, Members, Devices and Tasks panels) the strip covers no point of the message box, Send, the emoji button, the profile bar, the voice bar or panel, the member list or a bottom-bar tab (elementFromPoint) and no box of them overlaps it, the panels and views end above it, a tap on Chat lands on Chat, and it steps aside with the phone's keyboard with the box down at the keyboard (or the voice bar); it is under every dialog (the profile sheet, Edit Channel, Create Channel, Settings, Server Settings, the Devices view's Share), a real press there staying in the dialog (CONTROL: the strip forced over Settings is caught); a <button> named "Return to <the PC>" ("the remote computer" with no name) with no session id on the page, Tab, Enter and Space, 44 px on touch, words 4.5:1 on all eight themes x contrast, nothing scaling and the dot still under prefers-reduced-motion; NEGATIVE CONTROL: a build of the old pill fails it (52 of its first 68 checks); CANNOT see a real phone's keyboard, an iPhone, the own-call banner beside it; silent (--mute-audio), mesh, no LiveKit, ~3 min
cd frontend && node e2e/devices-power-real-browser.mjs [outdir]   # the device card's POWER OFF (api/devices/powerOff.ts; docs/REMOTE_CONTROL.md, Power off from the device list) on the REAL Devices page against stand-in PCs (e2e/devices-power/, vite.devicesharness.config.ts: the device list, the shares and the session layer are played; NOTHING is ever powered off): offered on every online Windows PC and a control share and on no offline PC, phone, Linux box or view-only share; at 1280x800 under a fake Tauri shell the press asks first with the app's IN-PAGE question (on screen, naming the PC and the unsaved work, OK what a click hits), Cancel sends nothing, no native dialog; OK says each step, holds Power off and Control, sends the PC's device rows with the connect (session.ts machineRows: a session proved with one row keeps the lock screen's remembered passphrase alive) and ends going / too old / Windows refusing / nobody let it in / not set up for unattended access (somebody there let it in) / offline at the press (nothing sent) / a friend's PC with the share riding along and no rows / not allowed, each line inside its card; at 390x844 with real taps a 44x44 target, the browser's confirm naming the PC (dismiss sends nothing), no overflow (CONTROL: a 460 px element is reported); a tapped Power off, and a hovered Revoke and Control, keep their own fill on a touch screen (CONTROL: the device buttons' (hover: none) rule stripped from the stylesheet and mobile.css's touch reset put back at its old weight, `button:hover { background-color: inherit }` before it became `:where()`, must lose all three); words at 4.5:1 on all eight themes x contrast (CONTROL: a line in its surface's colour fails); no server, silent
cd frontend && SERIAL=emulator-NNNN node e2e/android-shade-keys-live.mjs   # KEYS IN THE NOTIFICATION (api/devices/shadeKeys.ts, ShadeKeys.java): a debug APK whose page is the device-stage harness (header of the file says how to build it), on a HEADLESS emulator (only an emulator-NNNN serial is accepted), the shade driven through uiautomator: pins marked In the notification are buttons on Device session active, on its silent DEFAULT channel, visible without expanding; a press sends that key's tap through the session with the app in front and in the BACKGROUND (no activity opened), and says Last sent; Pause control takes them off, resume puts them back; LOCKED (a PIN for the run): with all content shown a press sends nothing while the phone stays locked and Android's PIN bouncer comes up, and once the PIN is in that press goes; with sensitive content hidden no button shows; a press with nothing listening in the page sends nothing and takes the buttons down; the session ending takes the notification away with no button left in the shade; swiped away, the keys come back when Púca is opened again (DevTools detached first: an attached client keeps the page visible). NOT covered: the activity destroyed while the service lives (SovereignShadeKeysPlugin.handleOnDestroy; a shell-written "Don't keep activities" does not take effect) and Android 11 and older's lock-screen refusal (JUnit covers ShadeKeys.decide and keepWaiting)
cd frontend && node e2e/no-screen-stage-real-browser.mjs [outdir]   # "<PC>'s screen is off" on the REAL stage (the device-stage harness): the virtual-screen-starting banner and the lid-closed end sentence on screen, unclipped and using their width at 390x844 touch and 1280x800, with a 2000 px element as the control that must FAIL; no server needed
cd frontend && node e2e/video-controls-real-browser.mjs [outdir]   # Púca's own video controls on the REAL chat attachment path (bundled MessageContent + TaskAttachments, encrypted fixtures served as /files does): volume, speed and fullscreen visible and hit-testable at 176 px (portrait, 9:21 letterboxed), 44 px on touch, panels inside a 390 px window and above a fullscreen player, 2x really plays at 2x (1x as control), volume = video x Output Volume, keyboard only inside the player, a vertical swipe on the timeline scrolls and never seeks (sideways drag as control), a TAP on the centre Play reaches the button (a CSS-transformed button sent the click to the <video> on Android), in-app fullscreen in the top layer, all eight themes x contrast, a small 192x108 landscape video on touch (a 192x168 box: one row, bar inside the player; mouse keeps 192x108), every player's bar inside its frame and its centre Play clear of the timeline, panels that close on F / Tab / scrolled-away button and a dismissing click that plays nothing, the panels under a mode's picture on all eight themes (slider track, chosen speed, hover read from the screen; the chat's tokens on the panel as the negative control); a spoilered file's name is not painted, its Download takes no focus, the first press only reveals, and a press on the revealed chip saves and leaves it revealed; silent fixtures, --mute-audio, muted asserted before any play; no server needed
cd frontend && node e2e/heic-real-browser.mjs [outdir]   # a REAL HEIC photo (src/tests/fixtures/heic) on the real send-and-show path (api/heif.ts, the real seal, the attachment cache and plaintext host workers, MessageContent / TaskAttachments / ComposerAttachments): Edge refuses it (the root cause), so on the web it is sent as it is and shown as a FILE CARD with name, size and a Download that saves the original byte for byte, never an <img> (a PNG beside it as control), 44 px Download on a 390x844 touchscreen; under a fake desktop shell `heif_to_jpeg` makes it a JPEG before the seal, the composer chip previews the JPEG, a HEIC sent earlier is decoded ONLY after Show photo (WIC runs in the app's own process) and then shows, and no plaintext worker or lease outlives the attachments; no server needed
cd frontend && node e2e/images-above-text-real-browser.mjs [outdir]   # a message's pictures and videos ABOVE its words (components/messageMediaFirst.ts; the owner's report, a picture drawn to the right of its words on their baseline): the real MessageContent in the real message row, attachments through the real seal and cache, 1280x800 with a mouse and 390x844 with touch, all eight themes x contrast: every picture, video and spoilered picture below the author line and above the first line of the words at the column's left, a long message across the column, several pictures in the order sent, a file chip still after the words, a spoiler still covered until a real click or tap and above the words after; CONTROLS: a picture with no words and words with no picture drawn exactly where the old layout drew them, nothing sideways at 390 px; NEGATIVE CONTROL: the same messages through a MessageContent built without the change must fail for the owner's message and a video; writes before/after screenshots; silent; no server needed
cd frontend && node e2e/ios-web-app-real-browser.mjs [outdir]   # Púca as an iPhone Home Screen app, in REAL WebKit (Playwright's, `npx playwright install webkit` once per machine; Safari's engine, no WebRTC on Windows) at 390x844 with an iPhone user agent: the manifest is linked, parses, and every icon decodes at its declared size and opaque; the Apple tags; viewport-fit=cover added in a (faked) Home Screen app in portrait, removed in landscape by a REAL orientation change and on a 13-inch iPad in portrait (the desktop layout; an 11-inch one as the control), never in a Safari tab; the phone bottom bar's labels clear a 34 px inset (the old fixed-60 px bar as the control that must fail); the download page puts "iPhone & iPad" first for an iPhone or touch-Mac user agent (a plain Mac as control), in place for a desktop one and with JavaScript off, keeps ?variant=lite, loads nothing from outside, no overflow at 390 px; builds a throwaway app with the API baked as a closed port; CANNOT see Add to Home Screen, standalone mode, the status bar or real safe-area insets (a real iPhone: docs/USER_GUIDE.md, iPhone and iPad)
cd frontend && node e2e/web-push-real-browser.mjs   # the web app's push worker (public/sw.js) in REAL headless Chromium (full Chromium: Playwright's headless shell refuses notifications; NativeNotifications off, so nothing reaches the OS toasts): registers at "/" beside Notes' /notes/ worker without either taking the other's pages, a REAL push from a local stand-in push service (it decrypts the RFC 8291 body, refuses anything but {"w":"1"}, delivers over CDP) shows "alice sent you a message" after asking a cross-origin stand-in API with the subscription's secret; API down / no config -> "New activity in Púca"; 410 forgets the secret; CONTROL: the same push to Notes' worker shows nothing; a sign-out closes what the worker showed (api/webPushLocal.ts closeWorkerNotifications, the real module bundled) from Púca's page and from Púca Notes' page, which another worker controls (CONTROL: that worker holds none of them); and the page's half (api/webPushAway.ts): on a phone UA a hidden page sends `SetPushAway` (fixtures/pushAway.json) over a real socket to a stand-in backend, a DM while away gives one notification (the worker's) and none from the page, a real pagehide's frame reaches the server before the close; NEGATIVE CONTROLS a desktop tab's hidden page and an older server send nothing and the page notifies itself; read on another device (src/read_elsewhere.rs): the next wake's `read` in /push/web/pending closes the DM and the one-channel server notification read elsewhere before it shows what is new, a server's notification with a channel still unread stays (CONTROL), and the page's closeWorkerNotificationsFor closes by tag; no outside network; no server needed
cd frontend && node e2e/notify-coalesce-real-browser.mjs   # a conversation going on while you are away is ONE notification per conversation that updates in place (api/notifyGroups.ts, src-tauri/src/toasts.rs): the real module in headless full Chromium with OS notifications off, for the desktop app under a recording shell (one toast_show key per conversation, a pop-up only per burst and for a DM again after a minute, every update in order, a click through the real event plumbing opening that DM and clearing it, reading a conversation clearing its toast; a task reminder's toast asking for Windows' default sound, its click opening Reminders with the due ids, and after a reload the 'reminders' target) and for the web app (Chromium takes tag + renotify + silent, every one shows, renotify only on the pops, reading closes it); Firefox and WebKit asked only whether renotify is on Notification.prototype (it must not be), by e2e/notify-renotify-probe.mjs run as a child, because this file grants notifications to Chromium (FIREFOX=0 / WEBKIT=0 skip); NEGATIVE CONTROL: the same through 0.9.860's module (src/tests/fixtures/desktopNotifyAt860.ts) must fail (28 untagged toasts for 28 messages, a silent reminder a click does not open); read on another device (api/readElsewhere.ts, api/conversationReads.ts, api/notificationClicks.ts): a ConversationRead closes that conversation's toast and web notification only, a read counts only by this device's own read rule (never a pointermove, Settings over the chat, a list scrolled up, the lock), and a return caused by a toast for ANOTHER conversation reads nothing of the one left open (CONTROLS: a plain return reads it 1.5 s later, the clicked conversation is read); silent; no server needed, ~20 s
cd frontend && node e2e/mesh-e2ee-interop-real-browser.mjs   # mesh call ENCRYPTION across the two Encoded Transform APIs (the real rtc/manager.ts and the worker chunk Vite emits, vite.meshharness.config.ts): Edge on createEncodedStreams <-> Firefox on RTCRtpScriptTransform (the iPhone's path), Firefox <-> Firefox, Edge forced onto the standard path; each page's mic is a tone and what the OTHER hears is measured: encrypted both ways under enforcement, each hears the other, video OPENED both ways by each receiver's own transform counts (never framesDecoded: VP8 "decodes" a sealed frame, its header is clear) and VP8 chosen; the wrong key mid-call hears nothing both ways, opens no video and is no longer called encrypted, and the right one put back hears again; frames passed through UNOPENED carry no tone (no plaintext on the wire); a new key on both sides mid-call; Safari-shaped H.264-first offers still send VP8 both ways; cameras turned on mid-call (Edge first, then Firefox on the transceiver Edge's offer made) with no description refused — Firefox once wrote Chromium an unparseable offer there; a camera turned off and on again each way (the viewer is handed it again, no second video transceiver), off and on inside one negotiation (offers held back: handed over again when announced), and a 0.9.862 peer on each engine (turned on the old way: its live camera shown; then Flipped onto its first, dead, sender: the camera it flipped to shown), ONLY=camera-off-on,camera-off-on-old-peer runs them; GLARE with Firefox polite, then Firefox's ICE restart offer applied with nothing refused or rebuilt (the same bug, reached through a rolled-back offer); Edge sending plaintext is dropped in Firefox's WORKER under enforcement (CONTROL: not enforced, it plays); a spoiled DTLS pin, enforcement off, found by either side = nothing sent toward it, nothing played from it; Chromium on the standard path with its early wraps OFF (its offerer-ontrack transform then ignored) fed plaintext hears nothing and its audit gives the path up FOR THE CALL, said as "could not be confirmed on this call", and the next call tries it again (CONTROL: early wraps on, path kept; an engine that no longer passes those frames by, Edge 159 on, makes that half a SKIP read from the worker's own counts, nothing heard still required); no false alarm on Firefox over a mute, a microphone swapped through the noise-mode path (its new tone heard), cameras turned off and a 1-fps share each way (both opened); Firefox's worker 20 s late is not given up and nothing of its microphone reaches an Edge that would play it; Chromium with its sender `transform` setter a no-op, enforced, toward a peer that plays plaintext: the peer hears only the sender's silent stand-in, and the audit gives the path up; the same for a camera turned on 11 s into an encrypted call (video senders' setter a no-op, toward a peer that shows what it gets): the peer's picture stays black, never the camera, and the hold's valve stays shut (CONTROL: with the transform working, the camera IS shown); neither API = nothing sent or played; the worker loads under all five CSPs the app ships and a worker-src 'none' policy falls back to blocked, never to silence called encrypted; WebKit SKIPs (no WebRTC in Playwright's Windows build: Safari unverified); silent (--mute-audio, volume_scale 0); ~9 min; no server needed
cd frontend && node e2e/iphone-stream-real-browser.mjs [outdir]   # watching a stream on a PHONE (the owner's iPhone report: "full screen ... does nothing", sideways "cant even see the stream at all"): the REAL StreamStage and docked StreamPip inside the real phone chat chrome (e2e/iphone-stream/, vite.iphoneharness.config.ts; the chrome is markup captured from the live app), in Chromium as an iPhone (a live canvas picture) and Playwright's WebKit (layout only, no MediaStream on Windows) at 390x844, 844x390 and 750x340 (a Safari tab): sideways the stage takes the screen (phoneLandscape.css, components/streamTakeover.ts), the picture flush, nothing of the chat under it, every control >= 44 px, hit-testable, inside a simulated notch's safe areas and overlapping none, the voice bar's Mute in reach, a tap hides them all and another brings them back, idle they hide; sideways chat keeps >= 120 px of list (with the docked player BESIDE it); portrait unchanged; Fullscreen on the iPhone's engine (no element fullscreen) fills the screen in-app and leaves; desktop (1280x800 and a short 1000x400) and an Android BROWSER still ask the TILE for element fullscreen and never take over (the Android app takes the in-app fullscreen: android-stream-fullscreen-live.mjs); "sideways" is the DEVICE turning (api/phoneSideways.ts), so an Android phone typing upright with the keyboard shrinking its viewport to 360x278 keeps its composer (the old viewport-shaped rule as the control: 0 px); a touch on the voice bar restarts the hide clock, Tab brings hidden controls back onto one and keyboard focus keeps them up; a control session puts the controls above and below the remote screen, never over it; NEGATIVE CONTROLS: the old layout (the new rules stripped) and the old fullscreen call must fail; no server, silent
cd frontend && APP= OUT= node e2e/iphone-stream-live.mjs   # the same story in the REAL app on an encrypted mesh call (a desktop account shares a canvas, an iPhone-shaped phone watches): live picture in portrait, the takeover sideways (844x390 and 750x340), Mute working from over the stream, Chat with the player beside the list, in-app Fullscreen, the header's Watch button on one line; DUMP=<file> refreshes the gate's chrome fixture; needs a throwaway backend + vite (header of the file)
cd frontend && node e2e/stream-audio-gain-real-browser.mjs   # every watched stream through its OWN Web Audio gain (the small player too) in Edge and Firefox, two remote tones over a loopback call measured by analysers: 150% is ~+3 dB with the other stream unchanged, 30% is ~-21 dB, mute and the stage taking over are digital silence, Output Volume applies, the iPhone case (element volume ignored, so the gain must carry the level; a negative control records what the element was asked for), a no-sink negative control, and both fallbacks; silent by construction (tones start only once every stream reads `graph` through a muted sink, and any unmute fails the run; --mute-audio, volume_scale 0); FIREFOX=0 skips Firefox; no server
cd frontend && node e2e/stream-volume-button-real-browser.mjs   # the touch screen's speaker button on each stream tile (iPhone, iPad, Android: the right-click menu cannot open there): 44 px, on screen and what elementFromPoint hits at 390x844 and 844x390, opening THAT stream's own level (per person, 1% steps, the loudness curve) without fullscreen, seek, play or pause; inside the fullscreen tile in element fullscreen, nothing stranded on leaving; all eight themes with and without high contrast; desktop unchanged (a fine-pointer negative control); Edge + WebKit (WEBKIT=0 skips it); rebuilds e2e-artifacts/iphone-stream-dist like iphone-stream-real-browser.mjs, so never both at once; no audio anywhere; no server
cd frontend && node e2e/avatar-retry-real-browser.mjs   # a picture whose GET /files failed once comes back by itself (api/authedMedia.ts, hooks/useAuthedFileUrl.ts; the field report of 2026-11-19): the real SmartAvatar and AuthedImg in headless Edge against a stand-in /files on loopback: a 503 with Retry-After: 2 then a 200 decodes in the SAME mounted avatar and AuthedImg, the second request no sooner than 2 s, two in all; a 404 is one request and stays initials; thirty pictures at once have at most six fetches out (counted in the page's own fetch; this rig's HTTP/1.1 holds a host to six anyway) and all decode; the network really down (offline emulation), the page's clock run through the backoff: six attempts, none reaching the server, one [media-diag] gave-up line with no token, URL or whole id, nothing more in ten minutes, then the browser's own `online` asks once and the picture decodes; NEGATIVE CONTROL: the 0.9.865 modules (src/tests/fixtures/authedMediaAt865.ts, useAuthedFileUrlAt865.ts) stay initials after the same 503 with one request, and put all thirty fetches out at once; silent; no server needed, ~30 s
```

**`node scripts/gates.mjs` runs every gate above that needs no backend, dev
server or emulator** — typecheck, vitest, lint, build, the three cargo suites,
the SQL bind check, both JUnit suites, the Steam Deck plugin's suite, the installer hooks, the third-party
notices (and that the result is committed) and every no-server
real-browser scripts — concurrently where they share no lock (cargo's
`target/` is one lock; the real-browser scripts run one at a time, after
vitest), compiles at below-normal priority, and NEVER a compile beside vitest
or a real-browser script: eight of vitest's real-time tests timed out when
cargo, the SQL bind check and gradle compiled alongside it, priority or not,
and device-stage once missed its zoom-follow framing the same way. It skips a gate whose inputs are byte-identical to a run that PASSED
in this checkout, and says so on its own line and again in the summary,
naming the run it relies on; `--all` runs everything, `--plan` shows what
would run, `--only <ids>` picks. A stamp is written only when every step
exited 0 and the inputs did not change while it ran; a failure deletes the
gate's stamp; an interrupted run writes none. Inputs are the whole working
tree (tracked, modified and untracked-but-not-ignored) plus the toolchain and
the INSTALLED node_modules; only the audited gates are narrower (the two JUnit
suites; src-tauri, whose include_str! reads are re-audited on every run and
widen it back to the whole tree if one leaves its list). For the test gates
the release number is blanked out of the version carriers and CHANGELOG.md is
not an input, so a release commit does not re-run a suite on code that just
passed; build, lint and typecheck still see every byte. `cargo-backend`'s
stamp records whether `TEST_DATABASE_URL` was set, and its summary counts the
DB tests that skipped themselves. The summary always ends with the gates it
does NOT run — those still need running by hand when the change reaches them.
Stamps and per-gate logs live in `git rev-parse --git-path puca-gates`.

**A `*.test.ts` runs WITHOUT a DOM unless its first line is
`// @vitest-environment jsdom`; a `*.test.tsx` always gets jsdom.** jsdom was
most of what a test file cost. The no-DOM environment
(`frontend/src/tests/clientNodeEnvironment.ts`) keeps jsdom's client transform
and browser module resolution — vitest's own `node` environment would load
libraries' node builds — so the only difference is the DOM itself, and
`src/tests/browserGlobalTrap.ts` polices that: every browser global (window,
document, navigator, localStorage, WebSocket, …) answers `undefined` and the
file FAILS naming each one the code read and who read it. That is the point:
`typeof window === 'undefined'` silently taking the not-a-browser branch is the
way a test passes for the wrong reason. A new `.ts` test that needs the DOM
fails loudly with the line to add. vitest's `maxWorkers` is pinned in
`vitest.config.ts` (3/8 of the logical CPUs) because its default,
`os.availableParallelism() - 1`, read 4 - 1 = 3 on the owner's 16-thread
machine; more than 6 there only made the real-time tests time out. A handful
of tests wait in real time (deviceSessionLifecycle, deviceAudioHubController,
authedMediaType, attachmentAutoload…) and slow down on a busy desktop: a
timeout there with a game running is load until shown otherwise — re-run on a
quieter machine or with `VITEST_MAX_WORKERS=3`, never retry until green. The
runner warns when the machine is already busy before it starts.

**`h264-profile-real-browser.mjs` exists because the share encoded in SOFTWARE
for two weeks of field logs on machines with an idle NVENC, and no gate could
see it.** The LiveKit server registers only Constrained Baseline (`42e01f`)
and High (`640032`) for H.264 and keeps the offer's relative order; Chromium's
default order lists `42e01f` first; and `42e01f` is the one profile Chromium's
MediaFoundation factory never claims. `frontend/src/api/rtc/h264Profiles.ts`
puts High first on the publisher transceiver (LiveKit's LocalSenderCreated
hook). The script negotiates a loopback pair against a LiveKit-shaped answerer
both ways and reads the encoder each actually used, with the software case as
the negative control; on a machine without a hardware encoder the hardware
assertions report SKIP rather than passing vacuously. `[stream-diag]` lines
now carry `profile=` next to `encoder=` so the field can tell "no hardware
encoder" from "handed the wrong profile".

**`ice-url-real-browser.mjs` is REQUIRED and exists because every other gate is
blind to it.** Nothing else in this repo ever constructs a real
`RTCPeerConnection`: all 25 RTC test files mock `../api/iceConfig`, and vitest
runs under jsdom, which has no WebRTC. Three consecutive security-review rounds
therefore shipped an ICE defect straight past `cargo test`, `vitest`, `tsc -b`
and `eslint` — a malformed `stun:` URL derived from the `TURN_SERVER` this
repo's own provisioner writes, then the sibling TURN branch emitting an empty
URL from a stray comma, then entries like `turn:` surviving the empty-filter.
None of those is a degraded ICE server: `new RTCPeerConnection()` THROWS, so the
failure takes out mesh voice, screen share, both My Devices paths and
peer-to-peer file transfer at once, for every user of that deployment. This
script hands each shape the backend can emit to a real Chromium and asserts it
constructs, with negative controls so a browser that accepted anything would
fail the run rather than pass it vacuously. It needs no server and no build.

**`notes-desktop-embed.mjs` is REQUIRED because Notes inside the desktop app
renders only under Tauri.** `NotesDesktopView` is lazy and Chat mounts it only
when `isTauri()`, so `notes-walk.mjs` (Notes' own `/notes/` page) never reaches
it, and the vitest suites mount its pieces under jsdom with the shell mocked.
The walk injects a fake `window.__TAURI_INTERNALS__` before any page script
(every command the app sends has a deliberate answer, and a command the table
does not know FAILS the run), then drives the built main bundle: the rail opens
Notes with no navigation and the same socket, a pasted checklist, search, a
colour and a label, a channel and back with Notes kept, `c`, `/` and `?`
pressed in the chat (Notes must not act), Púca's own toasts, Export through
`attachment_save`, and a sign-out that leaves no Notes cache. Its negative
control is the same rail button with no shell, which must open the Tasks view.

**The JUnit gate is REQUIRED and was missing from this list until 0.8.68.**
`frontend/android/app/src/test/` holds the pure-Java decision logic —
`PushGate`, `GeofenceEngine`, `PushFrames`, `KeepAliveReasons`,
`DeliveryCreds` — extracted specifically so it can be tested off-device, which
is worth nothing if the suite is never run. From the **Bash** tool it needs a
modern JDK, which Git Bash does not default to:

```bash
JAVA_HOME="/c/Program Files/Android/Android Studio/jbr" ./gradlew testDebugUnitTest
```

**The root `build.rs` is what keeps migrations from going stale in a warm
`target/`.** `src/main.rs` calls `sqlx::migrate!("./migrations")`, which reads
that directory at COMPILE time; Cargo cannot see a proc macro's file reads, so
a rebuild reused an object file whose embedded migration set stopped wherever
it last compiled. Measured here on 2026-09-02: with no build script, adding a
migration and running `cargo build` finished in 0.49s and the new file was NOT
in the binary; with `build.rs` the same step recompiles (~16s) and it IS. The
server would have booted, reported the migrations it knew about as applied, and
failed at runtime on every query naming a missing column. This replaces the old
hand-bumped `// Force rebuild for migrations` comment at the top of `main.rs`,
which had gone three migrations stale before anyone noticed. Do not delete
`build.rs`, and do not add a `rerun-if-changed` for a path you have not tested —
naming any path opts out of Cargo's "rerun on any change" default.

**`cargo test` at the repo root still covers ONLY the root package — use
`--workspace` for the rest.** The root `Cargo.toml` gained a `[workspace]`
over `crates/*` on 2026-09-03, so the whole capture/input/encode/agent/service
layer is reachable at last; before that it was unreachable from any root
command and CI ran none of it (529 tests, measured that day). A bare
`cargo test` deliberately still means "the backend", so nothing that ran it
had to change:

```bash
cargo test                                   # the backend package only
cargo test --workspace --exclude puca        # everything under crates/
```

CI runs that second command TWICE, on Linux and on Windows, and both are
needed: about half those tests are `#[cfg(windows)]`, including the agent's
path jail and the injection tag, so a Linux-only run goes green having never
compiled them. Tests that need real hardware carry `#[ignore]` with a reason.

`frontend/src-tauri` is NOT a workspace member — it is built by tauri-cli
with its own layout — so its ~145 tests still need `cargo test` run inside
`frontend/src-tauri`.

**Build output moved with the workspace.** A member built by
`--manifest-path` now writes to the ROOT `target/`, not `crates/<name>/target/`.
The old directories still exist on any machine that built before the move and
still hold the last binary produced there, so a hard-coded path would find a
real, stale file and ship it. `frontend/scripts/build-agent.mjs` asks
`cargo metadata` for the directory and refuses a binary older than the build
that just ran; `frontend/src/tests/buildAgentTargetDir.test.ts` keeps it that
way.

**NEVER use `npx tsc --noEmit` here — it checks NOTHING and always exits 0.**
The root `tsconfig.json` is solution-style (`"files": []` plus three
`references`), so a bare `tsc` compiles an EMPTY program. Proven 2026-08-04 by
appending `export const X: number = "a string"` to a real source file: `tsc
--noEmit` exited 0, `tsc -b` reported TS2322. That is why a missing
`@capacitor/filesystem` dependency sailed through the typecheck and only
`npm run build` caught it — and it means every "typecheck passed" in this
repo's history proved nothing.

`npm run typecheck` is `tsc -b`, which builds all three referenced projects:
`tsconfig.app.json` (the app), `tsconfig.node.json` (the vite configs) and
`tsconfig.tests.json` (the tests). All three set `noEmit: true` with their
`.tsbuildinfo` under `node_modules/.tmp/`, so it is a pure check that leaves
the tree clean.

**The tests ARE type-checked — by `tsc -b`, through `frontend/tsconfig.tests.json`.**
Until 2026-09-29 nothing checked them: `tsconfig.app.json` excludes `src/tests`
and `*.test.ts*`, and vitest transpiles with esbuild, which drops types without
checking them. So a test could call a function with the wrong arguments, pass
every gate, and keep passing for the wrong reason (2026-09-02: four
`decryptDMContent` calls missing a required argument, green because the
omitted context is ignored for v2 envelopes). The first check found **179
errors in 57 test files**, and fixing them turned up tests that were green for
a reason other than the one they state:

- `streamQuality.test.ts` called `agentAnswerOffer` with the retired
  positional `(…, 0, 30, undefined)` tail. The 30 fell into the options bag's
  slot and meant nothing; `fps === 30` held only because 30 is the default.
- `notesOfflineContent.test.ts`, "an op the server REFUSES takes its parked
  bytes with it", threw `new ApiError(403, 'no')` — arguments swapped, so the
  status was the string `'no'`, `isDefiniteRefusal` said no, and the op was
  dropped down another path. It never exercised a 403.
- `notesRemindersFlash.test.tsx` and `snoozeRights.test.tsx` fed
  `RemindersView` DueItems with no `kind`; they rendered as item rows only by
  falling through `kind === 'note'`.

`tsconfig.tests.json` extends `tsconfig.app.json`, so tests compile under the
rules of the code they test, and its `include` mirrors vitest's.
`npm run typecheck:tests` runs it alone. Since `npm run build` runs `tsc -b`,
CI's build step checks the tests too. A test that imports a plain `.mjs`
script needs a `.d.mts` beside it (`frontend/scripts/notes-sw.d.mts` is the
pattern): a relative ambient `declare module` is not allowed, and
`@ts-ignore` / `as any` hide exactly what this gate exists to show. vitest
still checks no types, so a type error in a test shows up in
`npm run typecheck`, never in `npx vitest run`.

`npm run build` is still a separate gate: it also runs the agent build and
vite, either of which can fail when the typecheck passes.

Run `npm install` in the checkout you are building from before trusting any of
this — each worktree has its own `node_modules`, and a dependency added in
another worktree is missing here until you do.

**`npm run lint` is a REQUIRED gate, and the note that it was "broken by a
build-tree scan" is stale — it runs fine.** It is the only gate that catches
`react-hooks/rules-of-hooks`, and that rule is not a style preference here: in
v0.7.7 a hook placed below an early return shipped as far as a signed
installer. The typecheck, `vitest` and `npm run build` all passed it. It threw
React #310 on the first click of "Edit Profile" and the root ErrorBoundary
replaced the ENTIRE app with the crash screen — every user, every platform,
recoverable only by reloading (which drops any live call). Only the review
caught it.

`npm run lint` is several checks chained, not just eslint: eslint, then
`scripts/check-no-ui-emoji.mjs` (no emoji in chrome — docs/ICON_LANGUAGE.md),
then `scripts/check-dialog-calls.mjs` (parses the source: no native confirm, alert
or prompt, and every askConfirm, askText and tellUserAndWait awaited — api/appDialogs.ts),
then `scripts/check-e2e-muted.mjs` (every browser an e2e script starts asks for
silence in its own launch: `--mute-audio` for Chromium, because Playwright adds it
only when headless and a headed or `PWDEBUG=1` run drops it; Firefox
`'media.volume_scale': '0.0'`, a string; WebKit through `muteWebkit` in
`e2e/muted.mjs`; a browser a script attaches to listed with where its sound goes),
then `scripts/check-source-hygiene.mjs`, then `../scripts/check-docs-links.mjs`,
then `../scripts/check-docs-consistency.mjs` (the operator/user docs against
the code: retired claims, the TURN credential TTL, the password KDF, every
env var src/ reads present in .env.example, the pool default, the ops
script listing, frozen migration attrs) and `../scripts/check-api-docs.mjs`
(every route docs/API_REFERENCE.md tabulates is registered in src/main.rs).
The last two were added 2026-09-02 and each exists because of something that
shipped: a user-facing diagnostic told people to install the APK from
`download.example.com`, a `TODO: Replace with your production server URL` sat
above the line that already did it, and `docs/GETTING_STARTED.md` pointed every
<!-- docs-lint:allow-missing — naming the reference that was REMOVED is the point -->
new self-hoster at `.agent/HANDOFF.md` — a directory scrubbed for the public
repo. All three are invisible to a type checker and to every test. Both new
checks take an inline escape hatch (`hygiene-lint:allow-placeholder-domain — reason`,
a `TODO(owner)` tag) and both REQUIRE a reason.

**`npm run lint` now EXITS 0. Treat any non-zero exit as a failed gate.**

It was previously red with 13 errors, and this file described them as advisory
`set-state-in-effect` findings. That was wrong and it made the gate useless: a
gate nobody can pass is one nobody reads, and "13 errors, same as before" hid
whatever you actually added. Only 4 were the advisory kind. The other 9 were
dead code — 7 `getFileUrl` imports and a `parseServerTimestamp` left behind when
avatars moved to `AuthedImg`/`authedMedia`, plus a `&&` used as a statement.
All are now deleted; the genuinely-advisory sites carry inline suppressions with
reasons. That population grows with new features — the count is not the
contract. The contract is that every directive still FIRES: eslint reports dead
ones as "Unused eslint-disable directive" warnings, and a dead directive must be
deleted, not left as decoration (two had gone dead by 2026-08-10 and were
removed).

Two traps when suppressing, both of which had already produced directives that
silenced nothing while eslint reported them as unused:

- `eslint-disable-next-line` applies to the next LINE, not the next statement.
  Leading a multi-line `//` comment block means it lands on another comment.
- `react-hooks/set-state-in-effect` reports at the **setState call site**, not
  at the `useEffect`. For a multi-line effect the directive goes inside the
  body, immediately above the call.

The rule that must never regress, whatever the exit code says:

```bash
cd frontend && npm run lint 2>&1 | grep -c "rules-of-hooks"   # must print 0
```

One `react-hooks/exhaustive-deps` **warning** remains, and it is known.
`SmartAvatar.tsx` is deliberate: the effect must run after every render to catch
`img.complete` flipping on the DOM node without telling React, so following the
rule's advice (`[loaded]`) would break it. (`StreamStage.tsx`'s was the other
one until 2026-09-26, 114a1034: its deps are `[focusedStream, setFocusedStream]`,
and `setFocusedStream` is a zustand action whose identity never changes, which
`src/tests/streamStore.test.ts` pins, so adding it changes nothing.) Do not
"fix" a hook-dep warning blind; dependency changes change behaviour. Warnings do
not fail the gate, but a NEW warning in the lint output is a finding: read it,
decide, then document it here or fix it.

Live suites need a backend against a **throwaway** database — never the dev or
production one. See the header of `frontend/e2e/e2ee-live-verify.mjs`.

**Throwaway stack recipe (used for every 0.9.0 gate):** a second Postgres
cluster on **5433** (`pg_ctl -D <scratch>/pgdata -o "-p 5433" start`), a
fresh database per run, the debug backend on :3000 with `DATABASE_URL`
pointing at it (migrations apply at startup; run it as a renamed copy, see
*Deploy traps*: the desktop app's updater kills every `Puca.exe`), then the
harness with its env:

- `frontend/e2e/e2ee-live-verify.mjs` — `PGDB=<db> PGPORT=5433 API=http://127.0.0.1:3000`
  (real SRP; covers E2EE, the password-proof/session binding and per-session
  revocation stages).
- `tests/batch7-permbits-live.mjs` — same env; it mints its own JWTs, so the
  backend must run with `JWT_SECRET=puca_super_secret_key_change_in_production`.
- the browser two-peer voice suites (`frontend/e2e/voice-camera-2peer.mjs`,
  `perfect-negotiation-2peer.mjs`, `voice-rejoin-2peer.mjs`) — add
  `APP=http://localhost:5174` with vite started via `.claude/launch.json`'s
  `frontend-dev-alt`; the FIRST run against a cold dev server times out on
  `page.goto` (vite compiling) — rerun, do not debug.
- `cargo test` has ~40 DB-backed tests (auth, notes/tasks, sealed blobs,
  export, uploads, keys, `tests/*.rs`). They read **`TEST_DATABASE_URL` and
  nothing else** — never `DATABASE_URL`, never `.env` — through
  `migrator::test_pool` (`tests/common/mod.rs` for `tests/*.rs`). Unset, they
  print "skipping: TEST_DATABASE_URL not set" and pass WITHOUT running; set
  but unreachable, they FAIL. So a green run proves the database code only if
  the variable was set: run the gate with
  `TEST_DATABASE_URL=postgres://postgres@127.0.0.1:5433/<db>` and the
  backend stopped. A fresh database works for a FULL `cargo test`: the
  in-crate suites migrate it through `test_pool`. `tests/common` does NOT
  migrate, so `cargo test --test api_auth` (or any one `tests/*.rs`) on its
  own needs a database the server or a full run has already migrated — on a
  fresh one it fails with `relation "users" does not exist`. The tripwire
  `no_test_reads_database_url_...` in `src/migrator.rs` fails `cargo test` if a
  test region reads `DATABASE_URL`, calls dotenv, or opens a connection
  without panicking on the error; product code outside `#[cfg(test)]` is
  not scanned.

---

## Standing rules

**Distrust green tests.** This codebase has repeatedly contained tests that
could not fail: assertions on emptiness that pass when the request errored,
`status < 500` passing on a 401, upper bounds that pass at zero. Before trusting
a passing test, ask what would have to break for it to go red — and check by
reverting the fix.

**Audit findings over-state severity and under-state scope.** Measured: of 13
findings reported as HIGH/CRITICAL, two survived an independent re-read. The
same audit listed 10 instances of a bug where there were 14. Open the cited
file, confirm the code says what the report says, look for the guard three lines
away, then sweep for other instances yourself.

**Review your own diff adversarially before shipping.** Three passes over
already-gated diffs found 33 real defects.

**Ship the client before the server** when a server change needs new client
behaviour.

**A setting needs its UI in the same change.** Adding a stored value with no
control that changes it produces a feature nobody can use — this has happened
more than once, including for the tray toggle.

**Icons come from `frontend/src/components/Icons.tsx`; emoji are not
iconography.** Emoji render in the host font (a different picture per
platform), are full-colour bitmaps that ignore all eight themes and
`[data-contrast="high"]`, and overflow their em box by a different amount per
glyph so a row never optically aligns. `npm run lint` fails on emoji in chrome.
Emoji stay where they are *content* — the picker dataset, the `:shortcode:`
map, reactions. Rules in `docs/ICON_LANGUAGE.md`; keep the wrapper span and
swap only the glyph, because wrappers like `.menu-icon` set `width: 20px` and
CSS beats the `<svg>`'s width attribute.

**A password proof belongs to ONE session.** `/auth/login/step2` records the
proof for the session whose token it returns; a signed-in client re-proving
for a key-custody write (change password, recovery code, delete account)
must send its bearer on the exchange so the proof binds to the session that
will spend it. 0.8.136 minted a fresh session on every exchange and every
in-app password change was refused — the unit tests were green because
nothing exercised the two halves together. Live-verify now does.

**Do not fix what you have not reproduced.** Two speculative timing fixes for
one transfer bug were both wrong. Instrument, get evidence, then fix.

**A lookup that FAILED is not an answer.** Answer it with
`crate::try_again::try_again_shortly` (503, `Retry-After: 2`). A REST permission
gate uses `try_user_channel_permissions`, whose `LookupFailed` is that 503; it
never answers with the 404 or 403 of a real "no". A guard (quota, rate limit,
block, owner or rank check) fails CLOSED. Test it with `src/fault_injection.rs`
(faulty_pool, faulty_read_pool, faulty_column_pool, faulty_after_pool: a
per-test schema, never a global trigger) and `Checks`, so a revert names every
site.

**A new e2e script launches its browser muted, in the launch itself.** Chromium
`args: ['--mute-audio', ...]`, Firefox `firefoxUserPrefs: { 'media.volume_scale':
'0.0' }`, WebKit `muteWebkit(await webkit.launch())` from `e2e/muted.mjs`;
`npm run lint` fails anything else. A script that turns the app's spoken
announcements on (voiceTTS) must replace `window.speechSynthesis` first (OS speech
is outside the browser's mute), and one that grants notifications must launch with
`--disable-features=NativeNotifications` (a Windows toast plays a sound) and may
start no Firefox or WebKit in the same file (their own notifications are not
switched off).

**An e2e script that reads a colour from the browser reads `color(srgb …)` too.** A
`color-mix()` computes to `color(srgb r g b / a)` with channels from 0 to 1, not `rgb()`,
so `s.match(/[\d.]+/g)` reads it as near black. 0.9.865 moved `--brand-text` and
`--link-hover` to a `color-mix()` on every theme, and games-walk failed the sidebar's
playing mark at 1.23:1 on Dark (about 6:1 in truth); the same reader passes near black on a
light surface without measuring anything. A reader scales those channels by 255, picks
`color(srgb …)` stops out of a gradient, and THROWS on any colour form it cannot read
(light-surfaces-real-browser.mjs and games-walk.mjs are the pattern).

**Mobile ships with desktop.** Web changes go out as a signed OTA; native
changes need a new APK. New UI must pass the 390x844 coarse-pointer walk
(`frontend/e2e/mobile-walk*.mjs`) and `docs/DESIGN_PHILOSOPHY.md`.

---

## Secrets

Never commit `.env`, `*.key`, `*.pem`, keystores or `google-services.json` —
`.gitignore` covers these, and nothing sensitive is currently tracked. Keys live
in your keys directory (outside this repo) and are backed up off-machine.

Losing that directory's `key-backups/*.tar` bundles would permanently break
desktop auto-update and the mobile OTA: no validly signed release could ever be
produced again and every user would need a manual reinstall.

The Púca Notes OTA key (`notes-updater-rsa.key` / `.pub`) is as irreplaceable
as Púca's: losing it freezes Notes updates until a Notes APK with a new key
ships. `backup-keys.sh` includes it, and a missing one is fatal.

`backup-keys.sh` writes **two** bundles — key material, and the passphrases that
unlock it — and they are only a real separation if you store them in DIFFERENT
places. Both in one vault is the single-artifact backup the split replaced.
`deploy/ops/backup-keys.test.sh` exercises the whole script against fixture
files, so it is safe to run any time.

---

## Known-unbuilt

Do not assume a feature exists because a doc says so — one doc claimed push
notifications were "fully implemented in `pushNotifications.ts`", a file that
has never existed.

- **Games (Poker, Blackjack)** are built end to end (`docs/GAMES.md`) and work
  like Discord's Activities (the owner, 2026-10-03): the engine
  (`crates/puca-games`), the wire contract (`src/games_wire.rs`), `PLAY_GAMES`,
  `games_enabled` (ON by default for every server; the owner can switch it off
  next to Clips, and the switch is pushed live as `GamesEnabled`), the server
  half (`src/games.rs`), the launcher / picker / notice / call-grid tile /
  sidebar marks and the table on desktop and phone
  (`frontend/src/components/games/`), walked live together by
  `e2e/games-live.mjs` and `e2e/games-walk.mjs`. Since 2026-10-05 the Poker
  table is an oval with the seats around it, the board flips as it is dealt,
  live side pots are on the wire (`pots`) and there are synthesized game
  sounds (docs/GAMES.md, *The table on screen*). NOT built: a "your turn"
  doorbell for a backgrounded phone (the clock checks or folds; the turn
  chime plays only while the table is on screen), and a "playing" mark for
  people OUTSIDE the call (the frames go only to the call; Discord shows it
  server-wide).
- **There is no bot account type.** An automated streaming account is an
  ordinary account with the stream-only bundle (docs/STREAM_ONLY.md): the
  restricting role bits `STREAM_ONLY` (capped server-side, in the one layering
  function all three permission resolvers share, to View/Connect/Stream in
  voice channels a ROLE overwrite opens) and `NO_RECEIVE` (SFU
  `canSubscribe: false`, mesh peers told via `VoiceSpeakState.receives`), join
  without a microphone, and the `data-testid` contract in docs/AUTOMATION.md
  (pinned by `automationHooks.test.tsx`). NOT built: a media-only key (the
  account holds its voice channel's key, which also covers that channel's
  text; the server's refusal is what keeps the text from it) and a
  server-set "automated" badge.
- **A room id is only its canonical spelling** (`voice_42`, `channel_42`):
  since 2026-10-03 `parse_voice_room` / `parse_channel_room` refuse `voice_042`
  and `voice_+42`, which used to pass JoinRoom's check for channel 42 and key a
  second room (a second card table that outlived the channel). Anything keyed
  by a room id may rely on it.
- **Push/background delivery** (rewritten three times on 2026-08-13 — read
  `src/wake/mod.rs`'s header before touching it): data NEVER rides a relay.
  Android delivery is `NativeDelivery.java`'s OkHttp socket to the user's own
  server; frames missed while it was dead park server-side (bounded queue) and
  an optional FCM **wake signal** — constant payload `{"w":"1"}`, entire body
  pinned by a test — reconnects the socket through Doze. An earlier FCM design
  that carried sender names was removed on principle the day it shipped.
  Desktop notifications still require the app running (tray keeps it so).
  The WEB app (the iPhone/iPad Home Screen app above all) gets standard Web
  Push since 2026-10-24 (`src/wake/webpush.rs`, `frontend/public/sw.js`):
  the same constant, encrypted to the browser, and the woken worker asks the
  user's own server what knocked (`/push/web/pending`). Unlike the FCM wake it
  is decided PER BROWSER, not "nobody home": the desktop app in the tray
  must not silence the phone. A browser is away when its session has no
  connection whose page can notify by itself: no live socket, or only sockets
  whose page sent `SetPushAway { away: true }` (capability `push_away`,
  `frontend/src/api/webPushAway.ts`), which the web app sends from an iPhone,
  iPad or Android device in the background and on `pagehide`. Before 0.9.864
  a frozen phone page kept its socket registered for the reaper's 75 s and
  was pushed nothing meanwhile. Needs
  `VAPID_PRIVATE_KEY`; never tried on a real iPhone or real push service yet.
- **Authenticode code signing** of the Windows installer and binaries is NOT
  done (the only launch item deliberately deferred by the owner): SmartScreen
  warns on first run, and Defender false positives (see the 2026-08-17
  incident) can only be cleared by MS WDSI submission. Everything else the
  updater needs — the Tauri updater signature — is in place.
- **Clips (replay buffer)** — built end to end (`docs/CLIPS.md`): desktop
  capture/seal/preview, the server presence log + approval protocol, and the
  client prompt/composer/attachment. Off per server until the owner enables
  it (Phase 3, 2026-09-02, removed the experimental flag and surfaced
  retention). The 30 s "how it works" is in `docs/CLIPS.md`; do not
  re-derive it from the code.
