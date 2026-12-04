/**
 * A Full build must stage the sidecars beside the app even when the agent did
 * not change since the last build (scripts/sidecar-restage.mjs).
 *
 * WHY THIS TEST EXISTS. tauri-build.mjs removes target/release's sidecar
 * copies before building, so its presence check proves THIS build staged
 * them. tauri-build's build script copies them back, but cargo runs that
 * script only when a staged source's modification time moves, and a staged
 * copy of an agent cargo did not rebuild keeps the old time (copyFileSync
 * keeps it on Windows). On 2026-12-04 two builds of 0.9.875 from an unchanged
 * agent both ended "FULL build finished without puca-agent.exe and
 * puca-service.exe". The restage gives the sources a fresh time.
 */
import { describe, it, expect, afterEach } from 'vitest';
import { mkdtempSync, writeFileSync, statSync, utimesSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { restageSidecarSources } from '../../scripts/sidecar-restage.mjs';

const TRIPLE = 'x86_64-pc-windows-msvc';
const SIDECARS = ['puca-agent.exe', 'puca-service.exe'];
const dirs: string[] = [];

function stagedDir(): string {
    const d = mkdtempSync(join(tmpdir(), 'sidecar-restage-'));
    dirs.push(d);
    const old = new Date('2026-12-03T06:31:00Z');
    for (const f of [`puca-agent-${TRIPLE}.exe`, `puca-service-${TRIPLE}.exe`, 'unrelated.exe']) {
        writeFileSync(join(d, f), 'MZ');
        utimesSync(join(d, f), old, old);
    }
    return d;
}

afterEach(() => { for (const d of dirs.splice(0)) rmSync(d, { recursive: true, force: true }); });

describe('restageSidecarSources', () => {
    it('moves every staged sidecar source to now, and nothing else', () => {
        const d = stagedDir();
        const now = new Date('2026-12-04T03:10:00Z');
        const touched = restageSidecarSources(d, SIDECARS, TRIPLE, now);
        expect(touched.map(p => p.slice(d.length + 1)).sort()).toEqual([`puca-agent-${TRIPLE}.exe`, `puca-service-${TRIPLE}.exe`]);
        for (const f of [`puca-agent-${TRIPLE}.exe`, `puca-service-${TRIPLE}.exe`]) {
            expect(Math.abs(statSync(join(d, f)).mtimeMs - now.getTime())).toBeLessThan(2000);
        }
        // PREMISE: an untouched file keeps the old time, so the check above can fail.
        expect(statSync(join(d, 'unrelated.exe')).mtimeMs).toBe(new Date('2026-12-03T06:31:00Z').getTime());
        expect(readFileSync(join(d, `puca-agent-${TRIPLE}.exe`), 'utf8')).toBe('MZ');
    });

    it('skips a source that is not staged instead of throwing', () => {
        const d = stagedDir();
        rmSync(join(d, `puca-service-${TRIPLE}.exe`));
        expect(restageSidecarSources(d, SIDECARS, TRIPLE).length).toBe(1);
    });
});

describe('tauri-build.mjs', () => {
    const here = dirname(fileURLToPath(import.meta.url));
    const script = readFileSync(join(here, '..', '..', 'scripts', 'tauri-build.mjs'), 'utf8');

    it('restages the sources after removing the copies and before tauri build', () => {
        const removed = script.indexOf("rmSync(join(sidecarOutDir, f)");
        const restaged = script.indexOf('restageSidecarSources(');
        const built = script.indexOf("spawnSync('npx', ['tauri', 'build'");
        expect(removed).toBeGreaterThan(0);
        expect(restaged).toBeGreaterThan(removed);
        expect(built).toBeGreaterThan(restaged);
    });
});
