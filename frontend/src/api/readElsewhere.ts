/**
 * Read on another device (docs/SECURITY_MODEL.md, *Read on another device*;
 * src/read_elsewhere.rs).
 *
 * THE GAP. Reading a channel or a DM on the desktop left its notification on
 * the phone, and the other way round, until it was opened there too: each
 * device took away only its own (desktopNotify.ts, `seeConversation`).
 *
 * TWO HALVES, both over the account's own socket and nothing else:
 *  - SAYING SO. When a conversation is on this device's screen with its
 *    window in front of the person (the moment desktopNotify takes its own
 *    notification away), this sends `ConversationSeen` naming it: a channel
 *    by id, a DM by conversation id. Once per conversation per socket until
 *    something new arrives in it (`noteConversationActivity`): a focus, a
 *    blur and a focus again say nothing new. A message that arrives in the
 *    conversation on screen while the window is in front, with somebody at
 *    the device, is seen too, and said a moment later (LIVE_SEEN_DELAY_MS),
 *    so the phone's notification for a conversation going on at the desk
 *    goes as it comes.
 *  - HEARING IT. `ConversationRead` from the server (another device of this
 *    account saw a conversation, or marked a whole server read) is parsed
 *    here (`parseConversationRead`) and carried out by desktopNotify
 *    (`takeAwayReadElsewhere`): the desktop toast by its key, the web page's
 *    notification and the push worker's by their tag, Android's by its key.
 *
 * IN FRONT OF THE PERSON is the page's own answer (appIsForeground) unless an
 * embedding host gives one (docs/EMBEDDING.md, isForeground): a hidden Steam
 * browser view reports document.hasFocus() true all the time, and saying
 * "seen" from it would take the account's other notifications away for
 * messages nobody saw (`personIsLooking`).
 *
 * AND SOMEBODY IS THERE, for what nobody asked for: a message arriving in
 * the conversation on screen, and a new socket coming back with one on
 * screen. A window in front of an empty room is not a person: the desktop
 * app left focused on a DM in an unlocked room took every message's
 * notification off the phone a moment after it buzzed. So those are said
 * only after input in the last SEEN_INPUT_SECS (`personRecentlyActive`): the
 * desktop's OS-wide probe (get_idle_seconds, what idle presence reads), an
 * embedding host's idleSeconds beside input in the page, and with neither
 * (the web app, Android) input in the page, opening it or bringing it back
 * on screen counting. What that holds back is said as soon as somebody is
 * there, while it is still on screen with the window in front
 * (`holdUntilSomebodyIsThere`): a person coming back to a window that never
 * lost its focus fires no focus event, and reads what arrived all the same.
 * Chat's own sightings (a switch, a return to the window) are the person's
 * own doing and are not held to it.
 *
 * Never sent unless THIS socket's server confirmed `read_elsewhere` in
 * ServerFeatures (an older server answers an unknown frame with an Error,
 * which the chat view shows as a notice), and the server sends the frame only
 * to a socket that announced it in `caps=`. A sighting made while no socket
 * was confirmed, or over one that died with the frame, is not lost: when the
 * next socket's server confirms it, what is on screen in front of the person
 * then is told over it. Ids only: no content, no sender.
 *
 * The socket is HANDED IN (`startReadElsewhere`), never imported: Púca Notes
 * reaches desktopNotify, which reaches this module, and Notes must never
 * touch the socket (notesNoSocket.test.ts). Until Chat starts it, saying so
 * is a no-op.
 */
import { hostIdleSeconds, hostReportsIdle, hostSaysForeground } from './embedHost';
import { appIsForeground, isTauri } from './platform';
import { combineHostIdle } from '../utils/afkIdle';

/** What this module needs of the socket client (api/websocket.ts wsClient). */
export interface ReadElsewhereSocket {
    hasServerFeature(name: string): boolean;
    send(message: object): boolean;
    on(type: string, handler: (message: { type: string; payload?: Record<string, unknown> }) => void): void;
    off(type: string, handler: (message: { type: string; payload?: Record<string, unknown> }) => void): void;
}

/** The socket Chat started this with; null before it (and in Púca Notes). */
let socket: ReadElsewhereSocket | null = null;

/** The capability, in the one `caps=` list (CLIENT_CAPS) and ServerFeatures. */
export const READ_ELSEWHERE_FEATURE = 'read_elsewhere';

/** A message that arrives in the conversation on screen is said seen this
 *  long after it, once for a burst: about the time it takes to be read. */
export const LIVE_SEEN_DELAY_MS = 1500;

/** Input this recent says somebody is at this device: the quiet after which
 *  a device tells its server its person is inactive (activityReporter.ts
 *  REPORT_AFTER_SECS: "a pause to read a message is not a transition"). */
export const SEEN_INPUT_SECS = 60;

/** How often a sighting held back for want of a person asks the desktop's or
 *  an embedding host's probe again (`holdUntilSomebodyIsThere`): the cadence
 *  idle presence asks it at while away (activityReporter.ts IDLE_POLL_MS).
 *  Input in the page asks at once. */
export const HELD_RECHECK_MS = 3000;

/** At most this many conversations are remembered as told on one socket. */
const MAX_TOLD = 500;

/** What another device of this account read, as `ConversationRead` names it. */
export type ConversationRead =
    | { kind: 'dm'; conversationId: string }
    | { kind: 'channels'; serverId: string; channelIds: number[]; wholeServer: boolean };

const ID_RE = /^[A-Za-z0-9_-]{1,128}$/;

/**
 * The frame's payload, or null for anything that is not exactly one of its
 * three shapes (src/protocol.rs; frontend/src/tests/fixtures/readElsewhere.json).
 * Strict on purpose: what it names is taken away, so a frame that names
 * something it should not names nothing.
 */
export function parseConversationRead(payload: unknown): ConversationRead | null {
    if (!payload || typeof payload !== 'object') return null;
    const p = payload as Record<string, unknown>;
    const conv = p.conversation_id;
    const server = p.server_id;
    if (typeof conv === 'string') {
        if (server !== undefined || p.channel_ids !== undefined || !ID_RE.test(conv)) return null;
        return { kind: 'dm', conversationId: conv };
    }
    if (typeof server !== 'string' || !ID_RE.test(server) || conv !== undefined) return null;
    const ids = p.channel_ids;
    if (!Array.isArray(ids) || ids.length === 0 || ids.length > 5000) return null;
    if (!ids.every((n): n is number => Number.isSafeInteger(n) && (n as number) > 0)) return null;
    const whole = p.whole_server;
    if (whole !== undefined && typeof whole !== 'boolean') return null;
    return { kind: 'channels', serverId: server, channelIds: ids, wholeServer: whole === true };
}

/** What `ConversationSeen` names for a conversation's notification key
 *  (api/notifyGroups.ts): 'chan:<server>:<channel>' a channel, 'dm:<id>' a
 *  DM; null for every other key (a server's join notifications, the task
 *  reminder), which is not a conversation anyone reads. */
export function seenTarget(key: string): { channel_id: number } | { conversation_id: string } | null {
    if (key.startsWith('dm:')) {
        const id = key.slice(3);
        return ID_RE.test(id) ? { conversation_id: id } : null;
    }
    if (key.startsWith('chan:')) {
        const parts = key.split(':');
        if (parts.length !== 3) return null;
        const id = Number(parts[2]);
        return Number.isSafeInteger(id) && id > 0 && String(id) === parts[2] ? { channel_id: id } : null;
    }
    return null;
}

// ---- saying so -----------------------------------------------------------

/**
 * Is this device's window in front of its person? An embedding host's answer
 * where it gives one (embedHost.ts hostSaysForeground: a hidden Steam browser
 * view keeps document.hasFocus() true), else the page's own
 * (platform.ts appIsForeground), as desktopNotify decides a notification.
 */
export function personIsLooking(): boolean {
    return hostSaysForeground() ?? appIsForeground();
}

/** Input in the page since Chat started this (Date.now() ms; null: none),
 *  and the page coming back on screen (a phone's app brought to the front:
 *  the person did that, often from a notification, which the page never
 *  sees as input). A window's focus alone is not counted: it can come with
 *  nobody there (the window in front of it closing). */
let lastPageInputMs: number | null = null;
/** When Chat started this: opening the app, where nothing better can tell. */
let startedAtMs = 0;
const PAGE_INPUT_EVENTS = ['pointerdown', 'pointermove', 'keydown', 'wheel', 'touchstart'] as const;
const PAGE_INPUT_OPTS: AddEventListenerOptions = { capture: true, passive: true };
const onPageInput = () => {
    lastPageInputMs = Date.now();
    // Somebody is here: what was held back for want of them is said now.
    if (held.size > 0) recheckHeld();
};
const onPageShown = () => {
    if (typeof document !== 'undefined' && document.visibilityState === 'visible') onPageInput();
};
let pageInputListened = false;

/**
 * Has somebody used this device in the last SEEN_INPUT_SECS? The desktop app
 * asks the system (get_idle_seconds: OS-wide, what idle presence reads, so
 * the app opening or relaunching by itself is no input); an embedding host
 * that says (docs/EMBEDDING.md, idleSeconds: Púca for Steam Deck reads the
 * Deck's own controls) is asked, input in the page beside it; with neither
 * (the web app, Android, a desktop whose system cannot say) it is input in
 * the page, opening the app or bringing it back on screen counting. A probe
 * that fails says no: a
 * notification left up on another device is the lesser mistake.
 */
export async function personRecentlyActive(): Promise<boolean> {
    let probed: number | null = null;
    try {
        if (!isTauri() && hostReportsIdle()) {
            probed = combineHostIdle(await hostIdleSeconds(), lastPageInputMs, Date.now());
        } else if (isTauri()) {
            const { invoke } = await import('@tauri-apps/api/core');
            const secs = await invoke<number>('get_idle_seconds');
            probed = typeof secs === 'number' && Number.isFinite(secs) && secs >= 0 ? secs : null;
        }
    } catch {
        return false;
    }
    if (probed !== null) return probed < SEEN_INPUT_SECS;
    const since = Math.max(lastPageInputMs ?? 0, startedAtMs);
    return (Date.now() - since) / 1000 < SEEN_INPUT_SECS;
}

/** Whether input in the page is being listened for (tests). */
export function pageInputListenedForTest(): boolean {
    return pageInputListened;
}

/** Conversations told on the CURRENT socket with nothing new in them since. */
const told = new Set<string>();
/** The conversations on screen right now, as Chat sees them. */
let onScreen: readonly string[] = [];
let liveTimer: ReturnType<typeof setTimeout> | null = null;
const liveKeys = new Set<string>();
/** Moves on every reset: a probe still out from before one says nothing. */
let epoch = 0;
/** Sightings held back because nobody was at the device
 *  (`reportIfSomebodyIsThere`), said once somebody is (`recheckHeld`). */
const held = new Set<string>();
let heldTimer: ReturnType<typeof setInterval> | null = null;
let heldProbeOut = false;

/**
 * Say `keys` seen if they are still on screen, in front of the person, and
 * somebody has used this device lately (`personRecentlyActive`, asked once
 * for all of them). For what nobody asked for: the live path, a new socket.
 * With nobody there they are held until somebody is.
 */
function reportIfSomebodyIsThere(keys: readonly string[]): void {
    if (keys.length === 0 || !personIsLooking()) return;
    const at = epoch;
    void personRecentlyActive().then((active) => {
        if (at !== epoch || !personIsLooking()) return;
        if (!active) {
            holdUntilSomebodyIsThere(keys);
            return;
        }
        for (const k of keys) if (onScreen.includes(k)) reportConversationSeen(k);
    });
}

/**
 * Nobody was at the device when `keys` came up: hold them, and say them when
 * somebody is, while they are still on screen with the window in front. A
 * person coming back to a window that never lost its focus fires no focus
 * event, and reads what arrived all the same. Input in the page asks at once
 * (`onPageInput`); input it never sees (the PC's mouse or keys anywhere else,
 * the Deck's own controls) only a probe can tell, so the desktop's and an
 * embedding host's are asked again every HELD_RECHECK_MS while one is held.
 * Without either, nothing but input in the page could tell, and nothing is
 * polled.
 */
function holdUntilSomebodyIsThere(keys: readonly string[]): void {
    // Nothing could be said over this socket anyway (an older server).
    if (!socket || !socket.hasServerFeature(READ_ELSEWHERE_FEATURE)) return;
    for (const k of keys) if (onScreen.includes(k) && seenTarget(k) && !told.has(k)) held.add(k);
    if (held.size === 0 || heldTimer !== null) return;
    if (isTauri() || hostReportsIdle()) heldTimer = setInterval(recheckHeld, HELD_RECHECK_MS);
}

/** Forget what was held (said, off screen, a new socket, a sign-out). */
function dropHeld(): void {
    held.clear();
    if (heldTimer !== null) {
        clearInterval(heldTimer);
        heldTimer = null;
    }
}

/** Is somebody there now? Then say what was held that is still on screen,
 *  in front of them, and not told already. One probe at a time. */
function recheckHeld(): void {
    for (const k of held) if (!onScreen.includes(k) || told.has(k)) held.delete(k);
    if (held.size === 0) {
        dropHeld();
        return;
    }
    if (heldProbeOut || !personIsLooking()) return;
    heldProbeOut = true;
    const at = epoch;
    void personRecentlyActive().then((active) => {
        heldProbeOut = false;
        if (!active || at !== epoch || !personIsLooking()) return;
        const keys = [...held];
        dropHeld();
        for (const k of keys) if (onScreen.includes(k)) reportConversationSeen(k);
    });
}

/**
 * Conversation `key` is in front of the person on this device: tell the
 * account's other devices, unless this socket has told them already and
 * nothing has arrived in it since. Never while an embedding host says the app
 * is not on screen: the callers ask the page's own focus, which such a host
 * keeps true while it is hidden. Says whether it sent.
 */
export function reportConversationSeen(key: string): boolean {
    if (!socket || !socket.hasServerFeature(READ_ELSEWHERE_FEATURE)) return false;
    if (hostSaysForeground() === false) return false;
    const target = seenTarget(key);
    if (!target || told.has(key)) return false;
    if (!socket.send({ type: 'ConversationSeen', payload: target })) return false;
    told.add(key);
    held.delete(key);
    while (told.size > MAX_TOLD) {
        const oldest = told.values().next().value;
        if (oldest === undefined) break;
        told.delete(oldest);
    }
    return true;
}

/**
 * Something that may notify arrived in conversation `key`, from somebody
 * else (desktopNotify's `notifyNewMessage`): another device may be showing a
 * notification for it now, so the next sighting here is news again. In the
 * conversation on screen with the window in front, that sighting is now,
 * if somebody is at the device (`reportIfSomebodyIsThere`).
 */
export function noteConversationActivity(key: string): void {
    told.delete(key);
    if (!onScreen.includes(key) || !personIsLooking()) return;
    liveKeys.add(key);
    if (liveTimer !== null) return;
    liveTimer = setTimeout(() => {
        liveTimer = null;
        const keys = [...liveKeys];
        liveKeys.clear();
        // Still in front of the person, still on screen, somebody there: seen.
        reportIfSomebodyIsThere(keys);
    }, LIVE_SEEN_DELAY_MS);
}

/** The conversations Chat has on screen (its notification keys). */
export function setConversationsOnScreen(keys: readonly string[]): void {
    onScreen = [...keys];
    // What was held and is no longer on screen is not said (Chat says what
    // replaced it).
    for (const k of held) if (!onScreen.includes(k)) held.delete(k);
    if (held.size === 0) dropHeld();
}

/** A new socket (its ServerFeatures), or a sign-out: nothing is told yet. */
export function resetReadElsewhere(): void {
    epoch++;
    told.clear();
    liveKeys.clear();
    dropHeld();
    heldProbeOut = false;
    if (liveTimer !== null) {
        clearTimeout(liveTimer);
        liveTimer = null;
    }
}

/**
 * Say and listen over `sock` (the app's wsClient): the account's other
 * devices' reads, and every new socket starting from "nothing told". `onRead`
 * gets each frame parsed (and nothing for a frame that does not parse).
 * Returns the stop function. One per signed-in session (Chat).
 */
export function startReadElsewhere(sock: ReadElsewhereSocket, onRead: (read: ConversationRead) => void): () => void {
    socket = sock;
    startedAtMs = Date.now();
    lastPageInputMs = null;
    if (!pageInputListened && typeof window !== 'undefined') {
        for (const ev of PAGE_INPUT_EVENTS) window.addEventListener(ev, onPageInput, PAGE_INPUT_OPTS);
        document.addEventListener('visibilitychange', onPageShown);
        pageInputListened = true;
    }
    const onFeatures = () => {
        resetReadElsewhere();
        // A new socket, its server just confirmed (wsClient latches the
        // features before it hands the frame on). Nothing was told over it,
        // and a sighting made while there was none (the app opened, or came
        // back, onto the conversation that notified while it reconnected) or
        // over a socket that died with the frame went nowhere: what is in
        // front of the person now is told now, if somebody is there (not a
        // network blip in an empty room). Chat says it again only on a
        // switch, a focus or a return to the window.
        reportIfSomebodyIsThere(onScreen);
    };
    const onFrame = (msg: { payload?: unknown }) => {
        const read = parseConversationRead(msg.payload);
        if (read) onRead(read);
    };
    sock.on('ServerFeatures', onFeatures);
    sock.on('ConversationRead', onFrame);
    return () => {
        sock.off('ServerFeatures', onFeatures);
        sock.off('ConversationRead', onFrame);
        if (socket === sock) {
            socket = null;
            if (pageInputListened && typeof window !== 'undefined') {
                for (const ev of PAGE_INPUT_EVENTS) window.removeEventListener(ev, onPageInput, PAGE_INPUT_OPTS);
                document.removeEventListener('visibilitychange', onPageShown);
            }
            pageInputListened = false;
            lastPageInputMs = null;
        }
        resetReadElsewhere();
        onScreen = [];
    };
}
