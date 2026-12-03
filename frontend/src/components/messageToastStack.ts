/**
 * The in-app message shade's stack, as data: where a new card goes, and the
 * one exception to "one card per message" — coming BACK to the app.
 *
 * The owner's report (2026-12-03): "when reopening the mobile app and
 * sometimes sent multiple messages the screen will be filled with popups
 * saying they sent a message". Measured on the real Android APK
 * (e2e/android-reopen-toasts-live.mjs): what a friend sent while the phone was
 * away reaches the page only AFTER the page is visible again whenever the
 * network held it meanwhile (Doze, a carrier NAT, TCP's retransmit backoff),
 * and then all at once: nine frames inside 60 ms, each a card, four on screen
 * at once, "<name> sent a message" four times over — for messages Android's
 * own notifications had already announced while the phone was away. A card
 * per message is right for a conversation going on in front of you, and
 * wrong for a pile of them landing as you come back.
 *
 * So for RETURN_SETTLE_MS after the app comes back (the page turning visible
 * after it was hidden, a frozen page resuming, frames painting again after a
 * gap), a message card that names its conversation joins the card that
 * conversation already has from this return, and that card says how many
 * there are ("3 new messages") and starts its lifetime over. Each
 * conversation still gets its first card as it always did; a card from before
 * the phone went away is never joined; past the window every message is a
 * card of its own again, under the same cap.
 */

/** How long after coming back a conversation's messages share one card. The
 *  network's flush can trail the return by seconds (TCP's retransmit backoff
 *  once the radio is back); 6 s late was measured, so a margin past it. */
export const RETURN_SETTLE_MS = 10_000;

export interface ConversationToast {
    /** One conversation: a DM, or a channel (api/notifyGroups.ts' keys). */
    key: string;
    /** What the card says once it stands for `count` (>= 2) messages. */
    summary: (count: number) => { title: string; body?: string };
}

export interface StackItem {
    id: number;
    title: string;
    body?: string;
    onClick?: () => void;
    /** Set on a card pushed while settling after a return; only such a card
     *  is joined, never one that was already up from before. */
    joinKey?: string;
    count: number;
}

export interface StackInput {
    title: string;
    body?: string;
    onClick?: () => void;
    conversation?: ConversationToast;
}

/**
 * Where `input` goes. Returns the new stack and the id whose lifetime is to be
 * (re)started: a new card's, or the joined card's.
 */
export function placeToast(
    items: readonly StackItem[],
    input: StackInput,
    opts: { settling: boolean; nextId: () => number; maxStack: number },
): { items: StackItem[]; armId: number } {
    const conv = opts.settling ? input.conversation : undefined;
    if (conv) {
        const at = items.findIndex(i => i.joinKey === conv.key);
        if (at >= 0) {
            const count = items[at].count + 1;
            const said = conv.summary(count);
            const joined: StackItem = {
                ...items[at],
                title: said.title,
                body: said.body,
                onClick: input.onClick ?? items[at].onClick,
                count,
            };
            const next = items.slice();
            next[at] = joined;
            return { items: next, armId: joined.id };
        }
    }
    const id = opts.nextId();
    const item: StackItem = {
        id,
        title: input.title,
        body: input.body,
        onClick: input.onClick,
        joinKey: conv?.key,
        count: 1,
    };
    return { items: [...items.slice(-(opts.maxStack - 1)), item], armId: id };
}

// --- the return moment ------------------------------------------------------

let returnedAt = Number.NEGATIVE_INFINITY;
let wasHidden = false;
/** Conversations that have had a message since the last return. */
const sinceReturn = new Set<string>();

/** The app came back to the front at `now` (ms). */
export function noteAppReturned(now: number): void {
    returnedAt = now;
    sinceReturn.clear();
}

/**
 * Is this the first message of `key` since the app came back (or is the app
 * not settling after a return at all)? Chat plays the message blip only for
 * these: the pile that lands on a return is one blip per conversation, as it
 * is one card, not nine blips on top of each other.
 */
export function firstSinceReturn(key: string, now: number): boolean {
    if (!settlingAfterReturn(now)) return true;
    if (sinceReturn.has(key)) return false;
    sinceReturn.add(key);
    return true;
}

/** Within RETURN_SETTLE_MS of the last return? */
export function settlingAfterReturn(now: number): boolean {
    return now >= returnedAt && now - returnedAt < RETURN_SETTLE_MS;
}

/** Tests only. */
export function resetReturnForTests(): void {
    returnedAt = Number.NEGATIVE_INFINITY;
    wasHidden = false;
    sinceReturn.clear();
}

/**
 * Listen for the app coming back: `visibilitychange` to visible after hidden,
 * `resume` after a freeze, and `onPaintResumed` (frames painting again after a
 * gap: the signal that survives a long lock when `visibilitychange` never
 * arrives; api/pagePainting.ts). Returns the unsubscribe.
 */
export function watchAppReturns(onPaintResumed?: (fn: () => void) => () => void): () => void {
    if (typeof document === 'undefined') return () => {};
    wasHidden = document.visibilityState === 'hidden';
    const onVisibility = () => {
        if (document.visibilityState === 'hidden') {
            wasHidden = true;
        } else if (wasHidden) {
            wasHidden = false;
            noteAppReturned(Date.now());
        }
    };
    const onResume = () => noteAppReturned(Date.now());
    document.addEventListener('visibilitychange', onVisibility);
    document.addEventListener('resume', onResume);
    const offPaint = onPaintResumed?.(onResume) ?? (() => {});
    return () => {
        document.removeEventListener('visibilitychange', onVisibility);
        document.removeEventListener('resume', onResume);
        offPaint();
    };
}
