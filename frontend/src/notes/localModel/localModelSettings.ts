/**
 * The "Ask your local model" setting: off by default, the endpoint, the model
 * name, and — only for an endpoint that is not this PC — the person's second
 * confirmation that notes may leave it unencrypted.
 *
 * ON THIS DEVICE, NEVER SYNCED. Which model server answers is a fact about
 * this PC, not about the account, so it is not in the sealed Notes document
 * (notesPrefsSync.ts) the way the reminder times are. Namespaced per account
 * like notesPrefs, so a second account on the same PC starts with it off.
 *
 * The confirmation is stored as the exact endpoint it was given for: edit the
 * address and it no longer applies, so a typo cannot inherit a yes given for
 * another machine. The shell's guard (local_model.rs check_endpoint) refuses
 * a non-loopback endpoint without it whatever this module says; the check
 * here only decides what the settings show.
 */
import { useSyncExternalStore } from 'react';
import { currentUserIdFromToken } from '../../api/auth';

export const DEFAULT_ENDPOINT = 'http://127.0.0.1:11434';

export interface LocalModelSettings {
    enabled: boolean;
    endpoint: string;
    model: string;
    /** The endpoint (trimmed) the person confirmed may receive notes off
     *  this PC, unencrypted. Null: none. */
    remoteConfirmed: string | null;
}

export const DEFAULT_LOCAL_MODEL: LocalModelSettings = Object.freeze({
    enabled: false,
    endpoint: DEFAULT_ENDPOINT,
    model: '',
    remoteConfirmed: null,
}) as LocalModelSettings;

const keyFor = (uid: number) => `notes-local-model:${uid}`;

export function parseLocalModel(raw: string | null): LocalModelSettings {
    if (!raw) return DEFAULT_LOCAL_MODEL;
    try {
        const v = JSON.parse(raw) as Partial<LocalModelSettings>;
        return {
            enabled: v.enabled === true,
            endpoint: typeof v.endpoint === 'string' && v.endpoint.length <= 2048 ? v.endpoint : DEFAULT_ENDPOINT,
            model: typeof v.model === 'string' && v.model.length <= 200 ? v.model : '',
            remoteConfirmed: typeof v.remoteConfirmed === 'string' ? v.remoteConfirmed : null,
        };
    } catch {
        return DEFAULT_LOCAL_MODEL;
    }
}

/**
 * Is this endpoint this PC? `true`/`false`, or null when it cannot be read.
 * The same rule as the shell's: 127.0.0.0/8, ::1 and `localhost`, read the
 * way the URL standard reads them (127.1 is 127.0.0.1).
 */
export function isLoopbackEndpoint(raw: string): boolean | null {
    let u: URL;
    try {
        u = new URL(raw.trim());
    } catch {
        return null;
    }
    if (u.protocol !== 'http:' && u.protocol !== 'https:') return null;
    const h = u.hostname.toLowerCase();
    if (!h) return null;
    if (h === 'localhost' || h === '[::1]') return true;
    return /^127\.\d{1,3}\.\d{1,3}\.\d{1,3}$/.test(h);
}

/** May this request go to an endpoint that is not this PC? Only when the
 *  confirmation was given for exactly this address. */
export function remoteAllowed(s: LocalModelSettings): boolean {
    return s.remoteConfirmed !== null && s.remoteConfirmed === s.endpoint.trim();
}

let snapshot: { uid: number | null; value: LocalModelSettings } | null = null;
const listeners = new Set<() => void>();

function read(): LocalModelSettings {
    const uid = currentUserIdFromToken();
    if (snapshot && snapshot.uid === uid) return snapshot.value;
    let value = DEFAULT_LOCAL_MODEL;
    if (uid) {
        try {
            value = parseLocalModel(localStorage.getItem(keyFor(uid)));
        } catch {
            value = DEFAULT_LOCAL_MODEL;
        }
    }
    snapshot = { uid, value };
    return value;
}

export function loadLocalModel(): LocalModelSettings {
    return read();
}

/** Write a change. Signed out, nothing is written. */
export function saveLocalModel(patch: Partial<LocalModelSettings>): LocalModelSettings {
    const uid = currentUserIdFromToken();
    const prev = read();
    const next: LocalModelSettings = { ...prev, ...patch };
    // A new address never inherits a yes given for the old one.
    if (patch.endpoint !== undefined && patch.endpoint.trim() !== prev.endpoint.trim() && patch.remoteConfirmed === undefined) {
        next.remoteConfirmed = null;
    }
    if (!uid) return prev;
    try {
        localStorage.setItem(keyFor(uid), JSON.stringify(next));
    } catch {
        /* storage refused: the change lasts this session */
    }
    snapshot = { uid, value: next };
    listeners.forEach(l => l());
    return next;
}

function subscribe(cb: () => void): () => void {
    listeners.add(cb);
    const onStorage = (e: StorageEvent) => {
        if (e.key && e.key.startsWith('notes-local-model:')) { snapshot = null; cb(); }
    };
    window.addEventListener('storage', onStorage);
    return () => {
        listeners.delete(cb);
        window.removeEventListener('storage', onStorage);
    };
}

export function useLocalModelSettings(): LocalModelSettings {
    return useSyncExternalStore(subscribe, read, () => DEFAULT_LOCAL_MODEL);
}

export function __resetLocalModelSettingsForTests(): void {
    snapshot = null;
    listeners.clear();
}
