/**
 * When the REAL Chat counts a conversation as read (api/conversationReads.ts):
 * its own read mark (markChannelRead, the channel's cursor) and the frame the
 * account's other devices are told by (ConversationSeen, read elsewhere, as it
 * leaves the real socket client), at the same moments, by the same rule,
 * recorded together.
 *
 * The review of 31107e99 found the deciding side telling the phone about
 * messages nobody read; Chat's own mark had most of the same holes. Each case
 * below is a moment the person did NOT read, beside its positive control:
 *  - back after an absence, the window's focus kept from before, a pointer
 *    crossing it (M1);
 *  - a message arriving under Settings (M2), or with the list scrolled up;
 *  - a hidden page with its focus kept, and a desktop app started in the tray;
 *  - the lock screen (L1), through the shell's own event.
 * At 31107e99 every one of those sent the frame, or marked the channel read,
 * or both (NEGATIVE CONTROL: this file against that Chat.tsx, readElsewhere.ts
 * and desktopNotify.ts fails each of them).
 *
 * The review of c9d6c389 found two more, also here beside their controls:
 *  - a read from before the socket dropped told again over the next one,
 *    covering what arrived in the gap and was never here (finding 1); the
 *    catch-up after the reconnect is read instead, once it is on screen;
 *  - a message arriving under a layer over the whole window that Chat did not
 *    count: the nickname editor, the picture viewer, a video in the app's own
 *    fullscreen, one of the desktop app's own questions (finding 2;
 *    chatCoverCoverage.test.ts finds the rest by their stylesheets).
 * Against c9d6c389's sources all six fail.
 *
 * The review of b6403163 found the window brought up by a click on ANOTHER
 * conversation's notification reading the one left open (every click raises
 * the window before it opens its conversation). Driven through each door a
 * click comes through, in its own order: the desktop app's toast-activated,
 * the web app's own Notification, the push worker's puca-nav, and a
 * navigation from outside React, beside their controls (the conversation's
 * own notification, a plain return). Against b6403163's Chat.tsx,
 * conversationReads.ts, desktopNotify.ts, webPush.ts and mobileApp.ts seven
 * fail; the controls pass. The review of 968f3914 found a message arriving
 * in the one left open, while the clicked one's switch had not landed, still
 * read it: that case fails against 968f3914's conversationReads.ts.
 *
 * The harness is chatNotesDesktop.test.tsx's: the real Chat under jsdom, the
 * socket client's frames delivered as the server sends them, a signed-in
 * account (a token naming user 99) whose socket's server confirms
 * `read_elsewhere`, and the socket's send recorded.
 */
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { act, type ReactNode } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { MemoryRouter } from 'react-router-dom';

const h = vi.hoisted(() => ({
    tauri: false, servers: [] as unknown[], dms: [] as unknown[], channels: [] as unknown[],
    /** Chat's read marks (the channel's cursor). */
    markRead: [] as number[],
    unread: { channels: [] as { channel_id: number; unread_count: number }[] },
    focused: true, visibility: 'visible' as DocumentVisibilityState,
    /** The shell's events (session_events.rs), as the test fires them. */
    shell: new Map<string, ((e: unknown) => void)[]>(),
    /** The page's clock, moved on to stand for time nobody was there. */
    offsetMs: 0,
    /** What the open channel's history holds (its load and the catch-up
     *  after a reconnect), decrypted. */
    history: [] as unknown[],
}));

vi.mock('../api/platform', async importOriginal => ({
    ...(await importOriginal<typeof import('../api/platform')>()),
    isTauri: () => h.tauri,
}));
/** Signed in as user 99 (Chat reads the id out of the token). */
vi.mock('../api/auth', async importOriginal => ({
    ...(await importOriginal<typeof import('../api/auth')>()),
    getToken: () => `x.${btoa(JSON.stringify({ sub: 99, username: 'me' })).replace(/=+$/, '')}.x`,
}));
vi.mock('../api/servers', async importOriginal => ({
    ...(await importOriginal<typeof import('../api/servers')>()),
    markChannelRead: async (id: number) => { h.markRead.push(id); },
    decryptChannelContent: async (_channel: number, content: string) => content,
    decryptChannelMessages: async () => h.history,
}));
vi.mock('../api/dms', async importOriginal => ({
    ...(await importOriginal<typeof import('../api/dms')>()),
    decryptDMContent: async (content: string) => content,
    decryptDMMessages: async () => [],
}));
vi.mock('../utils/audioFeedback', async importOriginal => ({
    ...(await importOriginal<typeof import('../utils/audioFeedback')>()),
    playMessageSound: () => {},
    playMentionSound: () => {},
}));
vi.mock('@tauri-apps/api/event', async importOriginal => ({
    ...(await importOriginal<typeof import('@tauri-apps/api/event')>()),
    listen: async (name: string, fn: (e: unknown) => void) => {
        h.shell.set(name, [...(h.shell.get(name) ?? []), fn]);
        return () => h.shell.set(name, (h.shell.get(name) ?? []).filter(f => f !== fn));
    },
}));
vi.mock('../components/NotesDesktopView', () => ({ NotesDesktopView: () => null }));

Object.defineProperty(window, 'matchMedia', {
    configurable: true,
    value: (q: string) => ({ matches: false, media: q, addEventListener() {}, removeEventListener() {}, addListener() {}, removeListener() {} }),
});
if (!Element.prototype.scrollTo) Element.prototype.scrollTo = function scrollTo() {};
class NoObserver { observe() {} unobserve() {} disconnect() {} }
vi.stubGlobal('ResizeObserver', NoObserver);
vi.stubGlobal('IntersectionObserver', NoObserver);
vi.stubGlobal('fetch', vi.fn(async (url: string) => {
    const u = String(url);
    const body = /\/servers$/.test(u) ? h.servers : /\/dms$/.test(u) ? h.dms : /\/servers\/[^/]+\/channels$/.test(u) ? h.channels
        : /\/servers\/[^/]+\/unread$/.test(u) ? h.unread
        : /ice|features|version|keys|me$|settings|unread/.test(u) ? {} : [];
    return { ok: true, status: 200, json: async () => body, text: async () => JSON.stringify(body), headers: new Headers() } as unknown as Response;
}));

// The desktop app's door for a toast's click (desktopNotify.ts
// listenForToastClicks): listened for once, when the module loads in the
// desktop app, so it is loaded first as the desktop app and its listener kept
// (beforeEach starts h.shell over).
h.tauri = true;
await import('../api/desktopNotify');
for (let i = 0; i < 50 && !h.shell.get('toast-activated')?.length; i++) await new Promise(r => setTimeout(r, 0));
const toastActivated = h.shell.get('toast-activated')?.[0];
h.tauri = false;
const { Chat } = await import('../components/Chat');
const { wsClient } = await import('../api/websocket');
const { ImageLightbox } = await import('../components/ImageLightbox');
const { VideoPlayer } = await import('../components/VideoPlayer');
const { AppDialogs } = await import('../components/AppDialogs');
const { askConfirm } = await import('../api/appDialogs');
const { activateConversation } = await import('../api/desktopNotify');
const { channelGroupKey, dmGroupKey } = await import('../api/notifyGroups');
const { requestNavigation } = await import('../api/mobileApp');
const { resetNotificationClicks } = await import('../api/notificationClicks');
const { installWebPushNav } = await import('../api/webPush');
/** The shell's names (session_events.rs; conversationReads.test.ts pins them). */
const LOCK_EVENT = 'system-suspend-or-lock';
const UNLOCK_EVENT = 'system-session-unlock';

let root: Root | null = null;
let host: HTMLElement | null = null;
const realNow = Date.now.bind(Date);
/** What left the socket, the read-elsewhere frames only. */
let frames: string[] = [];

async function mountChat() {
    host = document.createElement('div');
    document.body.appendChild(host);
    root = createRoot(host);
    const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    await act(async () => {
        root!.render(<QueryClientProvider client={qc}><MemoryRouter><Chat onLogout={() => {}} /></MemoryRouter></QueryClientProvider>);
    });
    await act(async () => { await new Promise(r => setTimeout(r, 30)); });
}
const wait = (ms: number) => act(async () => { await new Promise(r => setTimeout(r, ms)); });
const click = async (el: Element | null) => {
    expect(el).not.toBeNull();
    await act(async () => { (el as HTMLElement).click(); await new Promise(r => setTimeout(r, 0)); });
};
const deliver = async (type: string, payload: unknown) => {
    await act(async () => {
        (wsClient as unknown as { handleMessage(m: unknown): void }).handleMessage({ type, payload });
        await new Promise(r => setTimeout(r, 0));
    });
};
const onWindow = (ev: Event) => act(async () => { window.dispatchEvent(ev); await new Promise(r => setTimeout(r, 0)); });
const key = () => onWindow(new KeyboardEvent('keydown', { key: 'a' }));
const fireShell = (name: string, payload?: unknown) => act(async () => {
    for (const f of h.shell.get(name) ?? []) f({ payload });
    await new Promise(r => setTimeout(r, 0));
});
/** Past the 1.5 s a burst in the open conversation waits before it is read. */
const pastBurst = () => wait(1700);
/** Past the 1.5 s the window back in front waits before it reads the open
 *  conversation (conversationReads.ts RETURN_SETTLE_MS). */
const pastReturn = () => wait(1700);
/** A test that waits out several of those in real time. */
const LONG = 15_000;
const GENERAL = { id: 10, server_id: 's1', name: 'general', channel_type: 0, position: 0, parent_id: null };
/** A message from bob in #general, as the server sends it: to the room, and
 *  the cross-channel report every member's notifications go by. */
async function bobWrites() {
    const id = `m${Math.random()}`;
    await deliver('ChatMessage', { room_id: 'channel_10', sender: { id: 2, username: 'bob' }, content: 'hi', timestamp: 1, message_id: id });
    await deliver('MessageNotification', { server_id: 's1', channel_id: 10, message_id: id, author: { id: 2, username: 'bob' } });
}
const read = () => ({ marks: [...h.markRead], told: [...frames] });
const READ_GENERAL = { marks: [10], told: ['channel_id:10'] };
const NOTHING = { marks: [], told: [] };

/** The socket's server confirms read_elsewhere (latched on the socket client
 *  before Chat mounts: one socket for the whole test). */
const serverConfirms = () => (wsClient as unknown as { handleMessage(m: unknown): void })
    .handleMessage({ type: 'ServerFeatures', payload: { features: ['read_elsewhere'] } });

/** #general of Alpha open, its opening READ (the default) or not; what the
 *  opening read is cleared, so what follows is about what arrives after. */
async function openGeneral(opening: 'read' | 'not read' = 'read') {
    h.servers = [{ id: 's1', name: 'Alpha', owner_id: 1, icon_file_id: null }];
    h.channels = [GENERAL];
    serverConfirms();
    await mountChat();
    await wait(30);
    // The premise: the channel's history did load (it is what reads it).
    expect(vi.mocked(fetch).mock.calls.some(c => /\/channels\/10\/messages/.test(String(c[0])))).toBe(true);
    expect(read()).toEqual(opening === 'read' ? READ_GENERAL : NOTHING);
    h.markRead = [];
    frames = [];
}

beforeEach(() => {
    h.tauri = false;
    h.servers = [];
    h.dms = [];
    h.channels = [];
    h.markRead = [];
    h.unread = { channels: [] };
    h.focused = true;
    h.visibility = 'visible';
    h.shell = new Map();
    h.offsetMs = 0;
    h.history = [];
    frames = [];
    resetNotificationClicks();
    vi.spyOn(document, 'hasFocus').mockImplementation(() => h.focused);
    vi.spyOn(document, 'visibilityState', 'get').mockImplementation(() => h.visibility);
    vi.spyOn(Date, 'now').mockImplementation(() => realNow() + h.offsetMs);
    vi.spyOn(wsClient, 'send').mockImplementation((m: object) => {
        const f = m as { type?: string; payload?: Record<string, unknown> };
        if (f.type === 'ConversationSeen') frames.push(Object.entries(f.payload ?? {}).map(([k, v]) => `${k}:${v}`).join(','));
        return true;
    });
});
afterEach(() => {
    act(() => { root?.unmount(); });
    root = null;
    host?.remove();
    host = null;
    document.body.innerHTML = '';
    vi.restoreAllMocks();
});

describe('the real Chat reads a conversation only when it is read', () => {
    it('POSITIVE CONTROL: opened, and a message arriving with somebody typing in the window, is read and told', async () => {
        await openGeneral();
        await key();
        await bobWrites();
        expect(read()).toEqual(NOTHING); // a moment after the burst
        await pastBurst();
        expect(read()).toEqual(READ_GENERAL);
    });

    it('back after two minutes away, the focus kept from before, a pointer crossing the window: nothing; a press in it: read', async () => {
        await openGeneral();
        h.offsetMs = 120_000;
        await bobWrites();
        await pastBurst();
        await onWindow(new Event('pointermove'));
        expect(read()).toEqual(NOTHING);
        await onWindow(new Event('pointerdown'));
        expect(read()).toEqual(READ_GENERAL);
    });

    it('a message arriving under Settings: nothing; Settings closed with it on screen: read', async () => {
        await openGeneral();
        await click(host!.querySelector('.chat-header-cog'));
        expect(host!.querySelector('.settings-modal-overlay')).not.toBeNull();
        await key(); // busy in Settings
        await bobWrites();
        await pastBurst();
        expect(read()).toEqual(NOTHING);
        await click(host!.querySelector('.settings-modal-overlay'));
        expect(host!.querySelector('.settings-modal-overlay')).toBeNull();
        expect(read()).toEqual(READ_GENERAL);
    });

    it('a message arriving with the list scrolled up: nothing; scrolled down to it: read', async () => {
        await openGeneral();
        await wait(1000); // the opening's own scroll to the end has let go
        const list = host!.querySelector<HTMLElement>('.messages-container')!;
        Object.defineProperty(list, 'scrollHeight', { configurable: true, value: 5000 });
        Object.defineProperty(list, 'clientHeight', { configurable: true, value: 500 });
        list.scrollTop = 0;
        await act(async () => { list.dispatchEvent(new Event('scroll')); });
        expect(host!.querySelector('.jump-latest-pill')).not.toBeNull(); // the premise: Chat sees it scrolled up
        await key();
        await bobWrites();
        await pastBurst();
        expect(read()).toEqual(NOTHING);
        list.scrollTop = 4500;
        await act(async () => { list.dispatchEvent(new Event('scroll')); });
        expect(read()).toEqual(READ_GENERAL);
    });

    it('a hidden page with its focus kept: nothing; shown again: read', async () => {
        await openGeneral();
        await key();
        h.visibility = 'hidden';
        await bobWrites();
        await pastBurst();
        await onWindow(new Event('focus'));
        await pastReturn();
        expect(read()).toEqual(NOTHING);
        h.visibility = 'visible';
        await act(async () => { document.dispatchEvent(new Event('visibilitychange')); });
        await pastReturn();
        expect(read()).toEqual(READ_GENERAL);
    }, LONG);

    it('a desktop app started in the tray marks the channel it opens on nothing; brought up, it reads it', async () => {
        h.visibility = 'hidden';
        h.focused = false;
        await openGeneral('not read');
        await wait(100);
        expect(read()).toEqual(NOTHING);
        h.visibility = 'visible';
        h.focused = true;
        await onWindow(new Event('focus'));
        await pastReturn();
        expect(read()).toEqual(READ_GENERAL);
    });

    it('the PC locked: nothing while locked, nor for the unlock alone; a key in the window after it: read', async () => {
        h.tauri = true;
        await openGeneral();
        await key();
        await fireShell(LOCK_EVENT, { reason: 'lock' });
        h.offsetMs = 5_000;
        await bobWrites();
        await pastBurst();
        await onWindow(new Event('focus'));
        await pastReturn();
        expect(read()).toEqual(NOTHING);
        await fireShell(UNLOCK_EVENT, { reason: 'unlock' });
        await bobWrites();
        await pastBurst();
        expect(read()).toEqual(NOTHING);
        await key();
        expect(read()).toEqual(READ_GENERAL);
    }, LONG);

    it('a DM opened is read and told, as a channel is (it keeps no cursor)', async () => {
        h.dms = [{ id: 'd1', other_user_id: 2, other_username: 'bob', other_display_name: null, last_message: null, last_message_at: null, created_at: '2026-09-01' }];
        serverConfirms();
        await mountChat();
        await click(host!.querySelector('.welcome-popup-close'));
        await click(host!.querySelector('.friends-dashboard .dm-item'));
        await wait(30);
        expect(read()).toEqual({ marks: [], told: ['conversation_id:d1'] });
    });

    // The review of c9d6c389, finding 1: every new socket was told again the
    // reads of the last 15 s, before anything had fetched what came while the
    // socket was down, so a read from before the gap took the other devices'
    // notifications for messages that arrived in it, and were never here.
    it('a read told before the socket dropped is not told again over the next one: what came in the gap was never here', async () => {
        await openGeneral();
        await key();
        // The tab put behind another; the page lives on. Its socket drops,
        // bob writes into the gap (the desktop's toast shows it), and a new
        // socket comes up within seconds.
        h.visibility = 'hidden';
        h.offsetMs = 5_000;
        await onWindow(new CustomEvent('wsClosed'));
        h.history = [{ id: 'gap1', user_id: 2, username: 'bob', content: 'in the gap', created_at: '2026-11-22T10:00:05Z' }];
        await onWindow(new CustomEvent('wsConnected'));
        await deliver('ServerFeatures', { features: ['read_elsewhere'] });
        await pastBurst();
        expect(read()).toEqual(NOTHING);
        // CONTROL: shown again, it is read, the gap's message on screen now.
        h.visibility = 'visible';
        await act(async () => { document.dispatchEvent(new Event('visibilitychange')); });
        await pastReturn();
        expect(host!.textContent).toContain('in the gap');
        expect(read()).toEqual(READ_GENERAL);
    }, LONG);

    it("POSITIVE CONTROL: the next socket's catch-up, with somebody there, is read and told over it once it is on screen", async () => {
        await openGeneral();
        await key();
        await onWindow(new CustomEvent('wsClosed'));
        h.history = [{ id: 'gap1', user_id: 2, username: 'bob', content: 'in the gap', created_at: '2026-11-22T10:00:05Z' }];
        await onWindow(new CustomEvent('wsConnected'));
        await deliver('ServerFeatures', { features: ['read_elsewhere'] });
        // Not at once, before what the gap held is on screen.
        expect(read()).toEqual(NOTHING);
        await pastBurst();
        expect(host!.textContent).toContain('in the gap');
        expect(read()).toEqual(READ_GENERAL);
    });

    it('signed out (Chat gone), nothing more is read', async () => {
        await openGeneral();
        await bobWrites();
        act(() => { root?.unmount(); });
        root = null;
        await pastBurst();
        await key();
        await onWindow(new Event('pointerdown'));
        await onWindow(new Event('focus'));
        expect(read()).toEqual(NOTHING);
    });
});

/** A layer the chat does not draw itself, on the page beside it (portalled
 *  to <body> as the app's own are). */
async function besideChat(node: ReactNode) {
    const el = document.createElement('div');
    document.body.appendChild(el);
    const r = createRoot(el);
    await act(async () => { r.render(node); await new Promise(res => setTimeout(res, 0)); });
    return {
        render: (next: ReactNode) => act(async () => { r.render(next); await new Promise(res => setTimeout(res, 0)); }),
        close: async () => {
            await act(async () => { r.unmount(); await new Promise(res => setTimeout(res, 0)); });
            el.remove();
        },
    };
}

// The review of c9d6c389, finding 2: Chat's list of what covers the messages
// missed every full-window layer it does not hold the state of, and one it
// does. A message arriving under each was read and told.
describe('a message arriving under a layer over the whole window is not read until it is gone', () => {
    it('"Your profile on Alpha" (the nickname editor): nothing; closed: read', async () => {
        await openGeneral();
        const icon = host!.querySelector('[data-testid="server-icon"]');
        expect(icon).not.toBeNull();
        await act(async () => { icon!.dispatchEvent(new MouseEvent('contextmenu', { bubbles: true, clientX: 5, clientY: 5 })); });
        await click([...document.querySelectorAll('.server-context-menu .context-menu-item')]
            .find(e => e.textContent?.includes('Edit Server Profile')) ?? null);
        expect(document.querySelector('.nick-edit-modal')?.textContent).toContain('Your profile on Alpha');
        await key(); // typing a nickname
        await bobWrites();
        await pastBurst();
        expect(read()).toEqual(NOTHING);
        await click(document.querySelector('.nick-edit-actions .secondary-btn'));
        expect(document.querySelector('.nick-edit-modal')).toBeNull();
        expect(read()).toEqual(READ_GENERAL);
    });

    it('the picture viewer: nothing, zooming in it; closed: read', async () => {
        await openGeneral();
        const viewer = await besideChat(<ImageLightbox url="blob:pic" name="pic.png" onClose={() => {}} />);
        expect(document.querySelector('.image-lightbox')).not.toBeNull();
        await onWindow(new WheelEvent('wheel', { deltaY: -100, ctrlKey: true })); // zooming
        await bobWrites();
        await pastBurst();
        expect(read()).toEqual(NOTHING);
        await viewer.close();
        expect(read()).toEqual(READ_GENERAL);
    });

    it("a video in the app's own fullscreen: nothing; left: read", async () => {
        await openGeneral();
        const player = await besideChat(<VideoPlayer src="blob:vid" title="clip.mp4" />);
        await click(document.querySelector('.vpl-fullscreen'));
        expect(document.querySelector('.vpl-app-fs')).not.toBeNull(); // the premise: in the app's own fullscreen
        await key();
        await bobWrites();
        await pastBurst();
        expect(read()).toEqual(NOTHING);
        await click(document.querySelector('.vpl-fullscreen'));
        expect(document.querySelector('.vpl-app-fs')).toBeNull();
        expect(read()).toEqual(READ_GENERAL);
        await player.close();
    });

    it("one of the desktop app's own questions (Delete this message?): nothing; answered: read", async () => {
        h.tauri = true;
        await openGeneral();
        const dialogs = await besideChat(<AppDialogs />);
        let answered: boolean | null = null;
        await act(async () => { void askConfirm('Delete this message?').then(a => { answered = a; }); await new Promise(r => setTimeout(r, 0)); });
        expect(document.querySelector('.app-question-message')?.textContent).toBe('Delete this message?');
        await onWindow(new Event('pointerdown')); // reaching for Cancel
        await bobWrites();
        await pastBurst();
        expect(read()).toEqual(NOTHING);
        await click([...document.querySelectorAll('.app-question-btn')].find(b => b.textContent === 'Cancel') ?? null);
        expect(answered).toBe(false);
        expect(read()).toEqual(READ_GENERAL);
        await dialogs.close();
    });

    it('CONTROL: the same message with nothing over the chat is read', async () => {
        await openGeneral();
        await key();
        await bobWrites();
        await pastBurst();
        expect(read()).toEqual(READ_GENERAL);
    });
});

// The review of b6403163: coming back to the window counted the conversation
// left open as read, even when what brought the window up was a click on
// ANOTHER conversation's notification. Every click raises or focuses the
// window before it opens its conversation (toasts.rs raises the window and
// then tells the page which toast; the web app's worker focuses the window
// and then posts the target; the page's own Notification focuses the window
// and then opens it, the switch landing a render later), so the return read
// #general, which was never in front of anybody, and took its notification
// off the account's other devices.
describe('the window brought up by a notification for another conversation reads nothing of the one left open', () => {
    const CAROL = { id: 'd1', other_user_id: 3, other_username: 'carol', other_display_name: null, last_message: null, last_message_at: null, created_at: '2026-09-01' };
    /** #general open and read; the window then behind another while bob
     *  writes in it, so it is unread here (nobody in front). */
    async function awayWhileBobWrites() {
        h.dms = [CAROL];
        await openGeneral();
        await key();
        h.focused = false;
        await bobWrites();
        await pastBurst();
        expect(read()).toEqual(NOTHING);
    }
    /** What a click on a conversation's notification calls: the desktop app's
     *  `toast-activated` listener and the web app's Notification onclick. */
    const clickNotification = (key: string) => act(async () => { activateConversation(key); await new Promise(r => setTimeout(r, 0)); });

    it("carol's DM notification clicked, the window raised before the page hears which (the desktop app): #general is not read; carol's DM is", async () => {
        await awayWhileBobWrites();
        h.focused = true;
        await onWindow(new Event('focus'));
        await clickNotification(dmGroupKey('d1'));
        await wait(30);
        expect(host!.querySelector('.chat-header')?.textContent).toContain('carol'); // the premise: it opened
        await pastBurst();
        expect(read()).toEqual({ marks: [], told: ['conversation_id:d1'] });
    }, LONG);

    it("the same with the page told first and the window's focus after it, before the switch is drawn (the page's own Notification)", async () => {
        await awayWhileBobWrites();
        h.focused = true;
        await act(async () => {
            activateConversation(dmGroupKey('d1'));
            window.dispatchEvent(new Event('focus'));
            await new Promise(r => setTimeout(r, 0));
        });
        await wait(30);
        await pastBurst();
        expect(read()).toEqual({ marks: [], told: ['conversation_id:d1'] });
    }, LONG);

    it('a notification whose conversation does not open (gone since): #general is not read for it; a key in the window, #general still on screen, reads it', async () => {
        await awayWhileBobWrites();
        h.focused = true;
        await onWindow(new Event('focus'));
        await clickNotification(dmGroupKey('gone'));
        await wait(30);
        await pastBurst();
        expect(read()).toEqual(NOTHING);
        await key();
        expect(read()).toEqual(READ_GENERAL);
    }, LONG);

    it('POSITIVE CONTROL: back to the window by itself (the taskbar, Alt+Tab): #general is read and told', async () => {
        await awayWhileBobWrites();
        h.focused = true;
        await onWindow(new Event('focus'));
        await pastBurst();
        expect(read()).toEqual(READ_GENERAL);
    }, LONG);

    it("CONTROL: #general's own notification clicked: #general is read and told", async () => {
        await awayWhileBobWrites();
        h.focused = true;
        await onWindow(new Event('focus'));
        await clickNotification(channelGroupKey('s1', 10));
        await pastBurst();
        expect(read()).toEqual(READ_GENERAL);
    }, LONG);

    // Found reproducing the above: a DM opened from outside React (a
    // notification's click, an Android tap, a widget) asks for its history
    // before the switch to it is drawn, and when the history came first its
    // read went to the reader as whatever was open before: #general, never
    // the DM. Here the history answers at once; in the app it needs the server
    // to answer before React draws the switch.
    it('a DM opened by a navigation whose history answers before the switch is drawn is read as itself, not as #general', async () => {
        h.dms = [CAROL];
        await openGeneral();
        await key();
        await act(async () => { requestNavigation(dmGroupKey('d1')); await new Promise(r => setTimeout(r, 0)); });
        await wait(30);
        expect(host!.querySelector('.chat-header')?.textContent).toContain('carol'); // the premise: it opened
        expect(read()).toEqual({ marks: [], told: ['conversation_id:d1'] });
    });

    // Through the doors a click really comes through, in the order each
    // delivers it, into the real Chat: the shell's own `toast-activated`
    // (desktopNotify.ts's listener), the web app's own Notification's onclick
    // (with its window.focus()), and the push worker's `puca-nav` message
    // (webPush.ts's listener, after the worker focused the window).
    const CAROL_DM = { message_id: 'c1', conversation_id: 'd1', sender: { id: 3, username: 'carol', display_name: null }, content: 'hey', timestamp: 1 };
    const CAROL_TOLD = { marks: [], told: ['conversation_id:d1'] };
    const carolOpened = () => expect(host!.querySelector('.chat-header')?.textContent).toContain('carol');

    it("the desktop app's toast for carol's DM: the window raised, then the shell's toast-activated: #general is not read; carol's DM is", async () => {
        expect(toastActivated).toBeTypeOf('function'); // the premise: the module's own listener
        await awayWhileBobWrites();
        h.focused = true;
        await onWindow(new Event('focus')); // toasts.rs attention_main_window('raise')
        await act(async () => { toastActivated!({ payload: dmGroupKey('d1') }); await new Promise(r => setTimeout(r, 0)); });
        await wait(30);
        carolOpened();
        await pastReturn();
        expect(read()).toEqual(CAROL_TOLD);
    }, LONG);

    // The review of 968f3914: bob writing in #general after a toast for a
    // conversation whose switch has not landed (here one that never does)
    // found somebody there, fresh from the return, and read #general.
    it("the desktop app's toast for a conversation still on its way, and bob writes in #general meanwhile: nothing; a key with #general on screen: read", async () => {
        await awayWhileBobWrites();
        h.focused = true;
        await onWindow(new Event('focus'));
        await act(async () => { toastActivated!({ payload: dmGroupKey('gone') }); await new Promise(r => setTimeout(r, 0)); });
        await bobWrites();
        await pastBurst();
        await bobWrites();
        await pastBurst();
        expect(host!.querySelector('.chat-header')?.textContent).toContain('general'); // the premise: still on #general
        expect(read()).toEqual(NOTHING);
        await key();
        expect(read()).toEqual(READ_GENERAL);
    }, LONG);

    it("CONTROL: the desktop app's toast for #general itself: #general is read and told", async () => {
        await awayWhileBobWrites();
        h.focused = true;
        await onWindow(new Event('focus'));
        await act(async () => { toastActivated!({ payload: channelGroupKey('s1', 10) }); await new Promise(r => setTimeout(r, 0)); });
        await pastReturn();
        expect(read()).toEqual(READ_GENERAL);
    }, LONG);

    /** The browser's Notification, as the web app sees it: granted, and every
     *  one the page shows kept, with the window's focus() bringing the window
     *  up (its focus event) as the browser does. */
    async function withWebNotifications(body: (shown: { title: string; tag?: string; onclick: (() => void) | null }[]) => Promise<void>) {
        const shown: { title: string; tag?: string; onclick: (() => void) | null }[] = [];
        class FakeNotification {
            static permission: NotificationPermission = 'granted';
            static requestPermission = async () => 'granted' as NotificationPermission;
            onclick: (() => void) | null = null;
            onclose: (() => void) | null = null;
            onerror: (() => void) | null = null;
            title: string;
            tag?: string;
            constructor(title: string, options?: NotificationOptions) { this.title = title; this.tag = options?.tag; shown.push(this); }
            close() { }
        }
        const g = globalThis as { Notification?: unknown };
        const before = g.Notification;
        g.Notification = FakeNotification;
        vi.spyOn(window, 'focus').mockImplementation(() => { h.focused = true; window.dispatchEvent(new Event('focus')); });
        try { await body(shown); } finally { if (before === undefined) delete g.Notification; else g.Notification = before; }
    }

    it("the web app's own notification of carol's DM clicked (it says so, focuses the window, opens the DM): #general is not read; carol's DM is", async () => {
        await withWebNotifications(async (shown) => {
            await awayWhileBobWrites();
            await deliver('DirectMessage', CAROL_DM);
            const n = shown.find(x => x.tag === dmGroupKey('d1'));
            expect(n?.onclick).toBeTypeOf('function'); // the premise: the page showed it
            await act(async () => { n!.onclick!(); await new Promise(r => setTimeout(r, 0)); });
            await wait(30);
            carolOpened();
            await pastReturn();
            expect(read()).toEqual(CAROL_TOLD);
        });
    }, LONG);

    it("CONTROL: the web app's own notification of #general clicked: #general is read and told", async () => {
        await withWebNotifications(async (shown) => {
            await awayWhileBobWrites();
            const n = shown.find(x => x.tag === channelGroupKey('s1', 10));
            expect(n?.onclick).toBeTypeOf('function');
            await act(async () => { n!.onclick!(); await new Promise(r => setTimeout(r, 0)); });
            await pastReturn();
            expect(read()).toEqual(READ_GENERAL);
        });
    }, LONG);

    /** The web app with its push worker, webPush.ts's listener installed on
     *  it as main.tsx does; `post` is a message from the worker. */
    function withPushWorker(): { post: (data: unknown) => Promise<void>; done: () => void } {
        const listeners: ((e: MessageEvent) => void)[] = [];
        const sw = { addEventListener: (t: string, fn: (e: MessageEvent) => void) => { if (t === 'message') listeners.push(fn); }, startMessages() { } };
        const w = window as unknown as Record<string, unknown>;
        Object.defineProperty(navigator, 'serviceWorker', { configurable: true, value: sw });
        w.PushManager = class { };
        w.Notification = class { static permission = 'default'; };
        installWebPushNav(window);
        expect(listeners).toHaveLength(1); // the premise: the page listens to its worker
        return {
            post: (data) => act(async () => { for (const f of listeners) f(new MessageEvent('message', { data })); await new Promise(r => setTimeout(r, 0)); }),
            done: () => { delete (navigator as unknown as Record<string, unknown>).serviceWorker; delete w.PushManager; delete w.Notification; },
        };
    }

    it("the push worker's notification of carol's DM tapped: the worker focuses the window, then posts puca-nav: #general is not read; carol's DM is", async () => {
        const worker = withPushWorker();
        try {
            await awayWhileBobWrites();
            h.focused = true;
            await onWindow(new Event('focus')); // sw.js openTarget: await win.focus()
            await worker.post({ type: 'puca-nav', nav: 'dm:d1' });
            await wait(30);
            carolOpened();
            await pastReturn();
            expect(read()).toEqual(CAROL_TOLD);
        } finally { worker.done(); }
    }, LONG);

    it("CONTROL: the push worker's notification of #general tapped: #general is read and told", async () => {
        const worker = withPushWorker();
        try {
            await awayWhileBobWrites();
            h.focused = true;
            await onWindow(new Event('focus'));
            await worker.post({ type: 'puca-nav', nav: 'channel:s1:10' });
            await pastReturn();
            expect(read()).toEqual(READ_GENERAL);
        } finally { worker.done(); }
    }, LONG);
});
