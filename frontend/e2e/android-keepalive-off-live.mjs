// LIVE, on the ANDROID APP: a page that starts with "Deliver in the background"
// switched OFF tells the native keep-alive service so (api/mobileApp.ts
// `declared`): KeepAliveService.java and its foreground notification (id 4712,
// "Connected", or "In a voice call") do not outlive the page that wanted them.
//
// The service outlives the page. A reload (an OTA apply, a WebView restart, a
// renderer crash) starts api/mobileApp.ts again with every reason false, and
// its setters returned early on "no change", so a page whose wanted state was
// all-off never said a word and the service ran on with whatever the page
// before it had declared.
//
// The phone is the REAL debug APK on a HEADLESS emulator (only an emulator-NNNN
// serial is accepted). Every tap on the app is a real one (adb input tap on the
// element's place on the screen); what Android runs is read from
// `dumpsys activity services` and `dumpsys notification`, never from the page.
//
//   on       PREMISE: signed in with the defaults, the service runs and says
//            "Connected".
//   off      CONTROL: Settings > Notifications > Deliver in the background, a
//            real tap: the service stops and its notification goes.
//   reload   the page declares notify on through the real plugin (what a page
//            with the switch on, or one whose off never reached the native
//            side, leaves behind), then the page is reloaded with the switch
//            stored off: the service and "Connected" must go within 12 s.
//   call     the same with "In a voice call" left behind (a reload in the
//            middle of a call): the microphone service must go too.
//   restart  CONTROL: `am force-stop` takes the service down, and a fresh start
//            with the switch off does not bring it back (true on both APKs).
//   back on  CONTROL: the switch on again by a real tap: the service runs.
// OLD=1: the installed APK is one from before the change (the NEGATIVE
// CONTROL): reload and call must FAIL on it, reported as passes of the
// control; the controls pass on both. APK=<file> installs that APK first
// (uninstalling first; on a nearly full AVD `settings put global
// sys_storage_threshold_percentage 1` lets it install).
//
// Measured on the APK from before the change (2026-12-03, Android 16
// emulator): the Settings switch itself does stop the service, and force-stop
// keeps it stopped; what survives is a service left by the page before a
// reload: "Connected" with the switch off, and "In a voice call" with no call.
//
// Needs: a THROWAWAY backend + Postgres at API (loopback), the debug APK of
// this tree with its bundle built with VITE_API_URL = API and
// PUCA_ALLOW_LOCAL_BUILD=1 and the LOCAL, uncommitted cleartext overlay
// android-share-live.mjs's header describes; `adb reverse` of the API port is
// done here. The emulator runs -no-window -no-audio; nothing here plays a sound
// or opens a window on the desktop. ~3 min.
//
// Usage: SERIAL=emulator-5554 API=http://127.0.0.1:3093 [APK=app-debug.apk] [OLD=1] [OUT=dir] node e2e/android-keepalive-off-live.mjs
import { chromium } from '@playwright/test';
import { execFileSync } from 'node:child_process';
import { mkdirSync, writeFileSync } from 'node:fs';
import path from 'node:path';

const SERIAL = process.env.SERIAL || '';
const API = (process.env.API || 'http://127.0.0.1:3093').replace(/\/$/, '');
const APK = process.env.APK || '';
const OLD = process.env.OLD === '1';
const OUT = process.env.OUT || '';
if (!/^emulator-\d+$/.test(SERIAL)) {
    console.error('SERIAL must name an emulator (emulator-NNNN); refusing to touch any other device.');
    process.exit(2);
}
if (!['127.0.0.1', 'localhost'].includes(new URL(API).hostname)) {
    console.error(`this creates accounts: API must be loopback (${API})`);
    process.exit(2);
}
const ADB = process.env.ADB || path.join(process.env.LOCALAPPDATA || '', 'Android', 'Sdk', 'platform-tools', 'adb.exe');
const adb = (...a) => execFileSync(ADB, ['-s', SERIAL, ...a], { encoding: 'buffer', maxBuffer: 64 * 1024 * 1024 });
const sh = (cmd) => adb('shell', cmd).toString('utf8');
const PKG = 'com.sovereign.app';
// Its own adb forward port: adb forwards are global, and other walks use theirs.
const CDP_PORT = Number(process.env.CDP_PORT || 9491);
const PASS = 'Password123!pw';
const stamp = Date.now().toString(36);
const sleep = (ms) => new Promise(r => setTimeout(r, ms));
async function until(fn, ms = 15000, step = 300) {
    const t0 = Date.now(); let last;
    while (Date.now() - t0 < ms) { try { last = await fn(); if (last) return last; } catch { /* retry */ } await sleep(step); }
    return last;
}
if (OUT) mkdirSync(OUT, { recursive: true });
let failed = 0;
const step = (what) => console.log(`--    ${what}`);
const check = (name, ok, detail = '') => {
    console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}${detail ? '  ' + (typeof detail === 'string' ? detail : JSON.stringify(detail)) : ''}`);
    if (!ok) failed++;
    return ok;
};
/** A check that holds on this change and must NOT hold on the APK from before it. */
const want = (name, ok, detail) => (OLD
    ? check(`NEGATIVE CONTROL - fails on the APK from before the change: ${name}`, !ok, detail)
    : check(name, ok, detail));
function screencap(name) {
    if (!OUT) return;
    try { writeFileSync(path.join(OUT, `${OLD ? 'old-' : ''}${name}.png`), adb('exec-out', 'screencap', '-p')); } catch { /* best effort */ }
}

/** What Android says: is KeepAliveService running, and is its notification up? */
function keepAlive() {
    const svc = sh(`dumpsys activity services ${PKG}`);
    const running = /ServiceRecord\{[^}]*com\.sovereign\.app\/\.KeepAliveService[\s}]/.test(svc);
    const notes = sh('dumpsys notification --noredact');
    let shade = null;
    for (const block of notes.split(/\n\s*NotificationRecord\(/).slice(1)) {
        if (!/pkg=com\.sovereign\.app/.test(block) || !/\bid=4712\b/.test(block)) continue;
        shade = /android\.title=String \(([^)]*)\)/.exec(block)?.[1] ?? '(untitled)';
    }
    return { running, shade };
}
const isOff = (s) => !s.running && s.shade === null;
const isOn = (s) => s.running && s.shade === 'Connected';

let forwarded = false;
const browsers = [];
async function attach() {
    const pid = (await until(() => sh(`pidof ${PKG}`).trim(), 30000)) || '';
    await until(() => sh('cat /proc/net/unix').includes(`webview_devtools_remote_${pid}`), 30000);
    try { adb('forward', '--remove', `tcp:${CDP_PORT}`); } catch { /* none */ }
    adb('forward', `tcp:${CDP_PORT}`, `localabstract:webview_devtools_remote_${pid}`);
    forwarded = true;
    const b = await until(() => chromium.connectOverCDP(`http://127.0.0.1:${CDP_PORT}`), 30000, 1000);
    browsers.push(b);
    const P = await until(() => b.contexts().flatMap(c => c.pages()).find(p => p.url().startsWith('https://localhost')), 30000);
    if (!P) throw new Error('the page of the app did not appear');
    return P;
}
async function detach() {
    for (const b of browsers.splice(0)) await b.close().catch(() => {});
}

function webViewBox() {
    sh('uiautomator dump /sdcard/puca-ui.xml >/dev/null 2>&1');
    const xml = sh('cat /sdcard/puca-ui.xml');
    for (const m of xml.matchAll(/<node [^>]*class="android\.webkit\.WebView"[^>]*>/g)) {
        const b = /bounds="\[(\d+),(\d+)\]\[(\d+),(\d+)\]"/.exec(m[0]);
        if (b) return { left: +b[1], top: +b[2] };
    }
    return { left: 0, top: 0 };
}
let wv = null;
/** A real tap on the middle of the first visible element matching `selector`
 *  (and, given `text`, whose text is exactly that). */
async function realTap(page, selector, text = null) {
    const r = await page.evaluate(([sel, text]) => {
        const e = [...document.querySelectorAll(sel)].find(x => x.offsetParent !== null
            && (text === null || x.textContent.trim().toLowerCase() === text.toLowerCase()));
        if (!e) return null;
        e.scrollIntoView({ block: 'center' });
        const b = e.getBoundingClientRect();
        return { x: b.x + b.width / 2, y: b.y + b.height / 2, dpr: devicePixelRatio };
    }, [selector, text]);
    if (!r) return false;
    wv ??= webViewBox();
    sh(`input tap ${Math.round(wv.left + r.x * r.dpr)} ${Math.round(wv.top + r.y * r.dpr)}`);
    return true;
}

async function dismiss(page) {
    for (let i = 0; i < 3; i++) {
        let did = false;
        if (await page.locator('.recovery-confirm input[type="checkbox"]').count()) {
            await page.locator('.recovery-confirm input[type="checkbox"]').first().check().catch(() => {});
            await page.locator('.recovery-done-btn').first().click().catch(() => {});
            did = true;
        }
        if (await page.locator('.welcome-popup-close').count()) { await page.locator('.welcome-popup-close').first().click().catch(() => {}); did = true; }
        const later = page.getByRole('button', { name: 'Later', exact: true });
        if (await later.count()) { await later.first().click().catch(() => {}); did = true; }
        if (!did) return;
        await sleep(300);
    }
}
async function signUp(page, name) {
    await page.getByPlaceholder('Enter username').waitFor({ timeout: 90000 });
    await page.locator('.toggle-mode').click();
    await page.getByPlaceholder('Enter username').fill(name);
    await page.getByPlaceholder('Choose a password (min 8 characters)').fill(PASS);
    await page.locator('button.login-button[type="submit"]').click();
    await page.waitForURL('**/chat', { timeout: 90000 });
    await sleep(2000);
    await dismiss(page);
}
/** The stored switch, as the page will read it on its next start. */
const storedSwitch = (P) => P.evaluate(() => JSON.parse(localStorage.getItem('sovereign_settings') || '{}').mobileBackgroundDelivery);

/** Settings > Notifications > Deliver in the background, by real taps. */
async function tapBackgroundSwitch(P) {
    // On a phone the profile bar with the Settings button is in the Channels panel.
    await realTap(P, '.mobile-nav-btn', 'Channels');
    await sleep(800);
    await realTap(P, '.user-action-btn[title="Settings"]');
    await until(() => P.evaluate(() => !!document.querySelector('.settings-modal')), 8000);
    await sleep(500);
    await realTap(P, '.settings-nav-item', 'Notifications');
    await sleep(800);
    const box = 'xpath=//label[normalize-space()="Deliver in the background"]/ancestor::div[contains(@class,"settings-option")][1]//input[@type="checkbox"]';
    await P.locator(box).waitFor({ timeout: 8000 });
    const before = await P.locator(box).isChecked();
    // The checkbox by a real tap at its place on the screen.
    const r = await P.locator(box).evaluate((e) => {
        e.scrollIntoView({ block: 'center' });
        const b = e.getBoundingClientRect();
        return { x: b.x + b.width / 2, y: b.y + b.height / 2, dpr: devicePixelRatio };
    });
    wv ??= webViewBox();
    sh(`input tap ${Math.round(wv.left + r.x * r.dpr)} ${Math.round(wv.top + r.y * r.dpr)}`);
    await until(async () => (await P.locator(box).isChecked()) !== before, 5000, 150);
    const after = await P.locator(box).isChecked();
    sh('input keyevent KEYCODE_BACK');   // closes Settings
    await sleep(600);
    return { before, after };
}

try {
    step('the app, fresh');
    const attached = execFileSync(ADB, ['devices'], { encoding: 'utf8' });
    if (!attached.split('\n').some(l => l.trim().startsWith(SERIAL) && /\bdevice\b/.test(l))) throw new Error(`${SERIAL} is not attached`);
    if (APK) {
        try { adb('uninstall', PKG); } catch { /* not installed */ }
        adb('install', APK);
    }
    sh(`am force-stop ${PKG}`);
    sh(`pm clear ${PKG}`);
    sh(`pm grant ${PKG} android.permission.POST_NOTIFICATIONS`);
    // Already exempt from battery optimisation, so App.tsx's one-time "Let app
    // always run in background?" system dialog is not put over the page.
    sh(`cmd deviceidle whitelist +${PKG}`);
    sh('cmd statusbar collapse');
    const apiPort = new URL(API).port;
    adb('reverse', `tcp:${apiPort}`, `tcp:${apiPort}`);
    sh(`am start -W -n ${PKG}/.MainActivity`);
    let P = await attach();

    step('on: signing up with the defaults');
    await signUp(P, `ka_${stamp}`);
    const on = await until(() => { const s = keepAlive(); return isOn(s) ? s : null; }, 15000) || keepAlive();
    check('on: PREMISE the keep-alive service runs and says "Connected"', isOn(on), on);
    screencap('on');

    step('off: Settings > Notifications > Deliver in the background, a real tap');
    const t = await tapBackgroundSwitch(P);
    check('off: the switch went from on to off', t.before === true && t.after === false, t);
    check('off: stored off', (await storedSwitch(P)) === false);
    const off = await until(() => { const s = keepAlive(); return isOff(s) ? s : null; }, 10000) || keepAlive();
    check('off: CONTROL the service stops and its notification goes', isOff(off), off);

    // The page's memory of what it declared dies with a reload; the native
    // service does not. The page before the reload declares through the real
    // plugin what a page leaves behind when it goes: "Connected" (a page with
    // the switch on, or one whose off never reached the native side) and "In a
    // voice call" (a reload in the middle of a call: an OTA apply, a WebView
    // restart). The page after the reload has the switch off and no call.
    async function declaredByThePageBefore(page, reasons, title) {
        await page.evaluate((r) => window.Capacitor.Plugins.SovereignApp.setKeepAlive(r),
            { control: false, notify: false, geofence: false, voice: false, ...reasons });
        return await until(() => { const s = keepAlive(); return s.running && s.shade === title ? s : null; }, 10000) || keepAlive();
    }
    async function reloadAndRead() {
        await detach();
        P = await attach();
        await P.reload({ waitUntil: 'domcontentloaded' });
        // The fresh page waits a 3 s settle window before an all-off declaration
        // (api/mobileApp.ts KEEP_ALIVE_BOOT_SETTLE_MS); 12 s is ample.
        return await until(() => { const s = keepAlive(); return isOff(s) ? s : null; }, 12000) || keepAlive();
    }

    step('reload: "Connected" left by the page before, then a reload with the switch off');
    const pre = await declaredByThePageBefore(P, { notify: true }, 'Connected');
    check('reload: PREMISE the service runs and says "Connected" before the reload', pre.running && pre.shade === 'Connected', pre);
    const afterReload = await reloadAndRead();
    want('reload: the page started with the switch off stops the service and its notification', isOff(afterReload), afterReload);
    screencap('reload');

    step('call: "In a voice call" left by the page before, then a reload (the call died with it)');
    const preCall = await declaredByThePageBefore(P, { voice: true }, 'In a voice call');
    check('call: PREMISE the service runs and says "In a voice call" before the reload', preCall.running && preCall.shade === 'In a voice call', preCall);
    const afterCall = await reloadAndRead();
    want('call: the page started with no call and the switch off stops the service and its notification', isOff(afterCall), afterCall);
    screencap('call');

    step('restart: force-stop and a fresh start with the switch off');
    await declaredByThePageBefore(P, { notify: true }, 'Connected');
    await detach();
    sh(`am force-stop ${PKG}`);
    await sleep(1000);
    const killed = keepAlive();
    check('restart: CONTROL force-stop takes the service and its notification down', isOff(killed), killed);
    sh(`am start -W -n ${PKG}/.MainActivity`);
    P = await attach();
    await P.waitForURL('**/chat', { timeout: 60000 }).catch(() => {});
    await sleep(6000);
    const afterRestart = keepAlive();
    check('restart: CONTROL the fresh start with the switch off does not bring it back', isOff(afterRestart), afterRestart);
    check('restart: still stored off', (await storedSwitch(P)) === false);
    screencap('restart');

    step('back on: the switch on again by a real tap');
    await dismiss(P);
    const t2 = await tapBackgroundSwitch(P);
    check('back on: the switch went from off to on', t2.before === false && t2.after === true, t2);
    const backOn = await until(() => { const s = keepAlive(); return isOn(s) ? s : null; }, 15000) || keepAlive();
    check('back on: CONTROL the service runs and says "Connected" again', isOn(backOn), backOn);
} catch (e) {
    check('the walk ran to the end', false, e?.message || String(e));
} finally {
    await detach();
    if (forwarded) { try { adb('forward', '--remove', `tcp:${CDP_PORT}`); } catch { /* gone */ } }
}
console.log(failed ? `\n${failed} check(s) FAILED` : '\nall checks passed');
process.exit(failed ? 1 : 0);
