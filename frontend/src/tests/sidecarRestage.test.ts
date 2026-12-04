/**
 * A Full build must stage the sidecars beside the app even when the agent did
 * not change since the last build (scripts/sidecar-restage.mjs).
 *
 * WHY THIS TEST EXISTS. tauri-build.mjs removes target/release's sidecar
 * copies before building, so its presence check proves THIS build staged
 * them. tauri-build's build script copies them back, but cargo runs that
 * script only when a staged source's modification time moves, and a staged
 * copy of an agent cargo did not rebuild keeps the old time (copyFileSync
 * keeps it on Windows). On 2026-12-04 three builds of 0.9.875 from an
 * unchanged agent ended "FULL build finished without puca-agent.exe and
 * puca-service.exe". Setting the time in tauri-build.mjs did NOT help: `tauri
 * build` runs build-agent.mjs again first, whose copy put the old time back.
 * So the time is set right after each copy in build-agent.mjs.
 */
import { describe, it, expect, afterEach } from 'vitest';
import { copyFileSync, mkdtempSync, writeFileSync, statSync, utimesSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { markStaged } from '../../scripts/sidecar-restage.mjs';

const OLD = new Date('2026-12-03T06:31:00Z');
const dirs: string[] = [];
afterEach(() => { for (const d of dirs.splice(0)) rmSync(d, { recursive: true, force: true }); });

function scratch(): string {
    const d = mkdtempSync(join(tmpdir(), 'sidecar-restage-'));
    dirs.push(d);
    return d;
}

describe('markStaged', () => {
    it('gives a copy of an old build the staging time, bytes untouched', () => {
        const d = scratch();
        const built = join(d, 'puca-agent.exe');
        const staged = join(d, 'puca-agent-x86_64-pc-windows-msvc.exe');
        writeFileSync(built, 'MZ');
        utimesSync(built, OLD, OLD);
        copyFileSync(built, staged);
        const now = new Date('2026-12-04T03:10:00Z');
        markStaged([staged], now);
        expect(Math.abs(statSync(staged).mtimeMs - now.getTime())).toBeLessThan(2000);
        expect(readFileSync(staged, 'utf8')).toBe('MZ');
        // PREMISE: the original keeps the old time, so a check like the one above can fail.
        expect(statSync(built).mtimeMs).toBe(OLD.getTime());
    });
});

describe('build-agent.mjs', () => {
    const here = dirname(fileURLToPath(import.meta.url));
    const script = readFileSync(join(here, '..', '..', 'scripts', 'build-agent.mjs'), 'utf8');

    it('marks each staged sidecar right after copying it', () => {
        for (const [copy, mark] of [
            ['copyFileSync(built, staged);', 'markStaged([staged]);'],
            ['copyFileSync(svc, stagedSvc);', 'markStaged([stagedSvc]);'],
        ]) {
            const c = script.indexOf(copy);
            const m = script.indexOf(mark);
            expect(c, copy).toBeGreaterThan(0);
            expect(m, mark).toBeGreaterThan(c);
            // Nothing else stages it between the copy and the mark.
            expect(script.slice(c + copy.length, m).trim()).toMatch(/^(\/\/[^\n]*\s*)*$/);
        }
    });
});
