/**
 * What lies over the whole window (components/chatCover.ts): the store Chat's
 * messageListSeen asks, and the holds that are not a component of their own
 * (a camera's in-app fullscreen, the iPhone's system video player). The
 * review of c9d6c389 (finding 2): a message arriving behind any of these was
 * marked read. chatReadRule.test.tsx drives real layers under the real Chat;
 * chatCoverCoverage.test.ts finds every layer by its stylesheet.
 */
import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import { act, useEffect, useRef } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { chatCovered, coverChat, resetChatCoverForTest, subscribeChatCover, useCoversChat } from '../components/chatCover';
import { enterMediaFullscreen, useAppMediaFullscreen } from '../components/mediaFullscreen';

let host: HTMLDivElement;
let root: Root;

beforeEach(() => {
    resetChatCoverForTest();
    host = document.createElement('div');
    document.body.appendChild(host);
    root = createRoot(host);
});
afterEach(() => {
    act(() => root.unmount());
    host.remove();
    delete (document as { fullscreenElement?: unknown }).fullscreenElement;
    resetChatCoverForTest();
    vi.useRealTimers();
});

function fullscreen(el: Element | null) {
    Object.defineProperty(document, 'fullscreenElement', { configurable: true, get: () => el });
    document.dispatchEvent(new Event('fullscreenchange'));
}

describe('the store', () => {
    it('holds overlap, and a release counts once', () => {
        const told = vi.fn();
        const off = subscribeChatCover(told);
        expect(chatCovered()).toBe(false);
        const a = coverChat();
        const b = coverChat();
        expect(chatCovered()).toBe(true);
        a();
        a();
        expect(chatCovered()).toBe(true);
        b();
        expect(chatCovered()).toBe(false);
        expect(told).toHaveBeenCalledTimes(4);
        off();
    });

    it("an element in the browser's own fullscreen covers it, whoever put it there; the whole page does not", () => {
        const told = vi.fn();
        const off = subscribeChatCover(told);
        const tile = document.createElement('div');
        document.body.appendChild(tile);
        fullscreen(tile);
        expect(chatCovered()).toBe(true);
        expect(told).toHaveBeenCalledTimes(1);
        fullscreen(null);
        expect(chatCovered()).toBe(false);
        // CONTROL: the whole page in fullscreen is the chat in fullscreen.
        fullscreen(document.documentElement);
        expect(chatCovered()).toBe(false);
        off();
        // Nobody listening, nothing is listened to.
        fullscreen(tile);
        expect(told).toHaveBeenCalledTimes(3);
        tile.remove();
    });
});

describe('useCoversChat', () => {
    function Layer({ open, inOtherWindow }: { open: boolean; inOtherWindow?: boolean }) {
        const ref = useRef<HTMLDivElement>(null);
        useCoversChat(open, ref);
        // A sticky note is a window of its own: its document is not the app's.
        const other = inOtherWindow ? document.implementation.createHTMLDocument('sticky') : null;
        return <div ref={(el) => {
            ref.current = el && other ? (other.adoptNode(el.cloneNode()) as HTMLDivElement) : el;
        }} />;
    }

    it('covers while open, and not once closed or gone', () => {
        act(() => root.render(<Layer open={false} />));
        expect(chatCovered()).toBe(false);
        act(() => root.render(<Layer open />));
        expect(chatCovered()).toBe(true);
        act(() => root.render(<Layer open={false} />));
        expect(chatCovered()).toBe(false);
        act(() => root.render(<Layer open />));
        act(() => root.render(<></>));
        expect(chatCovered()).toBe(false);
    });

    it("drawn in another window (a sticky note's), it covers nothing of the chat", () => {
        act(() => root.render(<Layer open inOtherWindow />));
        expect(chatCovered()).toBe(false);
    });
});

describe('the media fullscreens', () => {
    it("a camera in the app's own fullscreen covers it until it is left", () => {
        let set: (key: number | null) => void = () => {};
        function Rail() {
            const [, setKey] = useAppMediaFullscreen(() => true);
            useEffect(() => { set = setKey; });
            return null;
        }
        act(() => root.render(<Rail />));
        expect(chatCovered()).toBe(false);
        act(() => set(7));
        expect(chatCovered()).toBe(true);
        act(() => set(null));
        expect(chatCovered()).toBe(false);
    });

    it("the iPhone's system video player covers it from its start to its end", () => {
        const video = document.createElement('video') as HTMLVideoElement & { webkitEnterFullscreen: () => void };
        video.webkitEnterFullscreen = () => { video.dispatchEvent(new Event('webkitbeginfullscreen')); };
        video.play = () => Promise.resolve(); // jsdom plays nothing
        const fallback = vi.fn();
        expect(enterMediaFullscreen(null, video, { fallback })).toBe('video');
        expect(chatCovered()).toBe(true);
        video.dispatchEvent(new Event('webkitendfullscreen'));
        expect(chatCovered()).toBe(false);
        expect(fallback).not.toHaveBeenCalled();
    });

    it('CONTROL: a system player that never begins covers nothing, and falls back', () => {
        vi.useFakeTimers();
        const video = document.createElement('video') as HTMLVideoElement & { webkitEnterFullscreen: () => void };
        video.webkitEnterFullscreen = () => {};
        const fallback = vi.fn();
        enterMediaFullscreen(null, video, { fallback, beginTimeoutMs: 100 });
        expect(chatCovered()).toBe(false);
        vi.advanceTimersByTime(150);
        expect(fallback).toHaveBeenCalledTimes(1);
        expect(chatCovered()).toBe(false);
    });
});
