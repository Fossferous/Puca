// The remote-control stage on a phone, in a REAL browser: the shipped
// DeviceStage, its keyboard bar and its zoom maths, against a stand-in host
// (e2e/device-stage/fakeSession.ts) that plays the agent the way the field
// logs show it behaving — the viewer fit re-encoding the picture, a monitor
// switch whose frames (direct media) beat its confirmation (relay).
//
// Written for the 2026-10-07 owner report ("kb no longer seems to input",
// "zoom is jumpy when switching monitors", "selecting a text field sometimes
// shows all black"). jsdom has no compatibility mouse events, no focus
// change on a tap and no layout, so each of these is pinned here as well as in
// vitest:
//
//   1. a tap into a field that already holds the caret, the host then
//      reporting the caret moved to it, raises the keyboard AND the bar's
//      field keeps focus (the tap's own mousedown used to move it to BODY,
//      leaving the IME attached to nothing); the tap alone, the caret not
//      moving, raises nothing (since 2026-11-20, section 9);
//   2. tapping the picture while typing keeps it too — with a NEGATIVE
//      CONTROL: a desktop mouse click does take focus, so the rig can see a
//      focus loss at all;
//   3. a zoom-follow into a portrait screen of All Displays lands the same
//      desktop point in the middle, when the new screen's frames arrive
//      before the confirmation, and keeps a pinch that carried on meanwhile;
//   4. the trackpad pointer crosses with it: the first nudge after the switch
//      moves from the same desktop point;
//   5. an agent too old to send pointer shapes (2026-10-26, a laptop host on
//      0.9.844): one line says that computer runs an older Púca, inside the
//      window and clear of the toolbar, with a 44 px close button a tap
//      reaches and that presses nothing over there (CONTROL: a current agent
//      gets no line);
//   6. the monitor-hop chip (2026-11-14, "This button is too big"): on the
//      phone it PAINTS at most 36 px a side (a screenshot with it against one
//      without it), see-through, its arrow at 3:1 over a white picture, in a
//      44 px target that elementFromPoint hits to its corners, clear of the
//      mouse pad and the toolbar, on its own edge with its arrow that way, for
//      all four directions on a desk with a screen on every side; a real tap
//      switches screens and presses nothing over there (POSITIVE CONTROL: a
//      tap on the picture does). NEGATIVE CONTROL: the same chip without its
//      touch-layout class (the chip as it was, 164x44 painted) fails;
//   7. two fingers carry the view all the way into an edge, the far ones too
//      (2026-11-16: the stage stepped a pan per finger, and toward the right
//      and bottom edges it stopped short of them, so no chip came there);
//   8. as an iPhone Home Screen app (a 34 px home-indicator inset, through
//      DevTools' safe-area override, so the page's own env() reads it; a
//      Safari tab reads none, api/iosStandalone.ts) a host's refusal in the
//      feedback line is drawn clear of the down arrow's 44 px target, and so
//      it is with no inset and while paused (clear of the paused banner and of
//      the arrow lifted over it too) (2026-11-16: the line sat a fixed 96 px
//      off the bottom and covered 35 px of the target; with no inset, 1 px);
//      the line moved ONTO the arrow does not move it (POSITIVE CONTROL: a
//      control the placement counts, in that place, does);
//   9. (2026-11-20, "a lot of clicks seem to needlessly bring the keyboard up
//      and change zoom") in touch mode with real touches, "the keyboard came
//      up" read as the bar mounted with its field the activeElement (what
//      raises the IME in the Android WebView): a tap on a button beside a
//      focused text box, on its line, left or right of it, and taps on and
//      beside the line a Chromium window's hidden caret was left on (msaa,
//      0 px wide) raise no keyboard and no zoom; nor a tap on the desktop, a
//      window's title bar (its caret appearing on another line), a long
//      press on a button on a caret's line, or a pinch over the text box;
//      closed with its button, the keyboard stays closed for taps that move
//      the caret along the line it was closed on, 6 s later; while typing,
//      a tap on a button a second after the caret last moved and a focused
//      button reported by its box ('field') move no picture. CONTROLS: a tap
//      that moves the caret to it raises the keyboard and zooms; Chromium's
//      caret shown again in place (the box taking the focus back) raises it;
//      a text box taking the focus after a close raises it, on the line it
//      was closed on; after a close, a tap straight into another text box
//      (its caret on another line, no gap before it: review of the branch)
//      raises it; the text caret moving out of view moves the picture;
//      closed over an OLDER host's Chromium caret (no `rev`), whose hide that
//      agent never sends on a screen this wide, the address bar tapped again
//      6 s later raises it (CONTROL: the same from a current host, rev 2,
//      stays closed). ONLY=taps runs just this.
//  10. (2026-12-03, RuneLite: "whenever using the mouse to click ... it often
//      brings up the keyboard for no reason. also the keyboard text following
//      is flaky") the Android app's soft keyboard played in the page
//      (FAKE_ANDROID_IME: the native keyboard tier through a SovereignApp
//      plugin header, Android's Back, and Chromium's tap rule: a tap with a
//      text field focused shows the keyboard): (a) after the keyboard bar's
//      keyboard is put away with Back, three taps on the picture and a press
//      on the mouse pad's L raise no keyboard, leave the bar's field
//      unfocused and each reaches the PC (CONTROL: typing, a tap on the
//      picture keeps the keyboard up on the field); (b) CONTROL: Tap to type
//      raises it again on purpose; (c) a WebView RESIZED for the keyboard (Android 14 and older) follows
//      the caret into view; (d) a host that answers there is no caret
//      (RuneLite, a Java window) keeps the picture covering the stage, the
//      zoom the person chose and typing reaching the PC, with no jump onto the
//      pointer; (e) there, the trackpad's pointer walked off the view is still
//      followed. NEGATIVE CONTROLS with OLD_STAGE_DIST=<a harness built before
//      the change>: the old stage raises the keyboard on a tap after Back
//      (10a) and does not follow the caret in a resized WebView (10c).
//      ONLY=ime runs just this.
//
// Section 10's tap rule was checked on a real Chrome 152 with Gboard on a
// headless Android emulator (API 36) on 2026-12-03: with a text field focused
// and the keyboard put away with Back, a tap on content whose pointerdown is
// cancelled (as the stage's are) keeps the field focused and brings the
// keyboard back (a plain tap moves focus to BODY and does not; a cancelled
// touchstart makes no tap at all). The harness itself there: the old stage
// raised the keyboard on the first tap after Back in 3 runs of 4, the new one
// in none of 3, every tap reaching the PC.
//
// The black stage needs the Android IME's own report (the native keyboard
// tier), which a desktop browser could not produce before section 10's
// stand-in; it is pinned in vitest
// (deviceStageZoomFollowSwitch.test.tsx) and was reproduced and verified on a
// headless Android emulator by loading this same harness into a debug APK
// (copy e2e-artifacts/device-stage-dist over dist/, `npx cap copy android`,
// `gradlew assembleDebug`, then drive the WebView over its devtools socket).
//
// Usage: node e2e/device-stage-real-browser.mjs [outdir]
// Builds the harness itself (vite.stageharness.config.ts); no server needed.
// OLD_STAGE_DIST=<dir> adds section 10's negative controls against a harness
// built (vite.stageharness.config.ts) from a tree before the 2026-12-03 change.
// CPU_THROTTLE=<n> runs every page n times slower (DevTools' CPU throttling):
// a busy machine, or a slow phone, on a quiet one. Every check must pass at 6.
import { chromium } from '@playwright/test';
import { execFileSync } from 'node:child_process';
import http from 'node:http';
import { readFile, mkdir } from 'node:fs/promises';
import { extname, join, normalize } from 'node:path';
import { fileURLToPath } from 'node:url';

const here = fileURLToPath(new URL('..', import.meta.url));
const outdir = process.argv[2] || join(here, 'e2e-artifacts', 'device-stage-shots');
await mkdir(outdir, { recursive: true });
execFileSync(process.execPath, [join(here, 'node_modules', 'vite', 'bin', 'vite.js'), 'build', '--config', 'vite.stageharness.config.ts', '--logLevel', 'error'], { cwd: here, stdio: 'inherit' });
const ROOT = join(here, 'e2e-artifacts', 'device-stage-dist');

const TYPES = { '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css', '.wasm': 'application/wasm', '.json': 'application/json' };
/** A harness build served on loopback. */
const serveDir = async root => {
    const srv = http.createServer(async (req, res) => {
        const rel = normalize(decodeURIComponent((req.url || '/').split('?')[0])).replace(/^([/\\])+/, '');
        if (rel.includes('..')) { res.writeHead(403); return res.end(); }
        for (const c of [join(root, rel), join(root, 'index.html')]) {
            try {
                const b = await readFile(c);
                res.writeHead(200, { 'content-type': TYPES[extname(c)] || 'application/octet-stream' });
                return res.end(b);
            } catch { /* next */ }
        }
        res.writeHead(404); res.end();
    });
    await new Promise(r => srv.listen(0, '127.0.0.1', r));
    return { srv, base: `http://127.0.0.1:${srv.address().port}/` };
};
const { srv: server, base } = await serveDir(ROOT);
// OLD_STAGE_DIST: a harness built from a tree BEFORE the 2026-12-03 change
// (section 10's negative control). Built by hand, not here.
const old = process.env.OLD_STAGE_DIST ? await serveDir(process.env.OLD_STAGE_DIST) : null;

let fail = 0;
const ck = (n, ok, detail) => { console.log(`${ok ? 'PASS' : 'FAIL'}  ${n}${detail !== undefined ? '  — ' + detail : ''}`); if (!ok) fail++; };

const browser = await chromium.launch({ channel: 'msedge', headless: true, args: ['--mute-audio'] });

/** Every method of the app's SovereignApp plugin (api/mobileApp.ts), for the
 *  plugin header below: a method missing from a header is "not implemented",
 *  and the first such refusal turns the whole plugin off for the page. */
const SOVEREIGN_APP_METHODS = [
    'batteryStatus', 'clearNotifications', 'consumeLaunchNav', 'disableWake', 'enterPip', 'exitPip',
    'heifToJpeg', 'keyboardState', 'notesOwnsDueReminders', 'notificationStatus', 'notify', 'openAppSettings',
    'openBluetoothSettings', 'openNotificationSettings', 'pipSupported', 'readClipboard', 'reportShortcutUsed',
    'requestIgnoreBatteryOptimizations', 'requestNotificationPermission', 'setBackIntercept',
    'setConversationShortcuts', 'setKeepAlive', 'setNativeDelivery', 'setPushAccount', 'showKeyboard',
    'syncPushGates', 'wakeToken', 'removeListener',
];
/**
 * THE ANDROID APP'S SOFT KEYBOARD, played in the page (section 10). Edge on
 * Windows has no IME to raise and no Android plugin, so this stands in for
 * both, before any page script runs:
 *
 *  - the app's native plugin as Capacitor 8 reaches it: a custom platform
 *    named 'android' and a plugin header for SovereignApp, whose calls go to
 *    `Capacitor.nativePromise` / `nativeCallback` (createCapacitor keeps
 *    them), so keyboardInset.ts reads the keyboard from the NATIVE tier, the
 *    measured one, exactly as on a phone (SovereignAppPlugin.java's
 *    `keyboard` event: visible, topPx, viewHeightPx);
 *  - the keyboard itself: `showKeyboard` raises it over a focused text field
 *    (showSoftInput), `__ime.back()` is Android's Back taking it down with
 *    the field left focused, and focus leaving every text field hides it;
 *  - CHROMIUM'S TAP RULE, the root cause of the owner's report: after a tap,
 *    with a text field focused, Chromium on Android shows the keyboard
 *    whether or not it was put away (WebFrameWidgetImpl::DidHandleGestureEvent
 *    -> ShowVirtualKeyboard for every kGestureTap; ImeAdapterImpl.updateState
 *    shows it "even when text input type hasn't changed"). Played as: a
 *    touchend, then (once the page has handled it) a focused text field means
 *    the keyboard comes up.
 *
 * `__ime.emit(reading)` sends a reading of the test's own (the resized
 * WebView's second dispatch). `__ime.shows` counts raises, `__ime.log` says
 * by what ('tap' or 'native').
 */
function FAKE_ANDROID_IME(methods) {
    const listeners = new Map();
    let nextId = 1;
    const VIEW = 2532;          // the WebView's height in raw px; only ratios matter
    const ime = window.__ime = { visible: false, shows: 0, log: [], cover: 0.42 };
    const reading = () => ({ visible: ime.visible, topPx: ime.visible ? Math.round(VIEW * (1 - ime.cover)) : VIEW, viewHeightPx: VIEW });
    const send = r => { for (const l of listeners.values()) if (l.event === 'keyboard') l.cb(r); };
    const editable = el => !!el && (el.tagName === 'TEXTAREA' || el.isContentEditable
        || (el.tagName === 'INPUT' && !['button', 'checkbox', 'radio', 'range', 'submit', 'reset', 'file'].includes(el.type)));
    ime.show = why => {
        if (ime.visible || !editable(document.activeElement)) return;
        ime.visible = true; ime.shows++; ime.log.push(why); send(reading());
    };
    ime.back = () => { if (!ime.visible) return; ime.visible = false; send(reading()); };
    ime.emit = r => send(r);
    addEventListener('touchend', () => setTimeout(() => ime.show('tap'), 0), true);
    addEventListener('focusout', () => setTimeout(() => {
        if (ime.visible && !editable(document.activeElement)) { ime.visible = false; send(reading()); }
    }, 0), true);
    window.CapacitorCustomPlatform = { name: 'android', plugins: {} };
    window.Capacitor = {
        PluginHeaders: [{
            name: 'SovereignApp',
            methods: [...methods.map(name => ({ name, rtype: 'promise' })), { name: 'addListener', rtype: 'callback' }],
        }],
        nativePromise: async (plugin, method, opts) => {
            if (plugin !== 'SovereignApp') throw new Error(`${plugin} is not in this stand-in`);
            if (method === 'keyboardState') return reading();
            if (method === 'showKeyboard') { ime.show('native'); return {}; }
            if (method === 'removeListener') { listeners.delete(opts?.callbackId); return {}; }
            return {};
        },
        nativeCallback: (plugin, method, opts, cb) => {
            const id = String(nextId++);
            if (plugin === 'SovereignApp' && method === 'addListener') listeners.set(id, { event: opts?.eventName, cb });
            return id;
        },
    };
}

/** `knobs`: the stand-in host's knobs from its very first hand-over (an
 *  agent too old to send shapes, say) — fakeSession.ts reads them at load.
 *  `monitors`: another desk for the stand-in host (fakeSession.ts's
 *  MONITORS); `storage`: the stage's remembered settings, set before load;
 *  `viewport`: another phone shape (a phone turned sideways, say);
 *  `insetBottom`: an iPhone's home-indicator inset, in CSS px, as the page's
 *  own env(safe-area-inset-bottom) reads it (DevTools' safe-area override;
 *  Windows reports 0 there otherwise). */
async function open(knobs = null, { monitors = null, storage = null, viewport = { width: 390, height: 844 }, insetBottom = 0, at = base, native = false } = {}) {
    const ctx = await browser.newContext({ viewport, deviceScaleFactor: 3, isMobile: true, hasTouch: true });
    const page = await ctx.newPage();
    page.on('pageerror', e => { fail++; console.log('[pageerror]', String(e).slice(0, 300)); });
    if (native) await page.addInitScript(FAKE_ANDROID_IME, SOVEREIGN_APP_METHODS);
    if (knobs) await page.addInitScript(k => { window.__stageKnobsInit = k; }, knobs);
    if (monitors) await page.addInitScript(m => { window.__stageMonitorsInit = m; }, monitors);
    if (storage) await page.addInitScript(s => { for (const [k, v] of Object.entries(s)) localStorage.setItem(k, v); }, storage);
    const cdp = await ctx.newCDPSession(page);
    if (Number(process.env.CPU_THROTTLE) > 1) await cdp.send('Emulation.setCPUThrottlingRate', { rate: Number(process.env.CPU_THROTTLE) });
    if (insetBottom) await cdp.send('Emulation.setSafeAreaInsetsOverride', { insets: { bottom: insetBottom, bottomMax: insetBottom } });
    await page.goto(at);
    await page.waitForSelector('.device-stage-surface', { timeout: 15000 });
    await page.waitForFunction(() => (window.__stage.video()?.vw ?? 0) > 0, null, { timeout: 10000 });
    // Past the first fit (the stage reports its size; the host re-encodes).
    await page.waitForTimeout(1500);
    const touch = (type, pts) => cdp.send('Input.dispatchTouchEvent', {
        type, touchPoints: pts.map((p, i) => ({ x: p.x, y: p.y, id: p.id ?? i, radiusX: 4, radiusY: 4, force: 1 })),
    });
    const tap = async p => { await touch('touchStart', [p]); await page.waitForTimeout(40); await touch('touchEnd', []); };
    const drag = async (a, b, steps = 6) => {
        await touch('touchStart', [a]);
        for (let i = 1; i <= steps; i++) { await touch('touchMove', [{ x: a.x + (b.x - a.x) * i / steps, y: a.y + (b.y - a.y) * i / steps }]); await page.waitForTimeout(16); }
        await touch('touchEnd', []);
    };
    const pinch = async (c, d0, d1, steps = 16) => {
        for (let i = 0; i <= steps; i++) {
            const d = d0 + (d1 - d0) * i / steps;
            await touch(i === 0 ? 'touchStart' : 'touchMove', [{ x: c.x - d / 2, y: c.y, id: 0 }, { x: c.x + d / 2, y: c.y, id: 1 }]);
            await page.waitForTimeout(16);
        }
        await touch('touchEnd', []);
    };
    /** Two fingers moving together: a pan (a pinch with no change of spread). */
    const pan2 = async (c, dx, dy, steps = 12) => {
        for (let i = 0; i <= steps; i++) {
            const x = c.x + dx * i / steps, y = c.y + dy * i / steps;
            await touch(i === 0 ? 'touchStart' : 'touchMove', [{ x: x - 30, y, id: 0 }, { x: x + 30, y, id: 1 }]);
            await page.waitForTimeout(16);
        }
        await touch('touchEnd', []);
    };
    const focused = () => page.evaluate(() => document.activeElement?.className || document.activeElement?.tagName);
    return { ctx, page, cdp, tap, drag, pinch, pan2, focused };
}

/** The stage's "<PC> runs an older Púca" line, measured where it is drawn. */
const olderBanner = page => page.evaluate(() => {
    const el = document.querySelector('.device-stage-older-host');
    if (!el) return null;
    const r = el.getBoundingClientRect();
    const span = el.querySelector('span');
    const btn = el.querySelector('button');
    const b = btn?.getBoundingClientRect();
    const hit = b ? document.elementFromPoint(b.left + b.width / 2, b.top + b.height / 2) : null;
    const bar = document.querySelector('.device-stage-mobile-toolbar, .mobile-toolbar')?.getBoundingClientRect() ?? null;
    return {
        text: span?.textContent ?? '',
        top: r.top, bottom: r.bottom, left: r.left, right: r.right, width: r.width,
        W: document.documentElement.clientWidth, H: document.documentElement.clientHeight,
        clipped: !!span && (span.scrollWidth > span.clientWidth + 1 || span.scrollHeight > span.clientHeight + 1),
        btn: b ? { x: b.left + b.width / 2, y: b.top + b.height / 2, w: b.width, h: b.height } : null,
        btnHit: !!btn && !!hit && (hit === btn || btn.contains(hit)),
        barTop: bar ? bar.top : null,
    };
});

/** The desktop point under the middle of the stage, from what is on screen,
 *  and `surface`, the capture whose PICTURE is on the stage (255 = All
 *  Displays), read from that picture's own shape. Not from the host's
 *  `capturing`: that flips at the commit, a frame or more before the new
 *  capture's first frame reaches the video element, and in that window the
 *  composite's fractions were read as Display 2's (2026-11-16: a `before`
 *  775 desktop px out, which the zoom-follow check reported as the stage
 *  landing 533 px off; the stage had landed right). Two screens of one shape
 *  cannot be told apart, so a picture that fits the capture the host is
 *  producing is that capture's; `surface` is null (and the point unknown)
 *  for a picture that fits nothing the host could be showing. `w` is that
 *  surface's width in desktop px. */
const centreDesktop = page => page.evaluate(() => {
    const S = window.__stage;
    const t = S.transform();
    const v = document.querySelector('video.device-stage-video');
    const s = Math.min(v.offsetWidth / v.videoWidth, v.offsetHeight / v.videoHeight);
    const dw = v.videoWidth * s, dh = v.videoHeight * s;
    const ox = (v.offsetWidth - dw) / 2, oy = (v.offsetHeight - dh) / 2;
    const fx = ((v.offsetWidth / 2 - t.x) / t.scale - ox) / dw;
    const fy = ((v.offsetHeight / 2 - t.y) / t.scale - oy) / dh;
    const M = S.MONITORS;
    const rectOf = id => {
        if (id !== 255) { const m = M.find(x => x.id === id); return { l: m.left, t: m.top, w: m.width, h: m.height }; }
        const l = Math.min(...M.map(m => m.left)), tp = Math.min(...M.map(m => m.top));
        return { l, t: tp, w: Math.max(...M.map(m => m.left + m.width)) - l, h: Math.max(...M.map(m => m.top + m.height)) - tp };
    };
    // The stage's own tolerance for "this picture is that capture's"
    // (deviceZoomFollow.ts, SWITCH_ASPECT_MATCH).
    const fits = id => { const r = rectOf(id); return Math.abs((v.videoWidth / v.videoHeight) / (r.w / r.h) - 1) <= 0.03; };
    const fitting = [255, ...M.map(m => m.id)].filter(fits);
    const surface = fits(S.state.capturing) ? S.state.capturing : fitting.length === 1 ? fitting[0] : null;
    if (surface === null) return { x: null, y: null, scale: t.scale, surface, w: null };
    const r = rectOf(surface);
    return { x: r.l + fx * r.w, y: r.t + fy * r.h, scale: t.scale, surface, w: r.w };
});
/** Until the host has confirmed `monitor` and the stage shows that screen's
 *  picture at its native size, which is what the host's viewer fit re-encodes
 *  it to at any zoom the follow lands on (the first frames after a switch
 *  keep the old step). Then a second more, so what is read after it is where
 *  the view STAYS: anything that would move it again (the follow's 120 ms
 *  level trigger, a late correction, the stage taking the confirmation and
 *  the resize) has had its turn. Resolves whether the condition came (true)
 *  or not (false) within 8 s. */
const confirmedAndRefitted = (page, monitor) => page.waitForFunction(m => {
    const S = window.__stage, v = S.video(), mon = S.MONITORS.find(x => x.id === m);
    return S.state.activeMonitor === m && v.vw === mon.width && v.vh === mon.height;
}, monitor, { timeout: 8000 })
    .then(() => page.waitForTimeout(1000))
    .then(() => true, () => false);
/** Client point of a desktop point on the composite picture. */
const clientOnComposite = (page, dx, dy) => page.evaluate(({ dx, dy }) => {
    const M = window.__stage.MONITORS;
    const l = Math.min(...M.map(m => m.left)), t = Math.min(...M.map(m => m.top));
    const W = Math.max(...M.map(m => m.left + m.width)) - l, H = Math.max(...M.map(m => m.top + m.height)) - t;
    const v = document.querySelector('video.device-stage-video');
    const r = v.getBoundingClientRect();
    const s = Math.min(r.width / v.videoWidth, r.height / v.videoHeight);
    const dw = v.videoWidth * s, dh = v.videoHeight * s;
    return { x: r.left + (r.width - dw) / 2 + dw * (dx - l) / W, y: r.top + (r.height - dh) / 2 + dh * (dy - t) / H };
}, { dx, dy });

// ---- 9: a tap that is not into a text box raises no keyboard and moves no zoom
//
// The owner's report of 2026-11-20, in the Android app controlling a PC: "a lot
// of clicks seem to needlessly bring the keyboard up and change zoom" (what
// zooms is the PC's picture). No emulator here, so "the keyboard came up" is
// measured as what raises it in the Android WebView: the keyboard bar mounted
// AND its field the page's activeElement. "The zoom changed" is the stage's
// own transform. Touch mode, so a tap aims where the finger is, and one screen
// (the main display, 2560x1440), so a caret's fractions are of it. The
// stand-in host reports carets in the shapes puca-input's sampler sends: a
// text box's caret (src win32 or msaa, 1 px wide), and the hidden caret a
// Chromium window (Chrome, Edge, any Electron app) leaves on the line of the
// last text box it typed into (src msaa, 0 px wide: Chromium's
// AXSystemCaretWin::Hide zeroes the width and keeps the place, and an agent
// before this change reports it as a caret).
const ONLY = (process.env.ONLY || '').split(',').filter(Boolean);
async function tapsStage() {
    const o = await open(null, { storage: { 'device-stage-mouse-mode': 'touch' } });
    await o.page.evaluate(() => window.__stage.setActive(0));
    await o.page.waitForFunction(() => {
        const v = window.__stage.video();
        return !!v && v.vw > 0 && Math.abs(v.vw / v.vh - 16 / 9) < 0.01;
    }, null, { timeout: 8000 });
    await o.page.waitForTimeout(800);
    return o;
}
/** Client point of a desktop point on the main display, as drawn now (the
 *  video's box carries the stage's zoom). */
const clientOnMain = (page, dx, dy) => page.evaluate(({ dx, dy }) => {
    const v = document.querySelector('video.device-stage-video');
    const r = v.getBoundingClientRect();
    const s = Math.min(r.width / v.videoWidth, r.height / v.videoHeight);
    const dw = v.videoWidth * s, dh = v.videoHeight * s;
    return { x: r.left + (r.width - dw) / 2 + dw * dx / 2560, y: r.top + (r.height - dh) / 2 + dh * dy / 1440 };
}, { dx, dy });
/** The host reports a caret at a desktop point of the main display: a text
 *  box's (a 22 px line, 1 px wide) unless `extra` says otherwise. */
const caretOnMain = (page, dx, dy, extra = {}) => page.evaluate(({ dx, dy, extra }) => window.__stage.pushCaret({
    vis: true, x: dx / 2560, y: dy / 1440, w: 1 / 2560, h: 22 / 1440, src: 'win32', mon: 0, ...extra,
}), { dx, dy, extra });
const kbState = page => page.evaluate(() => ({
    bar: !!document.querySelector('.device-stage-keyboard-overlay'),
    focused: !!document.activeElement?.classList?.contains('device-stage-keyboard-capture'),
    t: window.__stage.transform(),
}));
const kbUp = s => s.bar && s.focused;
const sameView = (a, b) => Math.abs(a.scale - b.scale) < 1e-6 && Math.abs(a.x - b.x) < 0.5 && Math.abs(a.y - b.y) < 0.5;
const fmt = s => `bar ${s.bar}, focus ${s.focused}, x${s.t.scale.toFixed(2)} (${s.t.x.toFixed(1)}, ${s.t.y.toFixed(1)})`;
const kbButton = page => page.evaluate(() => document.querySelector('button[title="Keyboard"]').getBoundingClientRect())
    .then(r => ({ x: r.left + r.width / 2, y: r.top + r.height / 2 }));

// ---- 10: the soft keyboard after Back, and the caret camera in a resized WebView
//
// The owner's report of 2026-12-03, controlling the PC from the Android app in
// mouse mode while playing RuneLite: "whenever using the mouse to click on
// runelite via mobile it often brings up the keyboard for no reason. also the
// keyboard text following is flaky". The host reported no caret at all for
// the session (RuneLite is Java with no Access Bridge), so the raises were not
// the stage's (section 9): they were Chromium's own, the keyboard bar's field
// still focused after Back had put the keyboard away (FAKE_ANDROID_IME says
// how Chromium raises it). And the phone resizes the WebView for the keyboard
// (its stage went from 2251 to 984 device px tall), which the caret camera
// read as "no keyboard" (deviceZoomFollow.ts, caretBandFrom).
//
// Played with the Android app's native keyboard tier and Chromium's tap rule
// in the page (FAKE_ANDROID_IME), trackpad mode with the mouse pad, real
// touches. With OLD_STAGE_DIST set (a harness built before the change) the
// same walk runs against it as the NEGATIVE CONTROL: its 10a and 10c must
// fail, and are counted as passes when they do.
async function imeStage(at, { storage = {} } = {}) {
    const o = await open(null, {
        at, native: true,
        storage: { 'device-stage-mouse-mode': 'trackpad', 'device-stage-virtual-mouse': 'on', ...storage },
    });
    await o.page.evaluate(() => window.__stage.setActive(0));
    await o.page.waitForFunction(() => {
        const v = window.__stage.video();
        return !!v && v.vw > 0 && Math.abs(v.vw / v.vh - 16 / 9) < 0.01;
    }, null, { timeout: 8000 });
    await o.page.waitForTimeout(800);
    return o;
}
const imeState = page => page.evaluate(() => ({
    ime: window.__ime.visible,
    shows: window.__ime.shows,
    by: window.__ime.log.join(','),
    bar: !!document.querySelector('.device-stage-keyboard-overlay'),
    focused: !!document.activeElement?.classList?.contains('device-stage-keyboard-capture'),
    t: window.__stage.transform(),
}));
const fmtIme = s => `keyboard ${s.ime ? 'UP' : 'down'} (raised ${s.shows}x: ${s.by || 'never'}), bar ${s.bar}, field focused ${s.focused}, x${s.t.scale.toFixed(2)}`;
/** How much of the stage the picture covers, 0..1 (0: a black stage). */
const pictureCover = page => page.evaluate(() => {
    const v = document.querySelector('video.device-stage-video');
    const s = document.querySelector('.device-stage-surface').getBoundingClientRect();
    const r = v.getBoundingClientRect();
    const k = Math.min(r.width / v.videoWidth, r.height / v.videoHeight);
    const pw = v.videoWidth * k, ph = v.videoHeight * k;
    const pl = r.left + (r.width - pw) / 2, pt = r.top + (r.height - ph) / 2;
    const w = Math.max(0, Math.min(s.right, pl + pw) - Math.max(s.left, pl));
    const h = Math.max(0, Math.min(s.bottom, pt + ph) - Math.max(s.top, pt));
    return w * h / (s.width * s.height);
});
/** The host reports a text box's caret at a desktop point of the main
 *  display: does the view move for it, zoomed in, with the caret on the
 *  stage? */
async function followsCaret(page, dx, dy) {
    const t0 = (await imeState(page)).t;
    await caretOnMain(page, dx, dy);
    await page.waitForTimeout(900);
    const t1 = (await imeState(page)).t;
    const at = await clientOnMain(page, dx, dy);
    const on = await page.evaluate(p => {
        const r = document.querySelector('.device-stage-surface').getBoundingClientRect();
        return p.x >= r.left && p.x <= r.right && p.y >= r.top && p.y <= r.bottom;
    }, at);
    return {
        ok: !sameView(t0, t1) && t1.scale > 1.2 && on,
        detail: `caret (${dx}, ${dy}): x${t0.scale.toFixed(2)} -> x${t1.scale.toFixed(2)}, ${sameView(t0, t1) ? 'the view did not move' : 'moved'}, the caret ${on ? 'on' : 'OFF'} the stage`,
    };
}
const surfaceMiddle = page => page.evaluate(() => {
    const r = document.querySelector('.device-stage-surface').getBoundingClientRect();
    return { x: r.left + r.width / 2, y: r.top + r.height / 2 };
});

/** 10a-10b: Back, then clicks on the picture and the mouse pad. Returns the
 *  verdict of the check the old stage must fail. */
async function afterBack(at, label) {
    const o = await imeStage(at);
    const { page, tap } = o;
    await tap(await kbButton(page));
    await page.waitForTimeout(600);
    let s = await imeState(page);
    ck(`10a${label}: precondition: the keyboard button raised the keyboard over the bar's field`, s.ime && s.bar && s.focused, fmtIme(s));
    // CONTROL (the reason the field is kept focused): typing, a click on the
    // picture keeps the keyboard up and the field focused.
    await tap(await surfaceMiddle(page));
    await page.waitForTimeout(700);
    s = await imeState(page);
    ck(`10a${label}: CONTROL: typing, a click on the picture keeps the keyboard up on the bar's field`, s.ime && s.focused, fmtIme(s));
    await page.evaluate(() => window.__ime.back());
    await page.waitForTimeout(700);
    s = await imeState(page);
    ck(`10a${label}: precondition: Back put the keyboard away and left the bar up`, !s.ime && s.bar, fmtIme(s));
    const shows = s.shows;
    await page.evaluate(() => { window.__stage.inputs.length = 0; });
    // RuneLite: clicks on the game, three on the picture and one on the pad.
    const mid = await surfaceMiddle(page);
    for (const d of [-60, 0, 60]) {
        await tap({ x: mid.x + d, y: mid.y + d / 2 });
        await page.waitForTimeout(700);
    }
    const L = await page.evaluate(() => {
        const r = document.querySelector('.vm-cluster-buttons button[aria-label="Left mouse button"]')?.getBoundingClientRect();
        return r ? { x: r.left + r.width / 2, y: r.top + r.height / 2 } : null;
    });
    if (L) { await tap(L); await page.waitForTimeout(700); }
    s = await imeState(page);
    const sent = await page.evaluate(() => window.__stage.inputs.filter(e => e.t === 'down' || e.t === 'up').length);
    ck(`10a${label}: precondition: the clicks reached the PC (presses and releases)`, sent >= 6 && !!L, `${sent} presses/releases, pad ${L ? 'found' : 'missing'}`);
    const kept = !s.ime && s.shows === shows && !s.focused;
    const detail = fmtIme(s);
    // CONTROL: "Tap to type" brings it back on purpose.
    const tt = await page.evaluate(() => {
        const r = document.querySelector('.keyboard-btn-type')?.getBoundingClientRect();
        return r ? { x: r.left + r.width / 2, y: r.top + r.height / 2 } : null;
    });
    if (tt) await tap(tt);
    await page.waitForTimeout(600);
    const back = await imeState(page);
    ck(`10b${label}: CONTROL: "Tap to type" raises the keyboard on the bar's field again`, back.ime && back.focused, fmtIme(back));
    await page.screenshot({ path: join(outdir, `phone-ime-after-back${label ? '-old' : ''}.png`) });
    await o.ctx.close();
    return { kept, detail };
}

/** 10c-10d: the resized WebView. The keyboard up, the window 354 px shorter
 *  for it (the dispatch order of Android 14 and older: the inset against the
 *  tall view first, then the re-layout and a second inset at its bottom). */
async function resized(at, label, { zoomFirst = false, answerNoCaret = false } = {}) {
    const o = await imeStage(at);
    const { page, tap, pinch, drag } = o;
    if (answerNoCaret) await page.evaluate(() => window.__stage.pushCaret({ vis: false, mon: 0, rev: 2 }));
    if (zoomFirst) {
        // Into the bottom of the picture, where a game's chat line lives.
        const r = await page.evaluate(() => {
            const v = document.querySelector('video.device-stage-video').getBoundingClientRect();
            return { x: v.left + v.width / 2, y: v.top + v.height / 2 + 60 };
        });
        await pinch(r, 60, 300);
        await page.waitForTimeout(500);
    }
    const before = (await imeState(page)).t;
    // The WebView shortened as the keyboard comes up, in the same moment (the
    // stand-in's own raise reports a keyboard laid over the page; the reading
    // the resized WebView sends follows it at once).
    await page.setViewportSize({ width: 390, height: 844 - 354 });
    await tap(await kbButton(page));
    await page.evaluate(() => window.__ime.emit({ visible: true, topPx: 1470, viewHeightPx: 1470 }));
    await page.waitForTimeout(1300);
    const o2 = { o, page, tap, drag, before };
    return o2;
}

if (ONLY.length === 0 || ONLY.includes('ime')) {
    const now = await afterBack(base, '');
    ck('10a: after Back, clicks on the picture and the pad bring no keyboard back, and the bar\'s field holds no focus', now.kept, now.detail);

    // 10c: the caret camera follows a text box's caret in the resized WebView.
    {
        const { o, page } = await resized(base, '');
        let s = await imeState(page);
        ck('10c: precondition: the keyboard is up and the window is shorter for it', s.ime && s.bar
            && await page.evaluate(() => window.innerHeight) === 490, `${fmtIme(s)}, window ${await page.evaluate(() => window.innerHeight)}`);
        const first = await followsCaret(page, 1700, 1000);
        ck('10c: a text box\'s caret: the camera zooms to it and shows it', first.ok, first.detail);
        const far = await followsCaret(page, 300, 200);
        ck('10c: the caret moving far: the view goes with it and shows it', far.ok, far.detail);
        ck('10c: the picture still covers the stage', await pictureCover(page) > 0.99, String(await pictureCover(page)));
        await page.screenshot({ path: join(outdir, 'phone-ime-resized-follow.png') });
        await o.ctx.close();
    }
    // 10d: RuneLite in the resized WebView: the host answers there is no
    // caret. Zoomed in first: the picture stays on the stage, and neither
    // waiting nor typing moves the view to the pointer.
    {
        const { o, page, before, drag } = await resized(base, '', { zoomFirst: true, answerNoCaret: true });
        ck('10d: precondition: zoomed in before the keyboard', before.scale > 1.5, JSON.stringify(before));
        let cover = await pictureCover(page);
        ck('10d: the picture still covers the stage (no black)', cover > 0.99, String(cover));
        const held = (await imeState(page)).t;
        ck('10d: the keyboard coming up keeps the person\'s zoom (no placement on the pointer)', Math.abs(held.scale - before.scale) < 1e-6, `x${before.scale.toFixed(2)} -> x${held.scale.toFixed(2)}`);
        await page.waitForTimeout(1200);
        await page.keyboard.type('hi');
        await page.waitForTimeout(800);
        const s = await imeState(page);
        const typed = await page.evaluate(() => window.__stage.inputs.some(e => e.t === 'text' || e.t === 'key'));
        ck('10d: precondition: the typing reached the PC', typed, typed ? 'sent' : 'nothing sent');
        ck('10d: waiting and typing leave the view where the person put it (no jump to the pointer)', sameView(s.t, held), `${JSON.stringify(held)} -> ${JSON.stringify(s.t)}`);
        cover = await pictureCover(page);
        ck('10d: …and the picture still covers the stage', cover > 0.99, String(cover));
        // 10e: with no caret to place the camera stands nobody down: the
        // trackpad's pointer walked off the view is followed, as without the
        // keyboard (follow-the-cursor, on by default).
        const t0 = (await imeState(page)).t;
        const mid = await surfaceMiddle(page);
        for (let i = 0; i < 3; i++) {
            await drag({ x: mid.x + 120, y: mid.y }, { x: mid.x - 150, y: mid.y }, 10);
            await page.waitForTimeout(400);
        }
        const t1 = (await imeState(page)).t;
        ck('10e: the trackpad pointer walked off the view is followed (the view pans after it)', t1.x > t0.x + 5, `x ${t0.x.toFixed(1)} -> ${t1.x.toFixed(1)}`);
        cover = await pictureCover(page);
        ck('10e: …and the picture still covers the stage', cover > 0.99, String(cover));
        await o.ctx.close();
    }

    if (old) {
        const was = await afterBack(old.base, ' (OLD)');
        ck('10a: NEGATIVE CONTROL: the stage before the change brings the keyboard back on those clicks', !was.kept, was.detail);
        const { o, page } = await resized(old.base, ' (OLD)');
        const a = await followsCaret(page, 1700, 1000);
        const b = await followsCaret(page, 300, 200);
        ck('10c: NEGATIVE CONTROL: the stage before the change does not follow the caret in the resized WebView', !a.ok || !b.ok, `${a.detail}; ${b.detail}`);
        await o.ctx.close();
    } else {
        console.log('SKIP  10: NEGATIVE CONTROL (set OLD_STAGE_DIST to a harness built before 2026-12-03)');
    }
    if (ONLY.length && !ONLY.includes('taps')) {
        await browser.close();
        server.close();
        old?.srv.close();
        console.log(fail === 0 ? '\nALL PASS' : `\n${fail} FAILED`);
        process.exit(fail === 0 ? 0 : 1);
    }
}

if (ONLY.length === 0 || ONLY.includes('taps')) {
    // 9a: a tap BESIDE a focused text box, on its line: a Back button to the
    // left of a browser's address bar, a Send or emoji button to the right of
    // a chat's message box. The caret does not move, the host says nothing.
    {
        const { ctx, page, tap } = await tapsStage();
        await caretOnMain(page, 400, 1059);           // the text box on the PC has the focus
        await page.waitForTimeout(300);
        for (const [where, dx] of [['to the left of', 40], ['to the right of', 1000]]) {
            await tap(await clientOnMain(page, dx, 1070));
            await page.waitForTimeout(600);
            const s = await kbState(page);
            ck(`9a: a tap on a button ${where} a focused text box, on its line, raises no keyboard`, !kbUp(s) && !s.bar, fmt(s));
            ck('9a: …and leaves the zoom alone', s.t.scale === 1, fmt(s));
        }
        // CONTROL (the rig sees a raise at all): the next tap goes INTO the
        // text and the host reports the caret moved to it.
        await tap(await clientOnMain(page, 640, 1070));
        await page.waitForTimeout(150);
        await caretOnMain(page, 640, 1059);
        await page.waitForTimeout(700);
        const s = await kbState(page);
        ck('9a: CONTROL: a tap into the text, the caret moving to it, raises the keyboard with its field focused', kbUp(s), fmt(s));
        await ctx.close();
    }
    // 9b: Chromium's HIDDEN caret from an OLDER host (an agent before
    // 2026-11-20: no `rev`): the address bar was typed into, then a page took
    // the focus. The caret object stays on the address bar's line, 0 px wide,
    // for as long as that window is in front. Every frame here is one that
    // agent really sends on this 2560 px wide screen: it sends only what moved
    // by more than 1/2000 of the surface, so the hidden shape arrives only as
    // the FIRST frame (tracking starting while it is hidden), and the 1 px
    // width change of a hide or a show in place never arrives at all.
    {
        const OLD = { src: 'msaa', rev: null };
        const { ctx, page, tap } = await tapsStage();
        await caretOnMain(page, 400, 1059, { ...OLD, w: 0 });
        await page.waitForTimeout(300);
        for (const [where, dx] of [['beside', 1000], ['on', 600]]) {
            await tap(await clientOnMain(page, dx, 1070));
            await page.waitForTimeout(600);
            const s = await kbState(page);
            ck(`9b: a tap ${where} the line a Chromium window's hidden caret was left on raises no keyboard`, !s.bar, fmt(s));
        }
        // CONTROL: the tap INTO that box gives it the focus back, and Chromium
        // shows the caret at the end of its text, further along that line:
        // that is a text box taking the focus because of the tap.
        await tap(await clientOnMain(page, 600, 1070));
        await page.waitForTimeout(150);
        await caretOnMain(page, 640, 1059, OLD);
        await page.waitForTimeout(700);
        let s = await kbState(page);
        ck('9b: CONTROL: the same box taking the focus back (its caret shown at the end of its text) raises the keyboard', kbUp(s), fmt(s));
        // Closed, then the page takes the focus: Chromium hides its caret and
        // this host sends nothing. A text box tapped on the page later is a
        // caret that MOVED from one still believed in. Before review the close
        // held that for good, and every Chromium text box after it.
        await tap(await kbButton(page));
        await page.waitForTimeout(600);
        s = await kbState(page);
        ck('9b: precondition: the keyboard button closed it', !s.bar, fmt(s));
        await tap(await clientOnMain(page, 1800, 700));     // the page; nothing is sent
        await page.waitForTimeout(5600);
        await tap(await clientOnMain(page, 300, 1070));     // the address bar again, on its line
        await page.waitForTimeout(150);
        await caretOnMain(page, 300, 1059, OLD);
        await page.waitForTimeout(800);
        s = await kbState(page);
        ck('9b: closed over an older host\'s Chromium caret, whose hide never came: the address bar tapped again 6 s later raises the keyboard', kbUp(s), fmt(s));
        await ctx.close();
    }
    // 9b CONTROL: the same close and the same taps from a CURRENT host (rev
    // 2), whose hide would have come: a caret that moved along the line it
    // was closed on with no hide before it stays closed, as 9d's do.
    {
        const NEW = { src: 'msaa', rev: 2 };
        const { ctx, page, tap } = await tapsStage();
        await page.evaluate(() => window.__stage.pushCaret({ vis: false, mon: 0, rev: 2 }));
        await tap(await clientOnMain(page, 600, 1070));
        await page.waitForTimeout(150);
        await caretOnMain(page, 640, 1059, NEW);
        await page.waitForTimeout(700);
        let s = await kbState(page);
        ck('9b: precondition (current host): a tap into the address bar raised the keyboard', kbUp(s), fmt(s));
        await tap(await kbButton(page));
        await page.waitForTimeout(600);
        await page.waitForTimeout(5600);
        await tap(await clientOnMain(page, 300, 1070));
        await page.waitForTimeout(150);
        await caretOnMain(page, 300, 1059, NEW);
        await page.waitForTimeout(800);
        s = await kbState(page);
        ck('9b: CONTROL: a current host\'s caret moving along the line 6 s after the close leaves it closed', !s.bar, fmt(s));
        await ctx.close();
    }
    // 9c: what is not a tap into a text box at all: the desktop, a window's
    // title bar (its editor comes forward, the caret appears on another
    // line), a long press on a button on the caret's line, a pinch over the
    // text box.
    {
        const { ctx, page, tap, pinch, cdp } = await tapsStage();
        await page.evaluate(() => window.__stage.pushCaret({ vis: false, mon: 0 }));
        await page.waitForTimeout(200);
        await tap(await clientOnMain(page, 1800, 700));
        await page.waitForTimeout(600);
        let s = await kbState(page);
        ck('9c: a tap on the desktop raises no keyboard', !s.bar, fmt(s));
        await tap(await clientOnMain(page, 1200, 30));     // a title bar
        await page.waitForTimeout(150);
        await caretOnMain(page, 300, 500);                  // its editor's caret, far below
        await page.waitForTimeout(700);
        s = await kbState(page);
        ck('9c: a tap on a window\'s title bar (its caret appearing on another line) raises no keyboard', !s.bar, fmt(s));
        const b = await clientOnMain(page, 900, 505);       // a button on that caret's line
        await cdp.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [{ x: b.x, y: b.y, id: 0, radiusX: 4, radiusY: 4, force: 1 }] });
        await page.waitForTimeout(800);
        await cdp.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
        await page.waitForTimeout(600);
        s = await kbState(page);
        ck('9c: a long press on a button on that caret\'s line raises no keyboard', !s.bar, fmt(s));
        await pinch(await clientOnMain(page, 300, 511), 60, 160);
        await page.waitForTimeout(150);
        await caretOnMain(page, 360, 500);
        await page.waitForTimeout(700);
        s = await kbState(page);
        ck('9c: a pinch over the text box (its caret moving meanwhile) raises no keyboard', !s.bar, fmt(s));
        await ctx.close();
    }
    // 9d: closing the keyboard STICKS on its line: taps that move the caret
    // along the line it was closed over (past the old 5 s stand-down) leave
    // it closed; a text box taking the focus brings it back, and so does a
    // tap straight into another text box, its caret on another line with no
    // gap before it (review of the branch: held on every line, the keyboard
    // never came up by itself again until it was opened by hand).
    {
        const { ctx, page, tap } = await tapsStage();
        await page.evaluate(() => window.__stage.pushCaret({ vis: false, mon: 0 }));
        await tap(await clientOnMain(page, 600, 1070));
        await page.waitForTimeout(150);
        await caretOnMain(page, 600, 1059);
        await page.waitForTimeout(800);
        let s = await kbState(page);
        ck('9d: precondition: a tap into a text box raised the keyboard and zoomed to its caret', kbUp(s) && s.t.scale > 1, fmt(s));
        await tap(await kbButton(page));                    // the user closes it
        await page.waitForTimeout(600);
        s = await kbState(page);
        ck('9d: precondition: the keyboard button closed it and the view came back', !s.bar && s.t.scale === 1, fmt(s));
        await page.waitForTimeout(5600);
        await tap(await clientOnMain(page, 760, 1070));     // the same box, further along
        await page.waitForTimeout(150);
        await caretOnMain(page, 760, 1059);
        await page.waitForTimeout(800);
        s = await kbState(page);
        ck('9d: closed, then the same text box tapped again 6 s later: the keyboard stays closed', !s.bar, fmt(s));
        ck('9d: …and the zoom stays where it was', s.t.scale === 1, fmt(s));
        await tap(await clientOnMain(page, 300, 1070));     // back along that line
        await page.waitForTimeout(150);
        await caretOnMain(page, 300, 1059);
        await page.waitForTimeout(800);
        s = await kbState(page);
        ck('9d: …and so it does further back along that line', !s.bar && s.t.scale === 1, fmt(s));
        // The focus leaves the text (a button: the host reports no caret),
        // then a tap into a text box gives one the focus: on the same line,
        // so the gap alone is what opens it.
        await tap(await clientOnMain(page, 1800, 700));
        await page.evaluate(() => window.__stage.pushCaret({ vis: false, mon: 0 }));
        await page.waitForTimeout(300);
        await tap(await clientOnMain(page, 450, 1070));
        await page.waitForTimeout(150);
        await caretOnMain(page, 450, 1059);
        await page.waitForTimeout(800);
        s = await kbState(page);
        ck('9d: CONTROL: a text box taking the focus raises it again', kbUp(s), fmt(s));
        // Closed again, then a tap straight into another text box: the caret
        // moves to its line with nothing in between (a form's next field).
        await tap(await kbButton(page));
        await page.waitForTimeout(600);
        s = await kbState(page);
        ck('9d: precondition: closed again', !s.bar && s.t.scale === 1, fmt(s));
        await tap(await clientOnMain(page, 900, 300));
        await page.waitForTimeout(150);
        await caretOnMain(page, 900, 289);
        await page.waitForTimeout(800);
        s = await kbState(page);
        ck('9d: after a close, a tap straight into another text box (another line, no gap) raises the keyboard', kbUp(s), fmt(s));
        await ctx.close();
    }
    // 9e: while typing, the zoom moves for the text box's caret and for
    // nothing else: not for a tap on a button a second after the caret last
    // moved (the agent reports only on change), not for a focused button the
    // host describes by its box ('field').
    {
        const { ctx, page, tap } = await tapsStage();
        await page.evaluate(() => window.__stage.pushCaret({ vis: false, mon: 0 }));
        await tap(await clientOnMain(page, 600, 1070));
        await page.waitForTimeout(150);
        await caretOnMain(page, 600, 1059);
        await page.waitForTimeout(1400);                    // the caret sits still, the host says nothing more
        const typing = await kbState(page);
        ck('9e: precondition: typing into a text box, the view zoomed to its caret', kbUp(typing) && typing.t.scale > 1, fmt(typing));
        const band = await page.evaluate(() => {
            const bar = document.querySelector('.device-stage-keyboard-overlay').getBoundingClientRect();
            return { top: bar.bottom, bottom: window.innerHeight * 0.58 };
        });
        await tap({ x: 330, y: band.top + (band.bottom - band.top) * 0.3 });   // a button somewhere in view
        await page.waitForTimeout(700);
        let s = await kbState(page);
        ck('9e: a tap on a button while typing does not move or zoom the picture', sameView(s.t, typing.t), `${fmt(typing)} -> ${fmt(s)}`);
        await page.waitForTimeout(1700);                    // past the press's window
        await caretOnMain(page, 1700, 200, { src: 'field', w: 160 / 2560, h: 40 / 1440 });
        await page.waitForTimeout(700);
        s = await kbState(page);
        ck('9e: a focused button reported by its box does not move or zoom the picture', sameView(s.t, typing.t), `${fmt(typing)} -> ${fmt(s)}`);
        // CONTROL: the text box's caret moving off the view (typing onto a
        // new line far away) does move it.
        await caretOnMain(page, 2200, 200);
        await page.waitForTimeout(700);
        s = await kbState(page);
        ck('9e: CONTROL: the text caret moving out of view moves the picture to it', !sameView(s.t, typing.t), `${fmt(typing)} -> ${fmt(s)}`);
        // Typing on, a tap into another text box (the caret moving there):
        // the keyboard stays up with its field focused.
        const other = await page.evaluate(() => {
            const bar = document.querySelector('.device-stage-keyboard-overlay').getBoundingClientRect();
            return { x: 120, y: bar.bottom + (window.innerHeight * 0.58 - bar.bottom) * 0.7 };
        });
        const aimed = await page.evaluate(({ x, y }) => {
            const v = document.querySelector('video.device-stage-video');
            const r = v.getBoundingClientRect();
            const sc = Math.min(r.width / v.videoWidth, r.height / v.videoHeight);
            const dw = v.videoWidth * sc, dh = v.videoHeight * sc;
            return { dx: (x - r.left - (r.width - dw) / 2) / dw * 2560, dy: (y - r.top - (r.height - dh) / 2) / dh * 1440 };
        }, other);
        await tap(other);
        await page.waitForTimeout(150);
        await caretOnMain(page, aimed.dx, aimed.dy - 11);
        await page.waitForTimeout(800);
        s = await kbState(page);
        ck('9e: typing, a tap into another text box keeps the keyboard up with its field focused', kbUp(s), fmt(s));
        await ctx.close();
    }
    if (ONLY.length) {
        await browser.close();
        server.close();
        old?.srv.close();
        console.log(fail === 0 ? '\nALL PASS' : `\n${fail} FAILED`);
        process.exit(fail === 0 ? 0 : 1);
    }
}

// ---- 1 + 2: the keyboard keeps its field ------------------------------------
{
    const { ctx, page, tap, focused } = await open();
    // The PC's focused field already holds the caret where the pointer is.
    await page.evaluate(() => window.__stage.pushCaret({ vis: true, x: 0.5, y: 0.497, w: 0.0002, h: 0.007, src: 'msaa', mon: 255 }));
    await page.waitForTimeout(200);
    await tap({ x: 200, y: 600 });
    await page.waitForTimeout(400);
    // EXPECTATION CHANGED 2026-11-20: this tap alone used to raise the bar,
    // decided from the known caret ("near"), and so did a tap on any button
    // on that caret's line (section 9). The host's word is the caret moving.
    const early = await page.evaluate(() => !!document.querySelector('.device-stage-keyboard-overlay'));
    ck('the tap alone, the caret not moving, raises nothing (it may have been a button beside the field)', !early);
    // The tap put the caret where it landed, a few characters along.
    await page.evaluate(() => window.__stage.pushCaret({ vis: true, x: 0.502, y: 0.497, w: 0.0002, h: 0.007, src: 'msaa', mon: 255 }));
    await page.waitForTimeout(400);
    const panel = await page.evaluate(() => !!document.querySelector('.device-stage-keyboard-overlay'));
    ck('a tap into the field holding the caret (the caret moving to it) raises the keyboard bar', panel);
    ck('…and its field HAS focus after the tap (the IME types into it)', await focused() === 'device-stage-keyboard-capture', await focused());
    await page.screenshot({ path: `${outdir}/01-keyboard-raised.png` });

    await tap({ x: 200, y: 500 });
    await page.waitForTimeout(300);
    ck('tapping the picture while typing keeps the field focused', await focused() === 'device-stage-keyboard-capture', await focused());
    // (No "and typing arrives" check here: CDP's insertText reaches the last
    // focused editable even from BODY, so it would pass against the bug. A
    // real IME does not — on the emulator, Gboard fell back to raw key events
    // with the field unfocused. Focus is the property.)

    // NEGATIVE CONTROL: the rig can see focus leave the field.
    await page.mouse.click(200, 500);
    await page.waitForTimeout(200);
    ck('NEGATIVE CONTROL: a desktop mouse click on the picture does take focus', await focused() !== 'device-stage-keyboard-capture', await focused());
    await ctx.close();
}

// ---- 3: zoom-follow into a portrait screen ----------------------------------
{
    const { ctx, page, pinch } = await open();
    // A slow confirmation, as over a busy relay: the new screen's picture is
    // on the stage well before the host says so.
    await page.evaluate(() => { window.__stage.knobs.commitMs = 150; window.__stage.knobs.confirmMs = 800; });
    // The middle of the screen, so the landing is not pulled by the pan
    // clamp at an edge (the off-centre case is vitest's).
    const c = await clientOnComposite(page, 2560 + 720, -700 + 1280);
    await pinch(c, 60, 360);
    // The trigger fires 120 ms after the pinch rests; sample until the new
    // screen's picture is on the stage, give the stage two animation frames
    // to react to it (NOT the same frame: the view follows a render after the
    // picture), and look — while the confirmation is still in flight. Each
    // sample reads the picture and the view in ONE step: `before` is the view
    // over the composite's picture as long as that picture is on the stage.
    let before = null;
    let onNew = null;
    for (const until = Date.now() + 5000; !onNew && Date.now() < until;) {
        const now = await centreDesktop(page);
        if (now.surface === 255) before = now;
        else if (now.surface === 1) {
            await page.evaluate(() => new Promise(r => requestAnimationFrame(() => requestAnimationFrame(r))));
            onNew = { active: await page.evaluate(() => window.__stage.state.activeMonitor), centre: await centreDesktop(page) };
        }
        await page.waitForTimeout(5);
    }
    ck('precondition: the view over All Displays was read before the switch', !!before);
    ck('precondition: zooming over Display 2 followed it', !!onNew && onNew.centre.surface === 1);
    // Where the landing SHOULD put the middle: the point that was there,
    // pulled in only as far as the pan clamp needs to keep Display 2 filling
    // the stage (there is nothing beyond its edge in the single-screen view).
    const expected = c => {
        const halfW = (390 / c.scale / 2) / 390 * 1440;
        const halfH = (799 / c.scale / 2) / (390 * 2560 / 1440) * 2560;
        const cl = (v, lo, hi) => Math.max(lo, Math.min(hi, v));
        return { x: cl(before.x, 2560 + halfW, 4000 - halfW), y: cl(before.y, -700 + halfH, 1860 - halfH) };
    };
    if (before && onNew?.centre.surface === 1) {
        const e = expected(onNew.centre);
        const d = Math.hypot(onNew.centre.x - e.x, onNew.centre.y - e.y);
        ck('precondition: the confirmation has not arrived yet', onNew.active !== 1, String(onNew.active));
        ck('the new screen is framed in place as soon as its picture arrives, not when the confirmation does',
            d < 20, `${Math.round(d)} desktop px off`);
    }
    ck('precondition: the host confirmed Display 2 and re-fitted its picture', await confirmedAndRefitted(page, 1));
    const settled = await centreDesktop(page);
    if (before && settled.surface === 1) {
        const e2 = expected(settled);
        const d2 = Math.hypot(settled.x - e2.x, settled.y - e2.y);
        ck('…and stays there once confirmed and re-fitted', d2 < 20, `${Math.round(d2)} desktop px off`);
    } else ck('…and stays there once confirmed and re-fitted', false, `the picture on the stage is ${settled.surface ?? 'no capture'}'s`);
    await page.screenshot({ path: `${outdir}/02-followed-display-2.png` });
    await ctx.close();
}

// ---- 3b: a pinch that carries on across the switch ---------------------------
{
    const { ctx, page, pinch } = await open();
    // A slow host: it switches only once the fingers have carried on. Held by
    // the stand-in until the second pinch is over, not timed: a 700 ms commit
    // raced the pinch's own speed, and on a busy machine the picture landed
    // before the pinch ended, so `before` was read on Display 2 as if it were
    // the composite (2026-11-16, "magnification ratio 3.78": 5440 / 1440).
    await page.evaluate(() => { window.__stage.knobs.holdSwitch = true; window.__stage.knobs.confirmMs = 300; });
    const c = await clientOnComposite(page, 2560 + 720, -700 + 900);
    await pinch(c, 60, 360);
    // The follow has asked (the trigger fires 120 ms after the pinch rests).
    await page.waitForFunction(() => window.__stage.monitorRequests.length > 0, null, { timeout: 5000 }).catch(() => {});
    const asked = await page.evaluate(() => window.__stage.monitorRequests.length);
    await pinch(c, 100, 260);                             // and the zoom goes on
    const before = await centreDesktop(page);
    // Released inside the 3.5 s the stage waits for a switch it asked for
    // (beginMonitorSwitch's deadline): past it, the landing would be the
    // late-confirmation path, not the one this is about.
    const heldFor = await page.evaluate(() => { const S = window.__stage; S.releaseSwitch(); return S.now() - S.monitorRequests[0].at; });
    const landed = await confirmedAndRefitted(page, 1);
    const after = await centreDesktop(page);
    ck('precondition: the follow asked before the second pinch', asked === 1, String(asked));
    ck('precondition: the host switched inside the 3.5 s the stage waits for it', heldFor < 3500, `released ${heldFor} ms after the request`);
    ck('precondition: the second pinch ended over All Displays, and the follow then landed on Display 2',
        before.surface === 255 && landed && after.surface === 1, `before on ${before.surface}, after on ${after.surface}, landed ${landed}`);
    // One desktop pixel's size on screen, before and after (the picture is
    // 390 css wide in both).
    const px = st => st.scale * 390 / st.w;
    const ratio = px(after) / px(before);
    ck('a pinch that carried on while the host switched is kept, not undone', ratio > 0.85 && ratio < 1.15,
        `magnification ratio ${ratio.toFixed(2)}`);
    await ctx.close();
}

// ---- 4: the trackpad pointer crosses with the switch -------------------------
{
    const { ctx, page, pinch, drag } = await open();
    // The pointer starts the session in the middle of the composite: desktop
    // (1280, 576), on the main display 40% of the way down it.
    const c = await clientOnComposite(page, 1280, 720);
    await pinch(c, 60, 400);
    await page.waitForTimeout(1500);
    const followed = await page.evaluate(() => window.__stage.state.activeMonitor);
    ck('precondition: the main display was followed', followed === 0, String(followed));
    const n = await page.evaluate(() => window.__stage.inputs.length);
    await drag({ x: 200, y: 400 }, { x: 203, y: 400 }, 3);
    await page.waitForTimeout(200);
    const moves = await page.evaluate(n => window.__stage.inputs.slice(n).filter(e => e.t === 'move'), n);
    const last = moves[moves.length - 1];
    ck('the first nudge after the switch moves from the same desktop point', !!last && Math.abs(last.y - 576 / 1440) < 0.01,
        last ? `y=${last.y.toFixed(3)} (0.400 = same row; 0.500 = the stale fraction)` : 'no move');
    await ctx.close();
}

// ---- 4b: …and when the PC's pointer is on ANOTHER screen ---------------------
{
    const { ctx, page, pinch, drag } = await open();
    // The pointer is on the main display (the middle of the composite); the
    // zoom goes deep into the right-hand part of Display 2. The pointer has no
    // place on Display 2: clamped onto its far edge it sat out of view, and the
    // first nudge flew the camera there (the review measured 778 desktop px).
    const c = await clientOnComposite(page, 2560 + 1150, -700 + 1000);
    await pinch(c, 40, 400);
    await page.waitForTimeout(1500);
    const followed = await page.evaluate(() => window.__stage.state.activeMonitor);
    ck('precondition: Display 2 was followed', followed === 1, String(followed));
    const before = await centreDesktop(page);
    const n = await page.evaluate(() => window.__stage.inputs.length);
    await drag({ x: 200, y: 400 }, { x: 203, y: 400 }, 3);
    await page.waitForTimeout(300);
    const after = await centreDesktop(page);
    const moved = Math.hypot(after.x - before.x, after.y - before.y);
    ck('a pointer from another screen does not fly the camera on the first nudge', moved < 60,
        `the view moved ${Math.round(moved)} desktop px`);
    const moves = await page.evaluate(n => window.__stage.inputs.slice(n).filter(e => e.t === 'move'), n);
    const last = moves[moves.length - 1];
    ck('…it is put where the user is looking', !!last && Math.abs(2560 + last.x * 1440 - before.x) < 150,
        last ? `pointer at desktop x=${Math.round(2560 + last.x * 1440)}, view centre x=${Math.round(before.x)}` : 'no move');
    await ctx.close();
}

// THE PAUSED BANNER'S RESUME, on the phone (it had no way to resume before
// 2026-10-23). A hardware keyboard's Ctrl+Alt+Home pauses; Resume must be a
// 44 px target inside the window that a tap reaches, with its word inside it
// and beside its icon — under the coarse pointer's flex rule the text squeezed
// the button until the icon stacked above the word and the word ran out past
// the button's edge. The tap resumes and presses nothing on the remote machine.
{
    const { ctx, page } = await open();
    await page.keyboard.down('Control'); await page.keyboard.down('Alt');
    await page.keyboard.press('Home');
    await page.keyboard.up('Alt'); await page.keyboard.up('Control');
    await page.waitForTimeout(200);
    const r = await page.evaluate(() => {
        const b = document.querySelector('.device-stage-paused button');
        if (!b) return null;
        const rect = b.getBoundingClientRect();
        const hit = document.elementFromPoint(rect.left + rect.width / 2, rect.top + rect.height / 2);
        const icon = b.querySelector('svg')?.getBoundingClientRect();
        const word = [...b.childNodes].find(n => n.nodeType === Node.TEXT_NODE && n.textContent.trim());
        const range = document.createRange();
        if (word) range.selectNodeContents(word);
        const wr = word ? range.getBoundingClientRect() : null;
        return {
            w: Math.round(rect.width), h: Math.round(rect.height), left: rect.left, right: rect.right, bottom: rect.bottom,
            hit: !!hit && !!hit.closest('.device-stage-paused button'),
            wordInside: !!wr && wr.left >= rect.left - 0.5 && wr.right <= rect.right + 0.5,
            besideIcon: !!wr && !!icon && Math.abs((icon.top + icon.bottom) / 2 - (wr.top + wr.bottom) / 2) < 6,
        };
    });
    ck('a hardware keyboard\'s Ctrl+Alt+Home pauses the phone stage, with a Resume', !!r);
    if (r) {
        ck('Resume is a 44 px target inside the window, and what a tap hits',
            r.w >= 44 && r.h >= 44 && r.left >= 0 && r.right <= 390 && r.bottom <= 844 && r.hit, `${r.w}x${r.h}`);
        ck('…its word inside it, beside its icon (not stacked, not spilling out)', r.wordInside && r.besideIcon,
            `word inside ${r.wordInside}, beside the icon ${r.besideIcon}`);
        await page.screenshot({ path: join(outdir, 'phone-paused-resume.png') });
        const b = await page.locator('.device-stage-paused button').boundingBox();
        await page.evaluate(() => { window.__stage.inputs.length = 0; });
        await page.touchscreen.tap(b.x + b.width / 2, b.y + b.height / 2);
        await page.waitForTimeout(300);
        const pressed = await page.evaluate(() => window.__stage.inputs.filter(e => e.t === 'down' || e.t === 'tap').length);
        ck('a tap on Resume resumes, and presses nothing over there',
            !(await page.locator('.device-stage-paused').count()) && pressed === 0, `${pressed} presses`);
    }
    await ctx.close();
}

// ---- 5: the other computer runs an older Púca --------------------------------
// The phone's trackpad takes the pointer; an agent from before 0.9.847 hands
// it over and never says its shape. One line at the top says so: inside the
// 390 px window, unclipped, clear of the toolbar, its close button a 44 px
// target that a tap reaches — and the tap presses nothing over there.
// CONTROL first: a current agent says its shape, and there is no line.
{
    const { ctx, page } = await open();
    await page.waitForTimeout(3_500);
    ck('CONTROL: a current agent gets no "older Púca" line on the phone', (await olderBanner(page)) === null);
    await ctx.close();
}
{
    const { ctx, page } = await open({ sendsShapes: false });
    await page.evaluate(() => { window.__stage.state.peerName = 'Study PC'; window.__stage.emit(); });
    const owned = await page.evaluate(() => window.__stage.state.cursorOwned);
    ck('precondition: the phone\'s trackpad took the pointer', owned === true, String(owned));
    await page.waitForTimeout(3_500);
    const r = await olderBanner(page);
    ck('an agent that sends no shapes: one line says that computer runs an older Púca',
        !!r && r.text === 'Study PC runs an older Púca: the pointer is drawn there and can lag. Update Púca on Study PC.', r?.text ?? 'missing');
    if (r) {
        ck('…inside the window, unclipped, parked at the top and clear of the toolbar',
            r.left >= 0 && r.right <= r.W && r.top >= 0 && r.top < 200 && !r.clipped && (r.barTop === null || r.bottom <= r.barTop),
            `${Math.round(r.left)}..${Math.round(r.right)} of ${r.W}, top ${Math.round(r.top)}, bottom ${Math.round(r.bottom)}${r.barTop !== null ? ` (toolbar at ${Math.round(r.barTop)})` : ''}${r.clipped ? ', CLIPPED' : ''}`);
        ck('…its close button a 44 px target that a tap reaches', !!r.btn && r.btn.w >= 44 && r.btn.h >= 44 && r.btnHit,
            r.btn ? `${Math.round(r.btn.w)}x${Math.round(r.btn.h)}, hit ${r.btnHit}` : 'no button');
        await page.screenshot({ path: join(outdir, 'phone-older-host.png') });
        await page.evaluate(() => { window.__stage.inputs.length = 0; });
        await page.touchscreen.tap(r.btn.x, r.btn.y);
        await page.waitForTimeout(300);
        const pressed = await page.evaluate(() => window.__stage.inputs.filter(e => e.t === 'down' || e.t === 'tap' || e.t === 'up').length);
        ck('a tap on it puts it away, and presses nothing over there', (await olderBanner(page)) === null && pressed === 0, `${pressed} presses`);
    }
    await ctx.close();
}

// ---- 6: the monitor-hop chip on a phone --------------------------------------
// The owner, 2026-11-14, controlling a PC from a 390 pt iPhone: "This button
// is too big". The chip that offers the next screen, once a zoomed view is
// panned to an edge with another monitor beyond it, was a named pill that
// grew to its 42% cap there: 164x47 of black over the picture. On the touch
// layout it is now a translucent disc with the arrow, inside the same 44 px
// target. A desk with a screen on every side of the main one, so all four
// chips are reached by REAL two-finger pans, and the stage's mouse pad shown
// where it sits by default, so "clear of the other controls" means something.
//
// What is measured is what is PAINTED: a screenshot with the chip, against
// one with it hidden. BOUND: 36 CSS px a side, under the 44 px target it sits
// in (the painted part never reads as a full-size control) and under a tenth
// of the phone's width; and at least 24, so it is not hidden either.
// NEGATIVE CONTROL: the same chip without its touch-layout class is the chip
// as it was (those rules are untouched, and the desktop keeps them) and must
// FAIL the bound.
const HOP_PAINT_MAX = 36;
const HOP_PAINT_MIN = 24;
const HOP_DESK = [
    { id: 0, label: 'Main display (2560x1440)', left: 0, top: 0, width: 2560, height: 1440 },
    { id: 1, label: 'Left display (2560x1440)', left: -2560, top: 0, width: 2560, height: 1440 },
    { id: 2, label: 'Right display (2560x1440)', left: 2560, top: 0, width: 2560, height: 1440 },
    { id: 3, label: 'Top display (2560x1440)', left: 0, top: -1440, width: 2560, height: 1440 },
    { id: 4, label: 'Bottom display (2560x1440)', left: 0, top: 1440, width: 2560, height: 1440 },
];

/** One chip, measured where it is drawn. Colours as WCAG computes them; a
 *  translucent fill is laid over a WHITE picture, the worst case for the
 *  chip's white glyph and words. */
const hopChip = (page, dir) => page.evaluate(dir => {
    const b = document.querySelector(`.device-stage-hop-${dir}`);
    if (!b) return null;
    const r = b.getBoundingClientRect();
    const s = document.querySelector('.device-stage-surface').getBoundingClientRect();
    const mine = el => !!el && (el === b || b.contains(el));
    const overlaps = [...document.querySelectorAll('.device-stage-virtual-mouse, .device-stage-mobile-toolbar, .mobile-toolbar, .device-stage-mobile-toolbar-toggle, .device-stage-paused')]
        .map(el => ({ cls: String(el.className), q: el.getBoundingClientRect() }))
        .filter(o => o.q.width > 0 && o.q.left < r.right && o.q.right > r.left && o.q.top < r.bottom && o.q.bottom > r.top)
        .map(o => o.cls);
    // A color-mix() computes to color(srgb r g b / a) with channels from 0 to 1: read as
    // 0 to 255 it is black. Any other colour this cannot read fails the run.
    const rgba = c => {
        const s = /^color\(srgb ([^)]+)\)$/.exec(c);
        if (s) {
            const [r, g, b, a = 1, ...rest] = s[1].split(/[ /]+/).filter(Boolean).map(Number);
            if (rest.length || ![r, g, b, a].every(Number.isFinite)) throw new Error(`a colour this cannot read: ${c}`);
            return { r: r * 255, g: g * 255, b: b * 255, a };
        }
        if (!/^rgba?\(/.test(c)) throw new Error(`a colour this cannot read: ${c}`);
        const m = c.match(/[\d.]+/g).map(Number); return { r: m[0], g: m[1], b: m[2], a: m.length > 3 ? m[3] : 1 };
    };
    const lum = c => { const f = v => { v /= 255; return v <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4; }; return 0.2126 * f(c.r) + 0.7152 * f(c.g) + 0.0722 * f(c.b); };
    const onWhite = t => ({ r: t.r * t.a + 255 * (1 - t.a), g: t.g * t.a + 255 * (1 - t.a), b: t.b * t.a + 255 * (1 - t.a) });
    const ratio = (x, y) => { const p = lum(x), q = lum(y); return (Math.max(p, q) + 0.05) / (Math.min(p, q) + 0.05); };
    const icon = b.querySelector('.device-stage-hop-icon');
    const svg = icon?.querySelector('svg');
    const label = b.querySelector('.device-stage-hop-label');
    // The glyph's backing: the disc, or (the pill) the chip itself.
    const fill = [icon, b].map(el => rgba(getComputedStyle(el).backgroundColor)).find(c => c.a > 0) ?? { r: 0, g: 0, b: 0, a: 0 };
    const pill = rgba(getComputedStyle(b).backgroundColor);
    const wordsShown = !!label && label.getClientRects().length > 0 && label.textContent.trim() !== '';
    return {
        x: r.left + r.width / 2, y: r.top + r.height / 2, w: r.width, h: r.height,
        left: r.left, right: r.right, top: r.top, bottom: r.bottom,
        shift: Number(b.dataset.hopShift) || 0,
        surf: { left: s.left, right: s.right, top: s.top, bottom: s.bottom },
        W: document.documentElement.clientWidth, H: document.documentElement.clientHeight,
        hitCentre: mine(document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2)),
        // Inside the target, outside the painted disc: the transparent part
        // of the target takes a tap too.
        hitCorners: [[r.left + 2, r.top + 2], [r.right - 2, r.top + 2], [r.left + 2, r.bottom - 2], [r.right - 2, r.bottom - 2]]
            .every(([x, y]) => mine(document.elementFromPoint(x, y))),
        overlaps,
        aria: b.getAttribute('aria-label'), title: b.getAttribute('title'),
        path: svg?.querySelector('path')?.getAttribute('d') ?? null,
        turn: icon ? getComputedStyle(icon).transform : null,
        fillAlpha: fill.a,
        iconContrast: ratio(rgba(getComputedStyle(svg ?? b).color), onWhite(fill)),
        wordsShown,
        wordsContrast: wordsShown ? ratio(rgba(getComputedStyle(label).color), onWhite(pill)) : null,
    };
}, dir);

/** What a chip PAINTS: the box round every pixel that changes when it is
 *  hidden, and how much it covers; `noise` is two shots with it shown, which
 *  must not differ at all or the measurement means nothing. */
async function hopPainted(page, dir) {
    const sel = `.device-stage-hop-${dir}`;
    const clip = await page.evaluate(sel => {
        const r = document.querySelector(sel).getBoundingClientRect();
        const x = Math.max(0, Math.floor(r.left) - 12), y = Math.max(0, Math.floor(r.top) - 12);
        return { x, y, width: Math.min(innerWidth, Math.ceil(r.right) + 12) - x, height: Math.min(innerHeight, Math.ceil(r.bottom) + 12) - y };
    }, sel);
    const settle = () => page.evaluate(() => new Promise(r => requestAnimationFrame(() => requestAnimationFrame(r))));
    const shown = await page.screenshot({ clip });
    const again = await page.screenshot({ clip });
    await page.evaluate(sel => { const b = document.querySelector(sel); b.style.transition = 'none'; b.style.visibility = 'hidden'; }, sel);
    await settle();
    const hidden = await page.screenshot({ clip });
    await page.evaluate(sel => { const b = document.querySelector(sel); b.style.visibility = ''; b.style.transition = ''; }, sel);
    await settle();
    return page.evaluate(async ({ shots, dpr }) => {
        const px = async b64 => {
            const img = new Image();
            img.src = `data:image/png;base64,${b64}`;
            await img.decode();
            const c = document.createElement('canvas');
            c.width = img.naturalWidth; c.height = img.naturalHeight;
            const g = c.getContext('2d', { willReadFrequently: true });
            g.drawImage(img, 0, 0);
            return { w: c.width, h: c.height, d: g.getImageData(0, 0, c.width, c.height).data };
        };
        const [A, A2, H] = await Promise.all(shots.map(px));
        const diff = (P, Q) => {
            let n = 0, x0 = Infinity, y0 = Infinity, x1 = -1, y1 = -1;
            for (let y = 0; y < P.h; y++) {
                for (let x = 0; x < P.w; x++) {
                    const i = (y * P.w + x) * 4;
                    if (Math.max(Math.abs(P.d[i] - Q.d[i]), Math.abs(P.d[i + 1] - Q.d[i + 1]), Math.abs(P.d[i + 2] - Q.d[i + 2])) <= 24) continue;
                    n++;
                    if (x < x0) x0 = x; if (x > x1) x1 = x;
                    if (y < y0) y0 = y; if (y > y1) y1 = y;
                }
            }
            return n ? { w: (x1 - x0 + 1) / dpr, h: (y1 - y0 + 1) / dpr, area: n / dpr / dpr } : { w: 0, h: 0, area: 0 };
        };
        return { painted: diff(A, H), noise: diff(A, A2) };
    }, { shots: [shown, again, hidden].map(b => b.toString('base64')), dpr: 3 });
}

/** Every check a chip on the touch layout must pass, in `dir`'s place.
 *  `slid`: it should have slid along its edge out from under a floating
 *  control (otherwise it should be centred on it). */
async function checkHopChip(page, dir, label, slid = false) {
    const c = await hopChip(page, dir);
    ck(`hop ${dir}: a chip is offered toward ${label}`, !!c);
    if (!c) return null;
    const p = await hopPainted(page, dir);
    ck(`hop ${dir}: precondition: the picture under the chip holds still (two shots identical)`, p.noise.area === 0, `${p.noise.area.toFixed(1)} px² differ`);
    ck(`hop ${dir}: what it PAINTS is small: at most ${HOP_PAINT_MAX} px a side, at least ${HOP_PAINT_MIN}`,
        p.painted.w <= HOP_PAINT_MAX && p.painted.h <= HOP_PAINT_MAX && p.painted.w >= HOP_PAINT_MIN && p.painted.h >= HOP_PAINT_MIN,
        `${p.painted.w.toFixed(1)}x${p.painted.h.toFixed(1)}, ${Math.round(p.painted.area)} px² painted`);
    ck(`hop ${dir}: …see-through (fill under 60% opaque), no words painted`, c.fillAlpha < 0.6 && !c.wordsShown,
        `fill alpha ${c.fillAlpha}, words ${c.wordsShown ? 'shown' : 'none'}`);
    ck(`hop ${dir}: …its arrow at 3:1 or more on its disc, over a white picture`, c.iconContrast >= 3, `${c.iconContrast.toFixed(2)}:1`);
    ck(`hop ${dir}: its TARGET is still 44 px, inside the picture and the window`,
        c.w >= 44 && c.h >= 44 && c.left >= c.surf.left && c.right <= c.surf.right && c.top >= c.surf.top && c.bottom <= c.surf.bottom
        && c.left >= 0 && c.right <= c.W && c.top >= 0 && c.bottom <= c.H,
        `${Math.round(c.w)}x${Math.round(c.h)} at ${Math.round(c.left)},${Math.round(c.top)}`);
    ck(`hop ${dir}: …what a tap at its centre hits, and at its corners outside the disc`, c.hitCentre && c.hitCorners,
        `centre ${c.hitCentre}, corners ${c.hitCorners}`);
    ck(`hop ${dir}: …clear of the mouse pad and the toolbar`, c.overlaps.length === 0, c.overlaps.join(', ') || 'clear');
    const cx = (c.surf.left + c.surf.right) / 2, cy = (c.surf.top + c.surf.bottom) / 2;
    const onEdge = {
        left: c.left - c.surf.left <= 12, right: c.surf.right - c.right <= 12,
        up: c.top - c.surf.top <= 12, down: c.surf.bottom - c.bottom <= 12,
    }[dir];
    const along = dir === 'left' || dir === 'right' ? c.y - cy : c.x - cx;
    const placed = onEdge && Math.abs(along - c.shift) <= 1 && (slid ? c.shift !== 0 : c.shift === 0);
    ck(`hop ${dir}: …on its own edge of the picture, ${slid ? 'slid along it out from under a control' : 'centred along it'}`, placed,
        `target ${Math.round(c.left)}..${Math.round(c.right)} x ${Math.round(c.top)}..${Math.round(c.bottom)} in ${Math.round(c.surf.left)}..${Math.round(c.surf.right)} x ${Math.round(c.surf.top)}..${Math.round(c.surf.bottom)}, ${Math.round(along)} px off centre, shift ${c.shift}`);
    // The arrow points the way it goes: up and down have their own chevrons,
    // left is the right chevron turned round.
    const arrow = {
        up: c.path?.startsWith('m5.75 14.75') && c.turn === 'none',
        down: c.path?.startsWith('m5.75 9.25') && c.turn === 'none',
        right: c.path?.startsWith('m9.25 5.75') && c.turn === 'none',
        left: c.path?.startsWith('m9.25 5.75') && /^matrix\(-1, [-\d.e]+, [-\d.e]+, -1, 0, 0\)$/.test(c.turn ?? ''),
    }[dir];
    ck(`hop ${dir}: …its arrow points ${dir}`, arrow, `${c.path} turned ${c.turn}`);
    ck(`hop ${dir}: …and it still names the screen (its accessible name; no title to read twice)`,
        c.aria === `Show ${label}` && c.title === null, `${c.aria} / title ${c.title}`);
    return c;
}

/** Zoomed into the main display (trackpad mode, a phone's default), the
 *  mouse pad shown, then taken to a corner of it, the ways a person does:
 *   - 'pan': two fingers pull the picture toward the top-left, clear of the
 *     pad's clusters (a finger on one leaves a one-finger drag, which moves
 *     the pointer instead).
 *   - 'pan-far': two fingers push it toward the bottom-right, the same way.
 *   - 'pointer': one finger walks the pointer to the bottom-right and the
 *     camera follows it (follow-cursor, on by default).
 *  `sideways`: a phone turned sideways (844x390), with a pinned key too — the
 *  shape where the pad's default places cover the middle of both side edges.
 *  `insetBottom`: an iPhone's home-indicator inset (open()). */
async function hopStage(route, sideways = false, knobs = null, { insetBottom = 0 } = {}) {
    const storage = { 'device-stage-virtual-mouse': 'on' };
    if (sideways) storage['device-stage-pinned-keys'] = JSON.stringify([{ id: 'hoppin', code: 'F5', mods: [] }]);
    const o = await open(knobs, { monitors: HOP_DESK, storage, insetBottom, viewport: sideways ? { width: 844, height: 390 } : { width: 390, height: 844 } });
    await o.page.evaluate(() => window.__stage.setActive(0));
    await o.page.waitForTimeout(1500);
    const s = await o.page.evaluate(() => { const r = document.querySelector('.device-stage-surface').getBoundingClientRect(); return { x: r.left + r.width / 2, y: r.top + r.height / 2 }; });
    const fitted = await o.page.locator('.device-stage-hop').count();
    await o.pinch(s, 60, 360);
    await o.page.waitForTimeout(400);
    const zoom = await o.page.evaluate(() => window.__stage.transform()?.scale ?? 0);
    ck('precondition: the pinch zoomed in (x4 or more)', zoom >= 4, `x${zoom}`);
    await o.page.evaluate(() => { window.__stage.inputs.length = 0; });
    for (let i = 0; i < (sideways ? 8 : 6); i++) {
        if (route === 'pan') await o.pan2({ x: s.x - 125, y: sideways ? 40 : 150 }, 250, sideways ? 200 : 300);
        else if (route === 'pan-far') await o.pan2({ x: s.x + 125, y: sideways ? 240 : 450 }, -250, sideways ? -200 : -300);
        else if (sideways) await o.drag({ x: 300, y: 60 }, { x: 600, y: 250 }, 12);
        else await o.drag({ x: 100, y: 200 }, { x: 330, y: 420 }, 12);
        await o.page.waitForTimeout(300);
    }
    await o.page.waitForTimeout(500);
    const sent = await o.page.evaluate(() => window.__stage.inputs.map(e => e.t));
    if (route !== 'pointer') ck('precondition: the two-finger pans moved the view, not the pointer', sent.length === 0, sent.join(',') || 'nothing sent');
    else ck('precondition: the drags moved the pointer and pressed nothing', sent.length > 0 && sent.every(t => t === 'move'), `${sent.length} sent: ${[...new Set(sent)].join(',')}`);
    return { ...o, fitted };
}

/** A chip pressed, then really tapped.
 *  PRESSED: it stays put and unfaded (mobile.css's `button:active` transform
 *  once replaced its centring and slid it 22 px under the finger). The press
 *  state is FORCED through DevTools (CSS.forcePseudoState): a CDP touch held
 *  down never turns :active on in headless Chromium, so a held finger could
 *  not show it; that the press styles did apply is the precondition (the
 *  disc darkens).
 *  TAPPED (a real touch): no focus taken from a field being typed into,
 *  the screen it names shown, nothing pressed over there. */
async function hopPress(o, dir, monitorId, name) {
    const { page, cdp, tap } = o;
    const before = await hopChip(page, dir);
    ck(`hop ${dir}: the chip is there to press`, !!before);
    if (!before) return;
    await cdp.send('DOM.enable');
    await cdp.send('CSS.enable');
    const { root } = await cdp.send('DOM.getDocument');
    const { nodeId } = await cdp.send('DOM.querySelector', { nodeId: root.nodeId, selector: `.device-stage-hop-${dir}` });
    await cdp.send('CSS.forcePseudoState', { nodeId, forcedPseudoClasses: ['active'] });
    await page.evaluate(() => new Promise(r => requestAnimationFrame(() => requestAnimationFrame(r))));
    const pressed = await page.evaluate(dir => {
        const b = document.querySelector(`.device-stage-hop-${dir}`);
        const r = b.getBoundingClientRect();
        const disc = getComputedStyle(b.querySelector('.device-stage-hop-icon')).backgroundColor;
        return { x: r.left + r.width / 2, y: r.top + r.height / 2, opacity: getComputedStyle(b).opacity, disc };
    }, dir);
    await cdp.send('CSS.forcePseudoState', { nodeId, forcedPseudoClasses: [] });
    ck(`hop ${dir}: precondition: the press styles apply when pressed (the disc darkens)`, pressed.disc === 'rgba(0, 0, 0, 0.8)', pressed.disc);
    ck(`hop ${dir}: …pressed, it stays where it is and does not fade`,
        Math.hypot(pressed.x - before.x, pressed.y - before.y) < 0.5 && pressed.opacity === '1',
        `moved ${Math.hypot(pressed.x - before.x, pressed.y - before.y).toFixed(1)} px, opacity ${pressed.opacity}`);

    await page.evaluate(() => {
        const i = document.createElement('input');
        i.id = 'hop-focus-probe';
        i.style.cssText = 'position:fixed;left:0;top:0;width:1px;height:1px;opacity:0';
        document.body.appendChild(i);
        i.focus();
    });
    await page.evaluate(() => { window.__stage.inputs.length = 0; });
    const asked = await page.evaluate(() => window.__stage.monitorRequests.length);
    // What the tap produced, for the failure line: whether a click reached
    // the arrow at all tells a lost tap from a hop that refused to go.
    await page.evaluate(dir => {
        window.__hopTapEvents = [];
        const b = document.querySelector(`.device-stage-hop-${dir}`);
        for (const t of ['pointerdown', 'pointerup', 'pointercancel', 'click', 'contextmenu']) {
            b.addEventListener(t, () => window.__hopTapEvents.push(t), true);
        }
    }, dir);
    await tap({ x: before.x, y: before.y });
    await page.waitForTimeout(100);
    const focus = await page.evaluate(() => document.activeElement?.id || document.activeElement?.className || document.activeElement?.tagName);
    ck(`hop ${dir}: a real tap on it takes no focus from the field being typed into`, focus === 'hop-focus-probe', `focus on ${focus}`);
    await page.waitForTimeout(1200);
    const r = await page.evaluate(n => ({
        asked: window.__stage.monitorRequests.slice(n).map(q => q.monitor),
        active: window.__stage.state.activeMonitor,
        sent: window.__stage.inputs.map(e => e.t),
        events: window.__hopTapEvents ?? [],
    }), asked);
    ck(`…and switches to the ${name}`, r.asked.join(',') === String(monitorId) && r.active === monitorId,
        `asked for ${r.asked.join(',') || 'nothing'}, now on ${r.active}; the arrow saw ${r.events.join(',') || 'nothing'}`);
    // The one move the trackpad mode may send is the stage carrying its
    // pointer across the seam AFTER the host confirmed (vitest pins it);
    // nothing the tap itself made may reach the far side.
    ck('…and presses nothing on the far side', r.sent.filter(t => t !== 'move').length === 0 && r.sent.filter(t => t === 'move').length <= 1,
        r.sent.join(',') || 'nothing sent');
}

/** The phone's feedback line, as drawn: its box, whether it carries a host's
 *  refusal (the red line) and the toolbar's top under it. */
const feedbackLine = page => page.evaluate(() => {
    const el = document.querySelector('.device-stage-mobile-error');
    if (!el) return null;
    const r = el.getBoundingClientRect();
    const bar = document.querySelector('.device-stage-mobile-toolbar')?.getBoundingClientRect();
    return { top: r.top, bottom: r.bottom, left: r.left, right: r.right, bad: !!el.querySelector('.dse-bad'), barTop: bar ? bar.top : null };
});

/** THE FEEDBACK LINE IS DRAWN CLEAR OF THE DOWN ARROW. It paints over the
 *  arrow (it lets the tap through, and the arrow does not step aside for it:
 *  see the placement in DeviceStage.tsx), so whatever of the arrow's 44 px
 *  target is under it is hidden. `tag` names the run in the check. */
function lineClearOfArrow(tag, line, arrow) {
    const under = line && arrow ? Math.max(0, Math.min(line.bottom, arrow.bottom) - Math.max(line.top, arrow.top)) : null;
    ck(`${tag}the feedback line is drawn clear of the down arrow: none of its 44 px target under the line`,
        !!line && !!arrow && line.bottom <= arrow.top && line.top >= 0 && (line.barTop === null || line.bottom <= line.barTop),
        line && arrow ? `line ${Math.round(line.top)}..${Math.round(line.bottom)}, arrow ${Math.round(arrow.top)}..${Math.round(arrow.bottom)}: ${Math.round(under)} px of it under the line, toolbar from ${line.barTop === null ? 'none' : Math.round(line.barTop)}` : 'no line or no arrow');
}

/** PAUSED, the down arrow is lifted over the paused banner (whose Resume is
 *  the way back), so a host's refusal in the feedback line goes above both:
 *  drawn clear of the banner and of the lifted arrow's 44 px target, inside
 *  the window, and the arrow stays what a tap hits. Leaves the line down. */
async function pausedLineClear(page, tag) {
    await page.evaluate(() => { window.__stage.state.hostError = 'Some typed text did not go over: that PC refused it'; window.__stage.emit(); });
    await page.waitForTimeout(400);
    const p = await page.evaluate(() => {
        const line = document.querySelector('.device-stage-mobile-error')?.getBoundingClientRect();
        const banner = document.querySelector('.device-stage-paused')?.getBoundingClientRect();
        const b = document.querySelector('.device-stage-hop-down');
        const a = b?.getBoundingClientRect();
        if (!line || !banner || !a) return null;
        const hit = document.elementFromPoint(a.left + a.width / 2, a.top + a.height / 2);
        const over = q => Math.max(0, Math.min(line.bottom, q.bottom) - Math.max(line.top, q.top));
        return {
            top: line.top, bottom: line.bottom, bannerTop: banner.top, arrowTop: a.top, arrowBottom: a.bottom,
            overBanner: over(banner), overArrow: over(a), hit: !!hit && (hit === b || b.contains(hit)),
        };
    });
    const r = v => Math.round(v);
    ck(`${tag}paused, a host's refusal in the feedback line is drawn clear of the paused banner and of the lifted arrow`,
        !!p && p.top >= 0 && p.bottom <= p.bannerTop && p.bottom <= p.arrowTop && p.hit,
        p ? `line ${r(p.top)}..${r(p.bottom)}, arrow ${r(p.arrowTop)}..${r(p.arrowBottom)} (${r(p.overArrow)} px of it under the line), banner from ${r(p.bannerTop)} (${r(p.overBanner)} px under the line); arrow hit ${p.hit}` : 'no line, banner or arrow');
    await page.evaluate(() => { window.__stage.state.hostError = null; window.__stage.emit(); });
    await page.waitForTimeout(200);
}

/** CONTROL for the sideways runs: at its centred spot the chip WOULD be under
 *  one of the pad's clusters — what a tap there hits is the cluster. */
const coveredAtCentre = (page, dir) => page.evaluate(dir => {
    const b = document.querySelector(`.device-stage-hop-${dir}`);
    const shift = Number(b?.dataset.hopShift) || 0;
    if (!b || !shift) return null;
    const r = b.getBoundingClientRect();
    const sideways = dir === 'left' || dir === 'right';
    const x = r.left + r.width / 2 - (sideways ? 0 : shift);
    const y = r.top + r.height / 2 - (sideways ? shift : 0);
    return document.elementFromPoint(x, y)?.closest('.device-stage-virtual-mouse')?.className ?? null;
}, dir);

{
    // Toward the top-left: two fingers carry the picture right and down.
    const o = await hopStage('pan');
    const { ctx, page, tap, fitted } = o;
    ck('CONTROL: a fitted view offers no hop', fitted === 0, `${fitted} chips`);
    const dirs = await page.evaluate(() => [...document.querySelectorAll('.device-stage-hop')].map(b => b.className));
    ck('precondition: panned into the top-left corner, the left and up hops are offered', dirs.length === 2, dirs.join(' | '));
    const left = await checkHopChip(page, 'left', 'Left display (2560x1440)');
    await checkHopChip(page, 'up', 'Top display (2560x1440)');
    await page.screenshot({ path: join(outdir, 'phone-hop-left-up.png') });

    // NEGATIVE CONTROL: the chip as it was (no touch-layout class) fails the
    // bound. Its transition off, or the shots catch it half way (every button
    // has `transition: all`).
    await page.evaluate(() => {
        const b = document.querySelector('.device-stage-hop-left');
        b.style.transition = 'none';
        b.classList.remove('device-stage-hop-compact');
    });
    await page.evaluate(() => new Promise(r => requestAnimationFrame(() => requestAnimationFrame(r))));
    const old = await hopPainted(page, 'left');
    const oldC = await hopChip(page, 'left');
    ck('NEGATIVE CONTROL: precondition: the picture under the old chip holds still', old.noise.area === 0, `${old.noise.area.toFixed(1)} px² differ`);
    ck(`NEGATIVE CONTROL: the chip as it was paints more than ${HOP_PAINT_MAX} px a side`,
        old.painted.w > HOP_PAINT_MAX || old.painted.h > HOP_PAINT_MAX,
        `${old.painted.w.toFixed(1)}x${old.painted.h.toFixed(1)}, ${Math.round(old.painted.area)} px²`);
    ck('…(the desktop look it keeps: its words at 4.5:1 or more over a white picture)', !!oldC && oldC.wordsShown && oldC.wordsContrast >= 4.5,
        oldC ? `${oldC.wordsContrast?.toFixed(2)}:1` : 'missing');
    await page.screenshot({ path: join(outdir, 'phone-hop-as-it-was.png') });
    await page.evaluate(async () => {
        const b = document.querySelector('.device-stage-hop-left');
        b.classList.add('device-stage-hop-compact');
        await new Promise(r => requestAnimationFrame(() => requestAnimationFrame(r)));
        b.style.transition = '';
    });

    // POSITIVE CONTROL: the rig sees a press reach the far side — a real tap
    // on the picture clicks it.
    await page.evaluate(() => { window.__stage.inputs.length = 0; });
    await tap({ x: 195, y: 300 });
    await page.waitForTimeout(300);
    const onPicture = await page.evaluate(() => window.__stage.inputs.map(e => e.t));
    ck('POSITIVE CONTROL: a real tap on the picture presses on the far side', onPicture.includes('down'), onPicture.join(',') || 'nothing');

    if (left) await hopPress(o, 'left', 1, 'left screen');
    await ctx.close();
}
{
    // Toward the bottom-right: the pointer walked there, the camera after it.
    const o = await hopStage('pointer');
    const { ctx, page, tap } = o;
    const dirs = await page.evaluate(() => [...document.querySelectorAll('.device-stage-hop')].map(b => b.className));
    ck('precondition: following the pointer into the bottom-right corner, the right and down hops are offered', dirs.length === 2, dirs.join(' | '));
    await checkHopChip(page, 'right', 'Right display (2560x1440)');
    const down = await checkHopChip(page, 'down', 'Bottom display (2560x1440)');
    await page.screenshot({ path: join(outdir, 'phone-hop-right-down.png') });
    if (down) {
        // THE FEEDBACK LINE DOES NOT MOVE IT. The line lets touches through
        // and comes and goes on its own (6 s); an arrow that stepped aside for
        // it snapped back as it went, out from under a finger aimed at it.
        await page.evaluate(() => { window.__stage.state.powerNotice = 'Turned off 2 of 2 other displays'; window.__stage.emit(); });
        await page.waitForTimeout(400);
        ck('hop down: precondition: the feedback line is up', !!(await feedbackLine(page)));
        lineClearOfArrow('hop down: ', await feedbackLine(page), await hopChip(page, 'down'));
        // Drawn clear of the arrow, the line is out of the arrow's lane by
        // exactly the placement's 4 px clearance (deviceStageHopPlace.ts),
        // so it would not move the arrow even if it counted. To show that it
        // does not count, it is moved ONTO the arrow (where an iPhone drew it
        // before 2026-11-16), narrow enough that the arrow would have
        // somewhere to go, and a placement is made (a finger lifted anywhere
        // makes one). POSITIVE CONTROL: a control the placement does count,
        // in exactly that place, moves the arrow.
        const place = () => page.evaluate(async () => {
            window.dispatchEvent(new PointerEvent('pointerup'));
            await new Promise(r => requestAnimationFrame(() => requestAnimationFrame(r)));
        });
        await page.evaluate(() => {
            const line = document.querySelector('.device-stage-mobile-error');
            const a = document.querySelector('.device-stage-hop-down').getBoundingClientRect();
            const box = (line.offsetParent ?? document.documentElement).getBoundingClientRect();
            line.style.width = '120px';
            line.style.bottom = `${box.bottom - (a.top + a.height / 2) - 8}px`;
        });
        await place();
        const forced = await feedbackLine(page);
        const under = await hopChip(page, 'down');
        ck('hop down: precondition: the line moved onto the arrow, across its centre',
            !!forced && !!under && forced.top < under.y && forced.bottom > under.y && forced.left < under.x && forced.right > under.x,
            forced && under ? `line ${Math.round(forced.left)}..${Math.round(forced.right)} x ${Math.round(forced.top)}..${Math.round(forced.bottom)}, arrow centre ${Math.round(under.x)},${Math.round(under.y)}` : 'no line or no arrow');
        ck('hop down: …the arrow stays where it was, and a tap on it still reaches it',
            !!under && under.shift === 0 && Math.abs(under.x - down.x) < 0.5 && under.hitCentre,
            under ? `shift ${under.shift}, x ${Math.round(under.x)} (was ${Math.round(down.x)}), hit ${under.hitCentre}` : 'gone');
        await page.evaluate(() => {
            const r = document.querySelector('.device-stage-mobile-error').getBoundingClientRect();
            const d = document.createElement('div');
            d.id = 'hop-obstacle-control';
            d.className = 'device-stage-mobile-toolbar-toggle';   // one of HOP_ARROW_OBSTACLES
            d.style.cssText = `position:fixed;left:${r.left}px;top:${r.top}px;width:${r.width}px;height:${r.height}px;right:auto;bottom:auto;opacity:0;pointer-events:none`;
            document.body.appendChild(d);
        });
        await place();
        const moved = await hopChip(page, 'down');
        ck('hop down: POSITIVE CONTROL: a control the placement counts, where the line was, moves the arrow',
            !!moved && moved.shift !== 0, moved ? `shift ${moved.shift}` : 'gone');
        await page.evaluate(() => {
            document.getElementById('hop-obstacle-control')?.remove();
            const line = document.querySelector('.device-stage-mobile-error');
            line.style.width = '';
            line.style.bottom = '';
        });
        await page.evaluate(() => { window.__stage.state.powerNotice = null; window.__stage.emit(); });
        await page.waitForTimeout(200);
        await place();
        const back = await hopChip(page, 'down');
        ck('…(the arrow back on its centred spot for what follows)', !!back && back.shift === 0, back ? `shift ${back.shift}` : 'gone');

        // ABOVE THE PAUSED BANNER: paused by a hardware keyboard's chord, the
        // arrow is clear of the banner (whose Resume is 44 px on a touch
        // screen) and still on the bottom edge's centre line.
        await page.keyboard.down('Control'); await page.keyboard.down('Alt');
        await page.keyboard.press('Home');
        await page.keyboard.up('Alt'); await page.keyboard.up('Control');
        await page.waitForTimeout(300);
        const paused = await page.evaluate(() => {
            const banner = document.querySelector('.device-stage-paused')?.getBoundingClientRect();
            const b = document.querySelector('.device-stage-hop-down');
            if (!banner || !b) return null;
            const r = b.getBoundingClientRect();
            const s = document.querySelector('.device-stage-surface').getBoundingClientRect();
            const hit = document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2);
            return {
                clear: r.bottom <= banner.top || r.top >= banner.bottom || r.right <= banner.left || r.left >= banner.right,
                centred: Math.abs(r.left + r.width / 2 - (s.left + s.right) / 2) <= 1,
                hit: !!hit && (hit === b || b.contains(hit)),
                gap: Math.round(banner.top - r.bottom),
            };
        });
        ck('hop down: paused, the arrow is clear of the paused banner, centred, and what a tap hits',
            !!paused && paused.clear && paused.centred && paused.hit, paused ? `gap ${paused.gap} px, centred ${paused.centred}, hit ${paused.hit}` : 'no banner or no arrow');
        await pausedLineClear(page, 'hop down: ');
        const resume = await page.locator('.device-stage-paused button').boundingBox();
        if (resume) await tap({ x: resume.x + resume.width / 2, y: resume.y + resume.height / 2 });
        await page.waitForTimeout(300);
        ck('…(resumed for what follows)', (await page.locator('.device-stage-paused').count()) === 0);

        await hopPress(o, 'down', 4, 'bottom screen (beside the toolbar)');
    }
    await ctx.close();
}
// TWO FINGERS INTO THE FAR CORNER (2026-11-16). The browser hands a touch
// event to the page as a pointermove per finger, and the stage stepped the
// pan on each, clamping between them a pinch the hand never made. Chromium
// hands the fingers over in one order, so a two-finger pan toward the right
// and bottom edges stopped 80 px (upright) to 210 px (sideways) short of
// them every time and neither arrow came; on a busy machine the order flips,
// and this walk's top-left pans missed now and then too. The stage now steps
// once per touch event (deviceStagePinch.ts). Upright and sideways.
for (const sideways of [false, true]) {
    const o = await hopStage('pan-far', sideways);
    const dirs = await o.page.evaluate(() => [...document.querySelectorAll('.device-stage-hop')].map(b => b.dataset.hopDir).sort().join(' '));
    ck(`${sideways ? 'sideways: ' : ''}two fingers carry the view into the bottom-right corner: the right and down hops are offered`,
        dirs === 'down right', dirs || 'none');
    await o.ctx.close();
}
// AN IPHONE'S HOME-INDICATOR INSET (2026-11-16), which the page reads only as
// a Home Screen app in portrait (api/iosStandalone.ts; a Safari tab reads 0,
// the run above). The toolbar grows by the 34 px inset and the picture, and
// the down arrow on its bottom edge, rise with it; the feedback line sat a
// fixed 96 px off the bottom, so a host's refusal was drawn across most of
// the down arrow
// (the line paints over it, and the arrow does not step aside for the line,
// rightly: see the run above). The line now rises with the inset too.
{
    const o = await hopStage('pointer', false, null, { insetBottom: 34 });
    const { ctx, page } = o;
    const inset = await page.evaluate(() => {
        const p = document.createElement('div');
        p.style.cssText = 'position:fixed;left:0;bottom:0;width:1px;height:env(safe-area-inset-bottom, 0px);visibility:hidden';
        document.body.appendChild(p);
        const h = p.getBoundingClientRect().height;
        p.remove();
        const bar = document.querySelector('.device-stage-mobile-toolbar');
        return { h, barPad: bar ? getComputedStyle(bar).paddingBottom : null };
    });
    ck('iPhone inset: precondition: the page reads a 34 px home-indicator inset, and the toolbar takes it', inset.h === 34 && inset.barPad === '38px',
        `env(safe-area-inset-bottom) ${inset.h} px, toolbar's bottom padding ${inset.barPad}`);
    const dirs = await page.evaluate(() => [...document.querySelectorAll('.device-stage-hop')].map(b => b.dataset.hopDir).sort().join(' '));
    ck('iPhone inset: precondition: following the pointer into the bottom-right corner, the right and down hops are offered', dirs === 'down right', dirs || 'none');
    const down = await checkHopChip(page, 'down', 'Bottom display (2560x1440)');
    if (down) {
        await page.evaluate(() => { window.__stage.state.hostError = 'Some typed text did not go over: that PC refused it'; window.__stage.emit(); });
        await page.waitForTimeout(400);
        // A placement while the line is up (a finger lifted anywhere makes one).
        await page.evaluate(() => { window.dispatchEvent(new PointerEvent('pointerup')); });
        await page.evaluate(() => new Promise(r => requestAnimationFrame(() => requestAnimationFrame(r))));
        const line = await feedbackLine(page);
        const now = await hopChip(page, 'down');
        ck('iPhone inset: precondition: the host\'s refusal is up, red, in the feedback line', !!line && line.bad, line ? `line ${Math.round(line.top)}..${Math.round(line.bottom)}` : 'no line');
        lineClearOfArrow('iPhone inset: ', line, now);
        // Where it was, and taken by a tap (with the line 4 px clear it says
        // nothing about whether the line counts as an obstacle: the run above
        // moves the line onto the arrow for that).
        ck('iPhone inset: …and the arrow is where it was, and a tap at its centre reaches it',
            !!now && now.shift === 0 && Math.abs(now.x - down.x) < 0.5 && Math.abs(now.y - down.y) < 0.5 && now.hitCentre && now.hitCorners,
            now ? `shift ${now.shift}, at ${Math.round(now.x)},${Math.round(now.y)} (was ${Math.round(down.x)},${Math.round(down.y)}), hit ${now.hitCentre}/${now.hitCorners}` : 'gone');
        await page.screenshot({ path: join(outdir, 'phone-inset-hop-down-error.png') });
        await page.evaluate(() => { window.__stage.state.hostError = null; window.__stage.emit(); });
        await page.waitForTimeout(200);
        // Paused (a hardware keyboard's chord), on the iPhone too.
        await page.keyboard.down('Control'); await page.keyboard.down('Alt');
        await page.keyboard.press('Home');
        await page.keyboard.up('Alt'); await page.keyboard.up('Control');
        await page.waitForTimeout(300);
        ck('iPhone inset: precondition: paused, the banner is up', (await page.locator('.device-stage-paused').count()) === 1);
        await pausedLineClear(page, 'iPhone inset: ');
    }
    await ctx.close();
}
// SIDEWAYS (844x390), the pad at its default places and a pinned key: the
// L/M/R row covers the middle of the left edge and the scroll column the
// middle of the right one, so each side chip must slide out from under them.
{
    // An agent too old to say the pointer's shape, this run: the stage's
    // "runs an older Púca" band comes up across the top, where the up arrow
    // sits.
    const o = await hopStage('pan', true, { sendsShapes: false });
    const { ctx, page } = o;
    const dirs = await page.evaluate(() => [...document.querySelectorAll('.device-stage-hop')].map(b => b.className));
    ck('sideways: precondition: panned into the top-left corner, the left and up hops are offered', dirs.length === 2, dirs.join(' | '));
    const under = await coveredAtCentre(page, 'left');
    ck('sideways: CONTROL: at its centred spot the left chip would be under the mouse pad', !!under, under ?? 'not covered (or not slid)');
    await checkHopChip(page, 'left', 'Left display (2560x1440)', true);
    await checkHopChip(page, 'up', 'Top display (2560x1440)');
    await page.screenshot({ path: join(outdir, 'phone-sideways-hop-left-up.png') });
    // THE OLDER-AGENT BAND DOES NOT MOVE IT: the band lets touches through,
    // is drawn under the arrow and comes and goes on its own, so an arrow
    // that stepped aside for it would move out from under a finger.
    await page.waitForFunction(() => !!document.querySelector('.device-stage-older-host'), null, { timeout: 5000 }).catch(() => {});
    await page.evaluate(() => { window.dispatchEvent(new PointerEvent('pointerup')); });
    await page.evaluate(() => new Promise(r => requestAnimationFrame(() => requestAnimationFrame(r))));
    const band = await page.evaluate(() => { const r = document.querySelector('.device-stage-older-host')?.getBoundingClientRect(); return r ? { left: r.left, right: r.right, top: r.top, bottom: r.bottom } : null; });
    const upNow = await hopChip(page, 'up');
    ck('sideways: precondition: the older-agent band is up, across the up arrow\'s spot',
        !!band && !!upNow && band.left < upNow.right && band.right > upNow.left && band.top < upNow.bottom && band.bottom > upNow.top,
        band ? `band ${Math.round(band.left)}..${Math.round(band.right)} x ${Math.round(band.top)}..${Math.round(band.bottom)}` : 'no band');
    ck('sideways: …the up arrow stays centred over it, and is what a tap hits',
        !!upNow && upNow.shift === 0 && upNow.hitCentre && upNow.hitCorners,
        upNow ? `shift ${upNow.shift}, hit ${upNow.hitCentre}/${upNow.hitCorners}` : 'gone');
    // Measured again (a resize, a finger lifted elsewhere), a slid arrow stays
    // where it is: the read-back of its own shift is exact, so it does not
    // alternate between slid and centred.
    const shifts = () => page.evaluate(() => [...document.querySelectorAll('.device-stage-hop')].map(b => `${b.dataset.hopDir}:${b.dataset.hopShift}`).join(' '));
    const first = await shifts();
    for (let i = 0; i < 3; i++) {
        await page.evaluate(() => { window.dispatchEvent(new Event('resize')); window.dispatchEvent(new PointerEvent('pointerup')); });
        await page.evaluate(() => new Promise(r => requestAnimationFrame(() => requestAnimationFrame(r))));
    }
    ck('sideways: measured again three times, the arrows stay where they are', (await shifts()) === first, `${first} -> ${await shifts()}`);
    await hopPress(o, 'left', 1, 'left screen');
    await ctx.close();
}
{
    const o = await hopStage('pointer', true);
    const { ctx, page } = o;
    const dirs = await page.evaluate(() => [...document.querySelectorAll('.device-stage-hop')].map(b => b.className));
    ck('sideways: precondition: following the pointer into the bottom-right corner, the right and down hops are offered', dirs.length === 2, dirs.join(' | '));
    const under = await coveredAtCentre(page, 'right');
    ck('sideways: CONTROL: at its centred spot the right chip would be under the scroll column', !!under, under ?? 'not covered (or not slid)');
    await checkHopChip(page, 'right', 'Right display (2560x1440)', true);
    await checkHopChip(page, 'down', 'Bottom display (2560x1440)');
    await page.screenshot({ path: join(outdir, 'phone-sideways-hop-right-down.png') });
    // A CLUSTER DRAGGED OVER A SHOWING ARROW: the L/M/R row, by its grip and
    // a real finger, dropped on the bottom arrow. The arrow steps aside when
    // the finger lifts.
    const grip = await page.evaluate(() => {
        const g = document.querySelector('.vm-cluster-buttons .vm-grip')?.getBoundingClientRect();
        const c = document.querySelector('.vm-cluster-buttons')?.getBoundingClientRect();
        const d = document.querySelector('.device-stage-hop-down')?.getBoundingClientRect();
        return g && c && d ? { gx: g.left + g.width / 2, gy: g.top + g.height / 2, dx: (d.left + d.right) / 2 - (c.left + c.right) / 2, dy: (d.top + d.bottom) / 2 - (c.top + c.bottom) / 2 } : null;
    });
    if (grip) {
        await page.evaluate(() => { window.__stage.inputs.length = 0; });
        await o.drag({ x: grip.gx, y: grip.gy }, { x: grip.gx + grip.dx, y: grip.gy + grip.dy }, 12);
        await page.waitForTimeout(300);
        const under = await coveredAtCentre(page, 'down');
        ck('sideways: precondition: the L/M/R row now covers the bottom arrow\'s centred spot', !!under, under ?? 'not covered (or the arrow did not move)');
        const after = await hopChip(page, 'down');
        ck('sideways: …the arrow stepped aside, clear of it, and is what a tap hits',
            !!after && after.shift !== 0 && after.overlaps.length === 0 && after.hitCentre && after.hitCorners,
            after ? `shift ${after.shift}, overlaps ${after.overlaps.join(', ') || 'none'}, hit ${after.hitCentre}/${after.hitCorners}` : 'gone');
        const sent = await page.evaluate(() => window.__stage.inputs.map(e => e.t));
        ck('…(dragging the row by its grip sent nothing over there)', sent.length === 0, sent.join(',') || 'nothing sent');
        await page.screenshot({ path: join(outdir, 'phone-sideways-hop-row-dragged.png') });
    } else ck('sideways: precondition: the L/M/R row and the bottom arrow are on the page', false);
    await hopPress(o, 'right', 2, 'right screen');
    await ctx.close();
}

await browser.close();
server.close();
old?.srv.close();
console.log(fail === 0 ? '\nALL PASS' : `\n${fail} FAILED`);
process.exit(fail === 0 ? 0 : 1);
