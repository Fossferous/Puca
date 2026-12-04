// Púca Notes INSIDE the desktop app — the live walk (REQUIRED gate; CLAUDE.md).
//
// On the desktop the rail's "Tasks & notes" opens Púca Notes inside Púca's own
// page (components/NotesDesktopView.tsx). Every other gate is blind to that
// path: NotesDesktopView renders only under Tauri, notes-walk.mjs drives
// Notes' own /notes/ page, and the vitest suites mount pieces of it under
// jsdom with the shell mocked. This drives the BUILT main bundle in headless
// Chromium with a FAKE desktop shell injected before any page script (a
// window.__TAURI_INTERNALS__ that answers every command the app sends with a
// safe default and RECORDS each one — the rc-latency-2peer.mjs pattern), against
// a throwaway backend. Nothing is shown, nothing is played, no window opens:
// the browser is headless with --mute-audio and a fake media device, and the
// "shell" is a JavaScript object that writes nothing to disk.
//
// What it proves, as the person at the PC would see it:
//   - registered and signed in through the main app, the rail's Tasks & notes
//     opens Notes INSIDE the app: the address stays /chat, the document is
//     not reloaded or navigated, the same WebSocket stays open, notes.css is
//     the first stylesheet in <head> and still wins what it wins on its own
//     page (a focused search box or composer item wears no index.css ring),
//     and Notes' portals land in the view;
//   - a note made in the composer; a Markdown answer from an assistant pasted
//     into the composer's title asks first, then "Add 4 items" gives clean
//     items and the heading as the title; search finds it; a colour and a
//     label set from the open note; the note opens and closes;
//   - to a server channel and back: Notes is hidden (inert) but kept — the
//     same shell, the search still typed, the same socket — and c, / and ?
//     pressed on the page from the chat do nothing to Notes, not even for a
//     moment, while the same presses DO act with Notes on screen (the
//     positive control);
//   - a chat toast still appears, rendered by Púca's own React root (not a
//     second toast sink inside Notes), and clicking "Saved to …" opens Notes,
//     where the message has arrived as an item;
//   - a `puca://` invite link from outside the app (api/deepLink.ts): the
//     shell's deep-link event with a valid link for this server opens Join a
//     Server with the code filled in and looked up, and nothing is joined;
//     refused links (a short code, an extra parameter, javascript:) open
//     nothing and look nothing up, and a link naming another server's web
//     app shows "This invite is for ..." instead of a lookup — or, against a
//     backend with no APP_URL (nothing to compare the host with), "could not
//     check", never "another server"; the walk reads GET /config and asserts
//     whichever this backend calls for, so start it WITH APP_URL (the web
//     address, e.g. APP_URL=http://127.0.0.1:5181) to walk the first; and
//     Join Server on an invite to this walk's own server, which the real
//     backend answers "Already a member", switches to it — listed once, no
//     crash — after which Notes opens again from the rail. Against
//     a bundle from before deep links (0.9.828 and earlier) the valid-link
//     checks FAIL: no page listens for the event, so no dialog opens;
//   - Export notes as Markdown asks where (the shell's Save As), then writes
//     through the shell's attachment_save with the note in the bytes — never
//     a browser download — and a non-ASCII folder arrives whole;
//   - Sign out in Notes' menu lands on Púca's login with no Notes UI left, its
//     query cache emptied and its sealed on-device cache deleted;
//   - links (api/linkRouter.ts): in a chat message, an invite link to this
//     server — the link Invite People gives out — opens Púca's own Join a
//     Server dialog with the code filled in and looked up, and hands NOTHING
//     to the shell; Join Server on it (the walk's own server) lists the
//     server once; an ordinary https link in the same message goes to the
//     shell as exactly one open_external with its URL; and the same invite
//     in a note, inside the embedded Notes, opens the same dialog over it.
//   - sticky notes (docs/STICKY_NOTES.md; components/sticky/): a note put
//     out as a sticky note from its menu — the shell asked to BIND the slot
//     to the note before the window is opened at about:blank#puca-sticky-1,
//     and the note drawn into that popup (a real same-origin window here, as
//     WebView2's is), dressed in the app's theme and stylesheets, with
//     nothing of it in Púca's own document; Ctrl+B in it writes the marks,
//     and the grid's card shows the words in bold (one data layer); Ctrl+N
//     opens a draft that saves nothing until typed in and then makes exactly
//     ONE note, in the same window; Ctrl+W closes through the shell; Púca
//     started again brings the note back WITHOUT Notes being opened; with
//     none to bring back Notes is not even mounted, and the shell's "new
//     sticky note" (the shortcut, the tray) mounts it and opens a draft;
//     Ctrl+D asks in the window and moves the note to the trash; the global
//     shortcut is registered as Win+Shift+N while signed in and released at
//     sign-out, which also takes every sticky window and key with it;
// Negative controls, so none of that can pass vacuously: without the fake
// shell the SAME rail button opens the Tasks view (the web app's behaviour)
// and never fetches Notes' chunk; the "Notes is inside the app" check and the
// export check are each run against a deliberately wrong target and must
// report false there; and before sign-out the query-cache and the on-device
// cache checks must see something to delete. For the links: run against a
// bundle built from before the router (0.9.828 and earlier) the invite checks
// FAIL — that click reached the shell as open_external with the invite's URL
// (the system browser, at the web app) and no dialog opened.
//
// Every check prints PASS or FAIL; a precondition that did not happen is a
// FAIL, never a silent pass. Any FAIL exits 1.
//
// Needs (all on 127.0.0.1, all throwaway — never the dev or production DB):
//   1. a backend against a fresh database, e.g. PORT=3301 with
//      AUTH_RATE_LIMIT_PER_SECOND=1000 AUTH_RATE_LIMIT_BURST=1000 (the walk
//      signs up and signs in) and APP_URL=http://localhost:5181 — the web
//      app's address as GET /config reports it, which invite links are built
//      from. The APP address below with `localhost` for `127.0.0.1` on
//      purpose: an origin the page is NOT on, so only GET /config can tell
//      the app the link is its own. Health is GET / == 200;
//   2. the main bundle built against it, into a directory of its own so the
//      shippable dist/ is untouched:
//        PUCA_ALLOW_LOCAL_BUILD=1 VITE_API_URL=http://127.0.0.1:3301 \
//          npx vite build --outDir <dir> --emptyOutDir
//   3. that directory served: DIST=<dir> PORT=5181 node e2e/serve-dist.mjs
// Usage (from frontend/):
//   APP=http://127.0.0.1:5181 API=http://127.0.0.1:3301 node e2e/notes-desktop-embed.mjs [shots-dir]
import { chromium } from '@playwright/test';
import fs from 'node:fs';

const APP = process.env.APP || 'http://127.0.0.1:5181';
const API = process.env.API || 'http://127.0.0.1:3301';
const SHOTS = process.argv[2] || '';
const username = 'embed_' + Math.random().toString(36).slice(2, 8);
const password = 'Password123!';
const SERVER = 'Walk Server';
const MESSAGE = 'Walk message to keep';
/** Where the fake Save As dialog "chose": a folder and a name outside ASCII. */
const SAVE_AS = 'C:\\Users\\Zoë\\Documents\\Púca notes – export.md';

let failures = 0;
const ck = (name, ok, detail) => {
    console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}${detail !== undefined ? '  — ' + detail : ''}`);
    if (!ok) failures++;
};
/** A check run against a target where it MUST come out false. */
const control = (name, result, detail) => ck(`control: ${name}`, result === false, detail ?? `the check answered ${result}`);
const sleep = ms => new Promise(r => setTimeout(r, ms));
/** The focused element matches `sel` and wears no outline. index.css rings
 *  every focused input (`input:focus`, `input:focus-visible`) at the same
 *  specificity as Notes' `.notes-search input`, and notes.css comes FIRST in
 *  the app, so Notes' own "no ring" has to win by specificity, not by order. */
const focusedWithoutRing = (page, sel) => page.evaluate(s => {
    const el = document.activeElement;
    return !!el && el.matches(s) && getComputedStyle(el).outlineStyle === 'none';
}, sel);
const until = async (page, fn, arg, timeout = 10000) =>
    page.waitForFunction(fn, arg, { timeout }).then(() => true).catch(() => false);

if (SHOTS) fs.mkdirSync(SHOTS, { recursive: true });
let shotN = 0;
const shot = async (page, name) => {
    if (!SHOTS) return;
    shotN++;
    await page.screenshot({ path: `${SHOTS}/${String(shotN).padStart(2, '0')}-${name}.png` });
};

// ---------------------------------------------------------------------------
// Page-side scripts, installed before any page script runs.

/** The desktop shell, faked. Every command is recorded in __shell.calls;
 *  attachment_save's body is decoded and kept whole in __shell.saves, and
 *  every URL open_external was asked to open in __shell.opened. An
 *  unknown PLUGIN command throws (as a missing plugin would) and an unknown
 *  app command answers null — both recorded, so the walk can say which. */
const FAKE_SHELL = `(() => {
    const shell = window.__shell = { calls: [], unknown: [], saves: [], dialogs: [], notifications: [], opened: [] };
    const SAVE_AS = ${JSON.stringify(SAVE_AS)};
    const known = {
        reset_capture_state: () => null,
        set_close_to_tray: () => null,
        set_unread_badge: () => null,
        set_screen_share_indicator: () => null,
        set_clip_armed_indicator: () => null,
        set_device_session_indicator: () => null,
        start_hotkey_listener: () => null,
        stop_hotkey_listener: () => null,
        attention_main_window: () => null,
        release_attention_topmost: () => null,
        // Message notifications, one per conversation (src-tauri/src/toasts.rs):
        // Chat clears the one on screen on focus and every one at sign-out.
        toast_show: () => null,
        toast_clear: () => null,
        toast_clear_all: () => null,
        clear_webview_permissions: () => null,
        hide_screen_capture_bar: () => null,
        list_monitors: () => ({ monitors: [{ index: 0, left: 0, top: 0, width: 1280, height: 800, primary: true }], virt_left: 0, virt_top: 0, virt_width: 1280, virt_height: 800 }),
        get_running_apps: () => [],
        get_idle_seconds: () => 0,
        list_anticheat_processes: () => [],
        lan_info: () => null,
        rc_leftovers_status: () => null,
        log_stream_diag: () => null,
        // The clip reaper's once-a-minute question (api/clips/replayBuffer.ts,
        // reapOrphanNativeCapture): a walk that runs past its first minute
        // asks it. Answered as a machine with no capture running.
        clip_capture_status: () => ({ video: null, audio: null }),
        // Opens NOTHING: the URL is only recorded, in order.
        open_external: (args) => { shell.opened.push(args && args.url); return null; },
        // Not under test, answered as a machine without them would be:
        // no device key (so this walk enrols no device), no autostart, no
        // lock-screen service.
        device_key_ensure: () => { throw new Error('fake shell: this walk has no device key'); },
        autostart_enabled: () => false,
        service_state: () => ({ installed: false, running: false, available: false, problem: null }),
        // HostAutoUpdate's look (components/HostAutoUpdate.tsx, readHost: 60 s
        // after sign-in, then every 10 minutes) asks this beside service_state:
        // is this PC armed for unattended access. Neither armed nor serviced is
        // not a host, so no host_update_* or host_presence call ever follows.
        unattended_state: () => ({ armed: false, salt: null }),
        attachment_save: (body, options) => {
            const headers = (options && options.headers) || {};
            const bytes = body instanceof Uint8Array ? body : null;
            shell.saves.push({
                raw: bytes !== null,
                text: bytes ? new TextDecoder().decode(bytes) : null,
                headers: { ...headers },
            });
            const dest = headers['x-dest-path'];
            return dest ? decodeURIComponent(dest) : 'C:\\\\Users\\\\walk\\\\Downloads\\\\Puca\\\\' + decodeURIComponent(headers['x-file-name'] || 'attachment');
        },
        'choose_save_path': (args) => { shell.dialogs.push(args); return SAVE_AS; },
        'plugin:notification|is_permission_granted': () => false,
        'plugin:notification|request_permission': () => 'denied',
        'plugin:notification|notify': (args) => { shell.notifications.push(args); return null; },
        // Every listener is kept, so the walk can play the shell and emit.
        'plugin:event|listen': (args) => {
            const id = Math.floor(Math.random() * 1e9);
            shell.listeners.push({ id, event: args && args.event, handler: args && args.handler });
            return id;
        },
        'plugin:event|unlisten': (args) => {
            shell.listeners = shell.listeners.filter(l => l.id !== (args && args.eventId));
            return null;
        },
        'plugin:event|emit': () => null,
        'plugin:updater|check': () => null,
        'plugin:app|version': () => '0.0.0-walk',
        // No puca:// link parked by a launch: this walk's links arrive as
        // the running app's event (shell.emit below).
        deep_link_take: () => null,
        // Stream pop-out windows (0.9.832, components/streamOsWindows.ts):
        // asked once at boot. Not under test here; answered as a shell that
        // has none, so the page keeps its in-page pop-outs.
        popout_supported: () => false,
        // "Ask your local model" (src-tauri/src/local_model.rs): asked once
        // when Notes mounts. Not under test here (notes-local-model-live.mjs
        // walks it); answered as a shell that has none, so Notes offers it
        // nowhere.
        local_model_supported: () => false,
        // Sticky notes (src-tauri/src/sticky.rs): every call recorded in
        // order, with the window.open calls (below), so the walk can say the
        // slot was bound BEFORE its window was asked for. sticky_close closes
        // the popup itself, as the real shell destroys the window.
        sticky_supported: () => true,
        sticky_bind: (a) => { shell.sticky.push(['bind', a]); return null; },
        sticky_rekey: (a) => { shell.sticky.push(['rekey', a]); return null; },
        sticky_close: (a) => {
            shell.sticky.push(['close', a]);
            const w = shell.windows['puca-sticky-' + (a && a.slot)];
            if (w && !w.closed) w.close();
            return null;
        },
        sticky_pin: (a) => { shell.sticky.push(['pin', a]); if (a && typeof a.onTop === 'boolean') shell.pins[a.slot] = a.onTop; return !!shell.pins[a && a.slot]; },
        sticky_drag: (a) => { shell.sticky.push(['drag', a]); return null; },
        sticky_raise: (a) => { shell.sticky.push(['raise', a]); return null; },
        sticky_dock: (a) => { shell.sticky.push(['dock', a]); return (a && a.side) || null; },
        sticky_dock_state: () => null,
        sticky_set_visible: (a) => { shell.sticky.push(['visible', a]); return null; },
        sticky_forget: (a) => { shell.sticky.push(['forget', a]); return null; },
        sticky_show_main: () => { shell.sticky.push(['show-main']); return null; },
        sticky_hotkey: (a) => { shell.sticky.push(['hotkey', a ? a.binding : null]); return null; },
        // The clip orphan reaper asks once a minute (replayBuffer.ts); a walk
        // that runs past a minute used to meet it unanswered. Nothing native
        // is capturing in this shell.
        clip_capture_status: () => ({ video: null, audio: null }),
    };
    shell.listeners = [];
    shell.sticky = [];
    shell.pins = {};
    shell.windows = {};
    // The windows the page opens, by name, so sticky_close can close one —
    // and the order of opens among the sticky calls.
    const realOpen = window.open.bind(window);
    window.open = (url, name, features) => {
        const w = realOpen(url, name, features);
        if (name) shell.windows[name] = w;
        if (typeof url === 'string' && url.startsWith('about:blank#puca-sticky-')) shell.sticky.push(['open', url]);
        return w;
    };
    /** What the real shell does with a second launch's link: emit it to the
     *  page (deep_link.rs forward_second_instance). Returns how many heard. */
    shell.emit = (event, payload) => {
        let heard = 0;
        for (const l of shell.listeners) {
            const cb = l.event === event && window['_' + l.handler];
            if (cb) { cb({ event, id: l.id, payload }); heard++; }
        }
        return heard;
    };
    // What Tauri injects beside its internals for the event plugin: an
    // unlisten (a sign-out stops listening for sticky notes) asks it.
    window.__TAURI_EVENT_PLUGIN_INTERNALS__ = {
        unregisterListener: (event, id) => { shell.listeners = shell.listeners.filter(l => l.id !== id); },
    };
    window.__TAURI_INTERNALS__ = {
        metadata: { currentWindow: { label: 'main' }, currentWebview: { label: 'main', windowLabel: 'main' } },
        plugins: { path: { sep: '\\\\', delimiter: ';' } },
        callbacks: {},
        transformCallback(cb, once) {
            const id = Math.floor(Math.random() * 1e9);
            window['_' + id] = (r) => { if (once) delete window['_' + id]; return cb && cb(r); };
            return id;
        },
        unregisterCallback(id) { delete window['_' + id]; },
        convertFileSrc(p) { return p; },
        async invoke(cmd, args, options) {
            shell.calls.push(cmd);
            if (cmd in known) return known[cmd](args, options);
            shell.unknown.push(cmd);
            if (cmd.startsWith('plugin:')) throw new Error('fake shell: no plugin ' + cmd);
            return null;
        },
    };
})();`;

/** Every WebSocket the page opens; a stamp per document (a reload or a real
 *  navigation makes a new one); every anchor download the page clicks. */
const RECORDERS = `(() => {
    window.__docStamp = Math.random().toString(36).slice(2);
    window.__sockets = [];
    const Native = window.WebSocket;
    window.WebSocket = class extends Native {
        constructor(...a) { super(...a); window.__sockets.push(this); }
    };
    // Every key press: where it was aimed, and whether anything had claimed
    // it by the end of its dispatch (read a tick later).
    window.__keyLog = [];
    window.addEventListener('keydown', e => {
        const t = e.target;
        const rec = { key: e.key, target: t === document.body ? 'body' : (t && t.tagName ? t.tagName.toLowerCase() + (typeof t.className === 'string' && t.className ? '.' + t.className.split(' ')[0] : '') : String(t)) };
        window.__keyLog.push(rec);
        setTimeout(() => { rec.prevented = e.defaultPrevented; }, 0);
    }, true);
    window.__anchorDownloads = [];
    const click = HTMLAnchorElement.prototype.click;
    HTMLAnchorElement.prototype.click = function () {
        if (this.hasAttribute('download')) window.__anchorDownloads.push(this.download || this.href);
        return click.call(this);
    };
})();`;

// ---------------------------------------------------------------------------
// Preflight: a walk against nothing must not pass by default.

const health = await fetch(`${API}/`).then(r => r.status).catch(e => String(e));
ck('preflight: the throwaway backend answers GET /', health === 200, `status ${health}`);
const index = await fetch(`${APP}/`).then(r => r.text()).catch(() => '');
ck('preflight: the built bundle is served', /assets\/index-[\w-]+\.js/.test(index));
const appUrl = await fetch(`${API}/config`).then(r => r.json()).then(b => b.app_url ?? null).catch(() => null);
ck('preflight: the backend has an APP_URL (GET /config app_url), so Invite People gives out a link',
    typeof appUrl === 'string' && /^https?:\/\//.test(appUrl), String(appUrl));
ck('preflight: APP_URL is NOT the address the page is on, so only GET /config can say a link is this server\'s',
    typeof appUrl === 'string' && new URL(appUrl).origin !== new URL(APP).origin, `${appUrl} vs ${APP}`);
if (failures) {
    console.log(`\n${failures} FAIL — nothing to walk`);
    process.exit(1);
}

const browser = await chromium.launch({ args: [
    '--mute-audio',                          // a walk never makes a sound
    '--use-fake-device-for-media-stream',    // and never opens a real microphone or camera
    '--use-fake-ui-for-media-stream',
] });

const pageErrors = [];
const nativeDialogs = [];
function watch(page, tag) {
    // Under the shell a question is in the page (api/appDialogs.ts). A native dialog
    // here is a call that went around it, on the path that stops push-to-talk.
    page.on('dialog', d => { nativeDialogs.push(`${tag}: ${d.message()}`); d.accept().catch(() => {}); });
    page.on('pageerror', e => { pageErrors.push(`${tag}: ${String(e).slice(0, 300)}`); console.log(`[pageerror ${tag}]`, String(e).slice(0, 300)); });
    page.on('console', m => { if (m.type() === 'error') console.log(`[console.error ${tag}]`, m.text().slice(0, 200)); });
    page.on('response', r => { if (r.status() >= 400) console.log(`[http ${tag}] ${r.status()} ${r.request().method()} ${r.url().slice(0, 160)}`); });
}

/** Púca's own onboarding overlays swallow clicks; none of them is under test. */
async function clearOnboarding(page) {
    if (await page.locator('.recovery-confirm input[type="checkbox"]').count()) {
        await page.check('.recovery-confirm input[type="checkbox"]').catch(() => {});
        await page.click('.recovery-done-btn').catch(() => {});
    }
    await page.click('.recovery-reminder-actions .recovery-done-btn', { timeout: 1500 }).catch(() => {});
    await page.click('.welcome-popup-close', { timeout: 1500 }).catch(() => {});
}

// ---- Notes-inside-the-app, as one predicate (run on the desktop AND the web) --
const notesInsideApp = page => page.evaluate(() => {
    const view = document.querySelector('.notes-desktop-view');
    const app = view && view.querySelector('.notes-app.embedded');
    if (!view || !app || view.hasAttribute('inert')) return false;
    const r = app.getBoundingClientRect();
    return location.pathname === '/chat'
        && document.querySelector('.chat-container') !== null
        && getComputedStyle(view).visibility === 'visible'
        && r.width > 0 && r.height > 0;
});

const appSocket = page => page.evaluate(() => {
    const ws = (window.__sockets || []).filter(s => /\/ws(\?|$)/.test(s.url));
    const last = ws[ws.length - 1];
    return { count: ws.length, open: !!last && last.readyState === 1 };
});

/** Paste a real ClipboardEvent at the element a person would be typing in. */
const pasteText = (page, selector, text) => page.evaluate(([sel, t]) => {
    const el = document.querySelector(sel);
    if (!el) throw new Error(`no ${sel}`);
    el.focus();
    const dt = new DataTransfer();
    dt.setData('text/plain', t);
    el.dispatchEvent(new ClipboardEvent('paste', { bubbles: true, cancelable: true, clipboardData: dt }));
}, [selector, text]);

// =============================================================================
// 1. The desktop app: sign up through Púca, with the fake shell in place
// =============================================================================
const ctx = await browser.newContext({ viewport: { width: 1280, height: 800 }, hasTouch: false, isMobile: false });
await ctx.addInitScript(FAKE_SHELL);
await ctx.addInitScript(RECORDERS);
const page = await ctx.newPage();
watch(page, 'desktop');
let mainFrameNavigations = 0;
page.on('framenavigated', f => { if (f === page.mainFrame()) mainFrameNavigations++; });
const notesChunkRequests = [];
page.on('request', rq => { if (/NotesDesktopView-[\w-]+\.js/.test(rq.url())) notesChunkRequests.push(rq.url()); });

await page.goto(`${APP}/login`);
await page.waitForSelector('.toggle-mode', { timeout: 20000 });
await page.click('.toggle-mode');
await page.fill('#username', username);
await page.fill('#password', password);
await page.click('button[type="submit"]');
const signedIn = await page.waitForURL('**/chat', { timeout: 30000 }).then(() => true).catch(() => false);
ck('sign-up: through the main app, onto /chat', signedIn, page.url());
await sleep(800);
await clearOnboarding(page);
ck('shell: the app believes it is the desktop app, and talks to the shell',
    await page.evaluate(() => '__TAURI_INTERNALS__' in window && window.__shell.calls.length > 0),
    (await page.evaluate(() => [...new Set(window.__shell.calls)].join(','))).slice(0, 200));

// A server, so there is a channel to go to and a message to keep.
await page.locator('.server-icon.add-server').click({ timeout: 5000 });
await page.locator('.template-card').first().click({ timeout: 5000 });
await page.locator('.audience-card').first().click({ timeout: 5000 });
await page.locator('.server-name-input input').fill(SERVER);
await page.locator('.wizard-actions .create-btn').click();
const inChannel = await page.waitForSelector('.message-textarea', { timeout: 20000 }).then(() => true).catch(() => false);
ck('setup: a server of our own, its text channel open', inChannel);
await clearOnboarding(page);
await page.locator('.message-textarea').fill(MESSAGE);
await page.keyboard.press('Enter');
const posted = await page.waitForSelector(`.message:has-text("${MESSAGE}")`, { timeout: 15000 }).then(() => true).catch(() => false);
ck('setup: a message posted in the channel', posted);
ck('Notes\' chunk is not fetched before it is asked for', notesChunkRequests.length === 0, notesChunkRequests.join(','));

// =============================================================================
// 1b. Links in a message: an invite to this server opens Púca's own Join
//     dialog; an ordinary link leaves through the shell, once
// =============================================================================
// The invite exactly as the app gives it out: Invite People → Generate → the
// link it shows (inviteLink(code, GET /config's app_url)).
await page.locator(`.server-icons .server-icon[title="${SERVER}"]`).click({ button: 'right' });
await page.locator('.server-context-menu .context-menu-item', { hasText: 'Invite People' }).click({ timeout: 5000 });
await page.click('.invite-create-btn', { timeout: 5000 });
const inviteShown = (await page.locator('.invite-item .invite-code').first().innerText({ timeout: 10000 }).catch(() => '')).trim();
const inviteParts = /^(https?:\/\/.+)\/invite\/([A-Za-z0-9_-]+)$/.exec(inviteShown);
ck('invite: Invite People gives out a link on the web app\'s address', !!inviteParts && inviteParts[1] === appUrl, inviteShown);
await page.click('.invite-modal-close');
const INVITE = inviteParts ? inviteShown : `${appUrl}/invite/missing`;
const CODE = inviteParts ? inviteParts[2] : 'missing';
const OTHER = 'https://example.org/walk-docs';
await page.locator('.message-textarea').fill(`Join us: ${INVITE} — and the docs: ${OTHER}`);
await page.keyboard.press('Enter');
const linkMessage = page.locator('.message', { hasText: 'Join us:' }).first();
await linkMessage.waitFor({ timeout: 15000 }).catch(() => {});
const inviteAnchor = linkMessage.locator(`a.message-link[href="${INVITE}"]`);
const otherAnchor = linkMessage.locator(`a.message-link[href="${OTHER}"]`);
ck('links: the message shows the invite and the ordinary address as links',
    await inviteAnchor.count() === 1 && await otherAnchor.count() === 1,
    `${await inviteAnchor.count()} invite, ${await otherAnchor.count()} other`);
const shellOpened = () => page.evaluate(() => [...window.__shell.opened]);
const railIcons = () => page.locator('.server-icons .server-icon').count();
const railBefore = await railIcons();
const openedBeforeInvite = (await shellOpened()).length;
const stampBeforeInvite = await page.evaluate(() => window.__docStamp);

await inviteAnchor.click();
const joinShown = await page.waitForSelector('.join-modal', { timeout: 5000 }).then(() => true).catch(() => false);
ck('invite link: opens Púca\'s own Join a Server dialog', joinShown);
// The dialog mounts, then fills its field from the code (an effect): wait
// for the value rather than read the first frame.
ck('invite link: the code is filled in',
    await until(page, c => document.querySelector('.join-modal .invite-input-group input')?.value === c, CODE, 5000),
    await page.inputValue('.join-modal .invite-input-group input').catch(() => 'no field'));
const joinLookedUp = await page.waitForSelector(`.join-modal .invite-preview h3:text-is("${SERVER}")`, { timeout: 10000 }).then(() => true).catch(() => false);
ck('invite link: and looked up — the dialog names the server, with Join Server', joinLookedUp
    && await page.locator('.join-modal .join-btn.primary', { hasText: 'Join Server' }).count() === 1);
await sleep(300);
const afterInvite = await shellOpened();
ck('invite link: NOTHING handed to the shell — no browser', afterInvite.length === openedBeforeInvite, JSON.stringify(afterInvite));
ck('invite link: still the same page, still /chat', await page.evaluate(s => window.__docStamp === s && location.pathname === '/chat', stampBeforeInvite));
await shot(page, 'invite-join-dialog');
// No dialog, nothing to press: a FAIL line below, not a crash here.
const joinPressed = joinLookedUp && await page.locator('.join-modal .join-btn.primary').click({ timeout: 5000 }).then(() => true).catch(() => false);
const joinClosed = await page.waitForSelector('.join-modal', { state: 'detached', timeout: 10000 }).then(() => true).catch(() => false);
ck('invite to a server you are in: Join Server closes the dialog and lists the server ONCE',
    joinPressed && joinClosed && await page.locator(`.server-icons .server-icon[title="${SERVER}"]`).count() === 1 && await railIcons() === railBefore,
    `${await railIcons()} rail icons, were ${railBefore}`);

// A point that is really the link's, with the toolbar showing: at 1280x800 the hover
// toolbar can cover its middle, and it wraps where the walk's random names put it.
await linkMessage.hover();
const otherPoint = await otherAnchor.evaluate(el => {
    for (const r of el.getClientRects()) {
        const y = r.top + r.height / 2;
        for (let x = r.left + 2; x < r.right; x += 6) if (el.contains(document.elementFromPoint(x, y))) return { x, y };
    }
    return null;
});
ck('ordinary link: some of it can be clicked', otherPoint !== null);
await page.mouse.click(otherPoint.x, otherPoint.y);
await until(page, n => window.__shell.opened.length > n, openedBeforeInvite, 5000);
await sleep(500);
const afterOther = (await shellOpened()).slice(openedBeforeInvite);
ck('ordinary link: exactly one open_external, with its URL', afterOther.length === 1 && afterOther[0] === OTHER, JSON.stringify(afterOther));
ck('ordinary link: no Join dialog', await page.locator('.join-modal').count() === 0);

// =============================================================================
// 2. Tasks & notes → Púca Notes, inside the app
// =============================================================================
const before = await page.evaluate(() => ({ path: location.pathname, stamp: window.__docStamp }));
const sockBefore = await appSocket(page);
ck('setup: the app\'s WebSocket is open before Notes opens', sockBefore.open, JSON.stringify(sockBefore));
const navBefore = mainFrameNavigations;

await page.click('.server-icon.notes-self');
const appeared = await page.waitForSelector('.notes-desktop-view:not([inert]) .notes-app.embedded', { timeout: 20000 }).then(() => true).catch(() => false);
ck('rail: Tasks & notes opens Púca Notes', appeared);
await page.waitForSelector('.notes-desktop-view .notes-empty', { timeout: 15000 }).catch(() => {});
ck('notes: inside the app — address, document and chat all still Púca\'s', await notesInsideApp(page));
const after = await page.evaluate(() => ({ path: location.pathname, stamp: window.__docStamp }));
ck('notes: location.pathname is unchanged', after.path === before.path && after.path === '/chat', `${before.path} → ${after.path}`);
ck('notes: no navigation and no reload (same document, no frame navigation)',
    after.stamp === before.stamp && mainFrameNavigations === navBefore, `navigations ${mainFrameNavigations - navBefore}`);
const sockAfter = await appSocket(page);
ck('notes: the same WebSocket is still open — no new one', sockAfter.open && sockAfter.count === sockBefore.count, JSON.stringify(sockAfter));
ck('notes: its chunk was fetched once asked for', notesChunkRequests.length === 1, notesChunkRequests.join(','));
ck('notes: the rail button shows it as the view on screen', await page.locator('.server-icon.notes-self.active').count() === 1);
ck('notes: notes.css is the FIRST stylesheet in <head>', await page.evaluate(() => {
    const first = document.head.querySelector('style, link[rel="stylesheet"]');
    return !!first && first.hasAttribute('data-notes-desktop') && document.head.querySelectorAll('style[data-notes-desktop]').length === 1;
}));
ck('notes: the empty state', /Take a note/.test(await page.locator('.notes-desktop-view .notes-empty').innerText().catch(() => '')));
// What the two ring checks below would see if index.css won: a plain input
// focused in the same document wears its ring, so "no ring" is not vacuous.
control('a plain input focused in this document wears no ring', await page.evaluate(() => {
    const i = document.createElement('input');
    document.body.append(i);
    i.focus();
    const none = document.activeElement === i && getComputedStyle(i).outlineStyle === 'none';
    i.remove();
    return none;
}));
await shot(page, 'notes-open');

// =============================================================================
// 3. The composer, and an assistant's Markdown pasted into its title
// =============================================================================
const openComposer = async () => {
    await page.click('.notes-quickadd-collapsed');
    await until(page, () => document.activeElement?.closest('.notes-quickadd-item') != null, null, 5000);
};
await openComposer();
await page.fill('.notes-quickadd-title', 'Groceries');
const item = i => page.locator('.notes-quickadd-item input').nth(i);
await item(0).fill('Milk');
ck('composer: a focused item wears no ring of its own (as on Notes\' page)', await focusedWithoutRing(page, '.notes-quickadd-item input'));
await item(0).press('Enter');
await item(1).fill('Bread');
await item(1).press('Enter');
await item(2).fill('Eggs');
await page.getByRole('button', { name: 'Done' }).click();
const groceries = () => page.locator('.notes-card', { hasText: 'Groceries' });
await until(page, () => [...document.querySelectorAll('.notes-card')].some(c => c.textContent.includes('Groceries') && c.querySelectorAll('.notes-card-item').length === 3), null, 15000);
ck('composer: a note with its items, in typed order',
    (await groceries().locator('.notes-card-item-text').allInnerTexts()).join(',') === 'Milk,Bread,Eggs',
    (await groceries().locator('.notes-card-item-text').allInnerTexts()).join(','));

const ANSWER = [
    '## Set up the new router',
    '',
    'Here’s how to do it:',
    '',
    '1. **Unplug** the old router',
    '2. Plug the new one into the `WAN` port',
    '3. Wait for the *light* to turn green',
    '4. Log in at the admin page and change the password',
    '',
    'That’s it — you’re done!',
].join('\n');
const CLEAN = ['Unplug the old router', 'Plug the new one into the WAN port', 'Wait for the light to turn green', 'Log in at the admin page and change the password'];
await openComposer();
await pasteText(page, '.notes-quickadd-title', ANSWER);
const asked = await page.waitForSelector('.notes-paste-dialog', { timeout: 5000 }).then(() => true).catch(() => false);
ck('paste: an assistant\'s checklist in the title asks first', asked);
ck('paste: nothing is added before the answer', await page.locator('.notes-quickadd-item input').evaluateAll(els => els.every(e => e.value === '')));
ck('paste: the prompt lists the clean steps',
    (await page.locator('.notes-paste-line').allInnerTexts()).join('|') === CLEAN.join('|'),
    (await page.locator('.notes-paste-line').allInnerTexts()).join('|'));
ck('paste: the prompt is Notes\' own, in the view\'s layer',
    await page.locator('.notes-desktop-layer .notes-paste-dialog').count() === 1);
await shot(page, 'paste-prompt');
await page.getByRole('button', { name: 'Add 4 items' }).click();
await until(page, () => document.querySelectorAll('.notes-quickadd-item input').length === 4, null, 5000);
ck('paste: "Add 4 items" gives clean items — no numbers, no Markdown, no prose',
    (await page.locator('.notes-quickadd-item input').evaluateAll(els => els.map(e => e.value))).join('|') === CLEAN.join('|'),
    (await page.locator('.notes-quickadd-item input').evaluateAll(els => els.map(e => e.value))).join('|'));
ck('paste: the heading became the title', await page.inputValue('.notes-quickadd-title') === 'Set up the new router', await page.inputValue('.notes-quickadd-title'));
await page.getByRole('button', { name: 'Done' }).click();
const router = () => page.locator('.notes-card', { hasText: 'Set up the new router' });
await until(page, () => [...document.querySelectorAll('.notes-card')].some(c => c.textContent.includes('Set up the new router') && c.querySelectorAll('.notes-card-item').length === 4), null, 15000);
ck('paste: saved as a note with those four items',
    (await router().locator('.notes-card-item-text').allInnerTexts()).join('|') === CLEAN.join('|'));
// A new note goes first among the unpinned — nothing is pinned here, so to
// the very top: the note made second leads the grid, in the saved order
// Púca's own Tasks bar reads (the same code as Notes' page).
const cardTitles = async () => (await page.locator('.notes-card-title').allInnerTexts()).map(t => t.trim());
ck('new note: the note just made is at the top, above the one before it',
    (await cardTitles()).join('|') === 'Set up the new router|Groceries', (await cardTitles()).join('|'));

// ---- Search ------------------------------------------------------------------
await page.fill('.notes-search input', 'green');
await sleep(400);
ck('search: the focused box wears no ring inside its pill (as on Notes\' page)', await focusedWithoutRing(page, '.notes-search input'));
ck('search: finds the pasted note by an item',
    await page.locator('.notes-card').count() === 1 && await router().count() === 1,
    `${await page.locator('.notes-card').count()} card(s)`);
await page.click('button[aria-label="Clear search"]');
await until(page, () => document.querySelectorAll('.notes-card').length === 2, null, 5000);

// ---- Open the note: a colour and a label, then close it ----------------------
await router().click();
const opened = await page.waitForSelector('.notes-editor', { timeout: 10000 }).then(() => true).catch(() => false);
ck('editor: the note opens', opened);
ck('editor: portaled into the view\'s own layer, not the body', await page.locator('.notes-desktop-layer .notes-editor').count() === 1);
await page.click('.notes-editor-foot button[aria-label="Colour"]');
await page.waitForSelector('.notes-popover', { timeout: 5000 }).catch(() => {});
await page.click('.notes-swatch[data-color="mint"]');
ck('editor: the colour applies', await page.locator('.notes-editor[data-color="mint"]').count() === 1);
await page.keyboard.press('Escape');
await sleep(150);
ck('editor: Escape closes the colour popover, not the note', await page.locator('.notes-popover').count() === 0 && await page.locator('.notes-editor').count() === 1);
await page.click('.notes-editor-foot button[aria-label="Labels"]');
await page.waitForSelector('.notes-labels-new input', { timeout: 5000 }).catch(() => {});
await page.fill('.notes-labels-new input', 'Home');
await page.press('.notes-labels-new input', 'Enter');
await sleep(200);
ck('editor: a typed label is ticked', await page.locator('.notes-labels-list input:checked').count() === 1);
await page.keyboard.press('Escape');
await sleep(150);
await shot(page, 'editor');
await page.getByRole('button', { name: 'Close', exact: true }).click();
const closed = await page.waitForSelector('.notes-editor', { state: 'detached', timeout: 5000 }).then(() => true).catch(() => false);
ck('editor: the note closes', closed);
ck('card: the colour and the label show on the card',
    await router().getAttribute('data-color') === 'mint' && /Home/.test(await router().locator('.notes-card-foot').innerText().catch(() => '')));

// =============================================================================
// 4. To a channel and back: Notes kept, hidden, and still itself
// =============================================================================
await page.fill('.notes-search input', 'milk');
await sleep(400);
ck('setup: a search typed in Notes before leaving it', await page.locator('.notes-card').count() === 1 && await groceries().count() === 1);
await page.evaluate(() => { document.querySelector('.notes-app.embedded').__walkMark = 'kept'; });
const sockMid = await appSocket(page);

await page.click(`.server-icons .server-icon[title="${SERVER}"]`);
await page.waitForSelector('.notes-desktop-view[inert]', { timeout: 5000 }).catch(() => {});
ck('channel: Notes is hidden, not unmounted (inert, invisible, still there)', await page.evaluate(() => {
    const v = document.querySelector('.notes-desktop-view');
    return !!v && v.hasAttribute('inert') && getComputedStyle(v).visibility === 'hidden'
        && document.querySelector('.notes-app.embedded')?.__walkMark === 'kept';
}));
ck('channel: the chat is on screen', await page.locator('.message-textarea').isVisible().catch(() => false)
    && await page.locator(`.message:has-text("${MESSAGE}")`).isVisible().catch(() => false));
control('"Notes is inside the app" answers false while the chat is on screen', await notesInsideApp(page));

await page.click('.server-icon.notes-self');
await page.waitForSelector('.notes-desktop-view:not([inert])', { timeout: 5000 }).catch(() => {});
ck('back: Notes is on screen again', await notesInsideApp(page));
ck('back: the SAME shell, not a new one', await page.evaluate(() => document.querySelector('.notes-app.embedded')?.__walkMark === 'kept'));
ck('back: the search is still typed and still filtering',
    await page.inputValue('.notes-search input') === 'milk' && await page.locator('.notes-card').count() === 1);
const sockBack = await appSocket(page);
ck('back: still the same WebSocket, still open', sockBack.open && sockBack.count === sockMid.count, JSON.stringify(sockBack));
await page.click('button[aria-label="Clear search"]');
await until(page, () => document.querySelectorAll('.notes-card').length === 2, null, 5000);

// =============================================================================
// 5. Keys: Notes' shortcuts act on Notes, never from the chat
// =============================================================================
// Pressed with the focus on the page itself — the path a window-level
// shortcut listens on, and where each of these acts on Notes' own page. No
// search is typed now, so the composer is there for `c` to open.
const blur = () => page.evaluate(() => { if (document.activeElement instanceof HTMLElement) document.activeElement.blur(); });
/** Record anything Notes does in answer to a key, even for a moment: the
 *  composer opening, a dialog of its own (the shortcuts help), its search
 *  taking the focus. */
const watchNotesActs = () => page.evaluate(() => {
    const acted = window.__notesActed = [];
    const look = () => {
        if (document.querySelector('.notes-quickadd-open')) acted.push('composer');
        if (document.querySelector('.notes-desktop-view .notes-dialog')) acted.push('dialog');
    };
    window.__notesObserver?.disconnect();
    window.__notesObserver = new MutationObserver(look);
    window.__notesObserver.observe(document.querySelector('.notes-desktop-view'), { subtree: true, childList: true, attributes: true });
    document.querySelector('.notes-search input')?.addEventListener('focus', () => acted.push('search'));
    look();
});
const pressOnPage = async (keys) => {
    const from = await page.evaluate(() => window.__keyLog.length);
    for (const k of keys) {
        await blur();
        await page.keyboard.press(k);
        await sleep(300);
    }
    return page.evaluate(n => ({ acted: [...new Set(window.__notesActed)], keys: window.__keyLog.slice(n) }), from);
};

// On screen first: the positive control — the same keys DO act here.
await watchNotesActs();
const onScreenActs = [];
for (const k of ['c', '/', '?']) {
    const r = await pressOnPage([k]);
    onScreenActs.push(`${k}:${r.acted.join('+') || 'nothing'}`);
    await page.keyboard.press('Escape');
    await until(page, () => !document.querySelector('.notes-quickadd-open') && !document.querySelector('.notes-desktop-view .notes-dialog'), null, 3000);
    await watchNotesActs();
}
control('"c did nothing to Notes" answers false with Notes on screen', !onScreenActs[0].includes('composer'), onScreenActs[0]);
control('"/ did nothing to Notes" answers false with Notes on screen', !onScreenActs[1].includes('search'), onScreenActs[1]);
control('"? did nothing to Notes" answers false with Notes on screen', !onScreenActs[2].includes('dialog'), onScreenActs[2]);

// Then the chat: the very same presses reach the page, and Notes hears none.
await page.click(`.server-icons .server-icon[title="${SERVER}"]`);
await page.waitForSelector('.notes-desktop-view[inert]', { timeout: 5000 }).catch(() => {});
await watchNotesActs();
const inChat = await pressOnPage(['c', '/', '?']);
ck('keys: pressed in the chat with the focus on the page, as a shortcut would be',
    inChat.keys.length === 3 && inChat.keys.every(k => k.target === 'body'), JSON.stringify(inChat.keys));
ck('keys: c in the chat does not open Notes\' composer', !inChat.acted.includes('composer'), JSON.stringify(inChat));
ck('keys: / in the chat does not take focus into Notes\' search', !inChat.acted.includes('search'), JSON.stringify(inChat));
ck('keys: ? in the chat does not open Notes\' help', !inChat.acted.includes('dialog'), JSON.stringify(inChat));
await page.evaluate(() => window.__notesObserver?.disconnect());
// Whatever the chat did with those keys is the chat's; leave its box empty.
await page.locator('.message-textarea').fill('');
await page.keyboard.press('Escape');

// =============================================================================
// 6. A chat toast still appears — in Púca's own container
// =============================================================================
/** Which React root rendered the toast container: Púca's (#root) or Notes'
 *  (the view's own root). Both portal to the body, so only the owner tells a
 *  second sink inside Notes from Púca's own. */
const toastOwner = () => page.evaluate(() => {
    const el = document.querySelector('.message-toasts');
    if (!el) return 'none';
    const key = Object.keys(el).find(k => k.startsWith('__reactFiber$'));
    let f = key ? el[key] : null;
    while (f && f.tag !== 3) f = f.return;    // 3 = HostRoot
    const container = f?.stateNode?.containerInfo;
    if (!container) return 'unknown';
    if (container.closest?.('.notes-desktop-view')) return 'notes';
    return container.id === 'root' ? 'app' : `other:${container.id || container.className}`;
});
await page.locator('.message', { hasText: MESSAGE }).first().click({ button: 'right' });
await page.locator('.context-menu-item', { hasText: 'Save to Notes' }).click({ timeout: 5000 });
await page.waitForSelector('.save-note-row', { timeout: 10000 }).catch(() => {});
await page.locator('.save-note-row', { hasText: 'Groceries' }).click({ timeout: 10000 });
await page.click('.save-note-go');
const toast = await page.waitForSelector('.message-toast:has-text("Saved to")', { timeout: 10000 }).then(() => true).catch(() => false);
ck('toast: the chat\'s "Saved to …" toast appears', toast);
ck('toast: in one toast container, on the body — not inside Notes', await page.evaluate(() => {
    const all = document.querySelectorAll('.message-toasts');
    return all.length === 1 && all[0].parentElement === document.body && !all[0].closest('.notes-desktop-view');
}));
const chatToastOwner = await toastOwner();
ck('toast: the container is Púca\'s own, not a second sink of Notes\'', chatToastOwner === 'app', chatToastOwner);
await shot(page, 'chat-toast');
await page.locator('.message-toast', { hasText: 'Saved to' }).click();
await page.waitForSelector('.notes-desktop-view:not([inert])', { timeout: 5000 }).catch(() => {});
ck('toast: clicking "Saved to …" opens Notes', await notesInsideApp(page));
const arrived = await until(page, (m) => [...document.querySelectorAll('.notes-card')].some(c => c.textContent.includes('Groceries') && c.textContent.includes(m)), MESSAGE, 20000);
ck('toast: the kept message is in the note — Notes stayed live while hidden', arrived);

// =============================================================================
// 6b. A puca:// invite link from outside the app (the shell's deep-link event)
// =============================================================================
// An invite, made the way a person makes one: Invite People -> Generate.
// Whatever the backend's APP_URL, the text shown ends in the code.
await page.locator(`.server-icons .server-icon[title="${SERVER}"]`).click({ button: 'right' });
await page.locator('.server-context-menu .context-menu-item', { hasText: 'Invite People' }).click({ timeout: 5000 });
await page.click('.invite-create-btn', { timeout: 5000 });
const deepInviteShown = (await page.locator('.invite-item .invite-code').first().innerText({ timeout: 10000 }).catch(() => '')).trim();
await page.click('.invite-modal-close').catch(() => {});
await page.waitForSelector('.invite-modal-close', { state: 'detached', timeout: 5000 }).catch(() => {});
const DEEP_CODE = (/([A-Za-z0-9_-]{4,64})$/.exec(deepInviteShown) || [])[1] || 'missing';
ck('deep link: setup - an invite of our own to open', DEEP_CODE !== 'missing', deepInviteShown);
const API_HOST = new URL(API).hostname;
const inviteRequests = [];
const onInviteRequest = rq => { if (/\/invites\//.test(rq.url())) inviteRequests.push(`${rq.method()} ${new URL(rq.url()).pathname}`); };
page.on('request', onInviteRequest);
const deepEmit = (payload) => page.evaluate(p => window.__shell.emit('deep-link-invite', p), payload);
ck('deep link: the page listens for the shell\'s event, and asked for a launch link at boot',
    await page.evaluate(() => window.__shell.listeners.some(l => l.event === 'deep-link-invite') && window.__shell.calls.includes('deep_link_take')));
const deepStamp = await page.evaluate(() => window.__docStamp);

// Refused links first: nothing may open, nothing may be looked up.
let heardBad = 0;
for (const bad of ['puca://invite/abc', `puca://invite/${DEEP_CODE}?host=${API_HOST}&next=/chat`, 'javascript:alert(1)', `puca://settings/${DEEP_CODE}`]) {
    heardBad += await deepEmit(bad);
}
await sleep(1500);
ck('deep link: refused links - heard, and nothing opened, nothing looked up',
    heardBad >= 4 && await page.locator('.join-modal, .deep-link-notice').count() === 0 && inviteRequests.length === 0,
    `${heardBad} heard, ${JSON.stringify(inviteRequests)}`);

// A valid link for this server: Join a Server, code in, looked up.
const heardGood = await deepEmit(`puca://invite/${DEEP_CODE}?host=${API_HOST}`);
const deepJoin = await page.waitForSelector(`.join-modal .invite-preview h3:text-is("${SERVER}")`, { timeout: 10000 }).then(() => true).catch(() => false);
ck('deep link: a valid link opens Join a Server with the code looked up', heardGood >= 1 && deepJoin
    && await page.inputValue('.join-modal .invite-input-group input').catch(() => '') === DEEP_CODE,
    await page.inputValue('.join-modal .invite-input-group input').catch(() => 'no dialog'));
await sleep(800);
ck('deep link: looked up once, and NOT joined - Join Server is still the person\'s to press',
    inviteRequests.filter(r => r.startsWith('GET ')).length === 1 && !inviteRequests.some(r => /join/.test(r))
    && await page.locator('.join-modal .join-btn.primary', { hasText: 'Join Server' }).count() === 1,
    JSON.stringify(inviteRequests));
ck('deep link: the same page, still /chat - no navigation', await page.evaluate(s => window.__docStamp === s && location.pathname === '/chat', deepStamp));
await shot(page, 'deep-link-join');
await page.click('.join-modal .join-modal-close', { timeout: 5000 }).catch(() => {});
await page.waitForSelector('.join-modal', { state: 'detached', timeout: 5000 }).catch(() => {});

// A link for ANOTHER server's web app: the message, never a lookup here.
// Which message depends on what this backend says its web app is (GET
// /config app_url): named, and example.com is another server; not named
// (no APP_URL), and the app cannot check — it must say THAT, not call an
// invite that may be its own server's "another server".
const walkAppUrl = await fetch(`${API}/config`).then(r => r.json()).then(b => b?.app_url ?? null).catch(() => null);
const lookupsBefore = inviteRequests.length;
await deepEmit(`puca://invite/${DEEP_CODE}?host=example.com`);
const otherNotice = await page.waitForSelector('.deep-link-notice', { timeout: 10000 }).then(() => true).catch(() => false);
const otherText = await page.locator('.deep-link-notice').innerText().catch(() => '');
if (walkAppUrl) {
    ck('deep link: another server\'s invite says so, by name',
        otherNotice && /This invite is for example\.com, not the server this app is signed in to\./.test(otherText), otherText.slice(0, 160));
} else {
    ck('deep link: with no APP_URL to compare, it says it could not check - never "another server"',
        otherNotice && /comes from example\.com, but the server this app is signed in to does not say what its web address is/.test(otherText)
        && !/not the server this app/.test(otherText), otherText.slice(0, 160));
}
await sleep(500);
ck('deep link: another server\'s invite opens no Join dialog and looks nothing up',
    await page.locator('.join-modal').count() === 0 && inviteRequests.length === lookupsBefore, JSON.stringify(inviteRequests.slice(lookupsBefore)));
await shot(page, 'deep-link-other-server');
await page.locator('.deep-link-notice button', { hasText: 'OK' }).click({ timeout: 5000 }).catch(() => {});
await page.waitForSelector('.deep-link-notice', { state: 'detached', timeout: 5000 }).catch(() => {});
page.off('request', onInviteRequest);
ck('deep link: afterwards, Notes is still open inside the app', await notesInsideApp(page));

// An invite to a server you are ALREADY in — this walk's own server, the
// likeliest first real use of a link from outside. The REAL backend answers
// Join Server with 200 and the plain text "Already a member"; the app must
// switch to that server and list it once, where it used to list the string
// as a server and crash the rail (server.name.charAt) to the error screen.
await deepEmit(`puca://invite/${DEEP_CODE}?host=${API_HOST}`);
const memberDialog = await page.waitForSelector(`.join-modal .invite-preview h3:text-is("${SERVER}")`, { timeout: 10000 }).then(() => true).catch(() => false);
const memberAnswer = page.waitForResponse(r => r.request().method() === 'POST' && /\/invites\/[^/]+\/join$/.test(new URL(r.url()).pathname), { timeout: 10000 })
    .then(async r => `${r.status()} ${await r.text()}`).catch(() => 'no answer');
await page.click('.join-modal .join-btn.primary', { timeout: 5000 }).catch(() => {});
const memberAnswered = await memberAnswer;
await page.waitForSelector('.join-modal', { state: 'detached', timeout: 5000 }).catch(() => {});
await sleep(800);
const railAfterJoin = await page.evaluate(() => [...document.querySelectorAll('.server-icons .server-icon')].map(e => e.getAttribute('title')));
ck('deep link: Join Server on an invite to a server you are in - the server answers "Already a member"',
    memberDialog && memberAnswered === '200 Already a member', memberAnswered);
ck('deep link: ...and the app switches to it, lists it once, and does not crash',
    await page.locator('text=Something went wrong').count() === 0
    && railAfterJoin.filter(t => t === SERVER).length === 1 && !railAfterJoin.includes('Already a member')
    && await page.locator(`.server-icons .server-icon.active[title="${SERVER}"]`).count() === 1,
    JSON.stringify(railAfterJoin));
await page.click('.server-icon.notes-self', { timeout: 5000 }).catch(() => {});
await page.waitForSelector('.notes-desktop-view:not([inert])', { timeout: 5000 }).catch(() => {});
ck('deep link: Notes opens again from the rail', await notesInsideApp(page));

// =============================================================================
// 7. Export, through the shell
// =============================================================================
await page.click('button[aria-label="Account and settings"]');
await page.waitForSelector('.notes-menu', { timeout: 5000 }).catch(() => {});
ck('menu: no "Open Púca" inside Púca', await page.locator('.notes-menu', { hasText: 'Open Púca' }).count() === 0);
const downloads = [];
page.on('download', d => downloads.push(d.suggestedFilename()));
await page.getByRole('button', { name: 'Export notes as Markdown' }).click();
await until(page, () => window.__shell.saves.length > 0, null, 10000);
const shellState = await page.evaluate(() => ({ saves: window.__shell.saves, dialogs: window.__shell.dialogs, anchors: window.__anchorDownloads }));
const save = shellState.saves[0];
/** The export check: one raw write through the shell whose bytes hold `want`. */
const exportHas = (want) => shellState.saves.length === 1 && !!save && save.raw && want.every(w => save.text.includes(w));
ck('export: the Save As dialog is asked first, with the export\'s name',
    shellState.dialogs.length === 1 && /^puca-notes-\d{4}-\d{2}-\d{2}\.md$/.test(shellState.dialogs[0]?.suggestedName ?? ''),
    JSON.stringify(shellState.dialogs));
ck('export: written through attachment_save, with the notes in the bytes',
    exportHas(['# Groceries', '- [ ] Milk', '- [ ] Bread', '- [ ] Eggs', MESSAGE, '# Set up the new router', '- [ ] Unplug the old router', 'labels: Home']),
    save ? save.text.slice(0, 160).replace(/\n/g, '\\n') : 'no write');
control('the export check answers false for text that is in no note', exportHas(['Not a note in this account']));
ck('export: the chosen folder and name, outside ASCII, arrive whole',
    !!save && /^[\x20-\x7e]*$/.test(save.headers['x-dest-path'] ?? '') && decodeURIComponent(save.headers['x-dest-path'] ?? '') === SAVE_AS,
    save ? save.headers['x-dest-path'] : 'no write');
await sleep(500);
ck('export: never a browser download', shellState.anchors.length === 0 && downloads.length === 0,
    JSON.stringify({ anchors: shellState.anchors, downloads }));
const savedToast = await page.waitForSelector('.message-toast:has-text("not encrypted")', { timeout: 5000 }).then(() => true).catch(() => false);
ck('export: Notes\' toast says where, in Púca\'s container', savedToast && await page.evaluate((where) => {
    const t = [...document.querySelectorAll('.message-toasts .message-toast')].find(x => x.textContent.includes('not encrypted'));
    return !!t && t.textContent.includes(where) && !t.closest('.notes-desktop-view');
}, SAVE_AS) && await toastOwner() === 'app');
await page.keyboard.press('Escape');

// =============================================================================
// 7b. The same invite, in a note: the Join dialog opens over Notes
// =============================================================================
// A link in a note is NoteLinkText's, which stops the click on its way up so
// a tap on it does not also edit the row — the very case a router listening
// in the bubble phase would never have seen.
await page.waitForSelector('.notes-menu', { state: 'detached', timeout: 3000 }).catch(() => {});
await openComposer();
await page.fill('.notes-quickadd-title', 'Invite note');
await item(0).fill(`Join ${INVITE}`);
await page.getByRole('button', { name: 'Done' }).click();
await until(page, () => [...document.querySelectorAll('.notes-card')].some(c => c.textContent.includes('Invite note')), null, 15000);
await page.locator('.notes-card', { hasText: 'Invite note' }).locator('.notes-card-title').click();
await page.waitForSelector('.notes-editor', { timeout: 10000 }).catch(() => {});
const noteInvite = page.locator(`.notes-editor a.note-link[href="${INVITE}"]`);
ck('note: the invite in an item is a link in the open note', await noteInvite.count() === 1, `${await noteInvite.count()} link(s)`);
const openedBeforeNote = (await shellOpened()).length;
await noteInvite.click({ timeout: 5000 }).catch(() => {});
const noteJoin = await page.waitForSelector(`.join-modal .invite-preview h3:text-is("${SERVER}")`, { timeout: 10000 }).then(() => true).catch(() => false);
ck('note: clicking it opens the Join a Server dialog with the code looked up',
    noteJoin && await page.inputValue('.join-modal .invite-input-group input').catch(() => '') === CODE);
ck('note: the dialog is over Notes, and the note is still open under it',
    await notesInsideApp(page) && await page.locator('.notes-editor').count() === 1 && await page.evaluate(() => {
        const dlg = document.querySelector('.join-modal');
        if (!dlg) return false;
        const r = dlg.getBoundingClientRect();
        const top = document.elementFromPoint(r.left + r.width / 2, r.top + 20);
        return !!top && dlg.contains(top);
    }));
await sleep(300);
ck('note: nothing handed to the shell', (await shellOpened()).length === openedBeforeNote, JSON.stringify((await shellOpened()).slice(openedBeforeNote)));
await shot(page, 'note-invite-join');
const noteJoinClosed = noteJoin && await page.click('.join-modal .join-modal-close', { timeout: 5000 }).then(() => true).catch(() => false);
await page.waitForSelector('.join-modal', { state: 'detached', timeout: 5000 }).catch(() => {});
ck('note: closing the dialog leaves the note open, in Notes',
    noteJoinClosed && await page.locator('.join-modal').count() === 0 && await page.locator('.notes-editor').count() === 1 && await notesInsideApp(page));
await page.getByRole('button', { name: 'Close', exact: true }).click({ timeout: 5000 }).catch(() => {});
await page.waitForSelector('.notes-editor', { state: 'detached', timeout: 5000 }).catch(() => {});

// =============================================================================
// 7c. A question, in the page: Discard on a note with text in it
//
// Cancel is a press outside the composer's root, whose own listener saves and closes
// on one (QuickAdd's outside press). That is why a press in the question stays in it,
// and only this walk has the real composer under the real question.
await openComposer();
await page.fill('.notes-quickadd-title', 'Asked about');
// Only text, a picture or a recording is worth a question: a title alone is not.
await page.click('button[aria-label="Text note"]');
await page.fill('.notes-quickadd-body', 'Words worth asking about');
await page.click('button[aria-label="Discard note"]');
const discardAsked = await page.waitForSelector('dialog.app-question', { timeout: 5000 }).then(() => true).catch(() => false);
ck('discard: asks in the page, in the top layer', discardAsked
    && await page.evaluate(() => document.querySelector('dialog.app-question')?.matches(':modal') === true));
const discardNative = nativeDialogs.length;
ck('discard: nothing is discarded while it is open', await page.inputValue('.notes-quickadd-title') === 'Asked about');
await page.locator('dialog.app-question .app-question-btn', { hasText: 'Cancel' }).click();
await until(page, () => !document.querySelector('dialog.app-question'), null, 3000);
await sleep(500); // the composer's own close is async: give it the time to happen
ck('discard: Cancel keeps the composer, open, with its text, and saves nothing',
    await page.locator('.notes-quickadd-open').count() === 1 && await page.inputValue('.notes-quickadd-title') === 'Asked about');
await page.click('button[aria-label="Discard note"]');
await page.waitForSelector('dialog.app-question', { timeout: 5000 });
await page.locator('dialog.app-question .app-question-ok').click();
await until(page, () => !document.querySelector('.notes-quickadd-open') && !document.querySelector('dialog.app-question'), null, 3000);
ck('discard: OK closes it', await page.locator('.notes-quickadd-open').count() === 0);
await sleep(300);
ck('discard: and it left no note behind', await page.locator('.notes-desktop-view').getByText('Asked about', { exact: true }).count() === 0);
ck('discard: no native dialog on the way', nativeDialogs.length === discardNative && nativeDialogs.length === 0, nativeDialogs.join(' | '));

// =============================================================================
// 7d. Sticky notes (docs/STICKY_NOTES.md): a note in a window of its own
//
// The popups here are real same-origin windows of this headless browser, as
// WebView2's are of the main page: the main realm draws the note into them.
// Nothing opens on the desktop.
const sticky = () => page.evaluate(() => window.__shell.sticky.map(e => JSON.stringify(e)));
// Ctrl+N and Ctrl+W are THIS browser's own reserved shortcuts: pressed in a
// headless Chromium popup, Chromium itself opens a window or closes the popup,
// whatever the page does (a check passed vacuously on that once). WebView2 has
// no tabs and reserves neither, so in the app they reach the page. They are
// delivered to the page here as the page would receive them in WebView2.
const pageKey = (p, key) => p.evaluate(k => {
    const t = document.activeElement || document.body;
    t.dispatchEvent(new KeyboardEvent('keydown', { key: k, ctrlKey: true, bubbles: true, cancelable: true }));
}, key);
const stickyLog = async () => (await sticky()).map(e => JSON.parse(e));
const hotkeyAtBoot = (await stickyLog()).filter(e => e[0] === 'hotkey');
ck('sticky: the shortcut is registered as Win+Shift+N while signed in',
    hotkeyAtBoot.some(e => e[1] && e[1].keyCode === 0x4E && e[1].win === true && e[1].shift === true && !e[1].ctrl && !e[1].alt),
    JSON.stringify(hotkeyAtBoot));
control('"a sticky window exists" answers false before one is asked for', ctx.pages().length > 1, `${ctx.pages().length} page(s)`);
if (!await notesInsideApp(page)) await page.click('.server-icon.notes-self');
await until(page, () => !!document.querySelector('.notes-desktop-view .notes-card'), null, 10000);
await router().click({ button: 'right' });
const stickyItem = page.locator('.context-menu-item', { hasText: 'Open as sticky note' });
ck('sticky: the note\'s menu offers Open as sticky note', await stickyItem.count() === 1);
const firstPopup = ctx.waitForEvent('page', { timeout: 10000 }).catch(() => null);
await stickyItem.click().catch(() => {});
const sp1 = await firstPopup;
ck('sticky: a window opens', !!sp1);
const log1 = await stickyLog();
const bindAt = log1.findIndex(e => e[0] === 'bind');
const openAt = log1.findIndex(e => e[0] === 'open');
ck('sticky: the shell is asked to bind slot 1 to this note BEFORE the window, at about:blank#puca-sticky-1',
    bindAt >= 0 && openAt > bindAt && log1[openAt][1] === 'about:blank#puca-sticky-1'
        && log1[bindAt][1].slot === 1 && /^\d+\/list:\d+$/.test(log1[bindAt][1].place) && log1[bindAt][1].focus === true,
    JSON.stringify(log1.slice(0, 4)));
const routerPlace = bindAt >= 0 ? log1[bindAt][1].place : '';
if (sp1) await sp1.waitForSelector('[data-testid="sticky-note"]', { timeout: 10000 }).catch(() => {});
ck('sticky: the note is drawn in that window, items and all',
    !!sp1 && await until(sp1, (items) => items.every(i => document.querySelector('[data-testid="sticky-note"]')?.textContent.includes(i)), CLEAN, 10000),
    sp1 ? (await sp1.locator('body').innerText().catch(() => '')).slice(0, 200) : 'no window');
ck('sticky: nothing of it in Púca\'s own document', await page.locator('[data-testid="sticky-note"]').count() === 0);
const looks = sp1 ? await sp1.evaluate(() => ({
    theme: document.documentElement.getAttribute('data-theme'),
    sheets: document.querySelectorAll('style, link[rel="stylesheet"]').length,
    bg: getComputedStyle(document.querySelector('.sticky-note')).backgroundImage,
})) : null;
const mainTheme = await page.evaluate(() => document.documentElement.getAttribute('data-theme'));
ck('sticky: dressed as the app — its theme and its stylesheets', !!looks && looks.theme === mainTheme && looks.sheets > 1,
    JSON.stringify({ looks, mainTheme }));
ck('sticky: wearing the note\'s colour (mint, set earlier)', !!sp1 && await sp1.locator('.sticky-note[data-color="mint"]').count() === 1);

// Ctrl+B in the sticky note, and the grid's card in bold: one data layer.
if (sp1) {
    await sp1.click('.sticky-content textarea').catch(() => {});
    await sp1.keyboard.type('Remember the spare cable');
    await sp1.evaluate(() => { const t = document.querySelector('.sticky-content textarea'); t.setSelectionRange(0, 8); });
    await sp1.keyboard.press('Control+b');
}
const marked = sp1 ? await sp1.evaluate(() => document.querySelector('.sticky-content textarea')?.value) : null;
ck('sticky: Ctrl+B writes the marks around the selection', marked === '**Remember** the spare cable', String(marked));
await sleep(1500);   // the text saves a pause after typing
if (sp1) await sp1.click('.sticky-title').catch(() => {});
ck('sticky: not being typed in, it reads in bold, marks gone',
    !!sp1 && await sp1.locator('.sticky-content .nb-rendered strong', { hasText: 'Remember' }).count() === 1
        && !/\*\*/.test(await sp1.locator('.sticky-content .nb-rendered').innerText().catch(() => '**')));
ck('sticky: and the grid\'s card shows the same words in bold — the same note, the same data',
    await until(page, () => [...document.querySelectorAll('.notes-card')].some(c => c.textContent.includes('Set up the new router')
        && c.querySelector('.notes-card-body strong')?.textContent === 'Remember'), null, 10000));

// Ctrl+N: a draft, nothing saved until typed in, then ONE note.
const cardsBeforeDraft = await page.locator('.notes-desktop-view .notes-card').count();
const secondPopup = ctx.waitForEvent('page', { timeout: 10000 }).catch(() => null);
if (sp1) { await sp1.click('.sticky-content').catch(() => {}); await pageKey(sp1, 'n'); }
const sp2 = await secondPopup;
ck('sticky: Ctrl+N opens a new sticky note', !!sp2);
if (sp2) await sp2.waitForSelector('.sticky-content textarea', { timeout: 10000 }).catch(() => {});
const draftBind = (await stickyLog()).filter(e => e[0] === 'bind').at(-1);
ck('sticky: a draft, filed as new', !!draftBind && /^\d+\/new:\d+$/.test(draftBind[1].place) && draftBind[1].slot === 2, JSON.stringify(draftBind));
await sleep(1200);
ck('sticky: nothing is saved while it is untouched', await page.locator('.notes-desktop-view .notes-card').count() === cardsBeforeDraft);
if (sp2) { await sp2.click('.sticky-content textarea').catch(() => {}); await sp2.keyboard.type('Sticky walk draft\nwith a second line'); }
await sleep(1600);
if (sp2) await sp2.keyboard.type(' and more');   // typed while the note is being made
await sleep(1600);
const draftCards = page.locator('.notes-desktop-view .notes-card', { hasText: 'Sticky walk draft' });
ck('sticky: its first words make ONE note, named after its first line',
    await until(page, () => [...document.querySelectorAll('.notes-desktop-view .notes-card-title')].filter(t => t.textContent.trim() === 'Sticky walk draft').length === 1, null, 10000)
        && await draftCards.count() === 1, `${await draftCards.count()} card(s)`);
ck('sticky: and the words typed while it was being made reach that note',
    await until(page, () => [...document.querySelectorAll('.notes-desktop-view .notes-card')].some(c => c.textContent.includes('with a second line and more')), null, 10000));
const rekey = (await stickyLog()).filter(e => e[0] === 'rekey').at(-1);
ck('sticky: the same window, now filed under the note', !!rekey && rekey[1].slot === 2 && /^\d+\/list:\d+$/.test(rekey[1].place)
    && !!sp2 && !sp2.isClosed(), JSON.stringify(rekey));
ck('sticky: a new sticky note is yellow, in Notes too', await draftCards.getAttribute('data-color').catch(() => null) === 'sand');
if (sp2 && !sp2.isClosed()) { await sp2.click('.sticky-content').catch(() => {}); await pageKey(sp2, 'w'); }
const closedByShell = await until(page, () => window.__shell.sticky.some(e => e[0] === 'close' && e[1] && e[1].slot === 2), null, 5000);
ck('sticky: Ctrl+W closes it through the shell, and the note stays in Notes',
    closedByShell && !!sp2 && await sp2.waitForEvent('close', { timeout: 5000 }).then(() => true).catch(() => sp2.isClosed()) && await draftCards.count() === 1);

// Púca started again: the note comes back, and Notes is not opened for it.
// The old page goes first, as quitting would take it; the windows then go,
// as the shell closes them with their page.
const storedBefore = await page.evaluate(() => Object.keys(localStorage).filter(k => k.startsWith('pucaSticky')).map(k => localStorage.getItem(k)));
await page.goto('about:blank');
for (const p of ctx.pages()) if (p !== page) await p.close().catch(() => {});
const reopenPopup = ctx.waitForEvent('page', { timeout: 20000 }).catch(() => null);
await page.goto(`${APP}/chat`);
const sp3 = await reopenPopup;
await clearOnboarding(page);
ck('reopen: Púca started again, and the sticky note came back', !!sp3, JSON.stringify(storedBefore));
if (sp3) await sp3.waitForSelector('[data-testid="sticky-note"]', { timeout: 10000 }).catch(() => {});
const reBind = (await stickyLog()).filter(e => e[0] === 'bind');
ck('reopen: the same note, and it does not take the focus', reBind.length === 1 && reBind[0][1].place === routerPlace && reBind[0][1].focus === false,
    JSON.stringify(reBind));
ck('reopen: with its words', !!sp3 && /Remember/.test(await sp3.locator('[data-testid="sticky-note"]').innerText().catch(() => '')));
ck('reopen: Notes was mounted for it, hidden, and not put on screen', await page.locator('.notes-desktop-view[inert]').count() === 1
    && !await notesInsideApp(page));

// Ctrl+D asks in the window, then the note goes to the trash and the window with it.
if (sp3) { await sp3.click('.sticky-content').catch(() => {}); await sp3.keyboard.press('Control+d'); }
const deleteAsked = !!sp3 && await sp3.waitForSelector('.sticky-confirm[role="alertdialog"]', { timeout: 5000 }).then(() => true).catch(() => false);
ck('delete: Ctrl+D asks first, in the sticky window, not in Púca\'s', deleteAsked && await page.locator('dialog.app-question').count() === 0);
ck('delete: nothing deleted while it asks', !(await stickyLog()).some(e => e[0] === 'forget'));
if (sp3) await sp3.locator('.sticky-confirm .danger').click().catch(() => {});
await until(page, () => window.__shell.sticky.some(e => e[0] === 'forget'), null, 10000);
const forgot = (await stickyLog()).filter(e => e[0] === 'forget');
ck('delete: the note leaves the desktop, and the shell forgets its place', forgot.length === 1 && forgot[0][1].place === routerPlace
    && !!sp3 && await sp3.waitForEvent('close', { timeout: 5000 }).then(() => true).catch(() => sp3.isClosed()), JSON.stringify(forgot));
await page.click('.server-icon.notes-self');
await until(page, () => !!document.querySelector('.notes-desktop-view .notes-card'), null, 10000);
ck('delete: and it is in the trash, not on the grid', await router().count() === 0);

// None to bring back: Notes is not even mounted, until the shell asks for a new one.
await page.goto('about:blank');
await page.goto(`${APP}/chat`);
await page.waitForSelector('.server-icon.notes-self', { timeout: 20000 }).catch(() => {});
await clearOnboarding(page);
await sleep(1500);
ck('new from the shell: with no sticky notes to bring back, Notes is not mounted', await page.locator('.notes-desktop-view').count() === 0);
const shellPopup = ctx.waitForEvent('page', { timeout: 15000 }).catch(() => null);
const heardNew = await page.evaluate(() => window.__shell.emit('sticky://new-note', null));
const sp4 = await shellPopup;
ck('new from the shell: the shortcut or the tray opens a new sticky note', heardNew >= 1 && !!sp4, `heard by ${heardNew}`);
ck('new from the shell: Notes is mounted for it, hidden', await page.locator('.notes-desktop-view[inert]').count() === 1);
if (sp4) { await sp4.waitForSelector('.sticky-content textarea', { timeout: 10000 }).catch(() => {}); await pageKey(sp4, 'w'); }
await sleep(800);
await page.click('.server-icon.notes-self');
await until(page, () => !!document.querySelector('.notes-desktop-view .notes-card'), null, 10000);
ck('new from the shell: closed untouched, it made no note', await page.locator('.notes-desktop-view .notes-card-title', { hasText: 'Sticky note' }).count() === 0
    && await page.locator('.notes-desktop-view .notes-card-title', { hasText: 'Untitled note' }).count() === 0);

// One more out on the desktop, for sign-out to take away.
await page.locator('.notes-desktop-view .notes-card', { hasText: 'Sticky walk draft' }).click({ button: 'right' }).catch(() => {});
const lastPopup = ctx.waitForEvent('page', { timeout: 10000 }).catch(() => null);
await page.locator('.context-menu-item', { hasText: 'Open as sticky note' }).click().catch(() => {});
const sp5 = await lastPopup;
ck('setup: a sticky note open for sign-out to close', !!sp5);

// 8. Sign out from Notes: Púca's login, and nothing of Notes left
// =============================================================================
const held = await page.evaluate(() => {
    const mount = document.querySelector('.notes-desktop-root');
    const key = mount && Object.keys(mount).find(k => k.startsWith('__reactContainer$'));
    const stack = key ? [mount[key]] : [];
    const seen = new Set();
    while (stack.length) {
        const f = stack.pop();
        if (!f || seen.has(f)) continue;
        seen.add(f);
        const c = f.memoizedProps && f.memoizedProps.client;
        if (c && typeof c.getQueryCache === 'function') { window.__walkNotesQc = c; break; }
        if (f.child) stack.push(f.child);
        if (f.sibling) stack.push(f.sibling);
    }
    return window.__walkNotesQc ? window.__walkNotesQc.getQueryCache().getAll().filter(q => q.queryKey[0] === 'notes').length : -1;
});
control('"Notes\' query cache is empty" answers false while signed in', held === 0, `${held} notes queries held`);
ck('setup: found Notes\' own query client', held > 0, `${held}`);
await sleep(1200);   // the sealed cache's write is debounced
const cacheDbs = () => page.evaluate(async () => (await indexedDB.databases()).map(d => d.name).filter(n => n && n.startsWith('pucaNotesCache:')));
const dbsBefore = await cacheDbs();
control('"no sealed Notes cache on this device" answers false while signed in', dbsBefore.length === 0, JSON.stringify(dbsBefore));

const callsBeforeSignOut = await page.evaluate(() => window.__shell.calls.length);
await page.click('button[aria-label="Account and settings"]');
await page.waitForSelector('.notes-menu', { timeout: 5000 }).catch(() => {});
await page.locator('.notes-menu').getByRole('button', { name: 'Sign out', exact: true }).click();
// App's sign-out asks only when something is unsent.
await page.locator('dialog.app-question .app-question-ok').click({ timeout: 1500 }).catch(() => {});
const toLogin = await page.waitForURL('**/login', { timeout: 20000 }).then(() => true).catch(() => false);
await page.waitForSelector('.toggle-mode', { timeout: 10000 }).catch(() => {});
ck('sign-out: Púca\'s login screen', toLogin && await page.locator('#username').count() === 1, page.url());
await sleep(800);
ck('sign-out: no Notes UI left', await page.locator('.notes-desktop-view, .notes-app, .notes-desktop-layer, .notes-editor').count() === 0);
ck('sign-out: Notes\' query cache is empty',
    await page.evaluate(() => window.__walkNotesQc && window.__walkNotesQc.getQueryCache().getAll().length) === 0);
await sleep(1000);
const dbsAfter = await cacheDbs();
ck('sign-out: Notes\' sealed on-device cache is deleted', dbsAfter.length === 0, JSON.stringify(dbsAfter));
ck('sign-out: no Notes prefs left in storage', await page.evaluate(() => Object.keys(localStorage).filter(k => k.startsWith('pucaNotesPrefs')).length === 0));
ck('sign-out: no sticky note window left open', ctx.pages().filter(p => p !== page && !p.isClosed()).length === 0,
    `${ctx.pages().filter(p => p !== page && !p.isClosed()).length} open`);
ck('sign-out: which notes were out on the desktop is gone from storage', await page.evaluate(() => Object.keys(localStorage).filter(k => k.startsWith('pucaSticky')).length === 0));
ck('sign-out: the global shortcut is released', await page.evaluate(() => {
    const h = window.__shell.sticky.filter(e => e[0] === 'hotkey');
    return h.length > 0 && h[h.length - 1][1] === null;
}));
// No conversation's notification outlives the session (api/desktopNotify.ts).
ck('sign-out: every message notification is taken out of the notification centre',
    await page.evaluate((from) => window.__shell.calls.slice(from).includes('toast_clear_all'), callsBeforeSignOut));

const shellFinal = await page.evaluate(() => ({ calls: [...new Set(window.__shell.calls)], unknown: [...new Set(window.__shell.unknown)], notes: window.__shell.notifications.length }));
console.log(`INFO  commands the app sent the shell: ${shellFinal.calls.join(', ')}`);
// A command the table does not know was answered by a guess (null, or a
// throw for a plugin): add it with a deliberate answer, so what the walk
// proves never rests on one.
ck('shell: every command the app sent has a deliberate answer', shellFinal.unknown.length === 0, shellFinal.unknown.join(','));
// The fake shows nothing whatever it is asked; this only reports it.
console.log(`INFO  notifications the app asked the shell to show: ${shellFinal.notes}`);
await ctx.close();

// =============================================================================
// 9. Negative control: the SAME rail button with no desktop shell (the web app)
// =============================================================================
const web = await browser.newContext({ viewport: { width: 1280, height: 800 } });
await web.addInitScript(RECORDERS);
const wp = await web.newPage();
watch(wp, 'web');
const webChunk = [];
wp.on('request', rq => { if (/NotesDesktopView-[\w-]+\.js/.test(rq.url())) webChunk.push(rq.url()); });
await wp.goto(`${APP}/login`);
await wp.waitForSelector('#username', { timeout: 20000 });
await wp.fill('#username', username);
await wp.fill('#password', password);
await wp.click('button[type="submit"]');
const webIn = await wp.waitForURL('**/chat', { timeout: 30000 }).then(() => true).catch(() => false);
ck('web: signed in again, with no shell', webIn && await wp.evaluate(() => !('__TAURI_INTERNALS__' in window)));
await sleep(800);
await clearOnboarding(wp);
await wp.click('.server-icon.notes-self');
const tasks = await wp.waitForSelector('.tasks-view-outer', { timeout: 15000 }).then(() => true).catch(() => false);
ck('web: the same rail button opens the Tasks view', tasks);
ck('web: and no Notes inside the app', await wp.locator('.notes-desktop-view, .notes-app').count() === 0);
control('"Notes is inside the app" answers false in the web app', await notesInsideApp(wp));
await sleep(500);
ck('web: Notes\' desktop chunk is never fetched', webChunk.length === 0, webChunk.join(','));
await web.close();

ck('no uncaught errors on any page', pageErrors.length === 0, pageErrors.slice(0, 3).join(' | '));
ck('no native dialog on any page under the shell: each one stops the page\'s JavaScript', nativeDialogs.length === 0, nativeDialogs.slice(0, 3).join(' | '));
await browser.close();

console.log(`\n${failures === 0 ? 'ALL PASS' : `${failures} FAIL`}`);
process.exit(failures === 0 ? 0 : 1);
