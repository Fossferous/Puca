// LIVE, on the ANDROID APP: a tap while scrolling never replies to or quotes a message by itself
// (components/touchMessageActions.ts; the owner's report of 2026-11-30: "sometimes when scrolling
// down it will "quote" the message that was scrolled on and select it as a reply - perhaps when
// the small popup ui pops up?").
//
// The phone is the REAL debug APK on a HEADLESS emulator (only an emulator-NNNN serial is
// accepted), every gesture a real one through `adb shell input` (taps, flicks), never a script's
// click. What the page did with each is read through the WebView's DevTools: a recorder in the
// page notes every pointerdown and click target, the reply banner and the message box.
//
// What was measured on the trunk before the change (0.9.872, Android 16 emulator, 360x752): the
// message's action bar was shown by `.message:hover`. A tap on a message's words near its top
// right came down (touchstart, pointerdown) on the words, the tap's hover then SHOWED the bar, and
// the click was hit-tested on it: Reply or Quote, pressed by the tap that drew the bar. After a
// flick, the hover followed the list moving under the lifted finger, drawing a bar on each
// message passing under it.
//
//   tap       a real tap where a closed bar's Reply (then Quote) would be, on six messages, after
//             a flick each time: no reply and nothing quoted; the bar opens instead (the bar is
//             what the tap shows). The press began on the words: the PREMISE, read from the page.
//   twice     two taps in one place, the second under half a second after the first, and again a
//             second apart: the first opens the bar under the finger, the second comes down on its
//             Reply and sets nothing (a deliberate press elsewhere on it is `open`, below).
//   scroll    a flick and a slow drag: no bar is drawn on any message while or after the list
//             moves, and an open bar closes when the list scrolls.
//   open      POSITIVE CONTROLS, the deliberate ways: a tap opens the bar, then a tap on its
//             Reply sets the reply; again with Quote, the words in the box; a long press opens the
//             menu and its Reply sets the reply.
// OLD=1: the installed APK is one from before the change (the NEGATIVE CONTROL): `tap` and
// `scroll` must FAIL on it, and are reported as passes of the control when they do.
// APK=<file> installs that APK first (uninstalled first).
//
// Needs: a THROWAWAY backend + Postgres at API (loopback), and the debug APK of this tree, its
// bundle built with VITE_API_URL = API and PUCA_ALLOW_LOCAL_BUILD=1 and the LOCAL, uncommitted
// cleartext overlay android-share-live.mjs's header describes; `adb reverse` of the API port is
// done here. The emulator runs -no-window -no-audio; nothing here plays a sound or opens a window
// on the desktop. ~4 min.
//
// Usage: SERIAL=emulator-5590 API=http://127.0.0.1:3091 [APK=app-debug.apk] [OLD=1] [OUT=dir] node e2e/android-reply-scroll-live.mjs
import { chromium } from '@playwright/test';
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';

const SERIAL = process.env.SERIAL || '';
const API = (process.env.API || 'http://127.0.0.1:3091').replace(/\/$/, '');
const APK = process.env.APK || '';
const OLD = process.env.OLD === '1';
const OUT = process.env.OUT || '';
if (!/^emulator-\d+$/.test(SERIAL)) {
    console.error('SERIAL must name an emulator (emulator-NNNN); refusing to touch any other device.');
    process.exit(2);
}
if (!['127.0.0.1', 'localhost'].includes(new URL(API).hostname)) {
    console.error(`this creates an account: API must be loopback (API=${API})`);
    process.exit(2);
}
const ADB = process.env.ADB || path.join(process.env.LOCALAPPDATA || '', 'Android', 'Sdk', 'platform-tools', 'adb.exe');
const adb = (...a) => execFileSync(ADB, ['-s', SERIAL, ...a], { encoding: 'buffer', maxBuffer: 64 * 1024 * 1024 });
const sh = (cmd) => adb('shell', cmd).toString('utf8');
const PKG = 'com.sovereign.app';
// Its own adb forward port: adb forwards are global, and other walks use theirs.
const CDP_PORT = Number(process.env.CDP_PORT || 9673);
const PASS = 'Password123!pw';
const stamp = Date.now().toString(36);
const sleep = (ms) => new Promise(r => setTimeout(r, ms));
async function until(fn, ms = 15000, step = 300) {
    const t0 = Date.now(); let last;
    while (Date.now() - t0 < ms) { try { last = await fn(); if (last) return last; } catch { /* retry */ } await sleep(step); }
    return last;
}
let failed = 0;
const step = (what) => console.log(`--    ${what}`);
const check = (name, ok, detail = '') => {
    console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}${detail ? '  ' + (typeof detail === 'string' ? detail : JSON.stringify(detail)) : ''}`);
    if (!ok) failed++;
    return ok;
};
/** A check the change is about: on the old APK (OLD=1) it must FAIL, and that is the control's pass. */
const bug = (name, ok, detail = '') => (OLD
    ? check(`NEGATIVE CONTROL (old APK fails it): ${name}`, !ok, detail)
    : check(name, ok, detail));
const save = (name, bytes) => { if (OUT) { fs.mkdirSync(OUT, { recursive: true }); fs.writeFileSync(path.join(OUT, name), bytes); } };
const screencap = (name) => save(name, adb('exec-out', 'screencap', '-p'));
const imeShown = () => /mInputShown=true/.test(sh('dumpsys input_method | grep mInputShown'));

function webViewBox() {
    sh('uiautomator dump /sdcard/puca-ui.xml >/dev/null 2>&1');
    const xml = sh('cat /sdcard/puca-ui.xml');
    for (const m of xml.matchAll(/<node [^>]*class="android\.webkit\.WebView"[^>]*>/g)) {
        const b = /bounds="\[(\d+),(\d+)\]\[(\d+),(\d+)\]"/.exec(m[0]);
        if (b) return { left: +b[1], top: +b[2] };
    }
    return { left: 0, top: 0 };
}

let forwarded = false;
const browsers = [];
try {
    step('a fresh app');
    const attached = execFileSync(ADB, ['devices'], { encoding: 'utf8' });
    if (!attached.split('\n').some(l => l.trim().startsWith(SERIAL) && /\bdevice\b/.test(l))) throw new Error(`${SERIAL} is not attached`);
    if (APK) {
        try { adb('uninstall', PKG); } catch { /* not installed */ }
        adb('install', APK);
    }
    const port = new URL(API).port;
    adb('reverse', `tcp:${port}`, `tcp:${port}`);
    sh(`am force-stop ${PKG}`);
    sh(`pm clear ${PKG}`);
    sh(`pm grant ${PKG} android.permission.POST_NOTIFICATIONS`);
    // Púca asks once to run in the background; answered here so no system dialog takes the touches.
    sh(`cmd deviceidle whitelist +${PKG} >/dev/null 2>&1; true`);
    sh('cmd statusbar collapse');
    sh(`am start -W -n ${PKG}/.MainActivity`);
    const pid = (await until(() => sh(`pidof ${PKG}`).trim(), 30000)) || '';
    await until(() => sh('cat /proc/net/unix').includes(`webview_devtools_remote_${pid}`), 30000);
    adb('forward', `tcp:${CDP_PORT}`, `localabstract:webview_devtools_remote_${pid}`);
    forwarded = true;
    const b = await until(() => chromium.connectOverCDP(`http://127.0.0.1:${CDP_PORT}`), 30000, 1000);
    browsers.push(b);
    const P = await until(() => b.contexts().flatMap(c => c.pages()).find(p => p.url().startsWith('https://localhost')), 30000);
    if (!P) throw new Error('the page of the app did not appear');

    step('signing up, a server, a channel and messages to scroll');
    await P.getByPlaceholder('Enter username').waitFor({ timeout: 90000 });
    await P.locator('.toggle-mode').click();
    await P.getByPlaceholder('Enter username').fill(`replyscroll_${stamp}`);
    await P.getByPlaceholder('Choose a password (min 8 characters)').fill(PASS);
    await P.locator('button.login-button[type="submit"]').click();
    await P.waitForURL('**/chat', { timeout: 90000 });
    await sleep(2500);
    for (let i = 0; i < 3; i++) {
        if (await P.locator('.recovery-confirm input[type="checkbox"]').count()) {
            await P.locator('.recovery-confirm input[type="checkbox"]').first().check().catch(() => {});
            await P.locator('.recovery-done-btn').first().click().catch(() => {});
        }
        if (await P.locator('.welcome-popup-close').count()) await P.locator('.welcome-popup-close').first().click().catch(() => {});
        await sleep(400);
    }
    const api = (method, p, body) => P.evaluate(async ({ API, method, p, body }) => {
        const r = await fetch(API + p, { method, headers: { authorization: `Bearer ${localStorage.getItem('auth_token')}`, ...(body ? { 'content-type': 'application/json' } : {}) }, body: body ? JSON.stringify(body) : undefined });
        if (!r.ok) throw new Error(`${method} ${p}: ${r.status}`);
        return r.json();
    }, { API, method, p, body });
    const srv = await api('POST', '/servers', { name: 'Scroll ' + stamp.slice(-4) });
    await P.reload({ waitUntil: 'domcontentloaded' });
    await sleep(3000);
    await P.locator('.mobile-nav-btn', { hasText: 'Servers' }).first().click();
    await sleep(700);
    await P.locator(`.server-icon[data-server-id="${srv.id}"]`).first().click();
    await sleep(1200);
    await P.locator('.mobile-nav-btn', { hasText: 'Channels' }).first().click();
    await sleep(700);
    await P.locator('.sidebar .channel-list .channel').first().click();
    await sleep(1500);
    const COMPOSER = 'form.message-form textarea';
    const rows = () => P.evaluate(() => document.querySelectorAll('.messages-container > .message').length);
    for (let i = 0; i < 30; i++) {
        const n = await rows();
        await P.locator(COMPOSER).fill(`Message ${i}: a few words so the list has rows to scroll through ${'and a few more words to wrap the line '.repeat(i % 3)}`);
        await P.locator(COMPOSER).press('Enter');
        await until(async () => (await rows()) > n, 15000, 150);
    }
    await P.evaluate(() => document.activeElement?.blur());
    await sleep(1000);
    if (imeShown()) { sh('input keyevent KEYCODE_BACK'); await sleep(1000); }

    // The recorder: what each press came down on and what it clicked, and the bars drawn.
    await P.evaluate(() => {
        const log = [];
        const what = (el) => {
            if (!(el instanceof Element)) return '';
            const btn = el.closest('button');
            return btn ? `button:${btn.title || btn.textContent.trim().slice(0, 20)}` : el.closest('.message-actions') ? 'bar' : el.closest('.message') ? 'message' : el.tagName.toLowerCase();
        };
        for (const type of ['pointerdown', 'click', 'contextmenu']) {
            document.addEventListener(type, (e) => log.push({ type, on: what(e.target), t: Math.round(performance.now()) }), true);
        }
        const bars = new Set();
        setInterval(() => {
            for (const a of document.querySelectorAll('.message-actions')) {
                if (getComputedStyle(a).display !== 'none') bars.add(a.closest('.message')?.id);
            }
        }, 25);
        window.__replyScroll = { log, bars };
    });
    const take = () => P.evaluate(() => { const r = { log: window.__replyScroll.log.splice(0), bars: [...window.__replyScroll.bars] }; window.__replyScroll.bars.clear(); return r; });
    const state = () => P.evaluate(() => ({
        replying: document.querySelector('.reply-preview-banner')?.textContent?.slice(0, 60) ?? '',
        composer: document.querySelector('form.message-form textarea')?.value.slice(0, 60) ?? '',
        shown: [...document.querySelectorAll('.message-actions')].filter(a => getComputedStyle(a).display !== 'none').map(a => a.closest('.message')?.id),
        menu: !!document.querySelector('.context-menu'),
    }));
    const wv = webViewBox();
    const dpr = await P.evaluate(() => devicePixelRatio);
    const toScreen = (p) => ({ x: Math.round(wv.left + p.x * dpr), y: Math.round(wv.top + p.y * dpr) });
    const tapAt = (p) => { const s = toScreen(p); sh(`input tap ${s.x} ${s.y}`); };
    const list = await P.evaluate(() => { const r = document.querySelector('.messages-container').getBoundingClientRect(); return { x: r.x, y: r.y, w: r.width, h: r.height }; });
    const at = (fx, fy) => toScreen({ x: list.x + list.w * fx, y: list.y + list.h * fy });
    const flick = (from, to, ms) => { const a = at(0.8, from), z = at(0.8, to); sh(`input swipe ${a.x} ${a.y} ${z.x} ${z.y} ${ms}`); };
    const neutral = async () => {
        // A press on the channel's name: closes an open bar (a press elsewhere) and moves the hover off the list.
        const h = await P.evaluate(() => { const r = document.querySelector('.chat-header h2')?.getBoundingClientRect(); return r ? { x: r.x + r.width / 2, y: r.y + r.height / 2 } : null; });
        if (h) tapAt(h);
        await sleep(500);
    };
    const reset = async () => {
        await P.evaluate(() => {
            document.querySelector('.cancel-reply-btn')?.click();
            const ta = document.querySelector('form.message-form textarea');
            if (ta?.value) {
                Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, 'value').set.call(ta, '');
                ta.dispatchEvent(new Event('input', { bubbles: true }));
            }
            document.activeElement?.blur();
        });
        // The blur takes the keyboard down by itself, a moment later; a Back with nothing up
        // would send the app away.
        await sleep(900);
        if (imeShown()) { sh('input keyevent KEYCODE_BACK'); await sleep(800); }
        if ((await state()).menu) { sh('input keyevent KEYCODE_BACK'); await sleep(600); }
        await neutral();
        await take();
    };
    // A message under a finger is :hover (on the old APK Chat.css widened a hovered row by 1.25rem
    // each side; now the open row is), so where its bar's buttons WOULD be is measured with :hover
    // forced on it through DevTools, the open class on this build, and the bar drawn for the
    // measurement, then all put back.
    const cdp = await P.context().newCDPSession(P);
    await cdp.send('DOM.enable');
    await cdp.send('CSS.enable');
    const hover = async (id, on) => {
        const { root } = await cdp.send('DOM.getDocument', { depth: 0 });
        const { nodeId } = await cdp.send('DOM.querySelector', { nodeId: root.nodeId, selector: `[id="${id}"]` });
        if (nodeId) await cdp.send('CSS.forcePseudoState', { nodeId, forcedPseudoClasses: on ? ['hover'] : [] });
    };
    /** Each message in view with its bar closed, and where its `title` button would be. */
    const wouldBe = async (title) => {
        const ids = await P.evaluate(() => {
            const sc = document.querySelector('.messages-container').getBoundingClientRect();
            return [...document.querySelectorAll('.messages-container > .message')].filter(m => {
                const r = m.getBoundingClientRect();
                return r.top > sc.top + 20 && r.top < sc.bottom - 80 && getComputedStyle(m.querySelector('.message-actions')).display === 'none';
            }).map(m => m.id);
        });
        const out = [];
        for (const id of ids.slice(0, 8)) {
            await hover(id, true);
            const spot = await P.evaluate(([id, title, opened]) => {
                const sc = document.querySelector('.messages-container').getBoundingClientRect();
                const row = document.getElementById(id);
                const bar = row.querySelector('.message-actions');
                // Drawn as this build draws it: :hover's (the old APK), or a tap's open row's.
                if (opened) row.classList.add('actions-open');
                bar.style.display = 'flex';
                const r = bar.querySelector(`.msg-action-btn[title="${title}"]`)?.getBoundingClientRect();
                bar.style.display = '';
                if (opened) row.classList.remove('actions-open');
                return r && r.top > sc.top + 20 && r.bottom < sc.bottom - 20 ? { id, x: r.x + r.width / 2, y: r.y + r.height / 2 } : null;
            }, [id, title, !OLD]);
            await hover(id, false);
            if (spot) out.push(spot);
        }
        return out;
    };

    step('premise');
    check('premise: the WebView is a touchscreen with no hover', await P.evaluate(() => matchMedia('(hover: none)').matches));

    // ── tap
    step('a tap where a closed bar\'s Reply or Quote would be');
    const results = [];
    for (let i = 0; i < 6; i++) {
        const title = i % 2 ? 'Quote' : 'Reply';
        await reset();
        // Scrolled first, as when reading: up, then part of the way back.
        flick(0.25, 0.75, 90);
        await sleep(1200);
        flick(0.7, 0.45 + (i % 3) * 0.05, 300);
        await sleep(1500);
        await neutral();
        await take();
        const spots = await wouldBe(title);
        const spot = spots[Math.min(i, spots.length - 1)];
        if (!spot) { check(`tap ${i + 1}: a message in view to tap`, false); continue; }
        tapAt(spot);
        await sleep(1200);
        const s = await state();
        const { log } = await take();
        const down = log.find(e => e.type === 'pointerdown')?.on;
        const click = log.find(e => e.type === 'click')?.on;
        results.push({ title, down, click, replying: !!s.replying, quoted: !!s.composer, open: s.shown.includes(spot.id) });
        if (i === 0) screencap(`tap-${title}.png`);
    }
    if (OLD) {
        // The report itself: a press that came down on the words, its click taken by the bar it drew.
        const drew = results.filter(r => r.down === 'message' && /^button:(Reply|Quote)$/.test(r.click ?? ''));
        check('tap: REPRODUCED on the old APK: a tap that came down on the words clicked the Reply or Quote its own hover drew', drew.length >= 1, { drew: drew.length, of: results.length });
    } else {
        check('tap: PREMISE: each tap came down on the message, not on a bar (none was drawn)', results.length === 6 && results.every(r => r.down === 'message'), results);
    }
    bug('tap: no tap set a reply or quoted a message', results.length === 6 && results.every(r => !r.replying && !r.quoted), results);
    if (!OLD) check('tap: ...and each tap opened the tapped message\'s bar instead', results.every(r => r.open), results);

    // ── twice: the bar opens where the finger is, and the next nudge there lands on it
    if (!OLD) {
        step('two taps in the same place');
        await reset();
        const spot = (await wouldBe('Reply'))[1];
        if (spot) {
            const p = toScreen(spot);
            sh(`input tap ${p.x} ${p.y}; input tap ${p.x} ${p.y}`);
            await sleep(1200);
            const s = await state();
            const downs = (await take()).log.filter(e => e.type === 'pointerdown');
            const gap = downs.length === 2 ? downs[1].t - downs[0].t : null;
            check('twice: PREMISE: the second tap came down on the Reply the first one opened, under 0.5 s later', downs[0]?.on === 'message' && downs[1]?.on === 'button:Reply' && gap !== null && gap < 500, { downs, gap });
            check('twice: ...and set no reply', !s.replying, s);
        } else check('twice: a message in view to tap', false);
        // The thumb resting a second between two nudges in the same place.
        await reset();
        const spot2 = (await wouldBe('Reply'))[1];
        if (spot2) {
            const p = toScreen(spot2);
            sh(`input tap ${p.x} ${p.y}; sleep 1; input tap ${p.x} ${p.y}`);
            await sleep(1200);
            const s = await state();
            const downs = (await take()).log.filter(e => e.type === 'pointerdown');
            const gap = downs.length === 2 ? downs[1].t - downs[0].t : null;
            check('twice: PREMISE: a second later, the same place came down on the Reply the first tap opened', downs[0]?.on === 'message' && downs[1]?.on === 'button:Reply' && gap !== null && gap >= 900 && gap < 1500, { downs, gap });
            check('twice: ...and set no reply either', !s.replying, s);
        } else check('twice: a message in view to tap (the second time)', false);
    }

    // ── scroll
    step('scrolling draws no bar');
    await reset();
    flick(0.25, 0.75, 90);
    await sleep(2000);
    flick(0.3, 0.7, 1500);
    await sleep(1500);
    flick(0.75, 0.3, 90);
    await sleep(2000);
    const scrolled = await take();
    bug('scroll: no bar was drawn while or after the list moved', scrolled.bars.length === 0, { bars: scrolled.bars.length });
    if (!OLD) {
        const words = await P.evaluate(() => {
            const sc = document.querySelector('.messages-container').getBoundingClientRect();
            for (const m of document.querySelectorAll('.messages-container > .message')) {
                const r = m.querySelector('.message-content')?.getBoundingClientRect();
                if (r && r.top > sc.top + 60 && r.bottom < sc.bottom - 60) return { id: m.id, x: r.x + 30, y: r.bottom - 8 };
            }
            return null;
        });
        tapAt(words);
        await sleep(900);
        check('scroll: CONTROL: a tap on the words opened the bar', (await state()).shown.includes(words.id));
        flick(0.3, 0.6, 400);
        await sleep(1500);
        check('scroll: ...and the list scrolling closed it', (await state()).shown.length === 0, await state());
    }

    // ── open: the deliberate ways still work (the old APK's bar was :hover's, and its hover sticks
    // where a long press or a scroll left it: not a control of anything there)
    if (!OLD) step('the deliberate ways');
    for (const title of OLD ? [] : ['Reply', 'Quote']) {
        await reset();
        const m = await P.evaluate(() => {
            const sc = document.querySelector('.messages-container').getBoundingClientRect();
            for (const m of document.querySelectorAll('.messages-container > .message')) {
                const r = m.querySelector('.message-content')?.getBoundingClientRect();
                if (r && r.top > sc.top + 60 && r.bottom < sc.bottom - 60) return { id: m.id, x: r.x + 30, y: r.bottom - 8 };
            }
            return null;
        });
        tapAt(m);
        await sleep(900);
        const s1 = await state();
        check(`open: a tap on a message's words draws its bar (${title})`, s1.shown.includes(m.id), s1);
        const btn = await P.evaluate(([id, title]) => {
            const r = document.getElementById(id)?.querySelector(`.msg-action-btn[title="${title}"]`)?.getBoundingClientRect();
            return r && r.width ? { x: r.x + r.width / 2, y: r.y + r.height / 2, hit: document.elementFromPoint(r.x + r.width / 2, r.y + r.height / 2)?.closest('button')?.title } : null;
        }, [m.id, title]);
        check(`open: its ${title} is on screen and is what a tap there hits`, btn?.hit === title, btn);
        await take();
        if (btn) tapAt(btn);
        await sleep(1200);
        const s2 = await state();
        const { log } = await take();
        check(`open: POSITIVE CONTROL: a real tap on ${title} ${title === 'Reply' ? 'sets the reply' : 'quotes it into the box'}`, title === 'Reply' ? !!s2.replying : s2.composer.startsWith('>'), { ...s2, log });
        screencap(`open-${title}.png`);
    }
    // The long-press menu's Reply, on both APKs.
    step('the long-press menu');
    await reset();
    const lp = await P.evaluate(() => {
        const sc = document.querySelector('.messages-container').getBoundingClientRect();
        for (const m of document.querySelectorAll('.messages-container > .message')) {
            const r = m.querySelector('.message-content')?.getBoundingClientRect();
            if (r && r.top > sc.top + 60 && r.bottom < sc.bottom - 200) return { x: r.x + 30, y: r.bottom - 8 };
        }
        return null;
    });
    { const s = toScreen(lp); sh(`input swipe ${s.x} ${s.y} ${s.x} ${s.y} 1100`); }
    await sleep(1200);
    const item = await P.evaluate(() => {
        const b = [...document.querySelectorAll('.context-menu .context-menu-item')].find(x => x.textContent.trim() === 'Reply');
        const r = b?.getBoundingClientRect();
        return r ? { x: r.x + r.width / 2, y: r.y + r.height / 2 } : null;
    });
    check('open: a long press opens the menu, with Reply in it', !!item);
    if (item) tapAt(item);
    await sleep(1200);
    check('open: POSITIVE CONTROL: the menu\'s Reply, tapped, sets the reply', !!(await state()).replying, await state());
    await reset();
} catch (e) {
    check('the walk ran to the end', false, String(e?.stack || e).slice(0, 600));
} finally {
    for (const b of browsers) await b.close().catch(() => {});
    if (forwarded) { try { adb('forward', '--remove', `tcp:${CDP_PORT}`); } catch { /* gone */ } }
}
console.log(`\n${failed} failure(s)`);
process.exit(failed);
