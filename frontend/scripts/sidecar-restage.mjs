/**
 * Give a freshly staged sidecar the time it was staged, so tauri-build copies
 * it beside the app on THIS build.
 *
 * tauri-build's build script (tauri-build 2.x, `copy_binaries`) copies each
 * externalBin entry from `binaries/<name>-<triple>.exe` to
 * `target/release/<name>.exe`, and tells cargo to rerun only when that SOURCE
 * changes (`cargo:rerun-if-changed=<src>`); cargo decides by its modification
 * time. scripts/build-agent.mjs stages the source with copyFileSync, and on
 * Windows a copy keeps the original's modification time. When cargo did not
 * need to rebuild the agent (nothing in it changed), the staged file kept the
 * time of the last real agent build, the build script did not run, and the
 * copies scripts/tauri-build.mjs removes before building (so its presence
 * check proves THIS build staged them) never came back: the Full build failed
 * its own packaging gate. 0.9.875 rebuilt from an unchanged agent failed so
 * three times on 2026-12-04; a version's first build passed only because the
 * version stamp makes cargo rebuild the agent.
 *
 * The time is set where the copy is made, in build-agent.mjs, and nowhere
 * else: `tauri build` runs `npm run build` first, which runs build-agent.mjs
 * again, so a time set earlier (in tauri-build.mjs) is copied over before
 * cargo looks. It changes no bytes.
 */
import { utimesSync } from 'node:fs';

/** Set each staged file's access and modification time to `now`. */
export function markStaged(paths, now = new Date()) {
    for (const p of paths) utimesSync(p, now, now);
    return paths;
}
