/**
 * The signed-in Notes: top bar, rail, the grid or reminders view, the open
 * note, and every popover, menu and snackbar. Owns the view state (the hash
 * route + `?q=` search + `?note=` open note) and hands the data layer's
 * actions down.
 *
 * EMBEDDED (`embedded`): the same shell mounted inside the Púca desktop app
 * (components/NotesDesktopView.tsx), under a MemoryRouter instead of the
 * page's HashRouter. The app already owns four things this shell otherwise
 * brings, so here it brings none of them: the identity banner (App renders
 * one), the toast sink (the bus has ONE; it is Chat's, and a second would
 * take Chat's toasts and clear them on unmount), the reminder loop (Chat
 * runs it) and the `sovereign:open-reminders` door (Chat's too). What it
 * keeps is everything that makes Notes Notes: live updates, the offline
 * outbox and cache, and the synced colours and labels. It is kept mounted
 * while the person is elsewhere in the app, so while it is not `active` —
 * and whenever the host vetoes a key — it takes no keyboard shortcut.
 */
import { type ReactNode, useCallback, useEffect, useMemo, useRef, useState, useSyncExternalStore } from 'react';
import { useLocation, useNavigate, useSearchParams } from 'react-router-dom';
import { decodeJwtPayload, getToken, logoutEverywhere } from '../../api/auth';
import { isNetworkError } from '../../api/client';
import { isAndroidApp, isMobile } from '../../api/platform';
import { isIosStandalone } from '../../api/iosStandalone';
import { desktopNotificationState, enableDesktopNotifications, notificationPermission } from '../../api/desktopNotify';
import { useTaskFeature } from '../../api/taskFeatures';
import { ContextMenu, type ContextMenuItem } from '../../components/ContextMenu';
import { useContextMenu } from '../../components/contextMenuUtils';
import { IdentityBanner } from '../../components/IdentityBanner';
import { HiddenRecipientBanner } from '../../components/HiddenRecipientBanner';
import { MessageToasts } from '../../components/MessageToasts';
import { pushMessageToast } from '../../components/messageToastBus';
import { PlusIcon, SparkleIcon, WarningIcon } from '../../components/Icons';
import {
    type NoteCard, type NoteFilter, type NoteRef,
    allLabels, applyVisibleOrder, canDragReorder, canReorder, filterNotes, unhiddenNotes, groupReminders, isLabelRoute, labelFromPath, moveNoteInOrder,
    reminderBadgeCount, sortNoteCards, splitPinned,
} from '../model/notesModel';
import {
    ALL_PAGE_KEY, hasPageForPath, pageIndexForPath, pageRoutes, routeForIndex, type NotesPage,
} from '../model/notesPages';
import { type ComposeIntent, type ComposeMode, takeShare } from '../model/composeIntent';
import { DAILY_WAIT_MS, dailyTitle, findDailyNote } from '../model/dailyNote';
import { useNativeShareIn, type SharedIntoNotes } from '../native/useNativeShareIn';
import { useNotesOpenTo } from '../native/useNotesOpenTo';
import { restoreLabels } from '../model/notesBulk';
import { setNotesOpenTo, setNotesSort, setNotesView, setReminderTimes } from '../model/notesPrefs';
import { useNotesPrefs, useNoteActions, useNoteCards } from '../model/notesQueries';
import { copyBlockersOf, copyPlanOf, copyRefusal, noteToMarkdown } from '../model/noteText';
import { SendToPucaSheet } from './SendToPucaSheet';
import { AccountMenu } from './AccountMenu';
import { ColorPicker } from '../../components/notes/ColorPicker';
import { ShortcutsHelp } from './NotesDialog';
import { NotesRail } from './NotesRail';
import { NotesTopBar } from './NotesTopBar';
import { NotesUpdateStripSlot } from './NotesUpdateGate';
import { LabelPicker } from '../../components/notes/LabelPicker';
import { LabelManager } from './LabelManager';
import { NoteEditor } from './NoteEditor';
import { NoteGrid, type GridSection } from './NoteGrid';
import { NotesPager, NotesPagesTabs } from './NotesPager';
import { Popover } from '../../components/notes/Popover';
import { QuickAdd } from './QuickAdd';
import { RemindersView } from './RemindersView';
import { TrashView } from './TrashView';
import { NoteMayExistError, type NoteExtras } from '../model/useListContent';
import type { NoteActions } from '../model/notesQueries';
import type { PruneGens } from '../model/notesPrune';
import { CalendarView } from './CalendarView';
import { UndoBar } from './UndoBar';
import { useNotesShortcuts } from './useNotesShortcuts';
import { useLiveRouteQuery } from './useLiveRouteQuery';
import { type NativeComposeSource, onOpenReminders, useNotesReminderLoop } from '../native/useNativeReminders';
import { canShareNotes, exportNotes, shareNote, shareNotes } from '../native/notesExport';
import { usePlaceReminderItems } from '../native/useNotesPlaces';
import { NativeReminderBanners } from '../native/NativeReminderBanners';
import { flushNotesPrefs, prefsUnsynced, useNotesPrefsSync, useNotesUnsyncedFlag } from '../model/notesPrefsSync';
import { useTaskEvents } from '../model/taskEvents';
import { ExpiredOfflineBanner, OutboxBanner, PrefsSyncBanner } from './SyncBanners';
import { useNotesOutbox, useOutboxPending, useQueuedListDeletes } from '../model/notesOutbox';
import { useNotesCachePersistence } from '../model/notesCache';
import { isGridPath, useBulkPending, useNoteSelection } from './useNoteSelection';
import { askConfirm } from '../../api/appDialogs';
import { AskLocalModel } from '../localModel/AskLocalModel';
import { LocalModelSettingsDialog } from '../localModel/LocalModelSettingsDialog';
import { useLocalModelSupported } from '../localModel/localModelShell';
import { useLocalModelSettings } from '../localModel/localModelSettings';

// Shared 30-second clock for due styling (TaskTree's pattern): quantized so
// the snapshot is referentially stable between ticks.
function subscribeHalfMinute(onTick: () => void): () => void {
    const id = window.setInterval(onTick, 30_000);
    return () => window.clearInterval(id);
}
function halfMinuteNow(): number {
    return Math.floor(Date.now() / 30_000) * 30_000;
}

// The JS side of the coarse-pointer media query, mirroring the CSS exactly
// (docs/DESIGN_PHILOSOPHY.md §2).
const COARSE = '(pointer: coarse) and (max-width: 1024px)';
function subscribeCoarse(cb: () => void): () => void {
    const mq = window.matchMedia(COARSE);
    mq.addEventListener('change', cb);
    return () => mq.removeEventListener('change', cb);
}
function isCoarse(): boolean {
    return window.matchMedia(COARSE).matches;
}

type Popup =
    | { kind: 'color'; key: string; anchor: HTMLElement }
    | { kind: 'labels'; key: string; anchor: HTMLElement }
    | { kind: 'send'; key: string }
    | { kind: 'account'; anchor: HTMLElement };

type Pending =
    | { kind: 'delete'; key: string; ref: NoteRef; title: string; token: number }
    | { kind: 'trash'; key: string; ref: NoteRef; title: string; token: number }
    | { kind: 'archive'; key: string; ref: NoteRef; title: string; token: number }
    // A label rename/merge/delete rewrote every note at once, so its Undo is
    // the whole label map as it was, not one note's (notesBulk.restoreLabels).
    // `returnTo` is the label route the change forced us OFF, if any: putting
    // the map back has to put the view back with it.
    | { kind: 'labels'; message: string; snapshot: Record<string, string[]>; returnTo: string | null; token: number };

/** Notes mounted inside the Púca desktop app (components/NotesDesktopView.tsx). */
export interface NotesEmbedding {
    /** On screen. False while the person is elsewhere in the app: Notes stays
     *  mounted — queued edits keep replaying, live updates keep landing, an
     *  Undo keeps its window — but takes no keys and closes its menus. */
    active: boolean;
    /** Whether a window-level key press is Notes' at all. False while one of
     *  the app's own dialogs covers the view, when focus is in the app's
     *  chrome, or for a Púca hotkey. Asked only for keys Notes acts on. */
    ownsKey: (e: KeyboardEvent) => boolean;
    /** Sticky notes on the desktop (docs/STICKY_NOTES.md; the code is in
     *  components/sticky/, outside src/notes, so Notes' own page and its
     *  Android app never load it). Absent = none. */
    sticky?: NotesStickyEmbedding;
}

/** What NotesShell hands the sticky layer: Notes' own data and doors. */
export interface StickyContext {
    /** Every note, unfiltered. */
    cards: NoteCard[];
    /** Every kind of note has been read (the lists and every server's
     *  checklists), with no error: the set is complete. */
    ready: boolean;
    /** When each kind was last fetched (notesPrune.ts): a note is taken off
     *  the desktop for good only once fresh fetches by this page, a while
     *  apart, have all gone without it — never on one look, and never on a
     *  view restored from the device cache. */
    gens: PruneGens;
    actions: NoteActions;
    /** Bring Notes to the screen — at a note (`key`), or with the search box
     *  ready (`search`). */
    openInNotes: (key: string | null, search: boolean) => void;
}

export interface NotesStickyEmbedding {
    /** Draw the sticky note windows. */
    render: (ctx: StickyContext) => ReactNode;
    /** Put this note out on the desktop. */
    open: (key: string) => void;
    /** A note's key moved (an offline create replayed). */
    moved: (from: string, to: string) => void;
    /** Show Púca's window on the Notes view. */
    show: () => void;
}

interface NotesShellProps {
    /** Leave the account. Embedded, this is the app's own sign-out. */
    onSignOut: () => void;
    /** The token expired while offline: keep showing the cached notes. */
    expiredOffline?: boolean;
    /** Mounted inside the desktop app rather than as its own page. */
    embedded?: NotesEmbedding;
    /** The shell the page STARTED with, signed in — the app's cold start,
     *  not a shell a sign-in mounted later (NotesApp; useStartedSignedIn). */
    coldStart?: boolean;
}

export function NotesShell({ onSignOut, expiredOffline = false, embedded, coldStart = false }: NotesShellProps) {
    const location = useLocation();
    const navigate = useNavigate();
    const [params, setParams] = useSearchParams();
    // The query as the history holds it, not as the last render saw it
    // (useLiveRouteQuery.ts has the measurement).
    const liveRouteQuery = useLiveRouteQuery();
    const isEmbedded = embedded !== undefined;
    /** Notes is on screen: always on its own page; embedded, only while the
     *  view is the one showing. Off it, no shortcut runs. */
    const onScreen = !embedded || embedded.active;
    const ownsKey = embedded?.ownsKey;
    // The search text lives in state, NOT in the URL: it is typed against
    // decrypted note content, and the address bar and history are the one
    // store a sign-out cannot scrub. Only the open note's id rides the hash.
    const [query, setQueryState] = useState('');
    const openKey = params.get('note');

    const { cards: allCards, prefs, prefsReady, loading, error, tasksPending, complete: notesComplete, gens: notesGens } = useNoteCards();
    const actions = useNoteActions(allCards, prefs, prefsReady);
    const local = useNotesPrefs();
    const prefsSync = useNotesPrefsSync();
    // What a sign-out would lose, published for PÚCA's sign-out to ask about
    // too (api/notesCacheScrub.ts): a sign-out in either tab deletes it.
    useNotesUnsyncedFlag(useOutboxPending());
    const queuedDeletes = useQueuedListDeletes();
    useTaskEvents();
    useNotesCachePersistence();
    const now = useSyncExternalStore(subscribeHalfMinute, halfMinuteNow, halfMinuteNow);
    const coarse = useSyncExternalStore(subscribeCoarse, isCoarse, () => false);
    const canSnooze = useTaskFeature('snooze') === true;
    /** A Reminders row has the Date & repeat dialog open. */
    const [reminderModal, setReminderModal] = useState(false);
    const scheduleOnServer = useTaskFeature('schedule') === true;
    // What the composer can offer against THIS server. Read by the share
    // intake below as well as by the composer itself, so it is computed here
    // rather than beside the render.
    const composerContent = useMemo(
        () => ({ text: actions.content.features.body, pictures: actions.content.features.attachments, camera: coarse }),
        [actions.content.features.body, actions.content.features.attachments, coarse],
    );
    const contentRef = useRef(composerContent);
    useEffect(() => { contentRef.current = composerContent; }, [composerContent]);

    const [drawer, setDrawer] = useState(false);
    const [popup, setPopup] = useState<Popup | null>(null);
    const [help, setHelp] = useState(false);
    const [labelMgr, setLabelMgr] = useState(false);
    // "Ask your local model" (localModel/; the desktop app only): what was
    // picked, by key, and the setting's dialog. Off by default, and with it
    // off nothing offers to ask.
    const [ask, setAsk] = useState<{ keys: string[]; scope: string } | null>(null);
    const [llmSettings, setLlmSettings] = useState(false);
    const llmSupported = useLocalModelSupported();
    const llm = useLocalModelSettings();
    const llmOn = llmSupported && llm.enabled;
    const askModel = useCallback((picked: NoteCard[], scope: string) => {
        if (picked.length > 0) setAsk({ keys: picked.map(c => c.key), scope });
    }, []);
    const llmOpen = !!ask || llmSettings;
    const [sheet, setSheet] = useState(false);
    const [quickSignal, setQuickSignal] = useState(0);
    // What a shortcut, the quick tile, the widget or a share asked the
    // composer to open as. Nothing is saved until the user presses Done.
    const [composeIntent, setComposeIntent] = useState<ComposeIntent | null>(null);
    const composeSeq = useRef(0);
    // The ONE item a due notification came for (notes/native/): its note
    // opens and the row is flashed. Held in state, not the URL, so a reload
    // cannot replay a tap from hours ago.
    //
    // A TAP, not an id: `seq` counts them, so the same item coming due twice
    // in one page session — a repeat, or a snooze that fired again — is two
    // taps, and the second one opens the note as the first did.
    const [flashTap, setFlashTap] = useState<{ id: number; seq: number } | null>(null);
    const flashItem = flashTap?.id ?? null;
    const [pending, setPending] = useState<Pending | null>(null);
    // Embedded, the banner speaks for PÚCA's desktop notifications — its own
    // setting — not for the webview's permission, which inside the desktop
    // app is the notification plugin's stand-in and reads "denied" until
    // something asks (api/desktopNotify.ts).
    const [notif, setNotif] = useState<ReturnType<typeof notificationPermission>>(() => (isEmbedded ? desktopNotificationState() : notificationPermission()));
    const { contextMenu, showContextMenu, hideContextMenu } = useContextMenu();
    const searchRef = useRef<HTMLInputElement>(null);
    const cardEls = useRef(new Map<string, HTMLElement>());
    const registerEl = useCallback((key: string, el: HTMLElement | null) => {
        if (el) cardEls.current.set(key, el);
        else cardEls.current.delete(key);
    }, []);
    /** What a pager page that is NOT the active one registers with: nothing.
     *  A stable identity, so memo(NoteCard) can still skip renders. */
    const forgetEl = useCallback(() => { /* not the active page */ }, []);

    // --- View --------------------------------------------------------------------
    const path = location.pathname;
    const remindersView = path === '/reminders';
    const trashView = path === '/trash';
    const calendarView = path === '/calendar';
    const filter: NoteFilter = useMemo(() => {
        if (query.trim() && !remindersView) return { kind: 'search', query };
        if (path === '/archive') return { kind: 'archive' };
        const onLabel = labelFromPath(path);
        if (onLabel !== null) return { kind: 'label', label: onLabel };
        return { kind: 'all' };
    }, [path, query, remindersView]);

    // A delete waits in the undo window; until it commits the note is hidden.
    const bulk = useBulkPending(actions);
    const bulkHidden = bulk.hiddenKeys;
    const cards = useMemo(
        () => (pending?.kind === 'delete' ? allCards.filter(c => c.key !== pending.key) : allCards)
            .filter(c => !bulkHidden.has(c.key)),
        [allCards, pending, bulkHidden],
    );
    const cardsByKey = useMemo(() => new Map(cards.map(c => [c.key, c])), [cards]);
    const visible = useMemo(() => sortNoteCards(filterNotes(cards, filter), local.sort), [cards, filter, local.sort]);
    const { pinned, others } = useMemo(() => splitPinned(visible), [visible]);
    const labels = useMemo(() => allLabels(unhiddenNotes(cards)), [cards]);
    // --- Pages: All notes, then one per label (model/notesPages.ts) ----------------
    // The pager IS the grid on the routes it has pages for — `/` and
    // `/label/<name>`. Everywhere else (Reminders, Calendar, Archive, Trash,
    // a label that no longer exists, and any view with something in the
    // search box) the layout is exactly what it was, because none of those is
    // a page you can swipe to. With no labels there is one page and nothing
    // to swipe between, so the strip and the scroller stay out of the way.
    const pages = useMemo(() => pageRoutes(labels), [labels]);
    const pageIndex = useMemo(() => pageIndexForPath(path, labels), [path, labels]);
    const pagerOn = (filter.kind === 'all' || filter.kind === 'label')
        && pages.length > 1
        && hasPageForPath(path, labels);
    const goToPage = useCallback((i: number) => {
        setQueryState('');
        navigate(routeForIndex(i, labels));
    }, [navigate, labels]);
    // A swipe that settled on another page: REPLACE, so a flick through four
    // lists leaves one history entry, not four for the back button to undo.
    // It moves the PAGE and nothing else, so the query comes along: a card
    // tapped while the snap is still running opens its note (?note=, pushed)
    // before the scroll settles, and a bare label address here closed that
    // note again the moment the settle landed.
    const onPagerSettle = useCallback((i: number) => {
        navigate(routeForIndex(i, labels) + liveRouteQuery(), { replace: true });
    }, [navigate, labels, liveRouteQuery]);
    // How many notes carry each label, ARCHIVED INCLUDED — the label manager
    // exists because a filtered view can never reach those (filterNotes).
    const labelCounts = useMemo(() => {
        const m = new Map<string, number>();
        for (const c of cards) for (const l of c.labels) {
            const k = l.toLocaleLowerCase();
            m.set(k, (m.get(k) ?? 0) + 1);
        }
        return m;
    }, [cards]);
    // Bulk selection over what the grid shows, in the order it shows it.
    const gridOrder = useMemo(() => [...pinned, ...others], [pinned, others]);
    const selection = useNoteSelection({
        visible: gridOrder, actions, labels, bulk, grid: isGridPath(path), enabled: onScreen && !openKey, accept: ownsKey,
        onAsk: llmOn ? picked => askModel(picked, picked.length === 1 ? 'the selected note' : `${picked.length} selected notes`) : undefined,
    });
    const reminders = useMemo(() => groupReminders(cards, now), [cards, now]);
    const counts = useMemo(() => {
        const unhidden = unhiddenNotes(cards);
        return {
            notes: unhidden.filter(c => !c.archived).length,
            archived: unhidden.filter(c => c.archived).length,
        };
    }, [cards]);

    const openCard = openKey ? cardsByKey.get(openKey) ?? null : null;
    useEffect(() => {
        // The open note vanished (deleted elsewhere, left the server): drop the param.
        if (openKey && !loading && !openCard && cards.length > 0) {
            setParams(p => { p.delete('note'); return p; }, { replace: true });
        }
    }, [openKey, openCard, loading, cards.length, setParams]);

    // --- Navigation helpers ---------------------------------------------------------
    const go = useCallback((to: string) => { navigate(to); }, [navigate]);
    const setQuery = useCallback((q: string) => {
        setQueryState(q);
        if (q && (remindersView || calendarView)) navigate('/', { replace: true });
    }, [navigate, remindersView, calendarView]);
    const openNote = useCallback((card: NoteCard) => {
        setParams(p => { p.set('note', card.key); return p; });
    }, [setParams]);
    const closeNote = useCallback(() => {
        setParams(p => { p.delete('note'); return p; });
    }, [setParams]);
    // A note created offline replayed: keep it open under its real id.
    const stickyMoved = embedded?.sticky?.moved;
    const noteMoved = useCallback((from: string, to: string) => {
        setParams(p => { if (p.get('note') === from) p.set('note', to); return p; }, { replace: true });
        stickyMoved?.(from, to);
    }, [setParams, stickyMoved]);
    useNotesOutbox(noteMoved);

    // --- Opening the composer from outside the page -------------------------------------
    // A launcher shortcut, the quick-settings tile, the home-screen widget or
    // a share from another app. All four land here, in one place.
    const openCompose = useCallback((intent: Omit<ComposeIntent, 'seq'>) => {
        composeSeq.current += 1;
        setComposeIntent({ ...intent, seq: composeSeq.current });
        // The inline composer only exists at the top of the ALL page; the
        // phone's sheet is a portal and works from anywhere.
        if (isCoarse()) setSheet(true);
        else {
            // Any other view — Reminders, a label page, a search — would open
            // a composer nobody can see, so go to All first. (Before the
            // pager this read `!isGridPath(path)`, which let a label route
            // through to a QuickAdd that was not rendered there at all.)
            if (path !== '/' || query.trim()) { setQueryState(''); navigate('/'); }
            setQuickSignal(n => n + 1);
        }
    }, [navigate, path, query]);
    /** A New note waiting to become today's note (below). */
    const [dailyAsk, setDailyAsk] = useState<{ seq: number; until: number } | null>(null);
    const dailySeq = useRef(0);
    // A shortcut, the tile, the widget, an app sending the same intent
    // (MacroDroid, Tasker) or "Open Púca Notes to": ready to type, keyboard
    // up (QuickAdd, ComposeIntent.readyToType). Except a LAUNCH drained by a
    // shell a sign-in mounted: that request waited behind the sign-in page,
    // perhaps for hours, and the person's last act was typing a password —
    // it opens the composer as it always has, and the keyboard stays down.
    // `source` is absent for Open Púca Notes to, which only ever acts at the
    // app's own start or on a return to it.
    const onNativeCompose = useCallback((mode: ComposeMode, source?: NativeComposeSource) => {
        const readyToType = source !== 'launch' || coldStart;
        // New note, ready to type: today's note (below) — decided once the
        // notes are in, so an existing one is never missed for a second.
        if (mode === 'text' && readyToType) {
            dailySeq.current += 1;
            setDailyAsk({ seq: dailySeq.current, until: Date.now() + DAILY_WAIT_MS });
            return;
        }
        openCompose({ mode, readyToType });
    }, [openCompose, coldStart]);
    const composeTaken = useCallback(() => setComposeIntent(null), []);

    // --- Today's note (model/dailyNote.ts) -----------------------------------------------
    // New note ready to type — the launcher shortcut, the tile, the widget,
    // MacroDroid's intent, Open Púca Notes to — opens TODAY's note: the one
    // titled with today's date, caret at the end of its text, keyboard up;
    // or, if there is none yet, the composer with that title already in and
    // the caret in the text. The composer saves only on Done, and a title it
    // was opened with is not content (ComposeIntent.titleIsPrefill), so an
    // untouched one leaves no empty dated note behind.
    //
    // It WAITS for the notes: a cold start reads the request in
    // milliseconds, and deciding before the list arrives would open a second
    // note for a day that already has one.
    // Bounded, as a share is: offline with nothing cached the list never
    // comes, and the composer must still open.
    /** The open note's "caret at the end, keyboard up" request: which note,
     *  and a seq so the same note asked for twice is asked twice. Dropped
     *  once acted on (NoteEditor's onTyped). */
    const [typeTap, setTypeTap] = useState<{ key: string; seq: number } | null>(null);
    const typeTaken = useCallback(() => setTypeTap(null), []);
    const cardsRef = useRef(cards);
    useEffect(() => { cardsRef.current = cards; });
    useEffect(() => {
        if (!dailyAsk) return;
        const decide = () => {
            setDailyAsk(null);
            const now = new Date();
            const today = findDailyNote(cardsRef.current, now);
            if (today) {
                setTypeTap({ key: today.key, seq: dailyAsk.seq });
                openNote(today);
                return;
            }
            // What the page believes about note text, exactly as New note has
            // always decided (composeModeFor): a server that keeps none — or
            // one whose answer is not in — gets the checklist it always got,
            // with no date on it; a dated title is a daily NOTE's.
            if (!contentRef.current.text) { openCompose({ mode: 'text', readyToType: true }); return; }
            openCompose({ mode: 'text', readyToType: true, title: dailyTitle(now), titleIsPrefill: true });
        };
        if (!loading) { decide(); return; }
        const t = setTimeout(decide, Math.max(0, dailyAsk.until - Date.now()));
        return () => clearTimeout(t);
    }, [dailyAsk, loading, openCompose, openNote]);

    // "Open Púca Notes to" (the account menu, Android app only): at the
    // app's start, and on coming back after five minutes away, the composer
    // opens exactly as the New note / New list shortcut opens it — but only
    // over nothing. Everything below is something it must not open over;
    // the hook also looks at the page itself for any open dialog or menu.
    // `openKey`, not `openCard`: a note in the address is open even while
    // the notes are still loading and its editor is not drawn yet.
    const openToIdle = !openKey && !popup && !help && !labelMgr && !llmOpen && !sheet && !contextMenu && !drawer && !reminderModal
        && composeIntent === null && dailyAsk === null && !selection.active
        && !query.trim() && !remindersView && !trashView && !calendarView;
    const launchReports = useNotesOpenTo({
        enabled: isAndroidApp() && !isEmbedded,
        coldStart,
        openTo: local.openTo,
        idle: openToIdle,
        contentKnown: actions.content.featuresKnown === true,
        open: onNativeCompose,
    });

    // Share INTO Notes (Android): the composer opens with what arrived. A
    // picture this server cannot keep is refused out loud rather than
    // vanishing, which would look like the share never came.
    //
    // The decision WAITS for /notes/features. A share is normally a cold
    // start, and the native handoff beats that request every time: judged
    // against what the page knows at that instant, the picture would be
    // dropped and the user told this server cannot keep pictures when it can
    // (model/composeIntent's takeShare). The wait is bounded there
    // (SHARE_ASK_MS): offline this fetchQuery is PAUSED by react-query, not
    // failed, so it would otherwise never answer and the share — a one-shot —
    // would be lost in silence.
    const onShared = (shared: SharedIntoNotes) => {
        void takeShare(shared, {
            ensureContent: async () => {
                const f = await actions.content.ensureFeatures();
                return f ? { text: f.body, pictures: f.attachments } : null;
            },
            fallback: () => contentRef.current,
            open: openCompose,
            refusePicture: () => pushMessageToast({ title: 'This server can’t keep pictures in a note, so the shared picture wasn’t added.' }),
        });
    };
    useNativeShareIn(onShared, launchReports.share);

    // --- Reminders loop + notifications -------------------------------------------------
    // Android app: native alarms own firing, open or closed (notes/native/).
    // Embedded: none — Chat runs the page's one loop.
    useNotesReminderLoop(go, onNativeCompose, !isEmbedded, launchReports.nav);

    // A due notification that named ONE item: take the id off the URL at
    // once (a one-shot — a reload must not replay it), then, once the notes
    // are loaded, open that item's note. An id that is stale by the time of
    // the tap — completed, deleted, in a note this account lost — falls back
    // to Reminders and never opens a blank editor.
    const itemParam = params.get('item');
    useEffect(() => {
        const raw = Number(itemParam);
        if (!raw || raw <= 0) return;
        // eslint-disable-next-line react-hooks/set-state-in-effect
        setFlashTap(prev => ({ id: raw, seq: (prev?.seq ?? 0) + 1 }));
        setParams(p => { p.delete('item'); return p; }, { replace: true });
    }, [itemParam, setParams]);
    // ONCE PER TAP. `cards` changes identity on every refetch, and without
    // this the effect re-set `note` after the user had closed the note — the
    // flashed note re-opened itself for as long as the flash lasted. Found by
    // the walk. Keyed on the tap's `seq` and not on the item's id, because a
    // repeat or a snooze brings the SAME id round again and that tap must
    // open the note just as the first one did.
    const flashResolved = useRef(-1);
    const flashSeq = flashTap?.seq ?? -1;
    useEffect(() => {
        if (!flashItem || loading || cards.length === 0) return;
        if (flashResolved.current === flashSeq) return;
        const card = cards.find(c => (c.tasks ?? []).some(t => t.id === flashItem));
        if (card) {
            flashResolved.current = flashSeq;
            setParams(p => { p.set('note', card.key); return p; }, { replace: true });
        } else if (!tasksPending) {
            // Every note's items are in: the id is stale (completed, deleted,
            // a note this account lost). Stay on Reminders.
            flashResolved.current = flashSeq;
            // eslint-disable-next-line react-hooks/set-state-in-effect
            setFlashTap(null);
        }
    }, [flashItem, flashSeq, loading, tasksPending, cards, setParams]);
    useEffect(() => {
        if (!flashTap) return;
        // Long enough to see, short enough that a later render (or going
        // back) does not show it a second time. Per TAP: the next one gets
        // its own four seconds.
        const t = setTimeout(() => setFlashTap(null), 4000);
        return () => clearTimeout(t);
    }, [flashTap]);
    // The browser/desktop half of the same tap: notifyTasksDue carries the
    // due ids on its event (api/desktopNotify.ts, and the merge note beside
    // onOpenReminders). Embedded, the event is Chat's: it has one owner.
    useEffect(() => (isEmbedded ? undefined : onOpenReminders(navigate)), [navigate, isEmbedded]);
    const placeItems = usePlaceReminderItems(cards);
    // Settings' toggle is the other way to change the desktop setting.
    useEffect(() => {
        if (!isEmbedded) return;
        const sync = () => setNotif(desktopNotificationState());
        window.addEventListener('settingsChanged', sync);
        return () => window.removeEventListener('settingsChanged', sync);
    }, [isEmbedded]);
    const enableNotifications = async () => {
        if (isEmbedded) { setNotif(await enableDesktopNotifications()); return; }
        if (typeof Notification === 'undefined') return;
        await Notification.requestPermission();
        setNotif(notificationPermission());
    };

    // --- Undo-able actions ------------------------------------------------------------------
    const pendingRef = useRef<Pending | null>(null);
    useEffect(() => { pendingRef.current = pending; }, [pending]);
    const commitPending = useCallback((p: Pending | null) => {
        if (!p) return;
        if (p.kind === 'delete') void actions.deleteNote(p.ref);
        // An archive already took effect; expiry just drops the undo.
    }, [actions]);
    // Leaving the shell (sign-out) commits whatever was pending.
    useEffect(() => () => { commitPending(pendingRef.current); }, [commitPending]);

    const tokenSeq = useRef(0);
    const deleteWithUndo = (card: NoteCard) => {
        if (card.ref.kind !== 'list') return;
        commitPending(pendingRef.current);
        if (openKey === card.key) closeNote();
        // Where the server has a trash the move happens NOW and Undo restores;
        // otherwise the delete waits out the undo window, as before.
        if (actions.content.trashEnabled) {
            // A failure is reported by the data layer, once (notesQueries.ts
            // deleteNote); offline the move is queued and Undo queues behind it.
            void actions.deleteNote(card.ref).then(ok => {
                if (ok) setPending({ kind: 'trash', key: card.key, ref: card.ref, title: card.title, token: ++tokenSeq.current });
            });
            return;
        }
        setPending({ kind: 'delete', key: card.key, ref: card.ref, title: card.title, token: ++tokenSeq.current });
    };
    const archiveWithUndo = useCallback((card: NoteCard, archived: boolean) => {
        commitPending(pendingRef.current);
        actions.setArchived(card.ref, archived);
        if (archived) setPending({ kind: 'archive', key: card.key, ref: card.ref, title: card.title, token: ++tokenSeq.current });
        else setPending(null);
    }, [actions, commitPending]);
    // The label manager rewrote the whole label map in one write. Undo puts
    // the snapshot back; and if the view we are looking at WAS that label, the
    // route has to follow, or the grid silently empties under a stale heading.
    const onLabelChanged = useCallback((from: string, to: string | null, before: Record<string, string[]>) => {
        commitPending(pendingRef.current);
        // Undo restores the map, so the label we were looking at exists again
        // — and the route we were moved off is the only one that shows it.
        // Without this, Undo leaves you on /label/<new name> after the new
        // name has ceased to exist: an empty grid under a heading naming a
        // label that is no longer in the rail.
        // From the ROUTE, not from `filter`: `filter` reports kind 'search'
        // the moment the search box has text, even while the URL is still
        // /label/<name>. Read through the filter, a rename made with a search
        // active moved nothing — and the user was left on a route naming a
        // label that had just ceased to exist, with Undo unable to bring the
        // view back either.
        const leaving = isLabelRoute(path, from);
        setPending({
            kind: 'labels',
            message: to === null ? `Removed “${from}” from every note` : `Renamed “${from}” to “${to}”`,
            snapshot: before,
            returnTo: leaving ? path : null,
            token: ++tokenSeq.current,
        });
        if (leaving) go(to === null ? '/' : `/label/${encodeURIComponent(to)}`);
    }, [commitPending, go, path]);

    const undoPending = () => {
        const p = pendingRef.current;
        if (!p) return;
        if (p.kind === 'archive') actions.setArchived(p.ref, false);
        if (p.kind === 'trash') void actions.restoreNote(p.ref);
        if (p.kind === 'labels') {
            restoreLabels(p.snapshot);
            if (p.returnTo) go(p.returnTo);
        }
        setPending(null);
    };
    const expirePending = () => {
        commitPending(pendingRef.current);
        setPending(null);
    };

    // --- Sticky notes (embedded in the desktop app) -------------------------------------------
    // A sticky note's Open in Notes, Ctrl+H and Ctrl+F: Púca's window comes
    // up on Notes, and then the note opens or the search box takes the
    // focus — once Notes is on screen, which is a render or two away.
    const [stickyAsk, setStickyAsk] = useState<{ key: string | null; search: boolean; seq: number } | null>(null);
    const stickyShow = embedded?.sticky?.show;
    const openInNotes = useCallback((key: string | null, search: boolean) => {
        stickyShow?.();
        setStickyAsk(a => ({ key, search, seq: (a?.seq ?? 0) + 1 }));
    }, [stickyShow]);
    useEffect(() => {
        if (!stickyAsk || !onScreen) return;
        const ask = stickyAsk;
        // eslint-disable-next-line react-hooks/set-state-in-effect -- the ask is spent the moment Notes is on screen to take it
        setStickyAsk(null);
        if (ask.search) {
            setQueryState('');
            navigate('/');
            window.setTimeout(() => searchRef.current?.focus(), 0);
        } else if (ask.key) {
            const key = ask.key;
            setParams(p => { p.set('note', key); return p; });
        }
    }, [stickyAsk, onScreen, navigate, setParams]);
    const stickyContext = useMemo<StickyContext>(
        () => ({ cards: allCards, ready: notesComplete && !error, gens: notesGens, actions, openInNotes }),
        [allCards, notesComplete, error, notesGens, actions, openInNotes],
    );

    // --- Card menu -----------------------------------------------------------------------------
    // In the Notes Android shell `/` is this very page, so there is nothing to
    // open; on the web it is Púca, one origin over. Embedded, Notes is IN Púca.
    const pucaHref = isMobile() || isEmbedded || isIosStandalone() ? null : `${window.location.origin}/`;
    const copyAsText = async (card: NoteCard) => {
        try {
            await navigator.clipboard.writeText(noteToMarkdown(card));
            pushMessageToast({ title: 'Copied as text' });
        } catch {
            pushMessageToast({ title: 'Couldn’t write to the clipboard' });
        }
    };
    const duplicate = async (card: NoteCard) => {
        // A note holding something this device cannot read is not copied at
        // all, rather than copied with the unreadable part missing (the same
        // choice "Hide checkboxes" makes).
        const refusal = copyRefusal(copyBlockersOf(card));
        if (refusal) { pushMessageToast({ title: refusal }); return; }
        const plan = copyPlanOf(card, { schedules: !!scheduleOnServer });
        const ref = await actions.copyNote(plan);
        if (ref) {
            // The copy takes the note's colour and labels, but is never
            // pinned and never lands in the archive: a copy is made to be
            // looked at now.
            if (card.color !== 'default') actions.setColor(ref, card.color);
            if (card.labels.length > 0) actions.setLabels(ref, card.labels);
            pushMessageToast({ title: plan.files > 0 ? 'Copied — pictures and all' : 'Copied' });
            setParams(p => { p.set('note', `${ref.kind}:${ref.id}`); return p; });
        }
    };
    const menuFor = (card: NoteCard, anchor: HTMLElement): ContextMenuItem[] => {
        const el = cardEls.current.get(card.key) ?? anchor;
        // Moves step among the cards RENDERED beside this one — its own
        // section (pinned or others) — never the unsplit order, where a
        // one-slot move could swap with a card drawn in the other section:
        // nothing visible changes, yet Púca's tab bar is rewritten.
        const section = card.pinned ? pinned : others;
        const visibleKeys = section.map(c => c.key);
        const fullKeys = allCards.map(c => c.key);
        const canMove = canReorder(local.sort, filter.kind) && section.length > 1;
        const move = (target: 'top' | 'up' | 'down' | 'bottom') => {
            const next = moveNoteInOrder(fullKeys, visibleKeys, card.key, target);
            if (next) actions.reorderNotes(next);
        };
        const items: ContextMenuItem[] = [
            { id: 'open', label: 'Open', icon: 'note', onClick: () => openNote(card) },
            { id: 'pin', label: card.pinned ? 'Unpin' : 'Pin', icon: 'pin', onClick: () => actions.togglePin(card.ref) },
            { id: 'color', label: 'Colour…', icon: 'palette', onClick: () => setPopup({ kind: 'color', key: card.key, anchor: el }) },
            { id: 'labels', label: 'Labels…', icon: 'tag', onClick: () => setPopup({ kind: 'labels', key: card.key, anchor: el }) },
            { id: 'archive', label: card.archived ? 'Unarchive' : 'Archive', icon: 'archive', onClick: () => archiveWithUndo(card, !card.archived) },
            { id: 'sep1', label: '', separator: true },
        ];
        if (canMove) {
            items.push(
                { id: 'move-top', label: 'Move to top', icon: 'arrow-up-circle', onClick: () => move('top') },
                { id: 'move-up', label: 'Move up', icon: 'chevron-up', onClick: () => move('up') },
                { id: 'move-down', label: 'Move down', icon: 'chevron-down', onClick: () => move('down') },
                { id: 'move-bottom', label: 'Move to bottom', icon: 'arrow-down-circle', onClick: () => move('bottom') },
                { id: 'sep2', label: '', separator: true },
            );
        }
        items.push(
            { id: 'copy-text', label: 'Copy as text', icon: 'copy', onClick: () => { void copyAsText(card); } },
            // The better version of the same intent: Copy-as-text's destination
            // is the clipboard and a plaintext paste; this one re-encrypts for
            // the channel or person it names, and asks before it does.
            { id: 'send-puca', label: 'Send to Púca…', icon: 'send', onClick: () => setPopup({ kind: 'send', key: card.key }) },
            { id: 'duplicate', label: 'Make a copy', icon: 'file-text', onClick: () => { void duplicate(card); } },
        );
        if (llmOn) items.push({ id: 'ask-model', label: 'Ask your local model…', icon: 'sparkle', onClick: () => askModel([card], 'this note') });
        if (canShareNotes()) items.push({ id: 'share', label: 'Share…', icon: 'upload', onClick: () => { void shareNote(card); } });
        const sticky = embedded?.sticky;
        if (sticky) items.push({ id: 'sticky', label: 'Open as sticky note', icon: 'sticky', onClick: () => sticky.open(card.key) });
        if (pucaHref) {
            items.push({ id: 'puca', label: 'Open in Púca', icon: 'pop-out', onClick: () => window.open(pucaHref, '_blank', 'noopener') });
        }
        if (card.ref.kind === 'list') {
            items.push(
                { id: 'sep3', label: '', separator: true },
                { id: 'rename', label: 'Rename', icon: 'pencil', onClick: () => openNote(card) },
            );
            // The note's own reminder lives in its footer (a date needs a
            // picker, which a context menu has nowhere to put), so this is a
            // signpost to it — the same shape as Rename above.
            if (actions.content.features.noteReminders) {
                items.push({
                    id: 'remind',
                    label: card.dueAt || card.schedule ? 'Reminder…' : 'Remind me…',
                    icon: 'clock',
                    onClick: () => openNote(card),
                });
            }
            // Notes to self cannot go to the trash (the server refuses it), so
            // it is not offered rather than offered and failing.
            if (!(actions.content.trashEnabled && actions.content.isSelfList(card.ref.id))) {
                items.push({ id: 'delete', label: actions.content.trashEnabled ? 'Move to trash' : 'Delete note', icon: 'trash', danger: true, onClick: () => deleteWithUndo(card) });
            }
        }
        return items;
    };
    // Drag to reorder, same three conditions as the menu's Move items plus
    // "this section is one column", which is list view (grid view is columns
    // on a phone too). The drop goes through
    // actions.reorderNotes like the menu does, so it inherits the two refusals
    // in savePrefs (prefs not read, trash not settled) and keepHiddenSlots.
    const canDrag = canDragReorder(local.sort, filter.kind, local.view);
    const onDropReorder = useCallback((section: GridSection, nextVisible: string[]) => {
        const visible = (section === 'pinned' ? pinned : others).map(c => c.key);
        const next = applyVisibleOrder(allCards.map(c => c.key), visible, nextVisible);
        if (next) actions.reorderNotes(next);
    }, [allCards, pinned, others, actions]);

    // Stable identities, so memo(NoteCard) can actually skip renders: the
    // menu builder closes over the current view and is read through a ref.
    const menuForRef = useRef(menuFor);
    useEffect(() => { menuForRef.current = menuFor; });
    const onMenu = useCallback((e: React.MouseEvent, card: NoteCard, anchor: HTMLElement) => {
        showContextMenu(e, menuForRef.current(card, anchor));
    }, [showContextMenu]);
    const onPickColor = useCallback((card: NoteCard, anchor: HTMLElement) => setPopup({ kind: 'color', key: card.key, anchor }), []);
    const onPickLabels = useCallback((card: NoteCard, anchor: HTMLElement) => setPopup({ kind: 'labels', key: card.key, anchor }), []);
    const onLabelClick = useCallback((l: string) => { setQuery(''); go(`/label/${encodeURIComponent(l)}`); }, [setQuery, go]);

    // --- Composer --------------------------------------------------------------------------------
    const createNote = async (title: string, items: string[], extra?: NoteExtras): Promise<boolean> => {
        let ref: NoteRef | null;
        try {
            ref = await actions.createNote(title, items, extra);
        } catch (err) {
            if (!(err instanceof NoteMayExistError)) throw err;
            // Its own words, and only those: the line below says the note
            // was not saved, which is not known of this one.
            pushMessageToast({ title: err.message });
            return false;
        }
        if (!ref) {
            pushMessageToast({ title: 'Couldn’t save the note — check your connection. Your text is still here.' });
            return false;
        }
        return true;
    };

    // --- Shortcuts ---------------------------------------------------------------------------------
    useNotesShortcuts({
        onSearch: () => searchRef.current?.focus(),
        onNew: () => { if (isCoarse()) setSheet(true); else setQuickSignal(n => n + 1); },
        onHelp: () => setHelp(true),
        onRefresh: () => { void actions.refreshAll(); },
        // A dialog opened from a Reminders row is none of the shell's own
        // popups, and hotkeys.isEditableTarget says false for a <select> —
        // without this, `c` and `r` fire behind the open schedule editor.
    }, onScreen && !openCard && !popup && !help && !sheet && !contextMenu && !labelMgr && !llmOpen && !reminderModal, ownsKey);

    // Embedded and switched away from: the shell's own menus and pickers
    // close, as any menu does when you click elsewhere. Each holds a capture-
    // phase Escape that stops the event, so one left open behind the chat
    // would swallow the chat's Escape; and nothing half-chosen waits to
    // reappear. The open note, the composer and an Undo stay as they were.
    const [wasOnScreen, setWasOnScreen] = useState(onScreen);
    if (wasOnScreen !== onScreen) {
        setWasOnScreen(onScreen);
        if (!onScreen) {
            setPopup(null);
            setHelp(false);
            setLabelMgr(false);
            setDrawer(false);
            hideContextMenu();
        }
    }

    // --- Account -------------------------------------------------------------------------------------
    const username = (() => {
        const t = getToken();
        const u = t ? decodeJwtPayload(t)?.username : null;
        return typeof u === 'string' && u ? u : 'you';
    })();
    const signOutEverywhere = async () => {
        if (!await askConfirm('Sign out of every device? Every phone and computer signed in to this account will need to sign in again.')) return;
        // Last chance for colours and labels while this session still works.
        if (prefsUnsynced()) await flushNotesPrefs();
        try {
            await logoutEverywhere();
        } catch {
            pushMessageToast({ title: 'Couldn’t reach the server — signed out here only' });
        }
        onSignOut();
    };
    const exportMd = () => { void exportNotes(cards, 'md'); };
    const exportJson = () => { void exportNotes(cards, 'json'); };

    // --- One page of the pager ---------------------------------------------------------
    // The same pipeline the single grid has always used — filterNotes, the
    // shell's sort, splitPinned — run for the page's own filter. The ACTIVE
    // page reuses what the shell already computed for the route, so nothing
    // is filtered twice and the selection, the drag and the card menu keep
    // reading exactly one list.
    //
    // A page that is not active is a passenger: it registers no card elements
    // (one map, keyed by note — a neighbour would overwrite the active page's
    // entry and anchor the colour popover to an off-screen card), offers no
    // drag and shows no selection.
    const pageContent = (page: NotesPage, live: boolean, active: boolean) => {
        if (!live) return null;
        const pageFilter: NoteFilter = page.key === ALL_PAGE_KEY ? { kind: 'all' } : { kind: 'label', label: page.label };
        const split = active ? { pinned, others } : splitPinned(sortNoteCards(filterNotes(cards, pageFilter), local.sort));
        return (
            <>
                {page.key === ALL_PAGE_KEY
                    /* The sheet takes the payload when it is open; the inline
                       card is still mounted behind it on a phone. */
                    ? <QuickAdd onCreate={createNote} openSignal={quickSignal} content={composerContent} initial={sheet ? null : composeIntent} onInitialUsed={composeTaken} />
                    : <LabelHeading label={page.label} onAsk={llmOn ? () => askModel([...split.pinned, ...split.others], `the label “${page.label}”`) : undefined} />}
                <NoteGrid
                    pinned={split.pinned}
                    others={split.others}
                    filter={pageFilter}
                    view={local.view}
                    loading={loading}
                    actions={actions}
                    now={now}
                    compactTools={coarse}
                    onOpen={openNote}
                    onMenu={onMenu}
                    onPickColor={onPickColor}
                    onPickLabels={onPickLabels}
                    onLabelClick={onLabelClick}
                    onArchive={archiveWithUndo}
                    registerEl={active ? registerEl : forgetEl}
                    canDrag={active && canDrag}
                    onDropReorder={active ? onDropReorder : undefined}
                    selected={active ? selection.selected : undefined}
                    onSelect={active ? selection.onSelect : undefined}
                />
            </>
        );
    };

    const popupCard = popup && popup.kind !== 'account' ? cardsByKey.get(popup.key) ?? null : null;
    const offline = error !== null && error !== undefined && isNetworkError(error);

    return (
        <div className={`notes-app${isEmbedded ? ' embedded' : ''}`}>
            {!isEmbedded && <IdentityBanner onSignOut={onSignOut} />}
            {/* Notes seals shared channel checklists under channel keys too;
                embedded, the app's own banner shows it. */}
            {!isEmbedded && <HiddenRecipientBanner />}
            <NotesTopBar
                ref={searchRef}
                query={query}
                onQueryChange={setQuery}
                onClearQuery={() => setQuery('')}
                view={local.view}
                onToggleView={() => setNotesView(local.view === 'grid' ? 'list' : 'grid')}
                refreshing={tasksPending && cards.length > 0}
                onRefresh={() => { void actions.refreshAll(); }}
                onMenu={() => setDrawer(d => !d)}
                onHome={() => { setQuery(''); go('/'); }}
                accountInitial={username.slice(0, 1)}
                onAccount={anchor => setPopup({ kind: 'account', anchor })}
            />
            {/* The Android app's "new app" strip: its own row, never over the top bar. */}
            <NotesUpdateStripSlot />
            <div className="notes-body">
                <NotesRail
                    filter={remindersView ? { kind: 'reminders' } : trashView ? { kind: 'trash' } : calendarView ? { kind: 'calendar' } : filter}
                    trashEnabled={actions.content.trashEnabled}
                    labels={labels}
                    reminderBadge={reminderBadgeCount(reminders)}
                    counts={counts}
                    open={drawer}
                    onClose={() => setDrawer(false)}
                    onNavigate={to => { setQuery(''); go(to); }}
                    onEditLabels={() => setLabelMgr(true)}
                    version={__APP_VERSION__}
                    inPuca={isEmbedded}
                />
                <main className={`notes-main ${pagerOn ? 'pager' : ''}`}>
                    <div className="notes-main-inner">
                        {/* The status area, above the tab strip and outside the
                            pager: it is about the whole account, not one list.
                            Wrapped so it can keep the side padding the pager
                            takes off .notes-main (notes.css). */}
                        <div className="notes-banners">
                            {offline && (
                                <div className="notes-status offline" role="status">
                                    <WarningIcon /> You appear to be offline — showing what was loaded last.
                                    <button type="button" onClick={() => { void actions.refreshAll(); }}>Retry</button>
                                </div>
                            )}
                            <PrefsSyncBanner status={prefsSync} />
                            {expiredOffline && <ExpiredOfflineBanner />}
                            <OutboxBanner />
                            {error != null && !offline && (
                                <div className="notes-status error" role="alert">
                                    <WarningIcon /> Couldn’t load your notes: {error instanceof Error ? error.message : String(error)}
                                    <button type="button" onClick={() => { void actions.refreshAll(); }}>Retry</button>
                                </div>
                            )}
                        </div>
                        {trashView ? (
                            <TrashView content={actions.content} restoreNote={actions.restoreNote} queuedDeletes={queuedDeletes} />
                        ) : remindersView ? (
                            <RemindersView
                                groups={reminders}
                                actions={actions}
                                now={now}
                                onOpen={openNote}
                                notificationsState={notif}
                                onEnableNotifications={() => { void enableNotifications(); }}
                                inPucaDesktop={isEmbedded}
                                nativeBanner={<NativeReminderBanners />}
                                placeItems={placeItems}
                                canSnooze={canSnooze}
                                flashTaskId={flashItem}
                                canSchedule={scheduleOnServer}
                                onModal={setReminderModal}
                            />
                        ) : calendarView ? (
                            <CalendarView
                                cards={cards}
                                actions={actions}
                                now={now}
                                onOpenNote={key => setParams(p => { p.set('note', key); return p; })}
                                shortcutsEnabled={onScreen && !openCard && !popup && !help && !sheet && !contextMenu && !labelMgr && !llmOpen}
                                acceptKey={ownsKey}
                            />
                        ) : pagerOn ? (
                            <>
                                <NotesPagesTabs pages={pages} index={pageIndex} onSelect={goToPage} />
                                <NotesPager pages={pages} index={pageIndex} onSettle={onPagerSettle}>
                                    {pageContent}
                                </NotesPager>
                            </>
                        ) : (
                            <>
                                {/* The sheet takes the payload when it is open; the inline
                                    card is still mounted behind it on a phone. */}
                                {filter.kind === 'all' && <QuickAdd onCreate={createNote} openSignal={quickSignal} content={composerContent} initial={sheet ? null : composeIntent} onInitialUsed={composeTaken} />}
                                {filter.kind === 'label' && <LabelHeading label={filter.label} onAsk={llmOn ? () => askModel([...pinned, ...others], `the label “${filter.label}”`) : undefined} />}
                                {filter.kind === 'archive' && <h1 className="notes-section-title">Archive</h1>}
                                {filter.kind === 'search' && <h1 className="notes-section-title">Results for “{filter.query}”</h1>}
                                <NoteGrid
                                    pinned={pinned}
                                    others={others}
                                    filter={filter}
                                    view={local.view}
                                    loading={loading}
                                    actions={actions}
                                    now={now}
                                    compactTools={coarse}
                                    onOpen={openNote}
                                    onMenu={onMenu}
                                    onPickColor={onPickColor}
                                    onPickLabels={onPickLabels}
                                    onLabelClick={onLabelClick}
                                    onArchive={archiveWithUndo}
                                    registerEl={registerEl}
                                    canDrag={canDrag}
                                    onDropReorder={onDropReorder}
                                    selected={selection.selected}
                                    onSelect={selection.onSelect}
                                />
                            </>
                        )}
                    </div>
                </main>
            </div>

            {!remindersView && !trashView && !calendarView && (
                <button type="button" className="notes-fab" aria-label="New note" title="New note" onClick={() => setSheet(true)}>
                    <PlusIcon />
                </button>
            )}
            {sheet && <QuickAdd sheet onCreate={createNote} onDismiss={() => setSheet(false)} content={composerContent} initial={composeIntent} onInitialUsed={composeTaken} />}

            {openCard && (
                <NoteEditor
                    key={openCard.key}
                    card={openCard}
                    actions={actions}
                    onClose={closeNote}
                    onMenu={onMenu}
                    onPickColor={onPickColor}
                    onPickLabels={onPickLabels}
                    onArchive={archiveWithUndo}
                    onSendToPuca={() => setPopup({ kind: 'send', key: openCard.key })}
                    pucaHref={pucaHref}
                    escapeBlocked={!onScreen || !!popup || !!contextMenu || help || labelMgr || llmOpen}
                    acceptKey={ownsKey}
                    flashTaskId={flashItem}
                    query={filter.kind === 'search' ? filter.query : undefined}
                    typeSignal={typeTap?.key === openCard.key ? typeTap.seq : 0}
                    onTyped={typeTaken}
                    onOpenSticky={embedded?.sticky ? () => embedded.sticky?.open(openCard.key) : undefined}
                    onAskModel={llmOn ? () => askModel([openCard], 'this note') : undefined}
                />
            )}

            {popup?.kind === 'color' && popupCard && (
                <Popover anchor={popup.anchor} onClose={() => setPopup(null)} label="Note colour">
                    <h4>Colour</h4>
                    <ColorPicker value={popupCard.color} onChange={c => actions.setColor(popupCard.ref, c)} />
                </Popover>
            )}
            {popup?.kind === 'labels' && popupCard && (
                <Popover anchor={popup.anchor} onClose={() => setPopup(null)} label="Note labels">
                    <LabelPicker all={labels} value={popupCard.labels} onChange={ls => actions.setLabels(popupCard.ref, ls)} />
                </Popover>
            )}
            {popup?.kind === 'send' && popupCard && (
                <SendToPucaSheet
                    card={popupCard}
                    onClose={() => setPopup(null)}
                    onSent={where => pushMessageToast({ title: `Sent to ${where}` })}
                />
            )}
            {popup?.kind === 'account' && (
                <Popover anchor={popup.anchor} onClose={() => setPopup(null)} label="Account">
                    <AccountMenu
                        username={username}
                        sort={local.sort}
                        onSort={s => setNotesSort(s)}
                        openTo={local.openTo}
                        onOpenTo={o => setNotesOpenTo(o)}
                        times={local.times}
                        onTimes={patch => setReminderTimes(patch)}
                        onExportMarkdown={() => { setPopup(null); exportMd(); }}
                        onExportJson={() => { setPopup(null); exportJson(); }}
                        onShare={canShareNotes() ? () => { setPopup(null); void shareNotes(cards); } : undefined}
                        onHelp={() => { setPopup(null); setHelp(true); }}
                        onSignOut={() => { setPopup(null); onSignOut(); }}
                        onSignOutEverywhere={() => { setPopup(null); void signOutEverywhere(); }}
                        inPuca={isEmbedded}
                        onLocalModel={llmSupported ? () => { setPopup(null); setLlmSettings(true); } : undefined}
                    />
                </Popover>
            )}
            {help && <ShortcutsHelp onClose={() => setHelp(false)} />}
            {ask && llmOn && (
                <AskLocalModel
                    cards={ask.keys.map(k => cardsByKey.get(k)).filter((c): c is NoteCard => !!c)}
                    scope={ask.scope}
                    settings={llm}
                    onClose={() => setAsk(null)}
                    onAddAsNote={async (title, body) => {
                        try {
                            return (await actions.createNote(title, [], { body })) !== null;
                        } catch {
                            return false;
                        }
                    }}
                    onOpenSettings={() => { setAsk(null); setLlmSettings(true); }}
                    onToast={title => pushMessageToast({ title })}
                />
            )}
            {llmSettings && <LocalModelSettingsDialog onClose={() => setLlmSettings(false)} />}
            {labelMgr && (
                <LabelManager
                    labels={labels}
                    counts={labelCounts}
                    onClose={() => setLabelMgr(false)}
                    onChanged={onLabelChanged}
                />
            )}

            {contextMenu && (
                <ContextMenu items={contextMenu.items} position={contextMenu.position} onClose={hideContextMenu} />
            )}

            {pending && (
                <UndoBar
                    token={pending.token}
                    message={pending.kind === 'labels' ? pending.message
                        : pending.kind === 'delete' ? `Deleted “${pending.title}”`
                            : pending.kind === 'trash' ? `Moved “${pending.title}” to the trash`
                                : `Archived “${pending.title}”`}
                    onUndo={undoPending}
                    onExpire={expirePending}
                />
            )}
            {selection.bar}
            {selection.undo}
            {/* Embedded, Chat's MessageToasts is the bus's one sink. */}
            {!isEmbedded && <MessageToasts />}
            {embedded?.sticky?.render(stickyContext)}
        </div>
    );
}

/** A label page's heading, with "Ask your local model" about the notes on
 *  it when that is on (the desktop app; localModel/). */
function LabelHeading({ label, onAsk }: { label: string; onAsk?: () => void }) {
    if (!onAsk) return <h1 className="notes-section-title">Label: {label}</h1>;
    return (
        <div className="notes-section-head">
            <h1 className="notes-section-title">Label: {label}</h1>
            <button type="button" className="notes-iconbtn" aria-label={`Ask your local model about the notes labelled ${label}`} title="Ask your local model" onClick={onAsk}>
                <SparkleIcon />
            </button>
        </div>
    );
}
