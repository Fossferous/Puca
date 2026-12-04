/**
 * Make tauri-build copy the sidecars again on THIS build.
 *
 * tauri-build's build script (tauri-build 2.x, `copy_binaries`) copies each
 * externalBin entry from `binaries/<name>-<triple>.exe` to
 * `target/release/<name>.exe`, and tells cargo to rerun it only when that
 * SOURCE changes (`cargo:rerun-if-changed=<src>`). Cargo decides by the
 * source's modification time. scripts/build-agent.mjs stages the source with
 * copyFileSync, and on Windows a copy keeps the original's modification time,
 * so when cargo did not need to rebuild the agent (nothing in it changed) the
 * staged file still carries the time of the last real agent build. The build
 * script then does not run, and the copies tauri-build.mjs has just removed
 * (so that the presence check proves THIS build staged them) never come back:
 * the Full build fails its own packaging gate. 0.9.875 was built twice from an
 * unchanged agent on 2026-12-04 and failed exactly so; the first build of a
 * version passes only because the version stamp makes cargo rebuild the agent.
 *
 * Touching the staged sources gives them a time newer than the build script's
 * last run, so cargo runs it and the copies are made from them. It changes no
 * bytes; the binaries were verified by build-agent.mjs just before.
 */
import { existsSync, utimesSync } from 'node:fs';
import { join } from 'node:path';

/**
 * Set the modification time of each staged sidecar source to `now`.
 * `sidecars` are the output names ('puca-agent.exe'); `triple` the target
 * triple tauri appends ('x86_64-pc-windows-msvc'). Returns the paths touched;
 * a source that is missing is skipped (tauri itself fails the build for a
 * listed binary that is not staged).
 */
export function restageSidecarSources(binariesDir, sidecars, triple, now = new Date()) {
    const touched = [];
    for (const out of sidecars) {
        const stem = out.replace(/\.exe$/i, '');
        const src = join(binariesDir, `${stem}-${triple}.exe`);
        if (!existsSync(src)) continue;
        utimesSync(src, now, now);
        touched.push(src);
    }
    return touched;
}
