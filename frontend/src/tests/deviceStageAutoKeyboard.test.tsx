/**
 * THE STAGE'S OWN PLUMBING for the phone — mounted for real, for the first
 * time. Every DECISION here lives in a pure module with its own tests
 * (deviceAutoKeyboard.ts, deviceZoomFollow.ts); what this file pins is the
 * wiring between them and the session, which no pure test can see:
 *
 *  - a touch session on a phone asks the host to track the caret for its
 *    whole life (not only while the keyboard panel is up);
 *  - a press on the surface followed by a caret report opens the keyboard
 *    panel AND asks the native side to show the IME;
 *  - a press on the line of a caret that does not move opens nothing — a
 *    button beside a focused text box, the line of Chromium's hidden caret
 *    (2026-11-20, "a lot of clicks seem to needlessly bring the keyboard
 *    up and change zoom");
 *  - a focused button ('field') after a press does not;
 *  - closing the keyboard (its button, or Android's Back under the open bar)
 *    sticks on the line it was closed over until a text box takes the focus
 *    or the keyboard comes up, and a tap that moves the caret to another
 *    line opens it (a tap straight into another text box: a form's next
 *    field, another app from the taskbar, a page after the address bar); the
 *    keyboard going down with the app, a screen lock, a rotation or the
 *    window's focus is no close (each rule of that fails a case here when
 *    taken out: the hidden page, the take-back, the clock, the window's own
 *    focus, the width);
 *  - a keyboard put away under the open bar (Android's Back, the app going
 *    away) lets go of the bar's field once it has stayed down for
 *    PARK_AFTER_MS, so Chromium's tap rule (a tap with a text field focused
 *    shows the keyboard) brings nothing back on the next click on the
 *    picture (2026-12-03, RuneLite); Tap to type, the toolbar button and a
 *    keyboard that comes straight back keep or take the field again, and a
 *    hardware keyboard (never a measured soft one) is not parked;
 *  - the preference off means none of it — and no tracking either;
 *  - after the first frame, an unattended session on an older multi-screen
 *    host is asked for every screen, once.
 *
 * jsdom has no layout, no PointerEvent capture and no media pipeline, so the
 * rig stubs exactly what the stage reads: a 1920x1080 video drawn in a 390x844
 * box, a coarse pointer, a ResizeObserver that never fires. Touch mode is
 * forced (the trackpad machine's taps are timer-driven and are tested in
 * deviceGestures.test.ts); in touch mode a pointerdown IS a press.
 */
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';

// ---- the session layer, under test control ---------------------------------
type Snapshot = Record<string, unknown>;
const h = vi.hoisted(() => ({
    listeners: new Set<(s: Snapshot[]) => void>(),
    snapshot: [] as Snapshot[],
    caretSubs: new Map<string, Set<(r: unknown) => void>>(),
    sendInput: vi.fn(),
    setCaretTracking: vi.fn(),
    requestMonitor: vi.fn(),
    showMobileKeyboard: vi.fn(async () => true),
    inset: { visible: false, top: null as number | null, source: 'none' },
    insetWatchers: new Set<(i: unknown) => void>(),
    storage: new Map<string, string>(),
    /** The <video>'s intrinsic width: 0 = no frame has arrived yet. */
    videoW: 1920,
    /** The Android app (isAndroidApp); false plays an iPhone. */
    android: true,
}));

vi.mock('../api/devices/session', () => ({
    // The stage reports its size to the host on mount; the fit is not
    // under test here, and a mock without it is an effect that throws.
    sendViewSize: () => { /* noop */ },
    ALL_DISPLAYS: 255,
    subscribeSessions: (l: (s: Snapshot[]) => void) => {
        h.listeners.add(l);
        l(h.snapshot);
        return () => { h.listeners.delete(l); };
    },
    subscribeCaret: (id: string, cb: (r: unknown) => void) => {
        let set = h.caretSubs.get(id);
        if (!set) { set = new Set(); h.caretSubs.set(id, set); }
        set.add(cb);
        return () => { set!.delete(cb); };
    },
    setCaretTracking: (...a: unknown[]) => h.setCaretTracking(...a),
    sendInput: (...a: unknown[]) => h.sendInput(...a),
    requestMonitor: (...a: unknown[]) => h.requestMonitor(...a),
    requestKeyframe: () => true,
    setCursorOwned: () => {},
    endSession: () => {},
    sendClipboard: async () => null,
    sendStreamQuality: () => {},
    setPrivacyMode: () => {},
    sendPowerAction: () => true,
    deviceDiagnosticsWindow: async () => [],
    activeSessions: () => [],
    requestFileAccess: () => {},
    deviceStatsSample: async () => null,
    latencyProbeUsable: () => false,
    sendLatencyProbe: () => false,
    noteFramePresented: () => { /* noop */ },
    subscribeLatency: () => () => { /* unsubscribe */ },
}));
vi.mock('../api/devices/tunnel', () => ({
    tunnelStatus: async () => ({ inbound_streams: 0, outbound_streams: 0, forwards: [] }),
}));
vi.mock('../api/devices/chords', () => ({ sendChord: () => true }));
vi.mock('../api/platform', async (importOriginal) => {
    const real = await importOriginal<typeof import('../api/platform')>();
    return { ...real, isMobile: () => true, isTauri: () => false, isAndroidApp: () => h.android };
});
vi.mock('../api/keyboardInset', () => ({
    currentKeyboardInset: () => h.inset,
    watchKeyboardInset: (cb: (i: unknown) => void) => {
        h.insetWatchers.add(cb);
        return () => { h.insetWatchers.delete(cb); };
    },
}));
vi.mock('../api/mobileApp', async (importOriginal) => {
    const real = await importOriginal<typeof import('../api/mobileApp')>();
    return { ...real, showMobileKeyboard: () => h.showMobileKeyboard() };
});

const { DeviceStage } = await import('../components/DeviceStage');

// ---- the DOM the stage measures ----------------------------------------------
const BOX = { left: 0, top: 0, width: 390, height: 844 };
beforeEach(() => {
    // A picture to aim at: the <video> is 1920x1080 intrinsically, drawn in a
    // 390x844 box (the 2026-08-11 black-bars geometry the caret tests use).
    h.videoW = 1920;
    Object.defineProperty(HTMLVideoElement.prototype, 'videoWidth', { configurable: true, get: () => h.videoW });
    Object.defineProperty(HTMLVideoElement.prototype, 'videoHeight', { configurable: true, get: () => (h.videoW ? 1080 : 0) });
    Object.defineProperty(HTMLElement.prototype, 'offsetWidth', { configurable: true, get: () => BOX.width });
    Object.defineProperty(HTMLElement.prototype, 'offsetHeight', { configurable: true, get: () => BOX.height });
    HTMLElement.prototype.getBoundingClientRect = () => ({
        ...BOX, right: BOX.width, bottom: BOX.height, x: 0, y: 0, toJSON() { return this; },
    }) as DOMRect;
    HTMLMediaElement.prototype.play = () => Promise.resolve();
    HTMLMediaElement.prototype.pause = () => {};
    // jsdom has neither; the stage guards neither (a real phone has both).
    (globalThis as unknown as { ResizeObserver: unknown }).ResizeObserver = class {
        observe() {} unobserve() {} disconnect() {}
    };
    window.matchMedia = (() => ({
        matches: true, media: '', onchange: null,
        addEventListener() {}, removeEventListener() {},
        addListener() {}, removeListener() {}, dispatchEvent() { return false; },
    })) as unknown as typeof window.matchMedia;
    // The setup.ts localStorage is a bag of vi.fn(); give it a real store so
    // the stage's preferences can be set per test. Touch mode, so a
    // pointerdown is a press without the trackpad machine's timers.
    h.storage.clear();
    h.storage.set('device-stage-mouse-mode', 'touch');
    (localStorage.getItem as unknown as ReturnType<typeof vi.fn>).mockImplementation(
        (k: string) => h.storage.get(k) ?? null);
    (localStorage.setItem as unknown as ReturnType<typeof vi.fn>).mockImplementation(
        (k: string, v: string) => { h.storage.set(k, v); });

    h.listeners.clear();
    h.caretSubs.clear();
    h.snapshot = [];
    h.sendInput.mockClear();
    h.setCaretTracking.mockClear();
    h.requestMonitor.mockClear();
    h.showMobileKeyboard.mockClear();
    h.showMobileKeyboard.mockImplementation(async () => true);
    h.inset = { visible: false, top: null, source: 'none' };
    h.insetWatchers.clear();
});

let root: Root | null = null;
let host: HTMLDivElement | null = null;
afterEach(async () => {
    if (root) await act(async () => root!.unmount());
    host?.remove();
    root = null;
    host = null;
});

const MONITORS = [
    { id: 0, label: 'Main display', left: 0, top: 0, width: 1920, height: 1080 },
    { id: 1, label: 'Display 2', left: 1920, top: 0, width: 1920, height: 1080 },
];

function session(over: Snapshot = {}): Snapshot {
    return {
        id: 'ds-1', role: 'controller', peerDevice: 'dev-host', phase: 'active',
        stream: new MediaStream(), captureSize: null, error: null,
        monitors: MONITORS, activeMonitor: 0,
        filesChannel: null, fileRoot: null, fileScopeKind: null, filesOnly: false,
        privacyActive: false, cursorOwned: false, reconnecting: false,
        awaitingMedia: false, mediaRestarting: false, secureDesktop: false,
        shareUser: null, viewOnly: false, unattended: true,
        ...over,
    };
}

async function mountWith(s: Snapshot) {
    h.snapshot = [s];
    host = document.createElement('div');
    document.body.appendChild(host);
    root = createRoot(host);
    await act(async () => { root!.render(<DeviceStage />); });
    await flush();
}

const flush = () => act(async () => {
    for (let i = 0; i < 4; i++) await new Promise(r => setTimeout(r, 0));
});

function surface(): HTMLElement {
    const el = host!.querySelector<HTMLElement>('.device-stage-surface');
    expect(el, 'the stage must be up').toBeTruthy();
    return el!;
}

/** A finger down on the picture, at a fraction of it. The stage's own
 *  normalizedOverVideo maps client px back to the same fraction, so the
 *  press the auto-keyboard records is exactly this. */
async function pressAt(fx: number, fy: number) {
    // 390x844 box, 1920x1080 picture: contain-fit is 390 wide, 219.375 tall,
    // letterboxed 312.3125 down.
    const dispH = 390 * 1080 / 1920;
    const offY = (844 - dispH) / 2;
    const clientX = fx * 390;
    const clientY = offY + fy * dispH;
    await act(async () => {
        surface().dispatchEvent(new MouseEvent('pointerdown', { bubbles: true, clientX, clientY, button: 0 }));
        surface().dispatchEvent(new MouseEvent('pointerup', { bubbles: true, clientX, clientY, button: 0 }));
    });
    await flush();
}

/** Client px of a picture fraction (the contain-fit geometry above). */
function clientOf(fx: number, fy: number) {
    const dispH = 390 * 1080 / 1920;
    const offY = (844 - dispH) / 2;
    return { clientX: fx * 390, clientY: offY + fy * dispH };
}

/** A finger down at one fraction, dragged to another, released — a
 *  selection or a window move, not a tap. */
async function dragFromTo(fx0: number, fy0: number, fx1: number, fy1: number) {
    const a = clientOf(fx0, fy0);
    const b = clientOf(fx1, fy1);
    await act(async () => {
        surface().dispatchEvent(new MouseEvent('pointerdown', { bubbles: true, ...a, button: 0 }));
        surface().dispatchEvent(new MouseEvent('pointermove', { bubbles: true, ...b, button: 0 }));
        surface().dispatchEvent(new MouseEvent('pointerup', { bubbles: true, ...b, button: 0 }));
    });
    await flush();
}

/** Two fingers down (the first lands like a tap would), then both up. jsdom
 *  MouseEvents carry no pointerId, so the second contact is given one via a
 *  PointerEvent-shaped init; React reads `pointerId` off the native event. */
async function pinchAt(fx: number, fy: number) {
    const a = clientOf(fx, fy);
    const b = clientOf(fx + 0.2, fy + 0.2);
    const ev = (type: string, init: Record<string, unknown>) => {
        const e = new MouseEvent(type, { bubbles: true, button: 0, ...init }) as MouseEvent & { pointerId?: number };
        Object.defineProperty(e, 'pointerId', { value: init.pointerId ?? 1 });
        return e;
    };
    await act(async () => {
        surface().dispatchEvent(ev('pointerdown', { ...a, pointerId: 1 }));
        surface().dispatchEvent(ev('pointerdown', { ...b, pointerId: 2 }));
        surface().dispatchEvent(ev('pointerup', { ...b, pointerId: 2 }));
        surface().dispatchEvent(ev('pointerup', { ...a, pointerId: 1 }));
    });
    await flush();
}

async function caret(id: string, r: Record<string, unknown>) {
    await act(async () => {
        for (const cb of h.caretSubs.get(id) ?? []) cb(r);
    });
    await flush();
}

const WIN32 = (x: number, y: number) => ({
    vis: true, x, y, w: 1 / 1920, h: 18 / 1080, src: 'win32', mon: 0, surf: 1, seq: 1,
});
const HIDDEN = { vis: false, x: 0, y: 0, w: 0, h: 0, src: null, mon: 0, surf: 1, seq: 0 };

const panel = () => host!.querySelector('.device-stage-keyboard-overlay');

describe('a phone session tracks the caret for its whole life', () => {
    it('asks the host on mount, before any keyboard panel exists', async () => {
        await mountWith(session());
        expect(h.setCaretTracking).toHaveBeenCalledWith('ds-1', true);
        expect(panel(), 'no panel yet — this is tracking for the auto-keyboard').toBeNull();
    });

    it('does not ask when the auto-keyboard is off (the camera asks later, on its own)', async () => {
        h.storage.set('device-stage-auto-keyboard', 'off');
        await mountWith(session());
        expect(h.setCaretTracking).not.toHaveBeenCalled();
    });

    it('does not ask for a view-only share — it cannot type, so there is nothing to open', async () => {
        await mountWith(session({ viewOnly: true }));
        expect(h.setCaretTracking).not.toHaveBeenCalled();
    });
});

describe('a finger on the picture never takes focus off the keyboard bar\'s field', () => {
    // A touch is followed by compatibility mouse events, and that mousedown's
    // default action moves focus to what was tapped — BODY, for the picture.
    // The IME stayed up (the native show) attached to nothing: typing went
    // nowhere, and a tap into a field that already held the caret undid the
    // very focus the at-press raise had just given (owner report,
    // 2026-10-07, "kb no longer seems to input"; reproduced in the Android
    // WebView with Gboard). Cancelling the pointerdown suppresses those mouse
    // events — jsdom has none to suppress, so this pins the cancellation and
    // e2e/device-stage-real-browser.mjs proves the focus in a real browser.
    const down = (pointerType: string) => new PointerEvent('pointerdown', {
        bubbles: true, cancelable: true, pointerId: 3, pointerType, button: 0, ...clientOf(0.5, 0.5),
    });

    it('a touch pointerdown on the picture is cancelled', async () => {
        await mountWith(session());
        const ev = down('touch');
        await act(async () => { surface().dispatchEvent(ev); });
        expect(ev.defaultPrevented).toBe(true);
        await act(async () => {
            surface().dispatchEvent(new PointerEvent('pointerup', { bubbles: true, pointerId: 3, pointerType: 'touch', ...clientOf(0.5, 0.5) }));
        });
    });

    it('POSITIVE CONTROL: a mouse keeps its ordinary semantics', async () => {
        await mountWith(session());
        const ev = down('mouse');
        await act(async () => { surface().dispatchEvent(ev); });
        expect(ev.defaultPrevented).toBe(false);
        await act(async () => {
            surface().dispatchEvent(new PointerEvent('pointerup', { bubbles: true, pointerId: 3, pointerType: 'mouse', ...clientOf(0.5, 0.5) }));
        });
    });
});

describe('a PHYSICAL keyboard while the keyboard bar is up (a Bluetooth keyboard, DeX)', () => {
    // The bar's field has focus, and the stage's full key forwarding stands
    // aside for editable targets — so only text and the bar's own keys
    // (Enter, Tab, Esc, arrows) reached the PC: Ctrl/Alt combos, Delete,
    // Home/End and the F-keys did not. (Before the focus fix a tap on the
    // picture moved focus to BODY and so, by accident, handed them to the
    // full forwarder.) Text must still go as TEXT, once.
    async function withBar(): Promise<HTMLInputElement> {
        await mountWith(session());
        const btn = host!.querySelector('button[title="Keyboard"]') as HTMLButtonElement;
        await act(async () => { btn.click(); });
        await flush();
        const field = host!.querySelector('input.device-stage-keyboard-capture') as HTMLInputElement;
        expect(field, 'precondition: the bar is up').toBeTruthy();
        field.focus();
        h.sendInput.mockClear();
        return field;
    }
    const press = async (field: HTMLElement, type: 'keydown' | 'keyup', init: KeyboardEventInit & { keyCode?: number }) => {
        const ev = new KeyboardEvent(type, { bubbles: true, cancelable: true, ...init });
        if (init.keyCode !== undefined) Object.defineProperty(ev, 'keyCode', { value: init.keyCode });
        await act(async () => { field.dispatchEvent(ev); });
        return ev;
    };
    const keys = () => h.sendInput.mock.calls.map(c => c[1] as { t?: string; code?: string; down?: boolean; text?: string });

    it('Delete, Home, End and the F-keys go to the PC, down and up, and stay out of the field', async () => {
        const field = await withBar();
        for (const [key, code] of [['Delete', 'Delete'], ['Home', 'Home'], ['End', 'End'], ['F5', 'F5']] as const) {
            const down = await press(field, 'keydown', { key, code });
            expect(down.defaultPrevented, `${key} must not also act locally`).toBe(true);
            await press(field, 'keyup', { key, code });
            expect(keys().filter(e => e.t === 'key' && e.code === code).map(e => e.down), key).toEqual([true, false]);
        }
    });

    it('Ctrl+C is a chord on the PC, and types nothing', async () => {
        const field = await withBar();
        await press(field, 'keydown', { key: 'Control', code: 'ControlLeft', ctrlKey: true });
        await press(field, 'keydown', { key: 'c', code: 'KeyC', ctrlKey: true });
        await press(field, 'keyup', { key: 'c', code: 'KeyC', ctrlKey: true });
        await press(field, 'keyup', { key: 'Control', code: 'ControlLeft' });
        expect(keys().filter(e => e.t === 'key').map(e => `${e.code}${e.down ? '+' : '-'}`))
            .toEqual(['ControlLeft+', 'KeyC+', 'KeyC-', 'ControlLeft-']);
        expect(keys().filter(e => e.t === 'text')).toEqual([]);
    });

    it('a plain character is left to the field, so it goes once, as text', async () => {
        const field = await withBar();
        const down = await press(field, 'keydown', { key: 'a', code: 'KeyA' });
        expect(down.defaultPrevented, 'the field must get it').toBe(false);
        expect(keys().filter(e => e.t === 'key'), 'no key event as well as the text').toEqual([]);
    });

    it('a soft keyboard\'s keydown (229 / Unidentified) is left to the field', async () => {
        const field = await withBar();
        const down = await press(field, 'keydown', { key: 'Unidentified', code: '', keyCode: 229 });
        expect(down.defaultPrevented).toBe(false);
        expect(keys()).toEqual([]);
    });

    it('Enter is sent once — by the bar, not twice', async () => {
        const field = await withBar();
        await press(field, 'keydown', { key: 'Enter', code: 'Enter' });
        await press(field, 'keyup', { key: 'Enter', code: 'Enter' });
        expect(keys().filter(e => e.t === 'key' && e.code === 'Enter').map(e => e.down)).toEqual([true, false]);
    });
});

describe('a press that lands in a text box opens the keyboard', () => {
    it('a press, then a caret that was not there: the panel mounts and the native show is asked', async () => {
        await mountWith(session());
        await caret('ds-1', HIDDEN);                 // the channel's ACK: no caret on the host
        await pressAt(0.5, 0.5);
        expect(h.sendInput, 'the press went out').toHaveBeenCalledWith('ds-1', { t: 'down', button: 0 });
        expect(panel(), 'nothing yet — the host has not answered').toBeNull();

        await caret('ds-1', WIN32(0.5, 0.5));
        expect(panel(), 'the caret appeared where the finger went').toBeTruthy();
        expect(h.showMobileKeyboard, 'and the IME is asked for natively — this is long after the gesture')
            .toHaveBeenCalled();
    });

    it('a press onto the line of a caret already there opens nothing until the caret moves to it', async () => {
        // Until 2026-11-20 this opened the keyboard at the press, decided from
        // the known caret alone ("near"): and so it did for every button on
        // that line. The host's word is the caret moving.
        await mountWith(session());
        await caret('ds-1', WIN32(0.4, 0.3));       // an already-focused field
        expect(panel()).toBeNull();
        await pressAt(0.5, 0.3 + 9 / 1080);          // same line, a little to the right
        expect(panel(), 'no report says the press went into the text').toBeNull();
        await caret('ds-1', WIN32(0.5, 0.3));       // the press put the caret there
        expect(panel(), 'the caret moved to the finger: the press went into the text').toBeTruthy();
    });

    it('a press elsewhere while that caret sits still does NOT open it', async () => {
        await mountWith(session());
        await caret('ds-1', WIN32(0.4, 0.3));
        await pressAt(0.4, 0.8);                     // far below the caret's line
        expect(panel()).toBeNull();
        // Positive control for the rig: the same press, then the caret
        // MOVING to it, does.
        await caret('ds-1', WIN32(0.4, 0.8));
        expect(panel()).toBeTruthy();
    });

    it('a focused button after the press is not a text box', async () => {
        await mountWith(session());
        await caret('ds-1', HIDDEN);
        await pressAt(0.7, 0.9);
        await caret('ds-1', { ...WIN32(0.7, 0.9), src: 'field', w: 0.08, h: 0.03 });
        expect(panel()).toBeNull();
    });

    it('a caret that appears with no press behind it (a page autofocusing) opens nothing', async () => {
        await mountWith(session());
        await caret('ds-1', HIDDEN);
        await caret('ds-1', WIN32(0.5, 0.5));
        expect(panel()).toBeNull();
    });

    it('with the preference off, a press and a caret open nothing', async () => {
        h.storage.set('device-stage-auto-keyboard', 'off');
        await mountWith(session());
        await pressAt(0.5, 0.5);
        // No tracking was asked for, so no subscriber exists to feed; the
        // stage simply never learns of a caret.
        expect(h.caretSubs.get('ds-1')?.size ?? 0).toBe(0);
        expect(panel()).toBeNull();
    });
});

describe('a gesture that is not a tap never opens the keyboard', () => {
    it('a DRAG across a known caret (a selection) does not open it, at the press or after', async () => {
        await mountWith(session());
        await caret('ds-1', WIN32(0.4, 0.3));
        await dragFromTo(0.4, 0.3 + 9 / 1080, 0.7, 0.3 + 9 / 1080);
        expect(panel(), 'the at-press verdict was "near", but the gesture was a drag').toBeNull();
        // And a caret moving to where the drag ended is not credited either:
        // the drag forgot its press.
        await caret('ds-1', WIN32(0.7, 0.3));
        expect(panel()).toBeNull();
        // Positive control for the rig: the same press as a TAP, the caret
        // moving to it, opens it.
        await pressAt(0.4, 0.3 + 9 / 1080);
        await caret('ds-1', WIN32(0.4, 0.3));
        expect(panel()).toBeTruthy();
    });

    it('a PINCH whose first finger lands on a known caret does not open it', async () => {
        await mountWith(session());
        await caret('ds-1', WIN32(0.4, 0.3));
        await pinchAt(0.4, 0.3 + 9 / 1080);
        expect(panel()).toBeNull();
        // Nor does a caret that then moves within the window — the pinch
        // cancelled the press.
        await caret('ds-1', WIN32(0.5, 0.3));
        expect(panel()).toBeNull();
    });

    it('a collapsed toolbar stays collapsed across an auto-raise', async () => {
        await mountWith(session());
        const collapse = host!.querySelector<HTMLButtonElement>('button[title="Collapse"]');
        expect(collapse, 'the toolbar is up').toBeTruthy();
        await act(async () => { collapse!.click(); });
        await flush();
        expect(host!.querySelector('.device-stage-mobile-toolbar'), 'collapsed').toBeNull();
        expect(host!.querySelector('.device-stage-mobile-toolbar-toggle'), 'the expand button is there').toBeTruthy();

        await caret('ds-1', HIDDEN);
        await pressAt(0.5, 0.5);
        await caret('ds-1', WIN32(0.5, 0.5));
        expect(panel(), 'the keyboard opened').toBeTruthy();
        expect(host!.querySelector('.device-stage-mobile-toolbar'), 'and the bar the user hid stayed hidden').toBeNull();
    });
});

describe('a tap that is not into a text box opens nothing (2026-11-20)', () => {
    // The owner, controlling a PC from the Android app: "a lot of clicks seem
    // to needlessly bring the keyboard up and change zoom".
    it('a button BESIDE a focused text box, on its line: left of it, right of it', async () => {
        await mountWith(session());
        await caret('ds-1', WIN32(0.4, 0.3));       // the text box has the focus
        for (const dx of [-200, 300, 600]) {
            await pressAt(0.4 + dx / 1920, 0.3 + 9 / 1080);
            expect(panel(), `a button ${dx} px from the caret`).toBeNull();
            // A tier flip re-sending the same caret is no move either.
            await caret('ds-1', { ...WIN32(0.4, 0.3), src: 'msaa' });
            expect(panel(), `…and the same caret re-sent (${dx} px)`).toBeNull();
            await caret('ds-1', WIN32(0.4, 0.3));
        }
        expect(h.showMobileKeyboard).not.toHaveBeenCalled();
    });

    it("the line Chromium's hidden caret was left on (msaa, 0 px wide)", async () => {
        await mountWith(session());
        const hidden = { ...WIN32(0.4, 0.3), src: 'msaa', w: 0 };
        await caret('ds-1', hidden);
        await pressAt(0.6, 0.3 + 9 / 1080);
        expect(panel(), 'a tap beside it').toBeNull();
        await pressAt(0.45, 0.3 + 9 / 1080);
        expect(panel(), 'a tap on it').toBeNull();
        // POSITIVE CONTROL: the tap gives the box the focus back and Chromium
        // shows its caret in place, 1 px wide: a text box took the focus.
        await caret('ds-1', { ...hidden, w: 1 / 1920 });
        expect(panel()).toBeTruthy();
    });
});

describe('closing the keyboard sticks on its line', () => {
    const kbButton = () => host!.querySelector('button[title="Keyboard"]') as HTMLButtonElement;
    async function raiseByTap() {
        await caret('ds-1', HIDDEN);
        await pressAt(0.5, 0.5);
        await caret('ds-1', WIN32(0.5, 0.5));
        expect(panel(), 'precondition: a tap into a text box opened it').toBeTruthy();
    }
    afterEach(() => { vi.useRealTimers(); });

    it('closed with its button: a caret the next taps move along its line leaves it closed, however long after', async () => {
        vi.useFakeTimers({ toFake: ['Date'] });
        await mountWith(session());
        await raiseByTap();
        await act(async () => { kbButton().click(); });
        await flush();
        expect(panel(), 'precondition: the button closed it').toBeNull();
        // Past the 5 s the stand-down used to last.
        vi.setSystemTime(Date.now() + 6_000);
        await pressAt(0.6, 0.5 + 9 / 1080);
        await caret('ds-1', WIN32(0.6, 0.5));       // same text box, same line
        expect(panel(), 'same line, 6 s later').toBeNull();
        vi.setSystemTime(Date.now() + 60_000);
        await pressAt(0.2, 0.5 + 9 / 1080);
        await caret('ds-1', WIN32(0.2, 0.5));
        expect(panel(), 'same line, a minute later').toBeNull();
        // The focus leaves the text (a button), then a text box takes it: on
        // that same line, so only the gap can be what opens it.
        await caret('ds-1', HIDDEN);
        await pressAt(0.4, 0.5 + 9 / 1080);
        await caret('ds-1', WIN32(0.4, 0.5));
        expect(panel(), 'POSITIVE CONTROL: a text box taking the focus opens it').toBeTruthy();
    });

    it('a caret a tap moves to ANOTHER line opens it: the host cannot tell another text box from it', async () => {
        vi.useFakeTimers({ toFake: ['Date'] });
        await mountWith(session());
        await raiseByTap();
        await act(async () => { kbButton().click(); });
        await flush();
        vi.setSystemTime(Date.now() + 6_000);
        await pressAt(0.5, 0.8 + 9 / 1080);
        await caret('ds-1', WIN32(0.5, 0.8));
        expect(panel(), 'another line, with no gap before it').toBeTruthy();
        // ...and that close is over: closed again, the new close holds on ITS
        // line, and the first one's line raises.
        await act(async () => { kbButton().click(); });
        await flush();
        expect(panel(), 'precondition: closed again').toBeNull();
        await pressAt(0.3, 0.8 + 9 / 1080);
        await caret('ds-1', WIN32(0.3, 0.8));
        expect(panel(), "CONTROL: the new close holds on its line").toBeNull();
        await pressAt(0.3, 0.5 + 9 / 1080);
        await caret('ds-1', WIN32(0.3, 0.5));
        expect(panel(), "the first close's line raises").toBeTruthy();
    });

    it("the raise onto another line ENDS the close: straight back on the first close's line raises again, until a new close", async () => {
        // The sink drops the record when it lets a raise through (review of
        // 0.9.867: nothing pinned it; the test above closes again before it
        // goes back, and that new close replaces the old one either way).
        vi.useFakeTimers({ toFake: ['Date'] });
        await mountWith(session());
        await raiseByTap();
        await act(async () => { kbButton().click(); });
        await flush();
        vi.setSystemTime(Date.now() + 2_000);
        await pressAt(0.5, 0.8 + 9 / 1080);
        await caret('ds-1', WIN32(0.5, 0.8));
        expect(panel(), 'another line: raised (the premise)').toBeTruthy();
        // Back on the line of the first close, with no close since: the
        // keyboard is asked for again, not held back by the close it ended.
        h.showMobileKeyboard.mockClear();
        await pressAt(0.3, 0.5 + 9 / 1080);
        await caret('ds-1', WIN32(0.3, 0.5));
        expect(h.showMobileKeyboard, "the first close's line, right after: not held").toHaveBeenCalled();
        // Only a NEW close holds it again, on its own line.
        await act(async () => { kbButton().click(); });
        await flush();
        expect(panel(), 'precondition: closed again').toBeNull();
        await pressAt(0.6, 0.5 + 9 / 1080);
        await caret('ds-1', WIN32(0.6, 0.5));
        expect(panel(), 'the new close holds on its line').toBeNull();
    });

    it("Android's Back under the open bar is a close too; the keyboard coming up again ends it", async () => {
        h.inset = { visible: true, top: 500, source: 'native' };
        await mountWith(session());
        await raiseByTap();
        const ime = async (visible: boolean) => {
            h.inset = { visible, top: visible ? 500 : 844, source: 'native' };
            await act(async () => { for (const w of h.insetWatchers) w(h.inset); });
            await flush();
        };
        // POSITIVE CONTROL: with the IME up, a tap that moves the caret
        // raises again (the native show is asked).
        h.showMobileKeyboard.mockClear();
        await pressAt(0.6, 0.5 + 9 / 1080);
        await caret('ds-1', WIN32(0.6, 0.5));
        expect(h.showMobileKeyboard, 'precondition: a raise asks the native show').toHaveBeenCalled();

        await ime(false);                            // the back gesture
        expect(panel(), 'the bar stays up').toBeTruthy();
        h.showMobileKeyboard.mockClear();
        await pressAt(0.7, 0.5 + 9 / 1080);
        await caret('ds-1', WIN32(0.7, 0.5));
        await pressAt(0.3, 0.5 + 9 / 1080);
        await caret('ds-1', WIN32(0.3, 0.5));
        expect(h.showMobileKeyboard, 'after Back, taps along the line bring no keyboard back').not.toHaveBeenCalled();

        await ime(true);                             // "Tap to type", or the button
        h.showMobileKeyboard.mockClear();
        await pressAt(0.6, 0.5 + 9 / 1080);
        await caret('ds-1', WIN32(0.6, 0.5));
        expect(h.showMobileKeyboard, 'the keyboard up again ends the close').toHaveBeenCalled();
    });

    // A host before 2026-11-20 (no `rev`) on a screen wider than 2000 px:
    // Chromium's caret object hides by going from 1 px wide to 0 in place,
    // and that agent sends nothing for it (under its 1/2000 epsilon). So the
    // address bar's caret stays "measured" here after a tap on the page took
    // the focus, and the address bar tapped again is a caret that MOVED along
    // the line it was closed on. (A text box on the page is another line,
    // which a close never holds.)
    const WIDE = [{ id: 0, label: 'Main display', left: 0, top: 0, width: 2560, height: 1440 }];
    const CHROMIUM = (x: number, y: number, rev?: number) => ({
        vis: true, x, y, w: 1 / 2560, h: 24 / 1440, src: 'msaa', mon: 0, surf: 1, seq: 1,
        ...(rev === undefined ? {} : { rev }),
    });
    async function raiseInChromium(rev?: number) {
        await caret('ds-1', { ...HIDDEN, ...(rev === undefined ? {} : { rev }) });
        await pressAt(0.5, 0.5);
        await caret('ds-1', CHROMIUM(0.5, 0.5, rev));
        expect(panel(), 'precondition: a tap into the address bar opened it').toBeTruthy();
        await act(async () => { kbButton().click(); });
        await flush();
        expect(panel(), 'precondition: the button closed it').toBeNull();
    }

    it("an OLDER host's Chromium caret, whose hide never arrives: held 5 s on its line, then the address bar opens it", async () => {
        vi.useFakeTimers({ toFake: ['Date'] });
        await mountWith(session({ monitors: WIDE }));
        await raiseInChromium();
        vi.setSystemTime(Date.now() + 2_000);
        await pressAt(0.6, 0.5 + 12 / 1440);
        await caret('ds-1', CHROMIUM(0.6, 0.5));     // further along the address bar
        expect(panel(), 'within 5 s, on the line it was closed on: held, as before 2026-11-20').toBeNull();
        vi.setSystemTime(Date.now() + 4_000);
        await pressAt(0.7, 0.3);                     // the page: Chromium hides its caret, nothing is sent
        await pressAt(0.3, 0.5 + 12 / 1440);
        await caret('ds-1', CHROMIUM(0.3, 0.5));     // the address bar again
        expect(panel(), 'the address bar tapped again 6 s later opens the keyboard').toBeTruthy();
    });

    it("CONTROL: a CURRENT host's (rev 2) Chromium caret sticks on its line like any other, until its hide arrives", async () => {
        vi.useFakeTimers({ toFake: ['Date'] });
        await mountWith(session({ monitors: WIDE }));
        await raiseInChromium(2);
        vi.setSystemTime(Date.now() + 6_000);
        await pressAt(0.6, 0.5 + 12 / 1440);
        await caret('ds-1', CHROMIUM(0.6, 0.5, 2));
        expect(panel(), 'the same text, 6 s later').toBeNull();
        await pressAt(0.3, 0.5 + 12 / 1440);
        await caret('ds-1', CHROMIUM(0.3, 0.5, 2));
        expect(panel(), 'the same line, further back').toBeNull();
        // The page takes the focus: this host says so. Then the address bar
        // again, on the line it was closed on.
        await caret('ds-1', { ...HIDDEN, rev: 2 });
        await pressAt(0.4, 0.5 + 12 / 1440);
        await caret('ds-1', CHROMIUM(0.4, 0.5, 2));
        expect(panel(), 'POSITIVE CONTROL: a text box taking the focus opens it').toBeTruthy();
    });
});

// After a close, a tap STRAIGHT into another text box (review of
// work/stage-taps, 2026-11-20). The close ended only when the host reported a
// gap (no caret, then a caret), and for a tap from one text box straight into
// another it reports none: a Win32 text box's caret is destroyed and the next
// one's created in one message dispatch, so the next 100 ms poll sees a caret
// that MOVED; the host holds a caret 1.2 s after it stops being measured
// (CARET_HOLD), which bridges a window switch from the taskbar and a
// Chromium hide. Every such tap was held, and the keyboard never came up by
// itself again until it was opened by hand. Before the branch a raise on
// another line went through at once. Taps along the line it was closed on
// stay held (the CONTROL in each).
describe('after a close, a tap straight into another text box opens it', () => {
    const kbButton = () => host!.querySelector('button[title="Keyboard"]') as HTMLButtonElement;
    const later = (ms: number) => { vi.setSystemTime(Date.now() + ms); };
    async function closeOver(report: Record<string, unknown>, hidden: Record<string, unknown> = HIDDEN) {
        await caret('ds-1', hidden);
        await pressAt(report.x as number, (report.y as number) + (report.h as number) / 2);
        await caret('ds-1', report);
        expect(panel(), 'precondition: a tap into a text box opened it').toBeTruthy();
        await act(async () => { kbButton().click(); });
        await flush();
        expect(panel(), 'precondition: the button closed it').toBeNull();
    }
    afterEach(() => { vi.useRealTimers(); });

    it('a Win32 form: field A closed, field B on another line tapped, no gap between their carets', async () => {
        vi.useFakeTimers({ toFake: ['Date'] });
        await mountWith(session());
        await closeOver(WIN32(0.5, 0.5));
        later(2_000);
        // CONTROL: further along field A's line, the close holds.
        await pressAt(0.6, 0.5 + 9 / 1080);
        await caret('ds-1', WIN32(0.6, 0.5));
        expect(panel(), 'field A again, on the line it was closed on').toBeNull();
        later(2_000);
        await pressAt(0.3, 0.7 + 9 / 1080);
        await caret('ds-1', WIN32(0.3, 0.7));
        expect(panel(), 'field B, the caret moved straight to it').toBeTruthy();
    });

    it("another app from the taskbar: its caret comes forward with it, then a tap into its text", async () => {
        vi.useFakeTimers({ toFake: ['Date'] });
        await mountWith(session());
        await closeOver(WIN32(0.5, 0.5));
        later(2_000);
        await pressAt(0.4, 0.98);                    // a taskbar button; A's caret is held 1.2 s
        await caret('ds-1', WIN32(0.6, 0.25));       // Word comes forward with its caret
        expect(panel(), 'CONTROL: a window coming forward is no tap into its text').toBeNull();
        later(2_000);
        await pressAt(0.2, 0.4 + 9 / 1080);
        await caret('ds-1', WIN32(0.2, 0.4));
        expect(panel(), "a tap into Word's text").toBeTruthy();
    });

    const WIDE = [{ id: 0, label: 'Main display', left: 0, top: 0, width: 2560, height: 1440 }];
    const CHROMIUM = (x: number, y: number) => ({
        vis: true, x, y, w: 1 / 2560, h: 24 / 1440, src: 'msaa', mon: 0, surf: 1, seq: 1, rev: 2,
    });
    it("another program's text box on the SAME row: a browser's address bar closed, a Win32 program's text box after its taskbar button", async () => {
        // Review of 0.9.867: two maximised windows put their address bars on
        // the same screen row, and the line test is only a row. Chromium's
        // caret is MSAA's, a classic program's text box a Win32 one: another
        // tier is another program's text box, and the close is over.
        vi.useFakeTimers({ toFake: ['Date'] });
        await mountWith(session({ monitors: WIDE }));
        await closeOver(CHROMIUM(0.5, 0.05), { ...HIDDEN, rev: 2 });
        later(2_000);
        // CONTROL: further along the browser's address bar, the close holds.
        await pressAt(0.6, 0.05 + 12 / 1440);
        await caret('ds-1', CHROMIUM(0.6, 0.05));
        expect(panel(), 'the address bar again').toBeNull();
        await pressAt(0.4, 0.98);                    // its taskbar button; the caret is held 1.2 s
        later(600);
        await caret('ds-1', { ...CHROMIUM(0.3, 0.05), src: 'win32', w: 1 / 2560 });  // it comes forward, its text box on that row
        expect(panel(), 'CONTROL: a window coming forward is no tap into its text').toBeNull();
        later(2_000);
        await pressAt(0.2, 0.05 + 12 / 1440);
        await caret('ds-1', { ...CHROMIUM(0.2, 0.05), src: 'win32', w: 1 / 2560 });
        expect(panel(), "a tap into its text box, on the row the browser's was closed on").toBeTruthy();
    });

    it("a current host's Chromium: the address bar closed, a link, then a text box on the page within 1.2 s", async () => {
        vi.useFakeTimers({ toFake: ['Date'] });
        await mountWith(session({ monitors: WIDE }));
        await closeOver(CHROMIUM(0.5, 0.05), { ...HIDDEN, rev: 2 });
        later(3_000);
        // CONTROL: further along the address bar, the close holds.
        await pressAt(0.6, 0.05 + 12 / 1440);
        await caret('ds-1', CHROMIUM(0.6, 0.05));
        expect(panel(), 'the address bar again').toBeNull();
        await pressAt(0.7, 0.3);                     // a link: the hide is held 1.2 s on the host
        later(600);
        await pressAt(0.3, 0.6 + 12 / 1440);
        await caret('ds-1', CHROMIUM(0.3, 0.6));
        expect(panel(), 'the text box on the page').toBeTruthy();
    });
});

// The native tier (and the visual viewport) say only that the soft keyboard
// went down, never why, and it goes down for more than Back: the app sent to
// the background (another app, a password manager, the home screen), the
// screen locking, the phone turning, a system dialog or the notification
// shade taking the window's focus. Nothing brings it back on the way back
// (the bar is still up, the IME is not). Until review of work/stage-taps each
// of those was recorded as the person's close, and a close sticks: every tap
// into the text afterwards (the caret MOVED) was held, for good on a current
// host, until a text box took the focus after a gap or the keyboard was
// opened by hand. Before the branch that tap brought the keyboard back.
describe('the keyboard going down with the app, the screen or the window is no close', () => {
    let vis: DocumentVisibilityState = 'visible';
    let width = 390;
    beforeEach(() => {
        vis = 'visible';
        width = 390;
        Object.defineProperty(document, 'visibilityState', { configurable: true, get: () => vis });
        Object.defineProperty(window, 'innerWidth', { configurable: true, get: () => width });
        h.inset = { visible: true, top: 500, source: 'native' };
    });
    afterEach(() => {
        Reflect.deleteProperty(document, 'visibilityState');
        Reflect.deleteProperty(window, 'innerWidth');
        vi.useRealTimers();
    });

    const ime = async (visible: boolean) => {
        h.inset = { visible, top: visible ? 500 : 844, source: 'native' };
        await act(async () => { for (const w of h.insetWatchers) w(h.inset); });
        await flush();
    };
    const pageGoes = async (state: DocumentVisibilityState) => {
        vis = state;
        await act(async () => { document.dispatchEvent(new Event('visibilitychange')); });
        await flush();
    };
    const windowEvent = async (type: string) => {
        await act(async () => { window.dispatchEvent(new Event(type)); });
        await flush();
    };
    const later = (ms: number) => { vi.setSystemTime(Date.now() + ms); };
    /** Typing on the PC with the keyboard up, by a tap into a text box. */
    async function typing() {
        vi.useFakeTimers({ toFake: ['Date'] });
        await mountWith(session());
        await caret('ds-1', HIDDEN);
        await pressAt(0.5, 0.5);
        await caret('ds-1', WIN32(0.5, 0.5));
        expect(panel(), 'precondition: a tap into a text box opened it').toBeTruthy();
        expect(h.showMobileKeyboard, 'precondition: the raise asked the native show').toHaveBeenCalled();
        later(10_000);
    }
    /** Back in the app with the bar up and the IME down: a tap elsewhere in
     *  the text (the caret MOVES to it). Does the keyboard come back? */
    async function tapInTheTextRaises(x: number, y: number): Promise<boolean> {
        expect(panel(), 'the bar is still up').toBeTruthy();
        expect(h.inset.visible, 'the IME is down').toBe(false);
        later(3_000);
        h.showMobileKeyboard.mockClear();
        await pressAt(x, y + 9 / 1080);
        await caret('ds-1', WIN32(x, y));
        return h.showMobileKeyboard.mock.calls.length > 0;
    }

    it('another app, the keyboard going down on the way out (then the page hides)', async () => {
        await typing();
        await ime(false);
        await windowEvent('blur');
        await pageGoes('hidden');
        later(30_000);
        await pageGoes('visible');
        await windowEvent('focus');
        expect(await tapInTheTextRaises(0.7, 0.5)).toBe(true);
    });

    it('another app, the keyboard reported down while the page is hidden', async () => {
        await typing();
        await pageGoes('hidden');
        later(5_000);                                    // well after it hid
        await ime(false);
        later(30_000);
        await pageGoes('visible');
        expect(await tapInTheTextRaises(0.7, 0.5)).toBe(true);
    });

    it('the screen locked, the keyboard reported down as the page comes back', async () => {
        await typing();
        await pageGoes('hidden');
        later(60_000);
        await pageGoes('visible');
        await ime(false);
        expect(await tapInTheTextRaises(0.7, 0.5)).toBe(true);
    });

    it('a system dialog or the notification shade took the window\'s focus', async () => {
        await typing();
        await windowEvent('blur');
        await ime(false);
        later(5_000);
        await windowEvent('focus');
        expect(await tapInTheTextRaises(0.7, 0.5)).toBe(true);
    });

    it('the phone turned, before the keyboard went down or after it', async () => {
        await typing();
        await windowEvent('orientationchange');
        await ime(false);
        expect(await tapInTheTextRaises(0.7, 0.5)).toBe(true);
        await ime(true);
        later(10_000);
        await ime(false);
        await windowEvent('orientationchange');
        expect(await tapInTheTextRaises(0.3, 0.5)).toBe(true);
    });

    it('a fold or a split screen: the window a new width', async () => {
        await typing();
        width = 690;
        await windowEvent('resize');
        await ime(false);
        expect(await tapInTheTextRaises(0.7, 0.5)).toBe(true);
    });

    it('CONTROL: Back is still a close, with the window resized by the keyboard going down (the height alone)', async () => {
        // Android 14 and older resize the WebView for the IME: Back comes with
        // a resize that changes the height and not the width.
        await typing();
        await ime(false);
        await windowEvent('resize');
        expect(await tapInTheTextRaises(0.7, 0.5), 'after Back, a tap in the text').toBe(false);
    });

    it("CONTROL: an element's focus moving in the page is not the window's", async () => {
        // Dispatched bubbling, so it is the stage's own check (the window's
        // focus only) and not the browser's no-bubble rule that keeps it out.
        await typing();
        const field = host!.querySelector('.device-stage-keyboard-overlay input, .device-stage-keyboard-overlay textarea')
            ?? host!.querySelector('.device-stage-keyboard-overlay')!;
        await act(async () => {
            field.dispatchEvent(new FocusEvent('blur', { bubbles: true }));
            field.dispatchEvent(new FocusEvent('focus', { bubbles: true }));
        });
        await flush();
        await ime(false);
        expect(await tapInTheTextRaises(0.7, 0.5), 'after Back, a tap in the text').toBe(false);
    });

    it('CONTROL: a Back long after coming back to the app is a close, and leaving long after a Back does not take it back', async () => {
        await typing();
        await pageGoes('hidden');
        later(30_000);
        await pageGoes('visible');
        later(5_000);
        await ime(false);                                // the back gesture, 5 s after
        expect(await tapInTheTextRaises(0.7, 0.5), 'held: the person closed it').toBe(false);
        later(10_000);
        await windowEvent('blur');
        await pageGoes('hidden');
        later(30_000);
        await pageGoes('visible');
        await windowEvent('focus');
        expect(await tapInTheTextRaises(0.3, 0.5), 'still held after the app went and came back').toBe(false);
    });

    it("CONTROL: the button's close is not taken back by the app going and coming back", async () => {
        await typing();
        const kbButton = host!.querySelector('button[title="Keyboard"]') as HTMLButtonElement;
        await act(async () => { kbButton.click(); });
        await flush();
        expect(panel(), 'precondition: the button closed it').toBeNull();
        await pageGoes('hidden');
        await ime(false);
        await pageGoes('visible');
        later(3_000);
        await pressAt(0.7, 0.5 + 9 / 1080);
        await caret('ds-1', WIN32(0.7, 0.5));
        expect(panel(), 'held: the person closed it').toBeNull();
    });
});

// CHROMIUM'S OWN TAP RULE (2026-12-03: the owner clicking in RuneLite from
// the phone, "it often brings up the keyboard for no reason", with the host
// reporting no caret for the whole session). Chromium on Android shows the
// soft keyboard after every tap while an editable element has the focus,
// wherever the tap lands (WebFrameWidgetImpl::DidHandleGestureEvent ->
// ShowVirtualKeyboard), and the bar's hidden field kept the focus after Back
// had put the keyboard away. jsdom has no IME, so what is pinned here is the
// premise of that rule: after a MEASURED fall of the keyboard under the open
// bar, the field is not the focused element any more, and nothing but a
// request for the keyboard focuses it again. e2e/device-stage-real-browser.mjs
// plays the rule itself against a real Chromium's focus.
describe("a keyboard put away under the open bar lets go of the field (Chromium's tap rule)", () => {
    const field = () => host!.querySelector('input.device-stage-keyboard-capture') as HTMLInputElement | null;
    const kbButton = () => host!.querySelector('button[title="Keyboard"]') as HTMLButtonElement;
    const ime = async (visible: boolean) => {
        h.inset = { visible, top: visible ? 500 : 844, source: 'native' };
        await act(async () => { for (const w of h.insetWatchers) w(h.inset); });
        await flush();
    };
    /** Past the overlay's PARK_AFTER_MS (350). */
    const settle = () => act(async () => { await new Promise(r => setTimeout(r, 420)); });
    async function typingWithTheKeyboardUp() {
        h.inset = { visible: true, top: 500, source: 'native' };
        await mountWith(session());
        await caret('ds-1', HIDDEN);
        await pressAt(0.5, 0.5);
        await caret('ds-1', WIN32(0.5, 0.5));
        expect(panel(), 'precondition: a tap into a text box opened the bar').toBeTruthy();
        expect(document.activeElement, "precondition: the bar's field has the focus").toBe(field());
    }

    it('Back: the field lets go, and clicks on the picture with no caret give it to nothing', async () => {
        await typingWithTheKeyboardUp();
        h.showMobileKeyboard.mockClear();
        await ime(false);                            // Android's Back
        await settle();
        expect(panel(), 'the bar stays up').toBeTruthy();
        expect(document.activeElement, 'no editable keeps the focus for Chromium to raise the keyboard over').not.toBe(field());
        // RuneLite: clicks, and the host reports no caret at all.
        await pressAt(0.3, 0.3);
        await pressAt(0.6, 0.7);
        expect(document.activeElement, 'a click on the picture focuses nothing').not.toBe(field());
        expect(h.showMobileKeyboard, 'no raise of ours either').not.toHaveBeenCalled();
    });

    it('the app going away: nothing is let go while it is away; back with the keyboard still down, it lets go', async () => {
        await typingWithTheKeyboardUp();
        let state: DocumentVisibilityState = 'hidden';
        const vis = vi.spyOn(document, 'visibilityState', 'get').mockImplementation(() => state);
        try {
            await act(async () => { document.dispatchEvent(new Event('visibilitychange')); });
            await ime(false);
            await settle();
            expect(document.activeElement, 'away, the fall is not a put-away').toBe(field());
            state = 'visible';
            await act(async () => { document.dispatchEvent(new Event('visibilitychange')); });
            await settle();
            expect(document.activeElement, 'back with no keyboard: no focused field waits for the first tap').not.toBe(field());
        } finally { vis.mockRestore(); }
    });

    it('the keyboard switcher (the window loses its focus): kept, and typing goes on when the keyboard comes back', async () => {
        await typingWithTheKeyboardUp();
        let focused = false;
        const hf = vi.spyOn(document, 'hasFocus').mockImplementation(() => focused);
        try {
            await ime(false);
            await settle();
            await settle();
            expect(document.activeElement, 'the picker over the app is not a put-away').toBe(field());
            focused = true;
            await act(async () => { window.dispatchEvent(new Event('focus')); });
            await ime(true);                         // the chosen keyboard comes up
            await settle();
            expect(document.activeElement, 'the new keyboard has the field to type into').toBe(field());
        } finally { hf.mockRestore(); }
    });

    it('CONTROL: on an iPhone (no tap rule; its keyboard reading can drop while up) nothing is let go', async () => {
        h.android = false;
        try {
            await typingWithTheKeyboardUp();
            await ime(false);
            await settle();
            expect(document.activeElement).toBe(field());
        } finally { h.android = true; }
    });

    it('CONTROL: a dip shorter than the settle (a rotation re-laying the keyboard out) keeps it', async () => {
        await typingWithTheKeyboardUp();
        await ime(false);
        await ime(true);
        await settle();
        expect(document.activeElement, 'typing goes on').toBe(field());
    });

    it('CONTROL: a tier that never saw the keyboard up (a hardware keyboard) never lets go', async () => {
        h.inset = { visible: false, top: 844, source: 'native' };
        await mountWith(session());
        await caret('ds-1', HIDDEN);
        await pressAt(0.5, 0.5);
        await caret('ds-1', WIN32(0.5, 0.5));
        expect(panel(), 'precondition: the bar is up').toBeTruthy();
        await settle();
        expect(document.activeElement, "the bar's field still takes the hardware keys").toBe(field());
    });

    it('"Tap to type" takes it back and asks for the keyboard', async () => {
        await typingWithTheKeyboardUp();
        await ime(false);
        await settle();
        h.showMobileKeyboard.mockClear();
        const tap = host!.querySelector<HTMLButtonElement>('button.keyboard-btn-type')!;
        await act(async () => { tap.click(); });
        await flush();
        expect(document.activeElement).toBe(field());
        expect(h.showMobileKeyboard).toHaveBeenCalled();
    });

    it('"Tap to type" straight after Back, before the fall settles, is not undone by it', async () => {
        await typingWithTheKeyboardUp();
        await ime(false);
        const tap = host!.querySelector<HTMLButtonElement>('button.keyboard-btn-type')!;
        await act(async () => { tap.click(); });
        await flush();
        await settle();                              // the keyboard still animating up
        expect(document.activeElement, 'the keyboard was asked for').toBe(field());
    });

    it("the toolbar's keyboard button takes it back (its re-raise)", async () => {
        await typingWithTheKeyboardUp();
        await ime(false);
        await settle();
        h.showMobileKeyboard.mockClear();
        await act(async () => { kbButton().click(); });
        await flush();
        expect(panel(), 'a re-raise, not a close').toBeTruthy();
        expect(document.activeElement).toBe(field());
        expect(h.showMobileKeyboard).toHaveBeenCalled();
    });

    it('folding the extra keys while it is put away does not take the focus back', async () => {
        await typingWithTheKeyboardUp();
        await ime(false);
        await settle();
        const fold = host!.querySelector<HTMLButtonElement>('button.keyboard-btn-fold')!;
        await act(async () => { fold.click(); });
        await flush();
        expect(document.activeElement, 'a focus here is what the next tap raises the keyboard over').not.toBe(field());
    });

    it('CONTROL: folding while typing keeps the focus', async () => {
        await typingWithTheKeyboardUp();
        const fold = host!.querySelector<HTMLButtonElement>('button.keyboard-btn-fold')!;
        await act(async () => { fold.click(); });
        await flush();
        expect(document.activeElement).toBe(field());
    });

    it('up again and down again: it lets go again', async () => {
        await typingWithTheKeyboardUp();
        await ime(false);
        await settle();
        await act(async () => { kbButton().click(); });
        await flush();
        await ime(true);
        expect(document.activeElement).toBe(field());
        await ime(false);
        await settle();
        expect(document.activeElement).not.toBe(field());
    });
});

describe('every screen by default — the viewer\'s half', () => {
    it('an unattended session on an older two-screen host is asked for the composite, once', async () => {
        await mountWith(session({ activeMonitor: 0 }));
        expect(h.requestMonitor).toHaveBeenCalledTimes(1);
        expect(h.requestMonitor).toHaveBeenCalledWith('ds-1', 255);
        // A later snapshot of the same session (the host confirming) must not
        // re-ask — nor may it re-ask while the host is still switching.
        await act(async () => {
            h.snapshot = [session({ activeMonitor: 255 })];
            for (const l of h.listeners) l(h.snapshot);
        });
        await flush();
        expect(h.requestMonitor).toHaveBeenCalledTimes(1);
    });

    it('a screen the VIEWER picked before the first frame is left alone', async () => {
        // The screens are announced seconds before any frame; the user taps
        // "Display 2" in the picker meanwhile; then the first frame lands.
        h.videoW = 0;
        await mountWith(session({ activeMonitor: 0 }));
        expect(h.requestMonitor, 'no frame yet, no request').not.toHaveBeenCalled();
        await act(async () => {
            h.snapshot = [session({ activeMonitor: 1 })];   // the pick, confirmed by the host
            for (const l of h.listeners) l(h.snapshot);
        });
        await flush();
        h.videoW = 1920;
        await act(async () => {
            host!.querySelector('video')!.dispatchEvent(new Event('resize'));
        });
        await flush();
        expect(h.requestMonitor, 'the first frame must not widen the pick back to every screen').not.toHaveBeenCalled();
    });

    it('POSITIVE CONTROL: the same late first frame WITHOUT a pick does ask', async () => {
        h.videoW = 0;
        await mountWith(session({ activeMonitor: 0 }));
        expect(h.requestMonitor).not.toHaveBeenCalled();
        h.videoW = 1920;
        await act(async () => {
            host!.querySelector('video')!.dispatchEvent(new Event('resize'));
        });
        await flush();
        expect(h.requestMonitor).toHaveBeenCalledWith('ds-1', 255);
    });

    it('a host already on the composite (0.8.104+) is not asked', async () => {
        await mountWith(session({ activeMonitor: 255 }));
        expect(h.requestMonitor).not.toHaveBeenCalled();
    });

    it('an ATTENDED session is never asked — the starting screen is the person\'s choice', async () => {
        await mountWith(session({ unattended: false, activeMonitor: 1 }));
        expect(h.requestMonitor).not.toHaveBeenCalled();
    });

    it('a webview host (no geometry) is never asked — its setMonitor would refuse', async () => {
        await mountWith(session({ monitors: [{ id: 0, label: 'A' }, { id: 1, label: 'B' }] }));
        expect(h.requestMonitor).not.toHaveBeenCalled();
    });
});
