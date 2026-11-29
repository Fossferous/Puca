/**
 * What lies over the whole window, and so over the chat's messages
 * (api/conversationReads.ts: a conversation is read only while its messages
 * are what the chat shows, nothing over them; docs/USER_GUIDE.md, *Read on
 * another device*).
 *
 * Chat counts the dialogs it holds the state of itself (its dialogOverChat:
 * Settings, Server Settings, the nickname editor and the rest). Everything
 * else drawn over the whole window says so here while it is up: the picture
 * viewer, a video or a stream or a camera in the app's own fullscreen, the
 * desktop app's own questions, a call's dialogs, a clip's vote, a
 * remote-control prompt or session, and the others
 * tests/chatCoverCoverage.test.ts finds by their stylesheets (a new one that
 * says nothing fails there, naming its file). An element in the browser's
 * own fullscreen covers it too, whoever put it there.
 *
 * Only the app's own window: a sticky note is a window of its own
 * (components/sticky/), and what is drawn in it covers nothing of the chat.
 *
 * Before this (the review of c9d6c389, finding 2), a message arriving behind
 * any of these was marked read here and taken off the account's other
 * devices while it sat out of sight.
 */
import { useLayoutEffect, type RefObject } from 'react';

let holds = 0;
const listeners = new Set<() => void>();

function publish(): void {
    for (const listener of listeners) listener();
}

/** Hold "something is over the whole window" until the returned release
 *  (idempotent). Several may overlap. */
export function coverChat(): () => void {
    holds++;
    publish();
    let released = false;
    return () => {
        if (released) return;
        released = true;
        holds = Math.max(0, holds - 1);
        publish();
    };
}

type FsDocument = Document & { webkitFullscreenElement?: Element | null };

/** The element in the browser's own fullscreen, unless it is the whole page. */
function fullscreenOverChat(): boolean {
    if (typeof document === 'undefined') return false;
    const el = document.fullscreenElement ?? (document as FsDocument).webkitFullscreenElement ?? null;
    return el !== null && el !== document.documentElement && el !== document.body;
}

/** Is anything over the whole window now? */
export function chatCovered(): boolean {
    return holds > 0 || fullscreenOverChat();
}

/** For useSyncExternalStore: told of every hold, release and fullscreen change. */
export function subscribeChatCover(listener: () => void): () => void {
    const first = listeners.size === 0;
    listeners.add(listener);
    if (first && typeof document !== 'undefined') {
        document.addEventListener('fullscreenchange', publish);
        document.addEventListener('webkitfullscreenchange', publish);
    }
    return () => {
        listeners.delete(listener);
        if (listeners.size === 0 && typeof document !== 'undefined') {
            document.removeEventListener('fullscreenchange', publish);
            document.removeEventListener('webkitfullscreenchange', publish);
        }
    };
}

/**
 * While `active`, the caller is drawn over the whole window. `drawnIn`, an
 * element of the layer, when it may be drawn in another window (a sticky
 * note's): there it covers nothing of the chat.
 */
export function useCoversChat(active: boolean, drawnIn?: RefObject<Element | null>): void {
    useLayoutEffect(() => {
        if (!active) return;
        const el = drawnIn?.current;
        if (el && typeof document !== 'undefined' && el.ownerDocument !== document) return;
        return coverChat();
    }, [active, drawnIn]);
}

/** Tests only: nothing held. */
export function resetChatCoverForTest(): void {
    holds = 0;
    publish();
}
