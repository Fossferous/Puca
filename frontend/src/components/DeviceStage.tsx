/**
 * Controller-side view of a device session: the remote screen, and the surface
 * that turns local input into sealed events.
 *
 * NOT StreamStage. That component is bound to voiceState (which stream is
 * selected, who is in the room, the filmstrip), and reusing it would re-couple
 * this feature to voice channels — the thing the whole device path exists to
 * escape. The coordinate mapping below is deliberately the SAME maths as
 * StreamStage's `normalizedOverVideo`, because `object-fit: contain`
 * letterboxing is a property of the layout, not of that component.
 *
 * Everything here sends NORMALISED 0..1 coordinates. The host maps them onto
 * the monitor it actually captured, including secondary monitors whose
 * virtual-desktop coordinates are legitimately negative — a controller that
 * sent pixels would put the cursor on the wrong screen.
 */
import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import {
    ALL_DISPLAYS,
    deviceDiagnosticsWindow,
    type DiagStepBound,
    endSession,
    requestKeyframe,
    setCaretTracking,
    setCursorOwned,
    requestMonitor,
    sendClipboard,
    sendInput,
    sendStreamQuality,
    sendViewSize,
    chooseWindow,
    dismissWindowNotice,
    subscribeCaret,
    subscribeSessions,
    type CaretReport,
    type DeviceControlSession,
} from '../api/devices/session';
import {
    currentKeyboardInset, watchKeyboardInset, type KeyboardInset,
} from '../api/keyboardInset';
import { isEditableTarget, matchesRegisteredHotkey } from '../api/hotkeys';
import { useStreamStore } from '../stores/streamStore';
import { readFitResolutionPreference, viewSizeFor, FIT_RESOLUTION_KEY, type FitResolution } from '../api/devices/viewSize';
import { tunnelStatus, type TunnelStatus } from '../api/devices/tunnel';
import { getStreamQualityErrorMessage } from '../api/devices/streamQualityMessages';
import { isInjectableKey, normalizedOverVideo, pictureBox, wheelDy } from '../api/devices/pointerMapping';
import { EDGE_PAN_TICK_MS, edgePanVelocity } from '../api/devices/edgePan';
import { stageShortcut } from '../api/devices/stageShortcuts';
import {
    ZOOM_FOLLOW_IN, ZOOM_FOLLOW_OUT_AT, aspectMatches, aspectsDistinguish, availableEdgeHops,
    captureSurfaceSize, caretBandFrom, caretFollowTransform, carryPointer, clampPanTo,
    surfaceAspect, visibleFractions,
    initialMonitorRequest, manualCompositeHoldActive,
    monitorRegions, pickFollowTarget,
    noteRestViewport, remapAcrossBoundary, remapIntoComposite, remapIntoMonitor, viewportInVideo,
    viewportShrunkForIme,
    type EdgeHop, type HopDir, type MonitorGeom, type Transform as ZoomTransform, type View as ZoomView, type Visible,
} from './deviceZoomFollow';
import { hopChipShift, type PlaceRect } from './deviceStageHopPlace';
import { pinchStep } from './deviceStagePinch';
import {
    autoKeyboardVerdict, heldByManualClose, imeCloseTakenBack, imeFallIsAClose, isMeasuredCaret, textBoxTookFocus,
    type AutoKeyboardVerdict, type ManualClose, type Press, type SurfaceSize,
} from './deviceAutoKeyboard';
import { installBackgroundResume } from './deviceStageResume';
import { installStallWatchdog } from './deviceStageStall';
import { TouchGestures } from '../api/devices/touchGestures';
import { stageInputDiagnostics, type StageInputState } from '../api/devices/stageInputDiag';
import { isMobile as isNativeMobile } from '../api/platform';
import { computeRmoveScale } from '../api/remoteControl';
import { appQuestionOpen } from '../api/appDialogs';
import {
    FPS_SENS_MAX, FPS_SENS_MIN,
    loadFpsMode, loadFpsSens, saveFpsMode, saveFpsSens,
} from '../utils/fpsSens';
import { DeviceFileManager } from './DeviceFileManager';
import './DeviceStage.css';
import { MobileToolbar, MobileToolbarToggle } from './DeviceStageMobileToolbar';
import { MoreMenu, MonitorMenu, MouseMenu } from './DeviceStageMobileMenus';
import { KeyboardOverlay } from './DeviceStageMobileKeyboard';
import { DeviceStageVirtualMouse } from './DeviceStageVirtualMouse';
import { DeviceStagePinnedKeys, DeviceStagePinnedKeysEditor } from './DeviceStagePinnedKeys';
import { readPins, readShowPins, writePins, writeShowPins, type PinnedKey } from '../api/devices/pinnedKeys';
import { decideShadePress, onShadeKeyPress, repushShadeKeys, setShadeKeys, shadeButtons } from '../api/devices/shadeKeys';
import { virtualStartingMessage } from '../api/devices/noScreen';
import { inputBlockedMessage } from '../api/devices/inputReach';
import { olderHostMessage } from '../api/devices/olderHost';
import { logRcConnect } from '../api/devices/connectLog';
import { MAX_TYPED_CHARS, typeTextPlan } from '../api/devices/typeText';
import { QUICK_TIMEOUT_MS, withTimeout } from '../api/withTimeout';
import { readLocalClipboardDetailed } from '../api/devices/clipboard';
import { useDeviceLiveStats } from '../api/devices/useDeviceLiveStats';
import { useLatencyProbe } from '../api/devices/useLatencyProbe';
import { DeviceStageDesktopBar } from './DeviceStageDesktopBar';
import { DeviceStageStats } from './DeviceStageStats';
import { DeviceStageTypeText } from './DeviceStageTypeText';
import { DeviceStageWindowPicker } from './DeviceStageWindowPicker';
import { ShownWindowLabel } from './DeviceStageWindowChip';
import { DeviceStageReturn } from './DeviceStageReturn';
import { enterStageFullscreen, leaveStageFullscreen, onFullscreenChange, stageElementFullscreen } from './stageFullscreen';
import {
    CloseIcon, CrosshairIcon, PlayIcon,
    ChevronRightIcon, ChevronUpIcon, ChevronDownIcon } from './Icons';
import './DeviceStageMobile.css';
import { useBackClose } from '../hooks/useBackClose';
import { useCoversChat } from './chatCover';


/**
 * How large the picture is DRAWN inside the video element, in layout pixels.
 *
 * `offsetWidth`/`offsetHeight`, not `getBoundingClientRect()`: the video sits
 * inside the zoom transform, and this feeds both the cursor overlay (which is
 * inside that transform too) and the trackpad's delta scaling. Using the
 * transformed rect for the overlay would double-apply the zoom.
 */
function currentPictureBox(v: HTMLVideoElement): { dispW: number; dispH: number } | null {
    return pictureBox(v.videoWidth, v.videoHeight, v.offsetWidth, v.offsetHeight);
}

/**
 * The picture box AS THE FINGER SEES IT, for scaling trackpad deltas.
 *
 * Finger movement is measured in client pixels, which are post-transform, so
 * the denominator has to be too. Using the untransformed box meant that at 5x
 * zoom the pointer travelled five times as far as the finger — precisely when
 * the user has zoomed in to be MORE precise.
 *
 * Null when there is no picture yet, and the caller must then not move the
 * pointer at all: substituting a 1x1 box makes every pixel of finger travel a
 * full sweep of the remote screen.
 */
function gestureSurface(v: HTMLVideoElement, scale: number): { dispW: number; dispH: number } | null {
    const box = currentPictureBox(v);
    if (!box) return null;
    // The precision gain saturates: past ~8x the pointer is already finer than
    // a remote pixel, and dividing travel by the full zoom at 40x would take
    // dozens of swipes to cross the screen. The divisor stops growing at 8.
    const s = Math.min(Math.max(scale > 0 ? scale : 1, 1), 8);
    return { dispW: box.dispW * s, dispH: box.dispH * s };
}

/** A touch device, whatever its current width or orientation. */
const COARSE_POINTER_QUERY = '(pointer: coarse)';

/**
 * Let go of every button a contact recorded pressing (touch mode, and the
 * desktop mouse outside game mode), each button once, and forget them.
 *
 * The RECORDED button, never an assumed one: this used to send `up` for
 * button 0 whatever had been pressed, and the same record serves the desktop
 * mouse, so a right or middle button held when the window lost focus stayed
 * down on the host — the late pointerup then found nothing recorded and
 * released nothing either.
 */
function releaseRecordedPresses(pressed: Map<number, number>, send: (event: unknown) => void): void {
    for (const button of new Set(pressed.values())) send({ t: 'up', button });
    pressed.clear();
}

/**
 * Capture the mouse for Game mode on `el` (the stage surface — the move
 * handler only accepts relative motion while THAT element holds the lock).
 *
 * Prefers RAW (unaccelerated) deltas and retries without the option if the
 * engine rejects it. May be denied — the just-exited-lock cooldown, or no user
 * gesture behind the call — in which case the "click the screen" hint stays up
 * via pointerlockerror and the next click on the picture tries again.
 */
function requestStageLock(el: HTMLElement): void {
    const lockEl = el as unknown as {
        requestPointerLock?: (options?: { unadjustedMovement?: boolean }) => void | Promise<void>;
    };
    try {
        const r = lockEl.requestPointerLock?.({ unadjustedMovement: true });
        void Promise.resolve(r).catch(() => {
            try {
                void Promise.resolve(lockEl.requestPointerLock?.()).catch(() => { /* hint stays up */ });
            } catch { /* hint stays up */ }
        });
    } catch { /* unsupported — hint stays up */ }
}

function detectCoarsePointer(): boolean {
    // The Capacitor app is authoritative about itself; the media query covers a
    // phone browser, and a desktop with a touchscreen reports `fine` for its
    // primary pointer so it correctly stays on the desktop UI.
    if (isNativeMobile()) return true;
    return typeof window.matchMedia === 'function' && window.matchMedia(COARSE_POINTER_QUERY).matches;
}

/** Remembered across sessions: a chosen input mode should not reset. */
const MOUSE_MODE_KEY = 'device-stage-mouse-mode';
const SHOW_STATS_KEY = 'device-stage-show-stats';
const INSTANT_POINTER_KEY = 'device-stage-instant-pointer';

/** ON by default: a desktop drawing the pointer itself is the one latency
 *  the hand can never feel (see the ownership effect below). */
function readInstantPointerPreference(): boolean {
    try {
        return localStorage.getItem(INSTANT_POINTER_KEY) !== 'off';
    } catch {
        return true;
    }
}

/** OFF by default: the bar's chip already says fps and delay at a glance. */
function readShowStatsPreference(): boolean {
    try {
        return localStorage.getItem(SHOW_STATS_KEY) === 'on';
    } catch {
        return false;
    }
}
const VIRTUAL_MOUSE_KEY = 'device-stage-virtual-mouse';
const FOLLOW_CURSOR_KEY = 'device-stage-follow-cursor';
const FOLLOW_CARET_KEY = 'device-stage-follow-caret';
const AUTO_KEYBOARD_KEY = 'device-stage-auto-keyboard';

/** ON by default: at any zoom the trackpad's pointer creeps (finger travel is
 *  divided by the scale for precision), so walking it off the visible region
 *  and needing a manual two-finger pan was the NORMAL case, not a rare one. */
function readFollowCursorPreference(): boolean {
    try {
        const saved = localStorage.getItem(FOLLOW_CURSOR_KEY);
        if (saved === 'on') return true;
        if (saved === 'off') return false;
    } catch {
        // Private mode, or storage disabled. Fall through to the default.
    }
    return true;
}

/** ON by default, for the same shape of reason as follow-cursor: on a phone the
 *  remote caret is 3-4 CSS px tall at fit zoom and can sit anywhere behind the
 *  soft keyboard, so "type and watch nothing" is the NORMAL case, not a rare
 *  one. */
function readFollowCaretPreference(): boolean {
    try {
        const saved = localStorage.getItem(FOLLOW_CARET_KEY);
        if (saved === 'on') return true;
        if (saved === 'off') return false;
    } catch {
        // Private mode, or storage disabled. Fall through to the default.
    }
    return true;
}

/** ON by default: "tap a text box, start typing" is what every native app on
 *  the phone does, and the keyboard being a toolbar button was the reported
 *  friction. The off switch exists because the decision is a heuristic over the
 *  remote caret (deviceAutoKeyboard.ts) and a heuristic that cannot be turned
 *  off is a bug report waiting to happen. */
function readAutoKeyboardPreference(): boolean {
    try {
        const saved = localStorage.getItem(AUTO_KEYBOARD_KEY);
        if (saved === 'on') return true;
        if (saved === 'off') return false;
    } catch {
        // Private mode, or storage disabled. Fall through to the default.
    }
    return true;
}

/** The zoom floor is load-bearing: scale 1 is the fit state and the
 *  `newScale === 1` origin reset in both zoom branches assumes it (the
 *  picture clamp also centres any underfilled axis, so the two agree). The
 *  ceiling is not — nothing in the mapping depends on it (cursor coordinates
 *  come out of post-transform rects, so they cancel the zoom at any scale).
 *  It exists only to keep the composited canvas a sane size; past the point
 *  where one remote pixel fills several screen pixels more zoom adds only
 *  blur, so 40x is "infinite" for every real screen pairing. Was 5, which
 *  users hit. */
const MIN_ZOOM = 1;
const MAX_ZOOM = 40;

/** Stable empty list so "no edge is offering anything" — the overwhelmingly
 *  common case — never hands the render a fresh array reference. */
const NO_EDGE_HOPS: EdgeHop[] = [];
/** What a touch-layout hop arrow steps out from under (placeHopArrows): what
 *  floats over the picture, takes a tap and stays until the user moves it.
 *  The mouse pad, pinned keys and the collapsed toolbar's toggle are drawn
 *  ABOVE the arrow (fixed, z-index 460/499); the paused banner is under it
 *  but would lose its words and Resume to it. Not the feedback line nor the
 *  older-agent band: both let a tap through to the arrow (the line is drawn
 *  over it, z-index 460, the band under it) and come and go without the
 *  user (a note expires after 6 s, a host refusal when the host changes its
 *  mind, the band 3 s after the trackpad takes the pointer), so an arrow
 *  that moved for them moved out from under a finger aimed at it. */
const HOP_ARROW_OBSTACLES = '.device-stage-virtual-mouse, .device-stage-paused, .device-stage-mobile-toolbar-toggle';

/** How long to wait for the peer's first caret report before placing the view
 *  from where this end last AIMED instead.
 *
 *  The only evidence a peer can report a caret is a report arriving: str0m opens
 *  the SCTP stream whatever the label, so an agent that predates the feature
 *  opens the channel and then drops every byte — as do a webview host, a phone
 *  host and a non-Windows host. All silent, and all still deserve a readable
 *  band. A current agent is never silent: it answers `track on` at once with
 *  the caret's state, `vis:false` where it finds none (RuneLite, an elevated
 *  window it may not query), and over a WebView shortened for the keyboard the
 *  pointer does not stand in for that (the camera effect says why and where
 *  it still does). */
const CARET_REPORT_GRACE_MS = 500;

/** The pan clamp, shared by the pinch, wheel and follow-cursor writers so
 *  they cannot drift. Bounds come from where the PICTURE sits inside the
 *  canvas (deviceZoomFollow.clampPanTo — one implementation for this stage
 *  AND the zoom-follow remaps): the canvas box alone let the letterboxed
 *  picture be panned clean out of the viewport, showing only black bar. */
function clampPan(
    video: { videoWidth: number; videoHeight: number } | null,
    rect: { width: number; height: number },
    scale: number,
    x: number,
    y: number,
): { x: number; y: number } {
    const pict = video
        ? pictureBox(video.videoWidth, video.videoHeight, rect.width, rect.height)
        : null;
    return clampPanTo({ w: rect.width, h: rect.height }, pict, scale, x, y);
}

function readMouseModePreference(): boolean {
    try {
        const saved = localStorage.getItem(MOUSE_MODE_KEY);
        if (saved === 'trackpad') return true;
        if (saved === 'touch') return false;
    } catch {
        // Private mode, or storage disabled. Fall through to the default.
    }
    return detectCoarsePointer();
}

/**
 * OFF by default: the pad is an extra control surface, not the primary way to
 * drive the stage.
 *
 * This used to also toggle a blue dot drawn over the video, standing in for a
 * cursor the stream did not contain — DXGI excludes the pointer from the
 * captured desktop, so early hosts sent mouseless screens. The agent
 * composites the real cursor in now (true position, true SHAPE — an I-beam, a
 * resize arrow, a spinner all mean something), and two cursors separating
 * under latency made the overlay strictly worse than the picture, so the dot
 * is gone. This preference now toggles only the L/M/R pad.
 */
function readVirtualMousePreference(): boolean {
    try {
        const saved = localStorage.getItem(VIRTUAL_MOUSE_KEY);
        if (saved === 'on') return true;
        if (saved === 'off') return false;
    } catch {
        // Private mode, or storage disabled. Fall through to the default.
    }
    return false;
}

/**
 * THE STAGE'S OWN CARET STATE, for the diagnostic.
 *
 * session.ts owns the wire half (channel state, frames, drops); the band, the
 * inset source and the fallback only exist here. A module-level slot the mounted
 * stage fills, because `__pucaDeviceDiag` is installed by session.ts at
 * import time and there is exactly one stage.
 *
 * Both routes matter and they are different: the window global is the desktop
 * console's, and "Copy diagnostics" (below) is the ONLY console a signed release
 * APK has — a phone cannot reach chrome://inspect.
 */
const caretDiag: { read: () => Record<string, unknown> } = { read: () => ({ active: false }) };
/** The stage's POINTER state, for the same two routes and for the same reason:
 *  only the stage knows the mouse mode, the trackpad machine's phase and
 *  whether this end is drawing the pointer — see stageInputDiag.ts for what
 *  each field rules in or out. `null` while no stage is mounted. */
const stageInputDiag: { read: () => Record<string, unknown> | null } = { read: () => null };
if (typeof window !== 'undefined') {
    const w = window as unknown as Record<string, unknown>;
    const base = w.__pucaDeviceDiag as (() => Promise<Record<string, unknown>[]>) | undefined;
    if (typeof base === 'function') {
        w.__pucaDeviceDiag = async () => {
            const rows = await base();
            const caret = caretDiag.read();
            const stageInput = stageInputDiag.read();
            return rows.map(r => ({ ...r, caret, stageInput }));
        };
    }
}

/** The keys the keyboard bar forwards itself (DeviceStageMobileKeyboard's
 *  PASSTHROUGH): the stage must not send them a second time. */
const BAR_OWN_KEYS = new Set(['Enter', 'Tab', 'Escape', 'ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight']);

/**
 * A keydown in the keyboard bar's field that the stage's FULL key forwarding
 * must carry: a physical keyboard's (a Bluetooth keyboard on a phone, DeX)
 * modifiers, combos and non-text keys — Ctrl/Alt/Shift/Win, Ctrl+C, Delete,
 * Home/End, the F-keys. Everything the field turns into text stays the
 * field's (a plain character, a soft keyboard's 229/Unidentified keydown,
 * Backspace — the field's padding forwards it), and so do the keys the bar
 * forwards itself, so nothing is sent twice. Before the touch focus fix a tap
 * on the picture moved focus to BODY and handed these to the full forwarder
 * by accident; with the field keeping focus they went nowhere.
 */
function barKeyForTheRemote(e: KeyboardEvent): boolean {
    const t = e.target as HTMLElement | null;
    if (!t || !t.classList?.contains('device-stage-keyboard-capture')) return false;
    if (e.isComposing || e.keyCode === 229) return false;
    if (e.key === 'Process' || e.key === 'Unidentified' || e.key === 'Dead') return false;
    if (BAR_OWN_KEYS.has(e.key)) return false;
    const combo = e.ctrlKey || e.metaKey || (e.altKey && !e.getModifierState?.('AltGraph'));
    if (!combo && Array.from(e.key).length === 1) return false;    // a character: text
    if (!combo && e.key === 'Backspace') return false;            // the field's padding sends it
    return true;
}

/** How long a mobile notice ("Clipboard sent", "Locking…") stays up. */
const NOTE_LIFETIME_MS = 6000;

/** How long after the host hands the pointer over its first shape report may
 *  take before the agent is taken to be one that sends none (see below). */
const SHAPE_WAIT_MS = 3000;

/** How long "Copy diagnostics" measures for, while you keep driving. */
const DIAG_WINDOW_MS = 5_000;

/** Copy diagnostics' note for a step that failed: the bound's own words when
 *  the step gave no answer (withTimeout's "<step> gave no answer within N s")
 *  — and for the clipboard the likeliest reason, a permission prompt nobody
 *  can see — or else what refused it. */
function diagFailedNote(e: unknown, step: 'the measurement' | 'the clipboard'): string {
    const msg = e instanceof Error ? e.message : String(e);
    if (msg.startsWith(step)) {
        return `Could not copy diagnostics: ${msg}${step === 'the clipboard' ? '. Is a permission prompt waiting?' : ''}`;
    }
    return step === 'the clipboard'
        ? 'Could not copy diagnostics: the clipboard refused it'
        : 'Could not copy diagnostics: the measurement failed';
}

/**
 * "Copy diagnostics", start to finish: measure across the window while the
 * person keeps driving, merge in this stage's own state, copy. Resolves with
 * the note to show; never rejects and never hangs.
 *
 * EVERY STEP IS BOUNDED, with the bound "Send diagnostics" uses
 * (`withTimeout`, the leaf module, so nothing of the call stack loads here).
 * Each step has hung or can: a getStats that never answers, and — 0.9.819,
 * the desktop app — a clipboard permission prompt nobody could see, which
 * held writeText open for good. Out here, not in the component, because the
 * React Compiler's lint gives up on a component holding a try/finally,
 * silencing its other checks.
 */
async function measureAndCopyDiagnostics(): Promise<string> {
    try {
        const bound: DiagStepBound = (step, label) => withTimeout(step, QUICK_TIMEOUT_MS, label);
        let rows: Record<string, unknown>[];
        try {
            // The window, its three stats reads (before, after and the
            // snapshot), each bounded inside, and a second to spare.
            rows = await withTimeout(
                deviceDiagnosticsWindow(DIAG_WINDOW_MS, bound),
                DIAG_WINDOW_MS + 3 * QUICK_TIMEOUT_MS + 1_000,
                'the measurement',
            );
        } catch (e) {
            return diagFailedNote(e, 'the measurement');
        }
        // The caret half lives in this component (the band, the IME source,
        // the fallback), and this button is the only console a signed release
        // APK has — so it has to be merged in here, not left to the window
        // global nobody on a phone can reach. Read at the END of the window,
        // like the rows, as the pointer state is: the state while they are
        // still driving, not before.
        const caret = caretDiag.read();
        const stageInput = stageInputDiag.read();
        const text = JSON.stringify(rows.map(r => ({ ...r, caret, stageInput })), null, 2);
        try {
            // Refused (permission, insecure context) or never answered: say
            // which, rather than a button that silently did nothing.
            await withTimeout(navigator.clipboard.writeText(text), QUICK_TIMEOUT_MS, 'the clipboard');
        } catch (e) {
            return diagFailedNote(e, 'the clipboard');
        }
        return 'Diagnostics copied — paste them into the chat';
    } catch {
        // The bound itself would not load, or a reading threw.
        return 'Could not copy diagnostics';
    }
}

export function DeviceStage() {
    // COARSE POINTER, not window width.
    //
    // This was `window.innerWidth <= 768`, so a phone turned to landscape (844
    // CSS px on the reporter's device) became "desktop" mid-session: the mobile
    // toolbar, the trackpad and the cursor all vanished at the moment of
    // rotation. Width says how much room there is; it says nothing about
    // whether the user is holding a finger or a mouse.
    const [isMobile, setIsMobile] = useState(() => detectCoarsePointer());
    /** The sessions put away to the app (Chat, Back to Púca), by id: put
     *  away is a SESSION's, not the stage's. It was one boolean, cleared
     *  whenever a different id took the stage, so a session put away earlier
     *  that came back onto the stage when a newer one ended was put back on
     *  screen over the chat, control armed, with nobody asking (the review of
     *  2026-11-22). An id is taken out by its own way back; an ended one
     *  stays, a handful of strings at most, because a follow can carry it on
     *  up to two minutes later (`handoverFrom`, below). */
    const [putAway, setPutAway] = useState<ReadonlySet<string>>(() => new Set());
    // Session recording was a menu item that toggled this flag and its own
    // label. There is no MediaRecorder anywhere in the app and nothing was
    // ever written to disk, so "Stop session recording" was offering to stop
    // something that had never started. Removed with the menu item; bring both
    // back together when there is a recorder behind them.

    useEffect(() => {
        const mq = window.matchMedia(COARSE_POINTER_QUERY);
        const onChange = () => setIsMobile(detectCoarsePointer());
        mq.addEventListener('change', onChange);
        return () => mq.removeEventListener('change', onChange);
    }, []);

    const [activeMobileMenu, setActiveMobileMenu] = useState<string | null>(null);
    /** The bottom toolbar folded away (the chevron), its OWN state — it used
     *  to be a value of activeMobileMenu ('collapsed'), which meant anything
     *  that opened a menu un-collapsed it. The auto-keyboard opens the
     *  keyboard panel without a toolbar tap, and a bar the user hid to see
     *  the whole picture must stay hidden through that. */
    const [toolbarCollapsed, setToolbarCollapsed] = useState(false);
    /** The chrome heights (the keyboard bar's and the toolbar's, measured far
     *  below) as they were when the current surface gesture
     *  began, or null between gestures. The surface's margins are HELD at
     *  these for the gesture's duration: the keyboard panel can mount in the
     *  middle of a press (the at-press raise, or a report landing mid-drag),
     *  and a surface that re-letterboxes under a finger that is still down
     *  maps the rest of that drag to different remote pixels. The new
     *  heights apply on release. */
    const [chromeFrozen, setChromeFrozen] = useState<{ top: number; bottom: number } | null>(null);
    // TRACKPAD BY DEFAULT on a phone, and remembered.
    //
    // Touch mode sends an absolute position for wherever the finger lands, so
    // every touch jumps the remote pointer — which is exactly the reported
    // "each touch resets the position of the mouse". It is the right model for
    // a tablet used as a whiteboard and the wrong one for driving a desktop, so
    // it stays available and stops being what a phone lands in.
    const [isMouseMode, setIsMouseMode] = useState(readMouseModePreference);
    /** Mirror for callbacks that outlive a render (the monitor-hop's
     *  confirmation seed fires seconds after the tap that created it). */
    const isMouseModeRef = useRef(isMouseMode);
    useEffect(() => { isMouseModeRef.current = isMouseMode; }, [isMouseMode]);
    const [showVirtualMouse, setShowVirtualMouse] = useState(readVirtualMousePreference);
    /** PINNED KEYS (pinnedKeys.ts): the list, whether the cluster shows, and
     *  the editor. One list for this browser, like the mouse pad's switch. */
    const [pins, setPins] = useState<PinnedKey[]>(readPins);
    const [showPins, setShowPins] = useState(readShowPins);
    const [pinsEditorOpen, setPinsEditorOpen] = useState(false);
    /** ONE WINDOW (windowPick.ts): the picker of the PC's open windows. */
    const [windowPickerOpen, setWindowPickerOpen] = useState(false);
    const updatePins = useCallback((next: PinnedKey[]) => { setPins(next); writePins(next); }, []);
    const setShowPinsRemembered = useCallback((on: boolean) => { setShowPins(on); writeShowPins(on); }, []);
    /** Where THIS end draws the pointer, in picture-relative coordinates —
     *  the same numbers that steer the camera, written in the same frame. */
    const [virtualCursor, setVirtualCursor] = useState({ x: 0.5, y: 0.5 });
    const [followCursor, setFollowCursor] = useState(readFollowCursorPreference);
    /** Mirror for the gesture sink, which is wired once per session. */
    const followCursorRef = useRef(followCursor);
    useEffect(() => { followCursorRef.current = followCursor; }, [followCursor]);
    const [followCaret, setFollowCaret] = useState(readFollowCaretPreference);
    /** Mirror, read inside the caret rAF. */
    const followCaretRef = useRef(followCaret);
    useEffect(() => { followCaretRef.current = followCaret; }, [followCaret]);
    /** Open the soft keyboard when a tap lands in a text box on the remote
     *  machine — see deviceAutoKeyboard.ts for the decision. */
    const [autoKeyboard, setAutoKeyboard] = useState(readAutoKeyboardPreference);

    /** THE CARET CAMERA OWNS THE VIEWPORT while typing. Read by applyFollowPan,
     *  which must keep drawing the pointer but stop panning: two cameras writing
     *  setTransform fight, and the loser is whichever committed first. */
    const caretActiveRef = useRef(false);
    /** The latest caret worth solving for — a real report, or the pointer
     *  fallback's stand-in. Up here because what yields to the camera yields
     *  only while it has one: a camera with nothing to place
     *  (a host that says there is no caret: RuneLite, any Java window) does
     *  nothing, and standing down follow-the-cursor and the box re-clamp for
     *  it left a stale pan pointing past a re-laid-out picture. */
    const caretReportRef = useRef<CaretReport | null>(null);
    /** Where this end last AIMED, 0..1 over the picture — the fallback's stand-in
     *  for a caret when the peer reports none. Written in `send` (below) rather
     *  than read from the gesture machine, because TouchGestures' own position is
     *  integrated in TRACKPAD mode only: touch mode sends absolute moves straight
     *  from normalizedOverVideo and never touches that machine. */
    const lastAimRef = useRef({ x: 0.5, y: 0.5 });
    /** Filled by the caret section far below (and nulled when it deactivates).
     *  A slot rather than a callback declared here, because the aim is written by
     *  `send`, which the whole input path is built on and which is declared long
     *  before anything caret-shaped can be. */
    const caretOnAimRef = useRef<(() => void) | null>(null);
    /** Same slot, told when TYPING goes out (text, or a key going down): the
     *  moment the pointer fallback may stand in for a caret the host does not
     *  report. Never the aim itself: a tap is not typing, and the picture must
     *  not move for one. */
    const caretOnTypeRef = useRef<(() => void) | null>(null);
    /** Same shape, for the auto-keyboard: told about every primary-button PRESS
     *  that actually went out, with where it was aimed; its RELEASE, with
     *  whether the gesture between them was a tap (no pointer movement went
     *  out in between — a drag is not a tap into a field); and a CANCEL when
     *  the gesture turns out to be a pinch or is cancelled. Filled by the
     *  auto-keyboard section below, null while that feature is off. */
    const pressHookRef = useRef<((aim: { x: number; y: number }) => void) | null>(null);
    const pressEndHookRef = useRef<((wasTap: boolean) => void) | null>(null);
    const pressCancelHookRef = useRef<(() => void) | null>(null);
    /** Moves that went out since the last primary press — zero at release
     *  means the press was a tap. */
    const movesSincePressRef = useRef(0);

    const [sessions, setSessions] = useState<DeviceControlSession[]>([]);
    /** The sessions the person PAUSED (Pause control, Ctrl+Alt+Home; the
     *  banner's Resume takes one out), by id: a pause is the session's, like
     *  put away. It was one flag, turned back on whenever a different id took
     *  the stage, so a session paused earlier that came back onto it when a
     *  newer one ended (put away, behind the chat) came back with control on,
     *  and on Android its keys back in the notification, with nobody asking
     *  (the review of 0.9.869). A session that newly opens is not in it, so
     *  pausing once still pauses nothing that comes after. Ended ids stay,
     *  a handful of strings at most: a follow carries a pause on as it
     *  carries put away (`handoverFrom`, below). */
    const [pausedIds, setPausedIds] = useState<ReadonlySet<string>>(() => new Set());
    const [armedFor, setArmedFor] = useState<string | null>(null);
    /** The sessions OLDER than the one on the stage (listed before it when it
     *  came on), recorded as it does: when a put-away one ends, the one that
     *  falls back onto the stage is one of these, while a connection made since
     *  is not. Ended sessions leave the list at once, so it cannot be read
     *  off the list afterwards. */
    const [olderThanShown, setOlderThanShown] = useState<ReadonlySet<string>>(() => new Set());
    const videoRef = useRef<HTMLVideoElement | null>(null);
    /** The letterboxed surface, so the pan clamp measures the BOX and not the
     *  zoomed canvas inside it. */
    const surfaceRef = useRef<HTMLDivElement | null>(null);
    const [tunnels, setTunnels] = useState<TunnelStatus | null>(null);
    const [showFiles, setShowFiles] = useState(false);
    /** The desktop bar has a menu open: no key goes to the remote meanwhile,
     *  and Escape closes the menu instead (DeviceStageDesktopBar). A ref, read
     *  by the window key listener, which must not re-subscribe on every open. */
    const barMenuOpenRef = useRef(false);
    const onBarMenuOpenChange = useCallback((open: boolean) => { barMenuOpenRef.current = open; }, []);
    /** The live stats panel over the picture (desktop), remembered. */
    const [showStats, setShowStats] = useState(readShowStatsPreference);
    /** Desktop: draw the pointer HERE, with no delay (the ownership effect). */
    const [instantPointer, setInstantPointer] = useState(readInstantPointerPreference);
    /** Desktop with the pointer drawn here: the mouse has left the picture, so
     *  a marker shows where the remote pointer was left. */
    const [pointerOutside, setPointerOutside] = useState(false);
    /** "Type text…": the dialog's starting text, or null while it is closed. */
    const [typeText, setTypeText] = useState<string | null>(null);
    const typeTextOpen = typeText !== null;
    /** Real fullscreen (stageFullscreen.ts) is on. */
    const [fullscreen, setFullscreen] = useState(false);
    /** The stage root, which is what goes fullscreen. */
    const stageRootRef = useRef<HTMLDivElement | null>(null);

    // GAME MODE (desktop only): relative mouse via pointer lock, for games
    // that read raw-input deltas. Absolute {t:'move'} teleports the OS cursor
    // but a first-person camera never turns — "the mouse moves off screen and
    // doesn't go very far". The protocol ({t:'rmove'}), the coalescer and both
    // host backends already handle relative moves; this viewer just never
    // emitted them. Mirrors StreamStage's Game mode, same shared sensitivity.
    const [fpsMode, setFpsMode] = useState(loadFpsMode);
    const [pointerLocked, setPointerLocked] = useState(false);
    const [fpsSens, setFpsSens] = useState<number>(loadFpsSens);
    /** Buttons whose 'down' we relayed under the lock, so the matching 'up'
     *  goes out even if the lock dropped mid-hold (Esc, alt-tab). */
    const fpsPressedRef = useRef<Set<number>>(new Set());

    // Pinch and zoom state
    const [transform, setTransform] = useState({ scale: 1, x: 0, y: 0 });
    // Fit the host's picture to this stage (default) or ask for it native.
    // Remembered like the other stage preferences; see viewSize.ts.
    const [fitResolution, setFitResolution] = useState<FitResolution>(() => readFitResolutionPreference());
    /** Mirrored so the pointer callbacks can read the live zoom without being
     *  re-created on every pinch frame. */
    const transformRef = useRef(transform);
    useEffect(() => { transformRef.current = transform; }, [transform]);
    const activePointers = useRef<Map<number, React.PointerEvent>>(new Map());
    const lastPinchInfo = useRef<{ dist: number; center: { x: number; y: number } } | null>(null);
    /** TOUCH mode and the desktop mouse: which contacts actually pressed a
     *  button, and WHICH button, so only those release one and each releases
     *  the button it pressed. pointerId -> button. */
    const touchDownSent = useRef<Map<number, number>>(new Map());

    // WHY A SESSION ENDED, kept after the session object is gone.
    //
    // A failed connection removes itself from the session list, so rendering
    // only live sessions meant every failure looked identical: the window shut
    // with no message. That is what made a broken unattended handshake
    // indistinguishable from a declined one, a wrong passphrase, or a host
    // already in a session — all four say something useful, and none of it was
    // ever on screen.
    const [failure, setFailure] = useState<{ id: string; reason: string } | null>(null);
    useEffect(() => subscribeSessions(next => {
        setSessions(next);
        const ended = next.find(s => s.role === 'controller' && s.phase === 'ended' && s.error);
        if (ended) setFailure({ id: ended.id, reason: ended.error! });
    }), []);

    // Only a controller session renders a stage; a host session shows a banner
    // elsewhere. NEWEST first (the list is in creation order): a stale session
    // that has not finished dying — exactly what an ungraceful drop leaves —
    // must not shadow the attempt the user just made. First-match relied on
    // the server's one-per-host cap keeping this list clean, but that cap
    // lives server-side; this array is whatever the local lifecycle left.
    //
    // A file-only session is skipped: no video is coming for it, so the stage
    // would sit on a black rectangle with a "Waiting for the device's screen…"
    // that never resolves. DeviceFileBrowser owns those sessions instead.
    const session = [...sessions].reverse().find(
        s => s.role === 'controller' && s.phase !== 'ended' && !s.filesOnly,
    ) ?? null;
    /** The session on the stage was put away: only its way back is drawn. */
    const isMinimized = session !== null && putAway.has(session.id);
    /** Input goes over: the session on the stage is not one the person paused. */
    const controlEnabled = session === null || !pausedIds.has(session.id);

    // Android's BACK closes the phone's open menu, the type-text box and the
    // pinned-keys editor first (they take it themselves); the stage itself is
    // a screen, not a layer. Held only while the menu is DRAWN: a session that
    // ends (until the next session clears it, below), or a stage minimised to
    // its strip, can leave activeMobileMenu set (the keyboard bar has no
    // backdrop, so Close and Chat stay tappable while it is up), and a menu
    // nobody could see held Back: the next press did nothing visible.
    useBackClose(() => setActiveMobileMenu(null), isMobile && activeMobileMenu !== null && session !== null && !isMinimized);
    // The stage is over the whole window, the chat's messages with it
    // (chatCover.ts); put away, it is a strip beside them.
    useCoversChat(session !== null && !isMinimized);

    // A new attempt clears the last failure: a stale reason beside a live
    // session reads as if this one had failed too.
    if (session && failure && session.id !== failure.id) setFailure(null);

    // The stream the <video> should be showing, readable from the callback
    // ref below without retriggering it. Effect-maintained (the refs rule
    // forbids a render-time write), and that is SAFE here even though ref
    // callbacks run before effects: the only commit where this mirror can be
    // stale is one that swaps the stream and remounts the video together, and
    // there the srcObject effect below runs after the ref callback and
    // rebinds to the fresh stream anyway. The mirror only has to be right for
    // the remount-without-swap case (restore from minimize), where the stream
    // it holds from the previous commit IS the current one.
    const streamRef = useRef<MediaStream | null>(null);
    useEffect(() => {
        streamRef.current = session?.stream ?? null;
    }, [session?.stream]);

    useEffect(() => {
        const v = videoRef.current;
        if (!v) return;
        if (session?.stream && v.srcObject !== session.stream) {
            v.srcObject = session.stream;
            void v.play().catch(() => { /* autoplay policy; the user can click */ });
        }
        if (!session?.stream && v.srcObject) v.srcObject = null;
    }, [session?.stream]);

    // Bind on MOUNT as well as on stream change. The effect above keys on
    // stream IDENTITY, which survives a minimize (the toolbar's Chat button
    // unmounts the <video>) — so the element that remounted on restore kept
    // `srcObject === null` forever: a black stage with live input, and both
    // recovery mechanisms (stall watchdog, resume nudge) gated on srcObject
    // so neither could ever run again. A callback ref sees the remount; the
    // effect keeps seeing stream swaps (e.g. a media restart's fresh
    // MediaStream). Both call sites converge on the same bind.
    const attachVideo = useCallback((v: HTMLVideoElement | null) => {
        videoRef.current = v;
        if (v && streamRef.current && v.srcObject !== streamRef.current) {
            v.srcObject = streamRef.current;
            void v.play().catch(() => { /* autoplay policy; the user can click */ });
        }
    }, []);

    // A NEW SESSION ON THE STAGE starts clean. Adjusted during render rather
    // than in an effect: an effect here would render once with the previous
    // session's state before correcting itself, and React explicitly
    // recommends this pattern over a cascading setState. The pause is not
    // reset here: it is the session's own (`pausedIds`), so a session that
    // newly opens is not paused (pausing once does not silently disable input
    // for every session afterwards), and one paused earlier that comes back
    // onto the stage is still paused.
    if (session && session.id !== armedFor) {
        setArmedFor(session.id);
        // The pinned-keys editor belongs to the session it was opened in; a
        // new one must not start with it up (and the keys held back by it).
        setPinsEditorOpen(false);
        // And the window picker: left set, it was not drawn on a session to
        // a host that offers no window choice, yet the key gate still held
        // every key back, with nothing on screen to close (review, 2026-11-20).
        setWindowPickerOpen(false);
        // So does a phone's open menu (the keyboard bar, More, the screens,
        // the mouse): left set when its session ended, it came back up, with
        // its Back layer, on the next session.
        setActiveMobileMenu(null);
        // Put away is the session's own (`putAway`, by id), so nothing is
        // reset here: a session that newly opens is not in it and is shown
        // (a Connect after one ended while away, a second PC connected while
        // the first is away), one put away earlier that comes back onto the
        // stage when a newer one ends stays away, and the same one coming
        // through again (a reconnect, its next snapshot) keeps its id.
        // A session a FOLLOW opened (somebody signed in at the PC's sign-in
        // screen, the PC locked: it carries on the one before by itself, under
        // a new id) is where the person left that one: put away, it is put
        // away too, rather than popping up over the chat.
        //
        // And the stage being put away is the person's choice of the chat, not
        // only that session's: a session that comes onto the stage BEHIND a
        // put-away one stays away too, rather than its full stage drawing over
        // the chat with control armed (the next tap aimed at the chat was a
        // click on that PC: 0.9.869's review). That is an older session falling
        // back when the put-away one ends (two PCs, the newer put away, then it
        // goes offline), and a follow of a session that was hidden behind a
        // put-away stage (that older PC locked or signed into meanwhile). A
        // connection made since is not older, and opens on screen as before.
        const previous = armedFor;
        const stageWasAway = previous !== null && putAway.has(previous);
        const from = session.handoverFrom;
        const fellBack = stageWasAway && olderThanShown.has(session.id);
        // Any follow while the stage is put away, not only one of a session
        // older than the one shown: the session it carries on may have ended
        // and left the list (and `olderThanShown`) before it arrives, up to two
        // minutes later. A follow is never a connection the person made.
        const followOfAway = from !== null && (putAway.has(from) || stageWasAway);
        // A follow of a session the person paused is paused too: it carries
        // that one on, and the person said they were only watching it.
        if (from !== null && pausedIds.has(from) && !pausedIds.has(session.id)) {
            const id = session.id;
            setPausedIds(prev => new Set(prev).add(id));
        }
        const at = sessions.findIndex(s => s.id === session.id);
        setOlderThanShown(new Set(sessions.slice(0, Math.max(0, at)).map(s => s.id)));
        if (fellBack || followOfAway) {
            const id = session.id;
            setPutAway(prev => {
                const next = new Set(prev);
                if (from !== null) next.delete(from);
                next.add(id);
                return next;
            });
        }
    }

    const sessionActiveId = session?.id ?? null;

    const send = useCallback((event: unknown) => {
        // AN ABSOLUTE MOVE IS AN AIM. Every path that puts the remote pointer
        // somewhere specific goes through here — touch taps, trackpad follow,
        // the virtual pad — so this is the one place that sees them all, and
        // where the user last aimed is the best guess at where the caret is when
        // the peer will not say. Read before the controlEnabled gate on purpose:
        // the aim is local knowledge, not an input.
        const e = event as { t?: unknown; x?: unknown; y?: unknown; button?: unknown } | null;
        if (e && e.t === 'move' && typeof e.x === 'number' && typeof e.y === 'number') {
            lastAimRef.current = { x: e.x, y: e.y };
            caretOnAimRef.current?.();
        }
        if (session && controlEnabled) {
            sendInput(session.id, event);
            // A PRIMARY PRESS THAT WENT OUT is what the auto-keyboard listens
            // for: every path that clicks the remote machine — a touch-mode
            // tap, the trackpad machine's tap, the virtual pad's L button —
            // sends its `down` through here, after a `move` that set the aim.
            // After the gate, deliberately: a press the pause swallowed moved
            // no caret over there. The RELEASE tells it whether the gesture
            // was a tap: moves between the down and the up make it a drag (a
            // selection, a window move), and a drag is not a tap into a field.
            // The pad's release bypasses this function (see padButton) and
            // reports itself.
            if (e && e.t === 'move') movesSincePressRef.current++;
            if (e && e.t === 'down' && e.button === 0) {
                movesSincePressRef.current = 0;
                pressHookRef.current?.(lastAimRef.current);
            }
            if (e && e.t === 'up' && e.button === 0) {
                pressEndHookRef.current?.(movesSincePressRef.current === 0);
            }
            // TYPING THAT WENT OUT: the keyboard bar's text and keys, a
            // physical keyboard's, a pinned key's. After the gate for the same
            // reason as the press: a key the pause swallowed typed nothing.
            const k = event as { t?: unknown; down?: unknown } | null;
            if (k && (k.t === 'text' || (k.t === 'key' && k.down === true))) caretOnTypeRef.current?.();
        }
    }, [session, controlEnabled]);
    // Live mirror for effects that must NOT re-run when `send`'s identity
    // churns — session view objects are rebuilt on every subscribeSessions
    // tick, so an effect keyed on `send` runs its cleanup constantly.
    const sendRef = useRef(send);
    useEffect(() => { sendRef.current = send; }, [send]);
    /** Keys relayed as DOWN and not yet released, so losing focus mid-press
     *  can release them on the host (alt-tab would otherwise strand them). */
    const heldKeysRef = useRef<Set<string>>(new Set());
    /** Buttons the virtual mouse pad holds down — same treatment as held
     *  keys: blur, hide and session end release them on the host. */
    const padPressedRef = useRef<Set<number>>(new Set());
    /** Key codes the PINNED KEYS hold down — their own record beside
     *  heldKeysRef, because the keyboard bar's latch can hold the same
     *  modifier: a pin letting go of Ctrl must not lift the latch's Ctrl over
     *  there, nor the latch the pin's. The release-everything path frees both. */
    const pinHeldRef = useRef<Set<string>>(new Set());
    const sessionIdRef = useRef<string | null>(null);
    useEffect(() => { sessionIdRef.current = sessionActiveId; }, [sessionActiveId]);

    // Backgrounding the app pauses the <video> and the bind effect above
    // cannot see it (it acts on stream IDENTITY, which survives on purpose) —
    // so returning to a live session showed a frozen still of the desktop as
    // it was. The un-pause lives in deviceStageResume.ts; the keyframe
    // request covers the case the un-pause cannot (the DECODER lost state
    // while the element never paused — the residual 0.8.43 field report), and
    // the stall watchdog escalates if frames still do not flow. All three
    // share requestKeyframe's one budget, so overlapping triggers cost one
    // IDR. Placed after sessionIdRef so the compiler lint sees the ref's
    // declaration before this closure captures it.
    useEffect(() => {
        const watchdog = installStallWatchdog(
            () => videoRef.current,
            () => {
                const id = sessionIdRef.current;
                // The boolean matters: a request the shared budget suppressed
                // must not spend the watchdog's per-window cap.
                return id ? requestKeyframe(id) : false;
            },
        );
        const uninstallResume = installBackgroundResume(() => videoRef.current, {
            onForeground: () => {
                const id = sessionIdRef.current;
                if (id) requestKeyframe(id);
                watchdog.openWindow();
            },
        });
        // A transport reattach (ours or the peer's) is the other moment
        // decoder state can have just been lost — session.ts requests the IDR
        // and announces it here, because the watchdog's window is module
        // state it cannot reach. Without this the reattach path had exactly
        // one unverified shot and no escalation.
        const onReattached = (e: Event) => {
            const sid = (e as CustomEvent<{ sessionId?: string }>).detail?.sessionId;
            if (sid && sid === sessionIdRef.current) watchdog.openWindow();
        };
        window.addEventListener('device-media-reattached', onReattached);
        return () => {
            window.removeEventListener('device-media-reattached', onReattached);
            uninstallResume();
            watchdog.uninstall();
        };
    }, []);

    const padButton = useCallback((button: number, down: boolean) => {
        if (down) {
            padPressedRef.current.add(button);
            sendRef.current({ t: 'down', button });
        } else {
            padPressedRef.current.delete(button);
            // NOT the gated send: a press that landed before control was
            // paused must still release, or the host keeps the button down
            // until the session ends. An unmatched up (the press itself was
            // swallowed by the pause gate) is a no-op on every host backend.
            if (sessionIdRef.current) sendInput(sessionIdRef.current, { t: 'up', button });
            // Bypassing `send` means bypassing its release bookkeeping, so the
            // pad tells the auto-keyboard itself — with the same tap test: L
            // held while the trackpad moves the pointer is a drag, not a tap.
            if (button === 0) pressEndHookRef.current?.(movesSincePressRef.current === 0);
        }
    }, []);
    const padWheel = useCallback((dy: number) => { sendRef.current({ t: 'wheel', dy }); }, []);

    /** The keyboard overlay's latched modifiers, registered HERE so the one
     *  release path covers them: downs ride the gated send; releases go
     *  straight to the transport — padButton's rule, and the physical keyup
     *  path's: a modifier latched before "Pause control" must still lift, and
     *  an unmatched up (the down itself was swallowed by the pause) is a
     *  no-op on every host backend. Recording both in heldKeysRef is what
     *  buys blur / backgrounding / session-end release for free. */
    const overlayHoldKey = useCallback((code: string, down: boolean) => {
        if (down) {
            heldKeysRef.current.add(code);
            sendRef.current({ t: 'key', code, down: true });
        } else {
            heldKeysRef.current.delete(code);
            if (pinHeldRef.current.has(code)) return; // a pinned key still holds it
            if (sessionIdRef.current) sendInput(sessionIdRef.current, { t: 'key', code, down: false });
        }
    }, []);

    /** What the pinned keys hold right now, for the keyboard bar's typing. */
    const pinHeldCodes = useCallback((): ReadonlySet<string> => pinHeldRef.current, []);
    /** A pinned key's code down or up: overlayHoldKey's rule exactly (downs
     *  through the gated send, releases straight to the transport so a key
     *  held before "Pause control" still lifts), in its own record. */
    const pinKey = useCallback((code: string, down: boolean) => {
        if (down) {
            pinHeldRef.current.add(code);
            sendRef.current({ t: 'key', code, down: true });
        } else {
            pinHeldRef.current.delete(code);
            if (heldKeysRef.current.has(code)) return; // the keyboard bar's latch still holds it
            if (sessionIdRef.current) sendInput(sessionIdRef.current, { t: 'key', code, down: false });
        }
    }, []);

    // Pointer-lock lifecycle (Game mode). Esc or the browser can drop the lock
    // at any time; track it so relative mode never silently degrades to
    // absolute moves — sending nothing without the lock is deliberate.
    useEffect(() => {
        const onLockChange = () => setPointerLocked(document.pointerLockElement != null);
        const onLockError = () => setPointerLocked(false);
        document.addEventListener('pointerlockchange', onLockChange);
        document.addEventListener('pointerlockerror', onLockError);
        return () => {
            document.removeEventListener('pointerlockchange', onLockChange);
            document.removeEventListener('pointerlockerror', onLockError);
        };
    }, []);

    // Release the lock when Game mode turns off, the session ends, or the
    // stage unmounts — a lingering lock traps the viewer's cursor with
    // nowhere to send input.
    useEffect(() => {
        if (fpsMode && sessionActiveId) return;
        if (document.pointerLockElement) document.exitPointerLock();
    }, [fpsMode, sessionActiveId]);
    useEffect(() => () => {
        if (document.pointerLockElement) document.exitPointerLock();
    }, []);

    // THE TRACKPAD.
    //
    // ONE machine for the life of the stage: it owns three timers and the
    // pointer position, so rebuilding it would drop a gesture mid-drag. It is
    // created empty and WIRED UP in an effect, so nothing it needs is read
    // during a render. Declared ABOVE the release-everything effect below,
    // which has to reach it.
    const [gestures] = useState(() => new TouchGestures());
    /** The release-everything routine below, for the pause path to call
     *  BEFORE control goes off. A no-op while there is no session. */
    const releaseAllRef = useRef<() => void>(() => { /* no session */ });

    // Release everything we are holding on the host when input can no longer
    // reach us (alt-tab mid-press would otherwise leave the host's button or
    // key held). Keyed on the session id ALONE, through sendRef: with `send`
    // in the deps this tore down and re-ran on every session snapshot, and
    // the cleanup's releaseAll released a genuinely held button mid-hold.
    useEffect(() => {
        if (!sessionActiveId) return;
        const releaseAll = () => {
            for (const button of fpsPressedRef.current) sendRef.current({ t: 'up', button });
            fpsPressedRef.current.clear();
            for (const button of padPressedRef.current) sendRef.current({ t: 'up', button });
            padPressedRef.current.clear();
            for (const code of heldKeysRef.current) sendRef.current({ t: 'key', code, down: false });
            heldKeysRef.current.clear();
            for (const code of pinHeldRef.current) sendRef.current({ t: 'key', code, down: false });
            pinHeldRef.current.clear();
            // THE TRACKPAD MACHINE TOO. A gesture interrupted by the app going
            // away never gets its pointerup, and the machine keeps its own map
            // of fingers: one left behind mid-pinch meant every later
            // one-finger drag counted as a second finger, so the machine sat
            // in 'pinch' and dropped every move until the mode was toggled.
            // Cancelling releases a drag's button only if one was pressed.
            gestures.cancel();
            // AND THE STAGE'S OWN MAP OF FINGERS, or the two disagree: the
            // machine forgot the stranded finger while the stage still
            // counted it, so every later one-finger drag pinch-zoomed the
            // picture as the pointer moved, and in touch mode a tap arrived
            // as a second contact and was swallowed (an up, and no down).
            // A contact that pressed a button releases THAT button first,
            // exactly as the mode switch does — the desktop mouse shares this
            // record, so it may be the right or middle button. A finger
            // really still down is safe to forget: its later moves and up are
            // no-ops for an id the map does not hold.
            releaseRecordedPresses(touchDownSent.current, sendRef.current);
            activePointers.current.clear();
            lastPinchInfo.current = null;
            // A gesture interrupted by the app going away never gets its
            // pointerup; the chrome margins it froze must not stay frozen.
            setChromeFrozen(null);
        };
        const onVisibility = () => { if (document.hidden) releaseAll(); };
        window.addEventListener('blur', releaseAll);
        document.addEventListener('visibilitychange', onVisibility);
        releaseAllRef.current = releaseAll;
        return () => {
            window.removeEventListener('blur', releaseAll);
            document.removeEventListener('visibilitychange', onVisibility);
            releaseAllRef.current = () => { /* no session */ };
            releaseAll(); // ending the session must not strand a held button
        };
    }, [sessionActiveId, gestures]);

    /** Pause or resume control. PAUSING LETS GO FIRST, the blur rule: a key
     *  or button held at that moment used to stay down on the host until the
     *  window lost focus — the key listener was gone, so its release never
     *  went out. The release runs while control is still on, so it is sent.
     *  A captured mouse is let go too: paused input goes nowhere, and a lock
     *  that stayed would trap the cursor in a picture that ignores it. */
    const setControl = useCallback((on: boolean) => {
        const id = sessionActiveId;
        if (id === null) return;
        if (!on) {
            releaseAllRef.current();
            if (document.pointerLockElement) document.exitPointerLock();
        }
        setPausedIds(prev => {
            if (prev.has(id) === !on) return prev;
            const next = new Set(prev);
            if (on) next.delete(id);
            else next.add(id);
            return next;
        });
    }, [sessionActiveId]);

    const adjustFpsSens = (delta: number) => {
        setFpsSens(s => {
            const next = Math.min(FPS_SENS_MAX, Math.max(FPS_SENS_MIN, s + delta));
            saveFpsSens(next);
            return next;
        });
    };

    // EDGE PAN (api/devices/edgePan.ts). Zoomed in on a desktop, the pointer
    // pushing into the band along an edge of the stage scrolls the picture: a
    // mouse has nothing else to pan with, since its buttons, its wheel and
    // every key go to the other machine. One tick a frame while it pushes —
    // first aim the remote pointer at what is under ours now (the picture
    // moved, the hand did not), then step the pan. It stops at the picture's
    // edge, when the pointer leaves the band or the stage, when a button goes
    // down (a press must not become a drag under a moving picture), and on
    // entering Game mode. Only a hover move starts it (onPointerMove).
    //
    // An interval that stops itself, not a timeout that re-arms itself: a
    // callback naming itself made the React Compiler's lint give up on this
    // whole component, which silenced every set-state-in-effect check in it.
    const edgePanRef = useRef<{ x: number; y: number; at: number; timer: ReturnType<typeof setInterval> | null }>(
        { x: 0, y: 0, at: 0, timer: null },
    );
    const stopEdgePan = useCallback(() => {
        const ep = edgePanRef.current;
        if (ep.timer !== null) clearInterval(ep.timer);
        ep.timer = null;
    }, []);
    useEffect(() => stopEdgePan, [stopEdgePan]);
    const edgePanStep = useCallback(() => {
        const ep = edgePanRef.current;
        const surface = surfaceRef.current;
        const v = videoRef.current;
        const t = transformRef.current;
        const rect = surface?.getBoundingClientRect();
        const { vx, vy } = rect
            ? edgePanVelocity(ep.x - rect.left, ep.y - rect.top, rect.width, rect.height)
            : { vx: 0, vy: 0 };
        if (!v || !rect || t.scale <= 1 || activePointers.current.size > 0 || (!vx && !vy)) {
            stopEdgePan();
            return;
        }
        const now = performance.now();
        const dt = Math.min(0.05, Math.max(0, now - ep.at) / 1000);
        ep.at = now;
        const p = normalizedOverVideo(v, ep.x, ep.y);
        if (p) sendRef.current({ t: 'move', x: p.x, y: p.y });
        const want = clampPan(v, rect, t.scale, t.x - vx * dt, t.y - vy * dt);
        if (want.x === t.x && want.y === t.y) {
            stopEdgePan();
            return;
        }
        // Against the updater's own `prev`, as every pan here: the ref only
        // catches up in a passive effect.
        setTransform(cur => {
            if (cur.scale <= 1) return cur;
            const c = clampPan(v, rect, cur.scale, cur.x - vx * dt, cur.y - vy * dt);
            return c.x === cur.x && c.y === cur.y ? cur : { scale: cur.scale, x: c.x, y: c.y };
        });
    }, [stopEdgePan]);

    /** Game mode on or off. LET GO FIRST — same rule as the touch/trackpad
     *  switch: each mode tracks its own pressed state and will not release the
     *  other's, so toggling mid-hold stranded a button down on the host. */
    const setGameMode = useCallback((on: boolean) => {
        stopEdgePan();
        for (const button of fpsPressedRef.current) send({ t: 'up', button });
        fpsPressedRef.current.clear();
        releaseRecordedPresses(touchDownSent.current, send);
        saveFpsMode(on);
        setFpsMode(on);
    }, [send, stopEdgePan]);
    /** The captured-pointer hint's button: Game mode on AND the mouse captured,
     *  in the one click that pointer lock needs as its gesture. */
    const enterGameMode = useCallback(() => {
        setGameMode(true);
        if (surfaceRef.current) requestStageLock(surfaceRef.current);
    }, [setGameMode]);


    // FOLLOW THE CURSOR while zoomed in (trackpad mode): solve, on EVERY move,
    // for the pan that puts the pointer at the centre of the viewport — the
    // picture slides under the cursor as it travels. The
    // previous version was edge-triggered with a 20% dead zone and panned only
    // far enough to park the cursor back on the margin line, which read as the
    // camera trailing the cursor and moving only at the edges. Near the remote
    // screen's edges clampPan runs out of pan room and the cursor naturally
    // drifts off-centre toward the edge, which is the right behaviour there.
    // Suppressed during a pinch so it cannot fight a deliberate pan, and
    // clamped with the SAME clamp as the pinch branch. The solve happens
    // against the updater's own `prev`, not transformRef — the ref only
    // refreshes in a passive effect, so two moves landing in one frame would
    // measure against a stale transform and double-apply.
    // COALESCED ONTO THE FRAME CLOCK.
    //
    // A finger emits moves faster than the display refreshes (a 120Hz digitiser
    // against a 60Hz panel), and this used to call setTransform on every one of
    // them. React commits on its own schedule, not the compositor's, so the pan
    // landed at a cadence unrelated to the frames it was panning over: the
    // camera and the picture beat against each other and the drift read as the
    // camera arriving slightly before or slightly after the cursor, never with
    // it. One rAF-batched commit per painted frame puts them on the same clock.
    //
    // The LATEST position wins rather than replaying every intermediate one:
    // where the finger is now is the only interesting answer, and the skipped
    // samples are precisely the ones that would never have been painted.
    //
    // NOTE this cannot fix the OTHER half of "the camera does not match the
    // cursor": the cursor is composited into the video by the host, so what you
    // SEE trails your finger by the pipeline's latency, and a camera that
    // tracks the finger necessarily leads it. Matching that needs the measured
    // round trip, not a guess — see __pucaDeviceDiag().
    const followTargetRef = useRef<{ x: number; y: number } | null>(null);
    const followRafRef = useRef<number | null>(null);

    const applyFollowPan = useCallback(() => {
        followRafRef.current = null;
        const target = followTargetRef.current;
        followTargetRef.current = null;
        if (!target) return;
        // THE LOCKSTEP GUARANTEE, and the reason this write lives here rather
        // than in the sink: the drawn cursor and the camera pan are committed
        // in the SAME frame, from the SAME coordinates. React batches the two
        // setStates in one callback into one render, so no frame can ever show
        // the picture panned to a position the pointer has not reached, or the
        // pointer somewhere the picture has not followed. Splitting them —
        // cursor in the sink, pan here — reintroduces exactly the one-frame
        // disagreement this whole change exists to remove.
        setVirtualCursor(target);
        // THE CARET CAMERA WINS while the keyboard is up. The drawn pointer above
        // still tracks the finger (the lockstep guarantee is untouched); only the
        // CAMERA yields, because two cameras both panning the same viewport
        // produce a picture that answers to neither. Only while it has
        // something to place (caretReportRef: a measured caret, or the pointer
        // stand-in's aim); a report of no caret forgets the caret it held.
        if (caretActiveRef.current && caretReportRef.current !== null) return;
        if (!followCursorRef.current) return;
        if (activePointers.current.size >= 2) return; // a pinch/pan owns the viewport
        if (transformRef.current.scale <= 1) return;
        const v = videoRef.current;
        const surface = surfaceRef.current;
        if (!v || !surface) return;
        // Canvas-space (pre-transform) position of the pointer.
        const box = pictureBox(v.videoWidth, v.videoHeight, v.offsetWidth, v.offsetHeight);
        if (!box) return;
        const left = box.offX + target.x * box.dispW;
        const top = box.offY + target.y * box.dispH;
        const rect = surface.getBoundingClientRect();
        setTransform(prev => {
            if (prev.scale <= 1) return prev;
            const c = clampPan(
                v,
                rect,
                prev.scale,
                rect.width * 0.5 - left * prev.scale,
                rect.height * 0.5 - top * prev.scale,
            );
            if (c.x === prev.x && c.y === prev.y) return prev;
            return { ...prev, x: c.x, y: c.y };
        });
    }, []);

    const followPan = useCallback((x: number, y: number) => {
        // THE TRACKPAD'S AIM. Recorded here as well as in `send`, and not as
        // belt-and-braces: this is the position the drawn pointer is committed to
        // in this very frame, whereas the sink's {t:'move'} is subject to the
        // controlEnabled gate and to coalescing. When both fire they carry the
        // same coordinates, so the double write costs nothing and neither site
        // depends on the other existing.
        lastAimRef.current = { x, y };
        caretOnAimRef.current?.();
        // Cheap enough to run per move: the real work waits for the frame.
        // NOT gated on followCursorRef — the drawn cursor must track the
        // finger even when the CAMERA is parked (follow off, or zoomed out).
        // applyFollowPan makes that distinction; dropping the sample here
        // would freeze the pointer for anyone who does not use follow.
        followTargetRef.current = { x, y };
        if (followRafRef.current != null) return;   // a frame is already owed
        followRafRef.current = requestAnimationFrame(applyFollowPan);
    }, [applyFollowPan]);

    // A pending frame must not outlive the stage: it would run against an
    // unmounted surface (and React would warn about the setState).
    useEffect(() => () => {
        if (followRafRef.current != null) {
            cancelAnimationFrame(followRafRef.current);
            followRafRef.current = null;
        }
    }, []);


    useEffect(() => {
        gestures.setSink({
            // NOT inside a setState updater. These once ran inside a
            // cursor-overlay setState, which React StrictMode deliberately
            // invokes twice to expose exactly that — so every move, tap and
            // right-click was sent twice in a dev build.
            move: (x, y) => send({ t: 'move', x, y }),
            button: (button, down) => send({ t: down ? 'down' : 'up', button }),
            wheel: dy => send({ t: 'wheel', dy }),
            cursor: followPan,
        });
    }, [gestures, send, followPan]);
    // Release its timers when the stage goes away.
    useEffect(() => () => gestures.dispose(), [gestures]);

    /** Change input mode and REMEMBER it: a deliberate choice should survive a
     *  rotation, a remount and the next session. */
    const setMouseModeRemembered = useCallback((next: boolean) => {
        if (next === isMouseMode) return;
        // LET GO FIRST. Each mode keeps its own record of what is pressed, and
        // the other mode will not release a button it does not know about — so
        // switching with a finger down stranded it down on the remote machine,
        // which then drag-selects everything the pointer passes over.
        releaseRecordedPresses(touchDownSent.current, send);
        gestures.cancel();
        setIsMouseMode(next);
        try {
            localStorage.setItem(MOUSE_MODE_KEY, next ? 'trackpad' : 'touch');
        } catch {
            // Storage unavailable; the mode still applies for this session.
        }
    }, [isMouseMode, send, gestures]);

    /** Same treatment for the virtual dot: turning it back on is a deliberate
     *  choice about a trade-off, so it should not need making twice. */
    const setShowVirtualMouseRemembered = useCallback((next: boolean) => {
        setShowVirtualMouse(next);
        try {
            localStorage.setItem(VIRTUAL_MOUSE_KEY, next ? 'on' : 'off');
        } catch {
            // Storage unavailable; the choice still applies for this session.
        }
    }, []);

    /** And for follow-the-cursor. */
    const setFollowCursorRemembered = useCallback((next: boolean) => {
        setFollowCursor(next);
        try {
            localStorage.setItem(FOLLOW_CURSOR_KEY, next ? 'on' : 'off');
        } catch {
            // Storage unavailable; the choice still applies for this session.
        }
    }, []);

    /** And for zoom-to-the-caret. */
    const setFollowCaretRemembered = useCallback((next: boolean) => {
        setFollowCaret(next);
        try {
            localStorage.setItem(FOLLOW_CARET_KEY, next ? 'on' : 'off');
        } catch {
            // Storage unavailable; the choice still applies for this session.
        }
    }, []);

    /** And for the auto-keyboard. */
    const setAutoKeyboardRemembered = useCallback((next: boolean) => {
        setAutoKeyboard(next);
        try {
            localStorage.setItem(AUTO_KEYBOARD_KEY, next ? 'on' : 'off');
        } catch {
            // Storage unavailable; the choice still applies for this session.
        }
    }, []);

    /** And for the picture fit. */
    const setFitResolutionRemembered = useCallback((next: FitResolution) => {
        setFitResolution(next);
        try {
            localStorage.setItem(FIT_RESOLUTION_KEY, next);
        } catch {
            // Storage unavailable; the choice still applies for this session.
        }
    }, []);

    // THE DRAWN PICTURE'S GEOMETRY, tracked rather than read during render.
    //
    // Zoom-follows-monitor needs to know when the intrinsic size changes —
    // `object-fit: contain` letterboxes the picture, and the box changes on
    // rotation, on a window resize, and when the first frame finally arrives
    // and gives the video intrinsic dimensions.
    const [videoBox, setVideoBox] = useState<{ vw: number; vh: number; w: number; h: number } | null>(null);
    useEffect(() => {
        const v = videoRef.current;
        if (!v) return;
        const read = () => {
            setVideoBox({ vw: v.videoWidth, vh: v.videoHeight, w: v.offsetWidth, h: v.offsetHeight });
        };
        read();
        // `resize` on a <video> fires when the INTRINSIC size changes — which is
        // what happens when the host switches to a differently shaped screen.
        v.addEventListener('loadedmetadata', read);
        v.addEventListener('resize', read);
        const ro = new ResizeObserver(read);
        ro.observe(v);
        return () => {
            v.removeEventListener('loadedmetadata', read);
            v.removeEventListener('resize', read);
            ro.disconnect();

        };
    }, [sessionActiveId]);

    // RE-CLAMP WHEN THE BOX CHANGES. The pan clamp is applied by the writers
    // (pinch, wheel, follow-cursor, the caret solve) against the surface as it
    // is AT THAT MOMENT — and on a phone the surface now changes size without
    // any of them running: the keyboard bar and the toolbar reserve their
    // heights (above), so opening the panel, folding its keys, collapsing the
    // bar or rotating resizes the box under a zoomed-in pan that was legal a
    // moment ago. Left alone, the letterbox moves and the picture can end up
    // entirely outside the box — a black stage until the next pinch. `videoBox`
    // is the signal (the <video> fills the surface, so its ResizeObserver sees
    // every box change), and the functional update clamps whatever the
    // transform is by then, including a remap that landed in the same batch.
    // NOT while the caret camera drives: it uses a deliberately relaxed clamp
    // (slack below the picture, so a bottom-row caret can reach the band) that
    // this would undo on every keystroke; it re-solves on box changes itself.
    // Only while it HAS a caret to re-solve for (caretReportRef): a camera with
    // none (the host says there is no caret, in RuneLite say) re-solves
    // nothing, and a WebView resized for the keyboard shrinks the box right as
    // the camera comes on, under the pan of the taller box.
    useEffect(() => {
        if (!videoBox) return;
        if (caretActiveRef.current && caretReportRef.current !== null) return;
        const v = videoRef.current;
        const surface = surfaceRef.current;
        if (!v || !surface) return;
        const rect = surface.getBoundingClientRect();
        // (No set-state-in-effect directive: the rule does not fire on this
        // functional update, and a directive that silences nothing is
        // decoration eslint reports as unused — checked by deleting it.)
        setTransform(prev => {
            if (prev.scale <= 1) return prev;
            const c = clampPan(v, rect, prev.scale, prev.x, prev.y);
            return c.x === prev.x && c.y === prev.y ? prev : { ...prev, x: c.x, y: c.y };
        });
    }, [videoBox]);

    // WHERE TO DRAW OUR POINTER, in the canvas's own (pre-transform) pixels.
    // Null before the first frame: there is no picture to point at yet, and
    // percentages of the ELEMENT put the mark hundreds of pixels off on a
    // phone in portrait, because `object-fit: contain` letterboxes.
    // REPORT THE STAGE TO THE HOST. The host encodes for the size this stage
    // shows the picture at (viewSize.ts says why): it needs the CSS box, the
    // device pixel ratio and the pinch zoom, and it needs to hear again when
    // any of them changes. sendViewSize debounces and deduplicates, so this
    // simply fires on each. Dimensions are read out as numbers so a fresh
    // videoBox object with the same values does not re-run it.
    const fitSessionId = session?.id ?? null;
    const fitBoxW = videoBox?.w ?? 0;
    const fitBoxH = videoBox?.h ?? 0;
    // The stream's INTRINSIC size is not an input to the arithmetic; it is a
    // re-trigger. It changes when the first frame arrives — after the session
    // key and the negotiation, so a report sendViewSize could not send yet
    // (no key) is made again — and when the host applies a fit.
    const fitVw = videoBox?.vw ?? 0;
    const fitVh = videoBox?.vh ?? 0;
    const fitScale = transform.scale;
    // A DPI change with no CSS-box change — the window dragged between a 1x
    // and a 2x monitor — is invisible to the ResizeObserver and to React.
    // matchMedia on the CURRENT ratio fires once when it stops being true;
    // the effect then re-subscribes at the new one.
    const [dprTick, setDprTick] = useState(0);
    useEffect(() => {
        if (typeof window === 'undefined' || typeof window.matchMedia !== 'function') return;
        const mq = window.matchMedia(`(resolution: ${window.devicePixelRatio}dppx)`);
        const bump = () => setDprTick(t => t + 1);
        mq.addEventListener('change', bump);
        return () => mq.removeEventListener('change', bump);
    }, [dprTick]);
    useEffect(() => {
        if (!fitSessionId) return;
        const dpr = typeof window !== 'undefined' ? window.devicePixelRatio : 1;
        const size = viewSizeFor(
            fitBoxW > 0 && fitBoxH > 0 ? { w: fitBoxW, h: fitBoxH } : null,
            dpr,
            fitScale,
            fitResolution,
        );
        if (size) sendViewSize(fitSessionId, size.w, size.h);
        // Re-triggers only (see above); sendViewSize deduplicates the value.
        void [fitVw, fitVh, dprTick];
    }, [fitSessionId, fitBoxW, fitBoxH, fitVw, fitVh, fitScale, fitResolution, dprTick]);

    const cursorBox = videoBox
        ? pictureBox(videoBox.vw, videoBox.vh, videoBox.w, videoBox.h)
        : null;
    const cursorAt = cursorBox
        ? {
            left: cursorBox.offX + virtualCursor.x * cursorBox.dispW,
            top: cursorBox.offY + virtualCursor.y * cursorBox.dispH,
        }
        : null;

    // KEEP THE TRACKPAD'S SURFACE CURRENT. Before this, `gestures.setSurface`
    // was only called from pointer handlers — so a finger already down when
    // the first frame arrives (video had no size yet, `pictureBox` was null)
    // stayed silently inert until the NEXT pointerdown, with nothing logged.
    // Driving it off `videoBox` instead re-derives it the moment the picture
    // gets a size, independent of any touch happening.
    useEffect(() => {
        if (!isMobile || !isMouseMode) return;
        const v = videoRef.current;
        if (v) gestures.setSurface(gestureSurface(v, transformRef.current.scale));
    }, [isMobile, isMouseMode, gestures, videoBox]);

    // ASK THE HOST FOR THE CURSOR while driving by trackpad.
    //
    // Only in trackpad mode: that is the mode where the pointer is steered
    // relatively and the camera follows it, so a pointer that lags the finger
    // is the whole complaint. Touch mode teleports the pointer to wherever a
    // finger lands, where the host's own cursor is the honest thing to show.
    // Handing it back on the way out (and at teardown, below) matters as much
    // as taking it: a host left not drawing its cursor would show ITS user a
    // machine with no pointer.
    //
    // AND ON A DESKTOP, for the opposite reason: there the pointer is the
    // real mouse's, and the browser draws it over the picture with no delay
    // at all, while the host's copy, drawn into the video, trails it by the
    // whole loop — the one latency the hand can always feel. So the desktop
    // takes the pointer too (unless "Draw the pointer here" is off), and the
    // host reports its SHAPE instead (`remoteCursor`), which becomes this
    // pointer's. Not in Game mode: pointer lock hides this pointer, and the
    // host's own is then the only one there is. And not while control is
    // paused: watching, the host's own pointer — wherever it is, whoever is
    // moving it — is the one to see, and this one would only wear whatever
    // shape the host's had when the pause began.
    //
    // AN OLDER AGENT SENDS NO SHAPES. It gives the pointer up when asked (the
    // phone trackpad's handshake predates this), so drawing it here would put
    // an arrow over every text field and link — and over a game's mouse-look —
    // for good. So the shape decides: no report within SHAPE_WAIT_MS of the
    // host handing the pointer over, and it goes back to the host for the
    // rest of the session, which draws its own as before.
    //
    // THE SILENCE IS MEASURED ONLY WHILE THE HOST COULD SPEAK, because it is
    // now also what tells the person that computer runs an older Púca
    // (olderHost.ts): the shape rides the caret channel, so the clock runs
    // only once THAT is open (`caretOpen`), and the picture with it — the ack
    // itself comes over the relay and can beat the media path by seconds on
    // a slow start, and the picture can beat the channel (review 2026-10-26:
    // a current agent was called older that way). Not while the picture is
    // awaited, restarting or behind a security screen, nor while the relay
    // is reconnecting. And never once the agent has answered a latency probe
    // this session: the probe came with the shape, so that agent CAN say it,
    // and a shape that is slow (its write refused while a file transfer fills
    // the channel) is waited for, not taken for an old agent. And on the
    // PHONE too: its trackpad takes the pointer, and a current agent says
    // the shape to any viewer that holds it (the phone draws its own marker
    // either way, so there it only informs).
    //
    // The measured input-to-picture time (the latency probe), here because
    // the wait reads it. Not while paused: there is no hand to measure, and a
    // probe is not one.
    const getVideo = useCallback(() => videoRef.current, []);
    const latency = useLatencyProbe(isMobile ? null : sessionActiveId, !isMobile && controlEnabled, getVideo);
    const probeAnswered = latency.reading?.answered === true;
    const cursorOwned = session?.cursorOwned === true;
    const [noShapesFor, setNoShapesFor] = useState<string | null>(null);
    // A probe answered AFTER the wait gave up takes the verdict back: that
    // agent can say its shape, so the pointer comes back here.
    const gaveUpOnShapes = noShapesFor === sessionActiveId && !probeAnswered;
    const desktopPointer = !isMobile && instantPointer && !fpsMode && controlEnabled
        && !gaveUpOnShapes;
    const shapeReported = session?.remoteCursor != null;
    const hostCouldSayShape = session != null && session.stream != null && !session.awaitingMedia
        && !session.mediaRestarting && !session.secureDesktop && !session.reconnecting
        && session.caretOpen === true;
    const shapeWaitArmed = !!sessionActiveId && cursorOwned && !shapeReported && hostCouldSayShape
        && !probeAnswered
        && noShapesFor !== sessionActiveId && (desktopPointer || (isMobile && isMouseMode));
    useEffect(() => {
        if (!sessionActiveId || !shapeWaitArmed) return;
        const t = setTimeout(() => {
            setNoShapesFor(sessionActiveId);
            // The controller's half of the timeline: the host logs the
            // hand-back as "host cursor compositing -> on", this end why.
            logRcConnect(`control: that computer sent no pointer shape within ${SHAPE_WAIT_MS / 1000} s`
                + ' of handing the pointer over (an older Púca there)'
                + (isMobile ? '' : '; it draws its own pointer again'));
        }, SHAPE_WAIT_MS);
        return () => clearTimeout(t);
    }, [sessionActiveId, shapeWaitArmed, isMobile]);
    useEffect(() => {
        if (!sessionActiveId) return;
        const want = (isMobile && isMouseMode) || desktopPointer;
        setCursorOwned(sessionActiveId, want);
        return () => {
            // Best effort: if the session is already gone this is a no-op,
            // and the host's capture dies with it either way.
            if (want) setCursorOwned(sessionActiveId, false);
        };
    }, [sessionActiveId, isMobile, isMouseMode, desktopPointer]);
    /** The local pointer's shape while the desktop draws it: the host's. */
    const desktopCursorStyle: React.CSSProperties | undefined = desktopPointer && cursorOwned
        ? { cursor: session?.remoteCursor ?? 'default' }
        : undefined;

    // THE POINTER HALF OF "COPY DIAGNOSTICS". Rendered state goes through a
    // ref (the same split as the caret diagnostic below); the machine and the
    // finger map are read LIVE at copy time, since neither renders.
    const inputDiagStateRef = useRef<Omit<StageInputState, 'stageContacts' | 'gesture'>>({
        isMobile, isMouseMode, fpsMode, controlEnabled, cursorOwned, cursorDrawn: false,
    });
    // On a desktop the browser draws it; the marker is only for outside.
    const cursorDrawn = cursorOwned && (cursorAt !== null || desktopPointer);
    useEffect(() => {
        inputDiagStateRef.current = { isMobile, isMouseMode, fpsMode, controlEnabled, cursorOwned, cursorDrawn };
    }, [isMobile, isMouseMode, fpsMode, controlEnabled, cursorOwned, cursorDrawn]);
    useEffect(() => {
        stageInputDiag.read = () => stageInputDiagnostics({
            ...inputDiagStateRef.current,
            stageContacts: activePointers.current.size,
            gesture: gestures.diag(),
        });
        return () => { stageInputDiag.read = () => null; };
    }, [gestures]);

    // --- ZOOM FOLLOWS THE MONITOR (All Displays only) --------------------
    // The composite is integer-stepped down to fit the encoder cap
    // (composite.rs), so zooming into it magnifies quarter-res pixels. Cross
    // the threshold over one screen and the capture FOLLOWS it at native
    // resolution — the agent swaps the source under the live encoder, no
    // renegotiation — and zooming fully back out returns the composite,
    // remapped both ways so nothing visually jumps and nothing needs
    // reselecting. Auto-entries only: a screen chosen by hand in the picker
    // stays chosen. All of it is inert when the host never sent monitor
    // geometry (old host, webview host) — monitorRegions returns null.
    const autoFollowRef = useRef<{ mode: 'none' } | { mode: 'single'; monitorId: number }>({ mode: 'none' });
    const pendingFollowRef = useRef<{
        expectMonitor: number;
        becomes: { mode: 'none' } | { mode: 'single'; monitorId: number };
        fromVw: number;
        fromVh: number;
        /** The picture's shape when the switch was asked for, and the shape
         *  the new capture will have (the host's geometry). When they differ
         *  the PICTURE says which capture is on the stage — see
         *  applyPendingFollow. null = unmeasured. */
        fromAspect: number | null;
        expectAspect: number | null;
        /** Computed when the new picture is on the stage, from the view as
         *  it is THEN: a pinch that carried on while the host switched is
         *  part of what the user is looking at, and remapping the view as it
         *  was at the request threw it away (the zoom snapped back). */
        remap: (to: ZoomView, fromTransform: ZoomTransform) => ZoomTransform;
        fallback: number;
        deadline: number;
        /** performance.now() at request, for the [zoom-follow] timing line —
         *  the number that says whether the agent-side switch work landed. */
        startedAt: number;
        /** Runs EXACTLY ONCE, at the first apply after the host confirmed the
         *  switch — the edge-hop uses it to walk the pointer across the seam.
         *  Nulled after running; carried into the correction record so a
         *  confirm that outlives the deadline still gets it. */
        onConfirmed: (() => void) | null;
    } | null>(null);
    /** Mirror of session.activeMonitor for callbacks that must read it fresh. */
    const activeMonitorRef = useRef<number | null>(null);
    /** The screen change THIS feature asked for, outliving the pending entry:
     *  the demotion effect needs it to recognise the auto-switch's own
     *  confirmation, which can be observed in the same render that consumed
     *  the pending (resize-before-confirm ordering — media is peer-to-peer,
     *  the confirm rides the relay). Without it, auto mode was destroyed by
     *  its own success and zoom-out never returned to the composite. */
    const expectedAutoMonitorRef = useRef<number | null>(null);
    /** A manual "All displays" pick made while zoomed holds the in-trigger
     *  off until the user drops below the threshold — otherwise the level
     *  check re-followed a screen ~300ms after the person explicitly chose
     *  the grid. Cleared by zooming out below ZOOM_FOLLOW_IN. */
    // The scale at which the user last chose "All displays" by hand while
    // zoomed in, or null for no hold. A SCALE rather than a boolean: the hold
    // has to end when they zoom further in, and a boolean has nothing to
    // compare against. See manualCompositeHoldActive.
    const manualCompositeHoldRef = useRef<number | null>(null);
    /** Late-frame correction: a remap that had to run before the new
     *  capture's first frame arrived (same-size switch fallback, or a
     *  confirm that outlived the deadline) is re-run once with honest
     *  dimensions when the frame finally lands. */
    const followCorrectionRef = useRef<{
        expectMonitor: number;
        remap: (to: ZoomView, fromTransform: ZoomTransform) => ZoomTransform;
        /** The view the first (blind) apply remapped FROM — the transform has
         *  been the remap's output since, so re-running from it would remap
         *  twice. null (the deadline's correction, no apply yet): the view as
         *  it is when the correction runs. */
        fromTransform: ZoomTransform | null;
        until: number;
        /** What the switch MEANS for auto mode, carried along so a confirm
         *  that outlives the pending deadline still records it. Without this
         *  a slow switch (a busy phone link, a composite that takes its time
         *  to build) landed the view correctly but left auto mode 'none' —
         *  and zooming out then never returned to All Displays. */
        becomes: { mode: 'none' } | { mode: 'single'; monitorId: number };
        /** See pendingFollowRef.onConfirmed — null once it has run. */
        onConfirmed: (() => void) | null;
    } | null>(null);

    const clearPendingFollow = useCallback(() => {
        const p = pendingFollowRef.current;
        if (!p) return;
        clearTimeout(p.fallback);
        clearTimeout(p.deadline);
        pendingFollowRef.current = null;
    }, []);

    /** The host's screens, for callbacks that outlive a render. */
    const monitorsRef = useRef<MonitorGeom[]>([]);
    useEffect(() => { monitorsRef.current = session?.monitors ?? []; }, [session?.monitors]);

    /** Which captured surface the pointer's fractions (the trackpad's
     *  position, the aim, the drawn cursor) are currently fractions OF. */
    const pointerSurfaceRef = useRef<number | null>(null);
    /**
     * Move the pointer's fractions onto a newly captured surface — the same
     * desktop point, never the same fraction; a point that is not on the new
     * surface goes to the middle of `visible`, the part of it the stage will
     * show (carryPointer says why). Idempotent per surface, so the two places
     * a switch becomes real (its picture reaching the stage, the host's
     * confirmation) can both call it. Sends nothing and pans nothing: the
     * camera keeps the landing the remap chose, and the next move or tap
     * puts the remote pointer where this one is drawn.
     */
    const rebasePointer = useCallback((to: number, visible: Visible | null) => {
        const from = pointerSurfaceRef.current;
        pointerSurfaceRef.current = to;
        if (from === null || from === to) return;
        const monitors = monitorsRef.current;
        const carry = (f: { x: number; y: number }) => carryPointer(f, monitors, from, to, visible);
        const aim = carry(lastAimRef.current);
        if (!aim) return;   // unmeasured: nothing can be carried, keep what was
        lastAimRef.current = aim;
        const g = carry(gestures.position());
        if (g) gestures.place(g.x, g.y);
        setVirtualCursor(prev => carry(prev) ?? prev);
    }, [gestures]);

    /** A switch whose picture is on the stage before the host's confirm has
     *  arrived (media is direct, the confirm rides the relay): the level-based
     *  trigger must not judge the NEW picture against the OLD screen's
     *  geometry meanwhile. Bounded, in case the confirm never comes. */
    const awaitingConfirmRef = useRef<{ monitor: number; until: number } | null>(null);

    const applyPendingFollow = useCallback(() => {
        const p = pendingFollowRef.current;
        const v = videoRef.current;
        if (!p || !v || !v.videoWidth || !v.videoHeight || !v.offsetWidth) return;
        // WHICH PICTURE IS ON THE STAGE. A remap computed for the new capture
        // but applied over the old one aims at nothing, so this used to wait
        // for the host's confirmation and then for "the frame size changed".
        // Since the viewer fit, the OLD capture changes size too: the zoom that
        // starts a follow also reports a bigger stage, and the composite was
        // re-encoded (1360x640 -> 2720x1282) before the switch committed — the
        // confirm then landed first and the remap ran against the composite.
        // And the new screen's frames, which ride the direct media path, were
        // shown under the composite's view until the relay's confirm caught
        // up. When the two captures differ in SHAPE, the picture says which
        // one it is: apply as soon as the stage sees the new one's (the
        // video's resize, a render after that frame is painted — not the same
        // frame; nothing here can hook the frame itself), not when the relay
        // gets round to confirming. Two same-shaped screens cannot be told
        // apart that way, and wait for the confirm.
        if (aspectsDistinguish(p.fromAspect, p.expectAspect)) {
            if (!aspectMatches(v.videoWidth / v.videoHeight, p.expectAspect!)) return;
        } else if (activeMonitorRef.current !== p.expectMonitor) {
            return;
        }
        const pict = pictureBox(v.videoWidth, v.videoHeight, v.offsetWidth, v.offsetHeight);
        if (!pict) return;
        const to: ZoomView = { pict, videoW: v.videoWidth, videoH: v.videoHeight };
        const fromTransform = transformRef.current;
        const next = p.remap(to, fromTransform);
        console.debug(`[zoom-follow] applied ${Math.round(performance.now() - p.startedAt)}ms after request (monitor ${p.expectMonitor})`);
        autoFollowRef.current = p.becomes;
        if (activeMonitorRef.current !== p.expectMonitor) {
            awaitingConfirmRef.current = { monitor: p.expectMonitor, until: Date.now() + 3_000 };
        }
        // Applying with UNCHANGED dimensions can mean two things: a genuine
        // same-size switch (correct), or the new capture's first frame is
        // simply late (the remap just aimed at the old frame). Keep the
        // remap around so the eventual resize re-runs it with the truth.
        followCorrectionRef.current =
            v.videoWidth === p.fromVw && v.videoHeight === p.fromVh
                // onConfirmed: null — it runs below, and the correction's later
                // re-run must not repeat it (a second pointer seed would yank a
                // cursor the user may already have moved).
                ? { expectMonitor: p.expectMonitor, remap: p.remap, fromTransform, until: Date.now() + 5_000, becomes: p.becomes, onConfirmed: null }
                : null;
        const confirmed = p.onConfirmed;
        clearPendingFollow();
        // The pointer crosses with the picture, before anything reads it.
        rebasePointer(p.expectMonitor, visibleFractions({ w: v.offsetWidth, h: v.offsetHeight }, pict, next));
        setTransform(next);
        // After the transform: this hook re-seeds the pointer, and the paint
        // it drives (followPan → applyFollowPan) must clamp against the view
        // the switch just landed, not the one it left.
        confirmed?.();
    }, [clearPendingFollow, rebasePointer]);

    // Apply the pending remap once the new capture's picture is on the stage
    // (applyPendingFollow decides — by its shape, or by the confirmation and
    // a changed frame size). The fallback timer in the pending entry covers
    // the exotic same-dimensions switch, where no resize event ever fires.
    useEffect(() => {
        activeMonitorRef.current = session?.activeMonitor ?? null;
        const p = pendingFollowRef.current;
        if (session && p && videoBox
            && (aspectsDistinguish(p.fromAspect, p.expectAspect)
                || (session.activeMonitor === p.expectMonitor
                    && (videoBox.vw !== p.fromVw || videoBox.vh !== p.fromVh)))) {
            applyPendingFollow();
            if (!pendingFollowRef.current) return;
        }
        // A correction left behind by a dims-unchanged apply: re-run it once
        // the real frame arrives, while the switch it belongs to still holds.
        const c = followCorrectionRef.current;
        if (c && session && session.activeMonitor === c.expectMonitor && !pendingFollowRef.current) {
            if (Date.now() > c.until) {
                followCorrectionRef.current = null;
                return;
            }
            const v = videoRef.current;
            const pict = v && v.videoWidth && v.offsetWidth
                ? pictureBox(v.videoWidth, v.videoHeight, v.offsetWidth, v.offsetHeight)
                : null;
            if (v && pict) {
                followCorrectionRef.current = null;
                // The mode travels with the remap: a switch this feature asked
                // for is an AUTO switch however late its confirmation came, or
                // the way back out is lost.
                autoFollowRef.current = c.becomes;
                const landed = c.remap(
                    { pict, videoW: v.videoWidth, videoH: v.videoHeight },
                    c.fromTransform ?? transformRef.current,
                );
                rebasePointer(c.expectMonitor, visibleFractions({ w: v.offsetWidth, h: v.offsetHeight }, pict, landed));
                setTransform(landed);
                c.onConfirmed?.();
            }
        }
    }, [videoBox, session?.activeMonitor, session, applyPendingFollow, rebasePointer]);

    // A screen change this feature did not ask for — the picker, the mobile
    // menu, the host itself — always wins: drop any pending auto switch and
    // fall back to manual semantics until the next threshold crossing. The
    // auto-switch's OWN confirmation is recognised via expectedAutoMonitorRef
    // (not via the pending entry, which the apply effect above may already
    // have consumed in this very render).
    const lastActiveMonitorRef = useRef<number | null>(null);
    useEffect(() => {
        const active = session?.activeMonitor ?? null;
        const prev = lastActiveMonitorRef.current;
        lastActiveMonitorRef.current = active;
        if (active === null || active === prev) return;
        // EVERY switch moves the pointer's surface — the picker's and the
        // menu's as much as a follow's (whose apply may have done it already;
        // this is then a no-op). The first announcement only says which
        // surface the session started on.
        if (pointerSurfaceRef.current === null) pointerSurfaceRef.current = active;
        else if (pendingFollowRef.current?.expectMonitor !== active
            && followCorrectionRef.current?.expectMonitor !== active) {
            // A switch nobody is remapping (the picker, the menu): the view is
            // the one on the stage, whichever picture it is over yet. A follow
            // or a hop still to land carries the pointer when it lands, with
            // the view it lands on — the view on the stage now is the OLD one.
            const v = videoRef.current;
            const pict = v && v.videoWidth && v.offsetWidth
                ? pictureBox(v.videoWidth, v.videoHeight, v.offsetWidth, v.offsetHeight)
                : null;
            rebasePointer(active, v && pict
                ? visibleFractions({ w: v.offsetWidth, h: v.offsetHeight }, pict, transformRef.current)
                : null);
        }
        awaitingConfirmRef.current = null;
        if (expectedAutoMonitorRef.current === active) {
            expectedAutoMonitorRef.current = null; // ours — consumed
            return;
        }
        expectedAutoMonitorRef.current = null;
        clearPendingFollow();
        followCorrectionRef.current = null;
        autoFollowRef.current = { mode: 'none' };
        // An EXPLICIT return to the grid while still zoomed must stick, or the
        // level check would re-follow a screen 300ms after the person chose the
        // composite on purpose. Recorded as the scale it was chosen AT, so
        // zooming further in later reads as fresh intent and releases it.
        if (active === ALL_DISPLAYS) manualCompositeHoldRef.current = transformRef.current.scale;
    }, [session?.activeMonitor, session?.id, clearPendingFollow, session, rebasePointer]);

    // A NEW session must not inherit any of this: a pending switch from an
    // ended session applying its stale remap to the next session's video was
    // a confirmed review finding.
    useEffect(() => {
        clearPendingFollow();
        followCorrectionRef.current = null;
        expectedAutoMonitorRef.current = null;
        manualCompositeHoldRef.current = null;
        autoFollowRef.current = { mode: 'none' };
        awaitingConfirmRef.current = null;
        // The new session's pointer starts on the surface it announced (the
        // apply effect above has already mirrored it this commit), or on the
        // first one it announces.
        pointerSurfaceRef.current = activeMonitorRef.current;
    }, [session?.id, clearPendingFollow]);

    // EVERY SCREEN BY DEFAULT — the viewer's half. A host from 0.8.104 on
    // starts a multi-monitor machine on the composite itself (session.ts,
    // before startSession) and announces `active: 255`, and this never fires.
    // An older ARMED host starts on output 0; once per session, after the
    // FIRST FRAME (the agent only has a stream to switch once it has answered
    // the offer — a request before that is refused, and the refusal is a
    // banner), ask for the composite exactly as tapping "All" in the picker
    // would. UNATTENDED ONLY: on an attended host the starting screen is what
    // the person sitting there picked in the consent prompt, and a viewer
    // that silently widened "Display 2" to every screen would be overriding
    // a choice made at the machine. The decision itself is
    // initialMonitorRequest's; it only ever asks an agent host (geometry on
    // every screen), never a webview host whose setMonitor rejects. The
    // resulting `activeMonitor` change reads to the effect above as a manual
    // pick at scale 1, which holds nothing.
    //
    // NEVER OVER A PICK THE VIEWER ALREADY MADE. The screens are announced
    // seconds before the first frame can land (an armed host's displays may
    // take up to 8 s to wake), and the picker is live the whole time — so the
    // screen the host FIRST announced is remembered, and a different one at
    // the first frame means the viewer chose it. A Set of session ids, not a
    // single latch: the stage shows the newest live session, and falling back
    // to an older one (its successor ended) must not ask it a second time.
    const initialMonitorAskedRef = useRef<Set<string>>(new Set());
    const firstAnnouncedMonitorRef = useRef<{ id: string; active: number } | null>(null);
    useEffect(() => {
        if (!session || session.activeMonitor === null) return;
        const first = firstAnnouncedMonitorRef.current;
        if (!first || first.id !== session.id) {
            firstAnnouncedMonitorRef.current = { id: session.id, active: session.activeMonitor };
        }
    }, [session]);
    useEffect(() => {
        if (!session || !videoBox || videoBox.vw <= 0) return;
        if (initialMonitorAskedRef.current.has(session.id)) return;
        if (session.monitors.length === 0 || session.activeMonitor === null) return;
        initialMonitorAskedRef.current.add(session.id);
        if (!session.unattended) return;
        const first = firstAnnouncedMonitorRef.current;
        if (first && first.id === session.id && first.active !== session.activeMonitor) return;
        const want = initialMonitorRequest(session.monitors, session.activeMonitor);
        if (want !== null) requestMonitor(session.id, want);
    }, [session, videoBox]);

    // Start a monitor switch that the view will follow across: ask the host,
    // and park the remap so it applies against the NEW picture once that
    // arrives. Shared by the zoom-follow triggers below and by the edge-hop
    // chip — one place that knows how a followed switch is sequenced, because
    // the two used to drift.
    const beginMonitorSwitch = useCallback((
        expectMonitor: number,
        becomes: { mode: 'none' } | { mode: 'single'; monitorId: number },
        remap: (to: ZoomView, fromTransform: ZoomTransform) => ZoomTransform,
        onConfirmed: (() => void) | null = null,
    ) => {
        const s = session;
        const v = videoRef.current;
        if (!s || !v) return;
        expectedAutoMonitorRef.current = expectMonitor;
        pendingFollowRef.current = {
            expectMonitor, becomes, remap, onConfirmed,
            fromVw: v.videoWidth, fromVh: v.videoHeight,
            fromAspect: v.videoWidth > 0 && v.videoHeight > 0 ? v.videoWidth / v.videoHeight : null,
            expectAspect: surfaceAspect(s.monitors, expectMonitor),
            startedAt: performance.now(),
            // The fallback covers a same-size switch, where no resize
            // ever fires; a LATE frame instead of a same-size one is
            // healed by the correction the apply leaves behind
            // (followCorrectionRef) — which is why 350ms is safe where
            // 900 once sat: a blind apply against a late frame is
            // repaired the moment the real one lands, and the shorter
            // wait is over half a second off every same-size switch.
            fallback: window.setTimeout(applyPendingFollow, 350),
            deadline: window.setTimeout(() => {
                // The switch may still confirm after we stop waiting:
                // leave the remap as a correction so a late confirm +
                // frame still lands the view in the right space.
                const p = pendingFollowRef.current;
                if (p) {
                    followCorrectionRef.current = {
                        expectMonitor: p.expectMonitor,
                        remap: p.remap,
                        fromTransform: null,
                        until: Date.now() + 4_000,
                        becomes: p.becomes,
                        onConfirmed: p.onConfirmed,
                    };
                }
                clearPendingFollow();
            }, 3500),
        };
        requestMonitor(s.id, expectMonitor);
    }, [session, applyPendingFollow, clearPendingFollow]);

    // WHICH EDGES ARE OFFERING A NEIGHBOUR right now. Derived from state
    // only — `videoBox` carries the intrinsic and laid-out video size, so
    // this needs no ref read and cannot disagree with the transform it is
    // rendered beside.
    const edgeHops = useMemo(() => {
        if (!session || pointerLocked || !videoBox || videoBox.vw <= 0) return NO_EDGE_HOPS;
        // ONE WINDOW: the picture is a window, not a screen, so there is no
        // neighbouring screen at its edge to hop to.
        if (session.activeWindow) return NO_EDGE_HOPS;
        const hops = availableEdgeHops(
            { w: videoBox.w, h: videoBox.h },
            pictureBox(videoBox.vw, videoBox.vh, videoBox.w, videoBox.h),
            transform.scale, { x: transform.x, y: transform.y },
            session.monitors, session.activeMonitor,
        );
        return hops.length === 0 ? NO_EDGE_HOPS : hops;
    }, [session, pointerLocked, videoBox, transform]);

    /** Take one of those offers. Same landing as the zoom-follow switch:
     *  physically continuous, half a viewport inside the shared edge.
     *  `becomes` preserves auto-vs-manual, so hopping from a hand-picked
     *  screen never surprise-returns to the composite on zoom-out. */
    const hopToNeighbour = useCallback((hop: EdgeHop) => {
        const s = session;
        const v = videoRef.current;
        if (!s || !v || !v.videoWidth || !v.offsetWidth) return;
        if (s.activeMonitor === null || s.activeMonitor === ALL_DISPLAYS) return;
        if (s.activeWindow) return;
        if (pendingFollowRef.current) return;
        const box = { w: v.offsetWidth, h: v.offsetHeight };
        const fromPict = pictureBox(v.videoWidth, v.videoHeight, v.offsetWidth, v.offsetHeight);
        if (!fromPict) return;
        const from: ZoomView = { pict: fromPict, videoW: v.videoWidth, videoH: v.videoHeight };
        const fromMon = s.monitors.find(m => m.id === s.activeMonitor);
        const toMon = s.monitors.find(m => m.id === hop.neighbourId);
        // availableEdgeHops only answers from fully-measured geometry, so
        // these hold whenever a chip was rendered at all.
        if (!fromMon || !toMon) return;
        const becomes = autoFollowRef.current.mode === 'single'
            ? { mode: 'single' as const, monitorId: hop.neighbourId }
            : { mode: 'none' as const };
        beginMonitorSwitch(hop.neighbourId, becomes, (to, fromTransform) => remapAcrossBoundary({
            box, from, fromTransform,
            fromMon: fromMon as Required<MonitorGeom>,
            toMon: toMon as Required<MonitorGeom>,
            dir: hop.dir, to, maxZoom: MAX_ZOOM,
        }), () => {
            // THE POINTER CROSSES WITH THE VIEW. Every fraction this stage
            // retains — the trackpad machine's position, lastAimRef, the drawn
            // cursor — is a fraction OF THE CAPTURED SURFACE, and the switch
            // just changed which surface that is. Left alone, x≈1.0 ("monitor
            // A's right edge", where panning-by-cursor put it) silently becomes
            // "monitor B's right edge": the next finger movement re-centres the
            // follow camera there and teleports the real pointer with it — the
            // far side of the screen just hopped onto, undoing the near-edge
            // landing above. Carrying the DESKTOP point across (clamped onto
            // B's near edge) makes the camera agree with the landing, and the
            // one explicit move walks the machine's pointer through the seam
            // so a click before any movement lands on the screen being viewed.
            // The CARRY itself is rebasePointer's now (it runs for every
            // switch, just before this); what is left here is the walk.
            // It runs when the switch LANDS (applyPendingFollow): on the
            // host's confirmation, or earlier when the new screen's picture is
            // already on the stage and its shape says so. Either way the agent
            // has already re-aimed input: SetMonitor waits for the capture
            // thread to commit the swap and aims input at the new screen
            // before it answers (aim_input_at in puca-agent's session.rs), and
            // the new screen's first frame follows the commit by ~200 ms — so
            // this move cannot land on the OLD screen.
            // TRACKPAD MODE ONLY. In touch mode the camera never follows the
            // pointer and every tap aims absolutely, so the stale-fraction
            // bug this seed kills cannot happen there — while the seed itself
            // WOULD pan the camera (gestures.reset emits sink.cursor, and
            // applyFollowPan does not check the mode) toward the last tap,
            // yanking the view off the remap's landing.
            if (!isMouseModeRef.current) return;
            // A finger already down owns the pointer: resetting under it would
            // forget (and strand) anything the gesture has pressed. A held
            // virtual-mouse button is the same fact by another route — the
            // seeded move would drag whatever it is holding across the seam.
            if (gestures.busy() || padPressedRef.current.size > 0) return;
            // Already carried onto this screen (clamped onto its near edge).
            const carried = lastAimRef.current;
            gestures.reset(carried.x, carried.y);
            sendRef.current({ t: 'move', x: carried.x, y: carried.y });
        });
    }, [session, beginMonitorSwitch, gestures]);

    // Trigger evaluation, debounced past the pinch: level-based, so it
    // cannot flap (see deviceZoomFollow.ts for the hysteresis story).
    useEffect(() => {
        if (!session || pointerLocked) return;
        const timer = setTimeout(() => {
            const s = session;
            if (!s || pendingFollowRef.current) return;
            // Zoom-follow maps the picture onto the screens' layout, and one
            // window shown on its own is not a screen: zoom stays a zoom.
            if (s.activeWindow) return;
            // A switch already on the stage whose confirmation has not come:
            // `s.activeMonitor` still names the screen it left, and judging
            // the new picture against that screen's geometry would start
            // another switch on top of this one.
            const awaiting = awaitingConfirmRef.current;
            if (awaiting && awaiting.monitor !== s.activeMonitor && Date.now() < awaiting.until) return;
            const v = videoRef.current;
            if (!v || !v.videoWidth || !v.offsetWidth) return;
            const box = { w: v.offsetWidth, h: v.offsetHeight };
            const fromPict = pictureBox(v.videoWidth, v.videoHeight, v.offsetWidth, v.offsetHeight);
            if (!fromPict) return;
            const from: ZoomView = { pict: fromPict, videoW: v.videoWidth, videoH: v.videoHeight };
            const t = transformRef.current;
            // Release a manual "All displays" hold once the user shows fresh
            // intent — either direction. Zooming FURTHER IN counts, and must:
            // the composite is sampled down, so a held high zoom is exactly the
            // blurry picture someone answers by zooming in more.
            if (manualCompositeHoldRef.current !== null
                && !manualCompositeHoldActive(manualCompositeHoldRef.current, t.scale)) {
                manualCompositeHoldRef.current = null;
            }
            const begin = beginMonitorSwitch;

            if (s.activeMonitor === ALL_DISPLAYS) {
                if (t.scale < ZOOM_FOLLOW_IN || manualCompositeHoldRef.current !== null) return;
                const regions = monitorRegions(s.monitors, from.videoW, from.videoH);
                if (!regions) return;
                const target = pickFollowTarget(viewportInVideo(box, from, t), regions);
                if (target === null || target === ALL_DISPLAYS) return;
                const region = regions.find(r => r.id === target);
                if (!region) return;
                begin(target, { mode: 'single', monitorId: target },
                    (to, fromTransform) => remapIntoMonitor({ box, from, fromTransform, region, to, maxZoom: MAX_ZOOM }));
            } else if (
                autoFollowRef.current.mode === 'single'
                && s.activeMonitor === autoFollowRef.current.monitorId
                && t.scale <= ZOOM_FOLLOW_OUT_AT
            ) {
                const monitorId = autoFollowRef.current.monitorId;
                begin(ALL_DISPLAYS, { mode: 'none' }, (to, fromTransform) => {
                    const regions = monitorRegions(s.monitors, to.videoW, to.videoH);
                    const region = regions?.find(r => r.id === monitorId);
                    // Layout unknown on the way back: land on the whole grid.
                    if (!region) return { scale: 1, x: 0, y: 0 };
                    return remapIntoComposite({ box, from, fromTransform, region, to });
                });
            }
            // NO AUTOMATIC MONITOR HOP. Panning into a screen's edge used to
            // switch screens on its own, and it made the phone's desktop view
            // unusable in the field: reading IS panning to an edge, and the
            // tail of an ordinary reading swipe is several times any
            // threshold that a deliberate push could clear. The step across
            // is now the tappable chip rendered from `edgeHops` — see
            // deviceZoomFollow.ts.
        // 120ms, down from 180: the timer re-arms per transform change, so it
        // already fires N ms after the LAST pinch movement — this keeps the
        // flap protection while shaving 60ms off every zoom-to-read.
        }, 120);
        return () => clearTimeout(timer);
    }, [transform, session, pointerLocked, beginMonitorSwitch]);

    // --- ZOOM TO THE TEXT CARET WHILE TYPING (mobile) --------------------
    //
    // The phone shows a whole desktop in a 390px strip and the soft keyboard
    // covers the bottom 40-55% of it, so the remote caret is both tiny and
    // usually hidden. While the keyboard panel is up, the agent reports the
    // caret's position as fractions of whatever surface it is capturing and the
    // pure solver in deviceZoomFollow.ts turns that into a transform that puts
    // the caret's LINE at a readable size inside the visible band.
    //
    // Everything that DECIDES anything is in that module or in keyboardInset.ts;
    // this section is plumbing — refs, one rAF, one setTransform — because
    // DeviceStage is never mounted in a test and a decision made here could not
    // be pinned.
    //
    // Placed below zoom-follows-monitor rather than above it (where the feature
    // reads more naturally) for one mechanical reason: the caret's stale-frame
    // filter reads activeMonitorRef, which that section declares.

    /** The extra-keys bar's measured height, from KeyboardOverlay's own
     *  ResizeObserver. MEASURED, never assumed: that bar was ~190px unfolded
     *  for as long as mobile.css's bare `button { min-height: 44px }` beat
     *  .keyboard-btn (which now sets its own), and it changes when the user
     *  folds it. The stage reserves exactly this much of the picture for it. */
    const [keyBarH, setKeyBarH] = useState(0);
    /** The bottom toolbar's measured height (0 while collapsed / unmounted).
     *  Same contract as keyBarH: MobileToolbar reports it from its own
     *  ResizeObserver. Both feed the surface's margins below, so the picture
     *  is laid out BETWEEN the chrome rather than underneath it. */
    const [toolbarH, setToolbarH] = useState(0);
    const [kbInset, setKbInset] = useState<KeyboardInset>(currentKeyboardInset);
    useEffect(() => watchKeyboardInset(setKbInset), []);

    /** The visible band of picture, in SURFACE px, or null when there is not
     *  enough of it to aim at. Decided by the pure `caretBandFrom`; this is only
     *  the measurement that feeds it.
     *
     *  STATE FROM AN EFFECT, not a useMemo: the band can only be read from the
     *  DOM after layout, and reading a ref during render is exactly what the
     *  react-hooks/refs rule forbids (and would be wrong here — the rect the
     *  render sees is the one BEFORE this commit's layout). */
    const [caretBand, setCaretBand] = useState<{ top: number; bottom: number } | null>(null);
    /** The window with the keyboard down, at its width (noteRestViewport). */
    const restViewportRef = useRef<{ w: number; h: number } | null>(null);
    /** The WebView was shortened for the keyboard (viewportShrunkForIme): the
     *  keyboard then covers none of the picture. Read by the pointer
     *  stand-in below, which is only for a keyboard laid OVER the picture. */
    const imeShrunkRef = useRef(false);
    useEffect(() => {
        // videoBox is both a value and the TRIGGER: the surface rect changes on
        // rotation and when the picture first gets a size, and nothing else
        // notifies us of either. A band with no picture in it is also nothing to
        // aim at.
        const rect = videoBox ? surfaceRef.current?.getBoundingClientRect() ?? null : null;
        // The window's own height, for a WebView resized for the IME (Android
        // 14 and older): there the surface already ends at the keyboard and
        // the band is all of it (caretBandFrom says why that is not "no
        // keyboard"). A re-layout changes videoBox, so this re-reads it.
        const now = { w: window.innerWidth, h: window.innerHeight };
        restViewportRef.current = noteRestViewport(restViewportRef.current, now);
        const shrunk = viewportShrunkForIme(restViewportRef.current, now, kbInset.visible);
        imeShrunkRef.current = shrunk;
        const next = caretBandFrom(rect, keyBarH, kbInset.top, shrunk);
        // A MEASUREMENT of the laid-out surface (the "synchronise with an
        // external system" case); the compare below makes it converge in one
        // pass. (No set-state-in-effect directive: the rule stopped firing here
        // once the effect also wrote restViewportRef, and eslint reports a
        // directive that silences nothing as unused.)
        setCaretBand(prev => (
            prev === next
            || (prev !== null && next !== null && prev.top === next.top && prev.bottom === next.bottom)
        ) ? prev : next);
    }, [keyBarH, kbInset.top, kbInset.visible, videoBox]);
    const caretBandRef = useRef(caretBand);
    useEffect(() => { caretBandRef.current = caretBand; }, [caretBand]);

    // (caretReportRef, the latest caret worth solving for, is declared with
    // caretActiveRef above.)
    const caretRafRef = useRef<number | null>(null);
    /** Solve from scratch on the next pass: first placement, a band change, a
     *  surface change, or the pointer fallback placing on an aim. */
    const caretForceRef = useRef(false);
    const caretGraceRef = useRef<number | null>(null);
    /** Was the band up on the previous render? Drives the deactivate restore. */
    const caretWasActiveRef = useRef(false);
    /** When a MEASURED caret last arrived (0 = never this activation): the
     *  only proof the peer can find a caret at all. */
    const caretSawCaretRef = useRef(0);
    /** Is the LATEST report the camera saw a measured caret? While it is, the
     *  caret owns the placement and the pointer fallback stands aside — for
     *  as long as it sits still, which is how a caret spends most of its
     *  time: the agent reports only on change. */
    const caretNowMeasuredRef = useRef(false);
    /** Has the host said ANYTHING on the caret channel this activation (a
     *  report of any kind, or the one the tracking already held)? A host that
     *  answers is not a silent one: when it says there is no caret, it looked
     *  and found none, and the pointer does not stand in for it (the effect
     *  below says why). */
    const caretHostAnsweredRef = useRef(false);
    /** An aim (a tap, a trackpad move) not yet placed on by the fallback. */
    const caretAimPendingRef = useRef(false);
    /** The agent's surface generation, so a rebuild forces a re-place. */
    const caretSurfRef = useRef<number | null>(null);
    /** The view to give back when the keyboard closes. */
    const preCaretViewRef = useRef<{
        transform: { scale: number; x: number; y: number };
        activeMonitor: number | null;
        videoW: number;
        videoH: number;
    } | null>(null);
    /** The user pinched while the caret camera was driving: their zoom wins, and
     *  closing the keyboard must not undo it. */
    const userZoomedDuringCaretRef = useRef(false);
    const caretFallbackUsedRef = useRef(false);
    const caretSolvedScaleRef = useRef<number | null>(null);
    /** Frames dropped as belonging to a surface this end is not watching, and
     *  surface generations seen — a `surf` change is not a drop, it is a forced
     *  re-place, and calling it one in the diagnostic would send whoever reads it
     *  looking for a bug. */
    const caretDropRef = useRef({ mon: 0, surfChanged: 0 });

    const applyCaretFollow = useCallback(() => {
        caretRafRef.current = null;
        const caret = caretReportRef.current;
        if (!caret || !caret.vis) return;
        if (!caretActiveRef.current || !followCaretRef.current) return;
        if (activePointers.current.size >= 2) return;   // a pinch/pan owns the viewport
        const band = caretBandRef.current;
        if (!band) return;
        const v = videoRef.current;
        const surface = surfaceRef.current;
        if (!v || !surface) return;
        // Measured fresh inside the rAF, exactly as applyFollowPan does: after a
        // monitor switch `videoWidth` changes several frames after the host's
        // confirmation, and a stale letterbox mis-SCALES the caret even though
        // fractions cannot mis-place it.
        const pict = pictureBox(v.videoWidth, v.videoHeight, v.offsetWidth, v.offsetHeight);
        if (!pict) return;
        const rect = surface.getBoundingClientRect();
        const next = caretFollowTransform({
            box: { w: rect.width, h: rect.height },
            strip: band,
            view: { pict, videoW: v.videoWidth, videoH: v.videoHeight },
            current: transformRef.current,
            caret: { x: caret.x, y: caret.y, w: caret.w, h: caret.h, src: caret.src },
            force: caretForceRef.current,
            userDrove: userZoomedDuringCaretRef.current,
            minZoom: MIN_ZOOM, maxZoom: MAX_ZOOM,
        });
        if (!next) return;
        caretForceRef.current = false;
        caretSolvedScaleRef.current = next.scale;
        // The updater stays PURE — no ref writes, no sends. React StrictMode
        // invokes it twice on purpose, which is how every move, tap and
        // right-click once shipped twice.
        setTransform(prev =>
            next.scale === prev.scale && next.x === prev.x && next.y === prev.y ? prev : next);
    }, []);

    const scheduleCaretSolve = useCallback(() => {
        if (caretRafRef.current == null) caretRafRef.current = requestAnimationFrame(applyCaretFollow);
    }, [applyCaretFollow]);

    /** Place using where this end last aimed — the answer for every peer that
     *  cannot report a caret. `h: 0` deliberately: the solver owns the assumed
     *  line height, so there is one definition of it. */
    const caretPlaceOnAim = useCallback(() => {
        const aim = lastAimRef.current;
        caretReportRef.current = {
            vis: true, x: aim.x, y: aim.y, w: 0, h: 0,
            src: null, mon: null, surf: null, seq: null, rev: null,
        };
        caretFallbackUsedRef.current = true;
        caretForceRef.current = true;
        scheduleCaretSolve();
    }, [scheduleCaretSolve]);

    // `isMobile` is the FIRST conjunct and that is the whole desktop story:
    // activeMobileMenu is only ever written by MobileToolbar, which renders
    // behind isMobile, so a desktop viewer never asks, never subscribes and never
    // writes a transform. `kbInset.visible` rather than "the overlay is mounted":
    // the panel is deliberately not dismissed by the backdrop and has a "Tap to
    // type" re-raise, so mounted is not the same as an IME being up — a
    // back-gesture dismissal, a hardware keyboard or DeX must all stop the
    // follow.
    //
    // AND ONLY WHILE THERE IS A BAND TO AIM INTO. Where the WebView is resized
    // for the IME (the owner's phone; Android <= 14 generally), the surface
    // itself shrinks to what is visible, and the band is the whole of it: the
    // band effect above measures the window shortened for the keyboard and
    // says so (caretBandFrom, viewportShrunkForIme). Until 2026-12-03 it did
    // not, and caretBandFrom answered null there, so the camera followed the
    // caret only when the keyboard's inset happened to arrive before the
    // re-layout, and stopped at the re-layout ("the keyboard text following
    // is flaky"). Counting the camera active with no band stood down
    // everything that yields to it (the re-clamp on a box change,
    // follow-the-cursor) while the camera itself could do nothing: a zoomed
    // pan, legal for the tall box, pointed past the bottom of the re-laid-out
    // picture and the stage went black when a text field was tapped
    // ("selecting a text field sometimes shows all black"). Those now yield
    // only while the camera has a caret to place (caretReportRef), so the
    // same holds for a camera with a band and nothing to aim at, and for one
    // whose last caret has gone (accept forgets it).
    //
    // TWO STATES, then. `typingViewActive` is the typing bout itself — what
    // the pre-typing view is captured at and given back at the end of, and
    // what a pinch counts against; it does not depend on the band, so a phone
    // whose band is null gets its view back when the keyboard closes (as it
    // always did), and a band that drops out for a moment (a rotation, the
    // keyboard changing height) does not hand the view back mid-typing.
    // `caretFollowActive` is the camera actually driving.
    const typingViewActive = isMobile && followCaret && activeMobileMenu === 'keyboard'
        && kbInset.visible && sessionActiveId !== null;
    const caretFollowActive = typingViewActive && caretBand !== null;
    /** Mirror for the pinch and wheel handlers. */
    const typingViewActiveRef = useRef(false);

    // --- THE CARET CHANNEL, tracked for as long as anything here wants it ---
    //
    // Two consumers, one `track on` to the host: the camera (only while the
    // keyboard panel is up) and the auto-keyboard below (for the whole session,
    // on a phone). Tracking used to be owned by the camera's own effect and
    // switched on with the panel; the auto-keyboard needs the caret's state
    // BEFORE the tap that opens the panel, so the ask moves out here and stays
    // on. A view-only share never asks for the auto-keyboard's sake: it cannot
    // type, so there is nothing to open.
    //
    // `lastCaretRef` is the remote caret's CURRENT state while tracking is on —
    // the agent reports only on change, so the last report is the truth — and
    // null while it is off, so a stale caret from minutes ago can never seed
    // the camera or be mistaken for "what was there before this tap".
    const autoKeyboardWanted = isMobile && autoKeyboard && sessionActiveId !== null
        && session?.viewOnly !== true;
    const wantCaretTracking = autoKeyboardWanted || caretFollowActive;
    const lastCaretRef = useRef<CaretReport | null>(null);
    /** The user's last close of the keyboard (its button, or Android's Back
     *  under the open bar) — the auto-raise's stand-down record
     *  (heldByManualClose), with the caret known then: it holds on that
     *  caret's line. Nothing expires it (only an older host's Chromium caret
     *  is held for 5 s at most: hideMayGoUnheard): dropped when a tap moves
     *  the caret to another line or into a text box another tier measures
     *  (the sink below raises), when the keyboard
     *  comes up (asked for, or for any reason), when a text box takes the
     *  focus (textBoxTookFocus, in the tracking subscription below), on a
     *  surface change (the tracking cleanup below), and, for Back's, when the
     *  app, the window's focus or the screen's orientation turns out to have
     *  gone with it (imeCloseTakenBack, the lifecycle effect below). Declared
     *  before the tracking effect that clears it. */
    const manualKbCloseRef = useRef<ManualClose | null>(null);
    /** The auto-keyboard's report sink; a slot for the same reason as
     *  caretOnAimRef — the subscription below outlives any one render of the
     *  feature and must not be re-created when its closure changes. */
    const autoKeyboardSinkRef = useRef<((r: CaretReport, before: CaretReport | null) => void) | null>(null);
    /** Reports dropped as belonging to a monitor this end is not watching —
     *  counted at the one subscription and read by the diagnostic. */
    const caretMonDropRef = useRef(0);
    // `session?.activeMonitor` IS a dependency, and that is load-bearing: on a
    // monitor switch the agent sends exactly ONE report for the new surface
    // (it clears its dedupe key on the commit) — on the DIRECT channel, while
    // `monitor-active` rides the relay — so that report can land while this end
    // still thinks it is watching the old screen and be dropped by the filter
    // below. The agent then reports only on change, so nothing corrects it:
    // `lastCaretRef` would hold fractions of the wrong surface for as long as
    // the remote caret sits still. Re-running here turns tracking off and on
    // (`caret_last_sent` is reset on the host, which answers with the current
    // state within ~100 ms) and clears what was known.
    const activeMonitorForTracking = session?.activeMonitor ?? null;
    useEffect(() => {
        if (!wantCaretTracking || !sessionActiveId) return;
        setCaretTracking(sessionActiveId, true);
        const unsub = subscribeCaret(sessionActiveId, r => {
            // A frame sampled on a surface this end is not watching would fly
            // the camera to a fraction of the WRONG screen, and would tell the
            // auto-keyboard a caret is somewhere it is not. The data channel is
            // direct while `monitor-active` rides the relay, so this happens in
            // both directions and neither order can be assumed.
            const active = activeMonitorRef.current;
            if (r.mon !== null && active !== null && r.mon !== active) {
                caretMonDropRef.current++;
                return;
            }
            const before = lastCaretRef.current;
            lastCaretRef.current = r;
            // The focus left the text and a text box took it again: the
            // close was about the text box it was made over, and it is over.
            if (manualKbCloseRef.current && textBoxTookFocus(before, r)) manualKbCloseRef.current = null;
            autoKeyboardSinkRef.current?.(r, before);
        });
        return () => {
            unsub();
            setCaretTracking(sessionActiveId, false);
            lastCaretRef.current = null;
            // The close was about a text box on THIS surface; after a monitor
            // switch or a session change nothing says which text box the
            // next caret is in.
            manualKbCloseRef.current = null;
        };
    }, [wantCaretTracking, sessionActiveId, activeMonitorForTracking]);

    // THE TYPING BOUT: the view to give back when it ends, and a clean slate
    // for "the user zoomed while typing". Before the camera's own effect, so
    // the view is captured before the camera's first solve can change it.
    useEffect(() => {
        typingViewActiveRef.current = typingViewActive;
        if (!typingViewActive) return;
        const v = videoRef.current;
        preCaretViewRef.current = {
            transform: transformRef.current,
            activeMonitor: activeMonitorRef.current,
            videoW: v?.videoWidth ?? 0,
            videoH: v?.videoHeight ?? 0,
        };
        userZoomedDuringCaretRef.current = false;
    }, [typingViewActive]);

    useEffect(() => {
        caretActiveRef.current = caretFollowActive;
        if (!caretFollowActive || !sessionActiveId) return;
        caretFallbackUsedRef.current = false;
        caretForceRef.current = true;
        caretSawCaretRef.current = 0;
        caretNowMeasuredRef.current = false;
        caretHostAnsweredRef.current = false;
        caretAimPendingRef.current = false;
        caretSurfRef.current = null;
        caretDropRef.current = { mon: 0, surfChanged: 0 };

        const accept = (r: CaretReport) => {
            caretHostAnsweredRef.current = true;
            // A capture rebuild or a committed SetMonitor bumps `surf`: the
            // fractions mean something different now, so re-place rather than
            // letting the dead zone suppress the move.
            if (r.surf !== null) {
                if (caretSurfRef.current !== null && r.surf !== caretSurfRef.current) {
                    caretDropRef.current.surfChanged++;
                    caretForceRef.current = true;
                }
                caretSurfRef.current = r.surf;
            }
            // ONLY A TEXT BOX'S CARET MOVES THE PICTURE. vis:false — the caret
            // went away (focus moved to a button, or it is on a screen that is
            // not being streamed) — HOLDS the view; never re-solve to nothing,
            // and never say anything on screen. So does every report that is
            // not a measured caret (deviceAutoKeyboard.isMeasuredCaret): a
            // 'field' is the focused element's box, whatever that element is —
            // a button, a list row, a page — and the camera flew to the button
            // a tap had just focused; Chromium's hidden caret (an older agent)
            // sits on the line of a text box that no longer has the focus.
            // No report disarms the pointer fallback by what it says; the host
            // having answered at all does (below).
            //
            // It also forgets the caret it held: the view stays where it is
            // (nothing re-solves until a report is kept here), but a re-layout
            // (the effect on caretBand / videoBox) must not fly back to a text
            // box that no longer has the focus, and follow-the-cursor and the
            // box re-clamp, which stand down only while there is a caret to
            // place, take over again (review of the 2026-12-03 change: typing
            // in an editor, then a click into RuneLite with the keyboard up).
            if (!isMeasuredCaret(r)) {
                caretNowMeasuredRef.current = false;
                // (Only a caret: the pointer stand-in's aim, src null, stays.)
                const held = caretReportRef.current;
                if (held && isMeasuredCaret(held)) caretReportRef.current = null;
                return;
            }
            caretNowMeasuredRef.current = true;
            caretSawCaretRef.current = Date.now();
            if (caretGraceRef.current != null) {
                clearTimeout(caretGraceRef.current);
                caretGraceRef.current = null;
            }
            caretReportRef.current = r;
            scheduleCaretSolve();
        };
        // Its own subscription (the channel fans out), with the same monitor
        // filter as the tracking one: a report from a screen this end is not
        // watching is dropped, and counted, up there.
        const unsub = subscribeCaret(sessionActiveId, r => {
            const active = activeMonitorRef.current;
            if (r.mon !== null && active !== null && r.mon !== active) {
                caretDropRef.current.mon++;
                return;
            }
            accept(r);
        });

        // SEED FROM WHAT IS ALREADY KNOWN. With the channel tracking for the
        // auto-keyboard's sake, opening the panel sends no fresh `track on` and
        // the agent (which reports only on change) may stay silent for as long
        // as the caret sits still — so without this the grace timer below would
        // fall back to the pointer while the agent knew exactly where the caret
        // was. null when tracking was off until this moment: the ACK and the
        // first real report then arrive the old way.
        const known = lastCaretRef.current;
        if (known && (known.mon === null || known.mon === activeMonitorRef.current)) accept(known);

        /** The host answered and reported no caret, and the keyboard covers
         *  none of the picture (a WebView shortened for it): the case where
         *  the pointer stand-in has nothing to show and only takes the view
         *  away (see "ONLY FOR A HOST THAT HAS SAID NOTHING" below). */
        const answeredOverNothing = () => caretHostAnsweredRef.current && imeShrunkRef.current;

        // NOBODY ANSWERED — see CARET_REPORT_GRACE_MS. Disarmed by a
        // measured caret, and, over a shortened WebView, by the host
        // answering at all (below).
        caretGraceRef.current = window.setTimeout(() => {
            caretGraceRef.current = null;
            if (caretSawCaretRef.current !== 0 || answeredOverNothing()) return;
            caretAimPendingRef.current = false;
            caretPlaceOnAim();
        }, CARET_REPORT_GRACE_MS);

        // THE POINTER STANDS IN FOR A CARET THE HOST DOES NOT REPORT — when the
        // user TYPES, never when they tap. A tap is the best guess at where a
        // silent peer's caret went, but the tap may as well have been on a
        // button, and the picture must not zoom or pan for a plain click
        // (2026-11-20: it did for every tap while the keyboard was up, a
        // second after the caret last moved — "silent" was judged by how
        // recently a report had come, and an agent reports only on change, so
        // a caret sitting still in the text box read as a silent peer). And
        // while the latest report IS a measured caret, the caret owns the
        // placement however long it sits still.
        //
        // ONLY FOR A HOST THAT HAS SAID NOTHING, here and in the grace above.
        // A host that answers on the caret channel and reports no caret
        // (vis:false, a focused element's box) looked and found none, and that
        // says nothing of where the text goes: RuneLite, like any Java window
        // without the Access Bridge, never has a caret, and its chat line takes
        // what is typed wherever the mouse last clicked, so the camera zoomed
        // onto the click, or (after the grace) onto the trackpad's pointer,
        // instead of the words (2026-12-03, "the keyboard text following is
        // flaky", the owner typing in RuneLite from the phone). The view stays
        // where the person put it and a pinch moves it; a measured caret, when
        // one comes, moves it as ever. The cost: no stand-in either for a host
        // that answers but cannot see into the window (an elevated one, for a
        // user-flavour agent).
        //
        // AND ONLY WHERE THE KEYBOARD COVERS NONE OF THE PICTURE: a WebView
        // shortened for it (Android 14 and older, the owner's phone), where
        // the whole picture is laid out above the keyboard. Where the keyboard
        // is laid OVER the picture (Android 15 and later, edge to edge) the
        // stand-in's placement, with its clamp that may leave room below the
        // picture, is the only way to lift the bottom rows (RuneLite's chat
        // line) above the keyboard: a pinch and follow-the-cursor use the
        // plain clamp. There it stands in as before (review of the change).
        caretOnAimRef.current = () => { caretAimPendingRef.current = true; };
        caretOnTypeRef.current = () => {
            if (answeredOverNothing()) return;
            if (caretNowMeasuredRef.current || !caretAimPendingRef.current) return;
            caretAimPendingRef.current = false;
            caretPlaceOnAim();
        };

        return () => {
            caretOnAimRef.current = null;
            caretOnTypeRef.current = null;
            unsub();
            if (caretGraceRef.current != null) {
                clearTimeout(caretGraceRef.current);
                caretGraceRef.current = null;
            }
            if (caretRafRef.current != null) {
                cancelAnimationFrame(caretRafRef.current);
                caretRafRef.current = null;
            }
            caretReportRef.current = null;
            caretForceRef.current = false;
        };
    }, [caretFollowActive, sessionActiveId, scheduleCaretSolve, caretPlaceOnAim]);

    // --- OPEN THE KEYBOARD WHEN A TAP LANDS IN A TEXT BOX (mobile) ----------
    //
    // The stage cannot hit-test the remote screen. What it has is the press it
    // just sent (where, when — via pressHookRef in `send`) and the caret
    // reports flowing on the channel above; deviceAutoKeyboard.ts decides, ON A
    // REPORT within the press window: the press put a caret where there was
    // none, or moved it, onto the finger's line. That is the host's word that
    // the tap went into text. A press whose gesture became a drag (pointer
    // movement went out between the down and the up: a drag-select, a window
    // move) or a pinch is forgotten, so neither ever raises. The raise is long
    // after the gesture, so it also bumps `kbRaiseToken` and the panel brings
    // the IME up through the native show.
    //
    // NOTHING IS DECIDED AT THE PRESS any more. The stage used to raise the
    // keyboard at the release of any tap on the line of the caret it knew,
    // within 640 remote px of it, for an empty text box that already had the
    // focus; it raised it just the same for every button on that line, and
    // for every tap along the line of the hidden caret a Chromium window
    // leaves behind (deviceAutoKeyboard.ts, the header). A text box that
    // already has the focus is opened with the keyboard button.
    //
    // ONE RAISE PER PRESS: the press is consumed on a raise, so the caret
    // moving again while the user types (which happens on every keystroke)
    // cannot keep re-raising. The diagnostic keeps the last verdict, because
    // a keyboard that opens when it should not, or does not when it should,
    // is only diagnosable from the phone's "Copy diagnostics".
    const [kbRaiseToken, setKbRaiseToken] = useState(0);
    const pressRef = useRef<Press | null>(null);
    const autoKbDiagRef = useRef<{
        onReport: AutoKeyboardVerdict | null;
        press: Press | null;
        raised: number;
        dropped: number;
        /** Raises held back by the user's close of the keyboard. */
        held: number;
        /** When the user last closed it. */
        closedAt: number;
        /** Falls of the soft keyboard under the open bar NOT taken for Back:
         *  the app, the window's focus or the screen's orientation went with
         *  them (imeFallIsAClose, imeCloseTakenBack). */
        notCloses: number;
    }>({ onReport: null, press: null, raised: 0, dropped: 0, held: 0, closedAt: 0, notCloses: 0 });
    /** The captured surface in desktop px — what the caret fractions are OF
     *  — so the decision's tolerances can be pixels (a line on a 1080-row
     *  screen, not a line's fraction of a stacked composite). From the host's
     *  announced geometry; a host that reported none is assumed 1920x1080. A
     *  ref: the verdicts run inside channel callbacks. */
    const surfaceSizeRef = useRef<SurfaceSize | null>(null);
    useEffect(() => {
        // ONE WINDOW: the caret fractions are of the window the picture
        // shows, whose size the host said.
        surfaceSizeRef.current = !session
            ? null
            : session.activeWindow
                ? { w: session.activeWindow.width, h: session.activeWindow.height }
                : captureSurfaceSize(session.monitors, session.activeMonitor);
    }, [session]);
    useEffect(() => {
        if (!autoKeyboardWanted) {
            pressRef.current = null;
            return;
        }
        const raise = () => {
            pressRef.current = null;
            autoKbDiagRef.current.raised++;
            setActiveMobileMenu('keyboard');
            setKbRaiseToken(t => t + 1);
        };
        pressHookRef.current = aim => {
            const press = { x: aim.x, y: aim.y, at: Date.now() };
            autoKbDiagRef.current.press = press;
            pressRef.current = press;
        };
        pressEndHookRef.current = wasTap => {
            if (wasTap) return;
            // A drag. Not a tap into a field, whatever the caret does next.
            if (pressRef.current) autoKbDiagRef.current.dropped++;
            pressRef.current = null;
        };
        pressCancelHookRef.current = () => {
            if (pressRef.current) autoKbDiagRef.current.dropped++;
            pressRef.current = null;
        };
        autoKeyboardSinkRef.current = (r, before) => {
            const verdict = autoKeyboardVerdict({
                press: pressRef.current, before, report: r, now: Date.now(),
                surface: surfaceSizeRef.current,
            });
            autoKbDiagRef.current.onReport = verdict;
            if (!verdict.raise) return;
            // THE USER'S CLOSE OUTRANKS THE TAP on the line it was closed
            // over: a caret the tap moved along it is the interaction the
            // close was FOR (read what it covered, tap along it again). A
            // caret moved to another line, or to one another tier measures
            // (another program's text box on that row), goes through and ends
            // the close: a tap straight into another text box looks just like
            // that. The press is spent either way.
            if (heldByManualClose({
                close: manualKbCloseRef.current, verdict, before, report: r, now: Date.now(),
                surface: surfaceSizeRef.current,
            })) {
                autoKbDiagRef.current.held++;
                pressRef.current = null;
                return;
            }
            manualKbCloseRef.current = null;
            raise();
        };
        return () => {
            pressHookRef.current = null;
            pressEndHookRef.current = null;
            pressCancelHookRef.current = null;
            autoKeyboardSinkRef.current = null;
            pressRef.current = null;
        };
    }, [autoKeyboardWanted]);

    // ANDROID'S BACK IS A CLOSE TOO. The back gesture takes the soft keyboard
    // down and leaves the bar up, and the next tap that moved a caret brought
    // it straight back (the raise re-shows the IME under a mounted bar). So a
    // MEASURED fall of the IME under the open bar is recorded like the
    // button's close; the 'assumed' tier never flips, and a bar that closed
    // with it was recorded by the button. The keyboard coming UP, for any
    // reason (the button, "Tap to type", a raise), ends any close: only the
    // transitions count, so a tier pinned at visible:true clears nothing.
    //
    // BUT ONLY BACK. Those tiers say that the IME went down, never why, and it
    // goes down for more than Back: the app sent to the background (another
    // app, a password manager), the screen locking, the phone turning, a
    // system dialog or the shade taking the window's focus. Recorded as the
    // person's close, each held every tap into the text after they came back,
    // and nothing brings the IME back on the way back. So a fall with the
    // page hidden, or within IME_FALL_LIFECYCLE_MS after one of those, is no
    // close, and one of them shortly after a fall takes its close back
    // (imeFallIsAClose, imeCloseTakenBack; the order the two arrive in is not
    // Android's to promise). `kbLifecycleAtRef` is when the last one came.
    const kbLifecycleAtRef = useRef<number | null>(null);
    useEffect(() => {
        if (!isMobile) return;
        let width = window.innerWidth;
        const note = () => {
            const now = Date.now();
            kbLifecycleAtRef.current = now;
            if (imeCloseTakenBack(manualKbCloseRef.current, now)) {
                manualKbCloseRef.current = null;
                autoKbDiagRef.current.notCloses++;
            }
        };
        // The window's own focus, not an element's (those do not bubble, but
        // say so rather than lean on it): an event AT this listener's target.
        const onWindowFocus = (e: Event) => { if (e.eventPhase === Event.AT_TARGET) note(); };
        // The soft keyboard changes only the HEIGHT (Android 14 and older
        // resize the WebView for it, Back included); a new width is a
        // rotation, a fold or a split screen.
        const onResize = () => {
            if (window.innerWidth === width) return;
            width = window.innerWidth;
            note();
        };
        const orientation: ScreenOrientation | undefined = typeof screen !== 'undefined' ? screen.orientation : undefined;
        document.addEventListener('visibilitychange', note);
        window.addEventListener('pagehide', note);
        window.addEventListener('pageshow', note);
        window.addEventListener('blur', onWindowFocus);
        window.addEventListener('focus', onWindowFocus);
        window.addEventListener('orientationchange', note);
        window.addEventListener('resize', onResize);
        orientation?.addEventListener?.('change', note);
        return () => {
            document.removeEventListener('visibilitychange', note);
            window.removeEventListener('pagehide', note);
            window.removeEventListener('pageshow', note);
            window.removeEventListener('blur', onWindowFocus);
            window.removeEventListener('focus', onWindowFocus);
            window.removeEventListener('orientationchange', note);
            window.removeEventListener('resize', onResize);
            orientation?.removeEventListener?.('change', note);
        };
    }, [isMobile]);
    const kbWasVisibleRef = useRef(kbInset.visible);
    useEffect(() => {
        const was = kbWasVisibleRef.current;
        kbWasVisibleRef.current = kbInset.visible;
        if (was === kbInset.visible) return;
        if (kbInset.visible) {
            manualKbCloseRef.current = null;
            return;
        }
        if (activeMobileMenu !== 'keyboard') return;
        if (kbInset.source !== 'native' && kbInset.source !== 'visual-viewport') return;
        const now = Date.now();
        if (!imeFallIsAClose({
            now, hidden: document.visibilityState === 'hidden', lifecycleAt: kbLifecycleAtRef.current,
        })) {
            autoKbDiagRef.current.notCloses++;
            return;
        }
        manualKbCloseRef.current = { at: now, caret: lastCaretRef.current, by: 'ime' };
        autoKbDiagRef.current.closedAt = now;
    }, [kbInset.visible, kbInset.source, activeMobileMenu]);

    /** The toolbar's keyboard button. Three states, not a toggle's two:
     *  closed → open; open with the IME MEASURABLY down (the back gesture
     *  dismissed it — the native tier reports the flip) → re-raise, because
     *  the tap means "give me the keyboard", and making it "close the bar"
     *  cost a second tap to type again every time; open otherwise → close,
     *  recording the close so the auto-raise stands down (heldByManualClose).
     *  "Measurably" excludes the `assumed` tier, which pins visible:true on
     *  exactly the builds that cannot see a dismissal — there the button
     *  stays a plain toggle rather than becoming a bar nothing can close.
     *
     *  ONE re-raise attempt per dismissal, then the next tap closes: a
     *  hardware keyboard or DeX pins the NATIVE tier at visible:false too
     *  (showSoftInput does nothing there), and an unconditional re-raise
     *  would make this the other bar nothing can close. The attempt flag
     *  clears whenever the IME actually comes up. */
    const kbButtonTriedRaiseRef = useRef(false);
    useEffect(() => {
        if (kbInset.visible) kbButtonTriedRaiseRef.current = false;
    }, [kbInset.visible]);
    const onKeyboardButton = useCallback(() => {
        if (activeMobileMenu !== 'keyboard') {
            manualKbCloseRef.current = null;
            kbButtonTriedRaiseRef.current = false;
            setActiveMobileMenu('keyboard');
            return;
        }
        const imeMeasurablyDown = !kbInset.visible
            && (kbInset.source === 'native' || kbInset.source === 'visual-viewport');
        if (imeMeasurablyDown && !kbButtonTriedRaiseRef.current) {
            kbButtonTriedRaiseRef.current = true;
            manualKbCloseRef.current = null;
            setKbRaiseToken(t => t + 1);
            return;
        }
        kbButtonTriedRaiseRef.current = false;
        manualKbCloseRef.current = { at: Date.now(), caret: lastCaretRef.current, by: 'button' };
        autoKbDiagRef.current.closedAt = manualKbCloseRef.current.at;
        setActiveMobileMenu(null);
    }, [activeMobileMenu, kbInset]);

    // A resolution or monitor change (<video> 'resize' → videoBox), a fold of the
    // key bar, the keyboard growing for a language switch, or a rotation: the band
    // and the picture are both different, so the caret's fractions must be
    // re-placed from scratch rather than dead-zoned away.
    useEffect(() => {
        if (!caretFollowActive) return;
        caretForceRef.current = true;
        if (caretReportRef.current) scheduleCaretSolve();
    }, [caretFollowActive, videoBox, caretBand, scheduleCaretSolve]);

    // THE WAY BACK. The relaxed clamp left blank space below the picture on
    // purpose; that is right while a keyboard covers the bottom of the screen and
    // wrong the instant it does not. There is no reset-zoom control anywhere in
    // this stage, so a feature that zooms 4x and then abandons the user at that
    // zoom is a support ticket — the pre-typing view is given back, unless they
    // pinched during typing (their zoom wins, re-clamped normally) or the captured
    // surface changed underneath (the remembered pan means nothing then, so fit).
    //
    // CLAMPED AGAINST THE RIGHT BOX. When this runs because the keyboard PANEL
    // closed, the surface still carries the key bar's reserved margin — the
    // overlay's cleanup hands in its 0 in this same commit, and the box grows
    // on the next render. A clamp against the shrunk box would pull a
    // perfectly legal pre-typing pan inwards, and the view would land short of
    // where it was. So in that case the restore is applied UNCLAMPED — it was
    // legal in the box it was captured in, which is the box about to return —
    // and the box-change re-clamp above (on videoBox) is what bounds it,
    // against the final geometry. When the panel STAYS (the IME went down, the
    // toggle went off) the box does not change and the clamp runs here.
    const activeMobileMenuRef = useRef(activeMobileMenu);
    useEffect(() => { activeMobileMenuRef.current = activeMobileMenu; }, [activeMobileMenu]);
    // Keyed on the typing BOUT, not on the camera: a phone whose camera never
    // drives (no band) still gets its view back, and a camera that drops out
    // for a moment mid-typing does not hand it back early (the effect after
    // this one bounds the view then instead).
    useEffect(() => {
        if (typingViewActive) {
            caretWasActiveRef.current = true;
            return;
        }
        if (!caretWasActiveRef.current) return;
        caretWasActiveRef.current = false;
        const v = videoRef.current;
        const surface = surfaceRef.current;
        const pre = preCaretViewRef.current;
        preCaretViewRef.current = null;
        caretSolvedScaleRef.current = null;
        if (!v || !surface) return;
        const rect = surface.getBoundingClientRect();
        const zoomed = userZoomedDuringCaretRef.current;
        const boxWillChange = activeMobileMenuRef.current !== 'keyboard';
        // "The surface changed" means the remembered pan points at different
        // content, or into a differently-shaped picture. Compared by ASPECT,
        // cross-multiplied so it is integer-exact, NOT by videoWidth: WebRTC
        // downscales the stream under bandwidth pressure, which changes
        // videoWidth while `pictureBox` (and therefore every coordinate the
        // remembered transform is expressed in) stays identical. Comparing the
        // raw dimensions would throw the user's view away for a bitrate dip.
        const surfaceChanged = !pre
            || pre.activeMonitor !== activeMonitorRef.current
            || pre.videoW * v.videoHeight !== pre.videoH * v.videoWidth;
        const restore = !zoomed && pre && !surfaceChanged ? pre.transform : null;
        // No eslint-disable here on purpose: set-state-in-effect does not fire on
        // this one (it is reached only through the early returns above, once per
        // keyboard close), and a directive that silences nothing is decoration
        // eslint reports as unused.
        setTransform(prev => {
            if (restore) {
                const c = boxWillChange
                    ? { x: restore.x, y: restore.y }
                    : clampPan(v, rect, restore.scale, restore.x, restore.y);
                const next = { scale: restore.scale, x: c.x, y: c.y };
                return next.scale === prev.scale && next.x === prev.x && next.y === prev.y ? prev : next;
            }
            if (zoomed) {
                // Only the relaxed clamp has to go; the scale they chose stays.
                // Against the box about to return, when it is: the re-clamp on
                // the resize does it then.
                if (boxWillChange) return prev;
                const c = clampPan(v, rect, prev.scale, prev.x, prev.y);
                return c.x === prev.x && c.y === prev.y ? prev : { ...prev, x: c.x, y: c.y };
            }
            return prev.scale === 1 && prev.x === 0 && prev.y === 0 ? prev : { scale: 1, x: 0, y: 0 };
        });
    }, [typingViewActive]);

    // THE CAMERA STOPPED, THE TYPING DID NOT (the band dropped out: a
    // rotation, the keyboard changing height). The camera's relaxed clamp
    // leaves blank below the picture on purpose, and nothing else owns the
    // view now — bound it like any other. When the bout itself ended, the
    // restore above has the view and this stands aside.
    const cameraWasActiveRef = useRef(false);
    useEffect(() => {
        if (caretFollowActive) {
            cameraWasActiveRef.current = true;
            return;
        }
        if (!cameraWasActiveRef.current) return;
        cameraWasActiveRef.current = false;
        if (!typingViewActive) return;
        const v = videoRef.current;
        const surface = surfaceRef.current;
        if (!v || !surface) return;
        const rect = surface.getBoundingClientRect();
        setTransform(prev => {
            const c = clampPan(v, rect, prev.scale, prev.x, prev.y);
            return c.x === prev.x && c.y === prev.y ? prev : { ...prev, x: c.x, y: c.y };
        });
    }, [caretFollowActive, typingViewActive]);

    // A pending frame must not outlive the stage — it would run against an
    // unmounted surface, and React would warn about the setState.
    useEffect(() => () => {
        if (caretRafRef.current != null) {
            cancelAnimationFrame(caretRafRef.current);
            caretRafRef.current = null;
        }
    }, []);

    // The diagnostic's caret half. Refs so the reader is cheap and never stale;
    // the mirror below is the only part that needs a render to update.
    const caretDiagStateRef = useRef<{
        active: boolean;
        source: KeyboardInset['source'];
        strip: { top: number; bottom: number } | null;
        keyBarH: number;
    }>({ active: false, source: 'none', strip: null, keyBarH: 0 });
    useEffect(() => {
        caretDiagStateRef.current = {
            active: caretFollowActive, source: kbInset.source, strip: caretBand, keyBarH,
        };
    }, [caretFollowActive, kbInset.source, caretBand, keyBarH]);
    useEffect(() => {
        caretDiag.read = () => ({
            active: caretDiagStateRef.current.active,
            imeSource: caretDiagStateRef.current.source,
            strip: caretDiagStateRef.current.strip,
            keyBarH: caretDiagStateRef.current.keyBarH,
            lastFrame: caretReportRef.current,
            solvedScale: caretSolvedScaleRef.current,
            fallbackUsed: caretFallbackUsedRef.current,
            userDrove: userZoomedDuringCaretRef.current,
            dropped: { ...caretDropRef.current, trackingMon: caretMonDropRef.current },
            // The auto-keyboard's half: what the channel last said while
            // tracking, the last press, and what was decided about each.
            known: lastCaretRef.current,
            autoKeyboard: { ...autoKbDiagRef.current },
        });
        return () => { caretDiag.read = () => ({ active: false }); };
    }, []);

    // Centre the pointer for each new session rather than inheriting where the
    // last one left it — and reset the zoom with it. The transform used to
    // survive into the next session, which mattered little at 5x but with a
    // 40x ceiling would open the next session on a blur of nothing.
    useEffect(() => {
        if (sessionActiveId) {
            gestures.reset(0.5, 0.5);
            // eslint-disable-next-line react-hooks/set-state-in-effect -- one-shot reset keyed on the session id, not a render-cascading mirror of props
            setTransform({ scale: 1, x: 0, y: 0 });
        }
    }, [sessionActiveId, gestures]);

    // ONE WINDOW: a window chosen, another one, or the whole screen again is
    // another picture of another shape, so it opens at Fit with the pointer
    // centred, as a new session does — a 3x zoom on a screen carried onto a
    // window showed some corner of it.
    const shownWindowKey = session?.activeWindow ? `${session.activeWindow.hwnd}:${session.activeWindow.pid}` : null;
    const shownWindowSeenRef = useRef<{ id: string | null; key: string | null } | null>(null);
    useEffect(() => {
        const seen = shownWindowSeenRef.current;
        shownWindowSeenRef.current = { id: sessionActiveId, key: shownWindowKey };
        // The first look at a session is the session reset's (above).
        if (!seen || seen.id !== sessionActiveId || seen.key === shownWindowKey) return;
        gestures.reset(0.5, 0.5);
        // eslint-disable-next-line react-hooks/set-state-in-effect -- one-shot reset keyed on the window shown, not a render-cascading mirror of props
        setTransform({ scale: 1, x: 0, y: 0 });
    }, [sessionActiveId, shownWindowKey, gestures]);

    // ABOVE the `if (!session) return null` below, and it must stay there: a
    // hook after an early return is called conditionally, which is React error
    // #310 and takes the whole app down via the root ErrorBoundary. That exact
    // mistake shipped in v0.7.7 and only `npm run lint` caught it -- tsc,
    // vitest and `npm run build` all passed it. The effect handles the no-session
    // case internally instead.
    //
    // Poll while a session is live. Forwarding starts and stops DURING a session
    // as clients connect and disconnect, so a one-shot read at session start
    // would show a stale count — and a stale zero is the worst kind, since it
    // reads as "nothing is being forwarded" when something is.
    const sessionId = session?.id ?? null;

    // Quality changes are fire-and-ack over the device session: session.ts
    // raises 'stream-quality-failed' when the host rejects one or the 5s apply
    // timer lapses. This is the surface that owns the quality <select>, so the
    // failure belongs here too — a transient note next to the control, not a
    // toast on some other view.
    const [qualityError, setQualityError] = useState<string | null>(null);
    /** Outcome of the last "Send clipboard", or null. The call reports its own
     *  failure as a string instead of throwing, so it must be displayed —
     *  swallowing it looks like the paste failed on the far side. */
    const [clipboardNote, setClipboardNote] = useState<string | null>(null);
    const [clipboardBusy, setClipboardBusy] = useState(false);
    /** "Copy diagnostics" is measuring or copying: its note stays up. */
    const [diagBusy, setDiagBusy] = useState(false);
    // A note is a moment's feedback, not a fixture. Nothing cleared it before,
    // so after the first More-menu tap the mobile banner stayed up for the
    // rest of the session — over the remote screen. Same lifetime as the
    // quality note; the timer restarts on every new note. Not while Copy
    // diagnostics is still working: the lifetime took its "Measuring…" away
    // at 6 s whatever happened next, so a step that never answered left a
    // button that looked as if it had done nothing at all.
    useEffect(() => {
        if (!clipboardNote || diagBusy) return;
        const t = setTimeout(() => setClipboardNote(null), NOTE_LIFETIME_MS);
        return () => clearTimeout(t);
    }, [clipboardNote, diagBusy]);

    // THE HOP ARROWS STEP OUT FROM UNDER THE FLOATING CONTROLS (touch layout).
    // The mouse pad's clusters and the pinned keys are fixed to the WINDOW,
    // above the picture, and dragged anywhere; in landscape their default
    // places cover the middle of both side edges, exactly where an arrow sits,
    // so it was invisible and a tap on its spot pressed the pad instead. The
    // collapsed toolbar's toggle can cover one too, and the paused banner
    // would lose its words to one. Each arrow slides along its edge to the
    // nearest free spot (deviceStageHopPlace.ts; HOP_ARROW_OBSTACLES says
    // what counts).
    // NOT the feedback line (.device-stage-mobile-error) nor the older-agent
    // band: both let a tap through to the arrow (the line paints over it, the
    // band under it) and come and go without the user. An arrow that slid
    // aside for a 6 s note and snapped back as it expired moved out from
    // under the finger aimed at it, and that tap clicked the picture.
    // Measured when the arrows' directions or those controls change, when the
    // picture's box or the bars around it change, once more a frame later (a
    // cluster re-clamps itself after a change, and that commit lands after
    // this measurement), on a resize, and after every lift of a finger (a
    // cluster is moved by a drag, which ends in one). Not on every pan frame: where an
    // arrow sits depends on nothing a pan changes. Read back from the button
    // itself, less the shift it carries (data-hop-shift), so the stylesheet
    // stays the one place that says where an arrow's centred spot is.
    const [hopShift, setHopShift] = useState<Partial<Record<HopDir, number>>>({});
    const placeHopArrows = useCallback(() => {
        const surface = surfaceRef.current;
        if (!surface) return;
        const bounds = surface.getBoundingClientRect();
        const obstacles: PlaceRect[] = [...document.querySelectorAll(HOP_ARROW_OBSTACLES)]
            .map(el => el.getBoundingClientRect())
            .filter(r => r.width > 0 && r.height > 0);
        const next: Partial<Record<HopDir, number>> = {};
        for (const btn of surface.querySelectorAll<HTMLElement>('.device-stage-hop-compact')) {
            const dir = btn.dataset.hopDir as HopDir | undefined;
            if (!dir) continue;
            const applied = Number(btn.dataset.hopShift) || 0;
            const r = btn.getBoundingClientRect();
            const sideways = dir === 'left' || dir === 'right';
            const home: PlaceRect = sideways
                ? { left: r.left, right: r.right, top: r.top - applied, bottom: r.bottom - applied }
                : { left: r.left - applied, right: r.right - applied, top: r.top, bottom: r.bottom };
            const shift = Math.round(hopChipShift(dir, home, bounds, obstacles));
            if (shift) next[dir] = shift;
            // A placed arrow is in the way of the next one.
            obstacles.push(sideways
                ? { ...home, top: home.top + shift, bottom: home.bottom + shift }
                : { ...home, left: home.left + shift, right: home.right + shift });
        }
        setHopShift(prev => {
            const keys = new Set([...Object.keys(prev), ...Object.keys(next)]) as Set<HopDir>;
            for (const k of keys) if (prev[k] !== next[k]) return next;
            return prev;
        });
    }, []);
    const hopArrowDirs = isMobile ? edgeHops.map(h => h.dir).join(' ') : '';
    const hopArrowsShown = hopArrowDirs !== '';
    useLayoutEffect(() => {
        if (!hopArrowsShown) return;
        // eslint-disable-next-line react-hooks/set-state-in-effect -- a MEASUREMENT of laid-out controls (the "synchronise with an external system" case), before paint so no frame shows an arrow under a cluster; placeHopArrows keeps the old state when nothing moved, so it settles in one pass
        placeHopArrows();
        const raf = requestAnimationFrame(placeHopArrows);
        return () => cancelAnimationFrame(raf);
    }, [hopArrowsShown, hopArrowDirs, placeHopArrows, controlEnabled, isMouseMode, showVirtualMouse, showPins, pins, videoBox, keyBarH, toolbarH]);
    useEffect(() => {
        if (!hopArrowsShown) return;
        let raf: number | null = null;
        const later = () => {
            if (raf !== null) cancelAnimationFrame(raf);
            raf = requestAnimationFrame(() => { raf = null; placeHopArrows(); });
        };
        window.addEventListener('resize', later);
        window.addEventListener('pointerup', later, true);
        window.addEventListener('pointercancel', later, true);
        return () => {
            if (raf !== null) cancelAnimationFrame(raf);
            window.removeEventListener('resize', later);
            window.removeEventListener('pointerup', later, true);
            window.removeEventListener('pointercancel', later, true);
        };
    }, [hopArrowsShown, placeHopArrows]);

    /** The Ctrl+Alt+Del pin: the More menu's frame and the same honest note.
     *  Declared below the note state it writes (see copyDiagnostics). */
    const pinSas = useCallback(() => {
        if (!session || !controlEnabled || session.viewOnly) return;
        if (!sendInput(session.id, { t: 'sas' })) setClipboardNote('Not connected — Ctrl+Alt+Del was not sent');
        else setClipboardNote('Ctrl+Alt+Del sent');
    }, [session, controlEnabled]);

    // KEYS IN THE NOTIFICATION (shadeKeys.ts). The page decides what the
    // notification offers: the pins marked for it, and only while input can
    // really land — a live session, not a view-only share, control not paused.
    // The status line says what the last press did, so a press from the shade
    // is never a button that looks as if it did nothing.
    // Keyed by the session it is about, so a new session starts with no
    // "Last sent" from the previous one without an effect to clear it.
    // `n` counts presses: the notification is told again after EVERY press,
    // even one whose words match the last ("Last sent: F5" twice), because the
    // native side may have written its own line in between (a press refused
    // on a locked phone) that only the next push replaces.
    const [shadeNote, setShadeNote] = useState<{ sid: string; text: string; n: number } | null>(null);
    const shadeStatus = shadeNote && shadeNote.sid === sessionActiveId ? shadeNote.text : null;
    const shadePresses = shadeNote?.n ?? 0;
    // A session still connecting (or waiting for the other side's consent)
    // has nowhere for a key to go: no buttons until it is active.
    const shadeLive = session !== null && session.phase === 'active';
    const shadeCanInput = session !== null && !session.viewOnly;
    useEffect(() => {
        const keys = shadeButtons(pins, { live: shadeLive, canInput: shadeCanInput, controlEnabled });
        setShadeKeys(keys, keys.length > 0 ? shadeStatus : null, shadePresses);
    }, [pins, shadeLive, shadeCanInput, controlEnabled, shadeStatus, shadePresses]);
    // Back in the foreground: post the notification's keys afresh, in case the
    // person swiped it away (Android 14+ lets them) — it returns with them.
    useEffect(() => {
        const onVisible = () => { if (!document.hidden) repushShadeKeys(); };
        document.addEventListener('visibilitychange', onVisible);
        return () => document.removeEventListener('visibilitychange', onVisible);
    }, []);
    /** What a press from the notification needs, read when it arrives. */
    const shadePressRef = useRef<(id: string) => void>(() => { /* no stage yet */ });
    useEffect(() => {
        shadePressRef.current = (id: string) => {
            const d = decideShadePress(pins, id, { live: shadeLive, canInput: shadeCanInput, controlEnabled });
            // A button from a moment ago (unpinned, paused, the session gone)
            // sends nothing and says nothing: the buttons are already coming
            // off, and a "paused" line would only be seen after Resume, when
            // it was no longer true.
            if (!d.send) return;
            const sid = sessionIdRef.current;
            let queued = sid !== null;
            // A complete tap, every frame through the transport in order:
            // nothing is held afterwards, so a phone that goes back to sleep
            // strands no key on the computer.
            if (!sid) return;
            for (const frame of d.frames) queued = sendInput(sid, frame) && queued;
            setShadeNote(prev => ({ sid, text: queued ? `Last sent: ${d.label}` : `Not sent: not connected (${d.label})`, n: (prev?.n ?? 0) + 1 }));
        };
    }, [pins, shadeLive, shadeCanInput, controlEnabled]);
    useEffect(() => onShadeKeyPress(id => shadePressRef.current(id)), []);

    /**
     * The stage's own numbers, onto the clipboard.
     *
     * `__pucaDeviceDiag()` answers "why does this feel behind" — but a
     * SIGNED RELEASE APK has WebView debugging disabled, so chrome://inspect
     * cannot see this app and there is no console to type it into. Latency is
     * invisible after the fact, so the reading has to be takeable, by the
     * person holding the phone, at the moment it feels wrong. Mirrors the
     * Settings "Test notification" button: the diagnostic a user can actually
     * reach is the only one that ever gets used.
     *
     * Declared HERE, below the note state it writes — a useCallback above it
     * captures a binding that does not exist yet, which eslint's immutability
     * rule catches and a reader should not have to reason about.
     */
    const diagRunningRef = useRef(false);
    const copyDiagnostics = useCallback(async () => {
        // One at a time: a second press while the first is measuring would
        // only race it to the clipboard.
        if (diagRunningRef.current) return;
        diagRunningRef.current = true;
        setDiagBusy(true);
        // MEASURED WHILE DRIVING, not at the moment of the tap: reaching
        // this button means letting go, and a still desktop stops producing
        // frames on purpose — so a one-shot reading reports the pause rather
        // than the problem. Close the menu and keep using it.
        setClipboardNote(`Measuring for ${DIAG_WINDOW_MS / 1000}s — close this and keep using it…`);
        const note = await measureAndCopyDiagnostics();
        diagRunningRef.current = false;
        setDiagBusy(false);
        setClipboardNote(note);
    }, []);
    /** The one-shot clipboard send (puts this computer's clipboard on the
     *  other one, to paste there). */
    const sendClipboardNow = useCallback(() => {
        const id = sessionIdRef.current;
        if (!id) return;
        setClipboardBusy(true);
        setClipboardNote(null);
        void sendClipboard(id)
            .then(err => setClipboardNote(err ?? 'Clipboard sent'))
            .catch(() => setClipboardNote('Could not send the clipboard'))
            .finally(() => setClipboardBusy(false));
    }, []);

    /** TYPE text on the remote machine (typeText.ts), through `send` — the
     *  pause gate applies, as it does to every key. */
    const typeOnRemote = useCallback((text: string) => {
        // Said, not assumed: `send` drops everything while control is paused,
        // and "Typed 40 characters" over a pause would be a note that lies.
        if (!controlEnabled) {
            setClipboardNote('Control is paused — nothing was typed');
            return;
        }
        // What actually goes, not what was pasted: characters a text frame
        // may not carry are left out (typeText.ts), and the note says so.
        const plan = typeTextPlan(text);
        for (const ev of plan.events) send(ev);
        if (plan.events.length || plan.dropped) {
            setClipboardNote(`Typed ${plan.typed} character${plan.typed === 1 ? '' : 's'}`
                + (plan.dropped ? `; ${plan.dropped} that cannot be typed ${plan.dropped === 1 ? 'was' : 'were'} left out` : ''));
        }
    }, [send, controlEnabled]);

    /** "Type this computer's clipboard": shown in the Type text box first, so
     *  what is about to be typed over there is seen before it goes — a
     *  clipboard can hold a password, or far more than was meant. */
    const typeClipboard = useCallback(async () => {
        const r = await readLocalClipboardDetailed();
        if (!r.ok) {
            setClipboardNote(r.why === 'unsupported'
                ? 'This app cannot read the clipboard'
                : 'Could not read this computer’s clipboard');
            return;
        }
        if (!r.text) {
            setClipboardNote('The clipboard is empty');
            return;
        }
        setTypeText(r.text.length > MAX_TYPED_CHARS * 2 ? r.text.slice(0, MAX_TYPED_CHARS * 2) : r.text);
    }, []);

    const setInstantPointerRemembered = useCallback((on: boolean) => {
        setInstantPointer(on);
        try { localStorage.setItem(INSTANT_POINTER_KEY, on ? 'on' : 'off'); } catch { /* this session only */ }
    }, []);
    const toggleShowStats = useCallback(() => {
        setShowStats(on => {
            try { localStorage.setItem(SHOW_STATS_KEY, on ? 'off' : 'on'); } catch { /* this session only */ }
            return !on;
        });
    }, []);
    /** The desktop bar's live numbers: polled only on a desktop stage. */
    const liveStats = useDeviceLiveStats(isMobile ? null : sessionActiveId, !isMobile);
    // (The latency probe is read further up, where the shape wait needs it.)

    // "<PC> RUNS AN OLDER PÚCA" — one line on the stage, from what that
    // computer did (olderHost.ts): no pointer shape while it held the pointer
    // and could have said one (both stages), and no latency probe answered.
    // Put away per computer for the rest of this run: it stays true until
    // that computer is updated, and the top of the picture is where the
    // remote's title bars are.
    const [olderHostDismissed, setOlderHostDismissed] = useState<ReadonlySet<string>>(() => new Set());
    const olderHostLine = session
        ? olderHostMessage(session.peerName, {
            noShapes: gaveUpOnShapes,
            shapeReported,
            probeAnswered,
        })
        : null;
    const olderHostShown = olderHostLine !== null && !!session && !olderHostDismissed.has(session.peerDevice);
    // ONE WINDOW: why the picture went back to the whole screen (or why a
    // choice was refused), else that another program is in front of the
    // window shown, so keys go there. Said by the host, never guessed.
    const windowLine = !session
        ? null
        : session.windowNotice ?? (session.activeWindow && !session.windowFront && controlEnabled && !session.viewOnly
            ? `Another program is in front of “${session.activeWindow.title}” on ${session.peerName?.trim() || 'that computer'}, so your keys go to it. Click into the window to bring it forward.`
            : null);
    const windowNotice = session?.windowNotice ?? null;
    const sessionIdForNotice = session?.id ?? null;
    useEffect(() => {
        if (!windowNotice || !sessionIdForNotice) return;
        const t = setTimeout(() => dismissWindowNotice(sessionIdForNotice), 10_000);
        return () => clearTimeout(t);
    }, [windowNotice, sessionIdForNotice]);
    const dismissOlderHost = useCallback((peerDevice: string) => {
        setOlderHostDismissed(prev => new Set(prev).add(peerDevice));
    }, []);

    // ZOOM FROM THE BAR, about the middle of the picture (Ctrl+wheel zooms
    // at the pointer). The same floor, ceiling and pan clamp as the wheel.
    const zoomBy = useCallback((op: 'in' | 'out' | 'reset') => {
        const surface = surfaceRef.current;
        const rect = surface ? surface.getBoundingClientRect() : null;
        setTransform(t => {
            if (op === 'reset') return { scale: 1, x: 0, y: 0 };
            const newScale = Math.max(MIN_ZOOM, Math.min(MAX_ZOOM, op === 'in' ? t.scale * 1.25 : t.scale / 1.25));
            if (newScale === 1 || !rect) return { scale: newScale, x: 0, y: 0 };
            const ratio = newScale / t.scale;
            const fx = rect.width / 2;
            const fy = rect.height / 2;
            const c = clampPan(videoRef.current, rect, newScale, fx - (fx - t.x) * ratio, fy - (fy - t.y) * ratio);
            return { scale: newScale, x: c.x, y: c.y };
        });
    }, []);

    // FULLSCREEN (stageFullscreen.ts): the window over the taskbar in the
    // desktop app, the element (with the keyboard lock) everywhere it is
    // granted. Mirrored for the key listener and the teardown.
    const fullscreenRef = useRef(false);
    useEffect(() => { fullscreenRef.current = fullscreen; }, [fullscreen]);
    const toggleFullscreen = useCallback(() => {
        if (fullscreenRef.current) {
            fullscreenRef.current = false;
            setFullscreen(false);
            void leaveStageFullscreen();
            return;
        }
        const el = stageRootRef.current;
        if (!el) return;
        void enterStageFullscreen(el).then(ok => {
            fullscreenRef.current = ok;
            setFullscreen(ok);
        });
    }, []);
    // Left from outside — a long Esc, the browser's own exit — the window
    // layer follows, so the two never disagree.
    useEffect(() => onFullscreenChange(() => {
        if (stageElementFullscreen() || !fullscreenRef.current) return;
        fullscreenRef.current = false;
        setFullscreen(false);
        void leaveStageFullscreen();
    }), []);
    /** Back to the app with the session kept (the phone's Chat button, the
     *  desktop's "Back to Púca"). From here the keyboard is the app's again —
     *  the key listener forwards nothing while minimised — so LET GO FIRST,
     *  the pause rule: a key or button held at this moment is released over
     *  there now, a captured mouse is let go, and fullscreen ends (a
     *  fullscreen window showing the chat is no use). */
    const minimizeStage = useCallback(() => {
        if (sessionActiveId === null) return;
        releaseAllRef.current();
        if (document.pointerLockElement) document.exitPointerLock();
        if (fullscreenRef.current) {
            fullscreenRef.current = false;
            setFullscreen(false);
            void leaveStageFullscreen();
        }
        setPutAway(prev => new Set(prev).add(sessionActiveId));
    }, [sessionActiveId]);
    /** The way back: this session out of `putAway`, the stage drawn again. */
    const returnToStage = useCallback(() => {
        if (sessionActiveId === null) return;
        setPutAway(prev => {
            if (!prev.has(sessionActiveId)) return prev;
            const next = new Set(prev);
            next.delete(sessionActiveId);
            return next;
        });
    }, [sessionActiveId]);
    // A session that ends, or a stage that goes away, leaves fullscreen: the
    // app must not be left covering the screen with nothing to leave it by.
    useEffect(() => () => {
        if (!fullscreenRef.current) return;
        fullscreenRef.current = false;
        setFullscreen(false);
        void leaveStageFullscreen();
    }, [sessionActiveId]);

    // Confirmed quality (set from the host's ack) and whether a change is in
    // flight. Reading the store here is what makes the <select> reflect the
    // stream instead of the last click.
    const confirmedQuality = useStreamStore(st => (sessionId ? st.qualities[sessionId] : undefined));
    const qualityPending = useStreamStore(st => (sessionId ? !!st.pendingQualities[sessionId] : false));
    const pendingQuality = useStreamStore(st => (sessionId ? st.pendingQualities[sessionId] : undefined));
    const shown = pendingQuality ?? confirmedQuality;
    const qualityValue = shown ? `${shown.bitrate},${shown.fps}` : '6000,30';

    // 60 FPS ON YOUR OWN NETWORK. A session starts at 30 fps / 6 Mbps, which
    // suits a link across the internet; across a room it only costs time: a
    // change waits for the next frame to be captured, and the stream has
    // bandwidth to spare. Once the picture comes over the local network ITSELF
    // (`lan`: both ends of the selected pair host candidates, the far one on a
    // private address — the stats' 'direct' only means "not relayed", which
    // includes a path punched across the internet), over UDP with a round trip
    // under 15 ms, and nobody has picked a quality yet, step up ONCE to 60 fps
    // / 10 Mbps (the Ultra preset) and say so. Desktop only — a phone pays for
    // decoding twice the frames in battery.
    //
    // AND BACK DOWN, once: the agent has no congestion control to do it. If
    // the path stops being the local network (a reconnect through a relay, a
    // laptop that roamed) or two readings in a row lose 2% of the packets,
    // the stage returns to the default and says why — unless somebody has
    // picked a quality since, which is theirs.
    const autoQualityRef = useRef<string | null>(null);
    /** The session this stage stepped up itself, while that still stands. */
    const autoSteppedRef = useRef<string | null>(null);
    /** ...and once the host has confirmed it: until then a different quality
     *  is only this render not having caught up yet, not somebody's choice. */
    const autoConfirmedRef = useRef<string | null>(null);
    /** Readings in a row that lost packets, while stepped up. */
    const lossRunRef = useRef(0);
    const onLan = !!liveStats && liveStats.lan === true && liveStats.protocol === 'udp'
        && liveStats.rttMs !== null && liveStats.rttMs < 15;
    useEffect(() => {
        if (isMobile || !sessionId || !onLan) return;
        if (autoQualityRef.current === sessionId) return;
        autoQualityRef.current = sessionId;
        if (qualityPending || qualityValue !== '6000,30') return;   // somebody chose
        autoSteppedRef.current = sessionId;
        autoConfirmedRef.current = null;
        lossRunRef.current = 0;
        sendStreamQuality(sessionId, 60, 10_000);
        // eslint-disable-next-line react-hooks/set-state-in-effect
        setClipboardNote('On your own network: streaming at 60 fps for less delay (Quality to change)');
    }, [isMobile, sessionId, onLan, qualityPending, qualityValue]);
    useEffect(() => {
        if (isMobile || !sessionId || !liveStats || autoSteppedRef.current !== sessionId) return;
        if (qualityPending) return;                    // a change is on its way
        if (qualityValue === '10000,60') autoConfirmedRef.current = sessionId;
        if (autoConfirmedRef.current !== sessionId) return;   // ours not confirmed yet
        if (qualityValue !== '10000,60') {             // somebody chose since: theirs
            autoSteppedRef.current = null;
            return;
        }
        lossRunRef.current = liveStats.lossPct !== null && liveStats.lossPct >= 2 ? lossRunRef.current + 1 : 0;
        const leftLan = liveStats.lan === false;
        if (!leftLan && lossRunRef.current < 2) return;
        autoSteppedRef.current = null;
        sendStreamQuality(sessionId, 30, 6000);
        // eslint-disable-next-line react-hooks/set-state-in-effect
        setClipboardNote(leftLan
            ? 'No longer on your own network: back to 30 fps'
            : 'Packets are being lost: back to 30 fps');
    }, [isMobile, sessionId, liveStats, qualityPending, qualityValue]);
    useEffect(() => {
        if (!sessionId) return;
        let clearTimer: ReturnType<typeof setTimeout> | null = null;
        const onQualityFailed = (e: Event) => {
            const detail = (e as CustomEvent<{ sessionId: string; code?: string }>).detail;
            if (detail.sessionId !== sessionId) return;
            setQualityError(getStreamQualityErrorMessage(detail.code));
            if (clearTimer) clearTimeout(clearTimer);
            clearTimer = setTimeout(() => setQualityError(null), 5000);
        };
        window.addEventListener('stream-quality-failed', onQualityFailed);
        return () => {
            window.removeEventListener('stream-quality-failed', onQualityFailed);
            if (clearTimer) clearTimeout(clearTimer);
            setQualityError(null);
        };
    }, [sessionId]);

    useEffect(() => {
        if (!sessionId) {
            // Clearing stale tunnel counts when the session ends is exactly the
            // "synchronise with an external system" case: the poll below is the
            // subscription and this is its teardown value. No cascade -- it runs
            // once per session end.
            //
            // The directive MUST be the last line before the call: it applies to
            // the next LINE, not the next statement, so leading a comment block
            // with it silences nothing (and eslint then reports it as unused).
            //
            // When this file carries certain OTHER react-hooks errors, eslint
            // spuriously reports this directive as unused while it is in fact
            // load-bearing — deleting it turned the "unreported" problem into
            // a hard error (observed 2026-08-13, while a react-hooks/refs
            // error existed elsewhere in the file; with the file clean the
            // false warning disappears too). Before believing an
            // unused-directive warning on this RULE, delete the directive and
            // re-run lint: only a delete that stays clean proves it dead.
            // eslint-disable-next-line react-hooks/set-state-in-effect
            setTunnels(null);
            return;
        }
        let alive = true;
        const tick = () => {
            void tunnelStatus(sessionId)
                .then(s => { if (alive) setTunnels(s); })
                .catch(() => { /* a status read failing must not disturb the session */ });
        };
        tick();
        const timer = window.setInterval(tick, 2000);
        return () => { alive = false; window.clearInterval(timer); };
    }, [sessionId]);


    const onPointerMove = useCallback((e: React.PointerEvent<HTMLDivElement>) => {
        // GAME MODE (desktop): relative deltas ONLY while pointer-locked.
        // Without the lock send nothing — degrading to absolute moves is the
        // confusing "tiny movements" mode this feature exists to kill. Sits
        // ABOVE the pinch/pointer bookkeeping so a locked pointer never feeds
        // lastPinchInfo.
        if (!isMobile && fpsMode) {
            if (document.pointerLockElement !== e.currentTarget) return;
            if (!e.movementX && !e.movementY) return;
            // Scale viewer CSS px → host source px, calibrated against the
            // host's STABLE capture size (not the live decoded videoWidth,
            // which sags under WebRTC downscale), then the user multiplier.
            const v = videoRef.current;
            const rect = v?.getBoundingClientRect();
            const cap = session?.captureSize;
            const srcW = cap?.w || v?.videoWidth || 0;
            const srcH = cap?.h || v?.videoHeight || 0;
            const k = (rect && srcW && srcH
                ? computeRmoveScale(srcW, srcH, rect.width, rect.height)
                : 1) * fpsSens;
            send({ t: 'rmove', dx: e.movementX * k, dy: e.movementY * k });
            return;
        }
        if (activePointers.current.has(e.pointerId)) {
            activePointers.current.set(e.pointerId, e);
        }

        // A HOVERING POINTER AIMS THE REMOTE ONE. A mouse (or a pen above the
        // screen) moves the host's pointer whether or not a button is down:
        // hover menus, tooltips, a game's cursor and the host's own pointer all
        // follow it. Only a pointer with NO contact takes this branch — a touch
        // has no hover, and a pressed pointer is the drag below. The trackpad
        // is relative by design, so a mouse plugged into a phone in trackpad
        // mode leaves the machine in charge.
        //
        // This was lost on 2026-07-30, when pinch-to-zoom gated every move on a
        // held contact: from then on a desktop moved the remote pointer only
        // when a button went down, so it sat still under hover and jumped on
        // each click. The 2026-10-23 "mouse doesn't always work" report, read
        // off the host's tallies: exactly one move per click (`move=1 down=1
        // up=1`) on every desktop session, a continuous stream from the phone.
        if (activePointers.current.size === 0 && e.pointerType !== 'touch' && !(isMobile && isMouseMode)) {
            const v = videoRef.current;
            if (!v) return;
            const p = normalizedOverVideo(v, e.clientX, e.clientY);
            if (p) send({ t: 'move', x: p.x, y: p.y });
            // Zoomed in, the band along an edge pans (edge pan, above).
            if (!isMobile) {
                const ep = edgePanRef.current;
                ep.x = e.clientX;
                ep.y = e.clientY;
                if (ep.timer === null && transformRef.current.scale > 1) {
                    const r = e.currentTarget.getBoundingClientRect();
                    const { vx, vy } = edgePanVelocity(e.clientX - r.left, e.clientY - r.top, r.width, r.height);
                    if (vx || vy) {
                        ep.at = performance.now();
                        ep.timer = setInterval(edgePanStep, EDGE_PAN_TICK_MS);
                    }
                }
            }
            return;
        }

        // THE MACHINE SEES EVERY MOVE, including multi-finger ones. It was
        // only fed from the single-pointer branch below, so the three-finger
        // wheel it implements could never run — the gesture menu advertised a
        // scroll that was as dead as before it was written. The machine filters
        // for itself: it ignores moves while pinching and only tracks the
        // primary finger while scrolling.
        if (isMobile && isMouseMode) {
            const v = videoRef.current;
            if (v) gestures.setSurface(gestureSurface(v, transformRef.current.scale));
            gestures.move({ id: e.pointerId, x: e.clientX, y: e.clientY });
        }

        if (activePointers.current.size >= 2) {
            const pts = Array.from(activePointers.current.values()).slice(0, 2);
            const dist = Math.hypot(pts[0].clientX - pts[1].clientX, pts[0].clientY - pts[1].clientY);
            const center = {
                x: (pts[0].clientX + pts[1].clientX) / 2,
                y: (pts[0].clientY + pts[1].clientY) / 2
            };
            
            if (lastPinchInfo.current) {
                const prev = lastPinchInfo.current;
                // ONE STEP PER TOUCH EVENT, not per finger: the event's other
                // finger may not have moved yet (deviceStagePinch.ts).
                const at = e.timeStamp;
                const finger = e.pointerId;

                // A DELIBERATE PINCH OR TWO-FINGER PAN BEATS THE CARET CAMERA,
                // now and for the rest of this typing bout: the solver stops
                // changing the scale and only pans the caret back when it has
                // left the visible band, and closing the keyboard restores the
                // zoom THEY chose, not the one typing chose. (This branch is
                // both gestures — a pan is a pinch whose spread stays put.) Set
                // outside the updater — StrictMode invokes that twice.
                if (typingViewActiveRef.current) userZoomedDuringCaretRef.current = true;

                setTransform(t => {
                    // MEASURED ON THE SURFACE, not on the video's parent.
                    // The video now lives inside the transformed canvas, so
                    // its parent's rect is itself scaled — clamping against
                    // that would compound the zoom and the pan limits would
                    // drift further out the more you zoomed in.
                    const surface = surfaceRef.current;
                    const rect = surface ? surface.getBoundingClientRect() : null;

                    // The focal point arrives in CLIENT coordinates, but t.x/t.y
                    // and clampPan's bounds are canvas-local (canvas origin =
                    // surface origin), so shift by the surface origin before the
                    // fixed-point maths. Invisible on mobile where the surface
                    // starts at the screen origin; on desktop the bar above it
                    // offset the anchor, and the drift compounds with zoom.
                    const ox = rect ? rect.left : 0;
                    const oy = rect ? rect.top : 0;

                    return pinchStep(t, {
                        at, finger,
                        prevDist: prev.dist, dist,
                        prevCenter: { x: prev.center.x - ox, y: prev.center.y - oy },
                        center: { x: center.x - ox, y: center.y - oy },
                    }, {
                        minZoom: MIN_ZOOM, maxZoom: MAX_ZOOM,
                        clampPan: (scale, x, y) => rect ? clampPan(videoRef.current, rect, scale, x, y) : null,
                    });
                });
            }
            lastPinchInfo.current = { dist, center };
            return;
        }

        // Only the finger the map holds drives the pointer. A contact the
        // stage has let go of (pruned, or forgotten on blur) may still be
        // physically down; its moves must not steer the one that is live.
        if (activePointers.current.size === 1 && activePointers.current.has(e.pointerId)) {
            const v = videoRef.current;
            if (!v) return;

            if (!isMobile || !isMouseMode) {
                const p = normalizedOverVideo(v, e.clientX, e.clientY);
                if (p) send({ t: 'move', x: p.x, y: p.y });
            }
        }
    }, [send, isMobile, isMouseMode, gestures, fpsMode, fpsSens, session, edgePanStep]);

    const onPointerDown = useCallback((e: React.PointerEvent<HTMLDivElement>) => {
        stopEdgePan();
        // GAME MODE (desktop): handled entirely here — no pointer capture
        // (setPointerCapture throws under an active lock), no pinch
        // bookkeeping, no absolute move.
        if (!isMobile && fpsMode) {
            // Paused control sends nothing — capturing the pointer anyway
            // would trap the cursor with every input discarded.
            if (!controlEnabled) return;
            e.preventDefault();
            const el = e.currentTarget as HTMLElement;
            if (document.pointerLockElement !== el) {
                // First click engages the lock; no click is sent.
                requestStageLock(el);
                return;
            }
            fpsPressedRef.current.add(e.button);
            send({ t: 'down', button: e.button });
            return;
        }
        // A FINGER ON THE PICTURE IS NEVER A LOCAL FOCUS CHANGE. A touch is
        // followed by compatibility mouse events, and that mousedown's default
        // action moves focus to whatever was tapped — the picture is not
        // focusable, so the keyboard bar's capture field lost focus to BODY.
        // The IME stayed up (the native show keeps it up) but was no longer
        // connected to anything, so typing went nowhere, and on a tap into a
        // field that already held the caret it undid the very focus the
        // auto-keyboard had just given (raised at the release, which the
        // mousedown follows): "kb no longer seems to input". Cancelling the
        // pointerdown suppresses those mouse events and nothing else — the
        // stage drives the remote machine from pointer events alone. A mouse
        // keeps its ordinary semantics, and so does a DESKTOP with a
        // touchscreen (not a coarse pointer): there, touching the picture is
        // how focus leaves a local text field so the physical keyboard drives
        // the PC again.
        if (isMobile && e.pointerType !== 'mouse') e.preventDefault();
        // PRUNE STALE CONTACTS before counting this one. A pointer whose
        // up/cancel never reached us (capture lost on remount, or a
        // setPointerCapture that silently no-ops) leaves a permanent entry —
        // then a single real finger touching down reads as "2 pointers" and
        // hijacks the pinch/pan branch below forever. Liveness is whether the
        // element still holds capture on that id; a live contact always does,
        // because onPointerDown always granted it.
        const el = e.currentTarget as HTMLElement;
        if (el.hasPointerCapture) {
            for (const id of Array.from(activePointers.current.keys())) {
                if (id !== e.pointerId && !el.hasPointerCapture(id)) {
                    activePointers.current.delete(id);
                    touchDownSent.current.delete(id);
                }
            }
        }
        // AND THE MACHINE'S MAP, which the guard above never reached: the
        // trackpad keeps its own record of fingers, so a contact pruned here
        // stayed in it and wedged the pad in 'pinch' (see TouchGestures.prune).
        // Measured against the map just pruned, so the machine can never
        // believe in a finger the stage has already let go of.
        if (isMobile && isMouseMode) {
            const pruned = gestures.prune(id => id === e.pointerId || activePointers.current.has(id));
            if (pruned) console.warn(`[touch] pruned ${pruned} stale trackpad contact(s)`);
        }
        activePointers.current.set(e.pointerId, e);
        el.setPointerCapture?.(e.pointerId);

        // HOLD THE CHROME STILL for the gesture (see chromeFrozen): the first
        // contact freezes the margins at their current values; the last
        // release below lets them go. A second contact is a pinch, which is
        // never a tap into a field — cancel the auto-keyboard's pending press
        // BEFORE the release that follows goes out through `send`, or that
        // release would read as the end of a clean tap.
        if (isMobile && activePointers.current.size === 1) {
            setChromeFrozen({ top: keyBarH, bottom: toolbarH });
        }
        if (activePointers.current.size === 2) pressCancelHookRef.current?.();

        // TRACKPAD: every contact goes to the machine, which decides what it
        // means. It must see the second and third fingers too — that is how it
        // knows a pinch or a scroll has started and stops driving the pointer.
        if (isMobile && isMouseMode) {
            const v = videoRef.current;
            if (v) gestures.setSurface(gestureSurface(v, transformRef.current.scale));
            gestures.down({ id: e.pointerId, x: e.clientX, y: e.clientY });
        } else if (activePointers.current.size === 1) {
            const v = videoRef.current;
            if (!v) return;
            const p = normalizedOverVideo(v, e.clientX, e.clientY);
            if (!p) return;
            send({ t: 'move', x: p.x, y: p.y });
            send({ t: 'down', button: e.button });
            touchDownSent.current.set(e.pointerId, e.button);
        } else if (activePointers.current.size === 2) {
            releaseRecordedPresses(touchDownSent.current, send);
        }

        if (activePointers.current.size === 2) {
            const pts = Array.from(activePointers.current.values()).slice(0, 2);
            const dist = Math.hypot(pts[0].clientX - pts[1].clientX, pts[0].clientY - pts[1].clientY);
            const center = {
                x: (pts[0].clientX + pts[1].clientX) / 2,
                y: (pts[0].clientY + pts[1].clientY) / 2
            };
            lastPinchInfo.current = { dist, center };
        }
    }, [send, isMobile, isMouseMode, gestures, fpsMode, controlEnabled, keyBarH, toolbarH, stopEdgePan]);

    const onPointerUp = useCallback((e: React.PointerEvent<HTMLDivElement>) => {
        // GAME MODE: send 'up' iff we relayed the matching 'down'. Keying on
        // the recorded button (not lock-state-at-release) releases the host's
        // button even after a mid-hold lock drop, and swallows the stray 'up'
        // from the lock-engaging click (which sent no 'down').
        if (!isMobile && fpsMode) {
            if (fpsPressedRef.current.delete(e.button)) send({ t: 'up', button: e.button });
            return;
        }
        activePointers.current.delete(e.pointerId);

        if (isMobile && isMouseMode) {
            gestures.up({ id: e.pointerId, x: e.clientX, y: e.clientY });
        } else {
            // Only release a button this contact actually pressed — the one
            // it pressed, which a chorded mouse's final pointerup may not name.
            const pressed = touchDownSent.current.get(e.pointerId);
            if (pressed !== undefined) {
                touchDownSent.current.delete(e.pointerId);
                send({ t: 'up', button: pressed });
            }
        }

        if (activePointers.current.size < 2) {
            lastPinchInfo.current = null;
        }
        // The gesture is over: the chrome may take its real height now.
        if (isMobile && activePointers.current.size === 0) setChromeFrozen(null);
        (e.currentTarget as HTMLElement).releasePointerCapture?.(e.pointerId);
    }, [send, isMouseMode, isMobile, gestures, fpsMode]);

    const onPointerCancel = useCallback((e: React.PointerEvent<HTMLDivElement>) => {
        // GAME MODE: release only a button this pointer actually pressed.
        if (!isMobile && fpsMode) {
            if (fpsPressedRef.current.delete(e.button)) send({ t: 'up', button: e.button });
            return;
        }
        activePointers.current.delete(e.pointerId);
        if (activePointers.current.size < 2) lastPinchInfo.current = null;
        // A cancelled gesture is not a tap into anything. Before the release
        // below, which would otherwise read as a tap's end.
        pressCancelHookRef.current?.();

        if (isMobile && isMouseMode) {
            // The machine releases a button only if it pressed one.
            gestures.cancel({ id: e.pointerId, x: e.clientX, y: e.clientY });
        } else {
            // WAS UNCONDITIONAL, and that was a real defect: a cancelled touch
            // that had never pressed anything still released a button on the
            // remote machine — a phantom click on whatever was under the
            // pointer, on a screen the user is not looking at.
            const pressed = touchDownSent.current.get(e.pointerId);
            if (pressed !== undefined) {
                touchDownSent.current.delete(e.pointerId);
                send({ t: 'up', button: pressed });
            }
        }
        if (isMobile && activePointers.current.size === 0) setChromeFrozen(null);
        (e.currentTarget as HTMLElement).releasePointerCapture?.(e.pointerId);
    }, [send, isMobile, isMouseMode, gestures, fpsMode]);

    useEffect(() => {
        if (!session) return;

        const onKey = (e: KeyboardEvent) => {
            // RELEASES FIRST, decided by what was actually forwarded — never
            // by the guards below. Modifier state and focus can change while
            // a key is held (press M, add Ctrl+Shift, release M), and running
            // a keyup through matchesRegisteredHotkey/isEditableTarget
            // swallowed exactly those releases: the host never got the
            // key-up and the key stayed logically held on the controlled
            // machine (a game kept strafing) until a blur released all. Past
            // the pause gate too (sendInput, not `send`), which is why this
            // listener stays on while control is paused.
            if (e.type !== 'keydown') {
                if (!heldKeysRef.current.has(e.code)) return; // never forwarded down
                heldKeysRef.current.delete(e.code);
                e.preventDefault();
                // A pinned key holding the same code keeps it down over there.
                if (!pinHeldRef.current.has(e.code)) sendInput(session.id, { t: 'key', code: e.code, down: false });
                return;
            }
            // MINIMISED: the stage is out of sight and the keys are the app's
            // again — the chat, the composer, Púca's own shortcuts. Nothing
            // goes over, not even the stage's chords (Ctrl+Alt+End would send
            // Ctrl+Alt+Del from the chat, Ctrl+Alt+Home toggle a pause nobody
            // can see). Only the releases above still run, and minimising let
            // go of everything held already.
            if (isMinimized) return;
            // ESC LETS GO OF A CAPTURED MOUSE (Game mode), everywhere. In a
            // window the browser does it; in fullscreen under the keyboard
            // lock it hands Esc to the page and lets go only on a LONG press,
            // which meanwhile repeats Esc into the game — so "Esc releases
            // it" was untrue there. The key still goes over, as in a window.
            if (e.code === 'Escape' && !e.repeat && document.pointerLockElement
                && document.pointerLockElement === surfaceRef.current) {
                document.exitPointerLock();
            }
            // THE STAGE'S OWN CHORDS (stageShortcuts.ts), never forwarded.
            // Esc is not one any more: it used to pause control, which made
            // it the one key the desktop could never send.
            const shortcut = stageShortcut(e);
            if (shortcut) {
                e.preventDefault();
                e.stopPropagation();
                if (e.repeat) return;
                if (shortcut === 'pause') setControl(!controlEnabled);
                else if (shortcut === 'fullscreen') { if (!isMobile) toggleFullscreen(); }
                else if (controlEnabled && !session.viewOnly && !sendInput(session.id, { t: 'sas' })) {
                    setClipboardNote('Not connected — Ctrl+Alt+Del was not sent');
                } else if (controlEnabled && !session.viewOnly) {
                    setClipboardNote('Ctrl+Alt+Del sent');
                }
                return;
            }
            if (!controlEnabled) return;
            // A menu in the bar, or the Type text dialog over the stage, has
            // the keyboard: Tab onto its buttons, Enter or Space on them, Esc,
            // and anything typed after a click on its padding moved the focus
            // to the page — none of it is for the machine over there. Nor is what
            // answers one of the app's own questions (api/appDialogs.ts), which
            // this listener hears first.
            if (barMenuOpenRef.current || typeTextOpen || pinsEditorOpen || windowPickerOpen || appQuestionOpen()) return;
            // Typing into a LOCAL input inside the stage (the files overlay's
            // rename/search fields, etc.) is not remote input — forwarding it
            // typed every character into the controlled PC as well. The
            // keyboard bar's own field is the exception for what a PHYSICAL
            // keyboard sends that is not text (barKeyForTheRemote).
            if (isEditableTarget(e.target) && !barKeyForTheRemote(e)) return;
            // A registered hotkey acts locally, exactly once — never ALSO
            // typed into the remote machine (toggle mute both muting you and
            // typing M into the game was the reported jank). Policy: while in
            // a call, a bound combo wins over remote forwarding; unbind it or
            // leave voice to send that combo remotely.
            if (matchesRegisteredHotkey(e)) return;
            if (!isInjectableKey(e.code)) return;
            // A REPEAT of a key whose press never went over is no press either.
            // Enter held on "Return to <PC>" brings the stage back on its first
            // keydown (taken by the button, the stage minimised then), and its
            // auto-repeats then reached the machine as Enter presses, which can
            // confirm a dialog over there: a held Enter presses nothing (0.9.869's
            // review). A key held ON the stage went over at its first keydown,
            // so its repeats still do; its release is decided above, as ever.
            // Still the stage's: its own default (Tab moving the focus, Enter on
            // a focused button) is not wanted either.
            if (e.repeat && !heldKeysRef.current.has(e.code)) { e.preventDefault(); return; }
            e.preventDefault();
            // Track held keys so the blur/hide release-all can free them on
            // the host — alt-tab mid-press otherwise strands the key down.
            heldKeysRef.current.add(e.code);
            sendInput(session.id, { t: 'key', code: e.code, down: true });
        };
        window.addEventListener('keydown', onKey, true);
        window.addEventListener('keyup', onKey, true);
        return () => {
            window.removeEventListener('keydown', onKey, true);
            window.removeEventListener('keyup', onKey, true);
        };
    }, [session, controlEnabled, setControl, toggleFullscreen, isMobile, typeTextOpen, pinsEditorOpen, windowPickerOpen, isMinimized]);


    if (!session) {
        // No live session, but the last one failed: say why. Dismissible, and
        // replaced the moment a new attempt starts.
        if (!failure) return null;
        return (
            <div className="device-stage-failure" role="alert">
                <span className="device-stage-failure-text">{failure.reason}</span>
                <button
                    type="button"
                    className="device-stage-btn"
                    onClick={() => setFailure(null)}
                >
                    Dismiss
                </button>
            </div>
        );
    }

    if (isMinimized) {
        // The way back, named for the computer, in a strip the layout makes
        // room for (DeviceStageReturn.tsx says where and why).
        return <DeviceStageReturn peerName={session.peerName} onReturn={returnToStage} />;
    }

    return (
        <div
            ref={stageRootRef}
            className="device-stage"
            role="dialog"
            aria-modal="true"
            aria-label="Remote device"
            // The toolbar's REAL height, for everything anchored above it (the
            // mobile menus). The stylesheet's `--device-toolbar-h` is a guess
            // that mobile.css's blanket 44px button rule can make wrong; the
            // measured value overrides it for this subtree while the bar is up.
            style={isMobile && toolbarH > 0
                ? ({ '--device-toolbar-h': `${toolbarH}px` } as React.CSSProperties)
                : undefined}
        >
            {!isMobile && (
                <DeviceStageDesktopBar
                    session={session}
                    controlEnabled={controlEnabled}
                    onSetControl={setControl}
                    fpsMode={fpsMode}
                    onSetGameMode={setGameMode}
                    fpsSens={fpsSens}
                    onAdjustSens={adjustFpsSens}
                    instantPointer={instantPointer}
                    onSetInstantPointer={setInstantPointerRemembered}
                    fitResolution={fitResolution}
                    onSetFit={setFitResolutionRemembered}
                    qualityValue={qualityValue}
                    qualityPending={qualityPending}
                    zoom={transform.scale}
                    onZoom={zoomBy}
                    fullscreen={fullscreen}
                    onToggleFullscreen={toggleFullscreen}
                    showStats={showStats}
                    onToggleStats={toggleShowStats}
                    stats={liveStats}
                    latency={latency.reading}
                    tunnels={tunnels}
                    onOpenFiles={() => setShowFiles(v => !v)}
                    onMinimize={minimizeStage}
                    onCopyDiagnostics={() => void copyDiagnostics()}
                    onSendClipboard={sendClipboardNow}
                    clipboardBusy={clipboardBusy}
                    onTypeText={() => setTypeText('')}
                    onPinnedKeys={() => setPinsEditorOpen(true)}
                    onPickWindow={() => setWindowPickerOpen(true)}
                    onTypeClipboard={() => void typeClipboard()}
                    onNotice={setClipboardNote}
                    onMenuOpenChange={onBarMenuOpenChange}
                    notes={<>
                        {session.error && <span className="device-stage-error">{session.error}</span>}
                        {qualityError && <span className="device-stage-error">{qualityError}</span>}
                        {clipboardNote && <span className="device-stage-note">{clipboardNote}</span>}
                        {session.powerNotice && <span className="device-stage-note" role="status">{session.powerNotice}</span>}
                        {windowLine && <span className="device-stage-note" role="status" data-testid="window-note">{windowLine}</span>}
                    </>}
                />
            )}

            <div
                ref={surfaceRef}
                className="device-stage-surface"
                // THE PICTURE LIVES BETWEEN THE CHROME, NOT UNDER IT. On a
                // phone the keyboard bar (fixed, top) and the toolbar (fixed,
                // bottom) used to float over a full-screen surface, so in
                // landscape — where the picture fills the height — the bottom
                // of the remote screen (the Windows taskbar) sat under the
                // toolbar and the top (title bars) under the key bar, and the
                // only way to see either was to collapse the bar. The surface
                // now gives up exactly their measured heights: `object-fit:
                // contain` letterboxes into what is left, the pan clamp bounds
                // a zoomed picture to it, and the caret band maths reads the
                // surface rect in screen coordinates so it is unaffected.
                // Nothing is reserved for the IME itself: the caret camera
                // owns the picture while it is up.
                style={isMobile && ((chromeFrozen?.top ?? keyBarH) > 0 || (chromeFrozen?.bottom ?? toolbarH) > 0)
                    ? { marginTop: chromeFrozen?.top ?? keyBarH, marginBottom: chromeFrozen?.bottom ?? toolbarH }
                    : desktopCursorStyle}
                onPointerEnter={desktopPointer ? () => setPointerOutside(false) : undefined}
                onPointerLeave={!isMobile ? () => {
                    stopEdgePan();
                    if (!desktopPointer) return;
                    // Where the remote pointer was left, for the marker.
                    setVirtualCursor(lastAimRef.current);
                    setPointerOutside(true);
                } : undefined}
                onPointerMove={onPointerMove}
                onPointerDown={onPointerDown}
                onPointerUp={onPointerUp}
                onPointerCancel={onPointerCancel}
                onWheel={e => {
                    if (e.ctrlKey) {
                        e.preventDefault();
                        const { clientX, clientY } = e;
                        // As with the pinch: a zoom the user asked for outranks
                        // the caret camera, now and at deactivation.
                        if (typingViewActiveRef.current) userZoomedDuringCaretRef.current = true;
                        setTransform(t => {
                            const newScale = Math.max(MIN_ZOOM, Math.min(MAX_ZOOM, t.scale - e.deltaY * 0.01));
                            const ratio = newScale / t.scale;
                            // Same surface-origin shift as the pinch branch:
                            // t.x/t.y are canvas-local, the pointer is client-
                            // space, and on desktop the bar above the surface
                            // made the two differ by its height — drifting the
                            // zoom anchor further the deeper you zoomed.
                            const surface = surfaceRef.current;
                            const rect = surface ? surface.getBoundingClientRect() : null;
                            const fx = clientX - (rect ? rect.left : 0);
                            const fy = clientY - (rect ? rect.top : 0);
                            let newX = fx - (fx - t.x) * ratio;
                            let newY = fy - (fy - t.y) * ratio;
                            if (newScale !== 1 && rect) {
                                const c = clampPan(videoRef.current, rect, newScale, newX, newY);
                                newX = c.x;
                                newY = c.y;
                            }
                            return {
                                scale: newScale,
                                x: newScale === 1 ? 0 : newX,
                                y: newScale === 1 ? 0 : newY,
                            };
                        });
                    } else {
                        // The DOM's sign is the reverse of the host's, and its
                        // notch is 100 where the host counts 120 (wheelDy).
                        const dy = wheelDy(e);
                        if (dy) send({ t: 'wheel', dy });
                    }
                }}
                onContextMenu={e => e.preventDefault()}
            >
                {/* ONE TRANSFORMED CANVAS for the picture, so pinch-zoom and
                    pan move everything the stage draws together. */}
                <div
                    className="device-stage-canvas"
                    style={{ transform: `translate(${transform.x}px, ${transform.y}px) scale(${transform.scale})`, transformOrigin: '0 0' }}
                >
                    <video
                        ref={attachVideo}
                        className="device-stage-video"
                        autoPlay
                        playsInline
                        muted
                    />

                    {/* OUR pointer, drawn only once the host has confirmed it
                        stopped drawing ITS one (session.cursorOwned comes from
                        the host's ack, never optimism) — so there is always
                        exactly one cursor, on every host version.

                        Inside the transformed canvas, so a pinch-zoom moves
                        the picture and the pointer together; the inverse scale
                        keeps it a constant size on screen at any zoom. */}
                    {cursorOwned && cursorAt && (isMobile || (desktopPointer && pointerOutside)) && (
                        <div
                            className="device-stage-virtual-cursor"
                            style={{
                                left: `${cursorAt.left}px`,
                                top: `${cursorAt.top}px`,
                                transform: `scale(${1 / transform.scale})`,
                            }}
                        >
                            <svg viewBox="0 0 24 24" width="24" height="24" aria-hidden="true">
                                {/* The standard arrow, drawn from its tip:
                                    the hotspot is (0,0) of this box, which is
                                    what `left/top` position — no centring
                                    offset, because a pointer points. */}
                                <path
                                    d="M2 1.5 L2 17.5 L6.2 13.6 L8.9 19.8 L11.6 18.6 L8.9 12.6 L14.5 12.4 Z"
                                    fill="#fff"
                                    stroke="#000"
                                    strokeWidth="1.4"
                                    strokeLinejoin="round"
                                />
                            </svg>
                        </div>
                    )}
                </div>

                {/* The relay dropped and both ends are holding the session
                    for a reconnect. The last frame stays up behind this so
                    the user keeps their bearings; input meanwhile goes
                    nowhere, which is exactly what the banner explains. */}
                {session.reconnecting && (
                    <div className="device-stage-waiting">Connection lost — reconnecting…</div>
                )}
                {/* awaitingMedia, not !stream: the stream is attached eagerly
                    at connect (Safari refuses to start the pipeline without
                    it on a playing <video>), so `!stream` never fired on
                    Chromium and a host whose screens were asleep showed a
                    silent black stage instead of this overlay. The flag
                    clears on the first real RTP (track unmute). */}
                {/* A WINDOWS SECURITY SCREEN, NAMED RATHER THAN MYSTERIOUS.
                    A UAC prompt (or the lock screen) takes the display away
                    from the host's capture, and the host holds the last frame —
                    so without this the picture simply freezes and every visible
                    signal says "crashed". Windows puts those screens out of
                    reach of anything below SYSTEM, so there is nothing the
                    viewer can press; saying so is the whole feature.

                    It WINS over the waiting/stalled banner below and takes it
                    off the screen: "Waiting for the device's screen…" is the
                    wrong story once we know the real one. It also pins the
                    liveness ladder (see session.ts), so "stalled — reconnecting
                    it…" can no longer appear for a prompt no reconnect clears.

                    PARKED AT THE TOP (.device-stage-secure), not centred like
                    the waiting banner: the centre is exactly where Windows
                    draws the PIN box and the UAC dialog, so a centred notice
                    covers the control it is describing. An ELEVATED agent never
                    raises this at all (session.rs gates on flavour), so a
                    sign-in-screen session showing a real PIN box never gets a
                    banner over it in the first place — the top position is the
                    second line of defence for the transitions in between. */}
                {session.secureDesktop && !session.reconnecting && (
                    <div className="device-stage-secure">
                        That computer is showing a Windows security screen &mdash;
                        the lock screen, the sign-in screen, or an administrator
                        prompt. Windows hides these from ordinary remote control.
                        Sign-in-screen access (Devices &rsaquo; this computer)
                        reaches the lock and sign-in screens; an administrator
                        prompt can be cancelled with Ctrl+Alt+Del
                        {isMobile ? ' from the More menu.' : ' from the Keyboard menu, or Ctrl+Alt+End.'}
                    </div>
                )}
                {/* A ClipCursor conflict: a fullscreen app is holding the
                    host's pointer away from a screen this view drives — the
                    watched screen, or on All Displays any screen in the
                    picture (the agent's session_cursor_clipped) — so injected
                    clicks there get clamped back into it: SendInput reports
                    success and the click lands in the game. Host-asserted only (the
                    `cursor-clipped` notice off the 1Hz status poll), same
                    trust rule as the secure banner above, and yielding to it:
                    a security screen is the bigger story and the clip usually
                    dies with it. Same parked-at-top styling — the centre of
                    the stage is the picture the viewer is trying to use. */}
                {/* AN ELEVATED WINDOW SWALLOWS EVERY CLICK AND KEY. Windows
                    drops injected input aimed at a program running above the
                    host's agent — as administrator — and SendInput says
                    nothing (UIPI; the agent's input_reach.rs). Before this the
                    viewer clicked into a game that never reacted, with the
                    picture perfectly live: the 2026-10-23 report. Host-asserted
                    only, like the two banners either side; yields to the
                    security screen and wins over the clip, which is the
                    smaller story while nothing lands at all. View-only
                    sessions send no input, so there is nothing to explain. */}
                {session.inputBlocked && !session.secureDesktop && !session.reconnecting && !session.viewOnly && (
                    <div className="device-stage-secure" role="status">
                        {inputBlockedMessage(session.inputBlocked, session.peerName)}
                    </div>
                )}
                {session.cursorClipped && !session.inputBlocked && !session.secureDesktop && !session.reconnecting && (
                    <div className="device-stage-secure">
                        {/* On All Displays the app's own screen is IN the
                            picture and still clickable; it is the others
                            that are not, and the words must say which. */}
                        {session.activeMonitor === ALL_DISPLAYS ? (
                            <>
                                A fullscreen app on one of that computer&rsquo;s screens is
                                holding its mouse pointer, so clicks on its other screens
                                may land in the app instead. Close the app, or switch away
                                from it, on the controlled computer.
                            </>
                        ) : (
                            <>
                                A fullscreen app on another screen is holding that
                                computer&rsquo;s mouse pointer, so clicks here may land in it
                                instead. Switch to that screen, or close the app on the
                                controlled computer.
                            </>
                        )}
                    </div>
                )}
                {/* THAT COMPUTER RUNS AN OLDER PÚCA. The fix is over there, and
                    nothing else on the stage says so: the pointer just lags,
                    or freezes over a screen that presents nothing (the
                    2026-10-26 laptop report). Parked at the top like the
                    banners above and yielding to every one of them — each is
                    the bigger story while it lasts. The band lets presses
                    through to the picture; only its close button is a
                    control, and its presses stop there, as Resume's do. */}
                {olderHostShown && !session.secureDesktop && !session.inputBlocked
                    && !session.cursorClipped && !session.reconnecting && (
                    <div className="device-stage-secure device-stage-older-host" role="status">
                        <span>{olderHostLine}</span>
                        <button
                            type="button"
                            className="device-stage-btn device-stage-older-host-close"
                            aria-label="Dismiss"
                            title="Dismiss"
                            onPointerDown={e => e.stopPropagation()}
                            onPointerUp={e => e.stopPropagation()}
                            onPointerMove={e => e.stopPropagation()}
                            onClick={() => dismissOlderHost(session.peerDevice)}
                        >
                            <CloseIcon size={16} />
                        </button>
                    </div>
                )}
                {(session.awaitingMedia || !session.stream) && !session.secureDesktop && (
                    <div className="device-stage-waiting">
                        {session.mediaRestarting
                            // The picture died mid-session and a fresh
                            // transport is being negotiated under the same
                            // session — different promise from the first
                            // connect's "waiting", so different words.
                            ? 'The stream stalled — reconnecting it…'
                            // The host has no screen switched on (a laptop
                            // with its lid shut) and said it is starting its
                            // virtual screen: the wait has a known cause, and
                            // it is not the network (noScreen.ts).
                            : session.hostScreen === 'virtual-starting'
                                ? virtualStartingMessage(session.peerName)
                                : 'Waiting for the device\'s screen…'}
                    </div>
                )}
                {/* WITH ITS OWN RESUME: a phone paused by a Bluetooth keyboard's
                    chord had no Resume button anywhere (the desktop bar's is
                    the only one), so the banner told it to press something it
                    did not have. Inside the input surface, so the press stops
                    here and never reaches the remote machine. */}
                {!controlEnabled && (
                    <div className="device-stage-paused">
                        <span>Control paused — you are only watching.</span>
                        <button
                            type="button"
                            className="device-stage-btn"
                            onPointerDown={e => e.stopPropagation()}
                            onPointerUp={e => e.stopPropagation()}
                            onPointerMove={e => e.stopPropagation()}
                            onClick={() => setControl(true)}
                        >
                            <PlayIcon /> Resume
                        </button>
                    </div>
                )}
                {!isMobile && showStats && (
                    <DeviceStageStats
                        stats={liveStats}
                        latency={latency.reading}
                        comparison={latency.comparison}
                        onCompare={latency.compare}
                    />
                )}
                {!isMobile && fpsMode && !pointerLocked && controlEnabled && (
                    <div className="device-stage-fps-hint">
                        <CrosshairIcon /> Click the screen to capture your mouse · Esc releases it
                    </div>
                )}
                {/* A GAME HAS TAKEN THE POINTER (hidden and confined — the
                    agent's `pointer_captured`): it re-centres the pointer every
                    frame and reads raw motion, so the ordinary absolute moves
                    cannot turn its camera. Game mode can, and the button
                    switches it on AND captures the mouse in one click — the
                    click is the gesture pointer lock needs. Inside the input
                    surface, so its pointer events stop here (the hop chips'
                    rule): pressing it must not also click the remote game. */}
                {!isMobile && session.pointerCaptured && !fpsMode && controlEnabled
                    && !session.inputBlocked && !session.secureDesktop && !session.reconnecting && !session.viewOnly && (
                    <div className="device-stage-capture-hint" role="status">
                        <CrosshairIcon />
                        <span>
                            A game on {session.peerName?.trim() || 'that computer'} has taken the
                            mouse pointer. Game mode sends your mouse&rsquo;s movement so you can look around.
                        </span>
                        <button
                            type="button"
                            className="device-stage-btn"
                            onPointerDown={e => e.stopPropagation()}
                            onPointerUp={e => e.stopPropagation()}
                            onPointerMove={e => e.stopPropagation()}
                            onClick={enterGameMode}
                        >
                            Use Game mode
                        </button>
                    </div>
                )}
                {/* MONITOR-HOP: you have panned to the end of this screen and
                    there is another one that way. A chip, not a gesture —
                    reading is panning to an edge, and the version that
                    inferred intent from blocked pan travel switched screens
                    constantly while someone was simply reading a line to its
                    end. This does nothing until tapped, and says where it
                    goes, which the gesture never could. */}
                {edgeHops.map((hop: EdgeHop) => {
                    const label = session.monitors.find(m => m.id === hop.neighbourId)?.label
                        ?? `Screen ${hop.neighbourId}`;
                    // On the touch layout the chip is the arrow alone (the
                    // name filled 42% of a phone's width over the picture,
                    // DeviceStage.css says more); the name stays its
                    // accessible name, and its title for a long name the
                    // desktop pill cuts short. It slides along its edge when
                    // a floating control covers its spot (placeHopArrows).
                    const shift = isMobile ? hopShift[hop.dir] ?? 0 : 0;
                    return (
                        <button
                            key={hop.dir}
                            type="button"
                            className={`device-stage-hop device-stage-hop-${hop.dir}${isMobile ? ' device-stage-hop-compact' : ''}`}
                            aria-label={`Show ${label}`}
                            title={isMobile ? undefined : `Show ${label}`}
                            data-hop-dir={hop.dir}
                            data-hop-shift={shift}
                            style={shift ? { '--hop-shift': `${shift}px` } as React.CSSProperties : undefined}
                            // THE TAP IS FOR THE CHIP, NOT THE REMOTE MACHINE.
                            // This sits inside the input surface, whose own
                            // pointer handlers turn a single contact into a
                            // move+down on the far desktop — so without
                            // stopping the bubble, tapping "go next door" also
                            // clicks whatever happens to be under the chip
                            // over there. Measured, not theorised: with these
                            // removed the test next door sees move/down/up go
                            // out, which is what it is there to notice.
                            // A FINGER'S PRESS TAKES NO FOCUS either: its
                            // compatibility mousedown would focus this button
                            // (Android does), taking it from the keyboard
                            // bar's field and leaving the IME typing into
                            // nothing once the hop unmounts the arrow — the
                            // surface and the pinned keys refuse it the same
                            // way. The click still comes.
                            onPointerDown={e => {
                                e.stopPropagation();
                                if (e.pointerType !== 'mouse') e.preventDefault();
                            }}
                            onPointerUp={e => e.stopPropagation()}
                            onPointerMove={e => e.stopPropagation()}
                            onClick={() => hopToNeighbour(hop)}
                        >
                            <span className="device-stage-hop-icon" aria-hidden="true">
                                {hop.dir === 'up' ? <ChevronUpIcon />
                                    : hop.dir === 'down' ? <ChevronDownIcon />
                                        : <ChevronRightIcon />}
                            </span>
                            <span className="device-stage-hop-label">{label}</span>
                        </button>
                    );
                })}

            </div>

            {!isMobile && (
                <div className="device-stage-hint">
                    <kbd>Ctrl+Alt+Home</kbd> pauses control · <kbd>Ctrl+Alt+End</kbd> sends Ctrl+Alt+Del ·
                    {' '}<kbd>Ctrl+Alt+Enter</kbd> fullscreen · every other key, Esc included, goes to that computer
                </div>
            )}

            {/* The virtual mouse pad rides the same switch as the virtual
                cursor dot: Left/Middle/Right + scroll buttons,
                because the trackpad gestures have no middle click, no
                right-drag, and no hold-while-steering. */}
            {isMobile && isMouseMode && showVirtualMouse && (
                <DeviceStageVirtualMouse onButton={padButton} onWheel={padWheel} />
            )}

            {/* The pinned keys: on a phone in either mode, and on a desktop
                too (keys its own computer keeps for itself, a shortcut held
                with one hand). Not on a view-only share or a paused session,
                where nothing they press would land. */}
            {showPins && controlEnabled && !session.viewOnly && (
                <DeviceStagePinnedKeys pins={pins} onKey={pinKey} onSas={pinSas} />
            )}
            {pinsEditorOpen && (
                <DeviceStagePinnedKeysEditor
                    pins={pins}
                    onChange={updatePins}
                    show={showPins}
                    onShow={setShowPinsRemembered}
                    peerName={session.peerName}
                    onClose={() => setPinsEditorOpen(false)}
                />
            )}

            {/* Errors on mobile too. All three render inside the DESKTOP
                toolbar, which is behind `!isMobile` — so a phone changing
                quality got no feedback at all, on the surface where the quality
                control is most likely to be used.

                EVERY present message, not the first: this used to pick
                `qualityError ?? clipboardNote ?? session.error`, and the More
                menu sets a note on every tap that nothing clears — so the
                host's honest refusal (input-failed / power-failed / a privacy
                failure, all written to session.error) sat permanently behind
                "Ctrl+Alt+Del sent". The desktop bar shows all three as
                separate spans; the phone now does the same.
                Paused, it goes above the paused banner and the arrow lifted
                over it (DeviceStage.css, .over-paused). */}
            {isMobile && (session.error || qualityError || clipboardNote || session.powerNotice || windowLine) && (
                <div className={`device-stage-mobile-error${controlEnabled ? '' : ' over-paused'}`} role="status">
                    {windowLine && <span className="dse-note" data-testid="window-note">{windowLine}</span>}
                    {qualityError && <span className="dse-bad">{qualityError}</span>}
                    {clipboardNote && <span className="dse-note">{clipboardNote}</span>}
                    {session.powerNotice && <span className="dse-note">{session.powerNotice}</span>}
                    {session.error && <span className="dse-bad">{session.error}</span>}
                </div>
            )}
            
            {isMobile && toolbarCollapsed && (
                <MobileToolbarToggle onExpand={() => setToolbarCollapsed(false)} />
            )}
            
            {isMobile && !toolbarCollapsed && (
                <MobileToolbar
                    session={session}
                    onCloseSession={() => endSession(session.id, 'you disconnected')}
                    activeMenu={activeMobileMenu}
                    setActiveMenu={setActiveMobileMenu}
                    onKeyboard={onKeyboardButton}
                    onCollapse={() => setToolbarCollapsed(true)}
                    onMinimize={minimizeStage}
                    onHeight={setToolbarH}
                    strip={session.activeWindow ? (
                        <div className="dswp-strip" data-testid="window-strip">
                            <ShownWindowLabel session={session} />
                            <button
                                type="button"
                                className="dswp-strip-btn"
                                onClick={() => chooseWindow(session.id, null)}
                            >
                                Whole screen
                            </button>
                        </div>
                    ) : undefined}
                />
            )}

            {/* A tap outside an open menu closes it — on the backdrop, never
                on the surface, because the surface forwards every pointerdown
                to the host as real input; a document-level listener could
                close the menu but could not stop that. Dismissal happens on
                pointerUP, not pointerdown: React removes the backdrop
                synchronously, so a pointerdown-dismiss left the surface bare
                for the rest of the gesture and a SECOND finger landing a
                moment later became a first-class tracked contact — a real
                click on the host from a tap that was meant to close a menu.
                Held until the up, every finger of the gesture lands on the
                backdrop; the orphaned ups that follow the unmount hit the
                surface with no tracked down and are inert on both input
                paths. preventDefault on both events stops the synthetic
                click a touch would otherwise emit. 'keyboard' is deliberately
                NOT dismissed this way: it is a typing surface, and the user
                must be able to tap the remote screen to place a caret while
                it is up. */}
            {isMobile
                && activeMobileMenu !== null
                && activeMobileMenu !== 'keyboard' && (
                <div
                    className="device-stage-mobile-menu-backdrop"
                    onPointerDown={e => {
                        e.preventDefault();
                        e.stopPropagation();
                    }}
                    onPointerUp={e => {
                        e.preventDefault();
                        e.stopPropagation();
                        setActiveMobileMenu(null);
                    }}
                />
            )}

            {isMobile && activeMobileMenu === 'more' && (
                <MoreMenu
                    session={session}
                    onClose={() => setActiveMobileMenu(null)}
                    onOpenFiles={() => setShowFiles(true)}
                    onOpenPins={() => setPinsEditorOpen(true)}
                    onNotice={setClipboardNote}
                    controlEnabled={controlEnabled}
                />
            )}
            
            {isMobile && activeMobileMenu === 'monitor' && (
                <MonitorMenu 
                    session={session} 
                    onClose={() => setActiveMobileMenu(null)} 
                    fitResolution={fitResolution}
                    setFitResolution={setFitResolutionRemembered}
                    onPickWindow={controlEnabled ? () => { setActiveMobileMenu(null); setWindowPickerOpen(true); } : undefined}
                />
            )}
            
            {isMobile && activeMobileMenu === 'mouse' && (
                <MouseMenu
                    isMouseMode={isMouseMode}
                    setMouseMode={setMouseModeRemembered}
                    showVirtualMouse={showVirtualMouse}
                    setShowVirtualMouse={setShowVirtualMouseRemembered}
                    followCursor={followCursor}
                    setFollowCursor={setFollowCursorRemembered}
                    followCaret={followCaret}
                    setFollowCaret={setFollowCaretRemembered}
                    autoKeyboard={autoKeyboard}
                    setAutoKeyboard={setAutoKeyboardRemembered}
                    onCopyDiagnostics={() => void copyDiagnostics()}
                />
            )}
            
            {/* THROUGH `send`, NOT `sendInput`.
                The overlay used to call the transport directly, which walked
                straight past the `controlEnabled` gate: tapping "Pause control"
                put up the paused banner while every keystroke still landed on
                the remote machine. A control that says it is off has to be off.
                It also means Escape — which is the keyboard shortcut for
                pausing — can no longer ship one last keystroke to the host on
                its way out. */}
            {isMobile && activeMobileMenu === 'keyboard' && (
                <KeyboardOverlay
                    send={send}
                    holdKey={overlayHoldKey}
                    onHeight={setKeyBarH}
                    raiseToken={kbRaiseToken}
                    // Only a MEASURED "up" (the native plugin, or a real
                    // visual-viewport shrink) may veto the re-focus fallback:
                    // the 'assumed' tier pins visible:true for the session on
                    // exactly the APKs without the native show, which would
                    // make the fallback that exists for them unreachable.
                    imeVisible={kbInset.visible && kbInset.source !== 'assumed'}
                    heldElsewhere={pinHeldCodes}
                />
            )}
            
            {windowPickerOpen && session.windowsSupported && (
                <DeviceStageWindowPicker session={session} touch={isMobile} onClose={() => setWindowPickerOpen(false)} />
            )}
            {showFiles && <DeviceFileManager sessionId={session.id} onClose={() => setShowFiles(false)} />}
            {typeText !== null && (
                <DeviceStageTypeText
                    peerName={session.peerName}
                    initial={typeText}
                    onType={typeOnRemote}
                    onClose={() => setTypeText(null)}
                />
            )}
        </div>
    );
}
