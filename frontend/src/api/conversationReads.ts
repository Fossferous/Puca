/**
 * When THIS device has read a conversation (docs/USER_GUIDE.md, *Read on
 * another device*; docs/SECURITY_MODEL.md, *Read on another device*).
 *
 * ONE RULE FOR TWO THINGS. Chat's own read mark (a channel's read cursor and
 * its badge: `ReadView.markRead`) and the sighting the account's other devices
 * hear (api/readElsewhere.ts `reportConversationSeen`, which takes that
 * conversation's notification off them) are made together, here, by the same
 * rule and at the same moments. "Read on another device" means "that device
 * marked it read", never a separate guess about whether somebody looked.
 *
 * THE RULE. A conversation counts as read here only while ALL of these hold:
 *  - the page is shown (document.visibilityState is 'visible');
 *  - the app is in front of its person (`personIsLooking`): an embedding
 *    host's answer where it gives one (a hidden Steam browser view keeps
 *    document.hasFocus() true), otherwise the window focused on a desktop and
 *    the app in front on a phone (platform.ts appIsForeground);
 *  - the desktop is not locked (the shell's `system-suspend-or-lock` with
 *    reason "lock", until `system-session-unlock`, session_events.rs; input in
 *    the page also ends it, since none can reach the page behind a lock);
 *  - its messages are what the chat shows (`ReadView.listSeen`, Chat's
 *    messageListSeen, `messageListSeenFrom`): not the voice, stream or
 *    checklist views, Notes, Friends/Tasks or Devices over it, another of a
 *    phone's panels in its place, or a dialog over it (Settings, profile
 *    settings, Server Settings and the others Chat holds the state of), or
 *    any other layer over the whole window (components/chatCover.ts: the
 *    picture viewer, a video, stream or camera in fullscreen, the desktop
 *    app's own questions, a call's dialogs, a remote screen);
 *  - the list is at its end, where new messages land (`ReadView.atBottom`,
 *    within Chat's AT_BOTTOM_SLOP): a reader scrolled up has not reached them;
 *  - somebody used this window in the last SEEN_INPUT_SECS: a press, a key,
 *    the wheel or a touch IN it, the window brought to the front or shown,
 *    a message sent, or the app opened in front of them. Not a pointer
 *    passing over the window, not input anywhere else on the PC (the mouse on
 *    another monitor), and not a focus kept from before they left. A window
 *    in front of an empty room is not a person: the desktop left focused on a
 *    DM in an unlocked room would otherwise take every message's notification
 *    off the phone as it buzzed.
 *
 * THE MOMENTS, and no others: the conversation's history loaded on opening
 * it ('opened'); the window back in front (`returned`, Chat's focus and
 * visibility listener), RETURN_SETTLE_MS later; the person sent in it
 * ('sent'); a message arrived in it, ARRIVAL_SETTLE_MS later and once per
 * burst (`arrived`), which includes Chat's catch-up after a reconnect putting
 * what the socket missed in the list (nothing read before a new socket is
 * told over it: readElsewhere.ts). Refused at one of those, the open
 * conversation is remembered as unread here, and read at the next thing the
 * person does that may have put it in front of them (`retry`): input in the
 * page, the list uncovered (a dialog or Notes closed), or scrolled to its
 * end. Nothing is polled, nothing waits on a probe, and a conversation left
 * is forgotten.
 *
 * COMING BACK BY A NOTIFICATION. A click on a notification brings the window
 * up before it opens what the notification was about, and the page may hear
 * which one only after the window's focus (api/notificationClicks.ts). So the
 * window back in front reads the conversation left open only RETURN_SETTLE_MS
 * later, if it is still the open one and no notification clicked just before
 * or since was for something else (another conversation, another server,
 * Tasks; a notification about a whole server counts for a channel of it):
 * brought up for something else, the one left open was never in front of
 * anybody. It stays unread here (the next input with it on screen reads it),
 * and what was clicked is read when it opens. The same holds for every other
 * moment until the person does something in the page: while the only sign of
 * anybody is a return that a notification for something else caused, nothing
 * that notification is not for is read (a message arriving in the one left
 * open, or the catch-up after waking, while the clicked one's switch still
 * waits on the network), and an arrival in the first RETURN_SETTLE_MS after
 * a return waits for the return's own moment, the page perhaps not yet told
 * which notification it was.
 *
 * Chat starts one per signed-in session (`startConversationReader`) and stops
 * it at sign-out. Púca Notes never reaches this module.
 */
import { hostSaysForeground } from './embedHost';
import { lastNotificationClick } from './notificationClicks';
import { targetIncludes } from './notifyGroups';
import { appIsForeground, isTauri } from './platform';
import { reportConversationSeen } from './readElsewhere';

/** Input this recent says somebody is at this window: the quiet after which
 *  a device tells its server its person is inactive (activityReporter.ts
 *  REPORT_AFTER_SECS: "a pause to read a message is not a transition"). */
export const SEEN_INPUT_SECS = 60;

/** A message that arrives in the open conversation is read this long after
 *  the last of a burst: one read mark for a burst, and the re-check at that
 *  moment drops it if the person has gone (Chat's live debounce). */
export const ARRIVAL_SETTLE_MS = 1500;

/** The window back in front reads the open conversation this long after
 *  (once: a second return starts it again), and a notification clicked this
 *  long before it counts for it too. Long enough for the page to hear which
 *  notification brought the window up, however the two messages were
 *  ordered: the shell's raise and its `toast-activated`, the worker's focus
 *  and its `puca-nav`, Android's resume and its `navigate`, each a few
 *  milliseconds apart (api/notificationClicks.ts). */
export const RETURN_SETTLE_MS = 1500;

/** The shell's events (frontend/src-tauri/src/session_events.rs). */
export const LOCK_EVENT = 'system-suspend-or-lock';
export const UNLOCK_EVENT = 'system-session-unlock';

/** Input IN the page that says somebody is using it. Not pointermove: a
 *  cursor crossing the window on its way to another one is nobody reading. */
export const PAGE_INPUT_EVENTS = ['pointerdown', 'keydown', 'wheel', 'touchstart'] as const;
const PAGE_INPUT_OPTS: AddEventListenerOptions = { capture: true, passive: true };

/** The conversation the chat has open. */
export interface OpenConversation {
    /** Its notification key (api/notifyGroups.ts): 'chan:<server>:<channel>'
     *  for a channel, 'dm:<conversation>' for a DM. */
    key: string;
    /** The channel's id; null for a DM (which keeps no read cursor). */
    channelId: number | null;
}

/** What the rule needs of Chat, read at the moment it is asked. */
export interface ReadView {
    /** The open conversation, or null (a collection, the home dashboard). */
    open(): OpenConversation | null;
    /** Its messages are what the chat shows, nothing over them. */
    listSeen(): boolean;
    /** The list is at its end. */
    atBottom(): boolean;
    /** Chat's own read mark: a channel's cursor and badge (nothing for a DM). */
    markRead(conversation: OpenConversation): void;
}

/** What covers or replaces the message list in Chat. */
export interface ChatScreen {
    /** The shared scroller holds the message list (Chat's showingMessageList:
     *  chat mode, not the All checklists board, a voice room or a checklist
     *  channel). */
    showingMessageList: boolean;
    /** Púca Notes over the chat (desktop). */
    notesOnScreen: boolean;
    /** The Friends / Tasks dashboard in the chat's place. */
    friendsPanel: boolean;
    /** My Devices in the chat's place. */
    devicesView: boolean;
    /** A phone showing another of its panels (servers, channels, members). */
    phonePanelElsewhere: boolean;
    /** A dialog over the chat (Settings, profile settings, Server Settings,
     *  an invite, a report, forwarding, …), or any other layer over the
     *  whole window (components/chatCover.ts). */
    dialogOverChat: boolean;
}

/** Are the open conversation's messages what the chat shows? Chat's
 *  messageListSeen: everything that reads "it arrived on screen, so it is
 *  read" asks this. */
export function messageListSeenFrom(s: ChatScreen): boolean {
    return s.showingMessageList && !s.notesOnScreen && !s.friendsPanel && !s.devicesView
        && !s.phonePanelElsewhere && !s.dialogOverChat;
}

/**
 * Is this device's window in front of its person? An embedding host's answer
 * where it gives one (embedHost.ts hostSaysForeground: a hidden Steam browser
 * view keeps document.hasFocus() true), else the page's own
 * (platform.ts appIsForeground), as desktopNotify decides a notification.
 */
export function personIsLooking(): boolean {
    return hostSaysForeground() ?? appIsForeground();
}

/** The page shown and in front of its person. */
function shownInFront(): boolean {
    if (typeof document === 'undefined') return false;
    return document.visibilityState === 'visible' && personIsLooking();
}

export type ReadMoment = 'opened' | 'sent';

export interface ConversationReader {
    /** A moment the open conversation may have been read (see the header).
     *  Reads it if the rule holds, else remembers it is unread here. Says
     *  whether it read. 'sent' is the person's own doing and counts as
     *  somebody being there. */
    read(moment: ReadMoment): boolean;
    /** The window came back in front (Chat's focus and visibility listener):
     *  somebody is here now, the person's own doing however they came back,
     *  and the conversation open now is read RETURN_SETTLE_MS later if it is
     *  still the open one and no notification clicked meanwhile, or just
     *  before, brought the window up for another (see the header). */
    returned(): void;
    /** A message arrived in conversation `key` (live, or put in the list by
     *  the catch-up after a reconnect): read ARRIVAL_SETTLE_MS after the last
     *  of a burst, if it is still the open one and the rule holds. */
    arrived(key: string): void;
    /** The person did something that may have put the unread messages in
     *  front of them (the list uncovered, scrolled to its end): read what was
     *  refused, if the rule holds now. Nothing when nothing was refused. */
    retry(): void;
    /** Is the open conversation caught up here: the rule holds but for the
     *  person (whose quiet alone leaves nothing unread) and nothing in it was
     *  refused since its last read. The unread poll keeps its badge at zero
     *  only then. */
    caughtUp(): boolean;
    /** Sign-out: no listener, timer or remembered conversation is left. */
    stop(): void;
}

/** One per signed-in session (Chat). */
export function startConversationReader(view: ReadView): ConversationReader {
    let stopped = false;
    /** When somebody last used this window (Date.now() ms). */
    let presenceMs = shownInFront() ? Date.now() : Number.NEGATIVE_INFINITY;
    let locked = false;
    /** The open conversation's key when a read of it was refused. */
    let pending: string | null = null;
    let arrivalTimer: ReturnType<typeof setTimeout> | null = null;
    let arrivalKey: string | null = null;
    let returnTimer: ReturnType<typeof setTimeout> | null = null;
    /** When the window last came back in front (Date.now() ms). */
    let lastReturnAt = Number.NEGATIVE_INFINITY;
    /** Is that return the only sign of anybody since (no input, no send)? */
    let presenceByReturn = false;
    const unlisten: (() => void)[] = [];

    /** Was the window brought up, with nothing done in it since, by a click on
     *  a notification that is not for `key` (see the header)? */
    const broughtUpForAnother = (key: string): boolean => {
        if (!presenceByReturn) return false;
        const click = lastNotificationClick();
        return click !== null && click.atMs >= lastReturnAt - RETURN_SETTLE_MS && !targetIncludes(click, key);
    };

    /** The open conversation, if everything but the person holds. */
    const readable = (): OpenConversation | null => {
        if (locked || !shownInFront()) return null;
        const conv = view.open();
        if (!conv || !view.listSeen() || !view.atBottom()) return null;
        return conv;
    };

    const attempt = (personsOwn: boolean): boolean => {
        if (stopped) return false;
        const now = Date.now();
        if (personsOwn && !locked && shownInFront()) {
            presenceMs = now;
            presenceByReturn = false;
        }
        const conv = readable();
        if (!conv || now - presenceMs >= SEEN_INPUT_SECS * 1000 || broughtUpForAnother(conv.key)) {
            pending = view.open()?.key ?? null;
            return false;
        }
        pending = null;
        view.markRead(conv);
        reportConversationSeen(conv.key);
        return true;
    };

    const retry = () => {
        if (stopped || pending === null) return;
        if (view.open()?.key !== pending) {
            pending = null; // left: what was refused there is that one's to read
            return;
        }
        attempt(false);
    };

    const onInput = () => {
        presenceMs = Date.now();
        presenceByReturn = false; // somebody is here, looking at what is on screen
        locked = false; // nothing reaches the page behind a lock screen
        retry();
    };
    if (typeof window !== 'undefined') {
        for (const ev of PAGE_INPUT_EVENTS) window.addEventListener(ev, onInput, PAGE_INPUT_OPTS);
        unlisten.push(() => {
            for (const ev of PAGE_INPUT_EVENTS) window.removeEventListener(ev, onInput, PAGE_INPUT_OPTS);
        });
    }
    if (isTauri()) {
        void (async () => {
            try {
                const { listen } = await import('@tauri-apps/api/event');
                const offLock = await listen<{ reason?: string }>(LOCK_EVENT, (e) => {
                    // A suspend or a lock: whoever was here before it is not
                    // known to be here after it.
                    presenceMs = Number.NEGATIVE_INFINITY;
                    presenceByReturn = false;
                    if (e?.payload?.reason === 'lock') locked = true;
                });
                const offUnlock = await listen(UNLOCK_EVENT, () => { locked = false; });
                if (stopped) { safeOff(offLock); safeOff(offUnlock); } else unlisten.push(offLock, offUnlock);
            } catch {
                // An older shell or no event API: input in the page still counts.
            }
        })();
    }

    return {
        read: (moment) => attempt(moment === 'sent'),
        returned: () => {
            if (stopped) return;
            const at = Date.now();
            // Somebody brought the window up: a click on the taskbar, Alt+Tab,
            // or a notification of Púca's.
            lastReturnAt = at;
            if (!locked && shownInFront()) {
                presenceMs = at;
                presenceByReturn = true;
            }
            const key = view.open()?.key ?? null;
            if (returnTimer !== null) clearTimeout(returnTimer);
            returnTimer = setTimeout(() => {
                returnTimer = null;
                const open = view.open()?.key ?? null;
                // Left meanwhile (the notification's own conversation opened,
                // or the person went elsewhere): that one's own moment reads
                // it, unless an arrival in it waited for this one (below).
                if (open === null || (open !== key && pending !== open)) return;
                // Brought up for something else, its conversation still on its
                // way or not to be found, what this one holds was never in
                // front of anybody: attempt refuses it (broughtUpForAnother)
                // and the next input with it on screen reads it.
                attempt(false);
            }, RETURN_SETTLE_MS);
        },
        arrived: (key) => {
            if (stopped) return;
            arrivalKey = key;
            if (arrivalTimer !== null) clearTimeout(arrivalTimer);
            arrivalTimer = setTimeout(() => {
                arrivalTimer = null;
                if (view.open()?.key !== arrivalKey) return;
                if (presenceByReturn && Date.now() - lastReturnAt < RETURN_SETTLE_MS && returnTimer !== null) {
                    // The window came back a moment ago and the page may not
                    // yet be told which notification brought it up: the
                    // return's own moment reads it, by the same rule.
                    pending = arrivalKey;
                    return;
                }
                attempt(false);
            }, ARRIVAL_SETTLE_MS);
        },
        retry,
        caughtUp: () => {
            const conv = readable();
            return conv !== null && pending !== conv.key && !broughtUpForAnother(conv.key);
        },
        stop: () => {
            stopped = true;
            pending = null;
            presenceByReturn = false;
            arrivalKey = null;
            if (arrivalTimer !== null) clearTimeout(arrivalTimer);
            arrivalTimer = null;
            if (returnTimer !== null) clearTimeout(returnTimer);
            returnTimer = null;
            for (const off of unlisten.splice(0)) safeOff(off);
        },
    };
}

/** Run an unlisten. Tauri's is async: a shell already gone rejects, and a
 *  sign-out must not leave that unhandled. */
function safeOff(off: () => void): void {
    try {
        void Promise.resolve(off() as unknown).catch(() => undefined);
    } catch { /* gone already */ }
}
