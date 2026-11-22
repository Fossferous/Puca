/**
 * Read on another device (docs/SECURITY_MODEL.md, *Read on another device*;
 * src/read_elsewhere.rs).
 *
 * THE GAP. Reading a channel or a DM on the desktop left its notification on
 * the phone, and the other way round, until it was opened there too: each
 * device took away only its own (desktopNotify.ts, `seeConversation`).
 *
 * TWO HALVES, both over the account's own socket and nothing else:
 *  - SAYING SO. When this device marks a conversation read, by the one rule
 *    and at the moments api/conversationReads.ts decides (Chat's own read
 *    mark goes with it), it sends `ConversationSeen` naming it: a channel by
 *    id, a DM by conversation id (`reportConversationSeen`). Once per
 *    conversation per socket until something new arrives in it
 *    (`noteConversationActivity`): reading it again with nothing new says
 *    nothing new.
 *  - HEARING IT. `ConversationRead` from the server (another device of this
 *    account read a conversation, or marked a whole server read) is parsed
 *    here (`parseConversationRead`) and carried out by desktopNotify
 *    (`takeAwayReadElsewhere`): the desktop toast by its key, the web page's
 *    notification and the push worker's by their tag, Android's by its key.
 *
 * Never sent unless THIS socket's server confirmed `read_elsewhere` in
 * ServerFeatures (an older server answers an unknown frame with an Error,
 * which the chat view shows as a notice), and the server sends the frame only
 * to a socket that announced it in `caps=`. A read made while no socket was
 * confirmed (the app opened, or brought back, onto the conversation that
 * notified while it reconnects), or told over a socket that died with the
 * frame, is not lost: the next socket whose server confirms it is told the
 * reads of the last REPLAY_WINDOW_MS that nothing new has arrived in since.
 * Ids only: no content, no sender, no time.
 *
 * The socket is HANDED IN (`startReadElsewhere`), never imported: Púca Notes
 * reaches desktopNotify, which reaches this module, and Notes must never
 * touch the socket (notesNoSocket.test.ts). Until Chat starts it, saying so
 * is a no-op.
 */
import { hostSaysForeground } from './embedHost';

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

/** A read made this recently is told again over the next confirmed socket
 *  (a reconnect after the app came back takes a second or two), unless
 *  something new has arrived in the conversation since. Longer, and a read
 *  from before a long outage would take off another device a notification
 *  for a message this one never had. */
export const REPLAY_WINDOW_MS = 15_000;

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

/** Conversations told on the CURRENT socket with nothing new in them since. */
const told = new Set<string>();
/** Reads made here, newest last (key -> Date.now() ms), with nothing new
 *  heard of in them since: what the next confirmed socket is told again. */
const recent = new Map<string, number>();

function trim(s: Set<string> | Map<string, number>): void {
    while (s.size > MAX_TOLD) {
        const oldest = s.keys().next().value;
        if (oldest === undefined) break;
        s.delete(oldest);
    }
}

/** Tell the current socket's server, unless it has been told already. */
function tell(key: string): boolean {
    const target = seenTarget(key);
    if (!target || !socket || !socket.hasServerFeature(READ_ELSEWHERE_FEATURE)) return false;
    if (told.has(key)) return false;
    if (!socket.send({ type: 'ConversationSeen', payload: target })) return false;
    told.add(key);
    trim(told);
    return true;
}

/**
 * This device marked conversation `key` read (api/conversationReads.ts, and
 * only there): tell the account's other devices, unless this socket has told
 * them already and nothing has arrived in it since. Never while an embedding
 * host says the app is not on screen (a hidden Steam view keeps the page's
 * focus). Says whether it sent now; a read that could not go now is told
 * over the next confirmed socket within REPLAY_WINDOW_MS.
 */
export function reportConversationSeen(key: string): boolean {
    if (!seenTarget(key) || hostSaysForeground() === false) return false;
    recent.delete(key);
    recent.set(key, Date.now());
    trim(recent);
    return tell(key);
}

/**
 * Something that may notify arrived in conversation `key`, from somebody
 * else (desktopNotify's `notifyNewMessage`): another device may be showing a
 * notification for it now, so the next read here is news again, and a read
 * from before it covers it no longer (it is not told again on a new socket).
 */
export function noteConversationActivity(key: string): void {
    told.delete(key);
    recent.delete(key);
}

/** A sign-out (and every test): nothing is told, nothing remembered. */
export function resetReadElsewhere(): void {
    told.clear();
    recent.clear();
}

/**
 * Say and listen over `sock` (the app's wsClient): the account's other
 * devices' reads, and every new socket starting from "nothing told" with the
 * reads of the last REPLAY_WINDOW_MS told over it. `onRead` gets each frame
 * parsed (and nothing for a frame that does not parse). Returns the stop
 * function. One per signed-in session (Chat).
 */
export function startReadElsewhere(sock: ReadElsewhereSocket, onRead: (read: ConversationRead) => void): () => void {
    socket = sock;
    const onFeatures = () => {
        // A new socket, its server just confirmed (wsClient latches the
        // features before it hands the frame on). Nothing was told over it;
        // a read made while there was none, or over a socket that died with
        // the frame, went nowhere. Told now if it is recent and nothing has
        // arrived in it since (a stale read would close another device's
        // notification for something this one never had).
        told.clear();
        const now = Date.now();
        for (const [key, at] of [...recent]) {
            if (now - at > REPLAY_WINDOW_MS) recent.delete(key);
            else tell(key);
        }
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
        if (socket === sock) socket = null;
        resetReadElsewhere();
    };
}
