# npm advisories — triage

The Rust side has had this discipline since `.cargo/audit.toml`: an advisory is
either fixed or listed here with a written reason and a trigger that would make
it matter again. Nothing is dismissed silently, and "it's only a dev dependency"
is not a reason on its own — it is the beginning of one.

**This file is a snapshot, not a live count.** `npm audit` resolves against a
registry that changes daily, so the set below is what a `npm audit` in
`frontend/` returned on the date at the top of the table, from that day's
`package-lock.json`. A number frozen into a document is stale the moment it is
written, which is why the README stopped quoting one for Semgrep. What is
durable is the reachability reasoning: each row says what would have to be true
for the advisory to reach a user, and you can check every claim by reading the
code and the dependency path it names.

CI runs `frontend/scripts/check-npm-advisories.mjs` in the frontend job, and it
**blocks** on exactly one thing: a high or critical advisory against a package
with no row in the table below. It used to be `npm audit || true`, non-blocking
so the registry's daily churn could not fail a merge, with the log meant to make
drift visible; the log drifted from this table for two weeks and nobody looked,
because a step that cannot fail is a step nobody reads. Drift within a triaged
package (new identifiers on the same dependency path) and rows for packages no
longer reported are printed as warnings — refresh or delete the row in the next
change that touches this file. A registry that cannot be reached warns rather
than fails.

Reproduce with:

```bash
cd frontend
npm audit --json          # the raw set
npm ls <package> --all    # the path that pulls it in
```

## Snapshot — 2026-12-25, from `frontend/package-lock.json`

Two packages were reported on 2026-12-25 beyond the `tar` row, both from
advisories published after the 2026-12-03 snapshot, and both cleared by an
update inside the ranges already allowed, with no `overrides` entry: `vite`
7.3.8 (GHSA-p4f5-76q4-ffq7, critical: a dev server exposed to the network
permits remote code execution; ours binds the loopback by default, and vite
does not ship in a bundle, but it is a direct dependency and the fix is a
patch release) and `parse5` 8.1.1 (GHSA-wp8c-jm64-5g84, high: a denial of
service on a crafted surrogate pair; through jsdom, tests only). `tar` gained
three identifiers (GHSA-343g-5v7x-x325, GHSA-5qxq-cgm8-6j7r,
GHSA-9239-v992-p74f), each a denial of service while READING (extracting or listing) a crafted
archive, so its row's reasoning stands and they are added to it.

### Earlier — 2026-12-03

Four packages were reported on 2026-12-03, all from advisories published after
the 2026-11-17 snapshot. Three were cleared by an update inside their parents'
ranges, with no `overrides` entry: `cross-spawn` 7.1.2 (GHSA-ghv9-86vm-4v8m,
critical; through eslint and `@capacitor/cli`), `react-router` 7.18.7
(GHSA-2rq8-3rm6-2w8f, GHSA-qhgm-jj2j-75wj, GHSA-mjj8-rxh9-q8f5; the one that
ships, through `react-router-dom`) and `ws` 8.23.1 (GHSA-37g9-w4hg-h9qr;
through jsdom, tests only). The react-router three concern framework mode
(the route manifest, the turbo-stream decoder, server-rendered meta refresh);
the app uses the declarative router in the browser, so none was reachable, and
the update takes them out of the bundle anyway.

`tar` is the one row. Every fix is in tar 8.1.0, and `@capacitor/cli` (8.6.x,
and 9.0.0, the newest) requires `tar ^7.5.3`, so no update inside its range
clears it, and an override onto a major its caller was not written for is the
liability the standing recommendation warns about.

| Advisory | Package | Path | Ships to users? | Why it is not reachable | Re-evaluate when |
|---|---|---|---|---|---|
| GHSA-25mm-r35j-6hgm, GHSA-343g-5v7x-x325, GHSA-3wwj-8j6r-q339, GHSA-5qxq-cgm8-6j7r, GHSA-4pf9-5fpx-xmr6, GHSA-6wwr-g865-f46r, GHSA-72fp-85cc-g945, GHSA-7c32-79xj-j3jp, GHSA-98v3-7xjr-fg83, GHSA-9239-v992-p74f, GHSA-9hmx-4f52-v64x, GHSA-ffhw-4r4q-5cwv, GHSA-gvrf-jx37-rjv5, GHSA-hqgx-p3r3-2cfg, GHSA-jmj2-9c5q-vw73, GHSA-mhqm-9wj8-w7r4, GHSA-mpg7-vg3p-wc3m, GHSA-p96f-8xj2-g85p, GHSA-qv2w-fc3h-pm27, GHSA-rgjp-p5j7-w36x, GHSA-wpwg-r92p-fjjh, GHSA-xm6h-2993-3ch9 | `tar` 7.5.24 | `@capacitor/cli` → `tar` | No: a build tool on the developer's machine | Every one is about an archive an attacker wrote. The CLI extracts only its own five templates in `node_modules/@capacitor/cli/assets/` (`android-template.tar.gz`, `capacitor-cordova-android-plugins.tar.gz`, `capacitor-cordova-ios-plugins.tar.gz`, `ios-pods-template.tar.gz`, `ios-spm-template.tar.gz`; `dist/util/template.js` and `dist/util/spm.js` are its only `tar` calls), part of the package whose bytes the lockfile's integrity hash pins | `@capacitor/cli` allows tar 8; it extracts an archive from anywhere but its own assets; or a tar advisory is about creating archives rather than reading them |

## Standing recommendation

The rows the 2026-09-16 snapshot carried were all development-time only, and
all of them cleared through updates inside the ranges that eslint, vite and
`@capacitor/cli` already allowed, plus `@capacitor/cli`'s own minor bump. Do
not pin transitive dependencies to chase such a row — an override that
outlives its advisory becomes its own liability.

The one entry that shipped to users — `react-router-dom` in RSC mode
(GHSA-qwww-vcr4-c8h2) — is gone: the app is on 7.18.7, past the fixed 7.18.2 (and past 7.18.5, which
fixed the three of 2026-12-03).

## How to add a row

State the dependency path (`npm ls <pkg> --all`), whether the package ends up in
a shipped bundle, and the specific reason the vulnerable path is not entered —
then name the change that would make it reachable. "Dev dependency" alone is not
a reason: a compromised build tool ships whatever it likes inside the artifact
the users install.
