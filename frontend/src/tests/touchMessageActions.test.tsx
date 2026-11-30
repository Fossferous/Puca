/**
 * A message's action bar on a touchscreen (components/touchMessageActions.ts; the owner's report,
 * 2026-11-30: scrolling on a phone quoted a message or set it as the reply). On the Android app a
 * tap near a message's top right showed the bar by :hover and THAT SAME tap's click was then
 * hit-tested on it: pointerdown on the message's words, click on Reply. Through the real Chat:
 * a press must begin on the bar to press it (the Android order here is the failing case, a press
 * that began on the button the control), where nothing hovers a tap on the message opens the bar,
 * and the stylesheet shows no bar on :hover there. e2e/android-reply-scroll-live.mjs does it on
 * the real APK with real touches.
 */
import { describe, it, expect, vi, afterEach, beforeEach } from 'vitest';
import { act, useRef } from 'react';
import { createPortal } from 'react-dom';
import { createRoot, type Root } from 'react-dom/client';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { MemoryRouter } from 'react-router-dom';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { mountAppDialogs } from './appDialogsHost';
import { BAR_ARMS_AFTER_MS, BAR_ARMS_IN_PLACE_MS, SAME_PLACE_PX, noteBarOpened, opensActionsOnTap, pressBeganIn, trackPressStarts, useTouchMessageActions } from '../components/touchMessageActions';

const ME = 1;
const h = vi.hoisted(() => ({ hoverNone: false, rows: [] as Record<string, unknown>[] }));

vi.mock('../api/servers', async importOriginal => ({
    ...(await importOriginal<typeof import('../api/servers')>()),
    markChannelRead: async () => {},
    getMessages: async (_ch: number, _limit: number, before?: string) => (before ? [] : h.rows),
    decryptChannelMessages: async (_ch: number, raw: unknown[]) => raw,
    listPinnedMessages: async () => [],
}));
vi.mock('../api/auth', async importOriginal => ({
    ...(await importOriginal<typeof import('../api/auth')>()),
    getToken: () => `h.${btoa(JSON.stringify({ sub: ME, username: 'me' })).replace(/=+$/, '')}.s`,
    currentUserIdFromToken: () => ME,
}));
vi.mock('../utils/audioFeedback', async importOriginal => ({
    ...(await importOriginal<typeof import('../utils/audioFeedback')>()),
    playMessageSound: () => {},
    playMentionSound: () => {},
}));

Object.defineProperty(window, 'matchMedia', {
    configurable: true,
    value: (q: string) => ({
        matches: h.hoverNone && q === '(hover: none)',
        media: q, addEventListener() {}, removeEventListener() {}, addListener() {}, removeListener() {},
    }),
});
if (!Element.prototype.scrollTo) Element.prototype.scrollTo = function scrollTo() {};
if (!Element.prototype.scrollIntoView) Element.prototype.scrollIntoView = function scrollIntoView() {};
class NoObserver { observe() {} unobserve() {} disconnect() {} }
vi.stubGlobal('ResizeObserver', NoObserver);
vi.stubGlobal('IntersectionObserver', NoObserver);

const GENERAL = { id: 10, name: 'general', channel_type: 0, server_id: 's1', my_permissions: 0x7fffffff };
const reply = (status: number, body: unknown) => {
    const text = JSON.stringify(body);
    return { ok: status < 400, status, json: async () => JSON.parse(text), text: async () => text, headers: new Headers() } as unknown as Response;
};
vi.stubGlobal('fetch', vi.fn(async (url: string) => {
    const u = String(url);
    if (/\/config$/.test(u)) return reply(200, { app_url: 'https://app.example.com', registration_invite_required: false, srp_version: 2 });
    if (/\/servers$/.test(u)) return reply(200, [{ id: 's1', name: 'Srv', owner_id: ME + 1, created_at: '2026-10-01T00:00:00Z' }]);
    if (/\/servers\/s1\/channels$/.test(u)) return reply(200, [GENERAL]);
    if (/\/servers\/s1\/modes$/.test(u)) return reply(200, { active_mode_id: null, can_switch: false, can_edit: false, can_call_back: false, modes: [] });
    if (/\/servers\/[^/]+\/unread$/.test(u)) return reply(200, { channels: [] });
    return reply(200, /ice|features|version|keys|me$|settings|unread/.test(u) ? {} : []);
}));

const { Chat } = await import('../components/Chat');

let root: Root | null = null;
let host: HTMLElement | null = null;
let dialogs: ReturnType<typeof mountAppDialogs>;

beforeEach(() => {
    dialogs = mountAppDialogs();
    h.hoverNone = false;
    h.rows = [
        { id: 'm7', channel_id: 10, user_id: ME + 1, username: 'bob', content: 'the plan https://example.com/x', created_at: '2026-10-01T00:00:00Z' },
        { id: 'm8', channel_id: 10, user_id: ME + 1, username: 'bob', content: 'and another thing', created_at: '2026-10-01T00:00:05Z' },
    ];
});
afterEach(() => {
    act(() => root?.unmount());
    host?.remove();
    root = null; host = null;
    dialogs.unmount();
    vi.restoreAllMocks();
});

const settle = (ms = 30) => act(async () => { await new Promise(r => setTimeout(r, ms)); });
const row = (id: string) => document.getElementById(`msg-${id}`)!;
const button = (id: string, title: string) => row(id).querySelector<HTMLButtonElement>(`.msg-action-btn[title="${title}"]`)!;
const words = (id: string) => row(id).querySelector<HTMLElement>('.message-content')!;
const composer = () => document.querySelector<HTMLTextAreaElement>('textarea.message-textarea');
const replying = () => document.querySelector('.replying-to');

async function mountChat() {
    host = document.createElement('div');
    document.body.appendChild(host);
    root = createRoot(host);
    const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    await act(async () => {
        root!.render(<QueryClientProvider client={queryClient}><MemoryRouter><Chat onLogout={() => {}} /></MemoryRouter></QueryClientProvider>);
    });
    for (let i = 0; i < 80 && !document.querySelector('.msg-action-btn[title="Reply"]'); i++) await settle();
    expect(document.getElementById('msg-m8'), 'the messages are drawn').not.toBeNull();
}

/** One press as Chromium delivers a tap: pointerdown and pointerup on what was under the finger,
 *  then a click hit-tested (after the hover moved) on `clicked`. */
async function tap(pressed: Element, clicked: Element = pressed, at: { x: number; y: number } = { x: 0, y: 0 }) {
    const where = { bubbles: true, cancelable: true, composed: true, clientX: at.x, clientY: at.y };
    await act(async () => {
        pressed.dispatchEvent(new MouseEvent('pointerdown', where));
        pressed.dispatchEvent(new MouseEvent('pointerup', where));
        clicked.dispatchEvent(new MouseEvent('click', { ...where, detail: 1 }));
    });
    await settle();
}

describe('a press on the action bar counts only where it began', () => {
    it('a tap that came down on the words and was clicked on Reply sets no reply (the Android order)', async () => {
        await mountChat();
        await tap(words('m8'), button('m8', 'Reply'));
        expect(replying(), 'no reply from a press that began on the message').toBeNull();
        // CONTROL: the same click from a press that began on Reply.
        await tap(button('m8', 'Reply'));
        expect(replying()?.textContent).toContain('bob');
    });

    it('nor quotes it into the message box', async () => {
        await mountChat();
        await tap(words('m8'), button('m8', 'Quote'));
        expect(composer()!.value, 'nothing quoted').toBe('');
        await tap(button('m8', 'Quote'));
        expect(composer()!.value).toContain('and another thing');
    });

    it('a key (a click with no pointer: detail 0) still presses it', async () => {
        await mountChat();
        await tap(words('m7'));   // the last pointer press was elsewhere
        await act(async () => { button('m8', 'Reply').click(); });
        await settle();
        expect(replying()).not.toBeNull();
    });

    it('a click no pointer made (assistive technology: detail 1, no press let go just before) still presses it', async () => {
        await mountChat();
        await tap(words('m7'));
        const later = performance.now() + 1500;
        vi.spyOn(performance, 'now').mockReturnValue(later);
        await act(async () => { button('m8', 'Reply').dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true, detail: 1 })); });
        await settle();
        expect(replying()).not.toBeNull();
    });

    it('pressBeganIn: a press that began on a picture inside the bar counts, one on another bar does not', () => {
        document.body.innerHTML = '<div class="message-actions" id="a"><button><svg><path/></svg></button></div><div class="message-actions" id="b"><button></button></div>';
        trackPressStarts(document);
        const a = document.getElementById('a')!;
        const press = (sel: string) => {
            document.querySelector(sel)!.dispatchEvent(new MouseEvent('pointerdown', { bubbles: true }));
            document.querySelector(sel)!.dispatchEvent(new MouseEvent('pointerup', { bubbles: true }));
        };
        press('#a path');
        expect(pressBeganIn(a, { detail: 1 })).toBe(true);
        press('#b button');
        expect(pressBeganIn(a, { detail: 1 })).toBe(false);
        // The press still held (no pointerup yet) is this click's too.
        document.querySelector('#b button')!.dispatchEvent(new MouseEvent('pointerdown', { bubbles: true }));
        expect(pressBeganIn(a, { detail: 1 }, performance.now() + 5000)).toBe(false);
        document.querySelector('#b button')!.dispatchEvent(new MouseEvent('pointerup', { bubbles: true }));
        expect(pressBeganIn(a, { detail: 1 }, performance.now() + 1500), 'a click long after the press: no pointer made it').toBe(true);
        expect(pressBeganIn(null, { detail: 0 })).toBe(false);
        document.body.innerHTML = '';
    });
});

describe('where nothing hovers, a tap on the message opens its bar', () => {
    const open = (id: string) => row(id).classList.contains('actions-open');

    it('opens on a tap on the words, closes on a second, and only one is open', async () => {
        h.hoverNone = true;
        await mountChat();
        expect(open('m8')).toBe(false);
        await tap(words('m8'));
        expect(open('m8'), 'a tap opened it').toBe(true);
        await tap(words('m7'));
        expect(open('m7') && !open('m8'), 'another message: that one, alone').toBe(true);
        await tap(words('m7'));
        expect(open('m7'), 'a second tap closed it').toBe(false);
    });

    it('a tap on a link in it opens nothing; a press elsewhere and the list scrolling close it', async () => {
        h.hoverNone = true;
        await mountChat();
        const link = row('m7').querySelector('a');
        expect(link, 'the message has a link').not.toBeNull();
        await tap(link!);
        expect(open('m7')).toBe(false);
        await tap(words('m8'));
        expect(open('m8')).toBe(true);
        await tap(composer()!);
        expect(open('m8'), 'a press on the message box closed it').toBe(false);
        await tap(words('m8'));
        const list = document.querySelector<HTMLElement>('.messages-container')!;
        await act(async () => { list.scrollTop += 10; list.dispatchEvent(new Event('scroll')); });
        expect(open('m8'), 'a nudge of 10 px keeps it').toBe(true);
        await act(async () => { list.scrollTop += 40; list.dispatchEvent(new Event('scroll')); });
        expect(open('m8'), 'scrolling closed it').toBe(false);
    });

    it('a second tap in the same place, as the bar opens under the finger, presses nothing on it; a tap a moment later does', async () => {
        h.hoverNone = true;
        let clock = 10_000;
        vi.spyOn(performance, 'now').mockImplementation(() => clock);
        try {
            await mountChat();
            const thumb = { x: 300, y: 200 };
            const elsewhere = { x: 300 - SAME_PLACE_PX - 10, y: 200 };
            await tap(words('m8'), words('m8'), thumb);
            expect(open('m8')).toBe(true);
            clock += BAR_ARMS_AFTER_MS - 150;   // the thumb nudges the list again, where the bar now is
            await tap(button('m8', 'Reply'), button('m8', 'Reply'), thumb);
            expect(replying(), 'a nudge on a bar that opened under it').toBeNull();
            await tap(button('m8', 'Quote'), button('m8', 'Quote'), elsewhere);
            expect(composer()!.value, 'nor quoted, even a finger-width off').toBe('');
            clock += 600;                        // past the short window, the thumb resting there again
            await tap(button('m8', 'Reply'), button('m8', 'Reply'), thumb);
            expect(replying(), 'a pause and the same place again').toBeNull();
            await tap(button('m8', 'Quote'), button('m8', 'Quote'), elsewhere);
            expect(composer()!.value, 'CONTROL: aimed a finger-width away after a moment: a choice').toContain('and another thing');
            clock = 10_000 + BAR_ARMS_IN_PLACE_MS + 50;
            await tap(button('m8', 'Reply'), button('m8', 'Reply'), thumb);
            expect(replying()?.textContent, 'CONTROL: the same place once the bar has been there a while').toContain('bob');
        } finally {
            // The tracker is the document's, for the whole file: forget this bar's opening.
            noteBarOpened(document, NaN, NaN, -Infinity);
        }
    });

    it('a click in a portal the row renders (a picture viewer, a picker) opens nothing on the row', async () => {
        h.hoverNone = true;
        function Row() {
            const list = useRef<HTMLDivElement>(null);
            const { openId, onMessageClick } = useTouchMessageActions(list);
            return (
                <div ref={list}>
                    <div id="msg-p1" className={`message${openId === 'p1' ? ' actions-open' : ''}`} onClick={(e) => onMessageClick(e, 'p1')}>
                        <p className="message-content">words</p>
                        {createPortal(<div id="lightbox">the viewer's dark band</div>, document.body)}
                    </div>
                </div>
            );
        }
        host = document.createElement('div');
        document.body.appendChild(host);
        root = createRoot(host);
        await act(async () => { root!.render(<Row />); });
        await tap(document.getElementById('lightbox')!);
        expect(row('p1').classList.contains('actions-open'), 'a click in the portal').toBe(false);
        await tap(row('p1').querySelector('.message-content')!);
        expect(row('p1').classList.contains('actions-open'), 'CONTROL: a tap on the words').toBe(true);
    });

    it('CONTROL: with a mouse (hover: hover) a tap opens nothing; the bar is :hover there', async () => {
        await mountChat();
        await tap(words('m8'));
        expect(open('m8')).toBe(false);
    });

    it('opensActionsOnTap: the message surface yes, its controls and pictures no', () => {
        document.body.innerHTML = '<div class="message"><p id="w">words <a id="l">x</a></p><img id="i"><span role="button" id="s"></span><div class="message-reply-ref"><span id="r"></span></div></div>';
        expect(opensActionsOnTap(document.getElementById('w'))).toBe(true);
        for (const id of ['l', 'i', 's', 'r']) expect(opensActionsOnTap(document.getElementById(id)), id).toBe(false);
        expect(opensActionsOnTap(null)).toBe(false);
        document.body.innerHTML = '';
    });
});

/** Every rule of Chat.css with the @media conditions around it. */
function chatCssRules() {
    const css = fs.readFileSync(path.join(path.dirname(fileURLToPath(import.meta.url)), '..', 'components', 'Chat.css'), 'utf8')
        .replace(/\/\*[\s\S]*?\*\//g, '');
    const rules: { selector: string; body: string; media: string[]; at: number }[] = [];
    const stack: string[] = [];
    let i = 0;
    while (i < css.length) {
        const open = css.indexOf('{', i), close = css.indexOf('}', i);
        if (close < 0) break;
        if (open >= 0 && open < close) {
            const head = css.slice(i, open).trim();
            if (head.startsWith('@')) { stack.push(head); i = open + 1; continue; }
            const end = css.indexOf('}', open);
            rules.push({ selector: head.replace(/\s+/g, ' '), body: css.slice(open + 1, end).replace(/\s+/g, ' ').trim(), media: [...stack], at: open });
            i = end + 1;
        } else { stack.pop(); i = close + 1; }
    }
    return rules;
}

describe('Chat.css', () => {
    it('where nothing hovers, :hover shows no bar and an opened message does', () => {
        const rules = chatCssRules();
        const shown = rules.find(r => r.selector === '.message:hover .message-actions' && r.media.length === 0);
        const hidden = rules.find(r => r.selector === '.message:hover .message-actions' && r.media.includes('@media (hover: none)'));
        const opened = rules.find(r => r.selector === '.message.actions-open .message-actions' && r.media.includes('@media (hover: none)'));
        expect(shown?.body, 'the desktop rule').toBe('display: flex;');
        expect(hidden?.body).toBe('display: none;');
        expect(opened?.body).toBe('display: flex;');
        // After the rule it undoes, and the opened one after that (same weight: the later wins).
        expect(shown!.at).toBeLessThan(hidden!.at);
        expect(hidden!.at).toBeLessThan(opened!.at);
    });

    it('a hovered row changes shape only where something hovers (else the hover of a tap moves the open bar under the finger)', () => {
        const rules = chatCssRules();
        const reshaping = rules.filter(r => r.selector.split(',').some(s => /\.message:hover$/.test(s.trim())) && /(^|[\s;])(margin|padding)/.test(r.body));
        expect(reshaping.length, 'the hover stretch is found').toBeGreaterThan(0);
        for (const r of reshaping) expect(r.media, r.selector).toContain('@media (hover: hover)');
        const opened = rules.find(r => r.selector === '.message.actions-open' && r.media.includes('@media (hover: none)'));
        expect(opened?.body, 'the open message is drawn stretched where nothing hovers').toMatch(/margin-right: -1\.25rem/);
    });
});
