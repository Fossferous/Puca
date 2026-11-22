/*
 * Púca's service worker for the web app, scope "/". PUSH ONLY.
 *
 * It exists for one job: when the server rings this browser's Web Push
 * doorbell (src/wake/webpush.rs), put a notification on screen, and open the
 * right conversation when it is tapped. It has NO fetch listener, so it never
 * sees a request the page makes and caches nothing: the app is not available
 * offline because of it, and nothing the app shows is ever written to disk
 * here. Púca Notes' own worker (/notes/sw.js, scope /notes/) is unaffected —
 * a page is controlled by the worker with the most specific scope.
 *
 * THE PUSH CARRIES NOTHING. Its payload is the constant {"w":"1"}, the same
 * for every user and every reason, so this worker does not even read it.
 * What knocked is asked of the user's OWN server, over TLS, with this
 * subscription's own secret (kept in IndexedDB by api/webPush.ts; it can read
 * the titles of what is waiting for this user and nothing else). The answer is
 * the content-free text the Android app shows ("alice sent you a message" /
 * "New message"): never message content, which stays encrypted end to end and
 * never reaches a lock screen.
 *
 * EVERY PUSH SHOWS A NOTIFICATION. iOS revokes a subscription whose pushes
 * show nothing, and Chrome shows its own "updated in the background" notice
 * instead. So when the server cannot be asked (offline, slow, signed out), the
 * generic "New activity in Púca" is shown rather than nothing. The server
 * applies this device's mutes and blocks BEFORE it sends, for the same reason.
 *
 * READ ON ANOTHER DEVICE (src/read_elsewhere.rs). The answer also says which
 * conversations the account has had in front of it on another device since
 * this worker last asked (`read`), and the worker closes what it shows of them
 * BEFORE it shows anything new. That is the only way it can hear of one: a
 * read is never pushed (a push must show a notification), so a notification
 * read elsewhere goes at the next push to this browser, or when the app opens
 * here and its page closes it. A server's notification (one per server, like
 * Android's) says in its data which channels it stands for, and closes only
 * when every one of them was read (closableByRead; the page has the same rule,
 * api/webPushLocal.ts workerNotificationClosable).
 *
 * Plain JavaScript, copied verbatim by Vite from public/. Its strings are
 * pinned by src/push_web_handlers.rs and its behaviour by
 * src/tests/webPushWorker.test.ts and e2e/web-push-real-browser.mjs.
 */
'use strict';

const DB_NAME = 'puca-push';
const DB_STORE = 'cfg';
const DB_KEY = 'subscription';
const GENERIC_TITLE = 'Púca';
const GENERIC_BODY = 'New activity in Púca';
const GENERIC_TAG = 'puca-activity';
const ICON = '/icon-192.png';
const PENDING_TIMEOUT_MS = 6000;
const MAX_ITEMS = 4;
const MAX_READS = 64;
const MAX_CHANNELS = 500;
// Chat.tsx's notification-tap targets, and nothing else: a tap can only ever
// open a conversation, a server or a clip prompt.
const NAV_RE = /^(dm|server|clip):[A-Za-z0-9_-]{1,80}$/;

function validNav(nav) {
    return typeof nav === 'string' && NAV_RE.test(nav) ? nav : null;
}

self.addEventListener('install', () => {
    // A new sw.js takes over at once: it holds no cache that could disagree
    // with the page.
    self.skipWaiting();
});

self.addEventListener('activate', (event) => {
    event.waitUntil(self.clients.claim());
});

function readConfig() {
    return new Promise((resolve) => {
        let req;
        try {
            req = indexedDB.open(DB_NAME, 1);
        } catch {
            resolve(null);
            return;
        }
        req.onupgradeneeded = () => req.result.createObjectStore(DB_STORE);
        req.onerror = () => resolve(null);
        req.onsuccess = () => {
            const db = req.result;
            try {
                const get = db.transaction(DB_STORE, 'readonly').objectStore(DB_STORE).get(DB_KEY);
                get.onsuccess = () => { db.close(); resolve(get.result || null); };
                get.onerror = () => { db.close(); resolve(null); };
            } catch {
                db.close();
                resolve(null);
            }
        };
    });
}

function clearConfig() {
    return new Promise((resolve) => {
        let req;
        try {
            req = indexedDB.open(DB_NAME, 1);
        } catch {
            resolve();
            return;
        }
        req.onupgradeneeded = () => req.result.createObjectStore(DB_STORE);
        req.onerror = () => resolve();
        req.onsuccess = () => {
            const db = req.result;
            try {
                const tx = db.transaction(DB_STORE, 'readwrite');
                tx.objectStore(DB_STORE).delete(DB_KEY);
                tx.oncomplete = () => { db.close(); resolve(); };
                tx.onerror = () => { db.close(); resolve(); };
            } catch {
                db.close();
                resolve();
            }
        };
    });
}

/** What the server says knocked ({ items, read }), or null when it could not
 *  be asked. */
async function whatKnocked(cfg) {
    if (!cfg || typeof cfg.api !== 'string' || typeof cfg.secret !== 'string' || typeof cfg.id !== 'number') {
        return null;
    }
    const ctl = new AbortController();
    const timer = setTimeout(() => ctl.abort(), PENDING_TIMEOUT_MS);
    try {
        const res = await fetch(cfg.api.replace(/\/+$/, '') + '/push/web/pending', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ id: cfg.id, secret: cfg.secret }),
            credentials: 'omit',
            cache: 'no-store',
            signal: ctl.signal,
        });
        if (res.status === 410 || res.status === 404) {
            // The session that subscribed has ended (signed out, revoked) or
            // the subscription is gone: stop being addressable at all.
            await clearConfig();
            try {
                const sub = await self.registration.pushManager.getSubscription();
                if (sub) await sub.unsubscribe();
            } catch { /* nothing more to do */ }
            return null;
        }
        if (!res.ok) return null;
        const body = await res.json();
        if (!Array.isArray(body && body.items)) return null;
        return { items: body.items, read: Array.isArray(body.read) ? body.read : [] };
    } catch {
        return null;
    } finally {
        clearTimeout(timer);
    }
}

/** Channel ids, or null when there is no list to trust. */
function cleanChannels(list) {
    if (!Array.isArray(list) || list.length === 0 || list.length > MAX_CHANNELS) return null;
    return list.every((c) => Number.isSafeInteger(c) && c > 0) ? list.slice() : null;
}

function cleanItems(items) {
    const out = [];
    for (const it of items || []) {
        if (!it || typeof it.title !== 'string' || typeof it.body !== 'string' || typeof it.tag !== 'string') continue;
        out.push({
            title: it.title.slice(0, 120),
            body: it.body.slice(0, 120),
            tag: it.tag.slice(0, 100),
            nav: validNav(it.nav),
            channels: cleanChannels(it.channels),
        });
        if (out.length === MAX_ITEMS) break;
    }
    return out;
}

function cleanReads(reads) {
    const out = [];
    for (const r of reads || []) {
        if (!r || typeof r.tag !== 'string' || r.tag.length > 100) continue;
        out.push({ tag: r.tag, channels: cleanChannels(r.channels) || [], all: r.all === true });
        if (out.length === MAX_READS) break;
    }
    return out;
}

/** May `read` close notification `n`? The page's rule word for word
 *  (api/webPushLocal.ts, workerNotificationClosable). */
function closableByRead(n, read) {
    if (!n || n.tag !== read.tag) return false;
    if (read.tag.startsWith('dm:')) return true;
    if (!read.tag.startsWith('chan:')) return false;
    if (read.all === true) return true;
    const covered = n.data && Array.isArray(n.data.channels) ? n.data.channels : null;
    if (!covered || covered.length === 0) return false;
    const readIds = read.channels || [];
    return covered.every((c) => readIds.includes(c));
}

async function shownWithTag(tag) {
    if (typeof self.registration.getNotifications !== 'function') return [];
    try {
        return (await self.registration.getNotifications({ tag })) || [];
    } catch {
        return [];
    }
}

/** Close what was read elsewhere, but for a tag about to be shown again
 *  (`showing`): the new one replaces it, and a close on its way could take
 *  the new one down with it. Says, per tag, the channels read. */
async function applyReads(reads, showing) {
    const readChannels = new Map();
    for (const r of reads) {
        if (!showing.has(r.tag)) {
            for (const n of await shownWithTag(r.tag)) {
                if (closableByRead(n, r)) {
                    try { n.close(); } catch { /* already gone */ }
                }
            }
        }
        const had = readChannels.get(r.tag) || { channels: new Set(), all: false };
        for (const c of r.channels) had.channels.add(c);
        had.all = had.all || r.all;
        readChannels.set(r.tag, had);
    }
    return readChannels;
}

/** The channels a server's notification will stand for: the new item's, and
 *  those of the one it replaces that were not read since. Null (unknown)
 *  when either side did not say. */
async function coverage(it, readChannels) {
    if (!it.tag.startsWith('chan:') || !it.channels) return null;
    const out = new Set(it.channels);
    const read = readChannels.get(it.tag) || { channels: new Set(), all: false };
    // The whole server read since: nothing of the one it replaces is left.
    if (read.all) return [...out].slice(0, MAX_CHANNELS);
    for (const prev of await shownWithTag(it.tag)) {
        const pc = prev.data && Array.isArray(prev.data.channels) ? prev.data.channels : null;
        if (!pc) return null;
        for (const c of pc) if (!read.channels.has(c)) out.add(c);
    }
    return [...out].slice(0, MAX_CHANNELS);
}

async function showForPush() {
    let items = [];
    let readChannels = new Map();
    try {
        const knocked = await whatKnocked(await readConfig());
        items = cleanItems(knocked && knocked.items);
        readChannels = await applyReads(cleanReads(knocked && knocked.read), new Set(items.map((it) => it.tag)));
    } catch {
        items = [];
    }
    if (items.length === 0) {
        await self.registration.showNotification(GENERIC_TITLE, {
            body: GENERIC_BODY,
            tag: GENERIC_TAG,
            icon: ICON,
            data: { nav: null },
        });
        return;
    }
    for (const it of items) {
        const channels = await coverage(it, readChannels);
        await self.registration.showNotification(it.title, {
            body: it.body,
            tag: it.tag,
            icon: ICON,
            data: channels ? { nav: it.nav, channels } : { nav: it.nav },
        });
    }
}

self.addEventListener('push', (event) => {
    // event.data is the constant {"w":"1"} and is deliberately never read.
    event.waitUntil(
        showForPush().catch(() =>
            self.registration.showNotification(GENERIC_TITLE, { body: GENERIC_BODY, tag: GENERIC_TAG, icon: ICON }),
        ),
    );
});

async function openTarget(nav) {
    const wins = await self.clients.matchAll({ type: 'window', includeUncontrolled: true });
    const own = wins.filter((w) => {
        try {
            const u = new URL(w.url);
            return u.origin === self.location.origin && !u.pathname.startsWith('/notes/');
        } catch {
            return false;
        }
    });
    if (own.length > 0) {
        const win = own.find((w) => w.focused) || own[0];
        try { await win.focus(); } catch { /* the OS may refuse; the message still lands */ }
        if (nav) win.postMessage({ type: 'puca-nav', nav });
        return;
    }
    await self.clients.openWindow(nav ? '/?nav=' + encodeURIComponent(nav) : '/');
}

self.addEventListener('notificationclick', (event) => {
    event.notification.close();
    const nav = validNav(event.notification.data && event.notification.data.nav);
    event.waitUntil(openTarget(nav));
});
