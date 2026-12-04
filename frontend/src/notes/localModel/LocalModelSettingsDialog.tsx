/**
 * The setting behind "Ask your local model" — the desktop app only, opened
 * from Notes' account menu. Off by default. Saves as it changes, on this
 * device only (localModelSettings.ts).
 *
 * An endpoint that is not this PC shows a second confirmation, in words that
 * say the notes will leave it unencrypted; without it the shell refuses the
 * address (local_model.rs check_endpoint). The confirmation belongs to the
 * exact address it was given for.
 *
 * Test asks the server which models it has (GET /v1/models) and sends no
 * note text.
 */
import { useState } from 'react';
import { NotesDialog } from '../../components/NotesDialog';
import { WarningIcon } from '../../components/Icons';
import { DEFAULT_ENDPOINT, isLoopbackEndpoint, remoteAllowed, saveLocalModel, useLocalModelSettings } from './localModelSettings';
import { describeOutcome, testLocalModel, type TestOutcome } from './localModelShell';

export function LocalModelSettingsDialog({ onClose }: { onClose: () => void }) {
    const s = useLocalModelSettings();
    const [testing, setTesting] = useState(false);
    const [test, setTest] = useState<{ endpoint: string; model: string; out: TestOutcome } | null>(null);
    const endpoint = s.endpoint.trim();
    const loopback = isLoopbackEndpoint(s.endpoint);
    const confirmed = remoteAllowed(s);

    const runTest = async () => {
        setTesting(true);
        const out = await testLocalModel(endpoint, loopback === false && confirmed, s.model.trim());
        setTest({ endpoint, model: s.model.trim(), out });
        setTesting(false);
    };

    // A result is about the address and model it was run on; edited since, it is gone.
    const result = test && test.endpoint === endpoint && test.model === s.model.trim() ? test.out : null;

    return (
        <NotesDialog title="Ask your local model" onClose={onClose}>
            <div className="notes-llm">
                <p className="notes-llm-what">
                    Lets you ask a language model running on this PC (Ollama, LM Studio, or anything that serves
                    an OpenAI-compatible <code>/v1</code>) about notes you pick. Nothing is sent until you press Ask, only
                    the notes you picked are sent, and nothing is indexed or stored. Your notes are end-to-end encrypted
                    everywhere else; what you send here is handed to that program as plain text.
                </p>
                <label className="notes-llm-check">
                    <input type="checkbox" checked={s.enabled} onChange={e => saveLocalModel({ enabled: e.target.checked })} />
                    <span>Offer “Ask your local model” in Notes</span>
                </label>
                <label className="notes-llm-label" htmlFor="notes-llm-endpoint">Address</label>
                <input
                    id="notes-llm-endpoint"
                    className="notes-send-filter"
                    value={s.endpoint}
                    spellCheck={false}
                    autoComplete="off"
                    placeholder={DEFAULT_ENDPOINT}
                    onChange={e => saveLocalModel({ endpoint: e.target.value })}
                />
                <p className="notes-labels-hint">Ollama: http://127.0.0.1:11434 · LM Studio: http://127.0.0.1:1234</p>
                <label className="notes-llm-label" htmlFor="notes-llm-model">Model</label>
                <input
                    id="notes-llm-model"
                    className="notes-send-filter"
                    value={s.model}
                    spellCheck={false}
                    autoComplete="off"
                    placeholder="llama3.1:8b"
                    list={result?.models.length ? 'notes-llm-models' : undefined}
                    onChange={e => saveLocalModel({ model: e.target.value })}
                />
                {result?.models.length ? (
                    <datalist id="notes-llm-models">{result.models.map(m => <option key={m} value={m} />)}</datalist>
                ) : null}
                {loopback === null && endpoint !== '' && (
                    <p className="notes-send-error" role="alert">That address can’t be read. It should look like {DEFAULT_ENDPOINT}.</p>
                )}
                {loopback === false && (
                    <div className="notes-llm-warn" role="note">
                        <WarningIcon />
                        <div>
                            <p>This address is not this PC. Notes you ask about would travel to another machine, and
                                arrive there unencrypted{/^http:/i.test(endpoint) ? ', and over http they travel unencrypted too' : ''}.</p>
                            <label className="notes-llm-check">
                                <input
                                    type="checkbox"
                                    checked={confirmed}
                                    onChange={e => saveLocalModel({ remoteConfirmed: e.target.checked ? endpoint : null })}
                                />
                                <span>Send notes I pick to {endpoint}, unencrypted</span>
                            </label>
                        </div>
                    </div>
                )}
                <div className="notes-llm-actions">
                    <button
                        type="button"
                        className="notes-textbtn primary"
                        disabled={testing || loopback === null || (loopback === false && !confirmed)}
                        onClick={() => { void runTest(); }}
                    >{testing ? 'Testing…' : 'Test'}</button>
                </div>
                {result && (
                    result.ok ? (
                        <p className="notes-llm-ok" role="status">
                            {`Answering, with ${result.models.length} model${result.models.length === 1 ? '' : 's'}.`}
                            {result.modelListed === true && ` ${s.model.trim()} is one of them.`}
                            {result.modelListed === false && ` None is called ${s.model.trim()}.`}
                            {result.modelListed === undefined && ' Pick one as the model.'}
                        </p>
                    ) : (
                        <p className="notes-send-error" role="alert">{describeOutcome(result, endpoint)}</p>
                    )
                )}
                <p className="notes-labels-hint">
                    The answer is the model’s: it can be wrong, and it is shown as plain text. A shared note can hold words
                    someone else wrote to steer the model. Nothing goes back into a note unless you press Copy or Add as a note.
                </p>
            </div>
        </NotesDialog>
    );
}
