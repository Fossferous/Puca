/**
 * A message's action bar (React, Reply, Quote, Forward, …: Chat.tsx's MessageToolbar) on a
 * touchscreen. The owner's report (2026-11-30): "sometimes when scrolling down it will quote the
 * message that was scrolled on and select it as a reply - perhaps when the small popup ui pops up".
 *
 * Measured on the real debug APK on a headless Android 16 emulator, real touches through adb
 * (e2e/android-reply-scroll-live.mjs): the bar was shown by `.message:hover`, and on Android a tap
 * gives the element under the finger a :hover that sticks. Chromium handles a tap in this order:
 * touchstart and pointerdown on what is under the finger (the message's words), then the hover
 * moves there, which SHOWED the bar, and only then mousedown and click are hit-tested, at the same
 * point, which was now the bar. So one tap near a message's top right (where a right thumb rests
 * between scrolls, and where the bar sits on a phone) both drew the bar and pressed whatever was
 * under the finger: Reply (the banner), or Quote (the words in the box and the keyboard up),
 * after a flick or not. The hover also follows the
 * list as it scrolls under a finger that has lifted, so a bar kept popping up under the thumb's
 * last place while the list moved, ready for the next touch.
 *
 * So, where nothing hovers (`(hover: none)`, Chat.css), :hover shows no bar; a tap on a message's
 * own words opens it as a deliberate step (`useTouchMessageActions`), and it closes when the list
 * scrolls or another place is pressed. A hovered row no longer changes shape there either (Chat.css
 * stretched it 1.25rem each side on :hover, moving the bar sideways when a tap's hover came or
 * went: measured on the same APK, a tap aimed at an open bar's Quote came down on Quote and was
 * clicked on Reply); the open row is the one drawn stretched. A bar a tap opened takes no press
 * for BAR_ARMS_AFTER_MS, nor where that tap was for BAR_ARMS_IN_PLACE_MS: it opens where the
 * finger is, and the next nudge lands on it. And on every
 * pointer, a press on a bar's button counts only if the press BEGAN on that bar (`pressBeganIn`),
 * so no tap can press a button it was not on when the finger came down, whatever shows the bar.
 *
 * iPhone and iPad: Safari fires no `contextmenu` on a long press (longPressMenu.ts), so the bar is
 * how a message is replied to or quoted there; a tap still opens it. A desktop (a mouse, `hover:
 * hover`) keeps the bar on hover as before.
 */
import { useCallback, useEffect, useState, type RefObject } from 'react';
import type React from 'react';

/** Where the bar is opened by a tap and not by :hover. Chat.css uses the same query. */
export const TAP_OPENS_ACTIONS_MEDIA = '(hover: none)';

export function tapOpensActions(win: Pick<Window, 'matchMedia'> | undefined = typeof window === 'undefined' ? undefined : window): boolean {
    return !!win?.matchMedia?.(TAP_OPENS_ACTIONS_MEDIA).matches;
}

/**
 * What a tap means something else on: a link, a button, a picture (the viewer), a video, a
 * spoiler, the reply reference (jumps to the message), a task's tick, a reaction, the bar itself.
 */
const HAS_ITS_OWN_TAP = [
    'a', 'button', 'input', 'textarea', 'select', 'label', 'summary', 'video', 'audio', 'img',
    '[role="button"]', '[role="link"]', '[role="checkbox"]', '[contenteditable="true"]', '[contenteditable=""]',
    '.message-actions', '.message-reply-ref', '.task-checkbox', '.message-reactions',
].join(', ');

/** Does a tap on this target open its message's bar? Only one on the message's own surface. */
export function opensActionsOnTap(target: EventTarget | null): boolean {
    if (!target || typeof (target as Element).closest !== 'function') return false;
    return (target as Element).closest(HAS_ITS_OWN_TAP) === null;
}

// ── a press must begin where it is taken ──────────────────────────────────────────────────────

interface LastPress {
    began: EventTarget | null; beganAt: number; beganX: number; beganY: number; endedAt: number;
    barOpenedAt: number; barOpenedX: number; barOpenedY: number;
}
const lastPress = new WeakMap<Document, LastPress>();

/** A click this soon after a pointer let go is that pointer's click (Chromium sends it at once). */
export const CLICK_FOLLOWS_RELEASE_MS = 1000;

/**
 * A press on a bar a tap has just opened, beginning sooner than this after it opened, presses
 * nothing: the bar opens where the finger is, and a second nudge of the list in the same place
 * is not a choice of what is on a bar the finger never saw.
 */
export const BAR_ARMS_AFTER_MS = 500;

/**
 * Longer where the tap that opened it was: a thumb resting between nudges comes down there again
 * after a pause. A press there counts once the bar has been showing this long.
 */
export const BAR_ARMS_IN_PLACE_MS = 1500;
/** "There": within this many CSS px of the tap that opened it, about a fingertip. */
export const SAME_PLACE_PX = 24;

/**
 * Remembers where each pointer press began and when it let go, once per document (capture: before
 * any handler sees the press).
 */
export function trackPressStarts(doc: Document): void {
    if (lastPress.has(doc)) return;
    const last: LastPress = {
        began: null, beganAt: -Infinity, beganX: NaN, beganY: NaN, endedAt: -Infinity,
        barOpenedAt: -Infinity, barOpenedX: NaN, barOpenedY: NaN,
    };
    lastPress.set(doc, last);
    doc.addEventListener('pointerdown', (e) => {
        last.began = e.target;
        last.beganAt = performance.now();
        last.beganX = e.clientX;
        last.beganY = e.clientY;
        last.endedAt = Infinity;
    }, true);
    doc.addEventListener('pointerup', () => { last.endedAt = performance.now(); }, true);
    doc.addEventListener('pointercancel', () => { last.endedAt = performance.now(); }, true);
}

/** A tap at (x, y) opened a message's bar just now (useTouchMessageActions). */
export function noteBarOpened(doc: Document, x: number, y: number, at = performance.now()): void {
    const last = lastPress.get(doc);
    if (!last) return;
    last.barOpenedAt = at;
    last.barOpenedX = x;
    last.barOpenedY = y;
}

/**
 * May this click press a control inside `bar`? A pointer's click only when its press began inside
 * the bar, not within BAR_ARMS_AFTER_MS of a tap opening a bar, and not within BAR_ARMS_IN_PLACE_MS
 * where that tap was. A click no pointer made presses as it always did: a key's (Enter, Space:
 * detail 0), and one assistive technology sends with no pointer moving (no pointer let go just
 * before it).
 */
export function pressBeganIn(bar: Element | null, click: Pick<MouseEvent, 'detail'>, now = performance.now()): boolean {
    if (!bar) return false;
    if (click.detail === 0) return true;
    const last = lastPress.get(bar.ownerDocument);
    if (!last || now - last.endedAt > CLICK_FOLLOWS_RELEASE_MS) return true;
    const since = last.beganAt - last.barOpenedAt;
    if (since < BAR_ARMS_AFTER_MS) return false;
    const inPlace = Math.hypot(last.beganX - last.barOpenedX, last.beganY - last.barOpenedY) < SAME_PLACE_PX;
    if (inPlace && since < BAR_ARMS_IN_PLACE_MS) return false;
    return last.began instanceof Node && bar.contains(last.began);
}

// ── the bar opened by a tap ───────────────────────────────────────────────────────────────────

/** How far the list may move before an open bar closes (a nudge of the page is not a scroll). */
export const SCROLL_CLOSES_PX = 24;

/**
 * Which message's bar a tap opened, where a tap opens it (`tapOpensActions`). `onMessageClick` goes
 * on each message row; the row with `openId` gets the class `actions-open`. A tap on the open
 * message closes it; a press anywhere else, or the list scrolling, closes it too.
 */
export function useTouchMessageActions(listRef: RefObject<HTMLElement | null>): {
    openId: string | null;
    onMessageClick: (e: React.MouseEvent, id: string) => void;
} {
    const [openId, setOpenId] = useState<string | null>(null);

    const onMessageClick = useCallback((e: React.MouseEvent, id: string) => {
        if (!tapOpensActions()) return;
        // A click inside something the row renders into a portal (the picture viewer, a picker)
        // bubbles here through React, not through the page: not a tap on this message.
        if (!(e.target instanceof Node) || !e.currentTarget.contains(e.target)) return;
        if (!opensActionsOnTap(e.target)) return;
        // Noted on a close too, which arms nothing: the bar is gone.
        noteBarOpened(document, e.clientX, e.clientY);
        setOpenId(cur => (cur === id ? null : id));
    }, []);

    useEffect(() => {
        if (openId === null) return;
        const list = listRef.current;
        const from = list?.scrollTop ?? 0;
        const onScroll = () => {
            if (list && Math.abs(list.scrollTop - from) > SCROLL_CLOSES_PX) setOpenId(null);
        };
        const onPress = (e: PointerEvent) => {
            const t = e.target;
            if (!(t instanceof Element)) { setOpenId(null); return; }
            // Its own row (the click that follows decides), and the bar's emoji picker, portaled
            // out of the row, keep it open.
            if (document.getElementById(`msg-${openId}`)?.contains(t) || t.closest('.toolbar-react-picker')) return;
            setOpenId(null);
        };
        list?.addEventListener('scroll', onScroll, { passive: true });
        document.addEventListener('pointerdown', onPress, true);
        return () => {
            list?.removeEventListener('scroll', onScroll);
            document.removeEventListener('pointerdown', onPress, true);
        };
    }, [openId, listRef]);

    return { openId, onMessageClick };
}
