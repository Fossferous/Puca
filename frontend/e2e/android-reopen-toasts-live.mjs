// LIVE, on the ANDROID APP: what the screen shows when the app comes back after
// messages arrived while it was away (components/messageToastStack.ts; the
// owner's report of 2026-12-03: "when reopening the mobile app and sometimes
// sent multiple messages the screen will be filled with popups saying they
// sent a message").
//
// The phone is the REAL debug APK on a HEADLESS emulator (only an emulator-NNNN
// serial is accepted), sent away with Android's Home key (or the power key) and
// brought back with `am start` (or the power key and `wm dismiss-keyguard`).
// The sender is headless Edge (--mute-audio) on the web app, sending real
// messages through the real composer: five DMs to the phone's account and four
// in a channel the phone does not have open. What the phone's page handled and
// drew, and when, is read from a recorder put in before the app's own script
// (every frame its socket handed the page, every message card the shade drew
// and what each said, every visibility change, every message blip, which it
// silences: OscillatorNode.start is a no-op in the recorder), through the
// WebView's DevTools, DETACHED while the app is away (an attached client may
// keep the page visible). Android's own notifications are read from
// `dumpsys notification --noredact`. Screenshots go to OUT.
//
// What was measured on the APK from before the change (2026-12-03, Android 16
// emulator, the keep-alive service on, as it is by default): away on Home,
// with the screen off, or under a forced Doze, the page keeps running and
// handles each frame as it comes, hidden, so it posts one Android notification
// per conversation and draws no card; frozen by Android's freezer (`am freeze`
// of the app and its renderer, as a cached app is), what was sent meanwhile is
// handled in one go ~70 ms BEFORE the page turns visible, so also no card: a
// race a slower phone can lose. When the NETWORK holds what the server sent
// while the phone is away (Doze, a carrier NAT, TCP's retransmit backoff), it
// lands after the page is visible again: nine frames inside 60 ms, nine cards,
// four on screen at once, "<name> sent a message" four times (the report), for
// messages Android had already announced while the phone was away. This walk
// makes the network do that: the phone reaches API through a relay here (adb
// reverse of API's port lands on it) that holds what the server sends to the
// APP's socket while the phone is away and hands it over once it is back. REST
// and the native delivery socket (`?mode=delivery`) are never held.
//
//   live    POSITIVE CONTROL: the app open and in use, the burst is a card per
//           message (nine drawn, four at a time) and a blip per message.
//   home    CONTROL: Home 25 s, the burst 5 s in, nothing held: the frames are
//           handled hidden, one Android notification per conversation while
//           away, no card on the way back.
//   held    Home 25 s, the burst 5 s in, held until 1.5 s after the app is back:
//           PREMISE every frame handled visible, after the return; at most one
//           card per conversation, the DM's saying "5 new messages" and the
//           channel's "4 new messages", at most two on screen, one blip per
//           conversation (PREMISE: blips are played and counted at all).
//   late    the same, handed over 6 s after the return.
//   lock    the app in front, the power key 25 s, back with the power key: the
//           same as held.
//   after   POSITIVE CONTROL: past the 30 s settle window, the app open: a card
//           per message again.
// OLD=1: the installed APK is one from before the change (the NEGATIVE CONTROL):
// held, late and lock must FAIL on it, reported as passes of the control; the
// controls must pass on both. APK=<file> installs that APK first (uninstalled
// first; on a nearly full AVD `settings put global
// sys_storage_threshold_percentage 1` lets it install).
//
// Needs: a THROWAWAY backend + Postgres at API (loopback), the web app at APP
// built against the same API (a dist served by e2e/serve-dist.mjs, or vite with
// VITE_API_URL=API), and the debug APK of this tree, its bundle built with
// VITE_API_URL = API and PUCA_ALLOW_LOCAL_BUILD=1 and the LOCAL, uncommitted
// cleartext overlay android-share-live.mjs's header describes; `adb reverse` of
// the API port is done here (onto the relay). The emulator runs -no-window
// -no-audio; nothing here plays a sound or opens a window on the desktop.
// ~6 min.
//
// Usage: SERIAL=emulator-5554 API=http://127.0.0.1:3093 APP=http://127.0.0.1:5493 [APK=app-debug.apk] [OLD=1] [OUT=dir] [ONLY=live,held,...] node e2e/android-reopen-toasts-live.mjs
import { chromium } from '@playwright/test';
import { execFileSync } from 'node:child_process';
import { mkdirSync, writeFileSync } from 'node:fs';
import net from 'node:net';
import path from 'node:path';

const SERIAL = process.env.SERIAL || '';
const API = (process.env.API || 'http://127.0.0.1:3093').replace(/\/$/, '');
const APP = (process.env.APP || 'http://127.0.0.1:5493').replace(/\/$/, '');
const APK = process.env.APK || '';
const OLD = process.env.OLD === '1';
const OUT = process.env.OUT || '';
const ONLY = (process.env.ONLY || '').split(',').filter(Boolean);
if (!/^emulator-\d+$/.test(SERIAL)) {
    console.error('SERIAL must name an emulator (emulator-NNNN); refusing to touch any other device.');
    process.exit(2);
}
for (const u of [API, APP]) {
    if (!['127.0.0.1', 'localhost'].includes(new URL(u).hostname)) {
        console.error(`this creates accounts: API and APP must be loopback (${u})`);
        process.exit(2);
    }
}
const ADB = process.env.ADB || path.join(process.env.LOCALAPPDATA || '', 'Android', 'Sdk', 'platform-tools', 'adb.exe');
const adb = (...a) => execFileSync(ADB, ['-s', SERIAL, ...a], { encoding: 'buffer', maxBuffer: 64 * 1024 * 1024 });
const sh = (cmd) => adb('shell', cmd).toString('utf8');
const PKG = 'com.sovereign.app';
// Its own adb forward port: adb forwards are global, and other walks use theirs.
const CDP_PORT = Number(process.env.CDP_PORT || 9487);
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

const RECORDER = () => {
    if (window.__rec) return;
    window.__rec = { frames: [], cards: [], snaps: [], vis: [], blips: [] };
    const Orig = window.WebSocket;
    window.WebSocket = class extends Orig {
        constructor(...a) {
            super(...a);
            this.addEventListener('message', (e) => {
                try {
                    const m = JSON.parse(e.data);
                    if (m.type !== 'Pong') window.__rec.frames.push({ t: Date.now(), type: m.type, hidden: document.visibilityState === 'hidden' });
                } catch { /* not JSON */ }
            });
            this.addEventListener('close', (e) => window.__rec.frames.push({ t: Date.now(), type: `(close ${e.code})` }));
        }
    };
    // Every tone the page starts is counted and NOT played.
    const O = window.OscillatorNode;
    if (O) O.prototype.start = function () { window.__rec.blips.push({ t: Date.now(), hz: this.frequency?.value }); };
    const seen = new WeakSet();
    let lastSnap = '';
    const look = () => {
        const all = [...document.querySelectorAll('.message-toast')];
        const now = all.map(el => `${el.querySelector('.message-toast-title')?.textContent ?? ''}|${el.querySelector('.message-toast-body')?.textContent ?? ''}`);
        const key = now.join('\n');
        if (key !== lastSnap) { lastSnap = key; window.__rec.snaps.push({ t: Date.now(), cards: now }); }
        for (const el of all) {
            if (seen.has(el)) continue;
            seen.add(el);
            window.__rec.cards.push({ t: Date.now(), title: el.querySelector('.message-toast-title')?.textContent ?? '' });
        }
    };
    new MutationObserver(look).observe(document, { subtree: true, childList: true, characterData: true });
    document.addEventListener('visibilitychange', () => window.__rec.vis.push({ t: Date.now(), v: document.visibilityState }));
};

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
const appInFront = () => /mCurrentFocus=.*com\.sovereign\.app/.test(sh('dumpsys window | grep mCurrentFocus'));
function screencap(name) {
    if (!OUT) return;
    try { writeFileSync(path.join(OUT, `${OLD ? 'old-' : ''}${name}.png`), adb('exec-out', 'screencap', '-p')); } catch { /* best effort */ }
}
/** The app's message notifications in Android's shade (titles only). */
function osMessageNotifications() {
    const out = sh('dumpsys notification --noredact');
    const titles = [];
    for (const block of out.split(/\n\s*NotificationRecord\(/).slice(1)) {
        if (!/pkg=com\.sovereign\.app/.test(block) || !/sovereign_msg/.test(block)) continue;
        const title = /android\.title=String \(([^)]*)\)/.exec(block)?.[1];
        if (title) titles.push(title);   // not the group's empty summary
    }
    return titles;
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
const api = (page, method, p, body) => page.evaluate(async ({ API, method, p, body }) => {
    const r = await fetch(API + p, { method, headers: { authorization: `Bearer ${localStorage.getItem('auth_token')}`, ...(body ? { 'content-type': 'application/json' } : {}) }, body: body ? JSON.stringify(body) : undefined });
    if (!r.ok) throw new Error(`${method} ${p}: ${r.status}`);
    return r.json();
}, { API, method, p, body });
const myId = (page) => page.evaluate(() => JSON.parse(atob(localStorage.getItem('auth_token').split('.')[1].replace(/-/g, '+').replace(/_/g, '/'))).sub);
const COMPOSER = 'form.message-form textarea';
const rec = (P) => P.evaluate(() => ({ ...window.__rec, now: Date.now() }));
const clearRec = (P) => P.evaluate(() => { for (const k of Object.keys(window.__rec)) window.__rec[k].length = 0; });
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

// The relay (see the header). Only the page's own socket is ever held.
const apiPort = Number(new URL(API).port);
const pageConns = new Set();
let holding = false;
const relay = net.createServer((client) => {
    const upstream = net.connect(apiPort, '127.0.0.1');
    const conn = { client, held: [], page: false };
    let first = true;
    client.on('data', (d) => {
        if (first) {
            first = false;
            const head = d.toString('latin1', 0, Math.min(d.length, 400));
            conn.page = /^GET \/ws[ ?]/.test(head) && !/mode=delivery/.test(head);
            if (conn.page) pageConns.add(conn);
        }
        upstream.write(d);
    });
    upstream.on('data', (d) => { if (conn.page && holding) conn.held.push(d); else client.write(d); });
    const end = () => { pageConns.delete(conn); client.destroy(); upstream.destroy(); };
    client.on('close', end);
    upstream.on('close', () => { if (!conn.held.length) end(); });
    client.on('error', () => {});
    upstream.on('error', () => {});
});
await new Promise(r => relay.listen(0, '127.0.0.1', r));
const RELAY_PORT = relay.address().port;
/** Hand over everything held, in order, and go live again. */
function release() {
    holding = false;
    for (const c of pageConns) for (const d of c.held.splice(0)) c.client.write(d);
}

const edge = await chromium.launch({ channel: 'msedge', headless: true, args: ['--mute-audio'] });
const MESSAGE_HZ = 784;   // utils/audioFeedback.ts playMessageSound
try {
    step('the app, fresh');
    const attached = execFileSync(ADB, ['devices'], { encoding: 'utf8' });
    if (!attached.split('\n').some(l => l.trim().startsWith(SERIAL) && /\bdevice\b/.test(l))) throw new Error(`${SERIAL} is not attached`);
    if (APK) {
        try { adb('uninstall', PKG); } catch { /* not installed */ }
        adb('install', APK);
    }
    sh(`pm clear ${PKG}`);
    sh(`pm grant ${PKG} android.permission.POST_NOTIFICATIONS`);
    sh('cmd statusbar collapse');
    adb('reverse', `tcp:${apiPort}`, `tcp:${RELAY_PORT}`);
    sh(`am start -W -n ${PKG}/.MainActivity`);
    let P = await attach();
    await P.addInitScript(RECORDER);

    step('signing up on the phone, a server with #talk and #elsewhere');
    const phoneName = `phone_${stamp}`;
    await signUp(P, phoneName);
    const phoneId = await myId(P);
    const srv = await api(P, 'POST', '/servers', { name: 'Away ' + stamp.slice(-4) });
    await api(P, 'POST', `/servers/${srv.id}/channels`, { name: 'talk', channel_type: 0 });
    await api(P, 'POST', `/servers/${srv.id}/channels`, { name: 'elsewhere', channel_type: 0 });
    const inv = await api(P, 'POST', `/servers/${srv.id}/invites`, {});

    step('the sender, on a desktop');
    const senderName = `sender_${stamp}`;
    const B = await (await edge.newContext({ viewport: { width: 1280, height: 800 } })).newPage();
    await B.goto(APP + '/login', { waitUntil: 'domcontentloaded', timeout: 120000 });
    await signUp(B, senderName);
    await api(B, 'POST', `/invites/${inv.code}/join`);
    await api(B, 'POST', '/dms', { user_id: phoneId });
    await B.reload({ waitUntil: 'domcontentloaded' });
    await sleep(2500);
    await dismiss(B);
    const say = async (text) => {
        await B.locator(COMPOSER).fill(text);
        await B.locator(COMPOSER).press('Enter');
        await sleep(400);
    };
    /** Five DMs, then four in #talk: a friend writing in a burst. */
    async function burst(tag) {
        await B.locator('.server-icon.home-button').first().click();
        await sleep(800);
        await B.locator('.dm-item', { hasText: phoneName }).first().click();
        await B.locator(COMPOSER).waitFor({ timeout: 15000 });
        await sleep(500);
        for (let i = 1; i <= 5; i++) await say(`${tag} dm ${i}`);
        await B.locator(`.server-icon[data-server-id="${srv.id}"]`).first().click();
        await sleep(1000);
        await B.locator('.sidebar .channel-list .channel', { hasText: 'talk' }).first().click();
        await B.locator(COMPOSER).waitFor({ timeout: 15000 });
        await sleep(500);
        for (let i = 1; i <= 4; i++) await say(`${tag} talk ${i}`);
    }

    step('the phone into #elsewhere (#talk and the DM are not on screen)');
    await P.reload({ waitUntil: 'domcontentloaded' });
    await sleep(3500);
    await dismiss(P);
    const header = async () => (await P.locator('.chat-header').first().textContent().catch(() => '')) || '';
    const nav = async (label) => { await P.locator('.mobile-nav-btn', { hasText: label }).first().click(); await sleep(900); };
    for (let i = 0; i < 3 && !/elsewhere/.test(await header()); i++) {
        await nav('Servers');
        await P.locator(`.server-icon[data-server-id="${srv.id}"]`).first().click();
        await sleep(1200);
        await nav('Channels');
        await P.locator('.sidebar .channel-list .channel', { hasText: 'elsewhere' }).first().click();
        await until(async () => /elsewhere/.test(await header()), 4000, 200);
    }
    check('setup: the phone is in #elsewhere, recording', /elsewhere/.test(await header()) && await P.evaluate(() => !!window.__rec));

    const run = (n) => !ONLY.length || ONLY.includes(n);
    let lastReturn = 0;
    const blipsOf = (r, from) => r.blips.filter(b => b.t >= from && Math.round(b.hz) === MESSAGE_HZ).length;
    const mostAtOnce = (r, from) => Math.max(0, ...r.snaps.filter(s => s.t >= from).map(s => s.cards.length));

    /** The app open and in use: a card per message, as it always was. */
    async function open(name) {
        step(`${name}: the burst with the app open in #elsewhere`);
        await clearRec(P);
        const t0 = await P.evaluate(() => Date.now());
        await burst(name);
        await sleep(2500);
        const r = await rec(P);
        const frames = r.frames.filter(f => /DirectMessage|MessageNotification/.test(f.type));
        check(`${name}: PREMISE - nine frames, handled visible`, frames.length === 9 && frames.every(f => !f.hidden), { frames: frames.length });
        check(`${name}: POSITIVE CONTROL - a card per message (nine drawn, four at a time)`, r.cards.length === 9 && mostAtOnce(r, t0) === 4, { cards: r.cards.length, atOnce: mostAtOnce(r, t0) });
        check(`${name}: POSITIVE CONTROL - a blip per message`, blipsOf(r, t0) === 9, { blips: blipsOf(r, t0) });
        await sleep(6500);   // the cards' lifetime
    }

    /** Away, the burst while away, and back. `heldFor`: hand the held frames over that long after the return (null: hold nothing). */
    async function away(name, how, heldFor) {
        step(`${name}: ${how === 'lock' ? 'the power key' : 'Home'} 25 s, the burst 5 s in${heldFor === null ? '' : `, held until ${heldFor / 1000} s after the return`}`);
        await clearRec(P);
        await detach();
        sh(how === 'lock' ? 'input keyevent KEYCODE_SLEEP' : 'input keyevent KEYCODE_HOME');
        if (heldFor !== null) holding = true;
        const t0 = Date.now();
        await sleep(5000);
        await burst(name);
        await sleep(Math.max(0, 25000 - (Date.now() - t0)));
        check(`${name}: PREMISE - the app is not in front`, !appInFront());
        const osAway = osMessageNotifications();
        if (how === 'lock') sh('input keyevent KEYCODE_WAKEUP; wm dismiss-keyguard');
        sh(`am start -n ${PKG}/.MainActivity`);
        await until(() => appInFront(), 8000, 200);
        lastReturn = Date.now();
        if (heldFor !== null) { await sleep(heldFor); release(); }
        await sleep(700);
        screencap(`${name}-back`);
        await sleep(3000);
        P = await attach();
        const r = await rec(P);
        const back = r.vis.filter(v => v.v === 'visible').pop()?.t ?? Infinity;
        const frames = r.frames.filter(f => /DirectMessage|MessageNotification/.test(f.type));
        // The fullest the shade got after the return (the cards may have gone
        // by the time the recorder is read on a loaded machine).
        const last = r.snaps.filter(s => s.t >= back).reduce((a, s) => (s.cards.length >= a.length ? s.cards : a), []);
        const said = r.snaps.filter(s => s.t >= back).some(s => s.cards.includes(`${senderName}|5 new messages`) && s.cards.some(c => c.startsWith('4 new messages|#talk')));
        const detail = { cards: r.cards.length, atOnce: mostAtOnce(r, back), last, blips: blipsOf(r, back) };
        check(`${name}: the app is back in front, visible`, appInFront() && back !== Infinity);
        if (heldFor === null) {
            check(`${name}: CONTROL - the frames were handled while away, hidden`, frames.length === 9 && frames.every(f => f.hidden && f.t < back), { frames: frames.map(f => f.hidden) });
            check(`${name}: CONTROL - one Android notification per conversation while away`, osAway.length === 2, { osAway });
            check(`${name}: CONTROL - no card on the way back`, r.cards.length === 0, detail);
            return;
        }
        check(`${name}: PREMISE - all nine frames handled after the return, visible`, frames.length === 9 && frames.every(f => !f.hidden && f.t >= back), { frames: frames.length, afterReturnMs: frames.map(f => f.t - back) });
        check(`${name}: (Android had announced them while away: one notification per conversation)`, osAway.length === 2, { osAway });
        check(`${name}: PREMISE - the page played message blips after the return (so counting them measures something)`, blipsOf(r, back) >= 1, detail);
        want(`${name}: at most one card per conversation (two drawn), at most two on screen`, r.cards.length <= 2 && mostAtOnce(r, back) <= 2, detail);
        want(`${name}: the DM's card says "5 new messages", the channel's "4 new messages"`,
            said, detail);
        want(`${name}: one blip per conversation`, blipsOf(r, back) === 2, detail);
        await sleep(6500);
    }

    if (run('live')) await open('live');
    if (run('home')) await away('home', 'home', null);
    if (run('held')) await away('held', 'home', 1500);
    if (run('late')) await away('late', 'home', 6000);
    if (run('lock')) await away('lock', 'lock', 1500);
    if (run('after')) {
        await sleep(Math.max(0, lastReturn + 31_000 - Date.now()));   // past the settle window of the last return
        await open('after');
    }
} catch (e) {
    check('the walk ran to the end', false, String(e?.stack || e).slice(0, 800));
} finally {
    holding = false;
    await detach();
    await edge.close().catch(() => {});
    relay.close();
    for (const c of pageConns) c.client.destroy();
    if (forwarded) { try { adb('forward', '--remove', `tcp:${CDP_PORT}`); } catch { /* gone */ } }
    try { adb('reverse', '--remove', `tcp:${apiPort}`); } catch { /* gone */ }
}
console.log(`\n${failed} failure(s)`);
process.exit(failed);
