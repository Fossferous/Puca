import { describe, it, expect, vi } from 'vitest';
import fs from 'node:fs';
import path from 'node:path';
import { makeFakeIndexedDb, type FakeIndexedDb } from './fakeIndexedDb';
import workerCases from './fixtures/workerReadCases.json';

/**
 * public/sw.js — the web app's push worker — run against a fake worker scope.
 *
 * What must never regress:
 *  - EVERY push shows a notification (iOS revokes a subscription whose pushes
 *    show nothing), including when the server cannot be asked;
 *  - the push's own payload is never read (it is a constant, and the worker
 *    has no business with it);
 *  - what is shown is what the user's own server said, filtered to the
 *    fields a lock screen may carry, and a tap opens only a conversation,
 *    a server or a clip prompt;
 *  - there is no fetch listener (the worker caches nothing, serves nothing);
 *  - a conversation read on another device (`read` in the answer) closes
 *    what it shows of it before anything new is shown, and a server's
 *    notification only when every channel it stands for was read (the same
 *    table as the page's rule, fixtures/workerReadCases.json).
 *
 * The real-browser half (a real Chromium registering it and showing a
 * notification for a real push) is e2e/web-push-real-browser.mjs.
 */

const SRC = fs.readFileSync(path.join(__dirname, '..', '..', 'public', 'sw.js'), 'utf8');

type Listener = (e: unknown) => void;

interface Win {
    url: string;
    focused?: boolean;
    focus: ReturnType<typeof vi.fn>;
    postMessage: ReturnType<typeof vi.fn>;
}

function win(url: string, focused = false): Win {
    return { url, focused, focus: vi.fn().mockResolvedValue(undefined), postMessage: vi.fn() };
}

/** A notification the browser has up, as getNotifications hands it out. */
interface Live { title: string; tag: string; data: unknown; closed: boolean; closeCalled: boolean; close: () => void }

function loadWorker(opts: {
    idb?: FakeIndexedDb;
    fetch?: (url: string, init: RequestInit) => Promise<Response>;
    windows?: Win[];
    /** Already up before this push: [tag, data]. */
    up?: [string, unknown][];
} = {}) {
    const listeners = new Map<string, Listener>();
    const shown: { title: string; options: NotificationOptions & { data?: { nav: string | null; channels?: number[] } } }[] = [];
    const live: Live[] = [];
    const putUp = (title: string, tag: string, data: unknown) => {
        // A notification with the same tag replaces the one up (it is gone
        // from getNotifications), as every browser does.
        for (const l of live) if (l.tag === tag) l.closed = true;
        const l: Live = { title, tag, data, closed: false, closeCalled: false, close: () => { l.closed = true; l.closeCalled = true; } };
        live.push(l);
        return l;
    };
    const before = (opts.up ?? []).map(([tag, data]) => putUp('earlier', tag, data));
    const unsubscribe = vi.fn().mockResolvedValue(true);
    const idb = opts.idb ?? makeFakeIndexedDb();
    const fetchFn = vi.fn(opts.fetch ?? (async () => { throw new Error('offline'); }));
    const self = {
        addEventListener: (t: string, fn: Listener) => listeners.set(t, fn),
        skipWaiting: vi.fn(),
        location: { origin: 'https://app.example.com' },
        clients: {
            claim: vi.fn().mockResolvedValue(undefined),
            matchAll: vi.fn().mockResolvedValue(opts.windows ?? []),
            openWindow: vi.fn().mockResolvedValue(null),
        },
        registration: {
            showNotification: vi.fn(async (title: string, options: NotificationOptions) => {
                shown.push({ title, options: options as never });
                putUp(title, options.tag ?? '', (options as { data?: unknown }).data);
            }),
            getNotifications: vi.fn(async (o?: { tag?: string }) => live.filter(l => !l.closed && (!o?.tag || l.tag === o.tag))),
            pushManager: { getSubscription: vi.fn().mockResolvedValue({ unsubscribe }) },
        },
    };
    new Function('self', 'indexedDB', 'fetch', SRC)(self, idb, fetchFn);

    let payloadRead = false;
    const push = async () => {
        let waited: Promise<unknown> | undefined;
        listeners.get('push')!({
            get data() {
                payloadRead = true;
                return { json: () => ({ w: '1' }), text: () => '{"w":"1"}' };
            },
            waitUntil: (p: Promise<unknown>) => { waited = p; },
        });
        await waited;
    };
    const click = async (nav: unknown) => {
        let waited: Promise<unknown> | undefined;
        const close = vi.fn();
        listeners.get('notificationclick')!({
            notification: { data: { nav }, close },
            waitUntil: (p: Promise<unknown>) => { waited = p; },
        });
        await waited;
        return close;
    };
    return { self, listeners, shown, live, before, fetchFn, unsubscribe, idb, push, click, payloadRead: () => payloadRead };
}

/** Write the config the page would write (api/webPush.ts), or (`key`
 *  'reads') the record of channels read since a server's notification was
 *  shown (api/webPushLocal.ts, WORKER_READS_KEY). */
async function seed(idb: FakeIndexedDb, cfg: Record<string, unknown>, key = 'subscription') {
    await new Promise<void>((resolve) => {
        const req = idb.open('puca-push', 1) as {
            result: { createObjectStore(s: string): void; transaction(s: string): { objectStore(): { put(v: unknown, k: string): void }; oncomplete?: () => void } };
            onupgradeneeded?: () => void;
            onsuccess?: () => void;
        };
        req.onupgradeneeded = () => req.result.createObjectStore('cfg');
        req.onsuccess = () => {
            const tx = req.result.transaction('cfg');
            tx.objectStore().put(cfg, key);
            tx.oncomplete = () => resolve();
        };
    });
}

/** What the fake IndexedDB holds under `key` in the worker's store. */
function stored(idb: FakeIndexedDb, key: string): unknown {
    return idb.data.get('puca-push')?.get('cfg')?.get(key);
}

const CFG = { api: 'https://chat.example.com/', id: 42, secret: 'sek-ret', endpoint: 'https://fcm.googleapis.com/x', key: 'K' };

function answering(status: number, body: unknown) {
    return async () => new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } });
}

/** The server's answers to one wake after another. */
function answeringInTurn(...bodies: unknown[]) {
    let i = 0;
    return async () => new Response(JSON.stringify(bodies[Math.min(i++, bodies.length - 1)]), { status: 200, headers: { 'Content-Type': 'application/json' } });
}

describe('public/sw.js — the push worker', () => {
    it('has no fetch listener and nothing that caches', () => {
        const w = loadWorker();
        expect([...w.listeners.keys()].sort()).toEqual(['activate', 'install', 'notificationclick', 'push']);
        expect(SRC).not.toMatch(/\bcaches\s*\./); // the Cache API, not the word
    });

    it('shows what the server says knocked, never reading the push payload', async () => {
        const idb = makeFakeIndexedDb();
        await seed(idb, CFG);
        const w = loadWorker({
            idb,
            fetch: answering(200, {
                items: [
                    { tag: 'dm:conv-1', title: 'alice sent you a message', body: 'New message', nav: 'dm:conv-1' },
                    { tag: 'chan:srv-1', title: 'bob sent a message', body: 'New message', nav: 'server:srv-1' },
                ],
            }),
        });
        await w.push();
        expect(w.payloadRead()).toBe(false);
        expect(w.shown.map((s) => [s.title, s.options.body, s.options.tag, s.options.data?.nav])).toEqual([
            ['alice sent you a message', 'New message', 'dm:conv-1', 'dm:conv-1'],
            ['bob sent a message', 'New message', 'chan:srv-1', 'server:srv-1'],
        ]);
        // Asked THIS server, with the subscription's secret, no cookies.
        const [url, init] = w.fetchFn.mock.calls[0] as [string, RequestInit];
        expect(url).toBe('https://chat.example.com/push/web/pending');
        expect(init.method).toBe('POST');
        expect(init.credentials).toBe('omit');
        expect(JSON.parse(String(init.body))).toEqual({ id: 42, secret: 'sek-ret' });
    });

    it('shows the generic notification when the server cannot be asked', async () => {
        const idb = makeFakeIndexedDb();
        await seed(idb, CFG);
        const w = loadWorker({ idb }); // fetch rejects: offline
        await w.push();
        expect(w.shown).toHaveLength(1);
        expect(w.shown[0].title).toBe('Púca');
        expect(w.shown[0].options.body).toBe('New activity in Púca');
        expect(w.shown[0].options.tag).toBe('puca-activity');
    });

    it('shows the generic notification with no config, without asking anyone', async () => {
        const w = loadWorker();
        await w.push();
        expect(w.fetchFn).not.toHaveBeenCalled();
        expect(w.shown.map((s) => s.title)).toEqual(['Púca']);
    });

    it('shows the generic notification for an empty answer and for a server error', async () => {
        for (const f of [answering(200, { items: [] }), answering(503, 'down'), answering(200, { nope: 1 })]) {
            const idb = makeFakeIndexedDb();
            await seed(idb, CFG);
            const w = loadWorker({ idb, fetch: f });
            await w.push();
            expect(w.shown.map((s) => s.options.body)).toEqual(['New activity in Púca']);
        }
    });

    it('a 410 (the session that subscribed has ended) forgets the secret and unsubscribes', async () => {
        const idb = makeFakeIndexedDb();
        await seed(idb, CFG);
        const w = loadWorker({ idb, fetch: answering(410, 'gone') });
        await w.push();
        expect(w.unsubscribe).toHaveBeenCalledTimes(1);
        expect(idb.data.get('puca-push')!.get('cfg')!.has('subscription')).toBe(false);
        // ...and still shows something: iOS counts silent pushes.
        expect(w.shown).toHaveLength(1);
        // Control: a 200 does neither.
        const idb2 = makeFakeIndexedDb();
        await seed(idb2, CFG);
        const w2 = loadWorker({ idb: idb2, fetch: answering(200, { items: [] }) });
        await w2.push();
        expect(w2.unsubscribe).not.toHaveBeenCalled();
        expect(idb2.data.get('puca-push')!.get('cfg')!.has('subscription')).toBe(true);
    });

    it('keeps only lock-screen fields, at most four, and refuses a tap target that is not a conversation', async () => {
        const idb = makeFakeIndexedDb();
        await seed(idb, CFG);
        const items = [
            { tag: 't1', title: 'x'.repeat(500), body: 'New message', nav: 'javascript:alert(1)', content: 'SECRET' },
            { tag: 't2', title: 'b', body: 'New message', nav: 'https://evil.example/' },
            { tag: 't3', title: 'c', body: 'New message', nav: 'dm:ok-1' },
            { tag: 't4', title: 'd', body: 'New message', nav: 'settings' },
            { tag: 't5', title: 'e', body: 'New message', nav: 'dm:five' },
            { title: 'no tag' },
        ];
        const w = loadWorker({ idb, fetch: answering(200, { items }) });
        await w.push();
        expect(w.shown).toHaveLength(4);
        expect(w.shown[0].title).toHaveLength(120);
        expect(w.shown.map((s) => s.options.data?.nav)).toEqual([null, null, 'dm:ok-1', null]);
        expect(JSON.stringify(w.shown)).not.toContain('SECRET');
    });

    it('closes what was read on another device before it shows anything new', async () => {
        const idb = makeFakeIndexedDb();
        await seed(idb, CFG);
        const w = loadWorker({
            idb,
            up: [
                ['dm:c1', { nav: 'dm:c1' }],
                ['dm:c2', { nav: 'dm:c2' }],
                ['chan:s1', { nav: 'server:s1', channels: [7] }],
                ['chan:s3', { nav: 'server:s3', channels: [7, 8] }],
            ],
            fetch: answering(200, {
                items: [{ tag: 'dm:c9', title: 'carol sent you a message', body: 'New message', nav: 'dm:c9' }],
                read: [{ tag: 'dm:c1' }, { tag: 'chan:s1', channels: [7] }, { tag: 'chan:s3', channels: [7] }],
            }),
        });
        await w.push();
        expect(w.before.map(b => b.closeCalled)).toEqual([true, false, true, false]);
        expect(w.shown.map(s => s.options.tag)).toEqual(['dm:c9']);
    });

    it("a server's notification says which channels it stands for, keeping those of the one it replaces that were not read", async () => {
        const idb = makeFakeIndexedDb();
        await seed(idb, CFG);
        const w = loadWorker({
            idb,
            up: [['chan:s1', { nav: 'server:s1', channels: [7, 8] }]],
            fetch: answering(200, {
                items: [{ tag: 'chan:s1', title: 'bob sent a message', body: 'New message', nav: 'server:s1', channels: [9] }],
                read: [{ tag: 'chan:s1', channels: [8] }],
            }),
        });
        await w.push();
        expect(w.before[0].closeCalled).toBe(false); // channel 7 was not read: replaced by the new one, not closed
        expect(w.before[0].closed).toBe(true);
        expect(w.shown[0].options.data).toEqual({ nav: 'server:s1', channels: [9, 7] });
        // One shown before the worker said which channels: its successor
        // says none either, so only the whole server ever closes it.
        const idb2 = makeFakeIndexedDb();
        await seed(idb2, CFG);
        const w2 = loadWorker({
            idb: idb2,
            up: [['chan:s1', { nav: 'server:s1' }]],
            fetch: answering(200, { items: [{ tag: 'chan:s1', title: 'b', body: 'New message', nav: 'server:s1', channels: [9] }] }),
        });
        await w2.push();
        expect(w2.shown[0].options.data).toEqual({ nav: 'server:s1' });
        // And a malformed list is no list.
        const idb3 = makeFakeIndexedDb();
        await seed(idb3, CFG);
        const w3 = loadWorker({
            idb: idb3,
            fetch: answering(200, { items: [{ tag: 'chan:s1', title: 'b', body: 'New message', nav: 'server:s1', channels: ['9', -1] }] }),
        });
        await w3.push();
        expect(w3.shown[0].options.data).toEqual({ nav: 'server:s1' });
    });

    it('a conversation read and then written in again is replaced by its new notification, never closed under it', async () => {
        const idb = makeFakeIndexedDb();
        await seed(idb, CFG);
        const w = loadWorker({
            idb,
            up: [['dm:c1', { nav: 'dm:c1' }], ['chan:s1', { nav: 'server:s1' }]],
            fetch: answering(200, {
                items: [
                    { tag: 'dm:c1', title: 'alice sent you a message', body: 'New message', nav: 'dm:c1' },
                    { tag: 'chan:s1', title: 'bob sent a message', body: 'New message', nav: 'server:s1', channels: [9] },
                ],
                read: [{ tag: 'dm:c1' }, { tag: 'chan:s1', channels: [7], all: true }],
            }),
        });
        await w.push();
        // A close on its way could take the new one with the same tag down.
        expect(w.before.map(b => b.closeCalled)).toEqual([false, false]);
        expect(w.live.filter(l => !l.closed).map(l => l.tag).sort()).toEqual(['chan:s1', 'dm:c1']);
        // The whole server was read: the new one stands for its own channel
        // alone, even over one that never said which channels it held.
        expect(w.shown.find(s => s.options.tag === 'chan:s1')?.options.data).toEqual({ nav: 'server:s1', channels: [9] });
    });

    it('an answer from a server that says nothing of reads closes nothing', async () => {
        const idb = makeFakeIndexedDb();
        await seed(idb, CFG);
        const w = loadWorker({
            idb,
            up: [['dm:c1', { nav: 'dm:c1' }]],
            fetch: answering(200, { items: [{ tag: 'dm:c2', title: 'a', body: 'New message', nav: 'dm:c2' }] }),
        });
        await w.push();
        expect(w.before[0].closeCalled).toBe(false);
    });

    it("a server's notification read one channel at a time, at one wake and the next, closes once every one is read", async () => {
        const idb = makeFakeIndexedDb();
        await seed(idb, CFG);
        const w = loadWorker({
            idb,
            up: [['chan:s1', { nav: 'server:s1', channels: [7, 8] }], ['chan:s2', { nav: 'server:s2', channels: [7, 8] }]],
            fetch: answeringInTurn(
                { items: [{ tag: 'dm:c9', title: 'a', body: 'New message', nav: 'dm:c9' }], read: [{ tag: 'chan:s1', channels: [7] }, { tag: 'chan:s2', channels: [7] }] },
                { items: [{ tag: 'dm:c10', title: 'a', body: 'New message', nav: 'dm:c10' }], read: [{ tag: 'chan:s1', channels: [8] }] },
            ),
        });
        await w.push();
        expect(w.before.map(b => b.closeCalled)).toEqual([false, false]);
        expect(stored(idb, 'reads')).toEqual({ 'chan:s1': [7], 'chan:s2': [7] });
        await w.push();
        // CONTROL: s2's channel 8 was never read.
        expect(w.before.map(b => b.closeCalled)).toEqual([true, false]);
        expect(stored(idb, 'reads')).toEqual({ 'chan:s2': [7] });
    });

    it("what was read of a server's notification goes with it when a new one replaces it", async () => {
        const idb = makeFakeIndexedDb();
        await seed(idb, CFG);
        await seed(idb, { 'chan:s1': [7] }, 'reads');
        const w = loadWorker({
            idb,
            up: [['chan:s1', { nav: 'server:s1', channels: [7, 8] }]],
            fetch: answeringInTurn(
                // A new message in channel 7, which was read before it came.
                { items: [{ tag: 'chan:s1', title: 'b', body: 'New message', nav: 'server:s1', channels: [7] }] },
                { items: [{ tag: 'dm:c10', title: 'a', body: 'New message', nav: 'dm:c10' }], read: [{ tag: 'chan:s1', channels: [8] }] },
            ),
        });
        await w.push();
        // Channel 8 of the one it replaces was not read: it stands for it too.
        expect(w.shown[0].options.data).toEqual({ nav: 'server:s1', channels: [7, 8] });
        expect(stored(idb, 'reads')).toBeUndefined();
        await w.push();
        // Channel 7's NEW message was never read: 8 alone closes nothing.
        expect(w.live.filter(l => !l.closed).map(l => l.tag).sort()).toEqual(['chan:s1', 'dm:c10']);
        expect(stored(idb, 'reads')).toEqual({ 'chan:s1': [8] });
    });

    it('one shown only because the push promised one (all of it read elsewhere already) goes at the next wake', async () => {
        const idb = makeFakeIndexedDb();
        await seed(idb, CFG);
        const w = loadWorker({
            idb,
            fetch: answeringInTurn(
                {
                    items: [
                        { tag: 'dm:c1', title: 'alice sent you a message', body: 'New message', nav: 'dm:c1', already_read: true },
                        { tag: 'chan:s1', title: 'bob sent a message', body: 'New message', nav: 'server:s1', channels: [5], already_read: true },
                    ],
                    read: [{ tag: 'dm:c1' }, { tag: 'chan:s1', channels: [5] }],
                },
                { items: [{ tag: 'dm:c2', title: 'dave sent you a message', body: 'New message', nav: 'dm:c2' }] },
            ),
        });
        await w.push();
        expect(w.shown.map(s => [s.options.tag, s.options.data])).toEqual([
            ['dm:c1', { nav: 'dm:c1', seen: true }],
            ['chan:s1', { nav: 'server:s1', channels: [5], seen: true }],
        ]);
        await w.push();
        // Nothing new read meanwhile, and they still go: what they named was
        // read before they were shown.
        expect(w.live.filter(l => !l.closed).map(l => l.tag)).toEqual(['dm:c2']);
    });

    it('CONTROL: one that stands for anything unread is not marked, and a new one of the same conversation is not closed', async () => {
        const idb = makeFakeIndexedDb();
        await seed(idb, CFG);
        const w = loadWorker({
            idb,
            // From an earlier wake: channel 8 of s1 is unread.
            up: [['chan:s1', { nav: 'server:s1', channels: [8] }]],
            fetch: answeringInTurn(
                {
                    items: [
                        { tag: 'chan:s1', title: 'bob sent a message', body: 'New message', nav: 'server:s1', channels: [5], already_read: true },
                        { tag: 'dm:c3', title: 'erin sent you a message', body: 'New message', nav: 'dm:c3' },
                    ],
                    read: [{ tag: 'chan:s1', channels: [5] }],
                },
                { items: [{ tag: 'dm:c2', title: 'dave sent you a message', body: 'New message', nav: 'dm:c2', already_read: true }], read: [{ tag: 'dm:c2' }] },
                { items: [{ tag: 'dm:c2', title: 'dave sent you a message', body: 'New message', nav: 'dm:c2' }], read: [{ tag: 'dm:c2' }] },
            ),
        });
        await w.push();
        // It stands for channel 8, unread, of the one it replaces (and not
        // for 5, read before it was shown: the case below).
        expect(w.shown[0].options.data).toEqual({ nav: 'server:s1', channels: [8] });
        expect(w.shown[1].options.data).toEqual({ nav: 'dm:c3' });
        await w.push();
        // Neither was shown because a push had to show something.
        expect(w.live.filter(l => !l.closed).map(l => l.tag).sort()).toEqual(['chan:s1', 'dm:c2', 'dm:c3']);
        await w.push();
        // A new message of a conversation shown that way replaces it, and is
        // not closed at the wake that shows it.
        expect(w.live.filter(l => !l.closed).map(l => l.tag).sort()).toEqual(['chan:s1', 'dm:c2', 'dm:c3']);
        expect(w.shown.at(-1)?.options.data).toEqual({ nav: 'dm:c2' });
    });

    it("one named only because the push had to show something, over a server's notification with a channel unread, closes once that channel is read", async () => {
        // The bug: it stood for [5, 8] with nothing anywhere saying 5 was
        // read (its read came at the wake that showed it, and only then), so
        // the read of 8 left it up for good: only a whole-server read, a tap
        // or a new message in that server would take it away.
        const idb = makeFakeIndexedDb();
        await seed(idb, CFG);
        const w = loadWorker({
            idb,
            // From an earlier wake: channel 8 of s1, unread.
            up: [['chan:s1', { nav: 'server:s1', channels: [8] }]],
            fetch: answeringInTurn(
                // A message in channel 5, seen at the desk before the worker asked.
                {
                    items: [{ tag: 'chan:s1', title: 'bob sent a message', body: 'New message', nav: 'server:s1', channels: [5], already_read: true }],
                    read: [{ tag: 'chan:s1', channels: [5] }],
                },
                // Then channel 8, read at the desk.
                { items: [{ tag: 'dm:c9', title: 'a', body: 'New message', nav: 'dm:c9' }], read: [{ tag: 'chan:s1', channels: [8] }] },
                { items: [{ tag: 'dm:c10', title: 'a', body: 'New message', nav: 'dm:c10' }] },
            ),
        });
        await w.push();
        // It stands for what is unread of the one it replaced: 8, not 5.
        expect(w.shown[0].options.data).toEqual({ nav: 'server:s1', channels: [8] });
        await w.push();
        expect(w.live.filter(l => !l.closed).map(l => l.tag)).toEqual(['dm:c9']);
        expect(stored(idb, 'reads')).toBeUndefined();
        await w.push();
        expect(w.live.filter(l => !l.closed).map(l => l.tag).sort()).toEqual(['dm:c10', 'dm:c9']);

        // CONTROL: with no notification of that server up, it stands for its
        // own channel and is marked, as before.
        const idb2 = makeFakeIndexedDb();
        await seed(idb2, CFG);
        const w2 = loadWorker({
            idb: idb2,
            fetch: answering(200, {
                items: [{ tag: 'chan:s1', title: 'bob sent a message', body: 'New message', nav: 'server:s1', channels: [5], already_read: true }],
                read: [{ tag: 'chan:s1', channels: [5] }],
            }),
        });
        await w2.push();
        expect(w2.shown[0].options.data).toEqual({ nav: 'server:s1', channels: [5], seen: true });
        // CONTROL: one it replaces whose channels were all read since leaves
        // it standing for its own, marked.
        const idb3 = makeFakeIndexedDb();
        await seed(idb3, CFG);
        await seed(idb3, { 'chan:s1': [8] }, 'reads');
        const w3 = loadWorker({
            idb: idb3,
            up: [['chan:s1', { nav: 'server:s1', channels: [8, 9] }]],
            fetch: answering(200, {
                items: [{ tag: 'chan:s1', title: 'bob sent a message', body: 'New message', nav: 'server:s1', channels: [5], already_read: true }],
                read: [{ tag: 'chan:s1', channels: [5, 9] }],
            }),
        });
        await w3.push();
        expect(w3.shown[0].options.data).toEqual({ nav: 'server:s1', channels: [5], seen: true });
        expect(stored(idb3, 'reads')).toBeUndefined();
    });

    it("a new message replacing one shown only because the push had to show something does not stand for what that one named", async () => {
        // The bug: the seen one's channels (read at the desk before it was
        // shown, a read answered at that wake and never again) were carried
        // into its successor as if unread, so the read of the new channel
        // left it up for good.
        const idb = makeFakeIndexedDb();
        await seed(idb, CFG);
        const w = loadWorker({
            idb,
            fetch: answeringInTurn(
                // #general (5), seen at the desk before the worker asked.
                {
                    items: [{ tag: 'chan:s1', title: 'bob sent a message', body: 'New message', nav: 'server:s1', channels: [5], already_read: true }],
                    read: [{ tag: 'chan:s1', channels: [5] }],
                },
                // carol in #random (6).
                { items: [{ tag: 'chan:s1', title: 'carol sent a message', body: 'New message', nav: 'server:s1', channels: [6] }] },
                // #random read at the desk.
                { items: [{ tag: 'dm:c10', title: 'a', body: 'New message', nav: 'dm:c10' }], read: [{ tag: 'chan:s1', channels: [6] }] },
            ),
        });
        await w.push();
        expect(w.shown[0].options.data).toEqual({ nav: 'server:s1', channels: [5], seen: true });
        await w.push();
        // It replaces the seen one (never a close under it) and stands for 6 alone.
        expect(w.live.filter(l => !l.closed).map(l => l.tag)).toEqual(['chan:s1']);
        expect(w.shown[1].options.data).toEqual({ nav: 'server:s1', channels: [6] });
        await w.push();
        expect(w.live.filter(l => !l.closed).map(l => l.tag)).toEqual(['dm:c10']);
        expect(stored(idb, 'reads')).toBeUndefined();

        // CONTROL: the same one NOT marked seen (its channel unread) is still
        // carried, and the read of 6 alone leaves it up.
        const idb2 = makeFakeIndexedDb();
        await seed(idb2, CFG);
        const w2 = loadWorker({
            idb: idb2,
            up: [['chan:s1', { nav: 'server:s1', channels: [5] }]],
            fetch: answeringInTurn(
                { items: [{ tag: 'chan:s1', title: 'carol sent a message', body: 'New message', nav: 'server:s1', channels: [6] }] },
                { items: [{ tag: 'dm:c10', title: 'a', body: 'New message', nav: 'dm:c10' }], read: [{ tag: 'chan:s1', channels: [6] }] },
            ),
        });
        await w2.push();
        expect(w2.shown[0].options.data).toEqual({ nav: 'server:s1', channels: [6, 5] });
        await w2.push();
        expect(w2.live.filter(l => !l.closed).map(l => l.tag).sort()).toEqual(['chan:s1', 'dm:c10']);
    });

    it('forgets what was read with the subscription (410)', async () => {
        const idb = makeFakeIndexedDb();
        await seed(idb, CFG);
        await seed(idb, { 'chan:s1': [7] }, 'reads');
        const w = loadWorker({ idb, fetch: answering(410, {}) });
        await w.push();
        expect(stored(idb, 'subscription')).toBeUndefined();
        expect(stored(idb, 'reads')).toBeUndefined();
    });

    for (const c of workerCases.cases) {
        it("the page's rule, row by row: " + c.why, async () => {
            const idb = makeFakeIndexedDb();
            await seed(idb, CFG);
            const earlier = (c as { earlier?: number[] }).earlier;
            if (earlier) await seed(idb, { [c.tag]: earlier }, 'reads');
            const w = loadWorker({ idb, up: [[c.tag, c.data]], fetch: answering(200, { items: [], read: [c.read] }) });
            await w.push();
            expect(w.before[0].closeCalled).toBe(c.closes);
        });
    }

    it('a tap focuses an open Púca window and hands it the target', async () => {
        const app = win('https://app.example.com/', false);
        const notes = win('https://app.example.com/notes/', true);
        const w = loadWorker({ windows: [notes, app] });
        const close = await w.click('dm:conv-1');
        expect(close).toHaveBeenCalled();
        expect(app.focus).toHaveBeenCalled();
        expect(app.postMessage).toHaveBeenCalledWith({ type: 'puca-nav', nav: 'dm:conv-1' });
        expect(notes.postMessage).not.toHaveBeenCalled();
        expect(w.self.clients.openWindow).not.toHaveBeenCalled();
    });

    it('a tap with no Púca window opens one at the target', async () => {
        const w = loadWorker({ windows: [win('https://app.example.com/notes/'), win('https://other.example/')] });
        await w.click('server:srv-1');
        expect(w.self.clients.openWindow).toHaveBeenCalledWith('/?nav=server%3Asrv-1');
    });

    it('a tap with a bad target opens the app and nothing else', async () => {
        const w = loadWorker();
        await w.click('javascript:alert(1)');
        expect(w.self.clients.openWindow).toHaveBeenCalledWith('/');
        const app = win('https://app.example.com/');
        const w2 = loadWorker({ windows: [app] });
        await w2.click({ evil: true });
        expect(app.focus).toHaveBeenCalled();
        expect(app.postMessage).not.toHaveBeenCalled();
    });
});
