// @vitest-environment jsdom
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import fixture from './fixtures/readElsewhere.json';
import workerCases from './fixtures/workerReadCases.json';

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
await import('@tauri-apps/api/core');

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
    const n: WorkerShown = { tag, data, closed: false, close: () => { n.closed = true; } };
    workerShown.push(n);
    return n;
}

let stopListening: (() => void) | null = null;

beforeEach(async () => {
    // What the test before queued for the shell lands before this one starts.
    await settle();
    env.tauri = true;
    env.mobile = false;
    env.mobileNative = false;
    env.foreground = false;
    env.invokes = [];
    env.androidCleared = [];
    env.features = new Set(['read_elsewhere']);
    env.sent = [];
    env.handlers = new Map();
    workerShown = [];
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
    delete (globalThis as { Notification?: unknown }).Notification;
    delete (navigator as { serviceWorker?: unknown }).serviceWorker;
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

    it('a message arriving in the conversation on screen, window in front, is said seen a moment later', () => {
        vi.useFakeTimers();
        re.setConversationsOnScreen(['chan:srv-1:42', 'join:srv-1']);
        notify.seeConversation('chan:srv-1:42');
        env.sent = [];
        env.foreground = true;
        channelMessage(42, 'm1', 'srv-1');
        channelMessage(42, 'm2', 'srv-1');
        expect(env.sent).toEqual([]);
        vi.advanceTimersByTime(re.LIVE_SEEN_DELAY_MS);
        expect(env.sent).toEqual([fixture.seen_channel]);

        // CONTROLS: a conversation not on screen, and the window not in front.
        channelMessage(43, 'm3', 'srv-1');
        vi.advanceTimersByTime(re.LIVE_SEEN_DELAY_MS);
        expect(env.sent).toHaveLength(1);
        env.foreground = false;
        channelMessage(42, 'm4', 'srv-1');
        vi.advanceTimersByTime(re.LIVE_SEEN_DELAY_MS);
        expect(env.sent).toHaveLength(1);
        // Gone to the background before the moment came: not seen.
        env.foreground = true;
        channelMessage(42, 'm5', 'srv-1');
        env.foreground = false;
        vi.advanceTimersByTime(re.LIVE_SEEN_DELAY_MS);
        expect(env.sent).toHaveLength(1);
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
            expect(local.workerNotificationClosable(c.tag, c.data, c.read)).toBe(c.closes);
        });
    }
});
