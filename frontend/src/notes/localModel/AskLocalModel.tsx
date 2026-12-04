/**
 * "Ask your local model" — the question, the streamed answer, Stop, Copy and
 * Add as a note (docs/NOTES.md, *Ask your local model*).
 *
 * WHAT IS SENT, AND WHEN: only the notes this dialog was opened with, and only
 * when the person presses Ask. The dialog lists them first, and says so when
 * one is shared (someone else's words go too, and may try to steer the
 * model) or when the endpoint is not this PC.
 *
 * THE ANSWER IS UNTRUSTED TEXT. It is rendered as a React text node in a
 * pre-wrapped box: no Markdown, no HTML, no link detection, so an image or a
 * link in it is characters on the screen and fetches nothing — a Markdown
 * image whose address carries note text is the way a steered answer would
 * smuggle it out. Nothing is written anywhere unless the person presses Copy
 * (the clipboard) or Add as a note (a new note of their own, sealed like any
 * other).
 *
 * NOTHING IS KEPT. The question and answer live in this component's state and
 * go with it: closing the dialog, or Notes unmounting at sign-out, stops an
 * answer still on its way (the shell aborts the request).
 */
import { useEffect, useMemo, useRef, useState } from 'react';
import { NotesDialog } from '../../components/NotesDialog';
import { CopyIcon, FileTextIcon, SparkleIcon, StopIcon, WarningIcon } from '../../components/Icons';
import { type NoteCard } from '../model/notesModel';
import { bodyBytes, MAX_BODY_BYTES } from '../../api/listContent';
import { anyShared, buildPrompt, MAX_QUESTION_CHARS, SYSTEM_PROMPT } from './localModelPrompt';
import { askLocalModel, describeOutcome, newAskId, stopLocalModel, type AskOutcome } from './localModelShell';
import { isLoopbackEndpoint, remoteAllowed, type LocalModelSettings } from './localModelSettings';

const LISTED = 6;

type Phase = 'idle' | 'asking' | 'done' | 'stopped' | 'error';

interface AskLocalModelProps {
    cards: NoteCard[];
    /** What was picked, in words: "this note", "3 selected notes", "the label “Work”". */
    scope: string;
    settings: LocalModelSettings;
    onClose: () => void;
    /** Make a new note of the person's own from the answer. */
    onAddAsNote: (title: string, body: string) => Promise<boolean>;
    onOpenSettings: () => void;
    onToast: (title: string) => void;
}

export function AskLocalModel({ cards, scope, settings, onClose, onAddAsNote, onOpenSettings, onToast }: AskLocalModelProps) {
    const [question, setQuestion] = useState('');
    const [answer, setAnswer] = useState('');
    const [phase, setPhase] = useState<Phase>('idle');
    const [outcome, setOutcome] = useState<AskOutcome | null>(null);
    const [asked, setAsked] = useState('');
    const [adding, setAdding] = useState(false);
    const askId = useRef<number | null>(null);
    const mounted = useRef(true);

    useEffect(() => {
        mounted.current = true;
        return () => {
            mounted.current = false;
            // Closed, or Notes went (sign-out): an answer still on its way stops.
            if (askId.current !== null) stopLocalModel(askId.current);
        };
    }, []);

    const loopback = isLoopbackEndpoint(settings.endpoint) === true;
    const shared = anyShared(cards);
    const noModel = settings.model.trim() === '';
    const blockedRemote = !loopback && !remoteAllowed(settings);
    // Not on every streamed piece of the answer: up to ~480 KB of notes.
    const built = useMemo(() => buildPrompt(cards, question), [cards, question]);

    const ask = async () => {
        const q = question.trim();
        if (!q || phase === 'asking' || noModel || blockedRemote) return;
        const id = newAskId();
        askId.current = id;
        setAnswer('');
        setOutcome(null);
        setAsked(q);
        setPhase('asking');
        const out = await askLocalModel(id, {
            endpoint: settings.endpoint.trim(),
            model: settings.model.trim(),
            allowRemote: !loopback && remoteAllowed(settings),
            system: SYSTEM_PROMPT,
            prompt: buildPrompt(cards, q).prompt,
        }, text => {
            if (mounted.current && askId.current === id) setAnswer(a => a + text);
        });
        if (!mounted.current || askId.current !== id) return;
        askId.current = null;
        setOutcome(out);
        setPhase(out.status === 'done' ? 'done' : out.status === 'stopped' ? 'stopped' : 'error');
    };

    const stop = () => {
        if (askId.current !== null) stopLocalModel(askId.current);
    };

    const copy = async () => {
        try {
            await navigator.clipboard.writeText(answer);
            onToast('Copied the answer');
        } catch {
            onToast('Couldn’t write to the clipboard');
        }
    };

    const add = async () => {
        if (adding || !answer.trim() || tooLongForNote) return;
        setAdding(true);
        const title = `Answer: ${asked}`.slice(0, 120);
        const ok = await onAddAsNote(title, answer);
        if (!mounted.current) return;
        setAdding(false);
        onToast(ok ? 'Added the answer as a new note' : 'Couldn’t add the answer as a note');
    };

    const titles = cards.slice(0, LISTED).map(c => c.title || 'Untitled');
    const asking = phase === 'asking';
    const hasAnswer = answer.length > 0;
    // A note's text has the same cap everywhere in Notes (the server refuses
    // more); a longer answer can still be copied.
    const tooLongForNote = hasAnswer && !asking && bodyBytes(answer) > MAX_BODY_BYTES;

    return (
        <NotesDialog title="Ask your local model" onClose={onClose}>
            <div className="notes-llm">
                <p className="notes-llm-what">
                    Sends {scope} ({built.included === cards.length ? `${cards.length} note${cards.length === 1 ? '' : 's'}` : `${built.included} of ${cards.length} notes`})
                    as plain text to <strong>{settings.model.trim() || 'no model set'}</strong> at <code>{settings.endpoint.trim()}</code>,
                    only when you press Ask. Nothing is stored.
                </p>
                <ul className="notes-llm-list" aria-label="Notes that will be sent">
                    {titles.map((t, i) => <li key={cards[i].key}>{t}</li>)}
                    {cards.length > LISTED && <li className="notes-llm-more">and {cards.length - LISTED} more</li>}
                </ul>
                {built.leftOut > 0 && (
                    <p className="notes-llm-warn" role="note"><WarningIcon /> {built.leftOut} note{built.leftOut === 1 ? ' doesn’t' : 's don’t'} fit and won’t be sent.</p>
                )}
                {built.omittedRows > 0 && (
                    <p className="notes-labels-hint">{built.omittedRows} part{built.omittedRows === 1 ? '' : 's'} this device can’t read will be left out.</p>
                )}
                {!loopback && (
                    <p className="notes-llm-warn" role="note">
                        <WarningIcon /> This address is not this PC: the notes leave it unencrypted.
                        {blockedRemote && ' You haven’t confirmed that in the model settings, so nothing will be sent.'}
                    </p>
                )}
                {shared && (
                    <p className="notes-llm-warn" role="note">
                        <WarningIcon /> Some of these notes are shared. Words other people wrote in them go to the model too, and could try to steer its answer.
                    </p>
                )}
                <label className="notes-llm-label" htmlFor="notes-llm-question">Your question</label>
                <textarea
                    id="notes-llm-question"
                    className="notes-llm-question"
                    value={question}
                    maxLength={MAX_QUESTION_CHARS}
                    rows={3}
                    placeholder="What’s still left to do?"
                    disabled={asking}
                    onChange={e => setQuestion(e.target.value)}
                    onKeyDown={e => {
                        if (e.key === 'Enter' && (e.ctrlKey || e.metaKey)) { e.preventDefault(); void ask(); }
                    }}
                />
                <div className="notes-llm-actions">
                    {noModel ? (
                        <button type="button" className="notes-textbtn primary" onClick={onOpenSettings}>Set a model…</button>
                    ) : asking ? (
                        <button type="button" className="notes-textbtn" onClick={stop}><StopIcon size={16} /> Stop</button>
                    ) : (
                        <button type="button" className="notes-textbtn primary" disabled={!question.trim() || blockedRemote} onClick={() => { void ask(); }}>
                            <SparkleIcon size={16} /> Ask
                        </button>
                    )}
                </div>
                {(asking || hasAnswer || outcome) && (
                    <div className="notes-llm-out">
                        <div className="notes-llm-answer" aria-live="polite" aria-busy={asking} data-testid="notes-llm-answer">
                            {answer || (asking ? 'Waiting for the model…' : '')}
                        </div>
                        {phase === 'error' && outcome && (
                            <p className="notes-send-error" role="alert">{describeOutcome(outcome, settings.endpoint.trim())}</p>
                        )}
                        {phase === 'stopped' && <p className="notes-labels-hint">Stopped.</p>}
                        {outcome?.truncated && <p className="notes-labels-hint">The answer was cut off: it was too long.</p>}
                        {hasAnswer && !asking && (
                            <>
                                <p className="notes-labels-hint">
                                    From the model, so it can be wrong. Shown as plain text: nothing in it is opened or loaded.
                                </p>
                                <div className="notes-llm-actions">
                                    <button type="button" className="notes-textbtn" onClick={() => { void copy(); }}><CopyIcon size={16} /> Copy</button>
                                    <button type="button" className="notes-textbtn" disabled={adding || tooLongForNote} onClick={() => { void add(); }}><FileTextIcon size={16} /> Add as a note</button>
                                </div>
                                {tooLongForNote && <p className="notes-labels-hint">Too long to keep as a note. Copy it instead.</p>}
                            </>
                        )}
                    </div>
                )}
            </div>
        </NotesDialog>
    );
}
