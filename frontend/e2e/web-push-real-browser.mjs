// The web app's push worker (public/sw.js) in a REAL browser, woken by a REAL
// Web Push message from a local stand-in push service.
//
// WHY THIS EXISTS. vitest runs sw.js against a fake worker scope; only a real
// browser can say that the file registers at scope "/" beside Púca Notes'
// own worker without either taking the other's pages, that a push event
// really wakes it, that it really reaches the user's server cross-origin
// (CORS and all), and that showNotification really produces a notification
// the browser holds. Nothing here touches an outside network: Chromium's own
// push service is Google's, so the stand-in plays that part — it receives
// the wake exactly as the server sends it (RFC 8291 aes128gcm, the server's
// headers), DECRYPTS it with the subscription's private key, refuses anything
// but the constant {"w":"1"}, and hands the plaintext to the browser through
// the DevTools protocol (ServiceWorker.deliverPushMessage), which is the step
// a real browser's push client performs.
//
// The sealing here is a JS port of src/wake/webpush.rs; this script first
// proves its decryption is the standard one on RFC 8291 Appendix A, the
// vector the Rust test pins byte for byte. The Rust sender's own wire test is
// `a_wake_reaches_the_push_service_as_the_protocol_requires`.
//
// Checks, each with a control:
//  - sw.js registers at "/" and Notes' worker at "/notes/": a /notes/ page is
//    controlled by Notes' worker, a "/" page by the push worker;
//  - a wake shows what the user's own server said knocked ("alice sent you a
//    message" / "New message", tag and tap target), having asked it with the
//    subscription's secret, cross-origin;
//  - the API down, or no config: the generic "New activity in Púca" (iOS
//    revokes a subscription whose pushes show nothing);
//  - a 410 from the API forgets the secret;
//  - CONTROL: the same push delivered to Notes' worker shows nothing — the
//    notifications above came from sw.js, not from the rig;
//  - the stand-in refuses a body that is not the constant;
//  - a sign-out closes what the worker showed (api/webPushLocal.ts
//    closeWorkerNotifications, the real module), from Púca's page and from
//    Púca Notes' page, which another worker controls (CONTROL: that worker
//    holds none of them);
//  - read on another device (6c, src/read_elsewhere.rs): the wake's `read`
//    (what the account's other devices marked read since) closes what the
//    worker showed BEFORE it shows anything new, a server's only once every
//    channel it stands for is read, adding up across wakes and the page's
//    own closer in the shared IndexedDB record; one the server named only
//    because the push had to show something goes at the next wake (CONTROLS:
//    an unread channel's stays, a read of something nothing showed closes
//    nothing).
//
// THE PAGE'S HALF (api/webPushAway.ts, the backgrounded phone): the real
// module, bundled, in a page this worker controls, on a REAL WebSocket to a
// local stand-in backend (`ws`) that confirms `push_away` the way the server
// does (presence.rs, ClientCaps):
//  - the socket announces push_away in its one caps= list;
//  - an Android page that goes hidden sends exactly the frame the server's
//    test parses (src/tests/fixtures/pushAway.json), and on screen again the
//    other one;
//  - while it has said so, a DirectMessage arriving on its socket raises NO
//    notification from the page, and the push that the server now sends shows
//    one from sw.js: one notification for the message, not two;
//  - a REAL pagehide (a navigation): the frame leaves the page BEFORE its
//    socket closes, which only a browser can say;
//  - NEGATIVE CONTROLS: a desktop browser's hidden tab sends nothing and
//    shows its own notification; an OLDER server (no push_away confirmed) is
//    sent nothing and the page notifies exactly as before.
// Headless Chromium cannot hide a page (measured: a second tab brought to the
// front, a minimised window and a frozen lifecycle all leave it "visible"),
// so "hidden" is document.visibilityState answered by a stand-in plus a real
// visibilitychange event, as in vitest. The pagehide is real.
//
// SILENT and headless: notifications are not audible in headless Chromium,
// NativeNotifications is off, every page notification is `silent`, and
// nothing here plays media.
//
//   cd frontend && node e2e/web-push-real-browser.mjs
//
// No server and no build needed (esbuild bundles the page's modules).
import { chromium } from '@playwright/test';
import { build } from 'esbuild';
import { WebSocketServer } from 'ws';
import http from 'node:http';
import crypto from 'node:crypto';
import fs from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';
import { renderNotesServiceWorker } from '../scripts/notes-sw.mjs';

const here = dirname(fileURLToPath(import.meta.url));
const SW_SRC = fs.readFileSync(join(here, '..', 'public', 'sw.js'), 'utf8');

let pass = 0, fail = 0;
const ck = (cond, label, extra = '') => {
    if (cond) { pass++; console.log('PASS', label, extra); }
    else { fail++; console.log('FAIL', label, extra); }
};

// ---- RFC 8291 (aes128gcm), both halves ------------------------------------

const b64u = (b) => Buffer.from(b).toString('base64url');
const fromB64u = (s) => Buffer.from(s, 'base64url');

function derive(shared, auth, uaPublic, asPublic, salt) {
    const keyInfo = Buffer.concat([Buffer.from('WebPush: info\0'), uaPublic, asPublic]);
    const ikm = Buffer.from(crypto.hkdfSync('sha256', shared, auth, keyInfo, 32));
    const cek = Buffer.from(crypto.hkdfSync('sha256', ikm, salt, Buffer.from('Content-Encoding: aes128gcm\0'), 16));
    const nonce = Buffer.from(crypto.hkdfSync('sha256', ikm, salt, Buffer.from('Content-Encoding: nonce\0'), 12));
    return { cek, nonce };
}

/** The server's seal (src/wake/webpush.rs `seal_wake`), for a subscription. */
function seal(plaintext, uaPublic, auth) {
    const as = crypto.createECDH('prime256v1');
    as.generateKeys();
    const asPublic = as.getPublicKey();
    const salt = crypto.randomBytes(16);
    const { cek, nonce } = derive(as.computeSecret(uaPublic), auth, uaPublic, asPublic, salt);
    const c = crypto.createCipheriv('aes-128-gcm', cek, nonce);
    const sealed = Buffer.concat([c.update(Buffer.concat([plaintext, Buffer.from([2])])), c.final(), c.getAuthTag()]);
    const rs = Buffer.alloc(4); rs.writeUInt32BE(4096);
    return Buffer.concat([salt, rs, Buffer.from([asPublic.length]), asPublic, sealed]);
}

/** The receiving browser's half — what the stand-in push client does. */
function open(body, ua, auth) {
    const salt = body.subarray(0, 16);
    const idlen = body[20];
    const asPublic = body.subarray(21, 21 + idlen);
    const sealed = body.subarray(21 + idlen);
    const { cek, nonce } = derive(ua.computeSecret(asPublic), auth, ua.getPublicKey(), asPublic, salt);
    const d = crypto.createDecipheriv('aes-128-gcm', cek, nonce);
    d.setAuthTag(sealed.subarray(sealed.length - 16));
    const rec = Buffer.concat([d.update(sealed.subarray(0, sealed.length - 16)), d.final()]);
    if (rec[rec.length - 1] !== 2) throw new Error('not a single last record');
    return rec.subarray(0, rec.length - 1);
}

{
    // RFC 8291 Appendix A: the stand-in decrypts the standard, not merely itself.
    const ua = crypto.createECDH('prime256v1');
    ua.setPrivateKey(fromB64u('q1dXpw3UpT5VOmu_cf_v6ih07Aems3njxI-JWgLcM94'));
    const body = fromB64u('DGv6ra1nlYgDCS1FRnbzlwAAEABBBP4z9KsN6nGRTbVYI_c7VJSPQTBtkgcy27mlmlMoZIIgDll6e3vCYLocInmYWAmS6TlzAC8wEqKK6PBru3jl7A_yl95bQpu6cVPTpK4Mqgkf1CXztLVBSt2Ks3oZwbuwXPXLWyouBWLVWGNWQexSgSxsj_Qulcy4a-fN');
    const pt = open(body, ua, fromB64u('BTBZMqHH6r4Tts7J_aSIgg')).toString();
    ck(pt === 'When I grow up, I want to be a watermelon', 'the stand-in push client opens RFC 8291 Appendix A');
}

// ---- servers ---------------------------------------------------------------

function listen(handler) {
    return new Promise((resolve) => {
        const srv = http.createServer(handler);
        srv.listen(0, '127.0.0.1', () => resolve({ srv, origin: `http://127.0.0.1:${srv.address().port}` }));
    });
}

const PAGE = '<!doctype html><meta charset="utf-8"><title>push rig</title><body>rig</body>';
// The page's half (section 7): its bundle is built once the stand-in backend
// has a port, so the page's API address can be baked into it.
let AWAY_BUNDLE = '';
const AWAY_PAGE = '<!doctype html><meta charset="utf-8"><title>away rig</title><body>away rig<script src="/away.js"></script></body>';
const app = await listen((req, res) => {
    const path = new URL(req.url, 'http://x').pathname;
    if (path === '/away') {
        res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8', 'Cache-Control': 'no-store' });
        return res.end(AWAY_PAGE);
    }
    if (path === '/away.js') {
        res.writeHead(200, { 'Content-Type': 'text/javascript; charset=utf-8', 'Cache-Control': 'no-store' });
        return res.end(AWAY_BUNDLE);
    }
    if (path === '/sw.js') {
        res.writeHead(200, { 'Content-Type': 'text/javascript; charset=utf-8', 'Cache-Control': 'no-store' });
        return res.end(SW_SRC);
    }
    if (path === '/notes/sw.js') {
        res.writeHead(200, { 'Content-Type': 'text/javascript; charset=utf-8', 'Cache-Control': 'no-store' });
        return res.end(renderNotesServiceWorker('push-rig', []));
    }
    if (path === '/' || path === '/notes/') {
        res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
        return res.end(PAGE);
    }
    res.writeHead(404); res.end();
});

// The user's own server, on ANOTHER origin, as in production.
const apiState = { mode: 'ok', seen: [], answer: null };
const api = await listen((req, res) => {
    const cors = {
        'Access-Control-Allow-Origin': app.origin,
        'Access-Control-Allow-Methods': 'POST, OPTIONS',
        'Access-Control-Allow-Headers': 'content-type',
    };
    if (req.method === 'OPTIONS') { res.writeHead(204, cors); return res.end(); }
    let body = '';
    req.on('data', (c) => { body += c; });
    req.on('end', () => {
        if (req.method !== 'POST' || req.url !== '/push/web/pending') { res.writeHead(404, cors); return res.end(); }
        apiState.seen.push({ body, cookie: req.headers.cookie ?? null });
        if (apiState.mode === 'down') { res.writeHead(503, cors); return res.end('down'); }
        if (apiState.mode === 'gone') { res.writeHead(410, cors); return res.end('gone'); }
        res.writeHead(200, { ...cors, 'Content-Type': 'application/json' });
        res.end(JSON.stringify(apiState.answer ?? {
            items: [{ tag: 'dm:conv-1', title: 'alice sent you a message', body: 'New message', nav: 'dm:conv-1' }],
        }));
    });
});

// ---- the browser -----------------------------------------------------------

// FULL Chromium in headless mode, not Playwright's default headless shell:
// the shell answers every notification permission "denied" (measured: its
// showNotification throws), so a run on it could only ever fail. Headless all
// the same — no window, no focus taken — and NativeNotifications is switched
// off so a notification can never be handed to the operating system's own
// toasts (measured on Windows: with it on, headless Chromium wrote nothing to
// the notification centre either; this pins it).
const CHANNEL = process.env.CHANNEL || 'chromium';
const browser = await chromium.launch({
    headless: true,
    ...(CHANNEL === 'bundled' ? {} : { channel: CHANNEL }),
    args: ['--mute-audio', '--disable-features=NativeNotifications,SystemNotifications'],
});
const context = await browser.newContext();
await context.grantPermissions(['notifications'], { origin: app.origin });
const page = await context.newPage();
const cdp = await context.newCDPSession(page);
let registrations = [];
cdp.on('ServiceWorker.workerRegistrationUpdated', (e) => {
    for (const r of e.registrations) {
        registrations = registrations.filter((x) => x.registrationId !== r.registrationId);
        if (!r.isDeleted) registrations.push(r);
    }
});
await cdp.send('ServiceWorker.enable');

await page.goto(app.origin + '/');
const scopes = await page.evaluate(async () => {
    const push = await navigator.serviceWorker.register('/sw.js', { scope: '/' });
    const notes = await navigator.serviceWorker.register('/notes/sw.js', { scope: '/notes/' });
    const wait = (r) => new Promise((resolve) => {
        const w = r.installing || r.waiting || r.active;
        if (w.state === 'activated') return resolve();
        w.addEventListener('statechange', () => { if (w.state === 'activated') resolve(); });
    });
    await Promise.all([wait(push), wait(notes)]);
    return { push: push.scope, notes: notes.scope, pushScript: push.active.scriptURL };
});
ck(scopes.push === app.origin + '/' && scopes.pushScript === app.origin + '/sw.js', 'sw.js registers at scope "/"', JSON.stringify(scopes));
ck(scopes.notes === app.origin + '/notes/', 'Notes’ worker keeps scope "/notes/" beside it');

// Which worker controls which page.
const notesPage = await context.newPage();
await notesPage.goto(app.origin + '/notes/');
await notesPage.waitForFunction(() => !!navigator.serviceWorker.controller, null, { timeout: 10000 }).catch(() => {});
const notesController = await notesPage.evaluate(() => navigator.serviceWorker.controller?.scriptURL ?? null);
ck(notesController === app.origin + '/notes/sw.js', 'a /notes/ page stays with Notes’ worker', String(notesController));
await page.reload();
await page.waitForFunction(() => !!navigator.serviceWorker.controller, null, { timeout: 10000 }).catch(() => {});
const appController = await page.evaluate(() => navigator.serviceWorker.controller?.scriptURL ?? null);
ck(appController === app.origin + '/sw.js', 'a "/" page is the push worker’s', String(appController));

// ---- the stand-in push service ---------------------------------------------

// The browser's subscription keys: only the stand-in (playing the browser's
// push client) holds the private half, as only a browser would.
const ua = crypto.createECDH('prime256v1');
ua.generateKeys();
const subAuth = crypto.randomBytes(16);
const pushState = { delivered: 0, refused: 0, headers: null, target: 'push' };

const regId = (scope) => registrations.find((r) => r.scopeURL === scope)?.registrationId;
const pushService = await listen((req, res) => {
    const chunks = [];
    req.on('data', (c) => chunks.push(c));
    req.on('end', async () => {
        pushState.headers = req.headers;
        let plaintext;
        try {
            if (req.headers['content-encoding'] !== 'aes128gcm') throw new Error('not aes128gcm');
            plaintext = open(Buffer.concat(chunks), ua, subAuth).toString();
        } catch {
            pushState.refused++; res.writeHead(400); return res.end();
        }
        if (plaintext !== '{"w":"1"}') { pushState.refused++; res.writeHead(400); return res.end(); }
        const scope = pushState.target === 'notes' ? app.origin + '/notes/' : app.origin + '/';
        await cdp.send('ServiceWorker.deliverPushMessage', { origin: app.origin, registrationId: regId(scope), data: plaintext });
        pushState.delivered++;
        res.writeHead(201); res.end();
    });
});

/** What the server does: seal THE constant and POST it with its headers. */
async function wake(plaintext = Buffer.from('{"w":"1"}')) {
    const res = await fetch(pushService.origin + '/push/sub-1', {
        method: 'POST',
        headers: {
            TTL: '3600', Urgency: 'high', Topic: 'pucawake',
            'Content-Encoding': 'aes128gcm', 'Content-Type': 'application/octet-stream',
            Authorization: 'vapid t=stand-in, k=stand-in',
        },
        body: seal(plaintext, ua.getPublicKey(), subAuth),
    });
    return res.status;
}

const shown = () => page.evaluate(async () => {
    const r = await navigator.serviceWorker.getRegistration('/');
    return (await r.getNotifications()).map((n) => ({ title: n.title, body: n.body, tag: n.tag, nav: n.data?.nav ?? null }));
});
// Settles only once Chromium has taken them down: close() returns before it
// has, and a close still on its way can take the NEXT notification with the
// same tag with it (the generic one, two sections apart, went that way).
const closeAll = () => page.evaluate(async () => {
    for (const s of ['/', '/notes/']) {
        const r = await navigator.serviceWorker.getRegistration(s);
        for (const n of await r.getNotifications()) n.close();
    }
    for (let i = 0; i < 50; i++) {
        let left = 0;
        for (const s of ['/', '/notes/']) left += (await (await navigator.serviceWorker.getRegistration(s)).getNotifications()).length;
        if (left === 0) break;
        await new Promise((r) => setTimeout(r, 50));
    }
});
async function waitShown(n) {
    for (let i = 0; i < 50; i++) {
        const s = await shown();
        if (s.length >= n) return s;
        await new Promise((r) => setTimeout(r, 100));
    }
    return shown();
}
const writeConfig = (cfg) => page.evaluate((cfg) => new Promise((resolve, reject) => {
    const req = indexedDB.open('puca-push', 1);
    req.onupgradeneeded = () => req.result.createObjectStore('cfg');
    req.onerror = () => reject(req.error);
    req.onsuccess = () => {
        const tx = req.result.transaction('cfg', 'readwrite');
        if (cfg) tx.objectStore('cfg').put(cfg, 'subscription'); else tx.objectStore('cfg').delete('subscription');
        tx.oncomplete = () => { req.result.close(); resolve(); };
    };
}), cfg);
const readConfig = () => page.evaluate(() => new Promise((resolve) => {
    const req = indexedDB.open('puca-push', 1);
    req.onupgradeneeded = () => req.result.createObjectStore('cfg');
    req.onsuccess = () => {
        const get = req.result.transaction('cfg').objectStore('cfg').get('subscription');
        get.onsuccess = () => { req.result.close(); resolve(get.result ?? null); };
    };
}));

const CFG = { api: api.origin, id: 42, secret: 'rig-secret', endpoint: pushService.origin + '/push/sub-1', key: 'K' };

// 1. The real path.
await writeConfig(CFG);
apiState.mode = 'ok';
ck((await wake()) === 201, 'the stand-in push service accepts the sealed constant');
ck(pushState.headers?.ttl === '3600' && pushState.headers?.topic === 'pucawake', 'with the server’s headers');
let got = await waitShown(1);
ck(got.length === 1 && got[0].title === 'alice sent you a message' && got[0].body === 'New message', 'a wake shows who, from the user’s own server', JSON.stringify(got));
ck(got[0]?.tag === 'dm:conv-1' && got[0]?.nav === 'dm:conv-1', 'with its conversation as tag and tap target');
const asked = apiState.seen.at(-1);
ck(asked && JSON.parse(asked.body).secret === 'rig-secret' && JSON.parse(asked.body).id === 42, 'having asked with the subscription’s secret, cross-origin');
ck(asked && asked.cookie === null, 'and no cookies');
await closeAll();

// 2. The server down: generic, never silent.
apiState.mode = 'down';
await wake();
got = await waitShown(1);
ck(got.length === 1 && got[0].title === 'Púca' &&got[0].body === 'New activity in Púca', 'the API down still shows "New activity in Púca"', JSON.stringify(got));
await closeAll();

// 3. No config at all: generic, and nobody asked.
await writeConfig(null);
const before = apiState.seen.length;
await wake();
got = await waitShown(1);
ck(got.length === 1 && got[0].body === 'New activity in Púca', 'no config shows the generic notification', JSON.stringify(got));
ck(apiState.seen.length === before, 'and asks nobody');
await closeAll();

// 4. 410: the session ended — the secret is forgotten.
await writeConfig(CFG);
apiState.mode = 'gone';
await wake();
got = await waitShown(1);
ck(got.length === 1 && got[0].body === 'New activity in Púca', 'a 410 still shows something');
ck((await readConfig()) === null, 'and forgets the secret');
await closeAll();

// 5. CONTROL: the same wake delivered to Notes' worker (no push listener)
// shows nothing — the notifications above are sw.js's own.
await writeConfig(CFG);
apiState.mode = 'ok';
pushState.target = 'notes';
await wake();
await new Promise((r) => setTimeout(r, 1500));
const notesShown = await page.evaluate(async () => {
    const r = await navigator.serviceWorker.getRegistration('/notes/');
    return (await r.getNotifications()).length;
});
ck(notesShown === 0 && (await shown()).length === 0, 'CONTROL: a push to a worker without sw.js’s listener shows nothing');
pushState.target = 'push';

// 6. The stand-in refuses anything but the constant: it is checking.
const refusedBefore = pushState.refused;
ck((await wake(Buffer.from('{"from":"alice"}'))) === 400 && pushState.refused === refusedBefore + 1, 'CONTROL: a payload that is not the constant is refused, never delivered');

// 6b. A sign-out closes what the worker showed. Nothing else ever did: the
// page has none of its own to close, so "alice sent you a message" stayed in
// the browser's list after a sign-out, for whoever signed in next. The real
// closeWorkerNotifications (api/webPushLocal.ts), which every sign-out and a
// sign-in as somebody else run (api/desktopNotify.ts,
// takeAwayAccountNotifications), bundled and run in each page that signs out:
// Púca's ("/", the push worker's own) and Púca Notes' ("/notes/", controlled by
// ANOTHER worker, so this asks whether the push worker is still found from
// there). CONTROL: on the Notes page the worker that controls it holds none of
// them, so closing "this page's worker's" notifications would close nothing.
const CLOSE_BUNDLE = (await build({
    stdin: {
        contents: "import { closeWorkerNotifications } from './api/webPushLocal';\n(window as unknown as Record<string, unknown>).__closeWorker = closeWorkerNotifications;\n",
        resolveDir: join(here, '..', 'src'), loader: 'ts', sourcefile: 'close-rig.ts',
    },
    bundle: true,
    write: false,
    format: 'iife',
    platform: 'browser',
    logLevel: 'error',
})).outputFiles[0].text;
await writeConfig(CFG);
apiState.mode = 'ok';
for (const [who, p] of [['Púca’s page', page], ['Púca Notes’ page', notesPage]]) {
    await wake();
    const up = await waitShown(1);
    ck(up.length === 1 && up[0].title === 'alice sent you a message', `${who}: before its sign-out the worker’s notification is up`, JSON.stringify(up));
    if (p === notesPage) {
        const own = await p.evaluate(async () => (await (await navigator.serviceWorker.ready).getNotifications()).length);
        ck(own === 0, 'CONTROL: the Notes page’s own worker holds none of them');
    }
    await p.evaluate(CLOSE_BUNDLE);
    await p.evaluate(() => window.__closeWorker());
    const left = await shown();
    ck(left.length === 0, `${who}: its sign-out closes it`, JSON.stringify(left));
    await closeAll();
}

// 6c. Read on another device (src/read_elsewhere.rs). A read is never pushed
// (a push must show a notification), so the worker hears of one at its next
// wake: the answer's `read` names what the account's other devices marked
// read since (api/conversationReads.ts: the rule their own read marks follow),
// and the REAL worker closes those notifications BEFORE
// it shows what is new; a server's (one per server) only if every channel it
// stands for was read, which it now records in the notification's data. Then
// the page's own closer (api/webPushLocal.ts closeWorkerNotificationsFor, what
// a ConversationRead frame, or this page having the conversation on screen,
// runs when the page is up) closes the
// rest by tag through Chromium's real getNotifications. A server's read one
// channel at a time adds up, at the worker's wake and on the page, in the
// record both keep in the real IndexedDB (two reads at once included), and one
// the server names only because the push had to show something
// (`already_read`) goes at the next wake, and a new message replacing it
// stands for its own channels alone. CONTROLS: a server's notification
// with an unread channel stays, a read of a conversation nothing showed, or
// of a channel a server's does not stand for, closes nothing, and an unread
// one stays at the next wake.
const shownFull = () => page.evaluate(async () => {
    const r = await navigator.serviceWorker.getRegistration('/');
    return (await r.getNotifications()).map((n) => ({ tag: n.tag, data: n.data ?? null })).sort((a, b) => a.tag.localeCompare(b.tag));
});
await writeConfig(CFG);
apiState.mode = 'ok';
apiState.answer = {
    items: [
        { tag: 'dm:conv-1', title: 'alice sent you a message', body: 'New message', nav: 'dm:conv-1' },
        { tag: 'chan:srv-1', title: 'bob sent a message', body: 'New message', nav: 'server:srv-1', channels: [7] },
        { tag: 'chan:srv-3', title: 'carol sent a message', body: 'New message', nav: 'server:srv-3', channels: [7, 8] },
    ],
};
await wake();
let up = await waitShown(3);
let full = await shownFull();
ck(up.length === 3, 'read elsewhere: the first wake shows a DM and two servers', JSON.stringify(up));
ck(JSON.stringify(full.find((n) => n.tag === 'chan:srv-3')?.data) === JSON.stringify({ nav: 'server:srv-3', channels: [7, 8] }),
    "read elsewhere: a server's notification records the channels it stands for, through Chromium's own data", JSON.stringify(full));
apiState.answer = {
    items: [{ tag: 'dm:conv-2', title: 'dave sent you a message', body: 'New message', nav: 'dm:conv-2' }],
    read: [{ tag: 'dm:conv-1' }, { tag: 'chan:srv-1', channels: [7] }, { tag: 'chan:srv-3', channels: [7] }, { tag: 'dm:conv-9' }],
};
await wake();
for (let i = 0; i < 50; i++) {
    full = await shownFull();
    if (full.some((n) => n.tag === 'dm:conv-2')) break;
    await new Promise((r) => setTimeout(r, 100));
}
await new Promise((r) => setTimeout(r, 300));
full = await shownFull();
const tagsNow = full.map((n) => n.tag).join(' ');
ck(!full.some((n) => n.tag === 'dm:conv-1'), 'read elsewhere: the next wake closes the DM read on another device', tagsNow);
ck(!full.some((n) => n.tag === 'chan:srv-1'), "read elsewhere: and the server's notification whose one channel was read", tagsNow);
ck(full.some((n) => n.tag === 'chan:srv-3'), "CONTROL read elsewhere: a server's notification with a channel still unread (8) stays", tagsNow);
ck(full.some((n) => n.tag === 'dm:conv-2'), 'read elsewhere: and what is new is shown', tagsNow);
// The page's closer, as a ConversationRead frame (or this page seeing the
// conversation) runs it.
const READ_CLOSE_BUNDLE = (await build({
    stdin: {
        contents: "import { closeWorkerNotificationsFor } from './api/webPushLocal';\n(window as unknown as Record<string, unknown>).__closeRead = closeWorkerNotificationsFor;\n",
        resolveDir: join(here, '..', 'src'), loader: 'ts', sourcefile: 'close-read-rig.ts',
    },
    bundle: true,
    write: false,
    format: 'iife',
    platform: 'browser',
    logLevel: 'error',
})).outputFiles[0].text;
await page.evaluate(READ_CLOSE_BUNDLE);
// What the worker and the page keep of a server's notification read so far,
// in the REAL IndexedDB they share (api/webPushLocal.ts WORKER_READS_KEY).
const readRecord = () => page.evaluate(() => new Promise((resolve) => {
    const req = indexedDB.open('puca-push', 1);
    req.onsuccess = () => {
        const db = req.result;
        const get = db.transaction('cfg', 'readonly').objectStore('cfg').get('reads');
        get.onsuccess = () => { db.close(); resolve(get.result ?? null); };
        get.onerror = () => { db.close(); resolve('error'); };
    };
    req.onerror = () => resolve('error');
}));
ck(JSON.stringify(await readRecord()) === JSON.stringify({ 'chan:srv-3': [7] }),
    'read elsewhere: the wake kept what it read of the server it left up (7 of 7 and 8)', JSON.stringify(await readRecord()));
const none = await page.evaluate(() => window.__closeRead({ tag: 'dm:conv-9' }));
const other = await page.evaluate(() => window.__closeRead({ tag: 'chan:srv-3', channels: [9] }));
ck(none === 0 && other === 0 && (await shownFull()).length === 2,
    'CONTROL read elsewhere, the page: a read of nothing shown, or of a channel the server notification does not stand for, closes nothing', `${none}, ${other}`);
// Its other channel read on this page: 7 at the wake and 8 here are all of it.
const rest = await page.evaluate(() => window.__closeRead({ tag: 'chan:srv-3', channels: [8] }));
const dmClosed = await page.evaluate(() => window.__closeRead({ tag: 'dm:conv-2' }));
ck(rest === 1 && dmClosed === 1 && (await shownFull()).length === 0,
    "read elsewhere, the page: a server's read one channel at the worker's wake and the other on the page closes, and a DM by tag", `${rest}, ${dmClosed}`);
ck((await readRecord()) === null, 'read elsewhere: and what was kept of it goes with it', JSON.stringify(await readRecord()));
// Two of its channels read at the same moment on the page: the record is
// changed in one transaction each, which the real IndexedDB runs one after
// the other, so neither read is lost (CONTROL: two reads that leave one of
// its channels unread close nothing).
apiState.answer = {
    items: [
        { tag: 'chan:srv-4', title: 'bob sent a message', body: 'New message', nav: 'server:srv-4', channels: [7, 8] },
        { tag: 'chan:srv-5', title: 'bob sent a message', body: 'New message', nav: 'server:srv-5', channels: [7, 8] },
    ],
};
await wake();
up = await waitShown(2);
const together = await page.evaluate(() => Promise.all([
    window.__closeRead({ tag: 'chan:srv-4', channels: [7] }),
    window.__closeRead({ tag: 'chan:srv-4', channels: [8] }),
    window.__closeRead({ tag: 'chan:srv-5', channels: [7] }),
    window.__closeRead({ tag: 'chan:srv-5', channels: [9] }),
]));
full = await shownFull();
ck(!full.some((n) => n.tag === 'chan:srv-4') && full.some((n) => n.tag === 'chan:srv-5'),
    'read elsewhere, the page: two reads at the same moment add up (CONTROL: 7 and 9 of 7 and 8 leave it up)', `${JSON.stringify(together)} ${full.map((n) => n.tag).join(' ')}`);
await closeAll();
// One the server names only because the push has promised a notification
// (all of it read on another device before the worker asked): the worker
// marks it, and the next wake closes it (CONTROL: an unread one stays).
apiState.answer = { items: [{ tag: 'dm:conv-5', title: 'alice sent you a message', body: 'New message', nav: 'dm:conv-5', already_read: true }], read: [{ tag: 'dm:conv-5' }] };
await wake();
up = await waitShown(1);
full = await shownFull();
ck(full.length === 1 && full[0].tag === 'dm:conv-5' && full[0].data?.seen === true,
    'read elsewhere: one shown only because the push had to show something is marked so', JSON.stringify(full));
apiState.answer = { items: [{ tag: 'dm:conv-6', title: 'dave sent you a message', body: 'New message', nav: 'dm:conv-6' }] };
await wake();
for (let i = 0; i < 50; i++) {
    full = await shownFull();
    if (full.some((n) => n.tag === 'dm:conv-6') && !full.some((n) => n.tag === 'dm:conv-5')) break;
    await new Promise((r) => setTimeout(r, 100));
}
ck(full.map((n) => n.tag).join(' ') === 'dm:conv-6', 'read elsewhere: and the next wake closes it, with nothing new read', full.map((n) => n.tag).join(' '));
apiState.answer = { items: [{ tag: 'dm:conv-7', title: 'erin sent you a message', body: 'New message', nav: 'dm:conv-7' }] };
await wake();
for (let i = 0; i < 50; i++) {
    full = await shownFull();
    if (full.some((n) => n.tag === 'dm:conv-7')) break;
    await new Promise((r) => setTimeout(r, 100));
}
await new Promise((r) => setTimeout(r, 300));
full = await shownFull();
ck(full.map((n) => n.tag).join(' ') === 'dm:conv-6 dm:conv-7', 'CONTROL read elsewhere: an unread one stays at the next wake', full.map((n) => n.tag).join(' '));
await closeAll();
// The same over a server's notification with a channel still unread: it
// replaces that one and stands for the unread channel alone (the one it names
// was read before it was shown, and that read is answered once, at this
// wake), so the read of the unread one closes it. It stood for both before,
// and stayed up for good.
apiState.answer = { items: [{ tag: 'chan:srv-6', title: 'carol sent a message', body: 'New message', nav: 'server:srv-6', channels: [8] }] };
await wake();
await waitShown(1);
apiState.answer = {
    items: [{ tag: 'chan:srv-6', title: 'bob sent a message', body: 'New message', nav: 'server:srv-6', channels: [5], already_read: true }],
    read: [{ tag: 'chan:srv-6', channels: [5] }],
};
await wake();
for (let i = 0; i < 50; i++) {
    full = await shownFull();
    if ((await shown()).some((n) => n.title === 'bob sent a message')) break;
    await new Promise((r) => setTimeout(r, 100));
}
full = await shownFull();
ck(full.length === 1 && JSON.stringify(full[0].data) === JSON.stringify({ nav: 'server:srv-6', channels: [8] }),
    "read elsewhere: one named only because the push had to show something, over a server's unread channel, stands for that channel alone", JSON.stringify(full));
apiState.answer = { items: [{ tag: 'dm:conv-8', title: 'dave sent you a message', body: 'New message', nav: 'dm:conv-8' }], read: [{ tag: 'chan:srv-6', channels: [8] }] };
await wake();
for (let i = 0; i < 50; i++) {
    full = await shownFull();
    if (full.some((n) => n.tag === 'dm:conv-8') && !full.some((n) => n.tag === 'chan:srv-6')) break;
    await new Promise((r) => setTimeout(r, 100));
}
ck(full.map((n) => n.tag).join(' ') === 'dm:conv-8', '... and the read of that channel closes it', full.map((n) => n.tag).join(' '));
await closeAll();
// And one shown only because the push had to show something REPLACED by a new
// message in another channel of that server: the new one stands for that
// channel alone (every channel of the one it replaces was read before it was
// shown), so the read of it closes it. It stood for both, and stayed up for
// good, the seen one's read having come and gone.
apiState.answer = {
    items: [{ tag: 'chan:srv-7', title: 'bob sent a message', body: 'New message', nav: 'server:srv-7', channels: [5], already_read: true }],
    read: [{ tag: 'chan:srv-7', channels: [5] }],
};
await wake();
await waitShown(1);
full = await shownFull();
ck(full.length === 1 && full[0].data?.seen === true, 'read elsewhere: (a server\'s one, marked as shown only because the push had to show something)', JSON.stringify(full));
apiState.answer = { items: [{ tag: 'chan:srv-7', title: 'carol sent a message', body: 'New message', nav: 'server:srv-7', channels: [6] }] };
await wake();
for (let i = 0; i < 50; i++) {
    if ((await shown()).some((n) => n.title === 'carol sent a message')) break;
    await new Promise((r) => setTimeout(r, 100));
}
full = await shownFull();
ck(full.length === 1 && JSON.stringify(full[0].data) === JSON.stringify({ nav: 'server:srv-7', channels: [6] }),
    'read elsewhere: a new message replacing it stands for its own channel alone', JSON.stringify(full));
apiState.answer = { items: [{ tag: 'dm:conv-10', title: 'dave sent you a message', body: 'New message', nav: 'dm:conv-10' }], read: [{ tag: 'chan:srv-7', channels: [6] }] };
await wake();
for (let i = 0; i < 50; i++) {
    full = await shownFull();
    if (full.some((n) => n.tag === 'dm:conv-10') && !full.some((n) => n.tag === 'chan:srv-7')) break;
    await new Promise((r) => setTimeout(r, 100));
}
ck(full.map((n) => n.tag).join(' ') === 'dm:conv-10', '... and the read of that channel closes it', full.map((n) => n.tag).join(' '));
apiState.answer = null;
await closeAll();

// ---- 7. The page's half: the backgrounded phone (api/webPushAway.ts) -------

const PUSH_AWAY = JSON.parse(fs.readFileSync(join(here, '..', 'src', 'tests', 'fixtures', 'pushAway.json'), 'utf8'));
const ANDROID_UA = 'Mozilla/5.0 (Linux; Android 15; Pixel 8) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Mobile Safari/537.36';
const DESKTOP_UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36';

// A stand-in backend: the part of src/ws.rs this needs — the bearer
// subprotocol, and ServerFeatures confirming what the socket announced AND
// this "server" supports (presence.rs, ClientCaps::features) — recording each
// socket's frames and its close, in the order they arrive.
const backend = { features: ['presence', 'push_away'], log: [], caps: [], sockets: new Map() };
const backendHttp = http.createServer((req, res) => { res.writeHead(404); res.end(); });
const wss = new WebSocketServer({ noServer: true, handleProtocols: (protocols) => (protocols.has('bearer') ? 'bearer' : false) });
backendHttp.on('upgrade', (req, socket, head) => {
    const url = new URL(req.url, 'http://x');
    if (url.pathname !== '/ws') { socket.destroy(); return; }
    wss.handleUpgrade(req, socket, head, (ws) => {
        const conn = backend.sockets.size + 1;
        backend.sockets.set(conn, ws);
        const caps = url.searchParams.getAll('caps');
        backend.caps.push(caps);
        const announced = (caps[0] ?? '').split(',');
        const confirmed = backend.features.filter((f) => announced.includes(f));
        if (confirmed.length > 0) ws.send(JSON.stringify({ type: 'ServerFeatures', payload: { features: confirmed } }));
        ws.on('message', (data) => {
            let frame;
            try { frame = JSON.parse(String(data)); } catch { return; }
            if (frame.type === 'Ping') { ws.send(JSON.stringify({ type: 'Pong' })); return; }
            backend.log.push({ conn, kind: 'frame', frame });
        });
        ws.on('close', () => backend.log.push({ conn, kind: 'close' }));
    });
});
await new Promise((resolve) => backendHttp.listen(0, '127.0.0.1', resolve));
const backendOrigin = `http://127.0.0.1:${backendHttp.address().port}`;

// The real modules, booted the way Chat.tsx does: the reporter, the socket,
// and a DirectMessage handed to the real notifyNewMessage.
const AWAY_ENTRY = `
import { startWebPushAwayReporter } from './api/webPushAway';
import { wsClient } from './api/websocket';
import { notifyNewMessage } from './api/desktopNotify';
import { pageToldAwayForPush } from './api/webPushLocal';
const w = window as unknown as Record<string, unknown>;
const decisions: unknown[] = [];
w.__decisions = decisions;
wsClient.on('DirectMessage', (m) => {
    const p = m.payload as { conversation_id: string; message_id: string };
    decisions.push({
        conv: p.conversation_id,
        toldAway: pageToldAwayForPush(),
        d: notifyNewMessage({
            title: 'alice sent you a message', isOwn: false, isMuted: false,
            notifyKey: 'dm:' + p.conversation_id, nav: 'dm:' + p.conversation_id,
            group: { key: 'dm:' + p.conversation_id, kind: 'dm', where: 'alice', author: 'alice', messageId: p.message_id },
        }),
    });
});
startWebPushAwayReporter();
void wsClient.connect(localStorage.getItem('auth_token') as string).catch(() => {});
`;
AWAY_BUNDLE = (await build({
    stdin: { contents: AWAY_ENTRY, resolveDir: join(here, '..', 'src'), loader: 'ts', sourcefile: 'away-rig.ts' },
    bundle: true,
    write: false,
    format: 'iife',
    platform: 'browser',
    define: {
        'process.env.NODE_ENV': '"production"',
        'import.meta.env': JSON.stringify({ DEV: false, PROD: true, MODE: 'test', VITE_API_URL: backendOrigin }),
        __APP_VERSION__: '"0.0.0"',
        __RC_ENABLED__: 'true',
    },
    logLevel: 'error',
})).outputFiles[0].text;

// A signed-in account (user 5) that turned Web Push on in this browser; the
// page's own Notification recorded (and still really shown by Chromium); the
// window unfocused, as a headless page cannot be; and the visibility stand-in.
const TOKEN = ['e30', Buffer.from(JSON.stringify({ sub: 5, exp: 4102444800 })).toString('base64url'), 'sig'].join('.');
const AWAY_INIT = `(() => {
    Document.prototype.hasFocus = () => false;
    const Real = window.Notification;
    const made = window.__made = [];
    class Recorded extends Real {
        constructor(title, options = {}) {
            const entry = { title, tag: options.tag ?? null, shown: false };
            made.push(entry);
            super(title, options);
            this.addEventListener('show', () => { entry.shown = true; });
        }
    }
    window.Notification = Recorded;
    window.__setHidden = (h) => {
        Object.defineProperty(document, 'visibilityState', { configurable: true, get: () => (h ? 'hidden' : 'visible') });
        Object.defineProperty(document, 'hidden', { configurable: true, get: () => h });
        document.dispatchEvent(new Event('visibilitychange'));
    };
    // The browser's own answer again (it says "hidden" while the page unloads).
    window.__realVisibility = () => {
        delete document.visibilityState;
        delete document.hidden;
    };
    localStorage.setItem('auth_token', ${JSON.stringify(TOKEN)});
    localStorage.setItem('puca_web_push_opt_in', '[5]');
})();`;

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
async function until(cond, ms = 5000) {
    for (let t = 0; t < ms; t += 50) {
        if (await cond()) return true;
        await sleep(50);
    }
    return !!(await cond());
}
const awayFrames = (conn) => backend.log.filter((e) => e.conn === conn && e.kind === 'frame' && e.frame.type === 'SetPushAway').map((e) => e.frame);

/** A Púca page with this user agent; resolves once its socket has connected. */
async function openAwayPage(userAgent) {
    const p = await context.newPage();
    const s = await context.newCDPSession(p);
    await s.send('Emulation.setUserAgentOverride', { userAgent });
    await p.addInitScript(AWAY_INIT);
    const before = backend.sockets.size;
    await p.goto(app.origin + '/away');
    await until(() => backend.sockets.size > before);
    await sleep(300); // ServerFeatures in, and whatever the page says to it
    return { p, conn: backend.sockets.size };
}
function sendDm(conn, conv) {
    backend.sockets.get(conn).send(JSON.stringify({
        type: 'DirectMessage',
        payload: { message_id: 'm-' + conv, conversation_id: conv, sender: { id: 6, username: 'alice' }, content: 'CIPHERTEXT', timestamp: 0 },
    }));
}
const decisionFor = (p, conv) => p.evaluate((c) => window.__decisions.find((d) => d.conv === c) ?? null, conv);
const madeFor = (p, tag) => p.evaluate((t) => window.__made.filter((n) => n.tag === t), tag);

// 7a. A phone (Android) on a server that understands it.
await closeAll();
const phone = await openAwayPage(ANDROID_UA);
ck(backend.caps.at(-1).length === 1 && backend.caps.at(-1)[0].split(',').includes('push_away'), 'the socket announces push_away in its one caps= list', JSON.stringify(backend.caps.at(-1)));
ck(awayFrames(phone.conn).length === 0, 'on screen, it says nothing (a fresh connection is present already)');
await phone.p.evaluate(() => window.__setHidden(true));
await until(() => awayFrames(phone.conn).length > 0);
ck(JSON.stringify(awayFrames(phone.conn)) === JSON.stringify([PUSH_AWAY.away]), 'hidden, it says so at once, in the bytes the server parses', JSON.stringify(awayFrames(phone.conn)));

// 7b. A message while it has said so: the push's notification, and no other.
sendDm(phone.conn, 'conv-away');
await until(async () => (await decisionFor(phone.p, 'conv-away')) !== null);
const awayDecision = await decisionFor(phone.p, 'conv-away');
ck(awayDecision?.toldAway === true && awayDecision?.d?.fire === true && awayDecision?.d?.quiet === true, 'the page takes the message quietly (no sound over the push)', JSON.stringify(awayDecision));
await wake(); // what the server now does for this browser
got = await waitShown(1);
await sleep(300);
const pageOwn = await madeFor(phone.p, 'dm:conv-away');
ck(got.length === 1 && got[0].title === 'alice sent you a message' && pageOwn.length === 0, 'ONE notification for it: the push’s, none from the page', JSON.stringify({ worker: got, page: pageOwn }));
await closeAll();

// 7c. Back on screen.
await phone.p.evaluate(() => window.__setHidden(false));
await until(() => awayFrames(phone.conn).length > 1);
ck(JSON.stringify(awayFrames(phone.conn)) === JSON.stringify([PUSH_AWAY.away, PUSH_AWAY.back]), 'on screen again, it takes it back', JSON.stringify(awayFrames(phone.conn)));

// 7d. A REAL pagehide: leaving the page. The frame must leave before the
// socket closes. The stand-in is taken away first: as the page unloads the
// browser itself says "hidden" and fires visibilitychange (after pagehide,
// measured), and a stand-in still saying "visible" would take it back.
await phone.p.evaluate(() => window.__realVisibility());
await phone.p.goto(app.origin + '/');
await until(() => backend.log.some((e) => e.conn === phone.conn && e.kind === 'close'));
const tail = backend.log.filter((e) => e.conn === phone.conn).slice(-2);
ck(tail.length === 2 && tail[0].kind === 'frame' && JSON.stringify(tail[0].frame) === JSON.stringify(PUSH_AWAY.away) && tail[1].kind === 'close', 'a real pagehide: the frame reaches the server BEFORE the socket closes', JSON.stringify(tail));
await phone.p.close();

// 7e. NEGATIVE CONTROL: a desktop browser's hidden tab keeps running and notifies itself.
const desk = await openAwayPage(DESKTOP_UA);
await desk.p.evaluate(() => window.__setHidden(true));
await sleep(500);
ck(awayFrames(desk.conn).length === 0, 'NEGATIVE CONTROL: a desktop browser’s hidden tab says nothing');
sendDm(desk.conn, 'conv-desk');
await until(async () => (await madeFor(desk.p, 'dm:conv-desk')).some((n) => n.shown));
const deskOwn = await madeFor(desk.p, 'dm:conv-desk');
ck(deskOwn.length === 1 && deskOwn[0].shown, 'and shows its own notification, as before', JSON.stringify(deskOwn));
await desk.p.close();

// 7f. An OLDER server (it never confirms push_away): nothing is sent, and the page notifies as before.
backend.features = ['presence'];
const oldServer = await openAwayPage(ANDROID_UA);
await oldServer.p.evaluate(() => window.__setHidden(true));
await sleep(500);
ck(awayFrames(oldServer.conn).length === 0, 'an older server is never sent the frame (it would answer an Error)');
sendDm(oldServer.conn, 'conv-old');
await until(async () => (await madeFor(oldServer.p, 'dm:conv-old')).some((n) => n.shown));
const oldOwn = await madeFor(oldServer.p, 'dm:conv-old');
// (Desktop Chromium playing Android: a real Android Chrome has no page
// notifications at all. What this shows is that nothing holds the page's own
// path back when no push will carry the message.)
ck(oldOwn.length === 1 && oldOwn[0].shown, 'and the page takes its own notification path, as before (nothing will push it)', JSON.stringify(oldOwn));
await oldServer.p.close();

await browser.close();
wss.close();
backendHttp.close();
for (const s of [app, api, pushService]) s.srv.close();
console.log(`\n${pass} passed, ${fail} failed`);
process.exit(fail === 0 ? 0 : 1);
