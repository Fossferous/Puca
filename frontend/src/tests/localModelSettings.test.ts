// @vitest-environment jsdom
/**
 * The "Ask your local model" setting (notes/localModel/localModelSettings.ts)
 * and the page's half of the shell bridge (localModelShell.ts): off by
 * default, per account and per device, a confirmation for another machine
 * that belongs to one address, and the shell asked only on the desktop app.
 */
import { describe, it, expect, vi, beforeEach, type Mock } from 'vitest';

const h = vi.hoisted(() => ({
    uid: 7 as number | null,
    tauri: true,
    mobile: false,
    calls: [] as { cmd: string; args: Record<string, unknown> }[],
    answers: {} as Record<string, unknown>,
    channels: [] as { onmessage?: (m: unknown) => void }[],
}));

vi.mock('../api/auth', async importOriginal => ({
    ...(await importOriginal<typeof import('../api/auth')>()),
    currentUserIdFromToken: () => h.uid,
}));
vi.mock('../api/platform', async importOriginal => ({
    ...(await importOriginal<typeof import('../api/platform')>()),
    isTauri: () => h.tauri,
    isMobile: () => h.mobile,
}));
vi.mock('@tauri-apps/api/core', () => ({
    Channel: class {
        onmessage?: (m: unknown) => void;
        constructor() { h.channels.push(this); }
    },
    invoke: async (cmd: string, args: Record<string, unknown> = {}) => {
        h.calls.push({ cmd, args });
        const a = h.answers[cmd];
        if (a instanceof Error) throw a;
        return typeof a === 'function' ? (a as (x: Record<string, unknown>) => unknown)(args) : a;
    },
}));

const S = await import('../notes/localModel/localModelSettings');
const Shell = await import('../notes/localModel/localModelShell');

// The global setup replaces localStorage with bare vi.fn() stubs; back them
// with a Map, as notesPrefs.test.ts does.
const backing = new Map<string, string>();
beforeEach(() => {
    backing.clear();
    (localStorage.getItem as Mock).mockImplementation((k: string) => backing.get(k) ?? null);
    (localStorage.setItem as Mock).mockImplementation((k: string, v: string) => { backing.set(k, v); });
    S.__resetLocalModelSettingsForTests();
    Shell.__resetLocalModelShellForTests();
    h.uid = 7;
    h.tauri = true;
    h.mobile = false;
    h.calls = [];
    h.answers = {};
    h.channels = [];
});

describe('the setting', () => {
    it('is off by default, pointing at Ollama on this PC, with no model', () => {
        expect(S.loadLocalModel()).toEqual({ enabled: false, endpoint: 'http://127.0.0.1:11434', model: '', remoteConfirmed: null });
    });

    it('is kept per account on this device', () => {
        S.saveLocalModel({ enabled: true, model: 'llama3.1:8b' });
        expect(JSON.parse(backing.get('notes-local-model:7')!)).toMatchObject({ enabled: true, model: 'llama3.1:8b' });
        h.uid = 8;
        expect(S.loadLocalModel().enabled).toBe(false);
        h.uid = 7;
        expect(S.loadLocalModel().model).toBe('llama3.1:8b');
    });

    it('signed out, nothing is written', () => {
        h.uid = null;
        S.saveLocalModel({ enabled: true });
        expect(backing.size).toBe(0);
        expect(S.loadLocalModel().enabled).toBe(false);
    });

    it('a confirmation belongs to the address it was given for', () => {
        S.saveLocalModel({ endpoint: 'http://192.168.1.20:11434' });
        S.saveLocalModel({ remoteConfirmed: 'http://192.168.1.20:11434' });
        expect(S.remoteAllowed(S.loadLocalModel())).toBe(true);
        // Edited: the yes is gone, and editing back does not bring it back.
        S.saveLocalModel({ endpoint: 'http://192.168.1.21:11434' });
        expect(S.loadLocalModel().remoteConfirmed).toBeNull();
        expect(S.remoteAllowed(S.loadLocalModel())).toBe(false);
        S.saveLocalModel({ endpoint: 'http://192.168.1.20:11434' });
        expect(S.remoteAllowed(S.loadLocalModel())).toBe(false);
        // Whitespace around the same address is the same address.
        S.saveLocalModel({ remoteConfirmed: 'http://192.168.1.20:11434' });
        S.saveLocalModel({ endpoint: ' http://192.168.1.20:11434 ' });
        expect(S.remoteAllowed(S.loadLocalModel())).toBe(true);
    });

    it('a stored value of the wrong shape reads as the default', () => {
        expect(S.parseLocalModel('{not json')).toEqual(S.DEFAULT_LOCAL_MODEL);
        expect(S.parseLocalModel(JSON.stringify({ enabled: 'yes', endpoint: 5, model: null, remoteConfirmed: 1 }))).toEqual(S.DEFAULT_LOCAL_MODEL);
    });

    it('tells this PC from another machine the way the shell does', () => {
        for (const yes of ['http://127.0.0.1:11434', 'http://localhost:1234/v1', 'http://[::1]:8080', 'http://127.1:11434', 'https://LOCALHOST/']) {
            expect(S.isLoopbackEndpoint(yes), yes).toBe(true);
        }
        for (const no of ['http://192.168.1.20:11434', 'http://localhost.example.com', 'http://127.0.0.1.nip.io', 'http://0.0.0.0:11434', 'https://api.openai.com/v1']) {
            expect(S.isLoopbackEndpoint(no), no).toBe(false);
        }
        for (const bad of ['', '127.0.0.1:11434', 'ftp://127.0.0.1', 'not a url']) {
            expect(S.isLoopbackEndpoint(bad), bad).toBeNull();
        }
    });
});

describe('the shell bridge', () => {
    it('is asked for only on the desktop app', async () => {
        h.tauri = false;
        expect(await Shell.primeLocalModelSupport()).toBe(false);
        Shell.__resetLocalModelShellForTests();
        h.tauri = true;
        h.mobile = true;
        expect(await Shell.primeLocalModelSupport()).toBe(false);
        expect(h.calls).toEqual([]);
        Shell.__resetLocalModelShellForTests();
        h.mobile = false;
        h.answers.local_model_supported = true;
        expect(await Shell.primeLocalModelSupport()).toBe(true);
        Shell.__resetLocalModelShellForTests();
        // An older desktop app without the command.
        h.answers.local_model_supported = new Error('unknown command');
        expect(await Shell.primeLocalModelSupport()).toBe(false);
    });

    it('asks with the request and a channel, and hands each piece on', async () => {
        const got: string[] = [];
        h.answers.local_model_ask = () => {
            h.channels[0].onmessage?.({ text: 'Buy ' });
            h.channels[0].onmessage?.({ text: 'milk.' });
            return { status: 'done', truncated: false };
        };
        const req = { endpoint: 'http://127.0.0.1:11434', model: 'm', allowRemote: false, system: 's', prompt: 'p' };
        const out = await Shell.askLocalModel(42, req, t => got.push(t));
        expect(out).toEqual({ status: 'done', truncated: false });
        expect(got).toEqual(['Buy ', 'milk.']);
        expect(h.calls).toHaveLength(1);
        expect(h.calls[0].cmd).toBe('local_model_ask');
        expect(h.calls[0].args.id).toBe(42);
        expect(h.calls[0].args.request).toEqual(req);
        expect(h.calls[0].args.onDelta).toBe(h.channels[0]);
    });

    it('a shell that throws is an error outcome, never a rejection', async () => {
        h.answers.local_model_ask = new Error('boom');
        const out = await Shell.askLocalModel(1, { endpoint: '', model: '', allowRemote: false, system: '', prompt: '' }, () => {});
        expect(out.status).toBe('error');
        expect(out.code).toBe('shell');
    });

    it('stops one ask, or all of them', async () => {
        Shell.stopLocalModel(9);
        Shell.stopLocalModel();
        await vi.waitFor(() => expect(h.calls).toHaveLength(2));
        expect(h.calls).toEqual([{ cmd: 'local_model_stop', args: { id: 9 } }, { cmd: 'local_model_stop', args: {} }]);
    });

    it('words every code it can be given', () => {
        for (const code of ['refused', 'not-running', 'timeout', 'http', 'redirect', 'server', 'model', 'too-large', 'bad-reply', 'network', 'shell']) {
            const words = Shell.describeOutcome({ code, detail: 'not-loopback' }, 'http://127.0.0.1:11434');
            expect(words.length, code).toBeGreaterThan(10);
        }
        expect(Shell.describeOutcome({ code: 'not-running' }, 'http://127.0.0.1:11434')).toContain('http://127.0.0.1:11434');
        expect(Shell.describeOutcome({ code: 'refused', detail: 'not-loopback' }, '')).toMatch(/isn’t this PC/);
    });
});
