/**
 * The in-app message shade's stack, as data: where a new card goes, and the
 * one exception to "one card per message" — a pile of messages landing as the
 * app comes BACK.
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
 * So, within RETURN_SETTLE_MS of the app coming back (the page turning
 * visible after it was hidden, a frozen page resuming, frames painting again
 * after a gap), a message that lands within BURST_GAP_MS of the previous one
 * of the SAME conversation joins that conversation's card from this return,
 * which then says how many there are ("3 new messages") and starts its
 * lifetime over. Both conditions, because neither alone is the pile: a
 * conversation going on live right after you came back (messages seconds
 * apart, as people type) keeps a card per message, and so does a burst while
 * you are using the app. The price: two messages of one conversation under
 * 1.5 s apart within 30 s of a return (a tab switch, an unlock, a file
 * picker closing) share a card too, as a pile would. Each conversation still gets its first card as it
 * always did, a card from before the latest return is never joined, and past
 * the window everything is a card of its own again, under the same cap.
 */

/** How long after coming back a pile may still land. The page keeps a socket
 *  the network held for up to its next heartbeat tick, 30 s, before it gives
 *  it up (api/websocket.ts), and TCP's backoff can hand over what it held any
 *  time in that span; the burst rule keeps the length cheap. */
export const RETURN_SETTLE_MS = 30_000;

/** A pile lands at once: nine frames inside 60 ms were measured. People
 *  typing are seconds apart. */
export const BURST_GAP_MS = 1_500;

/** Signals of one return arrive together (visibilitychange, `resume`, then
 *  the paint probe's first frame up to ~1 s later): one return, not three. */
const SAME_RETURN_MS = 2_000;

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
    /** Set on a card pushed while settling after a return: its conversation,
     *  the return it belongs to, and when its last message landed. Only such
     *  a card, of the current return, is ever joined. */
    join?: { key: string; ret: number; lastAt: number };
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
    opts: { now: number; settling: boolean; ret: number; nextId: () => number; maxStack: number },
): { items: StackItem[]; armId: number } {
    const conv = opts.settling ? input.conversation : undefined;
    if (conv) {
        const at = items.findIndex(i => i.join?.key === conv.key && i.join.ret === opts.ret
            && opts.now - i.join.lastAt < BURST_GAP_MS);
        if (at >= 0) {
            const was = items[at];
            const count = was.count + 1;
            const said = conv.summary(count);
            const joined: StackItem = {
                ...was,
                title: said.title,
                body: said.body,
                onClick: input.onClick ?? was.onClick,
                join: { key: conv.key, ret: opts.ret, lastAt: opts.now },
                count,
            };
            // To the newest end: a card just refreshed is the last to make
            // way for a new one, not the first.
            return { items: [...items.slice(0, at), ...items.slice(at + 1), joined], armId: joined.id };
        }
    }
    const id = opts.nextId();
    const item: StackItem = {
        id,
        title: input.title,
        body: input.body,
        onClick: input.onClick,
        join: conv ? { key: conv.key, ret: opts.ret, lastAt: opts.now } : undefined,
        count: 1,
    };
    return { items: [...items.slice(-(opts.maxStack - 1)), item], armId: id };
}

// --- the return moment ------------------------------------------------------

let returnedAt = Number.NEGATIVE_INFINITY;
let returnSeq = 0;
let wasHidden = false;
/** When each conversation's last message landed since the last return. */
const sinceReturn = new Map<string, number>();

/** The app came back to the front at `now` (ms). A second signal of the same
 *  return (within SAME_RETURN_MS) changes nothing. */
export function noteAppReturned(now: number): void {
    if (now >= returnedAt && now - returnedAt < SAME_RETURN_MS) return;
    returnedAt = now;
    returnSeq++;
    sinceReturn.clear();
}

/** Within RETURN_SETTLE_MS of the last return? */
export function settlingAfterReturn(now: number): boolean {
    return now >= returnedAt && now - returnedAt < RETURN_SETTLE_MS;
}

/** Which return the app is in (cards of an earlier one are never joined). */
export function currentReturn(): number {
    return returnSeq;
}

/**
 * Does this message of `key` belong to a pile landing on a return: settling,
 * and within BURST_GAP_MS of that conversation's previous message since the
 * return? Chat plays the message blip only when it does NOT: a pile is one
 * blip per conversation, as it is one card, not nine blips on top of each
 * other. Records the message either way.
 */
export function joinsReturnPile(key: string, now: number): boolean {
    if (!settlingAfterReturn(now)) return false;
    const prev = sinceReturn.get(key);
    sinceReturn.set(key, now);
    return prev !== undefined && now - prev < BURST_GAP_MS;
}

/** Tests only. */
export function resetReturnForTests(): void {
    returnedAt = Number.NEGATIVE_INFINITY;
    returnSeq = 0;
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
