/**
 * In-app message "shade": a stack of transient cards for messages arriving
 * while the window IS focused but the conversation is not on screen. The
 * complement of the OS notification, which fires only when the window is NOT
 * focused (desktopNotify's hasFocus gate) — the two never double up.
 *
 * A separate component from Toast: that one is a single slot keyed by seq
 * (a burst overwrites), takes only a string, and exists for copy-image
 * failures. Messages need a stack, a click target, and an optional body (DMs
 * only — channel notifications are content-free by design, E2EE).
 *
 * One card per message, except for a pile landing as the app comes back: then
 * a conversation's messages share one card that counts them
 * (messageToastStack.ts, the owner's "screen filled with popups" report).
 *
 * Portaled for the same reason Toast is: `overflow: hidden` containers and
 * the mobile sidebar's transform trap `position: fixed` children.
 */
import { useEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { setMessageToastSink } from './messageToastBus';
import { currentReturn, placeToast, settlingAfterReturn, watchAppReturns, type StackItem } from './messageToastStack';
import { onPaintResumed } from '../api/pagePainting';
import { CloseIcon } from './Icons';
import './Toast.css';

let seq = 0;

const TOAST_LIFETIME_MS = 6_000;
const MAX_STACK = 4;

export function MessageToasts() {
    const [items, setItems] = useState<StackItem[]>([]);
    // The stack as last placed, read synchronously by the sink: two pushes in
    // one tick (a burst) must each see the other, which a functional update's
    // deferred callback would not let the timer bookkeeping below do.
    const itemsRef = useRef<StackItem[]>([]);
    const timers = useRef(new Map<number, ReturnType<typeof setTimeout>>());

    useEffect(() => {
        const live = timers.current;
        const set = (next: StackItem[]) => {
            itemsRef.current = next;
            setItems(next);
            // A card pushed off the top of the stack takes its timer with it.
            for (const [id, t] of live) {
                if (!next.some(i => i.id === id)) { clearTimeout(t); live.delete(id); }
            }
        };
        const stopWatching = watchAppReturns(onPaintResumed);
        setMessageToastSink((t) => {
            const now = Date.now();
            const placed = placeToast(itemsRef.current, t, {
                now,
                settling: settlingAfterReturn(now),
                ret: currentReturn(),
                nextId: () => ++seq,
                maxStack: MAX_STACK,
            });
            set(placed.items);
            // Timer armed at push, not at render: the stack re-renders as
            // siblings come and go and must not reset lifetimes (see Toast's
            // dismissRef note for the failure mode this avoids). A card that
            // a pile landing on a return joined starts over.
            const id = placed.armId;
            clearTimeout(live.get(id));
            live.set(id, setTimeout(() => {
                live.delete(id);
                set(itemsRef.current.filter(i => i.id !== id));
            }, TOAST_LIFETIME_MS));
        });
        return () => {
            setMessageToastSink(null);
            stopWatching();
            for (const t of live.values()) clearTimeout(t);
            live.clear();
        };
    }, []);

    const drop = (id: number) => {
        clearTimeout(timers.current.get(id));
        timers.current.delete(id);
        itemsRef.current = itemsRef.current.filter(i => i.id !== id);
        setItems(itemsRef.current);
    };

    if (items.length === 0) return null;
    return createPortal(
        <div className="message-toasts">
            {items.map(i => (
                <div
                    key={i.id}
                    className="message-toast"
                    role="status"
                    aria-live="polite"
                    onClick={() => { i.onClick?.(); drop(i.id); }}
                >
                    <div className="message-toast-text">
                        <span className="message-toast-title">{i.title}</span>
                        {i.body && <span className="message-toast-body">{i.body}</span>}
                    </div>
                    <button
                        className="app-toast-close"
                        aria-label="Dismiss"
                        onClick={(e) => { e.stopPropagation(); drop(i.id); }}
                    >
                        <CloseIcon />
                    </button>
                </div>
            ))}
        </div>,
        document.body,
    );
}
