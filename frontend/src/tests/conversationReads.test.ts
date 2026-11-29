// @vitest-environment jsdom
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import fs from 'node:fs';
import path from 'node:path';
import fixture from './fixtures/readElsewhere.json';

/**
 * When THIS device has read a conversation (api/conversationReads.ts): the
 * one rule Chat's read mark and the sighting the account's other devices hear
 * (api/readElsewhere.ts, ConversationSeen) both follow.
 *
 * Through the REAL reader, the real readElsewhere.ts saying it over a
 * recording socket, and the real desktopNotify.ts for the messages arriving.
 * Chat is played by a view whose answers each test sets (the open
 * conversation, its list seen and at its end) and whose read marks are
 * recorded: every check counts the read marks and the frames together,
 * because they must go together.
 *
 * The review of 31107e99 (the deciding side before this file): each scenario
 * below sent a sighting there, through the modules Chat drove (M1: a return
 * after an absence, a stray pointermove or input elsewhere on the PC, the
 * focus kept from before; M2: a message under Settings, a reader scrolled up;
 * a hidden page; L1: the lock screen). Each has its positive control beside
 * it: the same moment as a real read is read and told.
 */

const env = vi.hoisted(() => ({
    tauri: true,
    mobile: false,
    foreground: true,
    visibility: 'visible' as DocumentVisibilityState,
    invokes: [] as string[],
    features: new Set<string>(['read_elsewhere']),
    sent: [] as unknown[],
    handlers: new Map<string, ((m: unknown) => void)[]>(),
    shell: new Map<string, ((e: unknown) => void)[]>(),
}));

vi.mock('../api/platform', async (orig) => ({
    ...(await orig<typeof import('../api/platform')>()),
    isTauri: () => env.tauri,
    isMobile: () => env.mobile,
    appIsForeground: () => env.foreground,
}));
vi.mock('../api/mobileApp', async (orig) => ({
    ...(await orig<typeof import('../api/mobileApp')>()),
    mobileAppAvailable: () => false,
    postMobileNotification: async () => { },
    clearMobileNotifications: async () => { },
}));
vi.mock('@tauri-apps/api/core', () => ({
    invoke: async (cmd: string) => { env.invokes.push(cmd); return null; },
}));
/** The shell's events (session_events.rs), as a recorder the test fires. */
vi.mock('@tauri-apps/api/event', () => ({
    listen: async (name: string, fn: (e: unknown) => void) => {
        env.shell.set(name, [...(env.shell.get(name) ?? []), fn]);
        return () => env.shell.set(name, (env.shell.get(name) ?? []).filter(f => f !== fn));
    },
}));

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

const reads = await import('../api/conversationReads');
const re = await import('../api/readElsewhere');
const notify = await import('../api/desktopNotify');
const embed = await import('../api/embedHost');
const clicks = await import('../api/notificationClicks');
type OpenConversation = import('../api/conversationReads').OpenConversation;

const DM: OpenConversation = { key: 'dm:conv-1', channelId: null };
const CHANNEL: OpenConversation = { key: 'chan:srv-1:42', channelId: 42 };
const OTHER_DM: OpenConversation = { key: 'dm:conv-2', channelId: null };

/** Chat, as the reader sees it. */
const chat = {
    open: DM as OpenConversation | null,
    listSeen: true,
    atBottom: true,
    marks: [] as string[],
};
let reader: import('../api/conversationReads').ConversationReader | null = null;
function start() {
    reader = reads.startConversationReader({
        open: () => chat.open,
        listSeen: () => chat.listSeen,
        atBottom: () => chat.atBottom,
        markRead: (c) => { chat.marks.push(c.key); },
    });
    return reader;
}
/** What was read here (Chat's marks) and what was told (the frames). */
const outcome = () => ({ marks: [...chat.marks], sent: [...env.sent] });
const nothing = { marks: [], sent: [] };

/** A message from somebody else, as Chat hands it on: desktopNotify counts
 *  it (and tells readElsewhere it is news), the reader is told it arrived. */
function dmArrives(id: string, conv = 'conv-1') {
    notify.notifyNewMessage({
        title: 'alice sent you a message', isOwn: false, isMuted: false, notifyKey: `dm:${conv}`, nav: `dm:${conv}`,
        group: { key: `dm:${conv}`, kind: 'dm', where: 'alice', author: 'alice', messageId: id },
    });
    reader!.arrived(`dm:${conv}`);
}
function channelArrives(id: string) {
    notify.notifyNewMessage({
        title: 'bob sent a message', isOwn: false, isMuted: false, notifyKey: 'chan:srv-1',
        group: { key: 'chan:srv-1:42', kind: 'channel', where: '#general', author: 'bob', messageId: id },
    });
    reader!.arrived('chan:srv-1:42');
}
const settle = () => vi.advanceTimersByTimeAsync(reads.ARRIVAL_SETTLE_MS);
/** The window back in front, and the moment it is read after (RETURN_SETTLE_MS). */
const settleReturn = () => vi.advanceTimersByTimeAsync(reads.RETURN_SETTLE_MS);
const key = () => window.dispatchEvent(new KeyboardEvent('keydown', { key: 'a' }));
const press = () => window.dispatchEvent(new Event('pointerdown'));
const fireShell = (name: string, payload?: unknown) => { for (const f of env.shell.get(name) ?? []) f({ payload }); };
/** Dynamic imports in the reader (the shell's event API) to their end. */
async function flush() { for (let i = 0; i < 20; i++) await Promise.resolve(); }

let stopListening: (() => void) | null = null;
beforeEach(() => {
    vi.useFakeTimers();
    env.tauri = true;
    env.mobile = false;
    env.foreground = true;
    env.visibility = 'visible';
    env.invokes = [];
    env.features = new Set(['read_elsewhere']);
    env.sent = [];
    env.handlers = new Map();
    env.shell = new Map();
    Object.defineProperty(document, 'visibilityState', { configurable: true, get: () => env.visibility });
    chat.open = DM;
    chat.listSeen = true;
    chat.atBottom = true;
    chat.marks = [];
    notify.resetConversationNotificationsForTests();
    clicks.resetNotificationClicks();
    re.resetReadElsewhere();
    stopListening = re.startReadElsewhere(fakeSocket, () => { });
});
afterEach(() => {
    reader?.stop();
    reader = null;
    stopListening?.();
    stopListening = null;
    vi.useRealTimers();
    delete (document as { visibilityState?: unknown }).visibilityState;
    delete (window as unknown as Record<string, unknown>).__PUCA_EMBED_HOST__;
    embed.resetEmbedHostForTest();
});

describe('a real read is read here and told', () => {
    it('POSITIVE CONTROL: the message on screen, the list at its end, the window focused, somebody typing: read a moment later, and told', async () => {
        start();
        key();
        dmArrives('d1');
        dmArrives('d2');
        expect(outcome()).toEqual(nothing); // a moment after the burst, not at once
        await settle();
        expect(outcome()).toEqual({ marks: ['dm:conv-1'], sent: [fixture.seen_dm] });

        // A channel opened (its history loaded): Chat's own mark and the frame.
        chat.open = CHANNEL;
        expect(reader!.read('opened')).toBe(true);
        expect(outcome()).toEqual({ marks: ['dm:conv-1', 'chan:srv-1:42'], sent: [fixture.seen_dm, fixture.seen_channel] });
        // Read again with nothing new: Chat marks it (its cursor), nobody is
        // told again; something new, and the next read is news.
        reader!.returned();
        await settleReturn();
        expect(chat.marks).toHaveLength(3);
        expect(env.sent).toHaveLength(2);
        channelArrives('m1');
        await settle();
        expect(env.sent).toEqual([fixture.seen_dm, fixture.seen_channel, fixture.seen_channel]);
        expect(chat.marks).toHaveLength(4);
    });

    it('the app opening in front of its person, and coming back to the front, are somebody', async () => {
        start(); // shown and focused: somebody opened it
        expect(reader!.read('opened')).toBe(true);
        expect(env.sent).toEqual([fixture.seen_dm]);
        reader!.stop();
        chat.marks = [];
        env.sent = [];
        re.resetReadElsewhere();
        // A desktop app started in the tray: hidden, nobody looked.
        env.visibility = 'hidden';
        env.foreground = false;
        start();
        expect(reader!.read('opened')).toBe(false);
        expect(outcome()).toEqual(nothing);
        // An hour on, the window brought up: read a moment later.
        vi.advanceTimersByTime(3_600_000);
        env.visibility = 'visible';
        env.foreground = true;
        reader!.returned();
        expect(outcome()).toEqual(nothing);
        await settleReturn();
        expect(outcome()).toEqual({ marks: ['dm:conv-1'], sent: [fixture.seen_dm] });
    });
});

describe('what is not a read here sends nothing', () => {
    // M1. The person left the desktop with the DM open and the window
    // focused, and came back: the cursor crossed the window, the mouse moved
    // on the other monitor, and they clicked their browser there. 31107e99
    // said every held conversation at the first of those.
    it('back after an absence: the focus kept from before, a pointer crossing the window, input elsewhere on the PC: nothing', async () => {
        start();
        vi.advanceTimersByTime(120_000); // nobody for two minutes
        dmArrives('d1');
        await settle();
        expect(outcome()).toEqual(nothing);
        // The cursor crosses the window on its way to the other monitor.
        window.dispatchEvent(new Event('pointermove'));
        await settle();
        // Input anywhere else on the PC: the page sees none, and nothing is
        // asked of the shell or polled for it.
        await vi.advanceTimersByTimeAsync(60_000);
        expect(outcome()).toEqual(nothing);
        expect(env.invokes.filter(c => c === 'get_idle_seconds')).toEqual([]);
        expect(vi.getTimerCount()).toBe(0);
        // They click their browser on the other screen: this window loses the
        // focus, and still nothing.
        env.foreground = false;
        press();
        expect(outcome()).toEqual(nothing);

        // CONTROL: back to this window, a press in it: read then, and told once.
        env.foreground = true;
        press();
        expect(outcome()).toEqual({ marks: ['dm:conv-1'], sent: [fixture.seen_dm] });
        key();
        press();
        expect(outcome()).toEqual({ marks: ['dm:conv-1'], sent: [fixture.seen_dm] });
    });

    // M2. Settings covers the chat at 85% black; 31107e99's chatView left it
    // out, so a message arriving under it was said seen.
    it('a message arriving under Settings (or any dialog over the chat): nothing, until it closes', async () => {
        start();
        const screen = { showingMessageList: true, notesOnScreen: false, friendsPanel: false, devicesView: false, phonePanelElsewhere: false };
        chat.listSeen = reads.messageListSeenFrom({ ...screen, dialogOverChat: true });
        key(); // busy in Settings
        channelArrives('m1');
        chat.open = CHANNEL;
        await settle();
        expect(outcome()).toEqual(nothing);
        expect(reader!.caughtUp()).toBe(false);
        // CONTROL: Settings closed, the message on screen: Chat's uncover
        // retry reads it.
        chat.listSeen = reads.messageListSeenFrom({ ...screen, dialogOverChat: false });
        reader!.retry();
        expect(outcome()).toEqual({ marks: ['chan:srv-1:42'], sent: [fixture.seen_channel] });
    });

    // M2. Chat's own read path marks read only with the list at its end; the
    // sighting at 31107e99 ignored the scroll position.
    it('a message arriving while the reader is scrolled up: nothing, until they scroll down to it', async () => {
        start();
        chat.atBottom = false;
        key();
        dmArrives('d1');
        await settle();
        expect(outcome()).toEqual(nothing);
        window.dispatchEvent(new Event('wheel')); // still reading further up
        expect(outcome()).toEqual(nothing);
        // CONTROL: scrolled to the end (Chat's scroll handler retries).
        chat.atBottom = true;
        reader!.retry();
        expect(outcome()).toEqual({ marks: ['dm:conv-1'], sent: [fixture.seen_dm] });
    });

    it('a hidden page (the window hidden with the focus kept, a tab in the background): nothing, until it is shown', async () => {
        start();
        key();
        env.visibility = 'hidden'; // document.hasFocus() kept true
        dmArrives('d1');
        await settle();
        expect(reader!.read('opened')).toBe(false);
        reader!.returned();
        await settleReturn();
        expect(outcome()).toEqual(nothing);
        // CONTROL: shown again, the window in front.
        env.visibility = 'visible';
        reader!.returned();
        await settleReturn();
        expect(outcome()).toEqual({ marks: ['dm:conv-1'], sent: [fixture.seen_dm] });
    });

    // L1. The shell says when the console locks (session_events.rs); 31107e99
    // never listened, and a message 5 s after Win+L was said seen.
    it('the lock screen: nothing while locked, nothing for the unlock alone, read at the next input after it', async () => {
        start();
        await flush();
        key(); // the person was here a moment ago, and locked the PC
        fireShell(reads.LOCK_EVENT, { reason: 'lock' });
        vi.advanceTimersByTime(5_000);
        dmArrives('d1');
        await settle();
        reader!.returned();
        await settleReturn();
        expect(outcome()).toEqual(nothing);
        // Unlocked: somebody is at the PC, not yet at this conversation.
        fireShell(reads.UNLOCK_EVENT);
        dmArrives('d2');
        await settle();
        expect(outcome()).toEqual(nothing);
        // CONTROL: a key in the window after it.
        key();
        expect(outcome()).toEqual({ marks: ['dm:conv-1'], sent: [fixture.seen_dm] });

        // A suspend is not a lock, but nobody from before it counts after it.
        fireShell(reads.LOCK_EVENT, { reason: 'suspend' });
        dmArrives('d3');
        await settle();
        expect(env.sent).toHaveLength(1);
        // An unlock that never came: input in the page cannot happen behind a
        // lock screen, so it ends one.
        fireShell(reads.LOCK_EVENT, { reason: 'lock' });
        press();
        expect(env.sent).toEqual([fixture.seen_dm, fixture.seen_dm]);
    });

    it("Púca for Steam Deck: an embedding host's 'not on screen' is believed over the page's focus", async () => {
        const host = { foreground: false };
        (window as unknown as Record<string, unknown>).__PUCA_EMBED_HOST__ = {
            apiVersion: embed.EMBED_API_VERSION, name: 'Test host', isForeground: () => host.foreground,
        };
        embed.resetEmbedHostForTest();
        env.tauri = false;
        start();
        key();
        channelArrives('m1');
        chat.open = CHANNEL;
        await settle();
        expect(reader!.read('opened')).toBe(false);
        expect(outcome()).toEqual(nothing);
        // CONTROL: the host says it is on screen; the next press reads it.
        host.foreground = true;
        press();
        expect(outcome()).toEqual({ marks: ['chan:srv-1:42'], sent: [fixture.seen_channel] });
    });

    it('a conversation left is forgotten: what was refused there is not read when the person acts in another', async () => {
        start();
        vi.advanceTimersByTime(120_000);
        dmArrives('d1');
        await settle();
        chat.open = OTHER_DM; // switched away before anybody read it
        press();
        expect(outcome()).toEqual(nothing);
        // The new one is read at its own moment, and only it.
        expect(reader!.read('opened')).toBe(true);
        expect(outcome()).toEqual({ marks: ['dm:conv-2'], sent: [{ type: 'ConversationSeen', payload: { conversation_id: 'conv-2' } }] });
        // An arrival for the one left reads nothing, wherever the person is.
        reader!.arrived('dm:conv-1');
        await settle();
        expect(chat.marks).toEqual(['dm:conv-2']);
    });

    it('signed out: no listener, timer or remembered conversation is left', async () => {
        start();
        await flush();
        vi.advanceTimersByTime(120_000);
        dmArrives('d1');
        reader!.returned();
        reader!.stop();
        await settle();
        press();
        key();
        fireShell(reads.LOCK_EVENT, { reason: 'lock' });
        expect(outcome()).toEqual(nothing);
        expect(vi.getTimerCount()).toBe(0);
        expect([...env.shell.values()].flat()).toEqual([]);
    });
});

// The review of b6403163: the window back in front read the conversation left
// open even when a click on ANOTHER conversation's notification had brought it
// up. Every click raises the window before it opens its conversation, and the
// page may hear which one only after the window's focus (toasts.rs raises the
// window, then emits toast-activated; the worker focuses it, then posts
// puca-nav), so what the open one held, never in front of anybody, was read
// and taken off the account's other devices.
describe('the window brought up by a notification for something else reads nothing of the one left open', () => {
    const OTHER_DM_SEEN = { type: 'ConversationSeen', payload: { conversation_id: 'conv-2' } };
    /** Two minutes away, the window behind another; a message arrives in the
     *  open conversation (`conv`) and is unread here. Back in front after. */
    async function away(conv: OpenConversation = DM) {
        chat.open = conv;
        start();
        vi.advanceTimersByTime(120_000);
        env.foreground = false;
        if (conv === CHANNEL) channelArrives('m1'); else dmArrives('d1');
        await settle();
        expect(outcome()).toEqual(nothing);
        env.foreground = true;
    }

    it("the window first, then the page told it was another DM's toast (the desktop app; the web app's worker), that DM still on its way: nothing; a key with this one on screen: read", async () => {
        await away();
        reader!.returned();
        vi.advanceTimersByTime(40);
        notify.activateConversation('dm:conv-2');
        await settleReturn();
        expect(outcome()).toEqual(nothing);
        expect(reader!.caughtUp()).toBe(false);
        // CONTROL: the person then uses the window with it still on screen.
        key();
        expect(outcome()).toEqual({ marks: ['dm:conv-1'], sent: [fixture.seen_dm] });
    });

    it("the click first, then the window (the page's own Notification): nothing", async () => {
        await away();
        notify.activateConversation('dm:conv-2');
        vi.advanceTimersByTime(40);
        reader!.returned();
        await settleReturn();
        expect(outcome()).toEqual(nothing);
    });

    it('the clicked DM opened meanwhile: only it is read, at its own opening, the person counted from the return', async () => {
        await away();
        reader!.returned();
        notify.activateConversation('dm:conv-2');
        chat.open = OTHER_DM;
        expect(reader!.read('opened')).toBe(true);
        await settleReturn();
        expect(outcome()).toEqual({ marks: ['dm:conv-2'], sent: [OTHER_DM_SEEN] });
    });

    it("a tap carrying a target (the worker's, the Android app's): another server's, Reminders, Friends: nothing", async () => {
        await away(CHANNEL);
        for (const nav of ['server:srv-2', 'reminders', 'friends', 'channel:srv-1:43', 'dm:conv-2']) {
            reader!.returned();
            clicks.noteNotificationTap(nav);
            await settleReturn();
            expect(outcome(), nav).toEqual(nothing);
        }
        // The task reminder's own toast, through the desktop app's door.
        reader!.returned();
        notify.activateConversation('tasks-due');
        await settleReturn();
        expect(outcome()).toEqual(nothing);
    });

    it("CONTROLS: a click for this very conversation, and one about this channel's whole server (a join, the worker's per-server notification): read", async () => {
        await away(CHANNEL);
        reader!.returned();
        notify.activateConversation('chan:srv-1:42');
        await settleReturn();
        expect(outcome()).toEqual({ marks: ['chan:srv-1:42'], sent: [fixture.seen_channel] });
        for (const click of [() => clicks.noteNotificationTap('server:srv-1'), () => notify.activateConversation('join:srv-1')]) {
            channelArrives(`m${Math.random()}`);
            env.foreground = false;
            await settle();
            env.foreground = true;
            reader!.returned();
            click();
            await settleReturn();
        }
        expect(chat.marks).toEqual(['chan:srv-1:42', 'chan:srv-1:42', 'chan:srv-1:42']);
        expect(env.sent).toEqual([fixture.seen_channel, fixture.seen_channel, fixture.seen_channel]);
    });

    // The review of 968f3914: only the return's own moment asked what brought
    // the window up. A message arriving in the one left open (or the catch-up
    // after waking) while the clicked one's switch still waited on the network
    // found somebody there, fresh from the return, and read it.
    it("a message arriving in the one left open while the clicked one's switch still waits: nothing, then or later; a key with it on screen: read", async () => {
        await away();
        reader!.returned();
        notify.activateConversation('chan:srv-2:9'); // another server's channel, its list on its way
        await settleReturn();
        expect(outcome()).toEqual(nothing);
        dmArrives('d2');
        await settle();
        expect(outcome()).toEqual(nothing);
        vi.advanceTimersByTime(10_000);
        dmArrives('d3');
        await settle();
        expect(outcome()).toEqual(nothing);
        expect(reader!.caughtUp()).toBe(false);
        key();
        expect(outcome()).toEqual({ marks: ['dm:conv-1'], sent: [fixture.seen_dm] });
    });

    it('an arrival whose moment falls between the window coming up and the page told which notification: nothing', async () => {
        chat.open = DM;
        start();
        vi.advanceTimersByTime(120_000);
        env.foreground = false;
        dmArrives('d1');
        vi.advanceTimersByTime(reads.ARRIVAL_SETTLE_MS - 20);
        env.foreground = true;
        reader!.returned(); // toasts.rs: the raise ...
        await vi.advanceTimersByTimeAsync(40); // ... the arrival's moment ...
        notify.activateConversation('dm:conv-2'); // ... then toast-activated
        await settleReturn();
        expect(outcome()).toEqual(nothing);
    });

    it('CONTROL: back by itself, a message arriving at once, and one a little later, is read and told', async () => {
        await away();
        reader!.returned();
        dmArrives('d2');
        await settle();
        expect(env.sent).toEqual([fixture.seen_dm]);
        expect(chat.marks.length).toBeGreaterThan(0);
        vi.advanceTimersByTime(5_000);
        dmArrives('d3');
        await settle();
        expect(env.sent).toEqual([fixture.seen_dm, fixture.seen_dm]);
    });

    it('CONTROL: brought up for another, a message in the clicked conversation once it opened is read', async () => {
        await away();
        reader!.returned();
        notify.activateConversation('dm:conv-2');
        chat.open = OTHER_DM;
        expect(reader!.read('opened')).toBe(true);
        await settleReturn();
        dmArrives('x1', 'conv-2');
        await settle();
        expect(chat.marks).toEqual(['dm:conv-2', 'dm:conv-2']);
    });

    it('CONTROL: a click long before the return says nothing about it: read', async () => {
        await away();
        notify.activateConversation('dm:conv-2');
        vi.advanceTimersByTime(reads.RETURN_SETTLE_MS + 1);
        reader!.returned();
        await settleReturn();
        expect(outcome()).toEqual({ marks: ['dm:conv-1'], sent: [fixture.seen_dm] });
    });

    it('POSITIVE CONTROL: back in front by itself (the taskbar, Alt+Tab): read a moment later, and told', async () => {
        await away();
        reader!.returned();
        expect(outcome()).toEqual(nothing);
        await settleReturn();
        expect(outcome()).toEqual({ marks: ['dm:conv-1'], sent: [fixture.seen_dm] });
    });
});

describe("the unread poll's zero follows the same rule", () => {
    it('caught up only when it would be read now and nothing in it was refused since', async () => {
        start();
        expect(reader!.caughtUp()).toBe(true);
        vi.advanceTimersByTime(120_000);
        // Nobody there is not, by itself, anything unread.
        expect(reader!.caughtUp()).toBe(true);
        dmArrives('d1');
        await settle();
        expect(reader!.caughtUp()).toBe(false); // arrived with nobody there
        press();
        expect(reader!.caughtUp()).toBe(true);
        chat.atBottom = false;
        expect(reader!.caughtUp()).toBe(false);
        chat.atBottom = true;
        env.visibility = 'hidden';
        expect(reader!.caughtUp()).toBe(false);
    });
});

describe('what covers the chat', () => {
    it('the message list is seen only with nothing over it or in its place', () => {
        const clear = {
            showingMessageList: true, notesOnScreen: false, friendsPanel: false, devicesView: false,
            phonePanelElsewhere: false, dialogOverChat: false,
        };
        expect(reads.messageListSeenFrom(clear)).toBe(true);
        for (const k of Object.keys(clear) as (keyof typeof clear)[]) {
            const one = { ...clear, [k]: !clear[k] };
            expect(reads.messageListSeenFrom(one), k).toBe(false);
        }
    });

    // chatReadRule.test.tsx drives the real Chat through the scenarios; these
    // read its source for what no click there reaches: every dialog it
    // counts, and that no read mark or sighting goes around the reader.
    const chatSrc = fs.readFileSync(path.join(__dirname, '..', 'components', 'Chat.tsx'), 'utf8');
    it("Chat's dialogs over the chat include Settings, profile settings and Server Settings, and feed messageListSeen", () => {
        expect(chatSrc.length).toBeGreaterThan(100_000);
        const dialogs = /const dialogOverChat = ([^;]+);/.exec(chatSrc)?.[1] ?? '';
        for (const s of ['showSettings ', 'showUserSettings', 'showSettingsModal', 'showInviteModal', 'reportTarget', 'forwardingContent']) {
            expect(dialogs, s).toContain(s);
        }
        const seen = /const messageListSeen = messageListSeenFrom\(\{([^}]+)\}\);/.exec(chatSrc)?.[1] ?? '';
        for (const s of ['showingMessageList', 'notesOnScreen', 'friendsPanel: showFriendsPanel', 'devicesView:', "phonePanelElsewhere: isMobile && mobilePanel !== 'chat'", 'dialogOverChat']) {
            expect(seen, s).toContain(s);
        }
    });

    it("a channel is marked read only through the reader, and nothing but the reader tells the other devices", () => {
        // One call of markReadNow: the reader's markRead. Every other read
        // mark is a moment handed to the reader, so none bypasses the rule.
        expect(chatSrc.match(/markReadNow\(/g)).toHaveLength(1);
        expect(chatSrc).toMatch(/markRead: \(c\) => \{ if \(c\.channelId !== null\) markReadNow\(c\.channelId\); \}/);
        const src = path.join(__dirname, '..');
        const callers: string[] = [];
        const walk = (dir: string) => {
            for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
                const p = path.join(dir, e.name);
                if (e.isDirectory()) { if (e.name !== 'tests') walk(p); continue; }
                if (!/\.(ts|tsx)$/.test(e.name)) continue;
                if (fs.readFileSync(p, 'utf8').includes('reportConversationSeen(')) callers.push(path.relative(src, p).replace(/\\/g, '/'));
            }
        };
        walk(src);
        expect(callers.sort()).toEqual(['api/conversationReads.ts', 'api/readElsewhere.ts']);
    });

    it("the shell's lock and unlock events are the names session_events.rs emits", () => {
        const rs = fs.readFileSync(path.join(__dirname, '..', '..', 'src-tauri', 'src', 'session_events.rs'), 'utf8');
        expect(rs).toContain(`emit_on("${reads.LOCK_EVENT}", reason)`);
        expect(rs).toContain(`UNLOCK_EVENT: &str = "${reads.UNLOCK_EVENT}"`);
        expect(rs).toContain('emit("lock")');
    });
});
