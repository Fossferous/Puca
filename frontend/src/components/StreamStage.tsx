import { useState, useEffect, useLayoutEffect, useRef, useCallback, useSyncExternalStore, type MouseEvent as ReactMouseEvent, type ReactNode } from 'react';
import { createPortal } from 'react-dom';
import { onUserGesture } from '../utils/onUserGesture';
import {
    subscribeToStreamState,
    getSelectedStreams,
    getStreamData,
    getAllStreamers,
    deselectStream,
    selectStream,
    stopOwnScreenShare,
    getCurrentStreamingUserId,
    notifyStreamStateChange,
    globalSpeakingUsers,
    subscribeToSpeaking,
    getAllVoiceUsers,
} from './voiceState';
import {
    getStreamVolumes,
    getStreamMutes,
    setStreamVolume,
    setStreamMuted,
    getAttenuation,
    setAttenuation,
    type AttenuationSettings,
    DEFAULT_STREAM_VOLUME,
    MAX_STREAM_VOLUME,
    STREAM_VOLUME_STEP,
    seedStreamVolumes,
    streamGain,
    streamVolumeKeyStep,
} from './streamVolumeStore';
import {
    requestControl,
    stopControlling,
    sendControlEvent,
    subscribeControl,
    getControlState,
    offerControl,
    computeRmoveScale,
    getControlHostCapture,
    getControlHostKind,
    MAX_TEXT_EVENT,
    type ControlState,
} from '../api/remoteControl';
import { isMobile, isTauri, RC_ENABLED } from '../api/platform';
import { outputGain, applyOutputDevice, applyOutputDeviceToContext } from './settingsStore';
import { claimStageAudio } from './streamAudioRouting';
import { requestShareQualityPanel } from '../api/rtc/shareHealthLive';
import { sfuManager } from '../api/rtc/sfuManager';
import { useStreamStore } from '../stores/streamStore';
import {
    ActivityIcon, ArrowLeftIcon, ChatIcon, CloseIcon, CrosshairIcon, SlidersIcon, FullscreenExitIcon, FullscreenIcon, GamepadIcon, GridIcon,
    HomeIcon, KeyboardIcon, LiveDotIcon, MegaphoneIcon, MonitorIcon, PendingIcon, PopOutIcon, RecentsIcon, ScreenIcon, SpeakerIcon,
    SpeakerOffIcon, StopIcon, StopSharingIcon,
} from './Icons';
import { pipSupported } from './streamPopout.utils';
import { osWindowsSupported } from './streamOsWindows';
import { CameraRail } from './CameraRail';
import { StreamStatsOverlay } from './StreamStatsOverlay';
import { docPipSupported } from './streamDocPip';
import './StreamStage.css';
import {
    FPS_SENS_MAX, FPS_SENS_MIN, FPS_SENS_STEP,
    fmtSens, loadFpsMode, loadFpsSens, saveFpsMode, saveFpsSens,
} from '../utils/fpsSens';
import { installBackgroundResumeAll } from './deviceStageResume';
import { enterMediaFullscreen, holdBareFullscreen } from './mediaFullscreen';
import {
    CHROME_HIDE_MS, inTakeoverControls, publishTakeover, usePhoneSideways, type StreamTakeover,
} from './streamTakeover';
import { interceptBack } from '../api/mobileApp';
import { phoneKeyText, phoneDropsKey, macKeyboard } from './phoneKeyText';
import { useBackClose } from '../hooks/useBackClose';
import { useCoversChat } from './chatCover';

const MOBILE = isMobile();

// FPS-mode mouse sensitivity + toggle persistence live in utils/fpsSens,
// SHARED with DeviceStage so the two viewers cannot drift.

/** A touch screen: the primary pointer is coarse (iPhone, iPad, Android), so
 *  a stream's menu is hard to reach (no right-click; a long press at best,
 *  which not every browser turns into one). An iPad with a trackpad
 *  reads fine, and keeps the menu. Followed live (a tablet detached from its
 *  keyboard). */
const COARSE_POINTER = '(pointer: coarse)';
function coarsePointerQuery(): MediaQueryList | null {
    try {
        return typeof window !== 'undefined' && typeof window.matchMedia === 'function'
            ? window.matchMedia(COARSE_POINTER) : null;
    } catch {
        return null;
    }
}
function subscribeCoarsePointer(onChange: () => void): () => void {
    const q = coarsePointerQuery();
    if (!q || typeof q.addEventListener !== 'function') return () => {};
    q.addEventListener('change', onChange);
    return () => q.removeEventListener('change', onChange);
}
function useCoarsePointer(): boolean {
    return useSyncExternalStore(subscribeCoarsePointer, () => coarsePointerQuery()?.matches === true, () => false);
}

/** The element in fullscreen, if any: a TILE goes fullscreen on Android, an
 *  iPad and a desktop (mediaFullscreen.ts route 1; an iPad's Safari may only
 *  have the prefixed API). Overlays must open inside it, or they open under
 *  the fullscreen layer, out of sight and out of reach. */
function fullscreenElement(): Element | null {
    if (typeof document === 'undefined') return null;
    const d = document as Document & { webkitFullscreenElement?: Element | null };
    return document.fullscreenElement ?? d.webkitFullscreenElement ?? null;
}

/** One stream's Stream Volume slider: the right-click menu's and the touch
 *  volume panel's, the same control writing the same per-person level. */
function StreamVolumeSlider({ level, max, disabled, onLevel }: {
    level: number;
    max: number;
    disabled: boolean;
    onLevel: (level: number) => void;
}) {
    return (
        <div className="scm-slider-block">
            <span className="scm-label-row">
                <span className="scm-label">Stream Volume</span>
                <span className="scm-value">{level}%</span>
            </span>
            <input
                type="range"
                min={0}
                max={max}
                step={STREAM_VOLUME_STEP}
                value={level}
                aria-label="Stream Volume"
                aria-valuetext={`${level}%`}
                disabled={disabled}
                onKeyDown={(e) => {
                    const next = streamVolumeKeyStep(e, level, max);
                    if (next === null) return;
                    // Not the browser's step: its Page Up / Page Down is a
                    // tenth of the range.
                    e.preventDefault();
                    if (next !== level) onLevel(next);
                }}
                onChange={(e) => onLevel(Number(e.target.value))}
            />
        </div>
    );
}

/** The same remembered levels: the stage re-renders only when one changed. */
function sameLevels(a: Record<number, number>, b: Record<number, number>): boolean {
    const ka = Object.keys(a);
    if (ka.length !== Object.keys(b).length) return false;
    const ra = a as Record<string, number>;
    const rb = b as Record<string, number>;
    return ka.every(k => ra[k] === rb[k]);
}

/** Map a typed character (from a mobile soft keyboard) to a KeyboardEvent.code
 *  the host can inject. Covers letters/digits/space; other chars are skipped. */
function charToKeyCode(ch: string): string | null {
    if (ch === ' ') return 'Space';
    if (/^[a-zA-Z]$/.test(ch)) return 'Key' + ch.toUpperCase();
    if (/^[0-9]$/.test(ch)) return 'Digit' + ch;
    return null;
}

interface StreamStageProps {
    onBackToChat: () => void;
    /** Mobile: minimize to the docked mini-player over chat, KEEPING every
     *  selected stream. When present it replaces the header's "Back to Chat"
     *  (which deselects everything) — on a phone the stage covers the whole
     *  screen including the bottom nav, so this button is how you get to the
     *  composer without giving up the stream. Stopping a stream stays on the
     *  per-tile close button. */
    onMinimize?: () => void;
    /** Which stream (if any) is popped out into the OS picture-in-picture
     *  window, and the toggle for it. Optional: absent → no control. */
    poppedStreams?: number[];
    onTogglePopout?: (userId: number) => void;
    /** Whose tiles to mirror in the camera rail — your own camera, and nobody
     *  else's. Optional so the rail simply mirrors nothing if a caller has not
     *  been updated. */
    currentUserId?: number;
}

/**
 * Map a client (mouse) coordinate over the stream <video> to a 0..1 position on
 * the shared surface, accounting for `object-fit: contain` letterboxing. Returns
 * null when the pointer is over the letterbox bars (outside the actual content).
 */
function normalizedOverVideo(
    video: HTMLVideoElement,
    clientX: number,
    clientY: number,
): { x: number; y: number } | null {
    const rect = video.getBoundingClientRect();
    const vw = video.videoWidth;
    const vh = video.videoHeight;
    if (!vw || !vh || rect.width === 0 || rect.height === 0) return null;
    const scale = Math.min(rect.width / vw, rect.height / vh);
    const dispW = vw * scale;
    const dispH = vh * scale;
    const offX = rect.left + (rect.width - dispW) / 2;
    const offY = rect.top + (rect.height - dispH) / 2;
    const x = (clientX - offX) / dispW;
    const y = (clientY - offY) / dispH;
    if (x < 0 || x > 1 || y < 0 || y > 1) return null;
    return { x, y };
}

// Per-stream Web Audio playback chain. Stream audio routes through
// source -> per-stream gain -> speakers, which buys us per-viewer volume
// control (including >100% boost) and smooth attenuation ducking.
// The video element stays muted — it only renders video (and acts as the
// media-element sink Chromium needs for remote tracks to flow into Web Audio).
// Deafen deliberately does NOT touch this graph: deafen silences people's
// voice, and a stream is something you chose to watch — you can deafen the
// chatter and still hear the game. Per-stream mute/volume is how you silence
// a stream.
type StreamAudioGraph = {
    source: MediaStreamAudioSourceNode;
    gain: GainNode;
    trackId: string;
};

type StreamContextMenu = {
    x: number;
    y: number;
    userId: number;
    isOwn: boolean;
};

export function StreamStage({ onBackToChat, onMinimize, poppedStreams = [], onTogglePopout, currentUserId = -1 }: StreamStageProps) {
    const [selectedStreams, setSelectedStreams] = useState<number[]>([]);
    const [streamers, setStreamers] = useState<Array<{ userId: number; username: string; stream: MediaStream | null }>>([]);
    const { focusedStreamId: focusedStream, focusMode, setFocusedStream, setFocusMode } = useStreamStore();
    const [volumes, setVolumes] = useState<Record<number, number>>(() => getStreamVolumes());
    const [mutedStreams, setMutedStreams] = useState<Set<number>>(
        () => new Set(Object.entries(getStreamMutes()).filter(([, m]) => m).map(([id]) => Number(id)))
    );
    const [attenuation, setAttenuationState] = useState<AttenuationSettings>(() => getAttenuation());
    const [ctxMenu, setCtxMenu] = useState<StreamContextMenu | null>(null);
    // Touch screens have no right-click, so that menu is hard to reach: each tile's
    // speaker button opens THIS panel instead, the stream's own Stream Volume
    // and Mute (the owner, 2026-10-26: "Add a volume button"). A fine pointer
    // keeps its menu; the keyboard reaches the panel from the tile too.
    const coarse = useCoarsePointer();
    const [volPanel, setVolPanel] = useState<{ userId: number; anchor: { top: number; bottom: number; right: number } } | null>(null);
    const volPanelRef = useRef<HTMLDivElement>(null);
    const volOpenerRef = useRef<HTMLButtonElement | null>(null);
    // Open only while its stream is watched: one that stops goes with it.
    const openVol = volPanel && selectedStreams.includes(volPanel.userId) ? volPanel : null;
    const volOpen = openVol !== null;
    // Held while it is drawn: a stream that stops takes the panel with it.
    useBackClose(() => setVolPanel(null), volOpen);
    // The element in fullscreen (a tile), where the panel and the menu must
    // open instead of <body> / the stage. Followed live, and both close when
    // it changes: a panel anchored to a button that just moved would float
    // where it was, and one left in a tile that left fullscreen would be
    // stranded under the stage.
    const [fsEl, setFsEl] = useState<Element | null>(fullscreenElement);
    // Streams showing the stats overlay (right-click → Show Stream Stats).
    const [statsFor, setStatsFor] = useState<Set<number>>(() => new Set());
    const toggleStats = (userId: number) => setStatsFor(prev => {
        const next = new Set(prev);
        if (next.has(userId)) next.delete(userId); else next.add(userId);
        return next;
    });
    const [control, setControl] = useState<ControlState>(getControlState);
    // FPS mode: relative mouse via pointer lock (for first-person games).
    // Persisted: someone who plays through this regularly should not have to
    // rediscover the Game mode button every session.
    const [fpsMode, setFpsMode] = useState(loadFpsMode);
    // Whether pointer lock is currently held (drives the "click to capture" hint).
    const [pointerLocked, setPointerLocked] = useState(false);
    // FPS-mode sensitivity multiplier (0.25..4, persisted).
    const [fpsSens, setFpsSens] = useState<number>(loadFpsSens);
    // Mobile: show an on-screen keyboard to type into the controlled machine.
    const [mobileKb, setMobileKb] = useState(false);
    // Web Audio failed → drive the video element's own audio instead (no boost).
    const [audioFallback, setAudioFallback] = useState(false);
    const videoRefs = useRef<Map<number, HTMLVideoElement>>(new Map());
    // FPS mode: mouse buttons whose 'down' we actually relayed, so onPointerUp
    // sends the matching 'up' even if the pointer lock dropped in between —
    // otherwise the host's physical button would stay held.
    const fpsPressed = useRef<Set<number>>(new Set());
    // Keys relayed as DOWN and not yet released, so we can release them if the
    // viewer loses focus (see the release-all effect).
    const heldKeys = useRef<Set<string>>(new Set());
    const audioCtxRef = useRef<AudioContext | null>(null);
    // Settles once audioCtxRef's context is on the Output Device chosen in
    // Settings. A new graph joins the speakers only after it: the context is
    // born on the OS default, so connecting at once played the start of the
    // stream there.
    const sinkRoutedRef = useRef<Promise<void>>(Promise.resolve());
    const graphsRef = useRef<Map<number, StreamAudioGraph>>(new Map());
    const duckedRef = useRef(false);
    const menuRef = useRef<HTMLDivElement>(null);
    const stageRef = useRef<HTMLDivElement>(null);
    // The stream filling the screen INSIDE the app (mediaFullscreen.ts route
    // 3): where neither the element nor the system player can go fullscreen.
    const [appFullscreenRaw, setAppFullscreen] = useState<number | null>(null);
    // It ends with its stream: closing the last tile must not leave an empty
    // black screen over the app, and the same person sharing again later must
    // not reopen it fullscreen unasked (state adjusted during render).
    if (appFullscreenRaw !== null && !selectedStreams.includes(appFullscreenRaw)) {
        setAppFullscreen(null);
    }
    const appFullscreen = appFullscreenRaw !== null && selectedStreams.includes(appFullscreenRaw)
        ? appFullscreenRaw : null;
    // A phone held sideways: the stage takes the whole screen
    // (streamTakeover.ts; the DEVICE turning, never the viewport's shape).
    const phoneLandscape = usePhoneSideways();
    const takeover: StreamTakeover = appFullscreen !== null ? 'fullscreen' : phoneLandscape ? 'landscape' : null;
    // A control session on the stage: its Stop must always be in reach, and a
    // tap on the picture is a click on the other computer, not "hide".
    const controllingNow = control.controlling?.status === 'active';
    // Taking over the screen, the controls are an overlay a tap shows and
    // hides, like any video player's; they hide by themselves after a while.
    // They are back each time a takeover starts (state adjusted during render,
    // React's pattern for "reset when a value changes").
    const [chromeHidden, setChromeHidden] = useState(false);
    const [chromeKick, setChromeKick] = useState(0);
    const [prevTakeover, setPrevTakeover] = useState<StreamTakeover>(takeover);
    if (prevTakeover !== takeover) {
        setPrevTakeover(takeover);
        setChromeHidden(false);
    }
    const chromeOff = takeover !== null && chromeHidden && !controllingNow;

    // Gain for a stream = its level on the loudness curve × mute × attenuation
    // ducking × master. The ONE formula: the slider and mute handlers use it
    // too, because they run before the new volume/mute reaches state (so
    // targetGain would read the old one). Each used to re-derive it without
    // the master, aiming the gain at the un-mastered level until the next
    // applyGain overwrote it. StreamAudioHost applies the same curve
    // (streamAudioRouting.ts, streamAudioHostCore.ts); the ducking is this
    // view's alone.
    const gainFor = useCallback((level: number, muted: boolean): number => {
        if (muted) return 0;
        const duck = duckedRef.current && attenuation.enabled ? (1 - attenuation.strength) : 1;
        // Master output volume from Settings governs everything you hear, not
        // just voice — otherwise turning it down would silence people but leave
        // a stream at full volume.
        return streamGain(level) * duck * outputGain();
    }, [attenuation]);

    // Current gain for a stream, from state.
    const targetGain = useCallback((userId: number): number =>
        gainFor(volumes[userId] ?? DEFAULT_STREAM_VOLUME, mutedStreams.has(userId)),
    [gainFor, mutedStreams, volumes]);

    // Smoothly move a stream's gain to its target (fast attack, gentle release).
    const applyGain = useCallback((userId: number, smooth = true) => {
        const graph = graphsRef.current.get(userId);
        const ctx = audioCtxRef.current;
        if (graph && ctx) {
            const t = targetGain(userId);
            if (smooth) {
                graph.gain.gain.setTargetAtTime(t, ctx.currentTime, t < graph.gain.gain.value ? 0.06 : 0.2);
            } else {
                graph.gain.gain.value = t;
            }
        }
        if (audioFallback) {
            const video = videoRefs.current.get(userId);
            if (video) {
                video.volume = Math.min(Math.max(targetGain(userId), 0), 1);
                video.muted = mutedStreams.has(userId) || userId === getCurrentStreamingUserId();
            }
        }
    }, [targetGain, audioFallback, mutedStreams]);

    const applyAllGains = useCallback(() => {
        graphsRef.current.forEach((_g, userId) => applyGain(userId));
        // The element fallback has no graphs — its <video>s carry the audio —
        // so walking graphs alone never gave them the master (or anything).
        if (audioFallback) {
            videoRefs.current.forEach((_v, userId) => {
                if (!graphsRef.current.has(userId)) applyGain(userId);
            });
        }
    }, [applyGain, audioFallback]);

    // Nothing else sets a fallback <video>'s volume until a slider moves, so
    // it started at 1 whatever the master said. Engage it at the right level
    // and keep it there as tiles, volumes, mutes and ducking change.
    useEffect(() => {
        if (audioFallback) applyAllGains();
    }, [audioFallback, applyAllGains, selectedStreams]);

    // Build/refresh the audio chain for one stream. Idempotent per track.
    const ensureStreamAudio = useCallback((userId: number, stream: MediaStream) => {
        if (userId === getCurrentStreamingUserId()) return; // own preview: always silent (the game itself is the audio)

        const track = stream.getAudioTracks()[0];
        if (!track) {
            // System audio can arrive after video (separate ontrack) — rebind then.
            stream.onaddtrack = () => notifyStreamStateChange();
            return;
        }

        try {
            let ctx = audioCtxRef.current;
            if (!ctx) {
                ctx = new AudioContext();
                audioCtxRef.current = ctx;
                // Stream audio follows Settings > Output Device like voice
                // does; without this it always played on the OS default.
                sinkRoutedRef.current = applyOutputDeviceToContext(ctx);
            }
            // 'suspended' (autoplay policy) or Safari's 'interrupted' (a call).
            if (ctx.state !== 'running' && ctx.state !== 'closed') ctx.resume().catch(() => { /* resumes on the next gesture (below) */ });

            const existing = graphsRef.current.get(userId);
            if (existing?.trackId === track.id) {
                applyGain(userId, false);
                return;
            }
            if (existing) {
                existing.source.disconnect();
                existing.gain.disconnect();
            }
            const source = ctx.createMediaStreamSource(new MediaStream([track]));
            const gain = ctx.createGain();
            source.connect(gain);
            const out = ctx.destination;
            void sinkRoutedRef.current.then(() => {
                // Replaced or torn down while routing settled: a stale gain
                // must not reach the speakers.
                if (graphsRef.current.get(userId)?.gain !== gain) return;
                try {
                    gain.connect(out);
                } catch (err) {
                    console.warn('[StreamStage] Web Audio unavailable — falling back to element audio:', err);
                    setAudioFallback(true);
                }
            });
            graphsRef.current.set(userId, { source, gain, trackId: track.id });
            applyGain(userId, false);
        } catch (err) {
            console.warn('[StreamStage] Web Audio unavailable — falling back to element audio:', err);
            setAudioFallback(true);
        }
    }, [applyGain]);

    // Subscribe to remote-control session state (viewer side).
    useEffect(() => subscribeControl(setControl), []);

    const controlActive = control.controlling?.status === 'active';
    // The host I control said it is a PHONE (remoteControl.ts HostInfo): its
    // Back / Home / Recents get buttons, typed characters go as text, and
    // Game mode (relative mouse) means nothing there.
    const phoneHost = controlActive && getControlHostKind() === 'phone';

    // Pointer-lock lifecycle. Esc (or the browser) can drop the lock at any
    // time; track it so FPS mode never silently degrades to absolute moves.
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

    // Release the lock when FPS mode turns off or the control session ends —
    // a lingering lock would trap the cursor with nowhere to send input.
    useEffect(() => {
        if (fpsMode && controlActive) return;
        if (document.pointerLockElement) document.exitPointerLock();
    }, [fpsMode, controlActive]);
    useEffect(() => {
        return () => {
            if (document.pointerLockElement) document.exitPointerLock();
        };
    }, []);

    // Release everything the host is holding when WE stop receiving input.
    // onKeyUp/onPointerUp can only fire while the overlay still has focus, so
    // alt-tabbing mid-keypress sent a key DOWN and never the up — leaving the
    // host's machine with (say) Alt physically held until the session timed
    // out. That alone made remote control feel erratic.
    useEffect(() => {
        if (!controlActive) return;
        const releaseAll = () => {
            for (const button of fpsPressed.current) {
                sendControlEvent({ t: 'up', button });
            }
            fpsPressed.current.clear();
            for (const code of heldKeys.current) {
                sendControlEvent({ t: 'key', code, down: false });
            }
            heldKeys.current.clear();
        };
        const onVisibility = () => { if (document.hidden) releaseAll(); };
        window.addEventListener('blur', releaseAll);
        document.addEventListener('visibilitychange', onVisibility);
        return () => {
            window.removeEventListener('blur', releaseAll);
            document.removeEventListener('visibilitychange', onVisibility);
            releaseAll(); // ending the session must not strand a held key either
        };
    }, [controlActive]);

    const adjustFpsSens = (delta: number) => {
        setFpsSens((s) => {
            const next = Math.min(FPS_SENS_MAX, Math.max(FPS_SENS_MIN, s + delta));
            saveFpsSens(next);
            return next;
        });
    };

    // Subscribe to stream state changes
    useEffect(() => {
        const update = () => {
            const selected = getSelectedStreams();
            const allStreamers = getAllStreamers();
            // Someone watched for the first time gets their first level now —
            // the last level set on any stream — and keeps it as their own
            // (streamVolumeStore). Never our own share's.
            const own = getCurrentStreamingUserId();
            seedStreamVolumes(selected.filter(id => id !== own));
            const levels = getStreamVolumes();
            setVolumes(prev => (sameLevels(prev, levels) ? prev : levels));
            setSelectedStreams(selected);
            setStreamers(allStreamers);

            // If focused stream is no longer available, reset
            if (focusedStream && !selected.includes(focusedStream)) {
                setFocusedStream(selected[0] || null);
            }
        };
        update(); // Initial load
        return subscribeToStreamState(update);
        // setFocusedStream is a zustand action: created once in the store's
        // initializer, and every setState in this codebase MERGES, so its
        // identity never changes (pinned in streamStore.test.ts). Listing it
        // re-runs this effect exactly as often as before - on focusedStream.
    }, [focusedStream, setFocusedStream]);

    // Attenuation: duck stream audio while anyone in voice is speaking. The
    // speaking store emits on every flip (voiceState.ts), so no poll is needed.
    useEffect(() => {
        const evaluate = () => {
            const speaking = globalSpeakingUsers.size > 0;
            if (speaking !== duckedRef.current) {
                duckedRef.current = speaking;
                applyAllGains();
            }
        };
        evaluate();
        return subscribeToSpeaking(evaluate);
    }, [applyAllGains]);

    // Output volume/device changed in Settings: re-apply to the live stream
    // audio immediately rather than at the next gain recalculation. Also on
    // devicechange — the chosen sink can vanish and return without any
    // settings change (a Bluetooth headset out of / back in range), and
    // applyOutputDevice chases it in both directions. The audible path is
    // the Web Audio context; the <video> elements only sound in the
    // audioFallback path, and are routed too so that path follows as well.
    useEffect(() => {
        const reapply = () => {
            applyAllGains();
            const ctx = audioCtxRef.current;
            if (ctx) sinkRoutedRef.current = applyOutputDeviceToContext(ctx);
            videoRefs.current.forEach(video => applyOutputDevice(video));
        };
        window.addEventListener('settingsChanged', reapply);
        navigator.mediaDevices?.addEventListener?.('devicechange', reapply);
        return () => {
            window.removeEventListener('settingsChanged', reapply);
            navigator.mediaDevices?.removeEventListener?.('devicechange', reapply);
        };
    }, [applyAllGains]);

    useEffect(() => {
        const onFullscreen = () => {
            // Escape in fullscreen is the browser's (it leaves fullscreen and
            // the page never sees the key): give the keyboard back to the
            // panel's button here, as the panel's own Escape does.
            if (volPanelRef.current?.contains(document.activeElement)) volOpenerRef.current?.focus({ preventScroll: true });
            setFsEl(fullscreenElement());
            setVolPanel(null);
            setCtxMenu(null);
        };
        document.addEventListener('fullscreenchange', onFullscreen);
        document.addEventListener('webkitfullscreenchange', onFullscreen);
        return () => {
            document.removeEventListener('fullscreenchange', onFullscreen);
            document.removeEventListener('webkitfullscreenchange', onFullscreen);
        };
    }, []);

    // The volume panel: Escape closes it and gives the keyboard back to its
    // button (and goes no further: in the in-app fullscreen, Escape would
    // also leave that); turning the phone or resizing the window closes it,
    // rather than leave it floating where its button was.
    useEffect(() => {
        if (!volOpen) return;
        const onKey = (e: KeyboardEvent) => {
            if (e.key !== 'Escape') return;
            e.stopPropagation();
            setVolPanel(null);
            volOpenerRef.current?.focus({ preventScroll: true });
        };
        const onResize = () => setVolPanel(null);
        document.addEventListener('keydown', onKey);
        window.addEventListener('resize', onResize);
        return () => {
            document.removeEventListener('keydown', onKey);
            window.removeEventListener('resize', onResize);
        };
    }, [volOpen]);

    // Place it under its button, inside the window (above the button when
    // there is no room below), before it is painted; then the slider takes
    // the keyboard, so arrows move it at once.
    useLayoutEffect(() => {
        const el = volPanelRef.current;
        if (!el || !openVol) return;
        const EDGE = 8;
        const w = el.offsetWidth;
        const h = el.offsetHeight;
        let left = openVol.anchor.right - w;
        let top = openVol.anchor.bottom + 6;
        if (top + h > window.innerHeight - EDGE) top = openVol.anchor.top - h - 6;
        left = Math.max(EDGE, Math.min(left, window.innerWidth - w - EDGE));
        top = Math.max(EDGE, Math.min(top, window.innerHeight - h - EDGE));
        el.style.left = `${left}px`;
        el.style.top = `${top}px`;
        el.dataset.placed = '';
        el.querySelector<HTMLInputElement>('input[type="range"]')?.focus({ preventScroll: true });
    }, [openVol]);

    // Close the context menu on outside click / Escape.
    useEffect(() => {
        if (!ctxMenu) return;
        const onDown = (e: MouseEvent) => {
            if (menuRef.current && !menuRef.current.contains(e.target as Node)) setCtxMenu(null);
        };
        const onKey = (e: KeyboardEvent) => { if (e.key === 'Escape') setCtxMenu(null); };
        document.addEventListener('mousedown', onDown);
        document.addEventListener('keydown', onKey);
        return () => {
            document.removeEventListener('mousedown', onDown);
            document.removeEventListener('keydown', onKey);
        };
    }, [ctxMenu]);

    // Attach streams to video elements when they become available
    // Also includes a retry interval for streams that arrive after video elements mount
    useEffect(() => {
        const bindStreams = () => {
            let hasUnboundStreams = false;
            selectedStreams.forEach(userId => {
                const data = getStreamData(userId);
                const video = videoRefs.current.get(userId);

                if (video && data?.stream) {
                    if (video.srcObject !== data.stream) {
                        console.log('[StreamStage] Binding stream for userId:', userId);
                        video.srcObject = data.stream;
                        applyOutputDevice(video); // audible in the audioFallback path
                        video.play().catch(err => console.warn('Video play failed:', err));
                    }
                    ensureStreamAudio(userId, data.stream);
                } else if (video && !data?.stream) {
                    // Stream not yet available - flag for retry
                    hasUnboundStreams = true;
                }
            });
            return hasUnboundStreams;
        };

        // Initial bind attempt
        const hasUnbound = bindStreams();

        // If any streams are unbound, poll until they arrive (max 10 seconds)
        if (hasUnbound) {
            let retries = 0;
            const maxRetries = 20; // 20 * 500ms = 10 seconds max
            const interval = setInterval(() => {
                retries++;
                const stillUnbound = bindStreams();
                if (!stillUnbound || retries >= maxRetries) {
                    clearInterval(interval);
                }
            }, 500);
            return () => clearInterval(interval);
        }
    }, [selectedStreams, streamers, ensureStreamAudio]);

    // The stage's graph context is born suspended when no click led here (a
    // stream-only account's share, auto-watched), and on an iPhone a phone
    // call leaves it 'interrupted': resume it at the next gesture, so its
    // sound starts (again) then rather than never.
    useEffect(() => onUserGesture(() => {
        const ctx = audioCtxRef.current;
        if (ctx && ctx.state !== 'running' && ctx.state !== 'closed') ctx.resume().catch(() => { /* still not allowed */ });
    }), []);

    // SAFETY NET (0.6.7). Layout is now expressed purely as CSS classes over a
    // stable element set, so a focus/grid toggle no longer unmounts anything and
    // this should never have work to do. It stays because the failure it catches
    // is silent and ugly: a <video> that any DOM mutation detached+reattached
    // pauses and paints a BLACK frame over a stream that is still live, and the
    // bind effect above cannot see it (that one only acts when srcObject
    // IDENTITY differs). Every watched tile is rendered now, so check them all.
    useEffect(() => {
        selectedStreams.forEach(userId => {
            const video = videoRefs.current.get(userId);
            const stream = getStreamData(userId)?.stream;
            if (!video || !stream) return;
            if (video.srcObject !== stream) video.srcObject = stream;
            if (video.paused) video.play().catch(() => { /* autoplay retry on gesture */ });
        });
    }, [focusMode, focusedStream, selectedStreams, streamers]);

    // Android/iOS pause every playing <video> when the app backgrounds and
    // never un-pause on return — the safety net above cannot catch it (it
    // runs on layout changes, not visibility). Same fix, same rationale as
    // the device stage (deviceStageResume.ts); reading the ref map at
    // visibility time covers whatever tiles exist by then.
    useEffect(() => installBackgroundResumeAll(() => videoRefs.current.values()), []);

    // A stream no longer watched forgets its stats overlay, so watching it
    // again starts without one.
    useEffect(() => {
        setStatsFor(prev => {
            const kept = [...prev].filter(id => selectedStreams.includes(id));
            return kept.length === prev.size ? prev : new Set(kept);
        });
    }, [selectedStreams]);

    // Tear down audio chains for streams no longer watched; close on unmount.
    useEffect(() => {
        graphsRef.current.forEach((graph, userId) => {
            if (!selectedStreams.includes(userId)) {
                graph.source.disconnect();
                graph.gain.disconnect();
                graphsRef.current.delete(userId);
            }
        });
    }, [selectedStreams]);

    useEffect(() => {
        const graphs = graphsRef.current;
        return () => {
            graphs.forEach(g => { g.source.disconnect(); g.gain.disconnect(); });
            graphs.clear();
            audioCtxRef.current?.close().catch(() => { /* already closed */ });
            audioCtxRef.current = null;
        };
    }, []);

    // While this stage is mounted its graph is THE stream audio path, and
    // StreamAudioHost (always mounted, at Chat level) goes silent — one
    // audible path per stream (streamAudioRouting.ts). Claimed in a LAYOUT
    // effect, before any passive effect can build a graph; released in a
    // PASSIVE cleanup declared AFTER the teardown above, so on unmount the
    // graph is disconnected before the host unmutes. Both setups claim only
    // if no claim is held, so StrictMode's simulated unmount/remount ends
    // with exactly one claim whichever order it re-runs the two in.
    const stageAudioRelease = useRef<(() => void) | null>(null);
    useLayoutEffect(() => {
        if (!stageAudioRelease.current) stageAudioRelease.current = claimStageAudio();
    }, []);
    useEffect(() => {
        if (!stageAudioRelease.current) stageAudioRelease.current = claimStageAudio();
        return () => {
            stageAudioRelease.current?.();
            stageAudioRelease.current = null;
        };
    }, []);

    const handleVolumeChange = (userId: number, volume: number) => {
        setVolumes(prev => ({ ...prev, [userId]: volume }));
        setStreamVolume(userId, volume);
        // applyGain reads state on next render; set immediately for responsiveness.
        const graph = graphsRef.current.get(userId);
        const ctx = audioCtxRef.current;
        if (graph && ctx && !mutedStreams.has(userId)) {
            graph.gain.gain.setTargetAtTime(gainFor(volume, false), ctx.currentTime, 0.02);
        }
        if (audioFallback) {
            const video = videoRefs.current.get(userId);
            // An element cannot boost: capped at full scale, as in applyGain.
            if (video) video.volume = Math.min(Math.max(gainFor(volume, false), 0), 1);
        }
    };

    /** Mute, unmute (`want`) or toggle. From the state it is given and the
     *  stored volume, never a render's copy: the iPhone's player calls this
     *  long after the render that handed it over. */
    const setMute = (userId: number, want?: boolean) => {
        setMutedStreams(prev => {
            const wasMuted = prev.has(userId);
            const nowMuted = want ?? !wasMuted;
            if (nowMuted === wasMuted) return prev;
            const newSet = new Set(prev);
            if (nowMuted) newSet.add(userId); else newSet.delete(userId);
            setStreamMuted(userId, nowMuted);
            const graph = graphsRef.current.get(userId);
            const ctx = audioCtxRef.current;
            if (graph && ctx) {
                graph.gain.gain.setTargetAtTime(
                    gainFor(getStreamVolumes()[userId] ?? DEFAULT_STREAM_VOLUME, nowMuted), ctx.currentTime, 0.02);
            }
            return newSet;
        });
    };
    const toggleMute = (userId: number) => setMute(userId);

    /** An overlay where it can be seen: inside the element in fullscreen
     *  while there is one, else where it is rendered. */
    const inFullscreen = (node: ReactNode) => (fsEl ? createPortal(node, fsEl) : node);

    // The slider's range and shown position, the same in the menu and the
    // panel. The shown % is the slider's position (whole steps of 1%; a level
    // converted to the loudness curve keeps its exact gain until moved). The
    // element fallback cannot boost, so it shows (and goes) no higher than 100%.
    const volumeMax = () => (audioFallback ? 100 : MAX_STREAM_VOLUME);
    const shownLevel = (userId: number) =>
        Math.round(Math.min(volumes[userId] ?? DEFAULT_STREAM_VOLUME, volumeMax()));

    /** The tile's speaker button: open THAT stream's volume panel, or close
     *  it if it is the one open. Never anything else on the tile: no focus
     *  change, no fullscreen, no play or pause (the click stops here). */
    const toggleVolPanel = (userId: number, opener: HTMLButtonElement) => {
        if (openVol?.userId === userId) {
            setVolPanel(null);
            return;
        }
        setCtxMenu(null);
        volOpenerRef.current = opener;
        const r = opener.getBoundingClientRect();
        setVolPanel({ userId, anchor: { top: r.top, bottom: r.bottom, right: r.right } });
    };

    const updateAttenuation = (next: AttenuationSettings) => {
        setAttenuationState(next);
        setAttenuation(next);
        // Re-evaluate current gains under the new settings on next tick.
        setTimeout(() => applyAllGains(), 0);
    };

    const handleCloseStream = (userId: number) => {
        deselectStream(userId, 'closed');
        if (selectedStreams.length <= 1) {
            onBackToChat();
        }
    };

    const handleBackToChat = () => {
        // Deselect all streams and go back
        selectedStreams.forEach(id => deselectStream(id, 'back-to-chat'));
        onBackToChat();
    };

    const requestFullscreen = (userId: number) => {
        if (appFullscreen === userId) { setAppFullscreen(null); return; }
        const video = videoRefs.current.get(userId) ?? null;
        // Fullscreen the tile (not the bare <video>) so the control-capture
        // overlay stays on top; otherwise you couldn't control while fullscreen.
        // Where only the bare <video> can go (iPhone), the system player takes
        // it; where nothing can, the stage fills the screen itself.
        // Stream audio is this stage's Web Audio graph, not the <video>: keep
        // it running through the iPhone's player, which can interrupt it.
        const resumeAudio = () => {
            const ctx = audioCtxRef.current;
            if (ctx && ctx.state !== 'running' && ctx.state !== 'closed') ctx.resume().catch(() => { /* next gesture */ });
        };
        resumeAudio(); // inside the tap, while it is allowed
        enterMediaFullscreen(video?.parentElement ?? null, video, {
            fallback: () => setAppFullscreen(userId),
            onVideoBegin: resumeAudio,
            onVideoExit: resumeAudio,
            // The system player's speaker button, on a stream muted here.
            onUnmuteRequest: () => setMute(userId, false),
        });
    };

    /** A tap on the picture shows or hides the takeover's controls. */
    const onStageTap = (e: ReactMouseEvent) => {
        if (!takeover || controllingNow) return;
        const t = e.target as HTMLElement;
        if (t.closest('button, a, input, select, textarea, .stream-context-menu, .stream-volume-panel, .stream-volume-backdrop, .control-capture, .quality-menu, .stream-stats-overlay, .is-thumb, .camera-rail')) return;
        setChromeHidden(h => !h);
    };

    // Who is on the STAGE right now. Focus mode always has one: falling back to
    // the first selected stream matters because `focusedStream` is null until
    // you click a tile, and the layout would otherwise have no stage at all.
    // The stream in the in-app fullscreen is on it while it is there (the
    // Android app's only fullscreen; its menu can fullscreen a filmstrip
    // thumb): a thumb's role kept its buttons, Exit fullscreen among them,
    // hidden, the picture at 75%, a control session's capture surface off it
    // and the SFU on its low layer. Leaving gives the stage back.
    const stageUser = focusMode ? (appFullscreen ?? focusedStream ?? selectedStreams[0] ?? null) : null;

    // SFU layer hint (§5.2 of the SFU design): the focused stream pulls the HIGH
    // simulcast layer, everything in the grid stays LOW/MEDIUM. No-op on mesh
    // calls. Grid view focuses nobody — every tile stays at grid quality.
    // Keyed on the EFFECTIVE stage user, not the raw `focusedStream`: with the
    // fallback above, focus mode can show someone big while `focusedStream` is
    // still null, and asking the SFU for no focus would leave that tile on the
    // low layer — a big blurry stage.
    // MUST sit above the early return below — hooks run unconditionally every
    // render (Rules of Hooks), or React errors when the stream list empties.
    useEffect(() => {
        sfuManager.setFocusedRemote(stageUser);
    }, [stageUser]);

    // The takeover, on <html> for the stylesheet: before paint, so a phone
    // turned sideways never shows a frame of the squashed chat layout.
    useLayoutEffect(() => publishTakeover(takeover, chromeOff, controllingNow), [takeover, chromeOff, controllingNow]);
    // The Android app's in-app fullscreen is the stream alone: nothing of
    // Púca's over it and the system bars away (mediaFullscreen.ts route 0).
    const inAppFullscreen = appFullscreen !== null;
    useLayoutEffect(() => (inAppFullscreen ? holdBareFullscreen() : undefined), [inAppFullscreen]);
    // The app's own fullscreen is over the whole window, the chat's messages
    // with it (chatCover.ts; the browser's own fullscreen is counted there).
    useCoversChat(inAppFullscreen);

    // The controls hide themselves after a while — never while a menu or the
    // volume panel is open, a control session needs its Stop button in reach,
    // or the keyboard is on one of them (a hidden control would drop that
    // focus to the page).
    useEffect(() => {
        if (!takeover || chromeHidden || ctxMenu || volOpen || controllingNow) return;
        const t = setTimeout(() => {
            const a = document.activeElement;
            let keyboardOnControl = false;
            try { keyboardOnControl = !!a && a !== document.body && inTakeoverControls(a) && a.matches(':focus-visible'); } catch { /* engine without :focus-visible */ }
            if (keyboardOnControl) setChromeKick(k => k + 1);
            else setChromeHidden(true);
        }, CHROME_HIDE_MS);
        return () => clearTimeout(t);
    }, [takeover, chromeHidden, ctxMenu, volOpen, controllingNow, chromeKick]);

    // Interaction anywhere in the takeover's controls keeps them up: a touch
    // (the voice bar is portaled outside the stage, so the document listens),
    // a key, or focus arriving on one. A key while they are hidden brings
    // them back, so the keyboard and a screen reader can always reach them.
    useEffect(() => {
        if (!takeover) return;
        const kick = () => setChromeKick(k => k + 1);
        const show = () => { setChromeHidden(false); kick(); };
        const onFocus = (e: FocusEvent) => { if (inTakeoverControls(e.target as Element)) show(); };
        const onKey = (e: KeyboardEvent) => {
            // Hidden controls cannot take focus, so Tab's own move would skip
            // them all: it shows them and lands on the first one instead.
            if (e.key === 'Tab' && document.documentElement.dataset.streamChrome === 'hidden') {
                e.preventDefault();
                show();
                setTimeout(() => stageRef.current?.querySelector<HTMLElement>('button:not([disabled])')?.focus(), 0);
                return;
            }
            show();
        };
        document.addEventListener('pointerdown', kick, true);
        document.addEventListener('keydown', onKey, true);
        document.addEventListener('focusin', onFocus, true);
        return () => {
            document.removeEventListener('pointerdown', kick, true);
            document.removeEventListener('keydown', onKey, true);
            document.removeEventListener('focusin', onFocus, true);
        };
    }, [takeover]);

    // Android's BACK leaves the in-app fullscreen first, as it does a video's
    // (api/mobileApp.ts interceptBack; nothing on the web or the desktop).
    useEffect(() => {
        if (appFullscreen === null) return;
        return interceptBack(() => setAppFullscreen(null));
    }, [appFullscreen]);

    // Escape leaves the in-app fullscreen, as it leaves the real one.
    useEffect(() => {
        if (appFullscreen === null) return;
        const onKey = (e: KeyboardEvent) => { if (e.key === 'Escape') setAppFullscreen(null); };
        window.addEventListener('keydown', onKey);
        return () => window.removeEventListener('keydown', onKey);
    }, [appFullscreen]);

    // If no streams selected, nothing to show
    if (selectedStreams.length === 0) {
        return (
            <div className="stream-stage-empty">
                <div className="empty-message">
                    <span className="empty-icon"><ScreenIcon size={48} /></span>
                    <p>No streams to display</p>
                    <button className="back-to-chat-btn" onClick={onBackToChat}>
                        Back to Chat
                    </button>
                </div>
            </div>
        );
    }

    const streamCount = selectedStreams.length;
    // People who are live but that you have not started watching. They become
    // "Watch" cards at the end of the filmstrip.
    const unwatched = streamers.filter(s => !selectedStreams.includes(s.userId));
    // Focus mode shows a filmstrip under the stage: the OTHER watched tiles
    // (same elements, just smaller) plus those Watch cards.
    const hasStrip = focusMode && (streamCount > 1 || unwatched.length > 0);
    // Offer focus whenever the strip would have something in it. Gating this on
    // watched streams alone hid the toggle exactly when someone new went live
    // while you were watching one person — so their Watch card was unreachable.
    const canFocus = streamCount > 1 || unwatched.length > 0;

    return (
        <div
            ref={stageRef}
            className={`stream-stage${takeover ? ' is-takeover' : ''}`}
            onClick={onStageTap}
        >
            {/* Slim header */}
            <div className="stream-stage-header">
                <div className="stream-stage-title">
                    <span className="live-indicator"><LiveDotIcon /> LIVE</span>
                    <span className="stream-count">{streamCount} stream{streamCount > 1 ? 's' : ''}</span>
                </div>
                <div className="stream-stage-controls">
                    {/* Controls for a LIVE control session live here, not in the
                        tile's hover header: the input-capture overlay covers the
                        whole tile (same stacking context, same z-index, rendered
                        later), so those buttons were visible but unclickable —
                        every click went to the remote machine. This strip is
                        above the grid and never overlaps the video, so it can't
                        create a dead zone over the remote screen either. */}
                    {control.controlling?.status === 'active' && (
                        <>
                            <button
                                className="stop-controlling-btn"
                                onClick={stopControlling}
                                title="Stop controlling this screen"
                            >
                                <StopIcon /> Stop controlling {control.controlling.username}
                            </button>
                            {MOBILE && (
                                <button
                                    className={`toggle-view-btn ${mobileKb ? 'focus' : 'grid'}`}
                                    onClick={() => setMobileKb(k => !k)}
                                    title={mobileKb ? 'Hide keyboard' : 'Show keyboard'}
                                >
                                    <KeyboardIcon /> {mobileKb ? 'Typing' : 'Type'}
                                </button>
                            )}
                            {!MOBILE && (
                                <button
                                    className={`toggle-view-btn ${fpsMode ? 'focus' : 'grid'}`}
                                    onClick={() => setFpsMode(f => { saveFpsMode(!f); return !f; })}
                                    title="Game mode: relative mouse (pointer lock)"
                                >
                                    <CrosshairIcon /> {fpsMode ? 'Game mode on' : 'Game mode'}
                                </button>
                            )}
                            {!MOBILE && fpsMode && (
                                <span className="fps-sens">
                                    <button
                                        className="tile-btn"
                                        onClick={() => adjustFpsSens(-FPS_SENS_STEP)}
                                        disabled={fpsSens <= FPS_SENS_MIN}
                                        title="Game mode: lower mouse sensitivity"
                                    >
                                        −
                                    </button>
                                    <span className="fps-sens-value" title="Game mode mouse sensitivity">
                                        {fmtSens(fpsSens)}
                                    </span>
                                    <button
                                        className="tile-btn"
                                        onClick={() => adjustFpsSens(FPS_SENS_STEP)}
                                        disabled={fpsSens >= FPS_SENS_MAX}
                                        title="Game mode: raise mouse sensitivity"
                                    >
                                        +
                                    </button>
                                </span>
                            )}
                        </>
                    )}
                    {canFocus && (
                        <button
                            className={`toggle-view-btn ${focusMode ? 'focus' : 'grid'}`}
                            onClick={() => {
                                // Entering focus with nobody spotlighted yet:
                                // adopt the first watched stream so the stage is
                                // never empty and the SFU layer hint has a
                                // target (the render falls back the same way).
                                if (!focusMode && focusedStream === null) {
                                    setFocusedStream(selectedStreams[0] ?? null);
                                }
                                setFocusMode(!focusMode);
                            }}
                            title={focusMode ? 'Switch to Grid View' : 'Switch to Focus View'}
                        >
                            {focusMode ? <><GridIcon /> Grid</> : <><MonitorIcon /> Focus</>}
                        </button>
                    )}
                    {selectedStreams.includes(getCurrentStreamingUserId() ?? -1) && (
                        <button
                            className="stop-watching-btn"
                            onClick={() => {
                                // Ends our share and takes only OUR stream off
                                // the stage (VoicePanel's stopMyScreenShare ->
                                // dropOwnStream); back to the chat only if
                                // nothing else is being watched.
                                stopOwnScreenShare();
                                if (getSelectedStreams().length === 0) onBackToChat();
                            }}
                            title="Stop sharing your screen"
                        >
                            <StopSharingIcon /> Stop Sharing
                        </button>
                    )}
                    {onMinimize ? (
                        <button
                            className="back-to-chat-btn"
                            onClick={onMinimize}
                            title="Keep watching in a mini player over chat"
                        >
                            <ChatIcon /> Chat
                        </button>
                    ) : (
                        <button className="back-to-chat-btn" onClick={handleBackToChat}>
                            ← Back to Chat
                        </button>
                    )}
                </div>
            </div>

            {/* Stream Grid.
                EVERY watched stream is rendered here, in every layout. Grid vs
                focus, and which tile is on the stage, are expressed ONLY as
                class names — so no <video> is ever mounted, unmounted or moved
                between parents by a layout change. That is the whole point: a
                remounted (or merely reparented) <video> pauses and paints a
                black frame over a live stream, which is the "tile went black
                after moving around the UI" bug. Rendering a subset here is what
                caused it. Do not reintroduce a filtered list, and do not wrap
                the thumbnails in their own container — moving a tile between
                two JSX parents unmounts it just as surely. */}
            <div className={`stream-grid ${focusMode ? `focus-mode${hasStrip ? ' has-strip' : ''}` : `grid-${Math.min(streamCount, 8)}`}`}>
                {selectedStreams.map(userId => {
                    const data = getStreamData(userId);
                    if (!data) return null;
                    const isOwnStream = userId === getCurrentStreamingUserId();
                    // Filmstrip thumbnail: same element, ~176px wide.
                    const isThumb = focusMode && stageUser !== userId;
                    const isMuted = mutedStreams.has(userId);
                    const volume = volumes[userId] ?? DEFAULT_STREAM_VOLUME;
                    const elementMuted = isOwnStream || !audioFallback ? true : isMuted;

                    return (
                        <div
                            key={userId}
                            className={[
                                'stream-tile',
                                focusedStream === userId ? 'focused' : '',
                                // Tile ROLE is a class, never a different place
                                // in the tree. CSS `order` floats the stage to
                                // the top of the flex container without the DOM
                                // node moving at all.
                                focusMode ? (isThumb ? 'is-thumb' : 'is-stage') : '',
                                appFullscreen === userId ? 'is-app-fullscreen' : '',
                            ].filter(Boolean).join(' ')}
                            onClick={() => focusMode && setFocusedStream(userId)}
                            onContextMenu={(e) => {
                                e.preventDefault();
                                setVolPanel(null);
                                setCtxMenu({ x: e.clientX, y: e.clientY, userId, isOwn: isOwnStream });
                            }}
                        >
                            {/* Hover overlay: name top-left, quick controls top-right */}
                            <div className="stream-tile-header">
                                <span className="streamer-name">
                                    <span className="live-dot" /> {data.username}{isOwnStream ? ' (you)' : ''}
                                </span>
                                <div className="stream-tile-controls">
                                    {/* Touch: the speaker opens THIS stream's volume panel
                                        (level and Mute; no right-click there to reach the
                                        menu). A mouse keeps the one-click mute, and the
                                        keyboard gets the panel's opener beside it, out of
                                        sight until it has focus. */}
                                    {!isOwnStream && (coarse ? (
                                        <button
                                            className={`tile-btn tile-vol ${isMuted ? 'active' : ''}`}
                                            onClick={(e) => { e.stopPropagation(); toggleVolPanel(userId, e.currentTarget); }}
                                            title="Stream volume"
                                            aria-label={`${data.username}: stream volume`}
                                            aria-haspopup="dialog"
                                            aria-expanded={openVol?.userId === userId}
                                        >
                                            {isMuted ? <SpeakerOffIcon /> : volume > 100 ? <MegaphoneIcon /> : <SpeakerIcon />}
                                        </button>
                                    ) : (
                                        <>
                                            <button
                                                className={`tile-btn ${isMuted ? 'active' : ''}`}
                                                onClick={(e) => { e.stopPropagation(); toggleMute(userId); }}
                                                title={isMuted ? 'Unmute stream' : 'Mute stream'}
                                            >
                                                {isMuted ? <SpeakerOffIcon /> : volume > 100 ? <MegaphoneIcon /> : <SpeakerIcon />}
                                            </button>
                                            <button
                                                className="tile-btn tile-vol tile-vol-kbd"
                                                onClick={(e) => { e.stopPropagation(); toggleVolPanel(userId, e.currentTarget); }}
                                                title="Stream volume"
                                                aria-label={`${data.username}: stream volume`}
                                                aria-haspopup="dialog"
                                                aria-expanded={openVol?.userId === userId}
                                            >
                                                <SlidersIcon />
                                            </button>
                                        </>
                                    ))}
                                    {/* Remote control of a viewed screen. RC_ENABLED, not just
                                        isTauri(): a lite build has no control transport at all, so
                                        rendering these would offer a button that silently does
                                        nothing. Folding on the literal also drops the JSX. */}
                                    {RC_ENABLED && !isOwnStream && (() => {
                                        const mine = control.controlling?.userId === userId ? control.controlling : null;
                                        if (mine?.status === 'active') {
                                            return (
                                                <>
                                                    {/* A phone's own buttons (it has no keys to press). */}
                                                    {phoneHost && ([
                                                        ['back', 'Back', ArrowLeftIcon],
                                                        ['home', 'Home', HomeIcon],
                                                        ['recents', 'Recent apps', RecentsIcon],
                                                    ] as const).map(([a, label, Icon]) => (
                                                        <button
                                                            key={a}
                                                            className="tile-btn"
                                                            data-testid={`rc-phone-${a}`}
                                                            onClick={(e) => { e.stopPropagation(); sendControlEvent({ t: 'nav', a }); }}
                                                            title={`${label} on ${data.username}'s phone`}
                                                            aria-label={`${label} on ${data.username}'s phone`}
                                                        >
                                                            <Icon />
                                                        </button>
                                                    ))}
                                                    {/* FPS mode needs pointer lock (desktop only), and a desktop host. */}
                                                    {!MOBILE && !phoneHost && (
                                                        <button
                                                            className={`tile-btn ${fpsMode ? 'active' : ''}`}
                                                            onClick={(e) => { e.stopPropagation(); setFpsMode((f) => { saveFpsMode(!f); return !f; }); }}
                                                            title="Game mode: relative mouse (pointer lock)"
                                                        >
                                                            <CrosshairIcon />
                                                        </button>
                                                    )}
                                                    {/* Sensitivity stepper: deltas are already scaled to host
                                                        pixels; this is the user's multiplier on top. */}
                                                    {!MOBILE && fpsMode && !phoneHost && (
                                                        <span className="fps-sens" onClick={(e) => e.stopPropagation()}>
                                                            <button
                                                                className="tile-btn"
                                                                onClick={() => adjustFpsSens(-FPS_SENS_STEP)}
                                                                disabled={fpsSens <= FPS_SENS_MIN}
                                                                title="Game mode: lower mouse sensitivity"
                                                            >
                                                                −
                                                            </button>
                                                            <span className="fps-sens-value" title="Game mode mouse sensitivity">
                                                                {fmtSens(fpsSens)}
                                                            </span>
                                                            <button
                                                                className="tile-btn"
                                                                onClick={() => adjustFpsSens(FPS_SENS_STEP)}
                                                                disabled={fpsSens >= FPS_SENS_MAX}
                                                                title="Game mode: raise mouse sensitivity"
                                                            >
                                                                +
                                                            </button>
                                                        </span>
                                                    )}
                                                    {/* Mobile: pop the soft keyboard to type into the remote machine. */}
                                                    {MOBILE && (
                                                        <button
                                                            className={`tile-btn ${mobileKb ? 'active' : ''}`}
                                                            onClick={(e) => { e.stopPropagation(); setMobileKb((k) => !k); }}
                                                            title={mobileKb ? 'Hide keyboard' : 'Show keyboard'}
                                                        >
                                                            <KeyboardIcon />
                                                        </button>
                                                    )}
                                                    <button
                                                        className="tile-btn active"
                                                        onClick={(e) => { e.stopPropagation(); stopControlling(); }}
                                                        title="Stop controlling this screen"
                                                    >
                                                        <StopIcon />
                                                    </button>
                                                </>
                                            );
                                        }
                                        if (mine?.status === 'requesting') {
                                            // Pressable: a host that never answers (no remote
                                            // control in its build) must not hold the viewer here.
                                            return (
                                                <button
                                                    className="tile-btn"
                                                    data-testid="rc-cancel-request"
                                                    onClick={(e) => { e.stopPropagation(); stopControlling(); }}
                                                    title="Waiting for approval… press to cancel the request"
                                                    aria-label="Cancel the control request"
                                                >
                                                    <PendingIcon />
                                                </button>
                                            );
                                        }
                                        return (
                                            <button
                                                className="tile-btn"
                                                onClick={(e) => { e.stopPropagation(); requestControl(userId, data.username); }}
                                                title="Request control of this screen"
                                                disabled={!!control.controlling}
                                            >
                                                <GamepadIcon />
                                            </button>
                                        );
                                    })()}
                                    {/* OS-level picture-in-picture: stays on top when
                                        Púca is tabbed out. Only where the API exists. */}
                                    {onTogglePopout && (pipSupported() || docPipSupported() || osWindowsSupported()) && (
                                        <button
                                            className={`tile-btn ${poppedStreams.includes(userId) ? 'active' : ''}`}
                                            onClick={(e) => { e.stopPropagation(); onTogglePopout(userId); }}
                                            title={poppedStreams.includes(userId)
                                                ? 'Bring back from picture-in-picture'
                                                : 'Pop out (stays on top when Púca is tabbed out)'}
                                        >
                                            <PopOutIcon />
                                        </button>
                                    )}
                                    <button
                                        className="tile-btn"
                                        onClick={(e) => { e.stopPropagation(); requestFullscreen(userId); }}
                                        title={appFullscreen === userId ? 'Exit fullscreen' : 'Fullscreen'}
                                        aria-label={appFullscreen === userId ? 'Exit fullscreen' : 'Fullscreen'}
                                    >
                                        {appFullscreen === userId ? <FullscreenExitIcon /> : <FullscreenIcon />}
                                    </button>
                                    <button
                                        className="tile-btn close"
                                        onClick={(e) => { e.stopPropagation(); handleCloseStream(userId); }}
                                        title="Stop Watching"
                                    >
                                        <CloseIcon />
                                    </button>
                                </div>
                            </div>
                            <video
                                ref={el => {
                                    if (el) {
                                        videoRefs.current.set(userId, el);
                                        // Get FRESH stream data (not captured data from render)
                                        const freshData = getStreamData(userId);
                                        if (freshData?.stream && el.srcObject !== freshData.stream) {
                                            el.srcObject = freshData.stream;
                                            applyOutputDevice(el); // audible in the audioFallback path
                                            el.play().catch(err => console.warn('Video play failed:', err));
                                            ensureStreamAudio(userId, freshData.stream);
                                        }
                                    } else {
                                        // Unmounted: drop the stale detached element so
                                        // fullscreen / FPS-scale / bind code don't read it.
                                        videoRefs.current.delete(userId);
                                    }
                                }}
                                autoPlay
                                playsInline
                                muted={elementMuted}
                                className="stream-video"
                            />
                            {statsFor.has(userId) && !isThumb && data.stream && (
                                <StreamStatsOverlay stream={data.stream} onClose={() => toggleStats(userId)} />
                            )}
                            {/* Input-capture surface — active only while I'm controlling
                                this screen, and NEVER on a filmstrip thumbnail. Once
                                non-focused tiles became visible it was possible to be
                                controlling one person while spotlighting another; their
                                tile then carried a live capture surface at ~176px, so a
                                click meant to spotlight it would land on their real
                                desktop, at a coordinate mapped from a thumbnail. You
                                cannot aim at a screen you cannot see — spotlight it
                                first, and the surface comes back with it. */}
                            {!isOwnStream
                                && !isThumb
                                && control.controlling?.userId === userId
                                && control.controlling.status === 'active' && (
                                <div
                                    className="control-capture"
                                    tabIndex={0}
                                    ref={(el) => el?.focus()}
                                    onClick={(e) => e.stopPropagation()}
                                    onPointerMove={(e) => {
                                        // FPS mode: relative deltas ONLY while pointer-locked.
                                        // Without the lock send nothing — falling back to
                                        // absolute moves was the confusing "tiny movements"
                                        // degraded mode.
                                        if (fpsMode && !phoneHost) { // Game mode means nothing to a phone
                                            if (document.pointerLockElement !== e.currentTarget) return;
                                            if (!e.movementX && !e.movementY) return;
                                            // Scale viewer CSS px → host source px (the video
                                            // renders far smaller than the host screen), then
                                            // apply the user's sensitivity multiplier.
                                            // Calibrate against the host's STABLE capture size
                                            // (relayed at grant time), not the live decoded
                                            // videoWidth — which shrinks when WebRTC downscales
                                            // under load and would otherwise sag sensitivity
                                            // mid-game. Fall back to videoWidth for older hosts.
                                            const v = videoRefs.current.get(userId);
                                            const rect = v?.getBoundingClientRect();
                                            const cap = getControlHostCapture();
                                            const srcW = cap?.w || v?.videoWidth || 0;
                                            const srcH = cap?.h || v?.videoHeight || 0;
                                            const k = (rect && srcW && srcH
                                                ? computeRmoveScale(srcW, srcH, rect.width, rect.height)
                                                : 1) * fpsSens;
                                            sendControlEvent({ t: 'rmove', dx: e.movementX * k, dy: e.movementY * k });
                                            return;
                                        }
                                        const v = videoRefs.current.get(userId);
                                        if (!v) return;
                                        const n = normalizedOverVideo(v, e.clientX, e.clientY);
                                        if (n) sendControlEvent({ t: 'move', x: n.x, y: n.y });
                                    }}
                                    onPointerDown={(e) => {
                                        // Escape hatch: let the browser produce its
                                        // normal contextmenu sequence so the tile
                                        // handler can open Púca's menu, and send
                                        // nothing to the host.
                                        if (e.button === 2 && e.shiftKey) return;
                                        e.preventDefault();
                                        const el = e.currentTarget as HTMLDivElement;
                                        el.focus();
                                        // FPS mode: first click engages pointer lock (no click sent).
                                        if (fpsMode && !phoneHost && document.pointerLockElement !== el) {
                                            // Prefer RAW (unaccelerated) deltas so the host sees
                                            // physical motion, not the viewer OS's pointer
                                            // ballistics; retry without the option if the engine
                                            // rejects it. May return a promise and may be denied
                                            // (just-exited-lock cooldown) — swallow the rejection;
                                            // the pointerlockerror listener keeps the hint up.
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
                                            return;
                                        }
                                        // Under pointer lock, setPointerCapture throws
                                        // InvalidStateError (Chromium/WebView2) and would abort
                                        // before the press is relayed — the lock already routes
                                        // every pointer event to el, so capture is unneeded.
                                        if (document.pointerLockElement !== el) {
                                            el.setPointerCapture(e.pointerId);
                                        }
                                        if (!fpsMode || phoneHost) {
                                            const v = videoRefs.current.get(userId);
                                            if (v) {
                                                const n = normalizedOverVideo(v, e.clientX, e.clientY);
                                                if (n) sendControlEvent({ t: 'move', x: n.x, y: n.y });
                                            }
                                        }
                                        // Record the relayed press so onPointerUp releases it even
                                        // if the lock drops (Esc/alt-tab) before release.
                                        fpsPressed.current.add(e.button);
                                        sendControlEvent({ t: 'down', button: e.button });
                                    }}
                                    onPointerUp={(e) => {
                                        e.preventDefault();
                                        // Send 'up' iff we actually relayed the matching 'down'.
                                        // Keying on the recorded button (not lock-state-at-release)
                                        // guarantees the host's physical button is released after a
                                        // mid-hold lock drop, and suppresses the stray 'up' from the
                                        // capture click (which sent no 'down').
                                        const wasPressed = fpsPressed.current.delete(e.button);
                                        // No matching 'down' was relayed (FPS capture
                                        // click, or a Shift+right-click escape hatch)
                                        // → don't send a stray 'up'.
                                        if (!wasPressed) return;
                                        sendControlEvent({ t: 'up', button: e.button });
                                    }}
                                    onContextMenu={(e) => {
                                        // Shift+right-click is the escape hatch to
                                        // Púca's own stream menu; a plain
                                        // right-click belongs to the remote machine.
                                        // Without stopPropagation the tile's handler
                                        // popped our menu over the video even though
                                        // the click HAD been relayed — which read as
                                        // "right-click doesn't work".
                                        if (e.shiftKey) return;
                                        e.preventDefault();
                                        e.stopPropagation();
                                    }}
                                    onWheel={(e) => sendControlEvent({ t: 'wheel', dy: Math.round(-e.deltaY) })}
                                    onKeyDown={(e) => {
                                        e.preventDefault();
                                        // A phone types characters, not keys: what this
                                        // keyboard's layout makes of the key goes as text
                                        // (and repeats, as typing does). Enter, Backspace,
                                        // Escape and the rest still go as keys.
                                        const typed = phoneHost ? phoneKeyText(e, macKeyboard()) : null;
                                        if (typed !== null) {
                                            sendControlEvent({ t: 'text', s: typed });
                                            return;
                                        }
                                        if (phoneHost && phoneDropsKey(e, macKeyboard())) return;
                                        if (e.repeat) return;
                                        heldKeys.current.add(e.code);
                                        sendControlEvent({ t: 'key', code: e.code, down: true });
                                    }}
                                    onKeyUp={(e) => {
                                        e.preventDefault();
                                        heldKeys.current.delete(e.code);
                                        sendControlEvent({ t: 'key', code: e.code, down: false });
                                    }}
                                >
                                    {fpsMode && !phoneHost ? (
                                        // Locked: stay out of the way. Unlocked: nothing is
                                        // being sent, so say exactly what to do about it.
                                        !pointerLocked && (
                                            <div className="control-capture-hint fps-lock-hint">
                                                <CrosshairIcon /> Click to capture mouse · Esc releases
                                            </div>
                                        )
                                    ) : (
                                        <div className="control-capture-hint">
                                            <GamepadIcon /> Controlling {data.username}{phoneHost ? '\u2019s phone' : ''}
                                            {phoneHost
                                                ? (MOBILE
                                                    ? ' · tap = tap, drag = swipe' + (mobileKb ? ' · typing' : ' · keyboard button to type')
                                                    : ' · click = tap, drag = swipe, right-click = long press, wheel = scroll')
                                                : MOBILE
                                                ? ' · tap = click, drag = move' + (mobileKb ? ' · typing' : ' · keyboard button to type')
                                                : ' · Stop controlling above to release · Shift+right-click for stream options'}
                                        </div>
                                    )}
                                </div>
                            )}
                            {/* Mobile keyboard capture: a focused offscreen input pops the soft
                                keyboard; typed characters + Enter/Backspace/arrows are relayed. */}
                            {MOBILE && mobileKb
                                && control.controlling?.userId === userId
                                && control.controlling.status === 'active' && (
                                <input
                                    className="mobile-kb-capture"
                                    autoFocus
                                    value=""
                                    aria-label="Remote keyboard input"
                                    onChange={() => { /* controlled empty; input handled below */ }}
                                    onBeforeInput={(e) => {
                                        const data = (e.nativeEvent as InputEvent).data;
                                        if (!data) return;
                                        if (phoneHost) {
                                            // A phone takes the characters themselves:
                                            // any script, any symbol, in pieces the wire
                                            // allows (MAX_TEXT_EVENT UTF-16 units; a code
                                            // point is at most two, and none is split).
                                            const chars = [...data];
                                            const per = MAX_TEXT_EVENT / 2;
                                            for (let i = 0; i < chars.length; i += per) {
                                                sendControlEvent({ t: 'text', s: chars.slice(i, i + per).join('') });
                                            }
                                            return;
                                        }
                                        for (const ch of data) {
                                            const code = charToKeyCode(ch);
                                            if (code) {
                                                sendControlEvent({ t: 'key', code, down: true });
                                                sendControlEvent({ t: 'key', code, down: false });
                                            }
                                        }
                                    }}
                                    onKeyDown={(e) => {
                                        // Special keys the soft keyboard reports as keydown.
                                        const map: Record<string, string> = {
                                            Enter: 'Enter', Backspace: 'Backspace', Tab: 'Tab',
                                            ArrowUp: 'ArrowUp', ArrowDown: 'ArrowDown',
                                            ArrowLeft: 'ArrowLeft', ArrowRight: 'ArrowRight', Escape: 'Escape',
                                        };
                                        const code = map[e.key];
                                        if (code) {
                                            e.preventDefault();
                                            sendControlEvent({ t: 'key', code, down: true });
                                            sendControlEvent({ t: 'key', code, down: false });
                                        }
                                    }}
                                />
                            )}
                        </div>
                    );
                })}

                {/* Anyone live that you are NOT watching yet, as "Watch" cards at
                    the end of the filmstrip, so you can opt in to a stream instead
                    of it joining automatically. These are
                    plain buttons, not media, so mounting them per layout is free;
                    the tiles above are what must never be conditionally rendered.
                    Focus mode only: the grid's `grid-N` templates are sized for
                    exactly N tiles, and extra cells would break that geometry. */}
                {focusMode && unwatched.map(s => (
                        <button
                            key={`watch-${s.userId}`}
                            className="stream-tile watch-card"
                            onClick={() => { selectStream(s.userId); setFocusedStream(s.userId); }}
                            title={`Watch ${s.username}'s stream`}
                        >
                            <span className="live-dot" />
                            <span className="watch-card-name">{s.username}</span>
                            <span className="watch-card-cta">Watch</span>
                        </button>
                    ))}
            </div>

            {/* Cameras, BESIDE the streams rather than instead of them.
                A SIBLING of the grid, never a child and never a wrapper around
                it: adding cells would move the grid's tiles between parents,
                and wrapping it would reparent every one of them — which paints
                a black frame over live video. See the grid's own comment. */}
            <CameraRail currentUserId={currentUserId} />

            {/* Per-stream right-click context menu. While a tile is in element
                fullscreen it opens INSIDE that tile (out here it would open
                under the fullscreen layer, out of sight); otherwise here, as
                always. React events still bubble to the stage through the
                portal, and onStageTap passes the menu by. */}
            {ctxMenu && inFullscreen(
                <div
                    ref={menuRef}
                    className="stream-context-menu"
                    style={{
                        left: Math.min(ctxMenu.x, window.innerWidth - 260),
                        top: Math.min(ctxMenu.y, window.innerHeight - (ctxMenu.isOwn ? 412 : 416)),
                    }}
                >
                    <button
                        className="scm-item"
                        onClick={() => { toggleStats(ctxMenu.userId); setCtxMenu(null); }}
                    >
                        {statsFor.has(ctxMenu.userId) ? 'Hide Stream Stats' : 'Show Stream Stats'}
                        <span className="scm-icon"><ActivityIcon /></span>
                    </button>
                    <div className="scm-separator" />
                    {ctxMenu.isOwn ? (
                        <>
                            <button
                                className="scm-item scm-danger"
                                onClick={() => { setCtxMenu(null); stopOwnScreenShare(); if (getSelectedStreams().length === 0) onBackToChat(); }}
                            >
                                Stop Sharing <span className="scm-icon"><StopSharingIcon /></span>
                            </button>
                            <button
                                className="scm-item"
                                onClick={() => { setCtxMenu(null); requestShareQualityPanel(); }}
                            >
                                Stream Quality <span className="scm-icon"><SlidersIcon /></span>
                            </button>
                            {/* Hand control of my screen to someone in voice
                                (desktop host only — injection is native). The
                                same action lives in the voice member context
                                menu, but this is where sharers look for it.
                                ALWAYS rendered (with an empty-state line) so a
                                solo sharer can see the feature exists — hiding
                                it entirely read as "feature missing". */}
                            {RC_ENABLED && isTauri() && (() => {
                                const me = getCurrentStreamingUserId();
                                const targets = getAllVoiceUsers().filter(u => u.id !== me);
                                return (
                                    <>
                                        <div className="scm-separator" />
                                        <span className="scm-section-label">Give Control <GamepadIcon /></span>
                                        {targets.length === 0 ? (
                                            <button className="scm-item" disabled>
                                                No one else in voice yet
                                            </button>
                                        ) : targets.map(u => (
                                            <button
                                                key={u.id}
                                                className="scm-item"
                                                onClick={() => { setCtxMenu(null); offerControl(u.id, u.username); }}
                                            >
                                                {u.username}
                                            </button>
                                        ))}
                                    </>
                                );
                            })()}
                        </>
                    ) : (
                        <button
                            className="scm-item"
                            onClick={() => { setCtxMenu(null); handleCloseStream(ctxMenu.userId); }}
                        >
                            Stop Watching <span className="scm-icon"><CloseIcon /></span>
                        </button>
                    )}

                    {!ctxMenu.isOwn && (
                        <>
                            <div className="scm-separator" />

                            {/* Remote control lives here too — the hover-header
                                Request control button is easy to miss (the header
                                only shows on hover). */}
                            {RC_ENABLED && (() => {
                                const mine = control.controlling?.userId === ctxMenu.userId ? control.controlling : null;
                                if (mine?.status === 'active') {
                                    return (
                                        <button
                                            className="scm-item scm-danger"
                                            onClick={() => { setCtxMenu(null); stopControlling(); }}
                                        >
                                            Stop Controlling <span className="scm-icon"><StopIcon /></span>
                                        </button>
                                    );
                                }
                                if (mine?.status === 'requesting') {
                                    return (
                                        <button className="scm-item" disabled>
                                            Control Requested… <span className="scm-icon"><PendingIcon /></span>
                                        </button>
                                    );
                                }
                                const username = getStreamData(ctxMenu.userId)?.username ?? `User ${ctxMenu.userId}`;
                                return (
                                    <button
                                        className="scm-item"
                                        disabled={!!control.controlling}
                                        onClick={() => { setCtxMenu(null); requestControl(ctxMenu.userId, username); }}
                                    >
                                        Request Control <span className="scm-icon"><GamepadIcon /></span>
                                    </button>
                                );
                            })()}

                            <label className="scm-item scm-toggle">
                                Mute
                                <input
                                    type="checkbox"
                                    checked={mutedStreams.has(ctxMenu.userId)}
                                    onChange={() => toggleMute(ctxMenu.userId)}
                                />
                            </label>

                            {(() => {
                                // THIS person's level, remembered per user id
                                // (streamVolumeStore): every watched stream has
                                // its own menu, slider and gain.
                                const userId = ctxMenu.userId;
                                const max = volumeMax();
                                return (
                                    <StreamVolumeSlider
                                        level={shownLevel(userId)}
                                        max={max}
                                        disabled={mutedStreams.has(userId)}
                                        onLevel={(v) => handleVolumeChange(userId, v)}
                                    />
                                );
                            })()}

                            <div className="scm-separator" />

                            <label className="scm-item scm-toggle">
                                <span>
                                    Stream Attenuation
                                    <span className="scm-desc">Automatically reduce stream volume when people are talking.</span>
                                </span>
                                <input
                                    type="checkbox"
                                    checked={attenuation.enabled}
                                    onChange={(e) => updateAttenuation({ ...attenuation, enabled: e.target.checked })}
                                />
                            </label>

                            <div className="scm-slider-block">
                                <span className="scm-label">Attenuation Strength</span>
                                <input
                                    type="range"
                                    min={0}
                                    max={100}
                                    step={5}
                                    value={Math.round(attenuation.strength * 100)}
                                    disabled={!attenuation.enabled}
                                    onChange={(e) => updateAttenuation({ ...attenuation, strength: Number(e.target.value) / 100 })}
                                />
                            </div>
                        </>
                    )}

                    <div className="scm-separator" />

                    <button
                        className="scm-item"
                        onClick={() => { setCtxMenu(null); requestFullscreen(ctxMenu.userId); }}
                    >
                        {appFullscreen === ctxMenu.userId
                            ? <>Exit fullscreen <span className="scm-icon"><FullscreenExitIcon /></span></>
                            : <>Fullscreen <span className="scm-icon"><FullscreenIcon /></span></>}
                    </button>
                </div>,
            )}

            {/* The touch volume panel: one stream's own Stream Volume and Mute,
                the same per-person level as the menu's. The backdrop takes the
                tap that closes it, so that tap reaches nothing else (no tile
                focus, no fullscreen, no chrome toggle); nothing here plays,
                pauses or seeks a stream. */}
            {openVol && (() => {
                const userId = openVol.userId;
                const muted = mutedStreams.has(userId);
                const name = getStreamData(userId)?.username ?? 'Stream';
                // Into the element in fullscreen (a tile on Android, an iPad, a
                // desktop), else <body>: inside the stage it would sit under the
                // fullscreen layer, or under the takeover's floating voice bar
                // (a stacking context of its own), and the backdrop would not
                // cover either. React events still bubble to the stage, so
                // every handler here stops them.
                return createPortal(
                    <>
                        {/* Closed on the CLICK, so the whole tap ends here: closed on
                            pointerdown, the backdrop would be gone before the tap's
                            click, and that click would land on the tile or picture
                            under it (a tile focused, the takeover's controls hidden). */}
                        <div
                            className="stream-volume-backdrop"
                            onPointerDown={(e) => e.stopPropagation()}
                            onClick={(e) => { e.stopPropagation(); setVolPanel(null); }}
                        />
                        <div
                            ref={volPanelRef}
                            className="stream-volume-panel"
                            role="dialog"
                            aria-label={`${name}: stream volume`}
                            onClick={(e) => e.stopPropagation()}
                        >
                            <span className="svp-name">{name}</span>
                            <StreamVolumeSlider
                                level={shownLevel(userId)}
                                max={volumeMax()}
                                disabled={muted}
                                onLevel={(v) => handleVolumeChange(userId, v)}
                            />
                            <button
                                className={`svp-mute ${muted ? 'active' : ''}`}
                                aria-pressed={muted}
                                onClick={() => setMute(userId)}
                            >
                                {muted ? <SpeakerOffIcon /> : <SpeakerIcon />}
                                {muted ? 'Unmute' : 'Mute'}
                            </button>
                        </div>
                    </>,
                    fsEl ?? document.body,
                );
            })()}

            {/* The focus-mode sidebar that used to live here is gone. It was a
                TEXT list duplicating what the filmstrip now shows as live video,
                and its one unique job — starting to watch someone new — moved
                into the strip as Watch cards. It was also hidden below 768px, so
                on a phone it could never do that job at all. */}

        </div>
    );
}
