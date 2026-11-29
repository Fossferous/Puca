/**
 * Pressing Send on a phone sends the message the first time (the owner's report,
 * 2026-11-29: "when typing a message, the send button gets rid of the keyboard
 * and then send needs pressed again to send the message").
 *
 * A press on a button moves the focus to it by default, so the message box lost
 * the focus and the soft keyboard went down at the press; the page re-laid out
 * (the bottom bar back, the composer moved down) before the finger lifted, and the
 * release landed somewhere else, so no click reached Send. The press must leave
 * the focus in the message box (keyboard up, nothing moves) and the click send.
 * The real Chat as chatTypingIndicator.test.tsx mounts it.
 */
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { MemoryRouter } from 'react-router-dom';

const ME = 1;

const h = vi.hoisted(() => ({
    /** What happened on the sending side, in order. */
    log: [] as string[],
    /** The send's answer, when a test holds it. */
    held: null as null | Promise<void>,
}));

vi.mock('../api/servers', async importOriginal => ({
    ...(await importOriginal<typeof import('../api/servers')>()),
    markChannelRead: async () => {},
    getMessages: async () => [],
    decryptChannelMessages: async (_ch: number, raw: unknown[]) => raw,
    decryptChannelContent: async (_ch: number, content: string) => content,
    listPinnedMessages: async () => [],
    sendChannelMessageEncrypted: async () => {
        h.log.push('post');
        if (h.held) await h.held;
        h.log.push('answered');
        return { id: `srv-${h.log.length}` };
    },
}));
vi.mock('../api/auth', async importOriginal => ({
    ...(await importOriginal<typeof import('../api/auth')>()),
    getToken: () => `h.${btoa(JSON.stringify({ sub: ME, username: 'me' })).replace(/=+$/, '')}.s`,
}));
vi.mock('../utils/audioFeedback', async importOriginal => ({
    ...(await importOriginal<typeof import('../utils/audioFeedback')>()),
    playMessageSound: () => {},
    playMentionSound: () => {},
}));

Object.defineProperty(window, 'matchMedia', {
    configurable: true,
    value: (q: string) => ({
        matches: false,
        media: q, addEventListener() {}, removeEventListener() {}, addListener() {}, removeListener() {},
    }),
});
if (!Element.prototype.scrollTo) Element.prototype.scrollTo = function scrollTo() {};
if (!Element.prototype.scrollIntoView) Element.prototype.scrollIntoView = function scrollIntoView() {};
class NoObserver { observe() {} unobserve() {} disconnect() {} }
vi.stubGlobal('ResizeObserver', NoObserver);
vi.stubGlobal('IntersectionObserver', NoObserver);

const reply = (status: number, body: unknown) => {
    const text = typeof body === 'string' ? body : JSON.stringify(body);
    return { ok: status < 400, status, json: async () => JSON.parse(text), text: async () => text, headers: new Headers() } as unknown as Response;
};
vi.stubGlobal('fetch', vi.fn(async (url: string) => {
    const u = String(url);
    if (/\/config$/.test(u)) return reply(200, { app_url: 'https://app.example.com', registration_invite_required: false, srp_version: 2 });
    if (/\/servers$/.test(u)) return reply(200, [{ id: 's1', name: 'Srv', owner_id: ME, created_at: '2026-10-01T00:00:00Z' }]);
    if (/\/servers\/s1\/channels$/.test(u)) return reply(200, [
        { id: 10, name: 'general', channel_type: 0, server_id: 's1', my_permissions: 0x7fffffff, position: 0 },
        { id: 11, name: 'second', channel_type: 0, server_id: 's1', my_permissions: 0x7fffffff, position: 1 },
    ]);
    if (/\/servers\/[^/]+\/unread$/.test(u)) return reply(200, { channels: [] });
    if (/\/dms$/.test(u)) return reply(200, []);
    return reply(200, /ice|features|version|keys|me$|settings|unread/.test(u) ? {} : []);
}));

const { Chat } = await import('../components/Chat');
const { wsClient } = await import('../api/websocket');

let root: Root | null = null;
let host: HTMLElement | null = null;
afterEach(() => {
    act(() => root?.unmount());
    host?.remove();
    root = null; host = null;
    h.log = [];
    h.held = null;
    vi.restoreAllMocks();
    vi.useRealTimers();
});
beforeEach(() => {
    vi.useRealTimers();
});

const settle = (ms = 30) => act(async () => { await new Promise(r => setTimeout(r, ms)); });
const header = () => document.querySelector('.chat-header')?.textContent ?? '';

async function mountChat() {
    host = document.createElement('div');
    document.body.appendChild(host);
    root = createRoot(host);
    const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    await act(async () => {
        root!.render(<QueryClientProvider client={qc}><MemoryRouter><Chat onLogout={() => {}} /></MemoryRouter></QueryClientProvider>);
    });
    for (let i = 0; i < 40 && !header().includes('general'); i++) await settle();
    expect(header(), 'the channel opened').toContain('general');
    await settle();
}

/** A frame as the socket hands it to the client. */
const frame = async (type: string, payload: unknown) => {
    await act(async () => {
        (wsClient as unknown as { handleMessage(m: unknown): void }).handleMessage({ type, payload });
    });
    await settle();
};
const typing = (room: string, id: number, username: string) =>
    frame('UserTyping', { room_id: room, user: { id, username } });
const message = (room: string, id: number, username: string, text: string, n: number) =>
    frame('ChatMessage', {
        room_id: room,
        sender: { id, username },
        content: text,
        timestamp: 1_795_000_000 + n,
        message_id: `m-${n}`,
    });
const indicator = () => document.querySelector('.typing-indicator')?.textContent ?? null;

async function openChannel(name: string) {
    const row = [...document.querySelectorAll('.channel-list .channel')].find(c => c.textContent?.includes(name));
    expect(row, `the #${name} row`).toBeTruthy();
    await act(async () => { (row as HTMLElement).click(); });
    for (let i = 0; i < 40 && !header().includes(name); i++) await settle();
    expect(header()).toContain(name);
    await settle();
}

const composerBox = () => document.querySelector<HTMLTextAreaElement>('textarea.message-textarea')!;
const sendButton = () => document.querySelector<HTMLButtonElement>('button[aria-label="Send message"]')!;

describe('Send keeps the keyboard up and sends at the first press', () => {
    it('a finger or a mouse pressing Send leaves the focus in the message box', async () => {
        await mountChat();
        const box = composerBox();
        expect(box, 'the message box').toBeTruthy();
        expect(sendButton(), 'the Send button').toBeTruthy();
        await act(async () => { box.focus(); });
        // The focus move rides the mousedown (a tap's compatibility one too): that is
        // the one to stop.
        const down = new MouseEvent('mousedown', { bubbles: true, cancelable: true });
        await act(async () => { sendButton().dispatchEvent(down); });
        expect(down.defaultPrevented, 'mousedown does not take the focus to the button').toBe(true);
        // NOT the pointerdown: in WebKit (the iPhone) a prevented pointerdown cancels
        // the tap's click, so Send would never fire there.
        const pointer = new PointerEvent('pointerdown', { bubbles: true, cancelable: true, pointerType: 'touch' });
        await act(async () => { sendButton().dispatchEvent(pointer); });
        expect(pointer.defaultPrevented, 'pointerdown is left alone, or an iPhone never gets the click').toBe(false);
        expect(document.activeElement, 'the message box keeps the focus (the keyboard stays up)').toBe(box);
    });

    it('CONTROL: the click on Send still sends what was typed', async () => {
        await mountChat();
        const box = composerBox();
        Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, 'value')!.set!.call(box, 'hello');
        await act(async () => { box.dispatchEvent(new Event('input', { bubbles: true })); });
        await act(async () => { sendButton().click(); });
        await settle();
        expect(h.log, 'the first press sent it').toContain('post');
    });
});
