/**
 * The web app's push state on THIS browser, as a leaf: no app imports, so
 * Púca Notes' sign-out can drop it too without pulling Púca in
 * (api/webPush.ts is the rest of the feature).
 *
 * TWO pieces of stored state, deliberately apart (and, at the bottom, one
 * in memory: what this page last told its server, `pageToldAwayForPush`):
 *  - the OPT-IN, kept PER ACCOUNT (by user id) in localStorage. A per-browser
 *    switch carried one person's "notify me" to whoever signed in next on a
 *    shared browser, whose names then reached the lock screen without them
 *    ever tapping it. Now each account opts in for itself, and the server
 *    refuses to move a browser's push address to another account without
 *    that account's tap (`takeover`, push_web_handlers.rs).
 *  - what the service worker reads (public/sw.js): the API address, the
 *    subscription id and its secret, in IndexedDB, and beside it the
 *    channels read of each server notification it has up (WORKER_READS_KEY,
 *    ids only), which this page adds to as well.
 */

export const PUSH_DB = 'puca-push';
export const PUSH_STORE = 'cfg';
export const PUSH_KEY = 'subscription';
export const SW_SCOPE = '/';
const OPT_IN_KEY = 'puca_web_push_opt_in';
/** Fired on window when an account's opt-in changes (Settings re-reads it). */
export const OPT_IN_EVENT = 'webPushOptInChanged';

/** What the worker needs, in IndexedDB. `endpoint` and `key` let a later
 *  start notice that the browser's subscription or the server's key changed. */
export interface WorkerConfig {
    api: string;
    id: number;
    secret: string;
    endpoint: string;
    key: string;
}

function readOptIns(): number[] {
    try {
        const raw = localStorage.getItem(OPT_IN_KEY);
        const parsed: unknown = raw ? JSON.parse(raw) : [];
        return Array.isArray(parsed) ? parsed.filter((n): n is number => Number.isSafeInteger(n)) : [];
    } catch {
        return [];
    }
}

/** Has account `uid` turned on notifications on this browser? */
export function webPushOptedIn(uid: number | null): boolean {
    return uid !== null && readOptIns().includes(uid);
}

export function setWebPushOptIn(uid: number | null, on: boolean): void {
    if (uid === null) return;
    const now = readOptIns().filter((n) => n !== uid);
    if (on) now.push(uid);
    try {
        localStorage.setItem(OPT_IN_KEY, JSON.stringify(now));
    } catch { /* storage off: the switch simply does not stick */ }
    try {
        window.dispatchEvent(new CustomEvent(OPT_IN_EVENT));
    } catch { /* no DOM */ }
}

function openDb(): Promise<IDBDatabase> {
    return new Promise((resolve, reject) => {
        const req = indexedDB.open(PUSH_DB, 1);
        req.onupgradeneeded = () => req.result.createObjectStore(PUSH_STORE);
        req.onsuccess = () => resolve(req.result);
        req.onerror = () => reject(req.error);
    });
}

export async function readWorkerConfig(): Promise<WorkerConfig | null> {
    try {
        const db = await openDb();
        try {
            return await new Promise((resolve) => {
                const get = db.transaction(PUSH_STORE, 'readonly').objectStore(PUSH_STORE).get(PUSH_KEY);
                get.onsuccess = () => resolve((get.result as WorkerConfig | undefined) ?? null);
                get.onerror = () => resolve(null);
            });
        } finally {
            db.close();
        }
    } catch {
        return null;
    }
}

export async function writeWorkerConfig(cfg: WorkerConfig | null): Promise<void> {
    try {
        const db = await openDb();
        try {
            await new Promise<void>((resolve, reject) => {
                const tx = db.transaction(PUSH_STORE, 'readwrite');
                if (cfg) tx.objectStore(PUSH_STORE).put(cfg, PUSH_KEY);
                else {
                    tx.objectStore(PUSH_STORE).delete(PUSH_KEY);
                    // And what was read of its notifications (WORKER_READS_KEY).
                    tx.objectStore(PUSH_STORE).delete(WORKER_READS_KEY);
                }
                tx.oncomplete = () => resolve();
                tx.onerror = () => reject(tx.error);
            });
        } finally {
            db.close();
        }
    } catch {
        /* a browser with storage off: the worker shows the generic text */
    }
}

/**
 * Make this browser unaddressable: unsubscribe its push subscription and
 * forget the worker's secret. Returns the endpoint it had, for a caller that
 * can still tell the server. Local only, so it works with the session gone.
 */
export async function dropLocalWebPush(): Promise<string | null> {
    let endpoint: string | null = null;
    try {
        if (typeof navigator !== 'undefined' && 'serviceWorker' in navigator) {
            const reg = await navigator.serviceWorker.getRegistration(SW_SCOPE);
            const sub = (await reg?.pushManager.getSubscription()) ?? null;
            endpoint = sub?.endpoint ?? null;
            try { await sub?.unsubscribe(); } catch { /* best effort */ }
        }
    } catch { /* no worker: nothing subscribed */ }
    const cfg = await readWorkerConfig();
    await writeWorkerConfig(null);
    return endpoint ?? cfg?.endpoint ?? null;
}

/**
 * An explicit sign-out (Púca's, or Púca Notes' — the same browser): account
 * `uid` is opted out here, and the browser stops being addressable. The
 * server deletes the signed-out session's row itself (/auth/logout-session).
 */
export async function signOutWebPush(uid: number | null): Promise<string | null> {
    setWebPushOptIn(uid, false);
    return dropLocalWebPush();
}

/**
 * Close every notification the push worker has up. public/sw.js shows only
 * the pushes of the account this browser was subscribed for ("alice sent you
 * a message", a channel's name), and nothing else ever closed one: the page
 * has none of its own to close, so they stayed in the browser's list, and on
 * a phone's lock screen, after a sign-out. Local; quiet where there is no
 * worker (the desktop and Android apps, a browser without one).
 */
export async function closeWorkerNotifications(): Promise<void> {
    try {
        if (typeof navigator === 'undefined' || !('serviceWorker' in navigator)) return;
        const reg = await navigator.serviceWorker.getRegistration(SW_SCOPE);
        const shown = (await reg?.getNotifications()) ?? [];
        for (const n of shown) {
            try { n.close(); } catch { /* already gone */ }
        }
        // What was read of them goes with them.
        if (reg) await withWorkerReadRecord((rec) => { for (const k of Object.keys(rec)) delete rec[k]; });
    } catch { /* no worker: none shown */ }
}

// ---- what was read of a server's notification (shared with public/sw.js) --

/**
 * The record of channels read since a server's worker notification was shown,
 * beside the worker's config: { 'chan:<server>': [channel ids] }. Ids only.
 * A server's notification stands for several channels (`data.channels`), and a
 * read names some of them (one channel seen here, another on the desktop, at
 * different times): each read that leaves it up adds its channels here, so
 * the one that reads the last of them closes it. public/sw.js keeps the same
 * record under the same key (READS_KEY), adds to it at a wake, and drops a
 * tag's when it shows a new notification for it; both drop it with the
 * notification, and at sign-out.
 */
export const WORKER_READS_KEY = 'reads';
const MAX_READ_TAGS = 64;
const MAX_READ_CHANNELS = 500;
type WorkerReadRecord = Record<string, number[]>;

function cleanReadRecord(v: unknown): WorkerReadRecord {
    const out: WorkerReadRecord = {};
    if (!v || typeof v !== 'object' || Array.isArray(v)) return out;
    for (const tag of Object.keys(v).slice(-MAX_READ_TAGS)) {
        if (!tag.startsWith('chan:') || tag.length > 100) continue;
        const ids = (v as Record<string, unknown>)[tag];
        if (!Array.isArray(ids) || ids.length === 0 || ids.length > MAX_READ_CHANNELS) continue;
        if (ids.every((c): c is number => Number.isSafeInteger(c) && (c as number) > 0)) out[tag] = ids.slice();
    }
    return out;
}

/**
 * Run `change` on the record and store what it leaves, in ONE transaction, so
 * the worker (or another of this page's reads) changing it at the same moment
 * neither loses nor is lost. `change` runs synchronously inside it; without
 * storage it runs on an empty record and nothing is kept. public/sw.js
 * withReadRecord is its twin.
 */
function withWorkerReadRecord<T>(change: (rec: WorkerReadRecord) => T): Promise<T> {
    return new Promise<T>((resolve) => {
        let ran = false;
        let result: T;
        const run = (rec: WorkerReadRecord): T => {
            if (!ran) {
                ran = true;
                result = change(rec);
            }
            return result;
        };
        openDb().then((db) => {
            try {
                const tx = db.transaction(PUSH_STORE, 'readwrite');
                const store = tx.objectStore(PUSH_STORE);
                const get = store.get(WORKER_READS_KEY);
                get.onsuccess = () => {
                    const rec = cleanReadRecord(get.result);
                    run(rec);
                    if (Object.keys(rec).length > 0) store.put(rec, WORKER_READS_KEY);
                    else store.delete(WORKER_READS_KEY);
                };
                tx.oncomplete = () => { db.close(); resolve(run({})); };
                tx.onerror = () => { db.close(); resolve(run({})); };
                tx.onabort = () => { db.close(); resolve(run({})); };
            } catch {
                db.close();
                resolve(run({}));
            }
        }, () => resolve(run({})));
    });
}

/** Add `ids` to what the record says was read of `tag`'s notification. */
function recordWorkerRead(rec: WorkerReadRecord, tag: string, ids: number[]): void {
    if (ids.length === 0) return;
    const had = rec[tag] ?? [];
    const next = had.concat(ids.filter((c) => !had.includes(c))).slice(0, MAX_READ_CHANNELS);
    delete rec[tag]; // re-added last: the newest is kept when it is full
    rec[tag] = next;
    const tags = Object.keys(rec);
    for (let i = 0; i < tags.length - MAX_READ_TAGS; i++) delete rec[tags[i]];
}

/**
 * A conversation read (on another device of the account, or here) as the push
 * worker's notifications are tagged: 'dm:<conversation>', or 'chan:<server>'
 * with the channels read (`all`: the whole server was marked read). The same
 * shape `/push/web/pending` answers in `read` (src/push_web_handlers.rs,
 * PendingRead).
 */
export interface WorkerRead {
    tag: string;
    channels?: number[];
    all?: boolean;
}

/**
 * May `read` close a worker notification tagged `tag` that carries `data`?
 * public/sw.js has the same rule (closableByRead), pinned case by case by
 * the same table in webPushWorker.test.ts. A DM's closes outright. A server's
 * notification (one per server, like Android's) stands for the channels in
 * its `data.channels`, and closes only if every one of them was read, now or
 * `earlier` (the record, WORKER_READS_KEY), or the whole server was; one
 * shown by a worker from before it said which channels (no list) closes only
 * for the whole server.
 */
export function workerNotificationClosable(tag: string, data: unknown, read: WorkerRead, earlier?: readonly number[]): boolean {
    if (tag !== read.tag) return false;
    if (tag.startsWith('dm:')) return true;
    if (!tag.startsWith('chan:')) return false;
    if (read.all === true) return true;
    const covered = data && typeof data === 'object' ? (data as { channels?: unknown }).channels : undefined;
    if (!Array.isArray(covered) || covered.length === 0) return false;
    const readIds = read.channels ?? [];
    const before = earlier ?? [];
    return covered.every((c) => readIds.includes(c as number) || before.includes(c as number));
}

/**
 * Close what the push worker shows for a conversation read: on another
 * device (api/readElsewhere.ts), or on this page (desktopNotify.ts,
 * `seeConversation`). A server's notification that the read leaves up keeps
 * what it read in the record, so the read of its last channel closes it.
 * Local; quiet where there is no worker. Settles with how many it closed.
 */
export async function closeWorkerNotificationsFor(read: WorkerRead): Promise<number> {
    let shown: readonly Notification[] = [];
    try {
        if (typeof navigator === 'undefined' || !('serviceWorker' in navigator)) return 0;
        const reg = await navigator.serviceWorker.getRegistration(SW_SCOPE);
        shown = (await reg?.getNotifications({ tag: read.tag })) ?? [];
    } catch { /* no worker: none shown */ }
    if (shown.length === 0) return 0;
    return withWorkerReadRecord((rec) => {
        let closed = 0;
        for (const n of shown) {
            const covered = (n.data as { channels?: unknown } | null | undefined)?.channels;
            if (workerNotificationClosable(n.tag, n.data, read, rec[n.tag])) {
                try { n.close(); closed++; } catch { /* already gone */ }
                delete rec[n.tag];
            } else if (n.tag === read.tag && n.tag.startsWith('chan:') && Array.isArray(covered) && covered.length > 0) {
                recordWorkerRead(rec, n.tag, (read.channels ?? []).filter((c) => covered.includes(c)));
            }
        }
        return closed;
    });
}

// ---- what this page told its server (in memory, this page only) ----------

let toldAwayForPush = false;

/**
 * Has this page told its current socket's server that it cannot show a
 * notification by itself (`SetPushAway`, api/webPushAway.ts)? Then the
 * server pushes this browser's notifications, the service worker shows them,
 * and the page raises none of its own (desktopNotify.ts): one from each would
 * be every message twice. False again the moment the page is back on screen
 * or its socket closes.
 */
export function pageToldAwayForPush(): boolean {
    return toldAwayForPush;
}

/** For api/webPushAway.ts only. */
export function setPageToldAwayForPush(away: boolean): void {
    toldAwayForPush = away;
}
