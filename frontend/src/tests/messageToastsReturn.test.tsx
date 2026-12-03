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
 * message, and so is one after the settle window.
 */
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { MessageToasts } from '../components/MessageToasts';
import { pushMessageToast, type MessageToastInput } from '../components/messageToastBus';
import {
    RETURN_SETTLE_MS, firstSinceReturn, placeToast, resetReturnForTests, settlingAfterReturn, type StackItem,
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

    it('CONTROL: past the settle window, every message is a card of its own again', () => {
        mount();
        goAwayAndBack();
        act(() => { vi.advanceTimersByTime(RETURN_SETTLE_MS); });
        act(() => { for (let i = 1; i <= 3; i++) pushMessageToast(dm(i)); });
        expect(cards().map(c => c.body)).toEqual(['away dm 1', 'away dm 2', 'away dm 3']);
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
        act(() => { vi.advanceTimersByTime(5000); });
        act(() => { pushMessageToast(dm(2)); });
        act(() => { vi.advanceTimersByTime(5000); });
        expect(cards()).toEqual([{ title: 'alex', body: '2 new messages' }]);
        act(() => { vi.advanceTimersByTime(1000); });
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
    const opts = (settling: boolean) => {
        let n = 100;
        return { settling, nextId: () => ++n, maxStack: 4 };
    };
    it('joins only a card of the same conversation pushed while settling, and re-arms that card', () => {
        const before: StackItem[] = [{ id: 1, title: 'alex', body: 'x', joinKey: 'dm:c1', count: 1 }];
        const placed = placeToast(before, dm(2), opts(true));
        expect(placed.armId).toBe(1);
        expect(placed.items).toEqual([{ id: 1, title: 'alex', body: '2 new messages', joinKey: 'dm:c1', count: 2, onClick: undefined }]);
        // Not settling: a new card, which nothing will join.
        const apart = placeToast(before, dm(2), opts(false));
        expect(apart.items.map(i => i.id)).toEqual([1, 101]);
        expect(apart.items[1].joinKey).toBeUndefined();
    });
});

describe('the blip on a return', () => {
    it('plays once per conversation for what lands as the app comes back', () => {
        mount();
        expect([firstSinceReturn('dm:c1', Date.now()), firstSinceReturn('dm:c1', Date.now())]).toEqual([true, true]);
        goAwayAndBack();
        const now = Date.now();
        expect([firstSinceReturn('dm:c1', now), firstSinceReturn('dm:c1', now), firstSinceReturn('ch:s1:7', now)])
            .toEqual([true, false, true]);
        act(() => { vi.advanceTimersByTime(RETURN_SETTLE_MS); });
        expect(firstSinceReturn('dm:c1', Date.now())).toBe(true);
    });
});
