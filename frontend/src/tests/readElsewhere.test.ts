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
 *  - SAYING SO: a conversation seen here sends `ConversationSeen` in the
 *    bytes the server's own test parses (fixtures/readElsewhere.json), only
 *    on a socket whose server confirmed it, once until something new arrives
 *    in it, and for nothing that is not a conversation;
 *  - HEARING IT: `ConversationRead` takes away exactly that conversation's
 *    notification on each surface, and nothing else (every take-away test has
 *    a notification beside it that must stay), and tells nobody (no echo).
 */

const env = vi.hoisted(() => ({
    tauri: true,
    mobile: false,
    mobileNative: false,
    foreground: false,
    /** What the desktop shell's `get_idle_seconds` answers (OS-wide input;
     *  null: the shell's -1 of a desktop with no probe, as the mock's other
     *  commands answer). */
    osIdle: null as number | null,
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
        return cmd === 'get_idle_seconds' ? env.osIdle ?? -1 : null;
    },
}));
vi.mock('@tauri-apps/api/event', () => ({ listen: async () => () => { } }));

const notify = await import('../api/desktopNotify');
const re = await import('../api/readElsewhere');
const local = await import('../api/webPushLocal');
const embed = await import('../api/embedHost');
await import('@tauri-apps/api/core');

/** An embedding host (docs/EMBEDDING.md), declared as Púca for Steam Deck
 *  declares one: its answer to "is the app on screen?", and (`withIdle`)
 *  how long since the Deck's own controls were used. */
const host = { foreground: false, idle: null as number | null | 'throws' };
function declareHost(withIdle = false) {
    (window as unknown as Record<string, unknown>).__PUCA_EMBED_HOST__ = {
        apiVersion: embed.EMBED_API_VERSION, name: 'Test host', isForeground: () => host.foreground,
        ...(withIdle ? {
            idleSeconds: () => {
                if (host.idle === 'throws') throw new Error('no answer');
                return host.idle;
            },
        } : {}),
    };
    embed.resetEmbedHostForTest();
}

/** What a timer's callback started (a probe asked of the shell or the
 *  host), run to its end; fake timers leave promises alone. */
async function flush() {
    for (let i = 0; i < 50; i++) await Promise.resolve();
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
    env.osIdle = null;
    host.foreground = false;
    host.idle = null;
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
    re.setConversationsOnScreen([]);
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

describe('saying so: a conversation seen here', () => {
    it('sends ConversationSeen in the bytes the server parses, once until something new arrives in it', () => {
        notify.seeConversation('chan:srv-1:42');
        expect(env.sent).toEqual([fixture.seen_channel]);
        notify.seeConversation('chan:srv-1:42');
        notify.seeConversation('chan:srv-1:42');
        expect(env.sent).toHaveLength(1);

        // Something arrived in it: another device may show it now.
        channelMessage(42, 'm1', 'srv-1');
        notify.seeConversation('chan:srv-1:42');
        expect(env.sent).toEqual([fixture.seen_channel, fixture.seen_channel]);

        notify.seeConversation('dm:conv-1');
        expect(env.sent.at(-1)).toEqual(fixture.seen_dm);
        // Not a conversation: a server's join notifications, the reminder.
        notify.seeConversation('join:srv-1');
        notify.seeConversation('tasks-due');
        expect(env.sent).toHaveLength(3);
    });

    it('a message from you is no news to your other devices', () => {
        notify.seeConversation('dm:conv-1');
        notify.notifyNewMessage({
            title: 'me', isOwn: true, isMuted: false, group: { key: 'dm:conv-1', kind: 'dm', where: 'me', author: 'me', messageId: 'o1' },
        });
        notify.seeConversation('dm:conv-1');
        expect(env.sent).toHaveLength(1);
    });

    it('says nothing on a socket whose server has not confirmed it, and again on every new socket', () => {
        env.features = new Set();
        notify.seeConversation('chan:srv-1:42');
        expect(env.sent).toEqual([]);
        env.features = new Set(['read_elsewhere']);
        notify.seeConversation('chan:srv-1:42');
        expect(env.sent).toHaveLength(1);
        // A new socket: its server has been told nothing.
        deliver('ServerFeatures', { features: ['read_elsewhere'] });
        notify.seeConversation('chan:srv-1:42');
        expect(env.sent).toHaveLength(2);
    });

    it('a message arriving in the conversation on screen, window in front, is said seen a moment later', async () => {
        vi.useFakeTimers();
        re.setConversationsOnScreen(['chan:srv-1:42', 'join:srv-1']);
        notify.seeConversation('chan:srv-1:42');
        env.sent = [];
        env.foreground = true;
        channelMessage(42, 'm1', 'srv-1');
        channelMessage(42, 'm2', 'srv-1');
        expect(env.sent).toEqual([]);
        await vi.advanceTimersByTimeAsync(re.LIVE_SEEN_DELAY_MS);
        await flush();
        expect(env.sent).toEqual([fixture.seen_channel]);

        // CONTROLS: a conversation not on screen, and the window not in front.
        channelMessage(43, 'm3', 'srv-1');
        await vi.advanceTimersByTimeAsync(re.LIVE_SEEN_DELAY_MS);
        await flush();
        expect(env.sent).toHaveLength(1);
        env.foreground = false;
        channelMessage(42, 'm4', 'srv-1');
        await vi.advanceTimersByTimeAsync(re.LIVE_SEEN_DELAY_MS);
        await flush();
        expect(env.sent).toHaveLength(1);
        // Gone to the background before the moment came: not seen.
        env.foreground = true;
        channelMessage(42, 'm5', 'srv-1');
        env.foreground = false;
        await vi.advanceTimersByTimeAsync(re.LIVE_SEEN_DELAY_MS);
        await flush();
        expect(env.sent).toHaveLength(1);
    });

    it('an embedding host that says the app is not on screen is believed over the page\'s own focus (Púca for Steam Deck)', async () => {
        vi.useFakeTimers();
        // A hidden Steam browser view: document.hasFocus() is true all the
        // time (docs/EMBEDDING.md, isForeground), and the host says hidden.
        env.foreground = true;
        host.foreground = false;
        declareHost();
        re.setConversationsOnScreen(['chan:srv-1:42', 'dm:conv-1', 'join:srv-1']);
        channelMessage(42, 'm1', 'srv-1');
        dmMessage('conv-1', 'd1');
        await vi.advanceTimersByTimeAsync(re.LIVE_SEEN_DELAY_MS);
        await flush();
        // Chat's own sightings (a switch, a focus) and a new socket's.
        notify.seeConversation('chan:srv-1:42');
        notify.seeConversation('dm:conv-1');
        deliver('ServerFeatures', { features: ['read_elsewhere'] });
        await vi.advanceTimersByTimeAsync(re.LIVE_SEEN_DELAY_MS);
        await flush();
        expect(env.sent).toEqual([]);

        // CONTROL: the host says it is on screen, and the same is said seen.
        host.foreground = true;
        channelMessage(42, 'm2', 'srv-1');
        await vi.advanceTimersByTimeAsync(re.LIVE_SEEN_DELAY_MS);
        await flush();
        expect(env.sent).toEqual([fixture.seen_channel]);
        notify.seeConversation('dm:conv-1');
        expect(env.sent).toEqual([fixture.seen_channel, fixture.seen_dm]);
        // CONTROL: a host that cannot answer leaves it to the page's focus.
        delete (window as unknown as Record<string, unknown>).__PUCA_EMBED_HOST__;
        embed.resetEmbedHostForTest();
        channelMessage(42, 'm3', 'srv-1');
        await vi.advanceTimersByTimeAsync(re.LIVE_SEEN_DELAY_MS);
        await flush();
        expect(env.sent).toHaveLength(3);
    });

    it('what is in front of the person when a new socket is confirmed is said seen over it: a sighting the old one lost is not lost', async () => {
        re.setConversationsOnScreen(['dm:conv-1', 'join:srv-1']);
        env.foreground = true;
        // Reconnecting (the phone app opened onto the DM that notified): this
        // socket's server has confirmed nothing yet.
        env.features = new Set();
        notify.seeConversation('dm:conv-1');
        expect(env.sent).toEqual([]);
        env.features = new Set(['read_elsewhere']);
        deliver('ServerFeatures', { features: ['read_elsewhere'] });
        await flush();
        expect(env.sent).toEqual([fixture.seen_dm]);
        // A socket that still read OPEN while it died took the frame with it:
        // the next one is told again.
        deliver('ServerFeatures', { features: ['read_elsewhere'] });
        await flush();
        expect(env.sent).toEqual([fixture.seen_dm, fixture.seen_dm]);

        // CONTROLS: not in front of the person when it is confirmed, and a
        // server that does not confirm it, say nothing.
        env.foreground = false;
        deliver('ServerFeatures', { features: ['read_elsewhere'] });
        env.foreground = true;
        env.features = new Set();
        deliver('ServerFeatures', { features: [] });
        await flush();
        expect(env.sent).toHaveLength(2);
        // Nor once Chat has nothing on screen.
        env.features = new Set(['read_elsewhere']);
        re.setConversationsOnScreen([]);
        deliver('ServerFeatures', { features: ['read_elsewhere'] });
        await flush();
        expect(env.sent).toHaveLength(2);
    });

    // What nobody asked for (a message arriving, a socket coming back) is
    // said seen only if somebody has used this device lately: a window in
    // front of an empty room is not a person. The bug: the desktop app left
    // focused on a DM in an unlocked, empty room took every message's
    // notification off the phone 1.5 s after it buzzed, and a network blip
    // did it again.
    it('a desktop left alone with the app in front says nothing seen by itself: nobody has touched the PC', async () => {
        vi.useFakeTimers();
        re.setConversationsOnScreen(['dm:conv-1', 'join:srv-1']);
        env.foreground = true;
        env.osIdle = 3600;
        dmMessage('conv-1', 'd1');
        await vi.advanceTimersByTimeAsync(re.LIVE_SEEN_DELAY_MS);
        await flush();
        // A network blip: a new socket is confirmed with the DM still on screen.
        deliver('ServerFeatures', { features: ['read_elsewhere'] });
        await flush();
        expect(env.sent).toEqual([]);
        expect(env.invokes.filter(c => c.cmd === 'get_idle_seconds')).toHaveLength(2);
        // At the line: still nobody.
        env.osIdle = 60;
        dmMessage('conv-1', 'd2');
        await vi.advanceTimersByTimeAsync(re.LIVE_SEEN_DELAY_MS);
        await flush();
        expect(env.sent).toEqual([]);

        // CONTROL: the PC used a moment ago (a key, the mouse, anywhere on
        // it), and the same is said seen, both ways.
        env.osIdle = 3;
        dmMessage('conv-1', 'd3');
        await vi.advanceTimersByTimeAsync(re.LIVE_SEEN_DELAY_MS);
        await flush();
        expect(env.sent).toEqual([fixture.seen_dm]);
        deliver('ServerFeatures', { features: ['read_elsewhere'] });
        await flush();
        expect(env.sent).toEqual([fixture.seen_dm, fixture.seen_dm]);
        // Chat's own sightings (a switch, a click into the window: the
        // person's own doing) are not held to it.
        env.osIdle = 3600;
        notify.seeConversation('chan:srv-1:42');
        expect(env.sent.at(-1)).toEqual(fixture.seen_channel);
    });

    // The bug: what was held back for want of a person was dropped for good.
    // The person came back to a window that never lost focus, read what had
    // arrived, and no other device was told: no focus event fires for a
    // window that kept it, and Chat says it again only on a switch or a
    // return to the window.
    it('a sighting held back because nobody was at the PC is said once somebody is back, the window never having left the front', async () => {
        vi.useFakeTimers();
        re.setConversationsOnScreen(['dm:conv-1', 'join:srv-1']);
        env.foreground = true;
        env.osIdle = 120;
        dmMessage('conv-1', 'd1');
        await vi.advanceTimersByTimeAsync(re.LIVE_SEEN_DELAY_MS);
        await flush();
        expect(env.sent).toEqual([]);
        // Still nobody, a while on: nothing.
        env.osIdle = 300;
        await vi.advanceTimersByTimeAsync(10 * re.HELD_RECHECK_MS);
        await flush();
        expect(env.sent).toEqual([]);
        // Back: the mouse moved somewhere on the PC (the page sees none of
        // it), and no focus event, no new message.
        env.osIdle = 1;
        await vi.advanceTimersByTimeAsync(re.HELD_RECHECK_MS);
        await flush();
        expect(env.sent).toEqual([fixture.seen_dm]);
        // Said once, and the shell is asked nothing more for it.
        const asked = () => env.invokes.filter(c => c.cmd === 'get_idle_seconds').length;
        const askedThen = asked();
        await vi.advanceTimersByTimeAsync(10 * re.HELD_RECHECK_MS);
        await flush();
        expect(env.sent).toHaveLength(1);
        expect(asked()).toBe(askedThen);

        // Input in the window says it at once (a key pressed in it).
        env.osIdle = 300;
        dmMessage('conv-1', 'd2');
        await vi.advanceTimersByTimeAsync(re.LIVE_SEEN_DELAY_MS);
        await flush();
        expect(env.sent).toHaveLength(1);
        env.osIdle = 0;
        window.dispatchEvent(new KeyboardEvent('keydown', { key: 'a' }));
        await flush();
        expect(env.sent).toEqual([fixture.seen_dm, fixture.seen_dm]);

        // CONTROLS: somebody back while the window is not in front says
        // nothing (Chat says it when the window comes back), and what was
        // held is not said once it is off screen (Chat says the new one).
        env.osIdle = 300;
        dmMessage('conv-1', 'd3');
        await vi.advanceTimersByTimeAsync(re.LIVE_SEEN_DELAY_MS);
        await flush();
        env.foreground = false;
        env.osIdle = 1;
        await vi.advanceTimersByTimeAsync(3 * re.HELD_RECHECK_MS);
        await flush();
        expect(env.sent).toHaveLength(2);
        env.foreground = true;
        re.setConversationsOnScreen(['chan:srv-1:42', 'join:srv-1']);
        await vi.advanceTimersByTimeAsync(3 * re.HELD_RECHECK_MS);
        await flush();
        expect(env.sent).toHaveLength(2);
        // A new socket confirmed with nobody there holds what is on screen
        // the same way, and says it over itself once somebody is back.
        re.setConversationsOnScreen(['dm:conv-1', 'join:srv-1']);
        env.osIdle = 300;
        deliver('ServerFeatures', { features: ['read_elsewhere'] });
        await flush();
        expect(env.sent).toHaveLength(2);
        env.osIdle = 1;
        await vi.advanceTimersByTimeAsync(re.HELD_RECHECK_MS);
        await flush();
        expect(env.sent).toEqual([fixture.seen_dm, fixture.seen_dm, fixture.seen_dm]);
        // CONTROL: over a socket whose server has not confirmed it nothing
        // could be said, so nothing is held, and the shell is not polled.
        env.osIdle = 300;
        env.features = new Set();
        deliver('ServerFeatures', { features: [] });
        await flush();
        const askedOld = asked();
        await vi.advanceTimersByTimeAsync(10 * re.HELD_RECHECK_MS);
        await flush();
        expect(asked()).toBe(askedOld);
        expect(env.sent).toHaveLength(3);
    });

    it('without an OS-wide probe (the web app, Android), what was held back is said at the next input in the page', async () => {
        env.tauri = false;
        vi.useFakeTimers();
        re.setConversationsOnScreen(['dm:conv-1']);
        env.foreground = true;
        vi.advanceTimersByTime(61_000);
        dmMessage('conv-1', 'd1');
        await vi.advanceTimersByTimeAsync(re.LIVE_SEEN_DELAY_MS);
        await flush();
        expect(env.sent).toEqual([]);
        // Nothing else could tell, so nothing is polled for it meanwhile.
        expect(vi.getTimerCount()).toBe(0);
        await vi.advanceTimersByTimeAsync(10 * re.HELD_RECHECK_MS);
        await flush();
        expect(env.sent).toEqual([]);
        // A tap on the page: somebody is there, the DM still in front of them.
        window.dispatchEvent(new Event('pointerdown'));
        await flush();
        expect(env.sent).toEqual([fixture.seen_dm]);
        // Once: more input says nothing more.
        window.dispatchEvent(new Event('pointermove'));
        await flush();
        expect(env.sent).toHaveLength(1);
    });

    it('without an OS-wide probe (the web app, Android), input in the page says somebody is there, and so does opening it', async () => {
        env.tauri = false;
        vi.useFakeTimers();
        re.setConversationsOnScreen(['dm:conv-1']);
        env.foreground = true;
        // Just opened (onto the DM that notified, say): that was somebody.
        deliver('ServerFeatures', { features: ['read_elsewhere'] });
        await flush();
        expect(env.sent).toEqual([fixture.seen_dm]);
        // A minute and more with nothing touched in the page.
        vi.advanceTimersByTime(61_000);
        dmMessage('conv-1', 'd1');
        await vi.advanceTimersByTimeAsync(re.LIVE_SEEN_DELAY_MS);
        await flush();
        deliver('ServerFeatures', { features: ['read_elsewhere'] });
        await flush();
        expect(env.sent).toEqual([fixture.seen_dm]);
        // CONTROL: a key pressed in the page, and a tap.
        window.dispatchEvent(new KeyboardEvent('keydown', { key: 'a' }));
        dmMessage('conv-1', 'd2');
        await vi.advanceTimersByTimeAsync(re.LIVE_SEEN_DELAY_MS);
        await flush();
        expect(env.sent).toEqual([fixture.seen_dm, fixture.seen_dm]);
        vi.advanceTimersByTime(61_000);
        window.dispatchEvent(new Event('pointerdown'));
        deliver('ServerFeatures', { features: ['read_elsewhere'] });
        await flush();
        expect(env.sent).toHaveLength(3);
        // The page brought back on screen (a phone's app opened from its
        // notification, which the page never sees as input): somebody did
        // that. CONTROL: the page going to the background is nobody.
        const shownAs = (state: DocumentVisibilityState) => {
            Object.defineProperty(document, 'visibilityState', { configurable: true, get: () => state });
            document.dispatchEvent(new Event('visibilitychange'));
        };
        vi.advanceTimersByTime(61_000);
        shownAs('hidden');
        dmMessage('conv-1', 'd3');
        await vi.advanceTimersByTimeAsync(re.LIVE_SEEN_DELAY_MS);
        await flush();
        expect(env.sent).toHaveLength(3);
        shownAs('visible');
        dmMessage('conv-1', 'd4');
        await vi.advanceTimersByTimeAsync(re.LIVE_SEEN_DELAY_MS);
        await flush();
        delete (document as { visibilityState?: unknown }).visibilityState;
        expect(env.sent).toHaveLength(4);
        // And once Chat has gone (a sign-out), input is no longer listened for.
        stopListening?.();
        stopListening = null;
        expect(re.pageInputListenedForTest()).toBe(false);
    });

    it("an embedding host's idle time is believed where it gives one (Púca for Steam Deck: the Deck's own controls)", async () => {
        env.tauri = false;
        vi.useFakeTimers();
        host.foreground = true;
        host.idle = 3600;
        declareHost(true);
        env.foreground = true;
        re.setConversationsOnScreen(['chan:srv-1:42']);
        channelMessage(42, 'm1', 'srv-1');
        await vi.advanceTimersByTimeAsync(re.LIVE_SEEN_DELAY_MS);
        await flush();
        deliver('ServerFeatures', { features: ['read_elsewhere'] });
        await flush();
        // A host that cannot answer: nothing is said either (a notification
        // kept is the lesser mistake).
        host.idle = 'throws';
        channelMessage(42, 'm2', 'srv-1');
        await vi.advanceTimersByTimeAsync(re.LIVE_SEEN_DELAY_MS);
        await flush();
        expect(env.sent).toEqual([]);
        // CONTROL: the Deck's controls used a moment ago.
        host.idle = 2;
        channelMessage(42, 'm3', 'srv-1');
        await vi.advanceTimersByTimeAsync(re.LIVE_SEEN_DELAY_MS);
        await flush();
        expect(env.sent).toEqual([fixture.seen_channel]);
        // CONTROL: input in the full view counts beside the host's.
        host.idle = 3600;
        window.dispatchEvent(new Event('touchstart'));
        channelMessage(42, 'm4', 'srv-1');
        await vi.advanceTimersByTimeAsync(re.LIVE_SEEN_DELAY_MS);
        await flush();
        expect(env.sent).toEqual([fixture.seen_channel, fixture.seen_channel]);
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
        notify.seeConversation('chan:s1:8');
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
