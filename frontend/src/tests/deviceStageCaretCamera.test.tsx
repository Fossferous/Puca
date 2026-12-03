/**
 * WHILE TYPING, ONLY A TEXT BOX'S CARET MOVES THE PICTURE (2026-11-20, the
 * owner controlling a PC from the Android app: "a lot of clicks seem to
 * needlessly bring the keyboard up and change zoom" — what zooms is the PC's
 * picture on the stage).
 *
 * With the keyboard bar up, the stage's caret camera puts the remote caret in
 * the band between the bar and the soft keyboard. It also moved for things
 * that are not a caret:
 *
 *  - every TAP, a second after the caret last moved. The pointer fallback
 *    (the tap stands in for a caret the host does not report) judged "the
 *    host is silent" by how recently a report had come, and an agent reports
 *    only on change: a caret sitting still in its text box read as a silent
 *    peer, so a tap on a button zoomed and panned the picture to the button;
 *  - a focused BUTTON, which tier 3 reports as the element's box ('field'):
 *    the camera flew to it.
 *
 * Now the fallback places on the last aim only when the user TYPES, and only
 * while the latest report is not a measured caret; and only a measured caret
 * moves the picture.
 *
 * And (2026-12-03, the owner typing in RuneLite: "the keyboard text following
 * is flaky") in a WebView RESIZED for the keyboard (Android 14 and older) the
 * caret is followed; there a host that answers there is no caret gets no
 * pointer stand-in (the whole picture is above the keyboard), where a
 * keyboard laid over the picture still gets it; and a report of no caret
 * forgets the caret it replaces, so a re-layout does not fly back to it.
 * Driven through the REAL stage (session mocked) on a
 * phone-shaped box with a keyboard band, the rig of
 * deviceStageZoomFollowSwitch.test.tsx.
 */
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';

type Snapshot = Record<string, unknown>;
const h = vi.hoisted(() => ({
    listeners: new Set<(s: Snapshot[]) => void>(),
    snapshot: [] as Snapshot[],
    caretSubs: new Set<(r: unknown) => void>(),
    sendInput: vi.fn(),
    storage: new Map<string, string>(),
    kb: { visible: false, top: null as number | null, source: 'none' as string },
    kbWatch: null as ((i: unknown) => void) | null,
}));

vi.mock('../api/devices/session', () => ({
    sendViewSize: () => { /* the fit is not under test */ },
    ALL_DISPLAYS: 255,
    subscribeSessions: (l: (s: Snapshot[]) => void) => {
        h.listeners.add(l);
        l(h.snapshot);
        return () => { h.listeners.delete(l); };
    },
    subscribeCaret: (_id: string, cb: (r: unknown) => void) => {
        h.caretSubs.add(cb);
        return () => { h.caretSubs.delete(cb); };
    },
    setCaretTracking: () => { /* noop */ },
    sendInput: (...a: unknown[]) => h.sendInput(...a),
    requestMonitor: () => { /* noop */ },
    requestKeyframe: () => true,
    setCursorOwned: () => { /* noop */ },
    endSession: () => { /* noop */ },
    sendClipboard: async () => null,
    sendStreamQuality: () => { /* noop */ },
    setPrivacyMode: () => { /* noop */ },
    sendPowerAction: () => true,
    deviceDiagnosticsWindow: async () => [],
    activeSessions: () => [],
    requestFileAccess: () => { /* noop */ },
    deviceStatsSample: async () => null,
    latencyProbeUsable: () => false,
    sendLatencyProbe: () => false,
    noteFramePresented: () => { /* noop */ },
    subscribeLatency: () => () => { /* unsubscribe */ },
}));
vi.mock('../api/devices/tunnel', () => ({
    tunnelStatus: async () => ({ listeners: [], inbound_streams: 0, outbound_streams: 0, forwards: [] }),
}));
vi.mock('../api/devices/chords', () => ({ sendChord: () => true }));
vi.mock('../api/platform', async (importOriginal) => {
    const real = await importOriginal<typeof import('../api/platform')>();
    return { ...real, isMobile: () => true, isTauri: () => false };
});
vi.mock('../api/keyboardInset', () => ({
    currentKeyboardInset: () => h.kb,
    watchKeyboardInset: (cb: (i: unknown) => void) => { h.kbWatch = cb; return () => { h.kbWatch = null; }; },
}));

const { DeviceStage } = await import('../components/DeviceStage');

/** The surface's own box: a phone, its keyboard bar and soft keyboard over
 *  it (the WebView is not resized for the IME, so there is a band). */
const BOX = { w: 390, h: 799 };
const KEYBAR_H = 140;
const TOOLBAR_H = 56;
const MONITORS = [{ id: 0, label: 'Main display', left: 0, top: 0, width: 1920, height: 1080 }];

beforeEach(() => {
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout', 'setInterval', 'clearInterval', 'requestAnimationFrame', 'cancelAnimationFrame', 'Date'] });
    Object.defineProperty(HTMLVideoElement.prototype, 'videoWidth', { configurable: true, get: () => 1920 });
    Object.defineProperty(HTMLVideoElement.prototype, 'videoHeight', { configurable: true, get: () => 1080 });
    Object.defineProperty(HTMLElement.prototype, 'offsetWidth', { configurable: true, get: () => BOX.w });
    Object.defineProperty(HTMLElement.prototype, 'offsetHeight', { configurable: true, get: () => BOX.h });
    h.kb = { visible: false, top: null, source: 'none' };
    h.kbWatch = null;
    HTMLElement.prototype.getBoundingClientRect = function (this: HTMLElement) {
        const rect = (top: number, height: number) => ({
            x: 0, y: top, left: 0, top, right: BOX.w, bottom: top + height, width: BOX.w, height, toJSON: () => ({}),
        });
        if (this.classList.contains('device-stage-keyboard-overlay')) return rect(0, KEYBAR_H);
        if (this.classList.contains('device-stage-mobile-toolbar')) return rect(0, TOOLBAR_H);
        if (this.classList.contains('device-stage-surface')) return rect(parseFloat(this.style.marginTop) || 0, BOX.h);
        return rect(0, BOX.h);
    };
    HTMLMediaElement.prototype.play = () => Promise.resolve();
    HTMLMediaElement.prototype.pause = () => { /* noop */ };
    (globalThis as unknown as { ResizeObserver: unknown }).ResizeObserver = class {
        observe() { /* noop */ } unobserve() { /* noop */ } disconnect() { /* noop */ }
    };
    window.matchMedia = ((q: string) => ({
        matches: q.includes('coarse'), media: q, onchange: null,
        addEventListener() { /* noop */ }, removeEventListener() { /* noop */ },
        addListener() { /* noop */ }, removeListener() { /* noop */ }, dispatchEvent() { return false; },
    })) as unknown as typeof window.matchMedia;
    h.storage.clear();
    // Touch mode: a finger down is a press where it lands.
    h.storage.set('device-stage-mouse-mode', 'touch');
    vi.mocked(localStorage.getItem).mockImplementation((k: string) => h.storage.get(k) ?? null);
    vi.mocked(localStorage.setItem).mockImplementation((k: string, v: string) => { h.storage.set(k, v); });
    h.listeners.clear();
    h.caretSubs.clear();
    h.snapshot = [];
    h.sendInput.mockClear();
});

let root: Root | null = null;
let host: HTMLDivElement | null = null;
afterEach(async () => {
    if (root) await act(async () => root!.unmount());
    host?.remove();
    root = null;
    host = null;
    vi.useRealTimers();
});

function session(): Snapshot {
    return {
        id: 'ds-1', role: 'controller', peerDevice: 'dev-host', phase: 'active',
        stream: new MediaStream(), captureSize: null, error: null,
        monitors: MONITORS, activeMonitor: 0,
        filesChannel: null, fileRoot: null, fileScopeKind: null, filesOnly: false, audioHub: false,
        privacyActive: false, cursorOwned: false, reconnecting: false,
        awaitingMedia: false, mediaRestarting: false, secureDesktop: false, cursorClipped: false,
        shareUser: null, viewOnly: false, unattended: true, powerNotice: null,
    };
}

const sleep = (ms: number) => act(async () => { await vi.advanceTimersByTimeAsync(ms); });
const surface = () => host!.querySelector('.device-stage-surface') as HTMLElement;
const field = () => host!.querySelector('input.device-stage-keyboard-capture') as HTMLInputElement;

function transform(): { scale: number; x: number; y: number } {
    const el = host!.querySelector('.device-stage-canvas') as HTMLElement;
    const m = /translate\(([-\d.e]+)px, ([-\d.e]+)px\) scale\(([-\d.e]+)\)/.exec(el.style.transform)!;
    return { x: Number(m[1]), y: Number(m[2]), scale: Number(m[3]) };
}

/** Mounted, with the keyboard bar opened by its button and the soft keyboard
 *  up over the lower part of the surface: the caret camera is live. */
async function typing() {
    h.snapshot = [session()];
    host = document.createElement('div');
    document.body.appendChild(host);
    root = createRoot(host);
    await act(async () => { root!.render(<DeviceStage />); });
    await sleep(100);
    const kbBtn = host.querySelector('button[title="Keyboard"]') as HTMLButtonElement;
    await act(async () => { kbBtn.click(); });
    await sleep(50);
    h.kb = { visible: true, top: KEYBAR_H + 360, source: 'native' };
    await act(async () => { h.kbWatch?.(h.kb); });
    await sleep(50);
}

async function caret(r: Record<string, unknown>) {
    await act(async () => { for (const cb of [...h.caretSubs]) cb({ mon: 0, surf: 1, seq: 1, ...r }); });
    await sleep(50);
}
const TEXT = (x: number, y: number) => ({ vis: true, x, y, w: 1 / 1920, h: 18 / 1080, src: 'win32' });

/** A finger tapping the picture at a client point. jsdom draws no zoom, so
 *  the stage maps the point onto the picture as fitted: 390x219 letterboxed
 *  from y 290 down. The aim that went out is returned, to prove it did. */
async function tap(x: number, y: number): Promise<{ x: number; y: number }> {
    const ev = (type: string) => new PointerEvent(type, {
        bubbles: true, cancelable: true, pointerId: 5, pointerType: 'touch', button: 0, clientX: x, clientY: y,
    });
    h.sendInput.mockClear();
    await act(async () => { surface().dispatchEvent(ev('pointerdown')); });
    await act(async () => { surface().dispatchEvent(ev('pointerup')); });
    await sleep(100);
    const move = h.sendInput.mock.calls.map(c => c[1] as { t?: string; x?: number; y?: number }).find(e => e.t === 'move');
    expect(move, 'precondition: the tap aimed somewhere on the picture').toBeTruthy();
    return { x: move!.x!, y: move!.y! };
}

const same = (a: { scale: number; x: number; y: number }, b: { scale: number; x: number; y: number }) =>
    Math.abs(a.scale - b.scale) < 1e-9 && Math.abs(a.x - b.x) < 1e-6 && Math.abs(a.y - b.y) < 1e-6;

describe('a host that reports the caret', () => {
    it('a tap on a button while typing does not move the picture, however long the caret has sat still', async () => {
        await typing();
        await caret(TEXT(0.3, 0.7));
        const placed = transform();
        expect(placed.scale, 'precondition: the camera zoomed to the caret').toBeGreaterThan(1);
        // The caret sits still in its text box; the agent says nothing more.
        await sleep(2_000);
        await tap(60, 300);
        await tap(330, 480);
        expect(same(transform(), placed), `the picture moved for a tap: ${JSON.stringify(placed)} -> ${JSON.stringify(transform())}`).toBe(true);
    });

    it('a focused button, reported by its box, does not move the picture', async () => {
        await typing();
        await caret(TEXT(0.3, 0.7));
        const placed = transform();
        await caret({ vis: true, x: 0.8, y: 0.1, w: 0.08, h: 0.03, src: 'field' });
        expect(same(transform(), placed), `the camera flew to the button: ${JSON.stringify(transform())}`).toBe(true);
        // Nor does Chromium's hidden caret (an older agent's report of it).
        await caret({ vis: true, x: 0.8, y: 0.1, w: 0, h: 18 / 1080, src: 'msaa' });
        expect(same(transform(), placed)).toBe(true);
        // POSITIVE CONTROL: a text box's caret over there does.
        await caret(TEXT(0.8, 0.1));
        expect(same(transform(), placed), 'a measured caret out of view must move the picture').toBe(false);
    });
});

describe('a host that reports no caret (the pointer stands in for it)', () => {
    it('places on the last tap when the user TYPES, never on the tap itself (a SILENT host: nothing on the channel)', async () => {
        await typing();
        // Nobody reports a caret: after its grace the camera places on the
        // aim, the readable band the documented fallback gives.
        await sleep(700);
        const placed = transform();
        expect(placed.scale, 'precondition: the fallback placed the band').toBeGreaterThan(1);
        await tap(40, 470);
        expect(same(transform(), placed), `the picture moved for a tap: ${JSON.stringify(transform())}`).toBe(true);
        // A key goes out: now the tap stands in for the caret.
        await act(async () => { field().dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true, cancelable: true })); });
        await sleep(100);
        expect(h.sendInput.mock.calls.some(c => (c[1] as { t?: string; code?: string }).code === 'Enter'), 'precondition: the key went out').toBe(true);
        expect(same(transform(), placed), 'typing after the tap places the band on it').toBe(false);
    });

    // Where the keyboard is laid OVER the picture (Android 15 and later) the
    // stand-in's placement is the only way to lift the bottom rows above it,
    // so a host that answers there is no caret still gets it there (the
    // resized WebView below is where it does not).
    it('a host that ANSWERS there is no caret, the keyboard OVER the picture: the pointer still stands in after the grace', async () => {
        await typing();
        await caret({ vis: false, x: 0, y: 0, w: 0, h: 0, src: null });
        await sleep(700);
        expect(transform().scale, 'the stand-in placed the band').toBeGreaterThan(1);
    });
});

describe('a host that ANSWERS there is no caret, in a WebView resized for the keyboard', () => {
    let innerH = 844;
    beforeEach(() => {
        innerH = 844;
        Object.defineProperty(window, 'innerHeight', { configurable: true, get: () => innerH });
    });
    afterEach(() => { Reflect.deleteProperty(window, 'innerHeight'); BOX.h = 799; });

    // A current agent answers `track on` at once (stream.rs: "the immediate
    // vis:false ACK ... lets the viewer tell 'no caret here' from 'an agent
    // that has never heard of this channel'"). RuneLite never has a caret
    // (Java, no Access Bridge), and its chat line takes what is typed wherever
    // the mouse last clicked: the pointer standing in for the caret zoomed onto
    // the click instead of the words (2026-12-03). The whole picture is above
    // the keyboard here: nothing to stand in for.
    it('a host that ANSWERS there is no caret (RuneLite): no placement on the grace, nor on typing after a tap', async () => {
        await typingResized(() => { innerH = 504; });
        const before = transform();
        await caret({ vis: false, x: 0, y: 0, w: 0, h: 0, src: null });
        await sleep(700);
        expect(same(transform(), before), `the grace placed on the pointer: ${JSON.stringify(transform())}`).toBe(true);
        await tap(40, BOX.h / 2);   // the <video> is measured from the top of the window in this rig
        await act(async () => { field().dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true, cancelable: true })); });
        await sleep(100);
        expect(h.sendInput.mock.calls.some(c => (c[1] as { t?: string; code?: string }).code === 'Enter'), 'precondition: the key went out').toBe(true);
        expect(same(transform(), before), `typing after a click placed on the click: ${JSON.stringify(transform())}`).toBe(true);
        // POSITIVE CONTROL: a measured caret, when one comes, still moves it.
        await caret(TEXT(0.3, 0.7));
        expect(transform().scale, 'a text box\'s caret zooms as ever').toBeGreaterThan(1);
    });
});

// ANDROID 14 AND OLDER RESIZE THE WEBVIEW FOR THE KEYBOARD (the owner's
// phone: its stage went from 2251 to 984 device px tall as the keyboard came
// up, 2026-12-01). The surface is then laid out between the key bar and the
// window's new bottom, the keyboard overlaps none of it, and the band is the
// whole surface, which caretBandFrom took for "no keyboard": the camera never
// followed the caret there, except when the keyboard's inset arrived before
// the re-layout (2026-12-03, "the keyboard text following is flaky").
/** The keyboard up, the window 340 px shorter for it (`shrink` sets the
 *  window's height): the surface is the 364 px between the 140 px bar and the
 *  window's new bottom. */
async function typingResized(shrink: (() => void) | null) {
    h.snapshot = [session()];
    host = document.createElement('div');
    document.body.appendChild(host);
    root = createRoot(host);
    await act(async () => { root!.render(<DeviceStage />); });
    await sleep(100);
    const kbBtn = host.querySelector('button[title="Keyboard"]') as HTMLButtonElement;
    await act(async () => { kbBtn.click(); });
    await sleep(50);
    shrink?.();
    BOX.h = 364;
    h.kb = { visible: true, top: KEYBAR_H + BOX.h, source: 'native' };
    await act(async () => { h.kbWatch?.(h.kb); });
    await act(async () => { host!.querySelector('video')!.dispatchEvent(new Event('resize')); });
    await sleep(50);
}

describe('a WebView resized for the keyboard', () => {
    let innerH = 844;
    beforeEach(() => {
        innerH = 844;
        Object.defineProperty(window, 'innerHeight', { configurable: true, get: () => innerH });
    });
    afterEach(() => { Reflect.deleteProperty(window, 'innerHeight'); });
    afterEach(() => { BOX.h = 799; });
    const shrinkWindow = () => { innerH = 504; };
    /** The keyboard re-laid out with the WebView still shortened for it (its
     *  suggestion strip gone): the surface 56 px taller, the band with it.
     *  Only the band changes: no <video> resize, so the box re-clamp is not
     *  what moves the view. */
    async function relayout() {
        innerH = 560;
        BOX.h = 420;
        h.kb = { visible: true, top: KEYBAR_H + BOX.h, source: 'native' };
        await act(async () => { h.kbWatch?.(h.kb); });
        await sleep(50);
    }

    it('the camera follows the caret: zooms to it, and moves with it', async () => {
        await typingResized(shrinkWindow);
        await caret(TEXT(0.3, 0.7));
        const placed = transform();
        expect(placed.scale, 'the camera zoomed to the caret').toBeGreaterThan(1);
        await caret(TEXT(0.8, 0.2));
        expect(same(transform(), placed), 'the caret moved far, the view with it').toBe(false);
    });

    it('CONTROL: the same surface with the window NOT shortened (a floating keyboard over nothing) is no band', async () => {
        await typingResized(null);
        await caret(TEXT(0.3, 0.7));
        expect(transform().scale, 'no keyboard covers the stage: nothing to zoom for').toBe(1);
    });

    // Typing in an editor, then a click into RuneLite with the keyboard up:
    // the host reports no caret. The view holds, and the editor's caret, no
    // longer focused, is not flown back to when the band changes (review of
    // the 2026-12-03 change).
    it('a report of no caret after a caret forgets it: a re-layout does not fly back to the old caret', async () => {
        await typingResized(shrinkWindow);
        await caret(TEXT(0.3, 0.7));
        const placed = transform();
        expect(placed.scale, 'precondition: the camera zoomed to the caret').toBeGreaterThan(1);
        await caret({ vis: false, x: 0, y: 0, w: 0, h: 0, src: null });
        expect(same(transform(), placed), 'no caret holds the view').toBe(true);
        await relayout();
        expect(same(transform(), placed), `the view went back to a caret that has gone: ${JSON.stringify(placed)} -> ${JSON.stringify(transform())}`).toBe(true);
    });

    it('CONTROL: with the caret still there, the same re-layout re-places it', async () => {
        await typingResized(shrinkWindow);
        await caret(TEXT(0.3, 0.7));
        const placed = transform();
        await relayout();
        expect(same(transform(), placed), 'the band changed: the caret is placed again in it').toBe(false);
    });
});
