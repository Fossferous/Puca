/**
 * The desktop shell's half of "Ask your local model" (src-tauri/src/
 * local_model.rs; docs/NOTES.md, *Ask your local model*).
 *
 * The page never calls the model server itself. It builds the prompt from the
 * notes the person picked and hands it to the shell, which posts it to the
 * endpoint (loopback only unless the person confirmed otherwise) and streams
 * the answer back over a channel. So there is no CORS to set up in Ollama or
 * LM Studio and no browser local-network prompt — and nothing here exists on
 * the web page or in the phone apps, where there is no shell to ask.
 */
import { useEffect, useState } from 'react';
import { isMobile, isTauri } from '../../api/platform';

export interface AskRequest {
    endpoint: string;
    model: string;
    allowRemote: boolean;
    system: string;
    prompt: string;
}

/** How an ask ended (local_model.rs AskOutcome). */
export interface AskOutcome {
    status: 'done' | 'stopped' | 'error';
    code?: string;
    detail?: string;
    truncated: boolean;
}

/** The Test button's answer (local_model.rs TestOutcome). */
export interface TestOutcome {
    ok: boolean;
    code?: string;
    detail?: string;
    models: string[];
    modelListed?: boolean;
    loopback: boolean;
}

let probe: Promise<boolean> | null = null;

/** Loaded on first use, once, so Notes' own web page never carries it. */
let tauriApi: Promise<typeof import('@tauri-apps/api/core')> | null = null;
const tauri = () => (tauriApi ??= import('@tauri-apps/api/core'));

/** Ask the shell once whether it has the command. An older desktop app has
 *  none and answers an error; the web page and the phone apps have no shell. */
export function primeLocalModelSupport(): Promise<boolean> {
    if (probe) return probe;
    if (!isTauri() || isMobile()) {
        probe = Promise.resolve(false);
        return probe;
    }
    probe = tauri().then(t => t.invoke<boolean>('local_model_supported')).then(ok => ok === true, () => false);
    return probe;
}

export function useLocalModelSupported(): boolean {
    const [ok, setOk] = useState(false);
    useEffect(() => {
        let live = true;
        void primeLocalModelSupport().then(v => { if (live) setOk(v); });
        return () => { live = false; };
    }, []);
    return ok;
}

export function __resetLocalModelShellForTests(): void {
    probe = null;
}

/** A fresh id for one ask, so Stop names it. */
export function newAskId(): number {
    const a = new Uint32Array(1);
    crypto.getRandomValues(a);
    return a[0];
}

/** Ask, with each piece of the answer handed to `onDelta` as it arrives.
 *  Resolves once the answer has ended one way or another; never rejects. */
export async function askLocalModel(id: number, request: AskRequest, onDelta: (text: string) => void): Promise<AskOutcome> {
    try {
        const { Channel, invoke } = await tauri();
        const channel = new Channel<{ text: string }>();
        channel.onmessage = m => { if (m && typeof m.text === 'string') onDelta(m.text); };
        const out = await invoke<AskOutcome>('local_model_ask', { id, request, onDelta: channel });
        if (out && (out.status === 'done' || out.status === 'stopped' || out.status === 'error')) return out;
        return { status: 'error', code: 'shell', truncated: false };
    } catch (e) {
        return { status: 'error', code: 'shell', detail: e instanceof Error ? e.message : String(e), truncated: false };
    }
}

/** Stop one ask, or every one (no id). */
export function stopLocalModel(id?: number): void {
    void tauri().then(t => t.invoke('local_model_stop', id === undefined ? {} : { id })).catch(() => undefined);
}

export async function testLocalModel(endpoint: string, allowRemote: boolean, model: string): Promise<TestOutcome> {
    try {
        const { invoke } = await tauri();
        return await invoke<TestOutcome>('local_model_test', { endpoint, allowRemote, model });
    } catch (e) {
        return { ok: false, code: 'shell', detail: e instanceof Error ? e.message : String(e), models: [], loopback: false };
    }
}

const GUARD_WORDS: Record<string, string> = {
    'not-loopback': 'That address isn’t this PC. Notes go to another machine only after you confirm it in the model settings.',
    malformed: 'That address can’t be read. It should look like http://127.0.0.1:11434.',
    scheme: 'The address has to start with http:// or https://.',
    credentials: 'Leave the user name and password out of the address.',
    extra: 'Leave the ? and # parts out of the address.',
};

/** An outcome's code in words fit to show. */
export function describeOutcome(o: { code?: string; detail?: string }, endpoint: string): string {
    switch (o.code) {
        case 'refused': return GUARD_WORDS[o.detail ?? ''] ?? GUARD_WORDS.malformed;
        case 'not-running': return `Nothing is answering at ${endpoint}. Start Ollama, or LM Studio’s server, and try again.`;
        case 'timeout': return 'The model didn’t answer in time. A big model can take a while to load the first time: try again, or pick a smaller one.';
        case 'http': return `The model server said no: ${o.detail ?? 'an error'}.`;
        case 'redirect': return 'The model server tried to send the request somewhere else. It was not followed.';
        case 'server': return `The model stopped with an error: ${o.detail ?? 'no reason given'}.`;
        case 'model': return 'Set a model name in the model settings first.';
        case 'too-large': return 'That’s too much text to send at once. Pick fewer notes.';
        case 'bad-reply': return 'The reply didn’t look like an OpenAI-compatible answer. Check that the address is Ollama’s or LM Studio’s.';
        case 'network': return `Couldn’t reach the model server${o.detail ? `: ${o.detail}` : ''}.`;
        default: return 'Couldn’t ask the model this time.';
    }
}
