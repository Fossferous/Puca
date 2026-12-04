/**
 * The open note: Púca's TaskTree, with every callback wired, inside a Notes
 * frame (title, chips, add-item row ON TOP like Púca's Tasks editor — a
 * bottom-docked input sits under the Android keyboard — and the Notes tools
 * in a footer). This is the "shares task layouts" requirement made literal:
 * the rows, the nesting, the drag/nest gesture, due editor, attachments and
 * completed section are the same component Púca renders.
 *
 * Portaled to document.body — or, inside the desktop app, to the Notes
 * view's own layer (components/portalTarget.ts): a modal on desktop,
 * full-screen on a phone (notes.css), and never inside the drawer's transform.
 *
 * Escape closes the editor — but only when it was not aimed at an input:
 * TaskTree's inline item editor cancels on Escape WITHOUT stopping
 * propagation (its other three editors do), so a window-level close would
 * swallow that cancel. isEditableTarget is the guard.
 */
import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, useSyncExternalStore } from 'react';
import { createPortal } from 'react-dom';
import { coveredAt, useLayerOnScreen, usePortalTarget } from '../../components/portalTarget';
import { type Task } from '../../api/tasks';
import { currentUserIdFromToken } from '../../api/auth';
import { isEditableTarget } from '../../api/hotkeys';
import { isUndecryptable } from '../../api/decryptMarkers';
import { assignTaskPlace } from '../../api/taskPlaces';
import { deleteFiles } from '../../api/listContent';
import { fileIdsOf } from '../../api/noteMedia';
import { TaskTree } from '../../components/TaskTree';
import { NoteLinkText } from '../../components/NoteLinkText';
import {
    ArchiveIcon, ChevronDownIcon, ChevronUpIcon, CloseIcon, LockIcon, MembersIcon, MoreVerticalIcon, PaletteIcon, PinIcon, PlusIcon, PopOutIcon,
    RefreshIcon, SearchIcon, SendIcon, SparkleIcon, StickyNoteIcon, TagIcon, WarningIcon,
} from '../../components/Icons';
import { PERM, hasPerm } from '../../api/permissionBits';
import { MAX_ITEM_LENGTH, MAX_TITLE_LENGTH, type NoteCard } from '../model/notesModel';
import { findRanges, searchTerms } from '../model/noteSearch';
import { Highlight } from './Highlight';
import { MARK_SELECTOR, useMarkCount } from './useMarkCount';
import { type NoteActions, useNoteTasks } from '../model/notesQueries';
import { useReminderTimes } from '../model/notesPrefs';
import { NoteContentSection } from './NoteContentSection';
import { ListActionsMenu } from './ListActionsMenu';
import { type PasteAnswers, usePasteItems } from '../../components/usePasteItems';
import { readableAttachmentsOf, recreateSubtree } from '../model/noteContent';
import { pushMessageToast } from '../../components/messageToastBus';
import { useEditorUndo } from './useEditorUndo';
import { useTaskFeature } from '../../api/taskFeatures';
import { NoteDueChip, NoteReminderControl } from '../../components/schedule/NoteReminderControl';
import { halfMinuteNow, subscribeHalfMinute } from '../../components/schedule/halfMinuteClock';
import { EditedStamp } from './EditedStamp';
import { asItemText, headingLabel, isHeadingTask } from '../../api/taskHeading';

interface NoteEditorProps {
    card: NoteCard;
    actions: NoteActions;
    onClose: () => void;
    onMenu: (e: React.MouseEvent, card: NoteCard, anchor: HTMLElement) => void;
    onPickColor: (card: NoteCard, anchor: HTMLElement) => void;
    onPickLabels: (card: NoteCard, anchor: HTMLElement) => void;
    /** Archive/unarchive through the owner (Undo snackbar). */
    onArchive: (card: NoteCard, archived: boolean) => void;
    /** Post this note into a channel or DM ("Send to Púca…"). In its own
     *  footer button as well as the menu: the Notes Android shell has no
     *  "Open in Púca" to fall back on (NotesRail's isMobile gate), so this is
     *  its only route into a conversation. */
    onSendToPuca: () => void;
    /** Where this note lives in Púca (web only; null hides the link). */
    pucaHref: string | null;
    /** A layer above the editor is open (context menu, popover, dialog):
     *  Escape belongs to it, not to us. The context menu closes on Escape
     *  from a bubble-phase listener of its own without stopping propagation,
     *  so without this both would close on one keypress. */
    escapeBlocked?: boolean;
    /** The desktop app's veto on a key press when Notes runs inside it (one of
     *  Púca's own dialogs is over the note): NotesShell's `embedded`. */
    acceptKey?: (e: KeyboardEvent) => boolean;
    /** The one item a due notification came for: TaskTree flashes that row. */
    flashTaskId?: number | null;
    /** The search that led here, so the note can say where it matched and
     *  step through its matches. Display only — never stored or sent. */
    query?: string;
    /** Bumped to put the caret at the end of the note's text, keyboard up
     *  (NoteContentSection's typeSignal): today's note, opened by New note. */
    typeSignal?: number;
    onTyped?: () => void;
    /** Put this note out on the desktop as a sticky note (the desktop app
     *  only; docs/STICKY_NOTES.md). Absent = no button. */
    onOpenSticky?: () => void;
    /** Ask the local model about this note (the desktop app with the setting
     *  on; localModel/). Absent = no button. */
    onAskModel?: () => void;
}

export function NoteEditor({ card, actions, onClose, onMenu, onPickColor, onPickLabels, onArchive, onSendToPuca, pucaHref, escapeBlocked = false, acceptKey, flashTaskId = null, query, typeSignal = 0, onTyped, onOpenSticky, onAskModel }: NoteEditorProps) {
    const portalTarget = usePortalTarget();
    const ref = card.ref;
    // Its own query subscription with `live` so a shared note polls while open.
    const tasksQuery = useNoteTasks(ref, { live: true });
    // Memoised, not a fresh `?? []` per render: a new empty array each render
    // would break every child memo below it (TaskTree and its rows) forever.
    const tasks: Task[] = useMemo(() => tasksQuery.data ?? card.tasks ?? [], [tasksQuery.data, card.tasks]);
    const [newItem, setNewItem] = useState('');
    const [titleDraft, setTitleDraft] = useState(card.title);
    // A rename that landed from elsewhere (another device, a refetch) replaces
    // the draft — the "adjust state while rendering" pattern, not an effect —
    // UNLESS this title is being typed right now. Without that guard a rename
    // arriving mid-keystroke wiped what the user was writing, with no way to
    // get it back; the note's text has never behaved that way
    // (components/NoteBodyField.tsx) and the title should not either.
    const [titleDirty, setTitleDirty] = useState(false);
    const [seenTitle, setSeenTitle] = useState(card.title);
    if (seenTitle !== card.title) {
        setSeenTitle(card.title);
        if (!titleDirty) setTitleDraft(card.title);
    }
    // THE BASE IS TAKEN WHEN TYPING STARTS, exactly as the note's text takes
    // it (components/NoteBodyField.tsx). Keeping the draft is only half the
    // protection: the rename that follows must also name the revision it was
    // written on top of. Reading the card's revision at COMMIT time would
    // read the one the refetch above just moved to the OTHER device's — and
    // the commit would then be accepted and destroy their rename with no
    // refusal, no banner and no toast.
    const titleBase = useRef<number | undefined>(card.contentRev);
    const markTitleDirty = () => {
        if (!titleDirty) titleBase.current = card.contentRev;   // the committed render's value
        setTitleDirty(true);
    };
    const addRef = useRef<HTMLInputElement>(null);
    const titleRef = useRef<HTMLInputElement>(null);
    const editorRef = useRef<HTMLDivElement>(null);
    /** The footer's slot for the phone's "Add to note" button
     *  (NoteContentSection's toolsSlot). State, not a ref: the section has to
     *  render again once the footer exists. */
    const [toolsSlot, setToolsSlot] = useState<HTMLSpanElement | null>(null);
    const onScreen = useLayerOnScreen();
    const onScreenRef = useRef(onScreen);
    useEffect(() => { onScreenRef.current = onScreen; });
    /**
     * Back to the add row once a create has come back — only from where it
     * was left: the add row (its field or its + button), or nowhere. A
     * pasted batch takes tens of seconds, and by its end the person may be
     * renaming the note or, Notes in the desktop app, typing in one of
     * Púca's dialogs over it or in another view; moving the caret into the
     * note sent their next keys, and an Enter, into it. Nor while the note
     * is off the screen or covered.
     */
    const backToAddRow = () => {
        const at = document.activeElement;
        if (at && at !== document.body && !addRef.current?.form?.contains(at)) return;
        if (!onScreenRef.current || !editorRef.current || coveredAt(editorRef.current)) return;
        addRef.current?.focus();
    };
    // Not Date.now() in render: the chip must flip to "overdue" while the
    // note is open, and an impure render call fails the lint gate.
    const now = useSyncExternalStore(subscribeHalfMinute, halfMinuteNow, halfMinuteNow);
    // One Undo bar for the whole editor: the conversions below offer Undo too,
    // and `.notes-undo` is fixed to the bottom of the viewport.
    const undo = useEditorUndo();
    // The items as they are NOW, for a commit that runs after they changed.
    const tasksRef = useRef(tasks);
    useEffect(() => { tasksRef.current = tasks; });
    const bodyRef = useRef<HTMLDivElement>(null);
    // Search marks inside the open note. The count is a count of the MARKS the
    // stepper walks, not of the ranges the model finds: collapsing TaskTree's
    // Completed section unmounts those rows, and a model count then promised
    // matches that prev/next could not reach.
    const terms = useMemo(() => (query ? searchTerms(query) : []), [query]);
    const matchCount = useMarkCount(bodyRef, terms.length > 0);
    const [matchAt, setMatchAt] = useState(0);
    // An item's row has to render BOTH things: the web addresses in it as
    // links, and this search's marks. TaskTree.describe PREFERS a caller's
    // renderDescription and never reaches its own NoteLinkText, so a renderer
    // that only highlighted took the links away — in the open note only,
    // because Púca's Tasks view passes no renderer and kept them. Composed
    // exactly as the card does (NoteCardContent.NoteBodyPreview): the marks
    // go in the link renderer's PLAIN stretches, never inside an anchor.
    const renderDescription = useCallback(
        (text: string) => (
            <NoteLinkText
                text={text}
                renderText={value => <Highlight text={value} ranges={terms.length > 0 && !isUndecryptable(value) ? findRanges(value, terms) : undefined} />}
            />
        ),
        [terms],
    );
    /** Scroll the nth mark into view and flag it, imperatively — the marks
     *  are already in the DOM, so no state has to travel down to find them. */
    const goToMatch = useCallback((index: number) => {
        const marks = bodyRef.current?.querySelectorAll<HTMLElement>(MARK_SELECTOR);
        if (!marks || marks.length === 0) return;
        const at = ((index % marks.length) + marks.length) % marks.length;
        marks.forEach(m => m.classList.remove('current'));
        marks[at].classList.add('current');
        marks[at].scrollIntoView({ block: 'center', behavior: 'smooth' });
        setMatchAt(at);
    }, []);
    const currentUserId = currentUserIdFromToken() ?? undefined;
    const reminderTimes = useReminderTimes();
    const isChannel = ref.kind === 'channel';
    const canCreate = !isChannel || hasPerm(card.myPerms, PERM.CREATE_TASKS);
    const titleUnreadable = isUndecryptable(card.title);
    // Date & repeat only against a server that stores it (an older one would
    // drop the field silently); unknown = hidden.
    const canSchedule = useTaskFeature('schedule') === true;
    const onSetSchedule = canSchedule
        ? (t: Task, schedule: string | null, due: string | null) => void actions.setSchedule(ref, t, schedule, due)
        : undefined;
    // Snooze on the item itself, the same control the Reminders list and the
    // calendar offer (NoteActions.snoozeTask already resolves who may move
    // the plaintext due_at).
    const onSnooze = useTaskFeature('snooze')
        ? (t: Task, until: number | null) => void actions.snoozeTask(ref, t, until)
        : undefined;
    // The NOTE's own reminder, on a server that stores one. Personal notes
    // only: a channel checklist has no list row to hang a time on.
    const noteReminders = !isChannel && actions.content.features.noteReminders;

    // useLayoutEffect, not useEffect: the listener must exist the moment the
    // dialog is in the DOM. A keyboard user who opened the note with Enter can
    // press Escape within the same frame, and a listener registered after
    // paint missed it — the editor stayed open, which the walk caught under
    // load. Registering at commit closes the window; nothing else changes.
    useLayoutEffect(() => {
        if (escapeBlocked) return;
        const onKey = (e: KeyboardEvent) => {
            if (e.key !== 'Escape' || e.defaultPrevented) return;
            if (isEditableTarget(e.target)) return;   // TaskTree's editors own their Escape
            if (acceptKey && !acceptKey(e)) return;
            onClose();
        };
        document.addEventListener('keydown', onKey);
        return () => document.removeEventListener('keydown', onKey);
    }, [onClose, escapeBlocked, acceptKey]);

    const commitTitle = () => {
        const t = titleDraft.trim();
        const base = titleBase.current;
        setTitleDirty(false);
        if (isChannel || titleUnreadable || !t || t === card.title) { setTitleDraft(card.title); return; }
        void actions.renameNote(ref, t, base);
    };

    /**
     * Delete an item, and offer to put it back. The subtree is held in memory
     * only (it is decrypted content — see useEditorUndo's header); its
     * uploads are kept while Undo is offered and deleted once it can no
     * longer happen, never one a live item still names by then. Before this
     * they were orphaned against the owner's storage for good.
     *
     * What comes back is a NEW item: a new id, appended at the end of its
     * group, and in a shared note created by whoever pressed Undo.
     */
    const deleteItem = async (subtree: Task[], places: Array<[number, string]>) => {
        const root = subtree[0];
        if (!root) return;
        // False means the delete was refused and the item put back: its files
        // are its own again, so there is nothing to undo and nothing to clean.
        if (!await actions.deleteTaskFrom(ref, root.id)) return;
        const orphaned = fileIdsOf(subtree.flatMap(readableAttachmentsOf));
        // A heading is named by its label, as its row shows it — never "## ".
        const shown = isHeadingTask(root) ? headingLabel(root.description) : root.description;
        const label = isUndecryptable(root.description) ? '' : shown.replace(/\s+/g, ' ').trim();
        undo.push({
            message: label ? `Deleted “${label.length > 24 ? `${label.slice(0, 23)}…` : label}”` : 'Item deleted',
            run: async () => {
                const { idMap, missing, unreadableTiming } = await recreateSubtree(actions, ref, subtree);
                // This phone's own place reminders, back on the new ids.
                for (const [oldId, placeId] of places) {
                    const made = idMap.get(oldId);
                    if (made !== undefined) assignTaskPlace(made, placeId);
                }
                if (missing > 0) {
                    pushMessageToast({ title: `${missing} item${missing === 1 ? '' : 's'} couldn’t be put back — add ${missing === 1 ? 'it' : 'them'} again` });
                } else if (unreadableTiming > 0) {
                    pushMessageToast({ title: 'Put back, but a date this device can’t read didn’t come with it' });
                }
            },
            commit: orphaned.length > 0 ? () => {
                const named = new Set(fileIdsOf(tasksRef.current.flatMap(readableAttachmentsOf)));
                const unused = orphaned.filter(id => !named.has(id));
                if (unused.length > 0) void deleteFiles(unused);
            } : undefined,
        });
    };

    // A multi-line paste asks before it creates (components/usePasteItems):
    // forty silent items would be forty deletes. A checklist from elsewhere
    // — an assistant's answer — reads as one, exactly as in the composer.
    const pasteItems = usePasteItems();

    const addItem = async (e: React.FormEvent) => {
        e.preventDefault();
        const typed = newItem.trim();
        // Enter under the paste question adds nothing behind it.
        if (!typed || pasteItems.asking) return;
        setNewItem('');
        // "## Something" makes a heading (api/taskHeading.ts).
        const created = await actions.addTask(ref, asItemText(typed));
        if (!created) setNewItem(typed);   // failed: give the text back
        backToAddRow();
    };

    /** The answers for a paste into THIS note. Every item goes through the
     *  SAME addTask a typed one uses — sealed here, queued offline like any
     *  other — one at a time, paced, and a run that stops part-way says so.
     *  `rename`: name the note after the checklist, from this revision —
     *  and the question says so, since answering is agreeing to it. */
    const pasteAnswers = (rename: { base: number | undefined } | null): PasteAnswers => ({
        separate: read => {
            if (rename && read.title) void actions.renameNote(ref, read.title.slice(0, MAX_TITLE_LENGTH), rename.base);
            void pasteItems.addInOrder(read.items, async line => (await actions.addTask(ref, line)) !== null)
                .then(backToAddRow);
        },
        // Into the add row, not created: Enter adds it, as for typed text.
        one: line => { setNewItem(v => `${v}${line}`.slice(0, MAX_ITEM_LENGTH)); addRef.current?.focus(); },
        detail: read => (rename && read.title ? `Adding them as items also names this note “${read.title.slice(0, MAX_TITLE_LENGTH)}”.` : null),
    });
    const onPasteNewItem = (e: React.ClipboardEvent<HTMLInputElement>) => {
        pasteItems.onPaste(e, { ...pasteAnswers(null), after: () => addRef.current?.focus() });
    };
    /**
     * A checklist pasted into the TITLE becomes this note's items, asked
     * first like any other paste, instead of one long title line; any other
     * text pastes as a title. It also names the note — only a personal note
     * whose title field is empty or still "Untitled note". A channel
     * checklist is renamed from the channel's settings in Púca, never from
     * here, and a title being typed wins, as in the composer.
     */
    const onPasteTitle = (e: React.ClipboardEvent<HTMLInputElement>) => {
        if (!canCreate) return;
        const shown = titleDraft.trim();
        const renames = !isChannel && !titleUnreadable && (shown === '' || shown === 'Untitled note');
        // The revision the field stands on, taken when typing started like
        // any rename from it: a rename made elsewhere since is refused, not
        // overwritten.
        const base = titleDirty ? titleBase.current : card.contentRev;
        pasteItems.onPaste(e, {
            ...pasteAnswers(renames ? { base } : null),
            // Cancel: back to the title it was pasted into. The answers move
            // on to the add row themselves.
            after: answer => { if (answer === 'cancel') titleRef.current?.focus(); },
        }, { checklistOnly: true });
    };

    return createPortal(
        <div className="notes-editor-backdrop" onClick={e => { if (e.target === e.currentTarget) onClose(); }}>
            <div ref={editorRef} className="notes-editor" data-color={card.color} role="dialog" aria-modal="true" aria-label={card.title || 'Untitled note'}>
                <div className="notes-editor-head">
                    <input
                        ref={titleRef}
                        className="notes-editor-title"
                        value={titleDraft}
                        placeholder="Title"
                        maxLength={MAX_TITLE_LENGTH}
                        readOnly={isChannel || titleUnreadable}
                        title={isChannel ? 'Channel checklists are renamed from the channel settings in Púca' : 'Click to rename'}
                        aria-label="Note title"
                        onChange={e => { markTitleDirty(); setTitleDraft(e.target.value); }}
                        onPaste={onPasteTitle}
                        onBlur={commitTitle}
                        onKeyDown={e => {
                            if (e.key === 'Enter') { e.preventDefault(); (e.target as HTMLInputElement).blur(); }
                            if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); setTitleDirty(false); setTitleDraft(card.title); (e.target as HTMLInputElement).blur(); }
                        }}
                    />
                    <button
                        type="button"
                        className={`notes-iconbtn ${card.pinned ? 'active' : ''}`}
                        aria-label={card.pinned ? 'Unpin note' : 'Pin note'}
                        aria-pressed={card.pinned}
                        title={card.pinned ? 'Unpin' : 'Pin'}
                        onClick={() => actions.togglePin(ref)}
                    >
                        <PinIcon />
                    </button>
                    <button type="button" className="notes-iconbtn" aria-label="Close note" title="Close (Esc)" onClick={onClose}>
                        <CloseIcon size={20} />
                    </button>
                </div>
                <div className="notes-editor-sub">
                    {card.serverName && <span className="notes-chip shared"><MembersIcon /> {card.serverName}</span>}
                    {card.titleEncState === 'legacy' && !titleUnreadable && (
                        <span className="tt-not-encrypted" title="Not encrypted — this title is stored as plaintext."><WarningIcon /> Title not encrypted</span>
                    )}
                    {card.archived && <span className="notes-chip archived"><ArchiveIcon /> archived</span>}
                    {noteReminders && <NoteDueChip note={{ title: card.title, dueAt: card.dueAt, schedule: card.schedule }} now={now} />}
                    {card.labels.map(l => <span key={l} className="notes-chip"><TagIcon /> {l}</span>)}
                    {card.createdAt && <span>Created {new Date(card.createdAt).toLocaleDateString()}</span>}
                    <EditedStamp createdAt={card.createdAt} updatedAt={card.updatedAt} />
                    {tasksQuery.isFetching && <span className="notes-spinner" aria-label="Refreshing" />}
                </div>

                {matchCount > 0 && (
                    <div className="notes-editor-matches" role="status">
                        <SearchIcon />
                        <span>{Math.min(matchAt, matchCount - 1) + 1} of {matchCount}</span>
                        <button type="button" className="notes-iconbtn small" aria-label="Previous match" title="Previous match" onClick={() => goToMatch(matchAt - 1)}><ChevronUpIcon /></button>
                        <button type="button" className="notes-iconbtn small" aria-label="Next match" title="Next match" onClick={() => goToMatch(matchAt + 1)}><ChevronDownIcon /></button>
                    </div>
                )}
                {titleUnreadable && (
                    <div className="notes-editor-locked"><LockIcon /> This note's title can't be read yet: {card.title}</div>
                )}

                <div className="notes-editor-body" ref={bodyRef}>
                    <NoteContentSection card={card} actions={actions} tasks={tasks} tasksLoaded={!tasksQuery.isPending} undo={undo} typeSignal={typeSignal} onTyped={onTyped} toolsSlot={toolsSlot} />
                    {canCreate && (
                        <form className="notes-editor-add" onSubmit={addItem}>
                            <input
                                ref={addRef}
                                value={newItem}
                                onChange={e => setNewItem(e.target.value)}
                                placeholder="Add an item…"
                                maxLength={MAX_ITEM_LENGTH}
                                aria-label="New item"
                                onPaste={onPasteNewItem}
                                autoFocus={tasks.length === 0}
                            />
                            <button type="submit" aria-label="Add item" disabled={!newItem.trim()}><PlusIcon /></button>
                        </form>
                    )}
                    {tasksQuery.isPending && tasks.length === 0 ? (
                        <div className="notes-loading"><span className="notes-spinner" /> Loading…</div>
                    ) : isChannel ? (
                        <TaskTree
                            tasks={tasks}
                            onToggle={(t, done) => void actions.toggleTask(ref, t, done)}
                            onDelete={id => void actions.deleteTaskFrom(ref, id)}
                            onDeleteSubtree={(subtree, places) => void deleteItem(subtree, places)}
                            onEdit={(t, text) => void actions.editTask(ref, t, text)}
                            onAddSubtask={(parentId, text) => void actions.addTask(ref, text, parentId)}
                            onMove={(t, dir) => void actions.moveTaskIn(ref, t, dir)}
                            onReorder={(t, afterId, reparent) => void actions.reorderTaskIn(ref, t, afterId, reparent)}
                            onSetDue={(t, due) => void actions.setDue(ref, t, due)}
                            onSetSchedule={onSetSchedule}
                            onSnooze={onSnooze}
                            onSetAttachments={(t, refs) => void actions.setAttachments(ref, t, refs)}
                            reminderTimes={reminderTimes}
                            myPerms={card.myPerms}
                            currentUserId={currentUserId}
                            resolveUserName={card.resolveUserName}
                            channelId={ref.id}
                            flashTaskId={flashTaskId}
                            renderDescription={renderDescription}
                        />
                    ) : (
                        <TaskTree
                            tasks={tasks}
                            onToggle={(t, done) => void actions.toggleTask(ref, t, done)}
                            onDelete={id => void actions.deleteTaskFrom(ref, id)}
                            onDeleteSubtree={(subtree, places) => void deleteItem(subtree, places)}
                            onEdit={(t, text) => void actions.editTask(ref, t, text)}
                            onAddSubtask={(parentId, text) => void actions.addTask(ref, text, parentId)}
                            onMove={(t, dir) => void actions.moveTaskIn(ref, t, dir)}
                            onReorder={(t, afterId, reparent) => void actions.reorderTaskIn(ref, t, afterId, reparent)}
                            onSetDue={(t, due) => void actions.setDue(ref, t, due)}
                            onSetSchedule={onSetSchedule}
                            onSnooze={onSnooze}
                            onSetAttachments={(t, refs) => void actions.setAttachments(ref, t, refs)}
                            flashTaskId={flashTaskId}
                            renderDescription={renderDescription}
                            reminderTimes={reminderTimes}
                        />
                    )}
                </div>

                <div className="notes-editor-foot">
                    {/* The phone's "Add to note" lands here (NoteAddMenu);
                        empty, and `display: contents`, everywhere else. */}
                    <span ref={setToolsSlot} className="notes-editor-tools-slot" />
                    <button type="button" className="notes-iconbtn" aria-label="Colour" title="Colour" onClick={e => onPickColor(card, e.currentTarget)}><PaletteIcon /></button>
                    {/* Labels, Archive and Close leave the phone's footer so
                        it is ONE row (notes.css): the More menu has Labels…
                        and Archive, and the X at the top closes. */}
                    <button type="button" className="notes-iconbtn notes-foot-wide" aria-label="Labels" title="Labels" onClick={e => onPickLabels(card, e.currentTarget)}><TagIcon /></button>
                    <button type="button" className="notes-iconbtn notes-foot-wide" aria-label={card.archived ? 'Unarchive' : 'Archive'} title={card.archived ? 'Unarchive' : 'Archive'} onClick={() => onArchive(card, !card.archived)}><ArchiveIcon /></button>
                    {noteReminders && (
                        <NoteReminderControl
                            note={{ title: card.title, dueAt: card.dueAt, schedule: card.schedule }}
                            canSchedule={canSchedule}
                            onSave={patch => void actions.setNoteTiming(ref, patch)}
                        />
                    )}
                    <button type="button" className="notes-iconbtn" aria-label="Refresh this note" title="Refresh" onClick={() => void actions.refreshNote(ref)}><RefreshIcon /></button>
                    {/* Uncheck all / Delete checked, on the editor's LIVE
                        items. Shown only when something is ticked, and only
                        on a personal note. */}
                    <ListActionsMenu note={ref} actions={actions} tasks={tasks} />
                    <button type="button" className="notes-iconbtn" aria-label="Send to Púca" title="Send to Púca…" onClick={onSendToPuca}><SendIcon /></button>
                    {onOpenSticky && (
                        <button type="button" className="notes-iconbtn" aria-label="Open as sticky note" title="Open as sticky note" onClick={onOpenSticky}><StickyNoteIcon /></button>
                    )}
                    {onAskModel && (
                        <button type="button" className="notes-iconbtn" aria-label="Ask your local model about this note" title="Ask your local model" onClick={onAskModel}><SparkleIcon /></button>
                    )}
                    {pucaHref && (
                        <a className="notes-iconbtn notes-open-puca" href={pucaHref} target="_blank" rel="noopener" aria-label="Open in Púca" title="Open in Púca"><PopOutIcon /></a>
                    )}
                    <span className="spacer" />
                    <button type="button" className="notes-iconbtn" aria-label="More actions" title="More" onClick={e => onMenu(e, card, e.currentTarget)}><MoreVerticalIcon /></button>
                    <button type="button" className="notes-textbtn notes-foot-wide" onClick={onClose}>Close</button>
                </div>
                {pasteItems.dialog}
            </div>
            {undo.bar}
        </div>,
        portalTarget,
    );
}
