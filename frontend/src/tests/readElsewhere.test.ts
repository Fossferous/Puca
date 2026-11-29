// @vitest-environment jsdom
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import fs from 'node:fs';
import path from 'node:path';
import fixture from './fixtures/readElsewhere.json';
import workerCases from './fixtures/workerReadCases.json';
import { makeFakeIndexedDb, type FakeIndexedDb } from './fakeIndexedDb';

/**
 * Read on another device (api/readElsewhere.ts; src/read_elsewhere.rs).
 *
 * Both halves through the REAL modules (readElsewhere.ts, desktopNotify.ts,
 * webPushLocal.ts), with the socket, the desktop shell, the browser's
 * Notification, the push worker's registration and Android's plugin replaced
 * by recorders:
 *  - SAYING SO: a conversation read here (api/conversationReads.ts decides
 *    when; conversationReads.test.ts) sends `ConversationSeen` in the bytes
 *    the server's own test parses (fixtures/readElsewhere.json), only on a
 *    socket whose server confirmed it, once until something new arrives in
 *    it, never again over a new socket for a read made before it, and for
 *    nothing that is not a conversation; one merely on screen sends nothing;
 *  - HEARING IT: `ConversationRead` takes away exactly that conversation's
 *    notification on each surface, and nothing else (every take-away test has
 *    a notification beside it that must stay), and tells nobody (no echo).
 */

const env = vi.hoisted(() => ({
    tauri: true,
    mobile: false,
    mobileNative: false,
    foreground: false,
    invokes: [] as { cmd: string; args: Record<string, unknown> | undefined }[],
    androidCleared: [] as (string | undefined)[],
    features: new Set<string>(),
    sent: [] as unknown[],
    handlers: new Map<string, ((m: unknown) => void)[]>(),
}));

vi.mock('../api/platform', async (orig) => ({
    ...(await orig<typeof import('../api/platform')>()),
    isTauri: () => env.tauri,
    isMobile: () => env.mobile,
    appIsForeground: () => env.foreground,
}));
vi.mock('../api/mobileApp', async (orig) => ({
    ...(await orig<typeof import('../api/mobileApp')>()),
    mobileAppAvailable: () => env.mobileNative,
    postMobileNotification: async () => { },
    clearMobileNotifications: async (key?: string) => { env.androidCleared.push(key); },
}));
/** The socket Chat hands in (api/websocket.ts wsClient), as a recorder. */
const fakeSocket = {
    hasServerFeature: (n: string) => env.features.has(n),
    send: (m: object) => { env.sent.push(m); return true; },
    on: (t: string, h: (m: { type: string; payload?: Record<string, unknown> }) => void) => {
        env.handlers.set(t, [...(env.handlers.get(t) ?? []), h as (m: unknown) => void]);
    },
    off: (t: string, h: (m: { type: string; payload?: Record<string, unknown> }) => void) => {
        env.handlers.set(t, (env.handlers.get(t) ?? []).filter(x => x !== h));
    },
};
vi.mock('@tauri-apps/api/core', () => ({
    invoke: async (cmd: string, args?: Record<string, unknown>) => {
        env.invokes.push({ cmd, args });
        return null;
    },
}));
vi.mock('@tauri-apps/api/event', () => ({ listen: async () => () => { } }));

const notify = await import('../api/desktopNotify');
const re = await import('../api/readElsewhere');
const local = await import('../api/webPushLocal');
const embed = await import('../api/embedHost');
await import('@tauri-apps/api/core');

/** An embedding host (docs/EMBEDDING.md), declared as Púca for Steam Deck
 *  declares one: its answer to "is the app on screen?". */
const host = { foreground: false };
function declareHost() {
    (window as unknown as Record<string, unknown>).__PUCA_EMBED_HOST__ = {
        apiVersion: embed.EMBED_API_VERSION, name: 'Test host', isForeground: () => host.foreground,
    };
    embed.resetEmbedHostForTest();
}

async function settle() {
    for (let i = 0; i < 20; i++) await new Promise(r => setTimeout(r, 0));
}

/** A frame from the server, as the socket hands it on. */
function deliver(type: string, payload: unknown) {
    for (const h of env.handlers.get(type) ?? []) h({ type, payload });
}

/** The desktop shell's notification centre after the commands so far. */
function centre(): Set<string> {
    const keys = new Set<string>();
    for (const { cmd, args } of env.invokes) {
        if (cmd === 'toast_show') keys.add((args as { key: string }).key);
        if (cmd === 'toast_clear') keys.delete((args as { key: string }).key);
        if (cmd === 'toast_clear_all') keys.clear();
    }
    return keys;
}
const cleared = () => env.invokes.filter(c => c.cmd === 'toast_clear').map(c => (c.args as { key: string }).key);

function channelMessage(channel: number, id: string, server = 's1') {
    return notify.notifyNewMessage({
        title: 'bob sent a message', isOwn: false, isMuted: false, notifyKey: `chan:${server}`,
        group: { key: `chan:${server}:${channel}`, kind: 'channel', where: `#c${channel}`, author: 'bob', messageId: id },
    });
}
function dmMessage(conv: string, id: string) {
    return notify.notifyNewMessage({
        title: 'alice sent you a message', isOwn: false, isMuted: false, notifyKey: `dm:${conv}`, nav: `dm:${conv}`,
        group: { key: `dm:${conv}`, kind: 'dm', where: 'alice', author: 'alice', messageId: id },
    });
}

/** The push worker's notifications on this browser, as getNotifications
 *  hands them out. */
interface WorkerShown { tag: string; data: unknown; closed: boolean; close: () => void }
let workerShown: WorkerShown[] = [];
function workerNotification(tag: string, data: unknown) {
    // The same tag replaces the one up, as every browser does.
    for (const o of workerShown) if (o.tag === tag) o.closed = true;
    const n: WorkerShown = { tag, data, closed: false, close: () => { n.closed = true; } };
    workerShown.push(n);
    return n;
}
/** This browser's IndexedDB, which the page and its push worker share. */
let idb: FakeIndexedDb = makeFakeIndexedDb();
const storedReads = () => idb.data.get('puca-push')?.get('cfg')?.get('reads');

/** The REAL public/sw.js on this browser, its notifications the ones the
 *  page's registration hands out (workerShown) and its IndexedDB the page's:
 *  wake it with what the server answers. */
async function wakeWorker(answer: unknown) {
    const src = fs.readFileSync(path.join(__dirname, '..', '..', 'public', 'sw.js'), 'utf8');
    const listeners = new Map<string, (e: unknown) => void>();
    const self = {
        addEventListener: (t: string, fn: (e: unknown) => void) => listeners.set(t, fn),
        skipWaiting: () => undefined,
        location: { origin: 'https://app.example.com' },
        clients: { claim: async () => undefined },
        registration: {
            showNotification: async (_title: string, o: NotificationOptions) => { workerNotification(o.tag ?? '', (o as { data?: unknown }).data); },
            getNotifications: async (o?: { tag?: string }) => workerShown.filter(n => !n.closed && (!o?.tag || n.tag === o.tag)),
            pushManager: { getSubscription: async () => null },
        },
    };
    const fetchFn = async () => new Response(JSON.stringify(answer), { status: 200, headers: { 'Content-Type': 'application/json' } });
    new Function('self', 'indexedDB', 'fetch', src)(self, idb, fetchFn);
    await local.writeWorkerConfig({ api: 'https://chat.example.com', id: 1, secret: 's', endpoint: 'e', key: 'k' });
    let waited: Promise<unknown> | undefined;
    listeners.get('push')!({ data: null, waitUntil: (p: Promise<unknown>) => { waited = p; } });
    await waited;
}

let stopListening: (() => void) | null = null;

beforeEach(async () => {
    // What the test before queued for the shell lands before this one starts.
    await settle();
    env.tauri = true;
    env.mobile = false;
    env.mobileNative = false;
    env.foreground = false;
    host.foreground = false;
    env.invokes = [];
    env.androidCleared = [];
    env.features = new Set(['read_elsewhere']);
    env.sent = [];
    env.handlers = new Map();
    workerShown = [];
    idb = makeFakeIndexedDb();
    Object.defineProperty(globalThis, 'indexedDB', { configurable: true, value: idb });
    notify.resetConversationNotificationsForTests();
    re.resetReadElsewhere();
    // Chat's own listener, as it starts it, carried out by desktopNotify.
    stopListening = re.startReadElsewhere(fakeSocket, (read) => { void notify.takeAwayReadElsewhere(read); });
    Object.defineProperty(navigator, 'serviceWorker', {
        configurable: true,
        value: {
            getRegistration: async (scope: string) => (scope === '/' ? {
                getNotifications: async (o?: { tag?: string }) => workerShown.filter(n => !n.closed && (!o?.tag || n.tag === o.tag)),
            } : undefined),
        },
    });
});

afterEach(() => {
    stopListening?.();
    stopListening = null;
    vi.useRealTimers();
    delete (window as unknown as Record<string, unknown>).__PUCA_EMBED_HOST__;
    embed.resetEmbedHostForTest();
    delete (globalThis as { Notification?: unknown }).Notification;
    delete (navigator as { serviceWorker?: unknown }).serviceWorker;
    delete (globalThis as { indexedDB?: unknown }).indexedDB;
});

describe('the frames', () => {
    it('parses the server\'s three shapes, and nothing else', () => {
        expect(re.parseConversationRead(fixture.read_channel.payload)).toEqual({ kind: 'channels', serverId: 'srv-1', channelIds: [42], wholeServer: false });
        expect(re.parseConversationRead(fixture.read_server.payload)).toEqual({ kind: 'channels', serverId: 'srv-1', channelIds: [42, 43], wholeServer: true });
        expect(re.parseConversationRead(fixture.read_dm.payload)).toEqual({ kind: 'dm', conversationId: 'conv-1' });
        for (const bad of [
            null, 'dm:conv-1', {}, { server_id: 'srv-1' }, { server_id: 'srv-1', channel_ids: [] },
            { server_id: 'srv-1', channel_ids: ['42'] }, { server_id: 'srv-1', channel_ids: [-1] },
            { server_id: 'srv 1', channel_ids: [42] }, { conversation_id: 'conv-1', server_id: 'srv-1', channel_ids: [42] },
            { conversation_id: 'a:b' }, { conversation_id: '' }, { server_id: 'srv-1', channel_ids: [42], whole_server: 'yes' },
        ]) {
            expect(re.parseConversationRead(bad), JSON.stringify(bad)).toBeNull();
        }
    });

    it('names a channel or a DM by its notification key, and nothing else', () => {
        expect(re.seenTarget('chan:srv-1:42')).toEqual(fixture.seen_channel.payload);
        expect(re.seenTarget('dm:conv-1')).toEqual(fixture.seen_dm.payload);
        for (const k of ['join:srv-1', 'tasks-due', 'chan:srv-1', 'chan:srv-1:4x', 'chan:srv-1:0', 'chan:a:b:c', 'dm:', 'clip:k1']) {
            expect(re.seenTarget(k), k).toBeNull();
        }
    });
});

describe('saying so: a conversation read here', () => {
    it('sends ConversationSeen in the bytes the server parses, once until something new arrives in it', () => {
        re.reportConversationSeen('chan:srv-1:42');
        expect(env.sent).toEqual([fixture.seen_channel]);
        re.reportConversationSeen('chan:srv-1:42');
        re.reportConversationSeen('chan:srv-1:42');
        expect(env.sent).toHaveLength(1);

        // Something arrived in it: another device may show it now.
        channelMessage(42, 'm1', 'srv-1');
        re.reportConversationSeen('chan:srv-1:42');
        expect(env.sent).toEqual([fixture.seen_channel, fixture.seen_channel]);

        re.reportConversationSeen('dm:conv-1');
        expect(env.sent.at(-1)).toEqual(fixture.seen_dm);
        // Not a conversation: a server's join notifications, the reminder.
        re.reportConversationSeen('join:srv-1');
        re.reportConversationSeen('tasks-due');
        expect(env.sent).toHaveLength(3);
    });

    // The review of 31107e99: the deciding side said "seen" for a
    // conversation merely on screen with the window in front (under Settings,
    // scrolled up, after an absence). Now only a read mark says anything
    // (api/conversationReads.ts); seeing it takes this device's own away.
    it('a conversation on screen with the window in front tells nobody by itself: only a read mark does', () => {
        env.foreground = true;
        notify.seeConversation('chan:srv-1:42');
        notify.seeConversation('dm:conv-1');
        dmMessage('conv-1', 'd1');
        notify.seeConversation('dm:conv-1');
        expect(env.sent).toEqual([]);
        // CONTROL: the read mark is said.
        re.reportConversationSeen('dm:conv-1');
        expect(env.sent).toEqual([fixture.seen_dm]);
    });

    it('a message from you is no news to your other devices', () => {
        re.reportConversationSeen('dm:conv-1');
        notify.notifyNewMessage({
            title: 'me', isOwn: true, isMuted: false, group: { key: 'dm:conv-1', kind: 'dm', where: 'me', author: 'me', messageId: 'o1' },
        });
        re.reportConversationSeen('dm:conv-1');
        expect(env.sent).toHaveLength(1);
    });

    it('says nothing on a socket whose server has not confirmed it, and every new socket starts with nothing told', () => {
        env.features = new Set();
        re.reportConversationSeen('chan:srv-1:42');
        expect(env.sent).toEqual([]);
        env.features = new Set(['read_elsewhere']);
        re.reportConversationSeen('chan:srv-1:42');
        expect(env.sent).toHaveLength(1);
        // A new socket: its server has been told nothing, and is told nothing
        // of what was read before it (below); the next read is news to it.
        deliver('ServerFeatures', { features: ['read_elsewhere'] });
        expect(env.sent).toHaveLength(1);
        re.reportConversationSeen('chan:srv-1:42');
        expect(env.sent).toHaveLength(2);
        re.reportConversationSeen('chan:srv-1:42');
        expect(env.sent).toHaveLength(2);
    });

    // The review of c9d6c389, finding 1: a new socket was told the reads of
    // the last 15 s again as soon as its server confirmed, before anything
    // had fetched what arrived while the socket was down. A message in that
    // gap was never heard here (nothing called noteConversationActivity for
    // it), so the replay told the other devices it was read, and the desktop
    // took away the toast of a message this device never had. Reading it
    // again, after the catch-up put it on screen, is Chat's to do
    // (conversationReads.ts `arrived`; chatReadRule.test.tsx).
    it('nothing read before a new socket is told over it: what came while the socket was down was never here', () => {
        vi.useFakeTimers();
        // Read and told (the phone, reading alice's DM).
        re.reportConversationSeen('dm:conv-1');
        expect(env.sent).toEqual([fixture.seen_dm]);
        // Home pressed; two seconds later the network changes and the socket
        // closes; alice writes (the desktop shows it); five seconds later a
        // new socket comes up and its server confirms.
        vi.advanceTimersByTime(7_000);
        deliver('ServerFeatures', { features: ['read_elsewhere'] });
        expect(env.sent).toEqual([fixture.seen_dm]);
        // Nor one made while no socket was confirmed (the app opened onto the
        // DM while it reconnects): it is read again once the catch-up is in.
        env.features = new Set();
        re.reportConversationSeen('chan:srv-1:42');
        env.features = new Set(['read_elsewhere']);
        deliver('ServerFeatures', { features: ['read_elsewhere'] });
        expect(env.sent).toEqual([fixture.seen_dm]);
        // CONTROL: read on the new socket, it is told over it.
        re.reportConversationSeen('dm:conv-1');
        re.reportConversationSeen('chan:srv-1:42');
        expect(env.sent).toEqual([fixture.seen_dm, fixture.seen_dm, fixture.seen_channel]);
    });

    it("an embedding host that says the app is not on screen says nothing read (Púca for Steam Deck)", () => {
        // A hidden Steam browser view: document.hasFocus() is true all the
        // time (docs/EMBEDDING.md, isForeground), and the host says hidden.
        env.foreground = true;
        host.foreground = false;
        declareHost();
        re.reportConversationSeen('chan:srv-1:42');
        re.reportConversationSeen('dm:conv-1');
        expect(env.sent).toEqual([]);
        // CONTROL: the host says it is on screen.
        host.foreground = true;
        re.reportConversationSeen('dm:conv-1');
        expect(env.sent).toEqual([fixture.seen_dm]);
    });

    // What a session told goes with it: the next one tells its first reads.
    it('a sign-out forgets what was told: the next session tells its first read', () => {
        re.reportConversationSeen('dm:conv-1');
        expect(env.sent).toEqual([fixture.seen_dm]);
        stopListening?.();
        // Signed out, nothing is said.
        re.reportConversationSeen('chan:srv-1:42');
        expect(env.sent).toEqual([fixture.seen_dm]);
        stopListening = re.startReadElsewhere(fakeSocket, (read) => { void notify.takeAwayReadElsewhere(read); });
        re.reportConversationSeen('dm:conv-1');
        expect(env.sent).toEqual([fixture.seen_dm, fixture.seen_dm]);
        // CONTROL: within one session, a read again with nothing new is not.
        re.reportConversationSeen('dm:conv-1');
        expect(env.sent).toHaveLength(2);
    });
});

describe('hearing it: another device saw a conversation', () => {
    it('the desktop app takes away that conversation\'s toast by its key, and only it', async () => {
        channelMessage(7, 'a');
        channelMessage(8, 'b');
        dmMessage('c1', 'd');
        channelMessage(7, 'x', 's2');
        await settle();
        expect([...centre()].sort()).toEqual(['chan:s1:7', 'chan:s1:8', 'chan:s2:7', 'dm:c1']);

        deliver('ConversationRead', { server_id: 's1', channel_ids: [7] });
        await settle();
        expect([...centre()].sort()).toEqual(['chan:s1:8', 'chan:s2:7', 'dm:c1']);
        expect(cleared()).toEqual(['chan:s1:7']);

        deliver('ConversationRead', { conversation_id: 'c1' });
        await settle();
        expect([...centre()].sort()).toEqual(['chan:s1:8', 'chan:s2:7']);

        deliver('ConversationRead', { server_id: 's1', channel_ids: [7, 8, 9], whole_server: true });
        await settle();
        expect([...centre()]).toEqual(['chan:s2:7']);
        // It told nobody anything: no echo back to the device that read it.
        expect(env.sent).toEqual([]);
        // And a frame that does not parse takes nothing.
        deliver('ConversationRead', { server_id: 's2' });
        await settle();
        expect([...centre()]).toEqual(['chan:s2:7']);
    });

    it('the count starts again: the next message there pops as a new one', async () => {
        vi.useFakeTimers({ toFake: ['Date'] });
        channelMessage(7, 'a');
        vi.advanceTimersByTime(1000);
        channelMessage(7, 'b');
        deliver('ConversationRead', { server_id: 's1', channel_ids: [7] });
        vi.advanceTimersByTime(1000);
        channelMessage(7, 'c');
        await settle();
        const shows = env.invokes.filter(c => c.cmd === 'toast_show').map(c => c.args as { popup: boolean; body: string });
        expect(shows.map(s => s.popup)).toEqual([true, false, true]);
        expect(shows.at(-1)?.body).toBe('bob sent a message');
    });

    it('the web page closes its own notification by tag, and only that one', async () => {
        env.tauri = false;
        const open = new Map<string, { close: () => void }>();
        class FakeNotification {
            static permission: NotificationPermission = 'granted';
            onclick: (() => void) | null = null;
            onclose: (() => void) | null = null;
            onerror: (() => void) | null = null;
            tag: string;
            constructor(_title: string, opts: { tag?: string } = {}) {
                this.tag = opts.tag ?? '';
                open.set(this.tag, this);
            }
            close() { open.delete(this.tag); this.onclose?.(); }
        }
        Object.defineProperty(FakeNotification.prototype, 'renotify', { get() { return false; }, configurable: true });
        (globalThis as { Notification?: unknown }).Notification = FakeNotification;
        channelMessage(7, 'a');
        channelMessage(8, 'b');
        dmMessage('c1', 'd');
        expect([...open.keys()].sort()).toEqual(['chan:s1:7', 'chan:s1:8', 'dm:c1']);
        deliver('ConversationRead', { server_id: 's1', channel_ids: [8] });
        deliver('ConversationRead', { conversation_id: 'c1' });
        await settle();
        expect([...open.keys()]).toEqual(['chan:s1:7']);
    });

    it('the push worker\'s notifications go by tag, a server\'s only if it stands for nothing else', async () => {
        env.tauri = false;
        const dm = workerNotification('dm:c1', { nav: 'dm:c1' });
        const otherDm = workerNotification('dm:c2', { nav: 'dm:c2' });
        const alone = workerNotification('chan:s1', { nav: 'server:s1', channels: [7] });
        const twoChannels = workerNotification('chan:s3', { nav: 'server:s3', channels: [7, 8] });
        const oldWorker = workerNotification('chan:s4', { nav: 'server:s4' });
        deliver('ConversationRead', { conversation_id: 'c1' });
        deliver('ConversationRead', { server_id: 's1', channel_ids: [7] });
        deliver('ConversationRead', { server_id: 's3', channel_ids: [7] });
        deliver('ConversationRead', { server_id: 's4', channel_ids: [7] });
        await settle();
        expect([dm.closed, otherDm.closed, alone.closed, twoChannels.closed, oldWorker.closed]).toEqual([true, false, true, false, false]);
        // The whole server: whatever it stands for.
        deliver('ConversationRead', { server_id: 's4', channel_ids: [7], whole_server: true });
        await settle();
        expect(oldWorker.closed).toBe(true);
        expect(twoChannels.closed).toBe(false);
    });

    it("a server's notification read one channel at a time, elsewhere and here, closes once every one is read", async () => {
        env.tauri = false;
        const two = workerNotification('chan:s3', { nav: 'server:s3', channels: [7, 8] });
        const control = workerNotification('chan:s5', { nav: 'server:s5', channels: [7, 8] });
        deliver('ConversationRead', { server_id: 's3', channel_ids: [7] });
        await settle();
        expect(two.closed).toBe(false);
        expect(storedReads()).toEqual({ 'chan:s3': [7] });
        // The other channel, seen on this page.
        notify.seeConversation('chan:s3:8');
        await settle();
        expect(two.closed).toBe(true);
        expect(storedReads()).toBeUndefined();
        // CONTROLS: a channel it does not stand for counts for nothing, and
        // one of two closes nothing.
        deliver('ConversationRead', { server_id: 's5', channel_ids: [9] });
        notify.seeConversation('chan:s5:9');
        await settle();
        expect(storedReads()).toBeUndefined();
        deliver('ConversationRead', { server_id: 's5', channel_ids: [7] });
        await settle();
        expect(control.closed).toBe(false);
        deliver('ConversationRead', { server_id: 's5', channel_ids: [8] });
        await settle();
        expect(control.closed).toBe(true);
    });

    it('what the worker recorded at a wake and what this page reads add up, in the one record they share', async () => {
        env.tauri = false;
        workerNotification('chan:s1', { nav: 'server:s1', channels: [7, 8] });
        await wakeWorker({ items: [{ tag: 'dm:c9', title: 'a', body: 'New message', nav: 'dm:c9' }], read: [{ tag: 'chan:s1', channels: [7] }] });
        const server = () => workerShown.find(n => n.tag === 'chan:s1')!;
        expect(server().closed).toBe(false);
        expect(storedReads()).toEqual({ 'chan:s1': [7] });
        notify.seeConversation('chan:s1:8');
        await settle();
        expect(server().closed).toBe(true);
        // And the other way round: this page read 7, the next wake hears of 8.
        workerNotification('chan:s2', { nav: 'server:s2', channels: [7, 8] });
        deliver('ConversationRead', { server_id: 's2', channel_ids: [7] });
        await settle();
        await wakeWorker({ items: [{ tag: 'dm:c10', title: 'a', body: 'New message', nav: 'dm:c10' }], read: [{ tag: 'chan:s2', channels: [8] }] });
        expect(workerShown.find(n => n.tag === 'chan:s2')!.closed).toBe(true);
        expect(storedReads()).toBeUndefined();
    });

    it('signing out forgets what was read with the notifications', async () => {
        env.tauri = false;
        workerNotification('chan:s1', { nav: 'server:s1', channels: [7, 8] });
        deliver('ConversationRead', { server_id: 's1', channel_ids: [7] });
        await settle();
        expect(storedReads()).toEqual({ 'chan:s1': [7] });
        await notify.takeAwayAccountNotifications();
        await settle();
        expect(storedReads()).toBeUndefined();
    });

    it('seeing a conversation here closes the push worker\'s notification of it on this browser too', async () => {
        env.tauri = false;
        const dm = workerNotification('dm:c1', { nav: 'dm:c1' });
        const alone = workerNotification('chan:s1', { nav: 'server:s1', channels: [7] });
        const mixed = workerNotification('chan:s2', { nav: 'server:s2', channels: [7, 8] });
        notify.seeConversation('dm:c1');
        notify.seeConversation('chan:s1:7');
        notify.seeConversation('chan:s2:7');
        await settle();
        expect([dm.closed, alone.closed, mixed.closed]).toEqual([true, true, false]);
    });

    it('Android (the page running): a DM by its key, a channel only with its whole server', async () => {
        env.tauri = false;
        env.mobile = true;
        env.mobileNative = true;
        const touched = workerNotification('dm:c1', { nav: 'dm:c1' });
        deliver('ConversationRead', { conversation_id: 'c1' });
        await settle();
        expect(env.androidCleared).toEqual(['dm:c1']);
        // One notification per SERVER there: it may stand for other channels.
        deliver('ConversationRead', { server_id: 's1', channel_ids: [7] });
        await settle();
        expect(env.androidCleared).toEqual(['dm:c1']);
        deliver('ConversationRead', { server_id: 's1', channel_ids: [7, 8], whole_server: true });
        await settle();
        expect(env.androidCleared).toEqual(['dm:c1', 'chan:s1']);
        expect(touched.closed).toBe(false); // the app has no push worker of its own
    });

    it('stops listening when Chat goes (a sign-out), and says nothing more', async () => {
        channelMessage(7, 'a');
        stopListening?.();
        stopListening = null;
        deliver('ConversationRead', { server_id: 's1', channel_ids: [7] });
        await settle();
        expect(centre().has('chan:s1:7')).toBe(true);
        re.reportConversationSeen('chan:s1:8');
        expect(env.sent).toEqual([]);
    });
});

describe('the push worker\'s rule, the same table as public/sw.js', () => {
    for (const c of workerCases.cases) {
        it(c.why, () => {
            expect(local.workerNotificationClosable(c.tag, c.data, c.read, (c as { earlier?: number[] }).earlier)).toBe(c.closes);
        });
    }
});
