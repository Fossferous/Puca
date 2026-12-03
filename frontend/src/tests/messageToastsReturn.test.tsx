/**
 * What lands as the app comes back is one card per conversation, not a card
 * per message (components/messageToastStack.ts; the owner's report of
 * 2026-12-03: "when reopening the mobile app and sometimes sent multiple
 * messages the screen will be filled with popups saying they sent a message").
 *
 * Measured on the real Android APK (e2e/android-reopen-toasts-live.mjs): five
 * DMs and four channel messages sent while the phone was away reached the page
 * 1.5 s after it was visible again, inside 60 ms, and the shade drew nine
 * cards, four on screen at once. These tests mount the real MessageToasts,
 * turn the page hidden and visible the way the WebView does, and push that
 * burst through the real bus. The controls: the same burst with no return in
 * front of it (a conversation going on in front of you) is still a card per
 * message, and so is a conversation going on live right after the return
 * (messages seconds apart), and so is anything after the settle window.
 */
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { MessageToasts } from '../components/MessageToasts';
import { pushMessageToast, type MessageToastInput } from '../components/messageToastBus';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import {
    BURST_GAP_MS, RETURN_SETTLE_MS, joinsReturnPile, placeToast, resetReturnForTests, settlingAfterReturn, watchAppReturns, type StackItem,
} from '../components/messageToastStack';

let root: Root | null = null;
let host: HTMLDivElement | null = null;
let visibility: DocumentVisibilityState = 'visible';

beforeEach(() => {
    vi.useFakeTimers();
    resetReturnForTests();
    visibility = 'visible';
    Object.defineProperty(document, 'visibilityState', { configurable: true, get: () => visibility });
});
afterEach(() => {
    act(() => { root?.unmount(); });
    host?.remove();
    root = null;
    host = null;
    vi.useRealTimers();
    resetReturnForTests();
});

function mount() {
    host = document.createElement('div');
    document.body.appendChild(host);
    root = createRoot(host);
    act(() => { root!.render(<MessageToasts />); });
}
function setVisibility(v: DocumentVisibilityState) {
    visibility = v;
    act(() => { document.dispatchEvent(new Event('visibilitychange')); });
}
/** Away, then back: what Android's Home and the app's icon do to the page. */
function goAwayAndBack(awayMs = 25_000) {
    setVisibility('hidden');
    act(() => { vi.advanceTimersByTime(awayMs); });
    setVisibility('visible');
}
const cards = () => [...document.querySelectorAll('.message-toast')].map(el => ({
    title: el.querySelector('.message-toast-title')?.textContent ?? '',
    body: el.querySelector('.message-toast-body')?.textContent ?? '',
}));

// As Chat pushes them (components/Chat.tsx, the DM and channel handlers).
const dm = (i: number): MessageToastInput => ({
    title: 'alex',
    body: `away dm ${i}`,
    conversation: { key: 'dm:c1', summary: n => ({ title: 'alex', body: `${n} new messages` }) },
});
const talk = (): MessageToastInput => ({
    title: 'alex sent a message',
    onClick: () => {},
    conversation: { key: 'ch:s1:7', summary: n => ({ title: `${n} new messages`, body: '#talk · Away' }) },
});
function burst() {
    act(() => {
        for (let i = 1; i <= 5; i++) pushMessageToast(dm(i));
        for (let i = 1; i <= 4; i++) pushMessageToast(talk());
    });
}

describe('the message shade when the app comes back', () => {
    it('a burst landing as the app comes back is one card per conversation, counting', () => {
        mount();
        goAwayAndBack();
        act(() => { vi.advanceTimersByTime(1500); });   // the network hands it over
        burst();
        expect(cards()).toEqual([
            { title: 'alex', body: '5 new messages' },
            { title: '4 new messages', body: '#talk · Away' },
        ]);
    });

    it('CONTROL: the same burst with no return in front of it is a card per message, four at most', () => {
        mount();
        burst();
        expect(cards()).toEqual([
            { title: 'alex sent a message', body: '' },
            { title: 'alex sent a message', body: '' },
            { title: 'alex sent a message', body: '' },
            { title: 'alex sent a message', body: '' },
        ]);
    });

    it('a conversation\'s first message after a return is its usual card', () => {
        mount();
        goAwayAndBack();
        act(() => { pushMessageToast(dm(1)); });
        expect(cards()).toEqual([{ title: 'alex', body: 'away dm 1' }]);
    });

    it('a flush that trails the return by 6 s (measured) still joins', () => {
        mount();
        goAwayAndBack();
        act(() => { vi.advanceTimersByTime(6000); });
        burst();
        expect(cards()).toHaveLength(2);
    });

    it('so does one 20 s late (TCP backoff; the page keeps the socket up to its next 30 s heartbeat)', () => {
        mount();
        goAwayAndBack();
        act(() => { vi.advanceTimersByTime(20_000); });
        burst();
        expect(cards()).toHaveLength(2);
    });

    it('CONTROL: past the settle window, every message is a card of its own again', () => {
        mount();
        goAwayAndBack();
        act(() => { vi.advanceTimersByTime(RETURN_SETTLE_MS); });
        act(() => { for (let i = 1; i <= 3; i++) pushMessageToast(dm(i)); });
        expect(cards().map(c => c.body)).toEqual(['away dm 1', 'away dm 2', 'away dm 3']);
    });

    it('CONTROL: a conversation going on live right after the return (seconds apart) is a card per message', () => {
        mount();
        goAwayAndBack();
        act(() => { pushMessageToast(dm(1)); });
        act(() => { vi.advanceTimersByTime(3000); });
        act(() => { pushMessageToast(dm(2)); });
        expect(cards().map(c => c.body)).toEqual(['away dm 1', 'away dm 2']);
    });

    it('a card that was up before the phone went away is never joined', () => {
        mount();
        act(() => { pushMessageToast(dm(0)); });
        setVisibility('hidden');
        act(() => { vi.advanceTimersByTime(2000); });
        setVisibility('visible');
        act(() => { pushMessageToast(dm(1)); pushMessageToast(dm(2)); });
        expect(cards()).toEqual([
            { title: 'alex', body: 'away dm 0' },
            { title: 'alex', body: '2 new messages' },
        ]);
    });

    it('a joined card starts its lifetime over, then goes', () => {
        mount();
        goAwayAndBack();
        act(() => { pushMessageToast(dm(1)); });
        act(() => { vi.advanceTimersByTime(1000); });
        act(() => { pushMessageToast(dm(2)); });
        // Past the first card's own 6 s: it stays, the join re-armed it.
        act(() => { vi.advanceTimersByTime(5500); });
        expect(cards()).toEqual([{ title: 'alex', body: '2 new messages' }]);
        act(() => { vi.advanceTimersByTime(600); });
        expect(cards()).toEqual([]);
    });

    it('a toast that names no conversation (a refusal, an undo) is never joined', () => {
        mount();
        goAwayAndBack();
        act(() => {
            pushMessageToast({ title: 'Message hidden for you' });
            pushMessageToast({ title: 'Message hidden for you' });
        });
        expect(cards()).toHaveLength(2);
    });

    it('a frozen page resuming is a return too', () => {
        mount();
        act(() => { document.dispatchEvent(new Event('resume')); });
        expect(settlingAfterReturn(Date.now())).toBe(true);
        act(() => { pushMessageToast(dm(1)); pushMessageToast(dm(2)); });
        expect(cards()).toEqual([{ title: 'alex', body: '2 new messages' }]);
    });

    it('CONTROL: visible to visible (no time away) is no return', () => {
        mount();
        setVisibility('visible');
        expect(settlingAfterReturn(Date.now())).toBe(false);
    });
});

describe('placeToast', () => {
    const opts = (settling: boolean, ret = 1, now = 1000) => {
        let n = 100;
        return { now, settling, ret, nextId: () => ++n, maxStack: 4 };
    };
    const card: StackItem = { id: 1, title: 'alex', body: 'x', join: { key: 'dm:c1', ret: 1, lastAt: 900 }, count: 1 };
    it('joins a card of the same conversation, the same return, within the burst gap, and re-arms that card', () => {
        const placed = placeToast([card], dm(2), opts(true));
        expect(placed.armId).toBe(1);
        expect(placed.items).toEqual([{ id: 1, title: 'alex', body: '2 new messages', join: { key: 'dm:c1', ret: 1, lastAt: 1000 }, count: 2, onClick: undefined }]);
    });
    it('a joined card moves to the newest end, so it is not the next to make way', () => {
        const other: StackItem = { id: 2, title: 'bo', body: 'y', count: 1 };
        const placed = placeToast([card, other], dm(2), opts(true));
        expect(placed.items.map(i => i.id)).toEqual([2, 1]);
    });
    it('never joins a card of an earlier return', () => {
        const placed = placeToast([card], dm(2), opts(true, 2));
        expect(placed.items.map(i => i.id)).toEqual([1, 101]);
    });
    it('never joins past the burst gap', () => {
        const placed = placeToast([card], dm(2), opts(true, 1, 900 + BURST_GAP_MS));
        expect(placed.items.map(i => i.id)).toEqual([1, 101]);
    });
    it('not settling: a new card that nothing will join', () => {
        const apart = placeToast([card], dm(2), opts(false));
        expect(apart.items.map(i => i.id)).toEqual([1, 101]);
        expect(apart.items[1].join).toBeUndefined();
    });
});

describe('the blip on a return', () => {
    it('plays once per conversation for a pile landing as the app comes back', () => {
        mount();
        expect([joinsReturnPile('dm:c1', Date.now()), joinsReturnPile('dm:c1', Date.now())]).toEqual([false, false]);
        goAwayAndBack();
        const now = Date.now();
        expect([joinsReturnPile('dm:c1', now), joinsReturnPile('dm:c1', now), joinsReturnPile('ch:s1:7', now)])
            .toEqual([false, true, false]);
        // Seconds apart: a conversation going on live, every message blips.
        act(() => { vi.advanceTimersByTime(3000); });
        expect(joinsReturnPile('dm:c1', Date.now())).toBe(false);
        act(() => { vi.advanceTimersByTime(RETURN_SETTLE_MS); });
        expect([joinsReturnPile('dm:c1', Date.now()), joinsReturnPile('dm:c1', Date.now())]).toEqual([false, false]);
    });

    it('a second signal of the same return a moment later (resume, the paint probe) does not start the pile over', () => {
        mount();
        goAwayAndBack();
        act(() => { vi.advanceTimersByTime(300); });
        expect(joinsReturnPile('dm:c1', Date.now())).toBe(false);
        // pagePainting's first frame after the gap, ~1 s after visibilitychange.
        act(() => { vi.advanceTimersByTime(500); document.dispatchEvent(new Event('resume')); });
        act(() => { vi.advanceTimersByTime(200); });
        expect(joinsReturnPile('dm:c1', Date.now())).toBe(true);
    });
});

describe('watchAppReturns', () => {
    it('frames painting again after a gap is a return (the signal that survives a long lock)', () => {
        let paintResumed: (() => void) | null = null;
        const stop = watchAppReturns((fn) => { paintResumed = fn; return () => { paintResumed = null; }; });
        expect(settlingAfterReturn(Date.now())).toBe(false);
        act(() => { paintResumed?.(); });
        expect(settlingAfterReturn(Date.now())).toBe(true);
        stop();
        expect(paintResumed).toBeNull();
    });
    it('MessageToasts hands it the paint probe', () => {
        const src = readFileSync(path.join(__dirname, '..', 'components', 'MessageToasts.tsx'), 'utf8');
        expect(src).toMatch(/watchAppReturns\(onPaintResumed\)/);
        expect(src).toMatch(/import \{ onPaintResumed \} from '..\/api\/pagePainting'/);
    });
});

describe("Chat's wiring", () => {
    // Chat is too big to mount here; what it must hand the shade is pinned at
    // the source, so dropping it from either message path fails a gate.
    const chat = readFileSync(path.join(__dirname, '..', 'components', 'Chat.tsx'), 'utf8');
    it('both message paths name their conversation and gate the blip on the pile', () => {
        const dmPath = chat.slice(chat.indexOf('const handleDirectMessage'), chat.indexOf("wsClient.on('DirectMessage'"));
        const chPath = chat.slice(chat.indexOf('const handleMessageNotification'), chat.indexOf("wsClient.on('MessageNotification'"));
        for (const [name, src] of [['DirectMessage', dmPath], ['MessageNotification', chPath]] as const) {
            expect(src.length, name).toBeGreaterThan(500);
            expect(src, name).toMatch(/joinsReturnPile\(conversationKey, Date\.now\(\)\)/);
            expect(src, name).toMatch(/&& !inReturnPile\) playMessageSound\(\)/);
            const pushes = src.match(/pushMessageToast\(\{[\s\S]*?\}\)\)?/g) ?? [];
            expect(pushes.length, name).toBeGreaterThan(0);
            for (const push of pushes) expect(push, name).toMatch(/conversation/);
        }
    });
});
