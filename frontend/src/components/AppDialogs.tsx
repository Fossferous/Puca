/**
 * The questions and notices of api/appDialogs.ts, in the page. Why they are not
 * native dialogs, and when each is used, is in that file's header.
 *
 * A QUESTION IS A MODAL <dialog>, for the top layer: above every z-index in the app
 * and above an element in fullscreen, with everything behind it inert, so no list of
 * the app's modals has to be kept in step with it. The page goes on running.
 *
 * A NOTICE takes no focus and blocks nothing but the corner it sits in, because it
 * can land while the person is typing, or long after they pressed anything.
 */
import { useCallback, useEffect, useId, useRef, useState, useSyncExternalStore, type SyntheticEvent } from 'react';
import { createPortal } from 'react-dom';
import {
    answerAppQuestion,
    appDialogsState,
    dismissAppNotice,
    registerAppDialogsHost,
    subscribeAppDialogs,
    type AppQuestion,
} from '../api/appDialogs';
import { CloseIcon } from './Icons';
import './AppDialogs.css';
import { useBackClose } from '../hooks/useBackClose';
import { useCoversChat } from './chatCover';

/**
 * A press in the question goes no further than the question. The page behind it is
 * inert to the person, not to its own listeners, and a press here is a press outside
 * everything: Cancel on "Discard this note?" would make the note's composer save and
 * close (QuickAdd's outside press), and close the menu or popup that asked. A notice
 * landing on a half-written note is the same: dismissing it, or selecting its words,
 * is no reason to save and close the note.
 */
const staysInTheQuestion = (e: SyntheticEvent) => e.stopPropagation();
const PRESS_STAYS_IN = {
    onPointerDown: staysInTheQuestion,
    onPointerUp: staysInTheQuestion,
    onMouseDown: staysInTheQuestion,
    onMouseUp: staysInTheQuestion,
    onTouchStart: staysInTheQuestion,
    onTouchEnd: staysInTheQuestion,
    onClick: staysInTheQuestion,
    onContextMenu: staysInTheQuestion,
};

/** Tallest a field of several lines opens. A longer message scrolls inside it. */
const MAX_FIELD_ROWS = 12;

function Question({ question }: { question: AppQuestion }) {
    const dialogRef = useRef<HTMLDialogElement>(null);
    // A modal question, over the whole window and the chat's messages with it
    // (chatCover.ts): what arrives behind it is not read while it waits.
    useCoversChat(true, dialogRef);
    const firstControlRef = useRef<HTMLElement | null>(null);
    const [text, setText] = useState(question.initial);
    const messageId = useId();
    const { id, kind } = question;
    // An <input> takes the line breaks out of its value, and nothing gets them back:
    // an edited message would go back to the server with its lines run together.
    const severalLines = kind === 'text' && /[\r\n]/.test(question.initial);

    /** Cancel, Escape: what window.confirm and window.prompt answer for them. */
    const refuse = useCallback(() => {
        answerAppQuestion(id, kind === 'text' ? null : false);
    }, [id, kind]);
    useBackClose(refuse);

    useEffect(() => {
        const dialog = dialogRef.current!;
        const before = document.activeElement instanceof HTMLElement ? document.activeElement : null;
        // jsdom has no showModal: the same content, not in a top layer.
        if (typeof dialog.showModal === 'function') dialog.showModal();
        else dialog.setAttribute('open', '');
        const first = firstControlRef.current;
        first?.focus();
        if (first instanceof HTMLInputElement || first instanceof HTMLTextAreaElement) first.select();
        return () => {
            if (typeof dialog.close === 'function') dialog.close();
            before?.focus();
        };
    }, []);

    useEffect(() => {
        // The window's capture phase, so no key goes on to anything behind the
        // question: the native dialog never let the page see one. What was registered
        // here first still hears it, which is what is wanted: hotkeys.ts, so a mute key
        // still mutes and a released push-to-talk closes, and remote control's revoke
        // (api/remoteControl.ts). Stopping an event takes nothing from the browser's own
        // handling of it, so Tab, typing and Enter on a button all still work.
        let keyWentDownHere = false;
        const onKeyDown = (e: KeyboardEvent) => {
            e.stopPropagation();
            const lines = e.target instanceof HTMLTextAreaElement ? e.target : null;
            // An IME's own Enter and Escape: they take or drop what is being composed.
            // Not every engine says isComposing for the Enter that ends it (WebKit), and
            // left alone the Escape still cancels a modal dialog (onCancel).
            if (lines && (e.isComposing || e.keyCode === 229)) {
                if (e.key === 'Escape') e.preventDefault();
                // A key it passes on can come as a keypress with no keydown of its own (a space
                // ending a Hangul syllable), and this one is typing, not the Enter that asked.
                if (!e.repeat) keyWentDownHere = true;
                return;
            }
            if (e.key === 'Escape') {
                e.preventDefault();
                // Held from whatever this question was asked in answer to, it is no answer.
                if (!e.repeat) refuse();
                return;
            }
            // Enter answers here as it does in a one-line field, which a browser does by
            // itself for an <input> only. Shift+Enter is the new line. A handler on the
            // field would never hear either: this listener has just stopped them.
            if (lines && e.key === 'Enter' && !e.shiftKey) {
                e.preventDefault();
                if (!e.repeat) lines.form?.requestSubmit();
                return;
            }
            if (!e.repeat) {
                keyWentDownHere = true;
                return;
            }
            // A key still held from what opened this question, the Enter that pressed
            // a focused Delete button, repeats onto the OK that now has the focus.
            // That is not an answer. In a field of several lines the rest is typing.
            if (!lines && (e.key === 'Enter' || e.key === ' ')) e.preventDefault();
        };
        // THE ENTER THAT ASKED. A key is a keydown and then a keypress, and the keypress
        // goes to whatever has the focus by then. Enter in a field whose keydown handler
        // asks (TaskTree's commit) opens this and focuses OK in between, so its keypress
        // would press OK: the question answering itself yes, with nobody seeing it.
        const onKeyPress = (e: KeyboardEvent) => {
            e.stopPropagation();
            if (!keyWentDownHere) e.preventDefault();
        };
        const onKeyUp = (e: KeyboardEvent) => e.stopPropagation();
        window.addEventListener('keydown', onKeyDown, true);
        window.addEventListener('keypress', onKeyPress, true);
        window.addEventListener('keyup', onKeyUp, true);
        return () => {
            window.removeEventListener('keydown', onKeyDown, true);
            window.removeEventListener('keypress', onKeyPress, true);
            window.removeEventListener('keyup', onKeyUp, true);
        };
    }, [refuse]);

    const accept = () => answerAppQuestion(id, kind === 'text' ? text : true);

    return (
        <dialog
            ref={dialogRef}
            className="app-question"
            role="alertdialog"
            aria-describedby={messageId}
            onCancel={e => { e.preventDefault(); refuse(); }}
            {...PRESS_STAYS_IN}
        >
            <form onSubmit={e => { e.preventDefault(); accept(); }}>
                <p id={messageId} className="app-question-message">{question.message}</p>
                {kind === 'text' && !severalLines && (
                    <input
                        ref={el => { firstControlRef.current = el; }}
                        className="app-question-input"
                        type="text"
                        aria-labelledby={messageId}
                        value={text}
                        onChange={e => setText(e.target.value)}
                    />
                )}
                {severalLines && (
                    <textarea
                        ref={el => { firstControlRef.current = el; }}
                        className="app-question-input app-question-lines"
                        rows={Math.min(question.initial.split('\n').length + 1, MAX_FIELD_ROWS)}
                        aria-labelledby={messageId}
                        value={text}
                        onChange={e => setText(e.target.value)}
                    />
                )}
                <div className="app-question-actions">
                    {kind !== 'acknowledge' && (
                        <button type="button" className="app-question-btn" onClick={refuse}>Cancel</button>
                    )}
                    <button
                        ref={el => { if (kind !== 'text') firstControlRef.current = el; }}
                        type="submit"
                        className="app-question-btn app-question-ok"
                        // The second click of a double click, on what just opened
                        // under the pointer, is no more an answer than a held key.
                        onClick={e => { if (e.detail > 1) e.preventDefault(); }}
                    >
                        OK
                    </button>
                </div>
            </form>
        </dialog>
    );
}

export function AppDialogs() {
    const { questions, notices } = useSyncExternalStore(subscribeAppDialogs, appDialogsState);
    useEffect(() => registerAppDialogsHost(), []);
    const question = questions[0];
    return (
        <>
            {question && <Question key={question.id} question={question} />}
            {notices.length > 0 && createPortal(
                <div className="app-notices">
                    {notices.map(notice => (
                        <div key={notice.id} className="app-notice" role="alert" {...PRESS_STAYS_IN}>
                            <span className="app-notice-text">{notice.message}</span>
                            <button
                                type="button"
                                className="app-notice-close"
                                aria-label="Dismiss"
                                // The focus stays where they were typing. It would go with the
                                // button, to nowhere. A press on the words does move it, or
                                // they could not be selected.
                                onMouseDown={e => e.preventDefault()}
                                onClick={() => dismissAppNotice(notice.id)}
                            >
                                <CloseIcon />
                            </button>
                        </div>
                    ))}
                </div>,
                document.body,
            )}
        </>
    );
}
