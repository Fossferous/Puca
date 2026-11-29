import { useState, useEffect, useCallback, useLayoutEffect, useRef, type ComponentProps } from 'react';
import { createPortal } from 'react-dom';
import { webrtcManager } from '../api/webrtc';
import { sfuManager } from '../api/rtc/sfuManager';
import { setSfuControlSender } from '../api/rtc/controlDc';
import type { MediaE2eeReason } from '../api/rtc/types';
import { downgradeExplanations, localMediaNotice } from '../api/rtc/e2eeStatus';
import { isMediaE2eeSupported, isScriptTransformSuspended } from '../api/rtc/mediaCrypto';
import { isE2EESupported } from 'livekit-client';
import { loadSettings, saveSettings, inputGain, outputGain, applyOutputDevice } from './settingsStore';
import { wsClient, type ServerMessage, type MessageHandler } from '../api/websocket';
import ScreenShareModal from './ScreenShareModal';

/** Go Live's arguments, as ScreenShareModal hands them over. */
type GoLiveArgs = Parameters<ComponentProps<typeof ScreenShareModal>['onGoLive']>;
type GoLiveAudio = GoLiveArgs[0];
type GoLiveApps = GoLiveArgs[1];
import { StreamAudioSourcesModal } from './StreamAudioSourcesModal';
import { LiveShareQualityModal } from './LiveShareQualityModal';
import { MicPermissionHelp } from './MicPermissionHelp';
import { useContextMenu } from './contextMenuUtils';
import {
    createShareLoadWatch, shareLoadLogLine, rememberedQuality,
    shareDimensions, qualityLabel, SAMPLE_MS, type ShareLoadOffer,
} from '../api/rtc/shareHealth';
import { logRtcEvent } from '../api/rtc/rtcEventLog';
import {
    sampleShareEncode, applyShareQuality, liveShareOffer, liveShareQuality, shareCaptureSize, OPEN_SHARE_QUALITY_EVENT,
} from '../api/rtc/shareHealthLive';
import { ContextMenu, type ContextMenuItem } from './ContextMenu';
import { useLocalCamera } from './useLocalCamera';
import { usePipDrag } from './usePipDrag';
import { canFlip, flipLabel, listCameras, selfViewMirrored, setLocalCameraState, watchCameraList } from '../api/rtc/cameraChoice';
import type { CameraSwitch } from '../api/rtc/media';

/** Which control opened the camera menu (its aria-expanded). */
type CameraMenuOpener = 'self-view' | 'panel' | 'fullscreen';
import { copyDiagnostics } from '../api/diagnosticsReport';
import { goLiveBegin, goLiveMark, goLiveEnd } from '../api/goLiveTiming';
import { useShareStarting } from './useShareStarting';
import { ShareStarts, captureFor, ownsCapture, stillWanted, type ShareStart } from './shareStarts';
import { noteRender, startHealthLog, stopHealthLog } from '../api/healthLog';
import { attachDfPause } from '../api/dfPause';
import { startMicDeviceWatchdog, describeMicError, type MicRestartOutcome } from '../api/rtc/micDeviceWatchdog';
import type { MicReacquireOptions } from '../api/rtc/media';
import { logMicDiag, subscribeNativeMicDefault } from '../api/micDiag';
import { keepDetail, keepSummary } from './stableState';
import { type NoiseSuppressionMode, type NoiseModeChange, NOISE_MODE_EVENT, getNoiseSuppressionMode, setNoiseSuppressionMode, changeNoiseModeLive, modeUsesWebAudio, rawInputHasHadSignal, hasLiveGainStage, isDeepFilterGateOpen, selectedInputDeviceId } from '../api/noiseFilter';
import { registerHold, unregisterHold, registerPress, unregisterPress, startNativeFeed, stopNativeFeed, setNativeFeedHost } from '../api/hotkeys';
import { notifyEmbedChanged, registerEmbedCall, type EmbedResult } from '../api/embedApi';
import { computeNativeWatch } from '../api/hotkeyScope';

/** Shared mic-health notice text — the sentinel clears only its own message
 *  (the dead-graph fallback writes to the same slot and must not be wiped). */
const MIC_SILENT_NOTICE = 'Your microphone is producing silence — nobody can hear you. Check its mute switch, then your input device in Settings.';
/** Shown when we joined with no usable capture device at all. */
const NO_MIC_NOTICE = 'No microphone detected — you joined in listen-only mode. You can hear everyone; nobody can hear you.';
/** Shown when the mic DIED mid-call (device unplugged / Bluetooth out of
 *  range) and no other input could be opened. The device watchdog retries
 *  automatically when one returns. */
const MIC_LOST_NOTICE = 'Your microphone disconnected and no other input is available — nobody can hear you. It reconnects by itself when a microphone returns, and you come back muted if you had muted or deafened.';
/** The Mute button while there is no microphone (listen-only, not for lack
 *  of SPEAK, not in an AFK channel): pressing it decides how the member comes
 *  back when one returns. Deafened, it is disabled (undeafen first). */
const MIC_GONE_TITLE = 'No microphone detected — listen-only mode. Mute now to stay muted when it comes back';
const MIC_GONE_MUTED_TITLE = 'No microphone detected — you stay muted when it comes back. Click to unmute';
const MIC_GONE_DEAFENED_TITLE = 'No microphone detected — you are deafened, so you stay muted when it comes back';
/** In the call without SPEAK (a role or channel permission): listen-only BY
 *  PERMISSION. Deliberately not NO_MIC_NOTICE — no microphone help can fix it. */
const SPEAK_DENIED_NOTICE = "You don't have permission to speak in this channel. You can hear everyone; nobody can hear you.";
/** SPEAK was granted while we were in the call without it. The mic is not
 *  opened mid-call (a permission prompt out of nowhere, and an SFU grant is
 *  minted per join); the next join picks it up. */
const SPEAK_GRANTED_NOTICE = 'You can speak in this channel now. Leave and rejoin it to use your microphone.';
/** The Mute button of a member who joined without a microphone ON PURPOSE
 *  (Settings, or a stream-only account): nothing to unmute, nothing missing. */
const NO_MIC_CHOSEN_TITLE = 'You joined without a microphone — nobody can hear you';
/** No CONNECT on this voice channel: refused before the mic is ever asked for. */
/** A camera switch on an SFU call that could not reach the call (applyCameraSwitch). */
const CAMERA_NOT_SENT_NOTICE = 'Your camera could not be sent to the call after the switch, so it is off. Turn it on again to send it.';
const CONNECT_DENIED_NOTICE = "You don't have permission to join this voice channel.";
import { startHidingCaptureBar, stopHidingCaptureBar } from '../api/captureBar';
import { holdStreamBoost, releaseStreamBoost } from '../api/streamBoost';
import { holdStreamDiag, holdStreamDiagWhile, releaseStreamDiag, WATCH_HOLDER } from '../api/streamDiag';
import { isTauri, isAndroidApp } from '../api/platform';
import { SpeakGate, parseVoiceSpeakState } from '../api/rtc/speakGate';
import { shouldTakeOver } from '../api/ownVoice';
import { pressMute, pressDeafen, imposeMute, micBack, micOpen, UNMUTED, type SelfMute, type MuteConstraints } from '../api/rtc/selfMute';
import { setVoiceKeepAlive, openMobileAppSettings } from '../api/mobileApp';
import { phonePanelQuery } from '../utils/phonePanel';
import { isTouchDevice } from './settingsModal.utils';
import { buildVoiceStatus, parseVoiceStatus } from '../utils/voiceStatus';
import { useBackClose } from '../hooks/useBackClose';
import { useCoversChat } from './chatCover';
import { LockIcon, LockOpenIcon } from './Icons';
import { onArmedChange as onClipArmedChange, disarm as disarmClipBuffer, getReplayState } from '../api/clips/replayBuffer';
import { DeclaredParticipants } from '../api/clips/clipParticipants';
import { getClipProposalState } from '../api/clips/clipProposals';
import type { ClipPolicy } from '../api/clips/clipsUiState';
// A pending clip request is withdrawn on EVERY disarm by App.tsx (via
// onArmedChange) — not here, so suspend/lock, "Stop sharing" and fatal
// errors are covered too, not just the two paths this file drives.
import { ClipButtons, ClipStatusRow } from './ClipControls';
import {
    playJoinSound,
    playLeaveSound,
    playMuteSound,
    playUnmuteSound,
    playDeafenSound,
    playUndeafenSound,
    playUserJoinedSound,
    playUserLeftSound,
    playCustomUserSound,
    playStreamStartSound,
    playStreamStopSound,
    speak
} from '../utils/audioFeedback';
import { getFileUrl } from '../api/uploads';
import { isBlocked } from './blockStore';
import { hasLiveVideo } from '../utils/mediaLiveness';
import { ShareAnnouncements } from '../utils/shareAnnouncements';
import { combineHostIdle, decideAfk, DEFAULT_AFK_TIMEOUT_MS } from '../utils/afkIdle';
import { hostIdleSeconds, hostReportsIdle, hostScreenShare, screenShareAvailable } from '../api/embedHost';
import { nativeScreenShareAvailable } from '../api/nativeScreenShare';
import { currentShareEnv, shareAvailability } from './shareAvailability';
import { ShareUnavailableButton } from './ShareUnavailableButton';
import { Capacitor } from '@capacitor/core';
import { PendingJoins, JOIN_PRESENT_GRACE_MS, JOIN_ANNOUNCE_TIMEOUT_MS, PENDING_JOIN_POLL_MS } from '../utils/pendingJoins';
import { shouldTearDownDepartedPeer } from '../utils/departedPeer';
import { getLocalUserVolumes, getLocalUserMutes } from './userVolumeStore';
import { keepVoiceAudioAlive, installVoiceAudioResume } from './voiceAudioKeepAlive';
import { VoiceConnectionLine } from './VoiceConnectionLine';
import { cameraMenuItems } from './cameraMenuItems';
import { settingsReacquireMic } from './settingsMicReacquire';
import { useFocusAcrossTakeover } from './useFocusAcrossTakeover';
import { MicIcon, MicOffIcon, HeadphonesIcon, HeadphonesOffIcon, CameraIcon, CameraOffIcon, ScreenShareIcon, DisconnectIcon, FlipCameraIcon, FullscreenIcon, CloseIcon, InfoIcon, ChevronUpIcon, ChevronDownIcon, WarningIcon, SlidersIcon, RocketIcon } from './Icons';
import { Toast } from './Toast';
import { useDfSettledOffer, keepRnnoiseForSession, KEEP_RNNOISE_NOTICE } from './useDfSettledOffer';
import './VoicePanel.css';


import { globalVoiceUsers, globalScreenSharers, globalCameraUsers, globalCameraStreams, setUserSpeaking, stopSpeakingDetectors, notifyVoiceUsersChange, registerStopScreenShareCallback, stopOwnScreenShare, dropOwnStream, setCurrentStreamingUser, setSelfInVoice, setSelfDeafened, publishSelfVoiceChoice, type SelfVoiceChoice, upsertVoiceUser, applyVoiceStatus, globalSelectedStreams, globalStreamData, notifyStreamStateChange, clearAllStreams, selectStream, deselectStream, subscribeToStreamState, setStreamOnlyMember, isStreamOnlyMember, clearStreamOnlyMembers, showOwnCamera } from './voiceState';
import { tellUser, tellUserAndWait } from '../api/appDialogs';

interface VoicePanelProps {
    roomId: string;
    /** Human-readable channel name for display (roomId is now an opaque key). */
    channelName?: string;
    currentUserId: number;
    currentUsername: string;
    memberAvatars?: Map<number, string | null>; // userId -> avatar_file_id
    /** userId -> uploaded join/leave clip file ids. Built from the server's
     *  members-with-roles payload, which already nulls the ids for members the
     *  admin muted — absent/null means "play the default chime". Like
     *  memberAvatars, this covers the VIEWED server; a voice channel on another
     *  server degrades to the chime. */
    memberSounds?: Map<number, { join: string | null; leave: string | null }>;
    onDisconnect?: (cutByServer?: boolean) => void; // called when the user hangs up, or when the server cut their LiveKit session
    /** Server-admin policy: this server requires media E2EE for calls. OR'd into
     *  the per-user setting (fail-closed — either source turns enforcement on). */
    serverRequireMediaE2ee?: boolean;
    /** This is an AFK channel: the mic is hard-muted (you can't talk here). */
    isAfkChannel?: boolean;
    /** The server's AFK window in ms (afk_timeout_minutes × 60000). Absent ⇒
     *  the backend predates the setting; the old fixed 15 min applies. */
    afkTimeoutMs?: number;
    /** Called after 15 min of no voice activity, so the parent can move the
     *  user to the server's AFK channel. Not armed in an AFK channel or while
     *  screen-sharing. */
    onInactive?: () => void;
    /** Tier-2 SFU channel: media goes through LiveKit instead of the mesh.
     *  Read once at join; a live call keeps the transport it started with. */
    sfuMode?: boolean;
    /** The VOICE server's clip policy (docs/CLIPS.md), computed by Chat.tsx. */
    clipPolicy?: ClipPolicy;
    /** This channel's SPEAK, from its my_permissions. A HINT read at join so a
     *  member without it never gets a microphone prompt; the server's
     *  VoiceSpeakState frames are the authority once in the room (and the SFU
     *  grant for publishing). Absent means allowed (older server). */
    canSpeak?: boolean;
    /** The member's role carries STREAM_ONLY here (docs/STREAM_ONLY.md): the
     *  call is joined without a microphone and the idle move stays off. */
    streamOnly?: boolean;
    /** This channel's CONNECT, same source. false: the join is refused locally
     *  (the server refuses it too) before any microphone prompt. */
    canConnect?: boolean;
    /** The Activities launcher (docs/GAMES.md, *Activities*): opens the
     *  picker (Poker, Blackjack). Absent: this person may not play here, or
     *  games are off or not served. On a phone it sits with the camera
     *  behind the "more controls" chevron: measured, a sixth button in the
     *  collapsed bar pushed the mic under the "Encrypted" pill. */
    onOpenActivities?: () => void;
    /** A move the member did not make brought them here (a moderator's Move
     *  to): their own mute and deafen from the call they were moved out of.
     *  The FIRST join attempt starts with them instead of an open microphone,
     *  whatever becomes of it; absent for a join the member makes. */
    arrivalChoice?: SelfVoiceChoice | null;
}

// Remote camera feeds used to render here in a floating `remote-cameras-grid`
// bolted to the compact panel. They now publish through globalCameraStreams
// (voiceState) and render INSIDE each participant's voice-stage tile
// (VoiceStage.tsx) — where profile/stream tiles already live.

/**
 * Who the clip buffer's presence record treats as PRESENT right now: the WS
 * roster UNIONED with the SFU's live participants. A peer whose app socket
 * blipped loses their roster row on the server's StreamStopped while their
 * LiveKit session — and their audio into our ring — carries on (the
 * StreamStopped handler keeps their audio element for the same reason), so
 * the roster alone would close their span while they are still audible.
 * Outside an SFU room the second set is empty. Module-level and pure so the
 * effects that call it need no extra hook dependencies.
 */
function clipPresence(roomId: string): number[] {
    const ids = new Set<number>(globalVoiceUsers.get(roomId)?.keys() ?? []);
    for (const id of sfuManager.participantUserIds()) ids.add(id);
    return [...ids];
}

export function VoicePanel({ roomId, channelName, currentUserId, currentUsername, memberAvatars: _memberAvatars, memberSounds, onDisconnect, serverRequireMediaE2ee = false, isAfkChannel = false, afkTimeoutMs = DEFAULT_AFK_TIMEOUT_MS, onInactive, sfuMode = false, clipPolicy, onOpenActivities, arrivalChoice = null, canSpeak = true, canConnect = true, streamOnly = false }: VoicePanelProps) {
    noteRender('voicePanel');
    const [isInVoice, setIsInVoice] = useState(false);
    /** RIGHT-CLICK THE PANEL FOR DIAGNOSTICS.
     *
     *  Every performance report so far has been diagnosed by asking somebody to
     *  open a developer console and run a global function they could not have
     *  known about. Most people will not, and the ones who would will not do it
     *  at the moment it is happening — which is the only moment the numbers say
     *  anything. This is the same report, two clicks from the call it describes.
     *  The Settings > Advanced button does the same thing for anyone who does
     *  not think to right-click. */
    const { contextMenu, showContextMenu, hideContextMenu } = useContextMenu();
    const [diagNote, setDiagNote] = useState<string>('');
    /** Set when the encoder has been CPU-starved for long enough to be sure.
     *  Carries the step-down it is offering. Cleared when the share ends, and
     *  re-offered only after a step the person actually took. */
    const [loadOffer, setLoadOffer] = useState<ShareLoadOffer | null>(null);
    /** Set when DeepFilter settled on its RNNoise bridge for this call
     *  (deepFilter.ts): the text to show beside "Try DeepFilter again". */
    const [dfOffer, setDfOffer] = useDfSettledOffer();
    /** The live watch, so accepting an offer can re-arm it — one step is not
     *  always enough, and a decline and an acceptance must not mean the same
     *  thing to it. Owned by the effect below. */
    const shareWatchRef = useRef<ReturnType<typeof createShareLoadWatch> | null>(null);
    // `isMuted` is the mute IN FORCE: the member's own, or one the call
    // imposes (listen-only, no SPEAK, an AFK channel). `selfMuted` is the
    // member's OWN choice, what Mute/Unmute last set (deafening mutes too).
    // Lifting an imposed mute restores `selfMuted`, never "unmuted": a member
    // who muted themselves before their microphone died used to come back
    // live when it returned.
    const [isMuted, setIsMuted] = useState(false);
    const [selfMuted, setSelfMuted] = useState(false);
    const [isDeafened, setIsDeafened] = useState(false);
    /** Why a mute toggle refused — shown as a Toast so a hotkey no-op is
     *  never silent (a silent refusal reads as "the hotkey is broken"). */
    const [muteNotice, setMuteNotice] = useState<string | null>(null);
    const [isConnecting, setIsConnecting] = useState(false);
    const [error, setError] = useState<string | null>(null);
    const [showPermissionHelp, setShowPermissionHelp] = useState(false);
    const [isScreenSharing, setIsScreenSharing] = useState(false);
    // From the Share click until the share is live: WebView2 holds a window
    // capture for up to 5 s waiting for its first frame (useShareStarting.ts).
    // Ended by the dialog closing (every outcome of a go-live closes it) and
    // by a cancelled picker.
    const shareStarting = useShareStarting(isScreenSharing);
    // One share start at a time, the dialog's or a host's, and a Stop, or the
    // picture ending, that reaches it before it is live (shareStarts.ts).
    const [shareStarts] = useState(() => new ShareStarts());
    const [isCameraOn, setIsCameraOn] = useState(false);
    const [noiseMode, setNoiseMode] = useState<NoiseSuppressionMode>(() => getNoiseSuppressionMode());
    // Whether the DeepFilter option is offered — Settings → Advanced →
    // Experimental. Tracked as state so flipping the gate while this panel is
    // mounted updates the dropdown without a remount.
    const [dfGateOpen, setDfGateOpen] = useState(() => isDeepFilterGateOpen());
    useEffect(() => {
        const sync = () => setDfGateOpen(isDeepFilterGateOpen());
        window.addEventListener('settingsChanged', sync);
        return () => window.removeEventListener('settingsChanged', sync);
    }, []);
    const [showStreamSettings, setShowStreamSettings] = useState(false);
    // Share goes straight to the picker ('quick'); the arrow beside it opens
    // the settings first ('settings'). See ScreenShareModal's `launch`.
    const [shareLaunch, setShareLaunch] = useState<'quick' | 'settings'>('quick');
    // Audio sources while live (desktop): add/drop apps without restarting.
    const [showStreamAudio, setShowStreamAudio] = useState(false);
    // Stream quality while live: resolution / frame rate of the running share.
    const [showLiveQuality, setShowLiveQuality] = useState(false);
    // Right-click your own stream → Stream Quality reaches this panel by event
    // (the stream tile does not own it).
    useEffect(() => {
        const open = () => setShowLiveQuality(true);
        window.addEventListener(OPEN_SHARE_QUALITY_EVENT, open);
        return () => window.removeEventListener(OPEN_SHARE_QUALITY_EVENT, open);
    }, []);
    // Multi-streamer support: Map of userId -> { username, stream }
    const [screenSharers, setScreenSharers] = useState<Map<number, { username: string; stream: MediaStream | null }>>(new Map());
    // Stream WATCH selection lives ONLY in globalSelectedStreams (voiceState):
    // every entry point mutates it via selectStream/deselectStream — the
    // VoiceStage Watch button and StreamStage cards (via Chat), remote
    // control's auto-watch, and this panel's own handlers. A component-state
    // mirror used to shadow it and silently clobber global-side selections.
    const selfPreviewRef = useRef<HTMLVideoElement>(null);
    // App matched to the shared window during screen capture (for "app audio").
    const cameraPreviewRef = useRef<HTMLVideoElement>(null);
    const isInVoiceRef = useRef(false);
    // Users we have SPOKEN a join for in this room, mapped to the name we
    // announced them under. Announcements are transitions of THIS map, not of
    // the raw (asymmetric, replayed) events. The name is retained because
    // StreamStopped carries only an id, and by the time announceLeave runs the
    // roster entry has already been deleted by earlier-registered handlers.
    const announcedRef = useRef<Map<number, string>>(new Map());
    // While Date.now() is below this, transitions seed the set SILENTLY (the
    // join-time replay of everyone already here, and the post-reconnect burst).
    // A timestamp rather than a flag, so an aborted join can never leave
    // announcements permanently muted.
    const speechMuteUntilRef = useRef(0);
    // Joins we were told about but have NOT chimed yet — the chime waits for
    // the peer's media to be reachable (see utils/pendingJoins). One interval
    // exists only while this is non-empty.
    const pendingJoinsRef = useRef(new PendingJoins());
    const pendingTimerRef = useRef<ReturnType<typeof setInterval> | null>(null);

    // Detect mobile for hiding screen share option (the same answer the
    // sharing settings follow: settingsModal.utils screenShareOffered). The
    // Android app shares from its native half (api/nativeScreenShare.ts),
    // when the installed APK carries it.
    const nativeShare = nativeScreenShareAvailable();
    // Whether a share can start here at all, and if not why (phone browsers,
    // an iPad asking for desktop sites, an old APK): shareAvailability.ts.
    // `isMobile` keeps its old name and meaning, "no Share on this device".
    const shareHere = shareAvailability(currentShareEnv(nativeShare, hostScreenShare() !== null, Capacitor.getPlatform()));
    const isMobile = !shareHere.canShare;

    // The PANEL-LAYOUT gate — DESIGN_PHILOSOPHY §2: it IS mobile.css's media
    // query (utils/phonePanel.ts), and nothing else. This decides whether the
    // compact panel is the fixed bottom bar (collapsible, height-reserved).
    // It used to add `|| isNativeMobile()`, which made the JS gate wider than
    // the CSS one: the native shell above 1024 CSS px (an iPad in landscape)
    // rendered an expand chevron that toggled nothing, because every collapse
    // rule lives inside the media query. Live-subscribed so rotating across
    // the boundary re-renders; the UA-sniff `isMobile` answers a different
    // question ("no screen-share picker on this device") and must not gate
    // layout.
    const [isPhonePanel, setIsPhonePanel] = useState(() => phonePanelQuery()?.matches ?? false);
    useEffect(() => {
        const mq = phonePanelQuery();
        if (!mq) return;
        const onChange = () => setIsPhonePanel(mq.matches);
        mq.addEventListener('change', onChange);
        return () => mq.removeEventListener('change', onChange);
    }, []);

    // Mobile: the full control set is behind an expand chevron. Collapsed is
    // the DEFAULT — the full panel is ~230px tall, which with the soft
    // keyboard up left no room for messages at all (the "everything stacked
    // on top of each other while typing" report).
    const [controlsExpanded, setControlsExpanded] = useState(false);
    // The phone's call bar opened to all its controls: Back folds it first.
    useBackClose(() => setControlsExpanded(false), controlsExpanded && isPhonePanel && isInVoice);
    const panelRef = useRef<HTMLDivElement>(null);

    // Mobile: publish the panel's REAL height so mobile.css can reserve
    // exactly that much room above the bottom nav for .chat-main and the
    // side panels. The old hardcoded 172px drifted from the panel's actual
    // size as controls were added, leaving the composer covered by the
    // panel's top rows. documentElement, not the panel: the panel is
    // portaled to <body> while the readers are elsewhere in the tree.
    useEffect(() => {
        if (!isPhonePanel) return;
        const el = panelRef.current;
        if (!el) return;
        const apply = () => document.documentElement.style.setProperty(
            '--mobile-voice-panel-h', `${Math.ceil(el.getBoundingClientRect().height)}px`);
        apply();
        const ro = new ResizeObserver(apply);
        // The BORDER box: the phone's sideways layout and the stream takeover
        // (phoneLandscape.css) change only the bar's padding, which the
        // default content-box observation never reports, and the reservation
        // went stale by those pixels.
        ro.observe(el, { box: 'border-box' });
        return () => {
            ro.disconnect();
            document.documentElement.style.removeProperty('--mobile-voice-panel-h');
        };
    }, [isPhonePanel]);

    // Coming back to the foreground: resume any remote-voice element the
    // platform paused AND our background nudge could not restart (iOS Safari
    // refuses play() while hidden). Companion to keepVoiceAudioAlive above.
    useEffect(() => installVoiceAudioResume(), []);

    // Camera PiP (Picture-in-Picture) state for mobile
    // Where the self-view is, and its drag (usePipDrag: a press is a tap until
    // it moves, and only a press that started on it moves it).
    const pipDrag = usePipDrag();
    const pipPosition = pipDrag.position;
    const isDragging = pipDrag.isDragging;
    const [isFullscreen, setIsFullscreen] = useState(false);
    // Android's BACK leaves the camera's full-screen self-view (its Exit
    // Fullscreen) instead of sending the app away with it still up.
    useBackClose(() => setIsFullscreen(false), isCameraOn && isFullscreen);
    // The camera's full screen is over the whole window, the chat's messages
    // with it (chatCover.ts).
    useCoversChat(isCameraOn && isFullscreen);
    const pipRef = useRef<HTMLDivElement>(null);
    // The camera this device has on, and the camera menu (api/rtc/cameraChoice.ts).
    const ownCamera = useLocalCamera();
    // The camera list kept current while the camera is on: a webcam plugged
    // in mid-call brings its Flip and the camera arrow (cameraChoice.watchCameraList).
    useEffect(() => (isCameraOn ? watchCameraList() : undefined), [isCameraOn]);
    // Full screen and back: the focus to full screen's Exit, then back to the
    // self-view's button (the camera button, once the camera is off), never
    // left on nothing (useFocusAcrossTakeover).
    const fullscreenExitRef = useRef<HTMLButtonElement>(null);
    const selfViewMenuRef = useRef<HTMLButtonElement>(null);
    const cameraButtonRef = useRef<HTMLButtonElement>(null);
    useFocusAcrossTakeover(isCameraOn && isFullscreen,
        () => fullscreenExitRef.current,
        () => selfViewMenuRef.current ?? cameraButtonRef.current);
    // Turned off (full screen's Turn Off Camera, the menu's Turn off camera):
    // the self-view that had the focus goes, and the camera button takes it.
    useFocusAcrossTakeover(isCameraOn, () => null, () => cameraButtonRef.current);
    const [cameraMenu, setCameraMenu] = useState<{ at: { x: number; y: number }; opener: HTMLElement; fromKeyboard: boolean; from: CameraMenuOpener } | null>(null);
    const [cameraSwitching, setCameraSwitching] = useState(false);
    const cameraSwitchingRef = useRef(false);

    // Track which users are currently speaking
    // Mic-health warning (silent capture / dead noise-suppression graph): the
    // "everyone says they can't hear me but everything looks fine" class.
    // Two writers share this slot, so clears are matched against the message.
    const [micNotice, setMicNotice] = useState<string | null>(null);
    // Joined without any usable microphone — receive-only participation.
    const [listenOnly, setListenOnly] = useState(false);
    // In the call WITHOUT SPEAK: listenOnly is set too (every mic gate already
    // honours it); this one changes the copy and forbids any path from ever
    // re-opening the mic (noise mode, device watchdog, settings).
    const [speakDenied, setSpeakDenied] = useState(false);
    const speakDeniedRef = useRef(false);
    // Joined without a microphone ON PURPOSE (Settings > Voice, or a
    // stream-only account): listenOnly is set too; this changes the copy (no
    // "no microphone detected" help) and keeps the idle move off, since it
    // reads voice activity this member cannot have.
    const [micOffByChoice, setMicOffByChoice] = useState(false);
    const micOffByChoiceRef = useRef(false);
    // SPEAK arrived mid-call while denied — takes effect on the next join.
    const [speakGrantedPending, setSpeakGrantedPending] = useState(false);
    // Receiver-side SPEAK enforcement for both transports (see speakGate.ts).
    const speakGateRef = useRef(new SpeakGate());
    // The in-call voice attach (built by joinVoice): the gate re-delivers a
    // held stream through it when the server grants SPEAK.
    const deliverVoiceRef = useRef<((userId: number, stream: MediaStream) => void) | null>(null);
    const canSpeakRef = useRef(canSpeak);
    const canConnectRef = useRef(canConnect);
    const streamOnlyRef = useRef(streamOnly);
    // Always-fresh handles for the always-on WS effect and joinVoice (the
    // callbacks are defined further down, after broadcastStatus).
    const applySpeakStateRef = useRef<(userId: number, canSpeak: boolean, receives: boolean, streamOnly: boolean) => void>(() => { /* not mounted yet */ });
    const denySpeakLocallyRef = useRef<() => Promise<void>>(async () => { /* not mounted yet */ });
    useEffect(() => { canSpeakRef.current = canSpeak; }, [canSpeak]);
    useEffect(() => { canConnectRef.current = canConnect; }, [canConnect]);
    useEffect(() => { streamOnlyRef.current = streamOnly; }, [streamOnly]);
    // Aggregate media-E2EE status (polled) so the UI can show a lock — a
    // server-forced downgrade to transport-only is then visible.
    const [mediaSecure, setMediaSecure] = useState<{ total: number; encrypted: number; supported: boolean; enforced: boolean; unconfirmed?: boolean }>(
        { total: 0, encrypted: 0, supported: true, enforced: false },
    );
    // Per-peer downgrade reasons, so the (i) tooltip can explain WHICH peer is
    // downgraded and WHY, rather than just "not encrypted".
    const [e2eeDetail, setE2eeDetail] = useState<{ userId: number; encrypted: boolean; reason: MediaE2eeReason }[]>([]);
    useEffect(() => {
        const tick = () => {
            // Read the ACTIVE transport: LiveKit facts on SFU calls, mesh peer
            // state otherwise. (On SFU the mesh manager has 0 peers, so a
            // webrtcManager-only poll kept total at 0 and the badge never
            // mounted — the deferred re-audit item.)
            const src = sfuMode ? sfuManager : webrtcManager;
            // Unchanged → the same object, so a quiet tick renders nothing
            // (both calls build a fresh object every time; stableState.ts).
            setMediaSecure(prev => keepSummary(prev, src.mediaEncryptionSummary()));
            setE2eeDetail(prev => keepDetail(prev, src.allMediaE2eeStatuses()));
        };
        tick();
        const iv = setInterval(tick, 2000);
        return () => clearInterval(iv);
    }, [sfuMode]);

    // --- Inactivity auto-move to AFK ---------------------------------------
    // Discord's rules, copied (see utils/afkIdle.ts for the contract and the
    // history): silent for the server's AFK window AND no input → moved to
    // the AFK channel. Muted / deafened / listen-only / watching a stream do
    // NOT exempt — they used to, and since everyone mutes before walking
    // away, the move had become nearly unreachable ("users are not getting
    // kicked when AFK"). Not armed in an AFK channel, or when there's no AFK
    // channel to move to (parent passes no onInactive).
    const inactivityTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
    // Server-configurable window (Discord's 1/5/15/30/60 min); ref so live
    // timer callbacks read the current value without re-arming churn.
    const afkTimeoutMsRef = useRef(afkTimeoutMs);
    useEffect(() => { afkTimeoutMsRef.current = afkTimeoutMs; }, [afkTimeoutMs]);
    // Refs so the timer callback reads current values without re-arming churn.
    const isScreenSharingRef = useRef(isScreenSharing);
    const listenOnlyRef = useRef(false);
    const isCameraOnRef = useRef(isCameraOn);
    const onInactiveRef = useRef(onInactive);
    const isAfkChannelRef = useRef(isAfkChannel);
    const isMutedRef = useRef(false);
    /** Mirrors `selfMuted`, written WITH it (never by an effect after the
     *  commit): the mic-back recovery reads it in the same tick. */
    const selfMutedRef = useRef(false);
    /** The arrivalChoice prop, for the FIRST join attempt only (joinVoice
     *  takes it; leaving drops it). Read once: the prop is fixed per mount. */
    const arrivalChoiceRef = useRef<SelfVoiceChoice | null>(arrivalChoice);
    // In-app input — the browser/mobile stand-in for the OS idle probe (and
    // the only input signal a web build can see). A ref write per event; no
    // state, no re-renders, no throttling needed.
    const lastAppInputRef = useRef<number | null>(null);
    /** Watching someone else's stream — presence on the no-OS-probe AFK path
     *  only (utils/afkIdle.ts). Fed from the stream-state subscription below. */
    const watchingStreamRef = useRef(false);
    useEffect(() => {
        const mark = () => { lastAppInputRef.current = Date.now(); };
        const opts = { capture: true, passive: true } as AddEventListenerOptions;
        window.addEventListener('pointerdown', mark, opts);
        window.addEventListener('keydown', mark, opts);
        window.addEventListener('touchstart', mark, opts);
        window.addEventListener('wheel', mark, opts);
        return () => {
            window.removeEventListener('pointerdown', mark, { capture: true });
            window.removeEventListener('keydown', mark, { capture: true });
            window.removeEventListener('touchstart', mark, { capture: true });
            window.removeEventListener('wheel', mark, { capture: true });
        };
    }, []);
    // Live deafen state read from the setOnRemoteStream callback: a peer that
    // (re)connects while we're deafened must have its <audio> start muted, else
    // deafen is bypassed for anyone who joins after we deafened. (audit M8)
    const isDeafenedRef = useRef(isDeafened);
    // Always-fresh clip map for the announce callbacks (they're deps of the big
    // WS-handler effect — reading through a ref keeps a members refetch from
    // tearing down every handler).
    const memberSoundsRef = useRef(memberSounds);
    memberSoundsRef.current = memberSounds;
    // Peers we have ALREADY been told are screen-sharing. A share announcement
    // is news only on the transition into this set — the same shape as
    // `announcedRef` for join chimes, and for the same reason: the raw events
    // are replayed, not edges.
    //
    // This deliberately does NOT ask "do we hold live video from them". Media
    // can arrive BEFORE the announcement (handleScreenShareStream has an
    // explicit no-entry branch for it; over the SFU, LiveKit pushes the track
    // independently of our socket, so it routinely wins), and treating that as
    // "already sharing" would swallow the chime and the tile auto-open for a
    // genuinely new share.
    const sharingAnnouncedRef = useRef(new ShareAnnouncements());
    // Freshest broadcastStatus for the presence re-assert paths (UserJoined
    // timer, reconnect) — assigned once the callback exists below.
    const broadcastStatusRef = useRef<(muted: boolean, deafened: boolean) => void>(() => {});
    /** Clip replay buffer armed on THIS machine (docs/CLIPS.md, roster badge). */
    const isBufferingRef = useRef(false);
    const [clipArmed, setClipArmed] = useState(false);
    /** Presence spans of everyone seen in this room while the buffer was armed
     *  — the client's declared-participants input for a proposal, bounded to
     *  the clip's WINDOW at proposal time (api/clips/clipParticipants.ts). The
     *  server unions it with its own log and can only ADD approvers, never
     *  remove — so a set that only ever grew from the arm made everyone who
     *  had been in the call since you joined a required approver, offline or
     *  not (2026-09-02). Reset on a fresh arm; merged on a re-assert. */
    const declaredRef = useRef(new DeclaredParticipants());
    useEffect(() => {
        // Arming/disarming is the ONE event no existing broadcastStatus caller
        // fires on; without this the badge only appears at the next mute toggle.
        const un = onClipArmedChange((armed) => {
            const wasArmed = isBufferingRef.current;
            isBufferingRef.current = armed;
            if (armed && !wasArmed) {
                // A fresh arm: the presence record starts from the room as it
                // is right now.
                declaredRef.current.reset(clipPresence(roomId), Date.now());
            } else if (armed) {
                // A re-assert while ALREADY armed (armNative fires once when
                // native capture starts and again when the worker confirms a
                // codec) — OBSERVE, never rebuild: someone who left the call
                // between the two notifications is already in the ring and
                // must keep their span, or the client under-declares a person
                // whose footage it holds (the server union can only ADD).
                declaredRef.current.observe(clipPresence(roomId), Date.now());
            }
            setClipArmed(armed);
            broadcastStatusRef.current(isMutedRef.current, isDeafenedRef.current);
        });
        return un;
    }, [roomId]);
    // `__pucaClipDiag()` in DevTools: the presence spans this client would
    // declare from, and the live outgoing proposal with the server's
    // per-approver `in_window` provenance. In-memory only — nothing here is
    // ever written to disk (a record of who was in which call is exactly what
    // this product does not keep). Mirrors `__pucaVoiceDiag` / `__pucaNotifyDiag`.
    useEffect(() => {
        const w = window as unknown as Record<string, unknown>;
        w.__pucaClipDiag = () => ({
            roomId,
            armed: isBufferingRef.current,
            replay: getReplayState().phase,
            spans: declaredRef.current.snapshot(),
            outgoing: getClipProposalState().outgoing,
        });
        return () => { delete w.__pucaClipDiag; };
    }, [roomId]);
    // The ref is written WITH the state, and only here, never by an effect
    // after the commit: a host's Stop, or a second Share, in the task right
    // after the share went live must already see it, and a pending effect
    // would write back a value from a render ago (shareStarts.ts).
    const setSharing = useCallback((on: boolean) => {
        isScreenSharingRef.current = on;
        setIsScreenSharing(on);
        // A Stop in the same batch as going live leaves the state React sees
        // unchanged, so the effect on isScreenSharing below never runs: the
        // OS sharing bar's hold taken at capture (and the tray's "sharing"
        // badge) is released here as well.
        if (!on) stopHidingCaptureBar();
    }, []);
    useEffect(() => { listenOnlyRef.current = listenOnly; }, [listenOnly]);
    useEffect(() => { isCameraOnRef.current = isCameraOn; }, [isCameraOn]);
    // isMutedRef / selfMutedRef / isDeafenedRef are written WITH their state,
    // by setMute below, never by an effect after the commit: a handler that
    // runs before the next render (two hotkeys in one task) must see the
    // previous handler's result.
    // Gone with the panel (the call ended): nothing is deafened any more.
    useEffect(() => () => setSelfDeafened(false), []);
    // The member's own mute/deafen, for a moderator's move to carry into the
    // destination's panel (Chat's `movedWith`, read through voiceState's
    // getSelfVoiceChoice). Only while in voice: leaving resets both, and that
    // reset must not overwrite what the member had chosen when a forced
    // removal ended the call (see voiceState).
    useEffect(() => {
        if (isInVoice) publishSelfVoiceChoice({ muted: selfMuted, deafened: isDeafened });
    }, [isInVoice, selfMuted, isDeafened]);
    useEffect(() => { onInactiveRef.current = onInactive; }, [onInactive]);
    useEffect(() => { isAfkChannelRef.current = isAfkChannel; }, [isAfkChannel]);

    // --- Input mode: voice activity / push-to-talk / push-to-mute -----------
    // The HOLD key gates the transmitted track locally (track.enabled) without
    // touching mute state or broadcasting status — per-press WS chatter would
    // be noise, and the speaking indicator already reflects what transmits.
    // An explicit mute (button/deafen/AFK) always wins over either hold key.
    const [voiceInputMode, setVoiceInputMode] = useState<'open' | 'pushToTalk' | 'pushToMute'>(
        () => loadSettings().voiceInputMode ?? 'open');
    const voiceInputModeRef = useRef(voiceInputMode);
    useEffect(() => { voiceInputModeRef.current = voiceInputMode; }, [voiceInputMode]);
    /** True while the PTT (or PTM) key is physically held. */
    const holdKeyDownRef = useRef(false);
    // Mirror of holdKeyDownRef for the UI: push-to-mute/push-to-talk gate the
    // outgoing track silently, and with NO visual change a working hold reads
    // as "hold to mute doesn't work" (exactly the field report — the RTP gate
    // was verified live while the UI showed nothing).
    const [holdKeyDown, setHoldKeyDown] = useState(false);

    // The member's mute and deafen as they stand NOW (the refs), what the call
    // imposes NOW, and the one writer of both - refs first, then the state the
    // render shows. Every mute/deafen transition is a selfMute.ts function of
    // muteNow(), written back through setMute() before anything reads it again.
    const muteNow = useCallback((): SelfMute => ({
        muted: isMutedRef.current, selfMuted: selfMutedRef.current, deafened: isDeafenedRef.current,
    }), []);
    const constraintsNow = useCallback((): MuteConstraints => ({
        afk: isAfkChannelRef.current, speakDenied: speakDeniedRef.current, listenOnly: listenOnlyRef.current,
    }), []);
    const setMute = useCallback((next: SelfMute) => {
        isMutedRef.current = next.muted;
        selfMutedRef.current = next.selfMuted;
        isDeafenedRef.current = next.deafened;
        setIsMuted(next.muted);
        setSelfMuted(next.selfMuted);
        setIsDeafened(next.deafened);
        setSelfDeafened(next.deafened);
    }, []);

    /** Single authority over whether the mic track transmits, from the refs
     *  (selfMute.ts micOpen): deafened or muted never, an AFK channel or no
     *  SPEAK never, push-to-talk only while held. */
    const applyMicGate = useCallback(() => {
        if (listenOnlyRef.current) return; // no track to gate
        webrtcManager.setAudioEnabled(micOpen(muteNow(), constraintsNow(), voiceInputModeRef.current, holdKeyDownRef.current));
    }, [muteNow, constraintsNow]);

    const clearInactivity = useCallback(() => {
        if (inactivityTimer.current) { clearTimeout(inactivityTimer.current); inactivityTimer.current = null; }
    }, []);
    /** Arm the idle check `ms` from now. The timer firing at all proves no
     *  speech reset it in the meantime (the VAD calls resetInactivity), so
     *  the check only has to separate present-but-silent from away — which
     *  decideAfk (utils/afkIdle.ts) does from the input signals, per
     *  Discord's rules. Fail-OPEN on a probe error: wrongly moving a present
     *  user is the worse failure, so a full quiet window must pass again
     *  before the next look. */
    const armInactivity = useCallback(function arm(ms: number) {
        clearInactivity();
        // Only arm when a move is possible and meaningful.
        // No microphone by choice: no voice activity can ever reset the
        // timer, so it would only measure how long the member stayed.
        if (!onInactiveRef.current || isAfkChannelRef.current || micOffByChoiceRef.current) return;
        inactivityTimer.current = setTimeout(() => {
            void (async () => {
                const timeoutMs = afkTimeoutMsRef.current;
                // Desktop: ANY system-wide input is presence. Someone deep in
                // a game — silent, push-to-talk idle — generates constant
                // keyboard/mouse input the app can never observe as speech,
                // and used to be yanked to AFK mid-match. GetLastInputInfo is
                // a single idle-seconds number (no input contents). <0 means
                // the platform has no probe (non-Windows desktop) — treated
                // as absent so the in-app fallback decides, never as
                // "present forever".
                let osIdleSecs: number | null = null;
                if (isTauri()) {
                    try {
                        const { invoke } = await import('@tauri-apps/api/core');
                        const idleSecs = await invoke<number>('get_idle_seconds');
                        if (idleSecs >= 0) osIdleSecs = idleSecs;
                    } catch { arm(timeoutMs); return; }
                } else if (hostReportsIdle()) {
                    // An embedding host sees input this page never does: on a
                    // Steam Deck the player's input goes to the game and the
                    // Deck's controls, and the hidden page sees none of it.
                    // Same fail-open on an error as the desktop probe.
                    try {
                        osIdleSecs = combineHostIdle(await hostIdleSeconds(), lastAppInputRef.current, Date.now());
                    } catch { arm(timeoutMs); return; }
                }
                const d = decideAfk({
                    timeoutMs,
                    broadcasting: isScreenSharingRef.current || isCameraOnRef.current,
                    // A phone viewer in the docked mini-player touches nothing;
                    // without this the mini-player moved its own viewer to AFK.
                    // Ignored wherever an OS probe answered (desktop).
                    watching: watchingStreamRef.current,
                    osIdleSecs,
                    lastAppInputMs: lastAppInputRef.current,
                    nowMs: Date.now(),
                });
                if (d.action === 'move') onInactiveRef.current?.();
                else arm(d.recheckInMs);
            })();
        }, ms);
    }, [clearInactivity]);
    const resetInactivity = useCallback(() => {
        armInactivity(afkTimeoutMsRef.current);
    }, [armInactivity]);
    // Clear on unmount (also covers the remount when the parent moves us).
    useEffect(() => clearInactivity, [clearInactivity]);

    // Apply the "Require encryption for calls" enforcement to the WebRTC
    // manager: either the per-user setting OR the server-admin policy turns it
    // on (fail-closed OR). Re-applies on the settingsChanged event and whenever
    // the server policy changes.
    // Mirrored into state so the pre-join notice below re-renders when the
    // user flips the setting while looking at this panel.
    const [requireE2ee, setRequireE2ee] = useState(() => loadSettings().requireMediaE2ee || serverRequireMediaE2ee);
    useEffect(() => {
        const apply = () => {
            const required = loadSettings().requireMediaE2ee || serverRequireMediaE2ee;
            webrtcManager.setRequireMediaE2ee(required);
            setRequireE2ee(required);
        };
        apply();
        const onChange = () => apply();
        window.addEventListener('settingsChanged', onChange);
        return () => window.removeEventListener('settingsChanged', onChange);
    }, [serverRequireMediaE2ee]);

    // Can THIS engine encrypt live media on the transport this channel uses?
    // Both probes are static feature detection — mesh is mediaCrypto's
    // (Chromium's createEncodedStreams, or the standard RTCRtpScriptTransform
    // on Firefox and Safari), SFU is livekit's (which accepts the same two) —
    // so the answer is known on the FIRST render.
    // The polled `mediaSecure.supported` carries the same value but starts
    // optimistic, and the mount-time auto-join ran before the first poll
    // landed: a Firefox user under the default enforcement was auto-joined
    // into a call where nothing played, and only then told why.
    const engineSupported = sfuMode ? isE2EESupported() : isMediaE2eeSupported();
    const preJoinNotice = localMediaNotice({
        supported: engineSupported,
        required: requireE2ee,
        serverRequired: serverRequireMediaE2ee,
        sfuMode,
        // A mesh call whose encryption could not be confirmed (and will be
        // tried again) is not an engine that cannot: different words, and no
        // advice to turn the setting off. The poll's `unconfirmed` is what
        // re-renders this when it changes.
        unconfirmed: !sfuMode && (mediaSecure.unconfirmed === true || isScriptTransformSuspended()),
    });
    const voiceDetectorCleanups = useRef<Map<number, () => void>>(new Map());

    // Refs for event listeners to allow cleanup
    const onStreamStartedRef = useRef<MessageHandler | null>(null);
    const onStreamStoppedRef = useRef<MessageHandler | null>(null);
    const onScreenShareStartedRef = useRef<MessageHandler | null>(null);
    const onScreenShareStoppedRef = useRef<MessageHandler | null>(null);
    const onCameraStartedRef = useRef<MessageHandler | null>(null);
    const onCameraStoppedRef = useRef<MessageHandler | null>(null);

    // Latest-teardown refs so the always-on RoomLeft handler (server-forced
    // eviction when another of our devices joins a different voice channel)
    // never calls a stale closure.
    const leaveVoiceRef = useRef<() => void>(() => { /* set below */ });
    const onDisconnectRef = useRef(onDisconnect);
    useEffect(() => { onDisconnectRef.current = onDisconnect; }, [onDisconnect]);
    // Mid-join window: joinVoice sends JoinRoom BEFORE getUserMedia resolves
    // (a permission prompt can hold that open for seconds), and isInVoiceRef
    // only flips true after. An eviction RoomLeft landing in that gap must not
    // be dropped by the !isInVoiceRef guard (zombie: UI in-voice, server
    // evicted) — it's recorded here and honored in joinVoice's finally.
    const joiningRef = useRef(false);
    const evictedWhileJoiningRef = useRef(false);

    // Keep ref in sync, and publish self-presence for chrome that must stay
    // out of a live call's way (UpdateBanner). Cleanup covers unmount: a
    // panel torn down mid-call must not leave "in voice" latched.
    useEffect(() => {
        isInVoiceRef.current = isInVoice;
        setSelfInVoice(isInVoice);
        // Android: the keep-alive service takes the `microphone` foreground
        // type for the life of the call, so capture survives backgrounding on
        // 14+. Declared here, at the moment the call goes live and the app is
        // still in the foreground — the only moment the type can be taken.
        // A no-op everywhere else (and on APKs older than the extra).
        setVoiceKeepAlive(isInVoice);
        // One health line a minute in puca.log for the life of the call
        // (healthLog.ts), so a call that degrades after hours leaves evidence.
        if (isInVoice) startHealthLog(); else stopHealthLog();
        return () => { setSelfInVoice(false); setVoiceKeepAlive(false); stopHealthLog(); };
    }, [isInVoice]);

    // DeepFilter pauses while nobody can hear this mic, and resumes the moment
    // someone might (dfPause.ts, dfPauseDecision.ts). Everything it needs is
    // read live from here and re-read on each change - no polling.
    useEffect(() => {
        if (!isInVoice) return;
        return attachDfPause({
            roomId,
            selfId: currentUserId,
            mic: {
                read: () => webrtcManager.media.getLocalStreamSync()?.getAudioTracks()[0]?.enabled ?? null,
                subscribe: (cb) => webrtcManager.onMicGateChange(() => cb()),
            },
            socket: {
                read: () => wsClient.isConnected,
                subscribe: (cb) => {
                    window.addEventListener('wsConnected', cb);
                    window.addEventListener('wsClosed', cb);
                    return () => {
                        window.removeEventListener('wsConnected', cb);
                        window.removeEventListener('wsClosed', cb);
                    };
                },
            },
            transport: {
                // Mesh peer connections and SFU participants alike: each is
                // someone our mic reaches. An SFU call that is not connected
                // (still joining, reconnecting) is unknown, never "nobody".
                read: () => (sfuMode && !sfuManager.connected
                    ? null
                    : [...webrtcManager.peerUserIds(), ...sfuManager.participantUserIds()]),
                subscribe: (cb) => {
                    const offMesh = webrtcManager.onPeersChanged(cb);
                    const offSfu = sfuManager.onParticipantsChanged(cb);
                    return () => { offMesh(); offSfu(); };
                },
            },
            // Which session each of those connections is: a member who moved
            // the call to another device, or rejoined, is on a new one, and
            // their deafen status may still be the old device's.
            sessions: () => [...webrtcManager.peerSessions(), ...sfuManager.participantSessions()],
        });
    }, [isInVoice, roomId, currentUserId, sfuMode]);

    // Properly sync self-preview video srcObject when screen sharing
    useEffect(() => {
        if (isScreenSharing && selfPreviewRef.current) {
            const stream = webrtcManager.getScreenShareStreamForPreview();
            if (stream) {
                selfPreviewRef.current.srcObject = stream;
            }
        } else if (selfPreviewRef.current) {
            selfPreviewRef.current.srcObject = null;
        }
    }, [isScreenSharing]);

    // Keep WebView2's redundant "… is sharing a window" bar hidden for the whole
    // duration of a share (desktop only; no-op in the browser). Covers every
    // stop path and unmount via the cleanup, and re-hides if Chromium re-shows it.
    // The stream boost rides the same lifecycle: while viewers are watching this
    // share, the webview capture/encode processes get CPU priority over a
    // foreground game (the "laggy until tabbed out" fix — see streamBoost.ts).
    // The diagnostic sampler rides it too, logging to file unattended — the
    // one moment a human could read the console live is exactly the moment a
    // fullscreen game has taken focus (see streamDiag.ts).
    useEffect(() => {
        if (isScreenSharing) { startHidingCaptureBar(); holdStreamBoost('voice-share'); holdStreamDiag('voice-share'); }
        else { stopHidingCaptureBar(); releaseStreamBoost('voice-share'); releaseStreamDiag('voice-share'); }
        return () => { stopHidingCaptureBar(); releaseStreamBoost('voice-share'); releaseStreamDiag('voice-share'); };
    }, [isScreenSharing]);

    // Is this machine actually keeping up with the share it was asked for?
    // The browser has always answered that in `qualityLimitationReason` and
    // the app has only ever written it to a log file. On a machine encoding in
    // software — which, per every field log, is every machine — that answer is
    // the difference between "my game went choppy for no reason" and one click.
    // And a share LOSING frames with nothing limited (captures jumping
    // between 30 and 49 of 60, 26 sent) is asked about too, since 2026-10-26
    // (shareHealth.ts), with a step for that share alone. Once, then once
    // more after each step actually taken, and never after a decline.
    useEffect(() => {
        if (!isScreenSharing) { setLoadOffer(null); return; }
        const watch = createShareLoadWatch();
        shareWatchRef.current = watch;
        let stopped = false;
        const timer = setInterval(() => {
            void sampleShareEncode().then(sample => {
                if (stopped || !watch.add(sample)) return;
                const why = watch.reason();
                if (!why) return;
                // Built from the size actually being captured: every quality
                // here is a CEILING, so "Source" on a 1080p monitor is 1080p,
                // and a step down chosen from the label alone would have
                // offered a ceiling above it and changed nothing. And from
                // the quality the share RUNS at: after a step for this share
                // alone, the remembered one is not it (liveShareOffer).
                const offer = liveShareOffer(why, rememberedQuality(loadSettings()), shareCaptureSize());
                // Null = already at the smallest setting, so there is nothing
                // to offer and saying so would be bad news with no action.
                if (offer) setLoadOffer(offer);
                // puca.log as well as the console: the report this answers
                // had the numbers and no line saying the share ran short.
                logRtcEvent(shareLoadLogLine(why, watch.encoder(), offer?.to ?? null), 'warn');
            });
        }, SAMPLE_MS);
        return () => { stopped = true; clearInterval(timer); shareWatchRef.current = null; };
    }, [isScreenSharing]);

    // The 5 s sampler while WATCHING someone else's share as well as while
    // sharing (streamDiag.ts): a viewer's freezes were only ever in the
    // minute line. Desktop only, as the sampler is.
    useEffect(() => {
        if (!isInVoice) return;
        return holdStreamDiagWhile(
            WATCH_HOLDER,
            () => [...globalSelectedStreams].some(id => id !== currentUserId),
            subscribeToStreamState,
        );
    }, [isInVoice, currentUserId]);

    // Stream-audio capture health (events from appAudio.ts/ScreenShareModal):
    // a capture that dies mid-stream, or starts but never produces data
    // (usually the ticked apps are simply quiet), used to be invisible —
    // viewers just heard nothing while the streamer had no idea. A late first
    // chunk retracts the silence hint. These prefixes MUST match the exact
    // leading text of every message the handlers below set, or onRecovered
    // stops clearing a stale warning and it sticks for the rest of the call.
    useEffect(() => {
        const STREAM_AUDIO_MSGS = [
            'Stream audio capture failed',
            'No stream audio detected',
        ];
        const onError = () => {
            setError('Stream audio capture failed — viewers can no longer hear it. Restart the share to retry.');
        };
        const onSilent = () => {
            setError('No stream audio detected — the apps you ticked seem silent right now (this clears itself once sound plays).');
        };
        const onRecovered = () => {
            setError(prev => prev && STREAM_AUDIO_MSGS.some(m => prev.startsWith(m)) ? null : prev);
        };
        window.addEventListener('sovereign:stream-audio-error', onError);
        window.addEventListener('sovereign:stream-audio-silent', onSilent);
        window.addEventListener('sovereign:stream-audio-recovered', onRecovered);
        return () => {
            window.removeEventListener('sovereign:stream-audio-error', onError);
            window.removeEventListener('sovereign:stream-audio-silent', onSilent);
            window.removeEventListener('sovereign:stream-audio-recovered', onRecovered);
        };
    }, []);

    // Sync screenSharers to global for sidebar and Chat.tsx access
    useEffect(() => {
        globalScreenSharers.clear();
        globalStreamData.clear();
        screenSharers.forEach((data, id) => {
            globalScreenSharers.set(id, data.username);
            globalStreamData.set(id, data);
        });
        notifyStreamStateChange();
    }, [screenSharers]);

    // Drive the SFU subscriptions from the GLOBAL watch selection: a Watch
    // click starts the actual download, stop-watching stops it (the room
    // connects with autoSubscribe:false — see sfuManager). Subscribed to the
    // stream-state bus because every selection path notifies it. Own id is
    // excluded: we never subscribe to our own publications.
    useEffect(() => {
        const sync = () => {
            const others = [...globalSelectedStreams].filter(id => id !== currentUserId);
            watchingStreamRef.current = others.length > 0;
            sfuManager.setWatchedVideo(others);
        };
        sync();
        return subscribeToStreamState(sync);
    }, [currentUserId]);

    // Output volume / device changed in Settings: re-apply to every element
    // already playing. Without this the new value only reached peers who
    // connected afterwards, which reads as "the slider does nothing".
    useEffect(() => {
        const reapply = () => {
            const gain = outputGain();
            const mutes = getLocalUserMutes();
            const vols = getLocalUserVolumes();
            document.querySelectorAll('audio[id^="audio-"]').forEach(el => {
                const audio = el as HTMLAudioElement;
                const id = Number(audio.id.slice('audio-'.length));
                if (!Number.isFinite(id)) return;
                const muted = mutes[id] ?? false;
                const vol = vols[id] ?? 100;
                audio.volume = muted ? 0 : Math.max(0, Math.min(1, (vol / 100) * gain));
                applyOutputDevice(audio);
            });
        };
        window.addEventListener('settingsChanged', reapply);
        return () => window.removeEventListener('settingsChanged', reapply);
    }, []);

    // Listen for per-user volume/mute changes from UserContextMenu.
    // Applied straight to the <audio-${userId}> element's `.volume` (0..1). The
    // old WebAudio gain-node path was commented out ("TEMPORARY: bypass to ensure
    // playback works"), which left audioNodesRef empty and the slider dead — so
    // this uses HTMLMediaElement.volume instead: reliable, no graph, and it works
    // for BOTH the mesh and SFU transports (same audio elements). Composes with
    // deafen, which toggles the independent `.muted` flag.
    useEffect(() => {
        const applyUserVolume = (userId: number) => {
            const audio = document.getElementById(`audio-${userId}`) as HTMLAudioElement | null;
            if (!audio) return;
            const muted = getLocalUserMutes()[userId] ?? false;
            const vol = getLocalUserVolumes()[userId] ?? 100;
            // Master output volume from Settings multiplies the per-user one.
            // Without it the Settings slider moved nothing in a real call — it
            // only ever reached the panel's own test sound.
            audio.volume = muted ? 0 : Math.max(0, Math.min(1, (vol / 100) * outputGain()));
        };
        const handleVolumeChange = (e: CustomEvent<{ userId: number; volume: number }>) =>
            applyUserVolume(e.detail.userId);
        const handleMuteChange = (e: CustomEvent<{ userId: number; muted: boolean }>) =>
            applyUserVolume(e.detail.userId);

        window.addEventListener('userVolumeChanged', handleVolumeChange as EventListener);
        window.addEventListener('userMuteChanged', handleMuteChange as EventListener);

        return () => {
            window.removeEventListener('userVolumeChanged', handleVolumeChange as EventListener);
            window.removeEventListener('userMuteChanged', handleMuteChange as EventListener);
        };
    }, []);

    // The roster changed (join / leave / mute / REST rebuild): tell the
    // sidebar and the stage. Speaking is NOT a roster change — it goes through
    // the speaking store (voiceState.ts), so this callback's identity no longer
    // churns several times a second and the call's socket handlers, which
    // depend on it, stay registered instead of being torn down and re-added on
    // every word.
    const refreshVoiceUsersList = useCallback(() => {
        // Every roster change while armed: opens spans for newcomers, closes
        // the span of anyone BOTH the roster and the SFU have dropped
        // (StreamStopped / UserLeft / the REST rebuild / the SFU's terminal
        // peer-disconnect all end up here). With the room map gone, only
        // whoever the SFU still carries stays open.
        if (isBufferingRef.current) declaredRef.current.observe(clipPresence(roomId), Date.now());
        notifyVoiceUsersChange();
    }, [roomId]);

    /**
     * Announce a join ONCE, as a transition of `announcedRef`.
     *
     * The raw WS events are not one-per-arrival: the server replays a
     * StreamStarted for every existing streamer to a joining connection, every
     * member re-broadcasts its own StartStream 500 ms after any UserJoined, and
     * UserJoined itself used to add people to the roster SILENTLY. Meanwhile a
     * leave was announced unconditionally — so anyone who entered via
     * UserJoined (a peer reconnecting, or a join that failed at the mic prompt)
     * produced "X left the channel" with no preceding "X joined".
     */
    /**
     * Play the joining/leaving user's uploaded clip when they have one, the
     * synth chime otherwise. Falls back to the chime on any clip failure
     * (playCustomUserSound resolves false) so an event is never silent just
     * because a download/decode broke.
     *
     * Two cases take the plain chime instead of the clip, because a clip is
     * ARBITRARY USER CONTENT while the chime is a fixed tone:
     *  - deafened: deafen means "no other people's audio", and the clip is
     *    synthesised by THIS client through Web Audio, so muting their audio
     *    element wouldn't catch it;
     *  - blocked: same reasoning, and it matters more — blocking someone must
     *    not leave them able to play a sound of their choosing at you by
     *    rejoining voice. The local per-user mute covers their VOICE stream
     *    only, never this path.
     */
    const playAnnouncement = useCallback((id: number, kind: 'join' | 'leave') => {
        const fallback = kind === 'join' ? playUserJoinedSound : playUserLeftSound;
        // A member without SPEAK does not get their own recorded clip played
        // to the room either — it is their audio, like their voice.
        const suppressClip = isDeafenedRef.current || isBlocked(id) || speakGateRef.current.isDenied(id);
        const clipId = suppressClip ? null : (memberSoundsRef.current?.get(id)?.[kind] ?? null);
        if (clipId) {
            void playCustomUserSound(getFileUrl(clipId)).then(ok => { if (!ok) fallback(); });
        } else {
            fallback();
        }
    }, []);

    const announceJoin = useCallback((id: number, name: string) => {
        if (id === currentUserId || announcedRef.current.has(id)) return;
        announcedRef.current.set(id, name);
        if (!isInVoiceRef.current || Date.now() < speechMuteUntilRef.current) return;
        playAnnouncement(id, 'join'); // clip or chime (gated on voiceChime)
        // No spoken announcement for someone you blocked — TTS reads their
        // display name aloud, which is the same "reach you anyway" problem —
        // nor for a stream-only member, an automated account nobody needs
        // narrated (its chime and clip stay: playAnnouncement above).
        if (!isBlocked(id) && !isStreamOnlyMember(id)) speak(`${name} joined the channel`); // opt-in TTS
    }, [currentUserId, playAnnouncement]);

    /** Announce a leave only for someone we actually counted as present. */
    const announceLeave = useCallback((id: number, name?: string) => {
        if (id === currentUserId) return;
        const known = announcedRef.current.get(id);
        if (!announcedRef.current.delete(id)) return; // never announced → stay silent
        if (!isInVoiceRef.current || Date.now() < speechMuteUntilRef.current) return;
        playAnnouncement(id, 'leave'); // clip or chime (gated on voiceChime)
        if (!isBlocked(id) && !isStreamOnlyMember(id)) speak(`${name ?? known ?? 'Someone'} left the channel`); // opt-in TTS
    }, [currentUserId, playAnnouncement]);

    // ---- Join-announce gate -----------------------------------------------
    // The roster entry appears the instant we hear UserJoined/StreamStarted;
    // the CHIME waits until the peer's media is actually reachable (or the
    // timeout), because chiming on the first packet of a join had people
    // talking to someone who could not yet decrypt a word of it.

    /** Flip the `connecting` chip on a roster entry (both the stage tile and
     *  the sidebar row read it). Notifies through the bus directly. */
    const setConnecting = useCallback((id: number, on: boolean) => {
        const entry = globalVoiceUsers.get(roomId)?.get(id);
        if (!entry || !!entry.connecting === on) return;
        entry.connecting = on || undefined;
        notifyVoiceUsersChange();
    }, [roomId]);

    const stopPendingTimer = useCallback(() => {
        if (pendingTimerRef.current !== null) {
            clearInterval(pendingTimerRef.current);
            pendingTimerRef.current = null;
        }
    }, []);

    /** One tick: re-probe every pending join and announce the ones that are
     *  ready. Reads through refs so the interval identity never changes. */
    const tickPendingJoins = useCallback(() => {
        const joins = pendingJoinsRef.current;
        if (joins.size === 0) { stopPendingTimer(); return; }
        // A replay-mute window that opened AFTER these joins were admitted (our
        // own reconnect) must not swallow them: announceJoin would record them
        // silently and they would never chime. Hold the tick — the entries
        // keep their `since`, and resolve normally once the window has passed.
        if (Date.now() < speechMuteUntilRef.current) return;
        // Build the probe once per tick, not per id: allMediaE2eeStatuses walks
        // every remote participant.
        let probe: (id: number) => { encrypted: boolean; present: boolean };
        if (sfuMode) {
            const encryptedIds = new Set(sfuManager.allMediaE2eeStatuses().filter(s => s.encrypted).map(s => s.userId));
            probe = (id) => ({ encrypted: encryptedIds.has(id), present: sfuManager.hasParticipant(id) });
        } else {
            probe = (id) => ({ encrypted: webrtcManager.isMediaEncrypted(id), present: webrtcManager.isConnectedTo(id) });
        }
        const ready = joins.takeReady(probe, { graceMs: JOIN_PRESENT_GRACE_MS, timeoutMs: JOIN_ANNOUNCE_TIMEOUT_MS });
        const roster = globalVoiceUsers.get(roomId);
        for (const r of ready) {
            setConnecting(r.id, false);
            // Never announce a ghost: an entry the roster has since dropped
            // would leave a permanent announcedRef record that silences their
            // real rejoin.
            if (!roster?.has(r.id)) continue;
            console.log(`[VoicePanel] join of ${r.name} (${r.id}) ready via ${r.reason}`);
            announceJoin(r.id, r.name);
        }
        if (joins.size === 0) stopPendingTimer();
    }, [sfuMode, roomId, setConnecting, announceJoin, stopPendingTimer]);
    const tickPendingJoinsRef = useRef(tickPendingJoins);
    useEffect(() => { tickPendingJoinsRef.current = tickPendingJoins; }, [tickPendingJoins]);

    const startPendingTimer = useCallback(() => {
        if (pendingTimerRef.current !== null) return;
        pendingTimerRef.current = setInterval(() => tickPendingJoinsRef.current(), PENDING_JOIN_POLL_MS);
    }, []);

    /** The gate in front of announceJoin. announceJoin stays the single writer
     *  of announcedRef, so the "every leave chime had a join chime" invariant
     *  is untouched. */
    const requestJoinAnnounce = useCallback((id: number, name: string) => {
        if (id === currentUserId || announcedRef.current.has(id)) return;
        // Already held: the tick owns this one. A replayed StreamStarted that
        // lands inside a LATER mute window (our reconnect) must not re-classify
        // a held join as a silent seed — that would record it in announcedRef
        // and the chime would be lost for good.
        if (pendingJoinsRef.current.has(id)) return;
        // Silent-seed pass-through: not in voice (a sidebar observer has no
        // transport state to probe), or inside the join/reconnect replay
        // window — announceJoin records these without a sound today, and
        // holding them here would narrate a room full of people once the
        // window had passed.
        if (!isInVoiceRef.current || Date.now() < speechMuteUntilRef.current) {
            announceJoin(id, name);
            return;
        }
        if (pendingJoinsRef.current.add(id, name)) {
            setConnecting(id, true);
            startPendingTimer();
        }
    }, [currentUserId, announceJoin, setConnecting, startPendingTimer]);

    /** They left (or their claim was retracted) before we chimed: no late chime. */
    const dropPendingJoin = useCallback((id: number) => {
        if (pendingJoinsRef.current.drop(id)) setConnecting(id, false);
    }, [setConnecting]);

    // The channel-switch path unmounts (or re-keys) without running leaveVoice
    // — make sure neither the interval nor a stale chip outlives the panel for
    // this room. The cleanup closes over the OLD roomId, which is the room
    // whose chips need clearing.
    useEffect(() => () => {
        for (const id of pendingJoinsRef.current.clear()) setConnecting(id, false);
        stopPendingTimer();
    }, [setConnecting, stopPendingTimer]);

    // Pending presence re-broadcast timers (see handleUserJoined). A ref, not
    // an effect-local set: the always-on effect re-runs whenever its handler
    // deps change identity, and effect-local timers were cancelled on every
    // such re-run — losing legitimate re-broadcasts. Cleared per-room below.
    const rebroadcastTimersRef = useRef<Set<ReturnType<typeof setTimeout>>>(new Set());
    useEffect(() => {
        const timers = rebroadcastTimersRef.current;
        return () => { timers.forEach(t => clearTimeout(t)); timers.clear(); };
    }, [roomId]);

    // Always listen for StreamStarted/Stopped to track who's in voice (visible to everyone!)
    useEffect(() => {
        // Only initialize the room if it doesn't exist yet (don't clear existing users)
        if (!globalVoiceUsers.has(roomId)) {
            globalVoiceUsers.set(roomId, new Map());
        }
        // Refresh display from current state
        refreshVoiceUsersList();

        const handleStreamStarted = (msg: ServerMessage) => {
            const payload = msg.payload as {
                room_id: string;
                streamer: { id: number; username: string }
            };

            if (payload.room_id !== roomId) return;

            console.log(`[VoicePanel] StreamStarted from ${payload.streamer.username} (${payload.streamer.id})`);

            // Add to global tracking — PRESERVING mute/deafen: this event is
            // replayed for existing members on every join/reconnect, and the
            // old from-scratch write here wiped their status each time.
            upsertVoiceUser(roomId, { id: payload.streamer.id, username: payload.streamer.username });

            // Update display
            refreshVoiceUsersList();

            // Call INITIATION lives solely in joinVoice's onStreamStarted (Block
            // B) while in voice — doing it here too registered a second handler
            // for the same event, so every StreamStarted fired callUser twice and
            // logged everything twice. This always-on handler only maintains the
            // presence list (so the sidebar shows who's in a voice channel you're
            // NOT in) and requests the join chime (held until they're reachable).
            requestJoinAnnounce(payload.streamer.id, payload.streamer.username);
        };

        // Shared by StreamStopped AND UserLeft (see shouldTearDownDepartedPeer
        // for why both must do it): close the mesh peer and everything that
        // rode it. Idempotent — the stock client's StopStream-then-LeaveRoom
        // runs it twice, and closePeer on an unknown peer only bumps the
        // generation, which is what we want for a build still in flight.
        const retireDepartedPeer = (userId: number): boolean => {
            const ev = { roomId, userId };
            const ctx = {
                roomId,
                currentUserId,
                inVoice: isInVoiceRef.current,
                sfuMode,
                sfuSessionAlive: sfuMode && sfuManager.hasParticipant(userId),
            };
            if (!shouldTearDownDepartedPeer(ev, ctx)) return false;
            webrtcManager.closePeer(userId);
            document.getElementById(`audio-${userId}`)?.remove();
            // Their activity detector polls a stream that is now dead; the
            // in-call StreamStopped handler already drops it, UserLeft did
            // not, and a stale interval keeps voting on their indicator.
            const cleanup = voiceDetectorCleanups.current.get(userId);
            if (cleanup) {
                cleanup();
                voiceDetectorCleanups.current.delete(userId);
            }
            // Their camera rode the pc too: drop the tile AND the badge, and
            // notify -- the stage subscribes to that, not to the roster.
            globalCameraUsers.delete(userId);
            globalCameraStreams.delete(userId);
            notifyStreamStateChange();
            setUserSpeaking(userId, false);
            return true;
        };

        const handleStreamStopped = (msg: ServerMessage) => {
            const payload = msg.payload as { room_id: string; streamer_id: number };

            if (payload.room_id !== roomId) return;

            console.log(`[VoicePanel] StreamStopped from ${payload.streamer_id}`);

            // Capture the name BEFORE the delete below (the leave payload carries
            // only the id) so the TTS announcement can say who left.
            const leaverName = globalVoiceUsers.get(roomId)?.get(payload.streamer_id)?.username;

            // Remove from global tracking
            globalVoiceUsers.get(roomId)?.delete(payload.streamer_id);

            // Leaving voice implies any screen share ended — clear the tile +
            // selection too (a viewer that missed the ScreenShareStopped
            // broadcast otherwise keeps a stale LIVE badge + black tile), and
            // with it our record that they were announced, so a share after
            // they come back still counts as news.
            sharingAnnouncedRef.current.stopped(payload.streamer_id);
            setScreenSharers(prev => {
                if (!prev.has(payload.streamer_id)) return prev;
                const newMap = new Map(prev);
                newMap.delete(payload.streamer_id);
                return newMap;
            });
            deselectStream(payload.streamer_id, 'sharer-left');

            // Update display
            refreshVoiceUsersList();

            // Teardown stays unconditional on the EVENT — the peer and its
            // audio element must go regardless of whether we announce — EXCEPT
            // when the "departed" peer's LiveKit session is demonstrably still
            // alive: a WS blip on THEIR side makes the server broadcast
            // StreamStopped, but the SFU audio element is only ever created on
            // a TrackSubscribed, which never re-fires for a surviving session.
            // Removing it here silenced them PERMANENTLY ("voice stopped until
            // I disconnected and reconnected"). Their WS rejoin replays
            // StreamStarted and the roster heals; the audio must survive.
            // (All of that now lives in shouldTearDownDepartedPeer.)
            retireDepartedPeer(payload.streamer_id);
            // Gone before we chimed: no late chime, and announceLeave stays
            // silent because announceJoin never recorded them.
            dropPendingJoin(payload.streamer_id);
            announceLeave(payload.streamer_id, leaverName);
        };

        // Handle voice status updates (mute/deafen) - using ChatMessage with special prefix
        const handleChatMessage = (msg: ServerMessage) => {
            const payload = msg.payload as {
                room_id: string;
                sender: { id: number; username: string };
                content: string;
            };

            if (payload.room_id !== roomId) return;
            const status = parseVoiceStatus(payload.content);
            if (!status) return;
            // Stamped with when it arrived: dfPause.ts trusts a deafen only if
            // it was stated after the member's current media session began.
            if (applyVoiceStatus(roomId, payload.sender.id, status)) refreshVoiceUsersList();
        };

        // When a new user joins the room, add them to voice users and re-broadcast our presence
        const handleUserJoined = (msg: ServerMessage) => {
            const payload = msg.payload as { room_id: string; user: { id: number; username: string } };

            if (payload.room_id !== roomId) return;
            if (payload.user.id === currentUserId) return; // Don't respond to ourselves

            console.log(`[VoicePanel] UserJoined: ${payload.user.username} (${payload.user.id}) in room ${payload.room_id}`);

            // Add the new user to our voice users list (status-preserving:
            // a UserJoined for someone already listed must not reset them).
            upsertVoiceUser(roomId, { id: payload.user.id, username: payload.user.username });

            // Update the UI
            refreshVoiceUsersList();

            // Request the announcement now — the roster shows them at once,
            // but the chime itself waits until their media is reachable
            // (getUserMedia + SFU connect + E2EE can be seconds on mobile, and
            // chiming before that had people talking to someone who could not
            // hear them yet). A reconnecting peer also produces a StreamStarted
            // — the server re-asserts the voice claim on JoinRoom — but the
            // gate and announceJoin both dedup by id, so the pair never
            // double-chimes.
            requestJoinAnnounce(payload.user.id, payload.user.username);

            // If we're in voice, re-broadcast our presence after a short delay
            // so the new user can receive our StreamStarted. The timer must be
            // cancelled on room change/unmount and must re-check we are STILL
            // in voice when it fires: a captured roomId outliving a channel
            // switch made this send StartStream for the room we just left,
            // which the server rejects ("Not in this room") into a user-facing
            // alert.
            if (isInVoiceRef.current) {
                const timer = setTimeout(() => {
                    rebroadcastTimersRef.current.delete(timer);
                    if (!isInVoiceRef.current) return;
                    console.log(`[VoicePanel] Re-broadcasting voice presence for new user ${payload.user.username}`);
                    wsClient.startStream(roomId);
                    // ...and our mute/deafen right behind it. Status only ever
                    // rode the toggle, so a newcomer had no way to learn we
                    // were deafened until we toggled again. Same ordered
                    // socket: the StreamStarted above lands first, so the
                    // receiver already has our roster entry to apply this to.
                    broadcastStatusRef.current(isMutedRef.current, isDeafenedRef.current);
                }, 500);
                rebroadcastTimersRef.current.add(timer);
            }
        };

        // Handle screen share events - support multiple streamers
        const handleScreenShareStarted = (msg: ServerMessage) => {
            const payload = msg.payload as {
                room_id: string;
                streamer: { id: number; username: string };
                stream_id?: string | null;
            };
            if (payload.room_id !== roomId) return;
            // Authoritative signal for classifying their incoming video track:
            // a peer with no mic never pins a "voice stream", so without this
            // their camera would be filed as a screen share. The stream id
            // (absent from old peers/servers) upgrades that classification
            // from elimination to identity — see classifyRemoteVideo.
            webrtcManager.setPeerSharing(payload.streamer.id, true, payload.stream_id ?? null);

            // ScreenShareStarted is NOT proof that a share is new. A client
            // re-announces its share on every WS reconnect — that re-claim is
            // what stops the server tearing the tile down when the dead
            // connection is reaped — and the server also replays it to a
            // (re)joining connection from room state. So this event is news
            // only on the transition INTO sharingAnnouncedRef; otherwise the
            // "went live" chime fires again and a tile the viewer had
            // dismissed springs back open.
            const isReannounce = !sharingAnnouncedRef.current.announce(payload.streamer.id);

            setScreenSharers(prev => {
                const newMap = new Map(prev);
                // Keep an existing entry only while its stream is genuinely
                // LIVE — that preserves the original intent (never clobber a
                // good stream with a null placeholder: our OWN share set in
                // onGoLive, or a remote whose media already arrived) WITHOUT
                // the old trap: after an unclean disconnect a sharer's stale
                // dead-stream entry survived here forever, so their rejoin +
                // re-share kept showing the black tile.
                if (!hasLiveVideo(newMap.get(payload.streamer.id))) {
                    newMap.set(payload.streamer.id, { username: payload.streamer.username, stream: null });
                }
                return newMap;
            });
            if (isReannounce) return;
            // Opt-in viewing: never auto-open someone ELSE's stream. The LIVE
            // badge + Watch affordances (voice-stage tile button, floating
            // "Live Streams" button, StreamStage watch cards) are the way in.
            // Our OWN share keeps auto-opening, as before.
            if (payload.streamer.id === currentUserId) {
                selectStream(payload.streamer.id);
            }
            // Distinct "went live" sound for others' streams while you're in voice.
            if (isInVoiceRef.current && payload.streamer.id !== currentUserId) {
                playStreamStartSound();
            }
        };

        const handleScreenShareStopped = (msg: ServerMessage) => {
            const payload = msg.payload as { room_id: string; streamer_id: number };
            if (payload.room_id !== roomId) return;
            webrtcManager.setPeerSharing(payload.streamer_id, false);
            // They are no longer sharing, so their NEXT announcement is news.
            sharingAnnouncedRef.current.stopped(payload.streamer_id);

            setScreenSharers(prev => {
                const newMap = new Map(prev);
                newMap.delete(payload.streamer_id);
                return newMap;
            });
            deselectStream(payload.streamer_id, 'sharer-stopped');
            if (isInVoiceRef.current && payload.streamer_id !== currentUserId) {
                playStreamStopSound();
            }
        };

        // Server-forced eviction: another of OUR devices joined a different
        // voice channel, so the server removed us from this room (voice
        // exclusivity — "mobile overrides"). Tear the local session down.
        // Self-initiated leaves are ignored: leaveVoice() flips isInVoiceRef
        // false synchronously, long before the echoed RoomLeft arrives.
        const handleRoomLeft = (msg: ServerMessage) => {
            const payload = msg.payload as { room_id: string };
            if (payload.room_id !== roomId) return;
            // Eviction during the join's getUserMedia window: defer the
            // teardown to joinVoice's finally — running leaveVoice while the
            // join is still writing state would race it.
            if (joiningRef.current) {
                evictedWhileJoiningRef.current = true;
                return;
            }
            if (!isInVoiceRef.current) return;
            console.log('[VoicePanel] Server moved this user out of the room (another device took over) — tearing down');
            leaveVoiceRef.current();
            onDisconnectRef.current?.();
        };

        // Mirror of handleUserJoined: the voice-exclusivity eviction retracts
        // a departed member with UserLeft (they may hold no streamer claim, so
        // no StreamStopped is guaranteed). Without this, an evicted user
        // lingered in the in-call roster of everyone in the room.
        const handleUserLeft = (msg: ServerMessage) => {
            const payload = msg.payload as { room_id: string; user_id: number };
            if (payload.room_id !== roomId) return;
            if (payload.user_id === currentUserId) return; // RoomLeft handles self
            // Not gated on OUR delete succeeding: Chat's global UserLeft
            // handler is registered first and usually removes the roster
            // entry before this runs, which left the eviction leave-chime
            // dead. announceLeave has its own gate (only peers we announced),
            // and dropPendingJoin/refresh are idempotent.
            dropPendingJoin(payload.user_id);
            globalVoiceUsers.get(roomId)?.delete(payload.user_id);
            // MEDIA teardown, not just roster: UserLeft can be the ONLY event
            // a departure produces (a LeaveRoom with no StopStream before it,
            // or an evicted member holding no streamer claim), and the mesh pc
            // to the leaver otherwise stays open with our mic on it — they
            // keep hearing the room from outside every roster and beyond the
            // reach of every eviction path. Same predicate and same steps as
            // StreamStopped, so a leaver mid-share also loses their tile.
            const tornDown = retireDepartedPeer(payload.user_id);
            sharingAnnouncedRef.current.stopped(payload.user_id);
            setScreenSharers(prev => {
                if (!prev.has(payload.user_id)) return prev;
                const newMap = new Map(prev);
                newMap.delete(payload.user_id);
                return newMap;
            });
            deselectStream(payload.user_id, 'sharer-left');
            refreshVoiceUsersList();
            announceLeave(payload.user_id);
            // Forget their SPEAK state only once their media is really gone —
            // AFTER the leave clip, which the deny also suppresses. An SFU peer
            // whose LiveKit session survives a blip on their socket keeps it:
            // forgetting would let that still-live session be heard again.
            // Their next join starts from the server's word.
            if (tornDown) speakGateRef.current.forget(payload.user_id);
            if (tornDown) webrtcManager.forgetPeerReceives(payload.user_id);
            if (tornDown) setStreamOnlyMember(payload.user_id, false);
        };

        // Mesh receivers render only ANNOUNCED video (B7): keep the manager's
        // camera announcements current from this always-on handler, so the
        // join-time replay counts even before the in-call handlers mount.
        const handleCameraStartedAlways = (msg: ServerMessage) => {
            const payload = msg.payload as { room_id: string; user: { id: number } };
            if (payload.room_id !== roomId) return;
            webrtcManager.setPeerCamera(payload.user.id, true);
        };
        const handleCameraStoppedAlways = (msg: ServerMessage) => {
            const payload = msg.payload as { room_id: string; user_id: number };
            if (payload.room_id !== roomId) return;
            webrtcManager.setPeerCamera(payload.user_id, false);
        };

        wsClient.on('StreamStarted', handleStreamStarted);
        wsClient.on('StreamStopped', handleStreamStopped);
        wsClient.on('CameraStarted', handleCameraStartedAlways);
        wsClient.on('CameraStopped', handleCameraStoppedAlways);
        wsClient.on('ChatMessage', handleChatMessage);
        wsClient.on('UserJoined', handleUserJoined);
        wsClient.on('UserLeft', handleUserLeft);
        wsClient.on('ScreenShareStarted', handleScreenShareStarted);
        wsClient.on('ScreenShareStopped', handleScreenShareStopped);
        wsClient.on('RoomLeft', handleRoomLeft);
        // SPEAK rights from the server (the join replay, then every change).
        // Always-on like the camera handlers above, so the replay that lands
        // right after JoinRoom is counted before any voice stream arrives.
        const handleVoiceSpeakState = (msg: ServerMessage) => {
            const p = parseVoiceSpeakState(msg);
            if (!p || p.room_id !== roomId) return;
            applySpeakStateRef.current(p.user_id, p.can_speak, p.receives, p.stream_only);
        };
        wsClient.on('VoiceSpeakState', handleVoiceSpeakState);

        return () => {
            wsClient.off('VoiceSpeakState', handleVoiceSpeakState);
            wsClient.off('StreamStarted', handleStreamStarted);
            wsClient.off('StreamStopped', handleStreamStopped);
            wsClient.off('CameraStarted', handleCameraStartedAlways);
            wsClient.off('CameraStopped', handleCameraStoppedAlways);
            wsClient.off('ChatMessage', handleChatMessage);
            wsClient.off('UserJoined', handleUserJoined);
            wsClient.off('UserLeft', handleUserLeft);
            wsClient.off('ScreenShareStarted', handleScreenShareStarted);
            wsClient.off('ScreenShareStopped', handleScreenShareStopped);
            wsClient.off('RoomLeft', handleRoomLeft);
        };
    }, [roomId, currentUserId, refreshVoiceUsersList, requestJoinAnnounce, dropPendingJoin, announceLeave, sfuMode]);

    // Broadcast our status when mute/deafen changes — and (via the ref below)
    // whenever we re-assert presence: on a newcomer's UserJoined and after our
    // own reconnect. The status message is one-shot and never persisted, so
    // without those re-sends anyone who missed the toggle (or had our entry
    // rebuilt) showed us un-deafened. Guarded on the REF, not the state, so it
    // can be called from timers and reconnect handlers.
    const broadcastStatus = useCallback((muted: boolean, deafened: boolean) => {
        if (!isInVoiceRef.current) return;
        // Clip buffer armed? Read from the ref, not a parameter: six call sites
        // pass two args on every re-assert (mute, deafen, SFU connect, UserJoined
        // replay) and each of them must carry the CURRENT buffering flag — a
        // newcomer learns you are buffering from exactly that replay.
        const buffering = isBufferingRef.current;

        // Update global state
        const roomUsers = globalVoiceUsers.get(roomId);
        if (roomUsers && roomUsers.has(currentUserId)) {
            const user = roomUsers.get(currentUserId)!;
            user.isMuted = muted;
            user.isDeafened = deafened;
            user.isBuffering = buffering;
            user.noMic = listenOnlyRef.current;
            refreshVoiceUsersList();
        }

        // Broadcast to others via special message
        // selfMuted from the ref, like buffering: every caller passes only the
        // mute in force, and the member's own choice must be the CURRENT one.
        // noMic: in the call with no microphone track at all (none could be
        // opened, no SPEAK, or none on purpose) - shown as that, not as muted.
        wsClient.sendChatMessage(roomId, buildVoiceStatus({ muted, selfMuted: selfMutedRef.current, deafened, buffering, noMic: listenOnlyRef.current }));
    }, [roomId, currentUserId, refreshVoiceUsersList]);
    // Always-fresh handle for the WS-effect timers and the reconnect handler:
    // adding broadcastStatus to those effects' deps would tear down and
    // re-register every WS handler on each identity change.
    useEffect(() => { broadcastStatusRef.current = broadcastStatus; }, [broadcastStatus]);

    // Re-state our mute/deafen shortly, from the refs as they are THEN: after
    // our own reconnect, and after every join. The short delay lets peers
    // apply the StreamStarted that goes out first, and lets a mute decided
    // during the join itself (an AFK channel, listen-only) reach the refs.
    const restateStatusSoon = useCallback(() => {
        const statusTimer = setTimeout(() => {
            rebroadcastTimersRef.current.delete(statusTimer);
            if (!isInVoiceRef.current) return;
            broadcastStatusRef.current(isMutedRef.current, isDeafenedRef.current);
        }, 600);
        rebroadcastTimersRef.current.add(statusTimer);
    }, []);

    // Stop PLAYING a member whose SPEAK was withdrawn. The stream stays in the
    // gate so a later grant can play it again (the SFU never re-delivers a
    // surviving session's track). Never gated with element.muted/volume:
    // deafen and the per-user volume write those.
    const retractVoice = useCallback((userId: number) => {
        const el = document.getElementById(`audio-${userId}`) as HTMLAudioElement | null;
        if (el) {
            el.pause();
            el.srcObject = null;
            el.remove();
        }
        voiceDetectorCleanups.current.get(userId)?.();
        voiceDetectorCleanups.current.delete(userId);
        setUserSpeaking(userId, false);
        refreshVoiceUsersList();
    }, [refreshVoiceUsersList]);

    // The speaking ring's detector and the silent-capture sentinel on OUR
    // published microphone. At the join when there is one; when a microphone
    // first arrives after a join without one (applyNoiseModeLive), since there
    // was nothing to measure before: a member who joined with no microphone
    // and plugged one in never had their own ring light. Once per call: a
    // later track swap rebuilds them in place (media.ts vadRebuilds).
    const armLocalDetectors = useCallback((localStream: MediaStream) => {
        if (voiceDetectorCleanups.current.has(currentUserId)) return;
        // Set up voice activity detection for local stream
        const localCleanup = webrtcManager.createVoiceActivityDetector(
            localStream,
            (isSpeaking) => {
                // Speaking is the primary activity signal: staying idle for
                // 15 min moves us to AFK, so any speech resets the clock.
                if (isSpeaking) resetInactivity();
                setUserSpeaking(currentUserId, isSpeaking);
            },
            0.02 // threshold
        );
        voiceDetectorCleanups.current.set(currentUserId, localCleanup);

        // Silent-capture sentinel: warn when the PUBLISHED mic has produced
        // nothing but digital zeros since it went live (dead device, dead
        // NS graph, OS-level mute) — the user otherwise talks into the void
        // with every local indicator looking healthy. Keyed at -1 (never a
        // real user id) so it rides the same cleanup path as the detectors.
        const silenceCleanup = webrtcManager.createSilenceSentinel(localStream, (silent) => {
            if (!silent) {
                // Clear ONLY our own message: the dead-graph handler shares
                // this slot, and its notice must survive the mic rebuild
                // that follows (which is exactly what makes audio return).
                setMicNotice(prev => (prev === MIC_SILENT_NOTICE ? null : prev));
                return;
            }
            // Silence out means one of two very different things, and they
            // are indistinguishable from here: the suppression graph died,
            // or the MICROPHONE is producing nothing (hardware mute switch,
            // OS mute, wrong device). This used to assume the graph whenever
            // a graph mode was active — so a muted headset told the user
            // RNNoise was broken and cost them noise suppression for the
            // session, while the actual mute went unmentioned.
            //
            // Only the graph can be blamed when the RAW input was proven to
            // carry speech. Absent that evidence it is the mic, and the mode
            // is left exactly as the user set it.
            if (modeUsesWebAudio(getNoiseSuppressionMode()) && rawInputHasHadSignal()) {
                window.dispatchEvent(new CustomEvent('sovereign:noise-graph-dead'));
                return;
            }
            setMicNotice(MIC_SILENT_NOTICE);
        });
        voiceDetectorCleanups.current.set(-1, silenceCleanup);
    }, [currentUserId, resetInactivity]);

    // We lost SPEAK (the server's word mid-call, or an SFU grant without a
    // microphone): close the mic for good, stop sending it on every transport,
    // and say why. Idempotent.
    const denySpeakLocally = useCallback(async () => {
        setSpeakGrantedPending(false); // a deny after a grant: no "you can speak now"
        if (speakDeniedRef.current && !webrtcManager.getLocalStreamSync()?.getAudioTracks().length) return;
        speakDeniedRef.current = true;
        setSpeakDenied(true);
        webrtcManager.setSpeakDenied(true);
        // Shut it NOW (micOpen: no SPEAK never transmits), not after the
        // unpublish and the release below, which take a network round trip on
        // the SFU; a push-to-talk press in between cannot open it either.
        applyMicGate();
        // The local VAD and the silence sentinel read the track being closed.
        voiceDetectorCleanups.current.get(currentUserId)?.();
        voiceDetectorCleanups.current.delete(currentUserId);
        voiceDetectorCleanups.current.get(-1)?.();
        voiceDetectorCleanups.current.delete(-1);
        setUserSpeaking(currentUserId, false);
        setMicNotice(null);
        if (sfuMode) await sfuManager.unpublishMic();
        await webrtcManager.releaseMic();
        // An imposed mute: the member's own choice (selfMuted) is left as it
        // was. Nothing lifts this one mid-call (a grant waits for a rejoin).
        listenOnlyRef.current = true;
        setListenOnly(true);
        const next = imposeMute(muteNow());
        setMute(next);
        broadcastStatus(next.muted, next.deafened);
    }, [currentUserId, sfuMode, broadcastStatus, applyMicGate, muteNow, setMute]);
    useEffect(() => { denySpeakLocallyRef.current = denySpeakLocally; }, [denySpeakLocally]);

    // The server's VoiceSpeakState for one member of this room.
    const applySpeakState = useCallback((userId: number, allowed: boolean, receives: boolean, streamOnly: boolean) => {
        // A stream-only member (docs/STREAM_ONLY.md): no spoken join/leave
        // announcement for them, and Chat auto-watches their share for a
        // viewer who chose that (Open streams automatically, Off by default).
        setStreamOnlyMember(userId, streamOnly);
        if (userId === currentUserId) {
            if (!allowed) void denySpeakLocally();
            else if (speakDeniedRef.current) setSpeakGrantedPending(true);
            // NO RECEIVE for us: play nothing on the mesh (the SFU reads the
            // same answer from its own grant).
            webrtcManager.setSelfReceives(receives);
            return;
        }
        // NO RECEIVE for them: this client sends them nothing (manager.ts).
        webrtcManager.setPeerReceives(userId, receives);
        const action = speakGateRef.current.set(userId, allowed);
        if (action === 'retract') {
            console.log(`[VoicePanel] ${userId} may no longer speak here - no longer playing them`);
            retractVoice(userId);
        } else if (action === 'deliver') {
            const stream = speakGateRef.current.stream(userId);
            if (stream) deliverVoiceRef.current?.(userId, stream);
        }
    }, [currentUserId, denySpeakLocally, retractVoice]);
    useEffect(() => { applySpeakStateRef.current = applySpeakState; }, [applySpeakState]);

    // Handle joining voice
    const joinVoice = useCallback(async () => {
        // Re-entry guard: auto-join, the retry button, and double-clicks can
        // overlap; a concurrent second join built a SECOND LiveKit session on
        // SFU channels — the loser leaked and fed the user's mic back to them.
        if (joiningRef.current || isInVoiceRef.current) return;
        // The choice a moderator's move carried here belongs to THIS attempt,
        // whatever becomes of it: taken before anything can refuse the join,
        // so it never outlives a failed move into a later join the member
        // makes themselves.
        const carried = arrivalChoiceRef.current;
        arrivalChoiceRef.current = null;
        // No CONNECT: refuse here, before any microphone prompt. The server
        // refuses the JoinRoom as well; this only spares the prompt and the
        // alert.
        if (canConnectRef.current === false) {
            setError(CONNECT_DENIED_NOTICE);
            return;
        }
        setIsConnecting(true);
        setError(null);
        joiningRef.current = true;
        evictedWhileJoiningRef.current = false;
        // SPEAK, decided BEFORE the JoinRoom so the server's own replay (which
        // can land while the mic prompt is still up) meets a settled state.
        speakGateRef.current.reset();
        setSpeakGrantedPending(false);
        const deniedByHint = canSpeakRef.current === false;
        speakDeniedRef.current = deniedByHint;
        setSpeakDenied(deniedByHint);
        webrtcManager.setSpeakDenied(deniedByHint);
        // Without a microphone by choice: the member's setting, and always for
        // a stream-only account. Decided before the mic would be asked for.
        const offByChoice = streamOnlyRef.current || loadSettings().joinWithoutMic === true;
        micOffByChoiceRef.current = offByChoice;
        setMicOffByChoice(offByChoice);
        webrtcManager.setMicOffByChoice(offByChoice);
        // The call continues here (a moderator's move, the member's own
        // switch, Move here): arrive with the mute and deafen the member had
        // chosen, not with a fresh open mic. Set before the mic
        // opens, through the refs, so the join's own gate (applyMicGate
        // below, before any sender exists) and every voice element created
        // for this call read it.
        if (carried) {
            const muted = carried.muted || carried.deafened;
            setMute({ muted, selfMuted: muted, deafened: carried.deafened });
        }

        try {
            // Identify ourselves for perfect-negotiation politeness (glare handling).
            webrtcManager.setLocalUserId(currentUserId);

            // Seed silently for a moment: joining makes the server replay a
            // StreamStarted for everyone ALREADY here, which must populate the
            // announced set without narrating a room full of "X joined".
            // Set before JoinRoom so the replay is inside the window.
            speechMuteUntilRef.current = Date.now() + 2500;

            // CRITICAL: Join the WebSocket room FIRST so we can receive events from others
            // `takeOver`: this account is in THIS room on another device (the
            // own-voice store says so, and only a server that understands the
            // flag fills it) - "Move here", or the same channel tapped here.
            // The server moves the call to this connection instead of leaving
            // both devices connected. Decided now, never replayed.
            wsClient.joinRoom(roomId, { takeOver: shouldTakeOver(roomId) });

            const localStream = await webrtcManager.getLocalStream(true, false);
            // The server said "no SPEAK" while the mic prompt was up: close
            // what the prompt opened before any peer or the SFU can see it.
            if (speakDeniedRef.current && localStream.getAudioTracks().length > 0) {
                await webrtcManager.releaseMic();
            }
            // No usable microphone, or no SPEAK → we joined LISTEN-ONLY rather
            // than failing the join outright. We hear everyone; nobody hears us.
            const noMic = webrtcManager.isListenOnly();
            listenOnlyRef.current = noMic;
            setListenOnly(noMic);

            setIsInVoice(true);
            isInVoiceRef.current = true;

            // Add ourselves to global tracking with our actual username. A
            // direct write on purpose (NOT upsertVoiceUser): our own mute/deafen
            // is local truth at join time and must never inherit whatever
            // stale entry the REST snapshot or a pre-join StreamStarted left.
            const roomUsers = globalVoiceUsers.get(roomId) || new Map();
            globalVoiceUsers.set(roomId, roomUsers);
            roomUsers.set(currentUserId, {
                id: currentUserId,
                username: currentUsername,
                isMuted: noMic || isMutedRef.current,
                isDeafened: isDeafenedRef.current,
                noMic,
            });

            // Skip the analysers entirely with no mic track: there is nothing to
            // measure, and createMediaStreamSource would throw + leak a context.
            // (A microphone that arrives later arms them then: the recovery in
            // applyNoiseModeLive.)
            if (!noMic) armLocalDetectors(localStream);

            // One handler for BOTH transports: the mesh delivers per-peer voice
            // streams, the SFU delivers per-participant mic streams — the audio
            // element + VAD wiring is identical either way.
            const handleRemoteStream = (userId: number, stream: MediaStream) => {
                // SPEAK is enforced HERE for both transports: a member the
                // server flags as not allowed to speak is held, never played
                // (mesh media is peer-to-peer, so the receiver is the only
                // place it can be refused — speakGate.ts).
                if (!speakGateRef.current.admit(userId, stream)) {
                    console.log(`[VoicePanel] Holding audio from ${userId}: not allowed to speak in this channel`);
                    return;
                }
                attachVoice(userId, stream);
            };
            const attachVoice = (userId: number, stream: MediaStream) => {
                console.log(`[VoicePanel] Got remote stream from ${userId}`);
                console.log(`[VoicePanel] Stream tracks:`, stream.getTracks().map(t => ({
                    kind: t.kind,
                    enabled: t.enabled,
                    muted: t.muted,
                    readyState: t.readyState
                })));

                const audioTracks = stream.getAudioTracks();
                if (audioTracks.length === 0) {
                    console.warn(`[VoicePanel] No audio tracks in stream from ${userId}!`);
                    return;
                }

                // Create/update audio element
                let audio = document.getElementById(`audio-${userId}`) as HTMLAudioElement;
                if (!audio) {
                    audio = document.createElement('audio');
                    audio.id = `audio-${userId}`;
                    audio.autoplay = true;
                    // Apply this peer's stored per-user volume/mute on creation
                    // (right-click → User Volume), so it's honored the moment they
                    // (re)connect, not only after a later slider change.
                    {
                        const uMuted = getLocalUserMutes()[userId] ?? false;
                        const uVol = getLocalUserVolumes()[userId] ?? 100;
                        audio.volume = uMuted ? 0 : Math.max(0, Math.min(1, (uVol / 100) * outputGain()));
                    }
                    // Play through the output device chosen in Settings, not
                    // just the system default.
                    applyOutputDevice(audio);
                    // Android pauses playing media elements when the app
                    // backgrounds while the MIC keeps transmitting — peers
                    // heard the user, the user heard silence. Fight the
                    // platform pause for the life of the element (removal
                    // disarms it; see voiceAudioKeepAlive.ts).
                    keepVoiceAudioAlive(audio);
                    document.body.appendChild(audio);
                    console.log(`[VoicePanel] Created new audio element for ${userId}`);
                }
                // Honor the current deafen state for BOTH new and reconnecting
                // peers — a peer that (re)connects while we're deafened must start
                // muted, not unmuted. (audit M8)
                audio.muted = isDeafenedRef.current;

                // First try: Play the raw stream directly (most reliable)
                audio.srcObject = stream;
                console.log(`[VoicePanel] Set srcObject to raw stream for ${userId}`);

                // Play with promise handling
                const playPromise = audio.play();
                if (playPromise !== undefined) {
                    playPromise.then(() => {
                        console.log(`[VoicePanel] Audio playing for user ${userId}`);

                        // TEMPORARY: Bypass Web Audio volume control to ensure playback works
                        /*
                        // Now set up volume control via AudioContext (optional enhancement)
                        try {
                            if (!audioContextRef.current) {
                                audioContextRef.current = new AudioContext();
                            }
                            const ctx = audioContextRef.current;

                            // Resume if suspended
                            if (ctx.state === 'suspended') {
                                ctx.resume();
                            }

                            // Get stored volume settings
                            const volumes = getLocalUserVolumes();
                            const mutes = getLocalUserMutes();
                            const userVolume = volumes[userId] ?? 100;
                            const userMuted = mutes[userId] ?? false;

                            // Create audio processing chain for volume control
                            const source = ctx.createMediaStreamSource(stream);
                            const gainNode = ctx.createGain();
                            const destination = ctx.createMediaStreamDestination();

                            gainNode.gain.value = userMuted ? 0 : userVolume / 100;
                            source.connect(gainNode);
                            gainNode.connect(destination);

                            // Store nodes for later volume updates
                            audioNodesRef.current.set(userId, { source, gain: gainNode, destination });

                            // Switch to processed stream for volume control
                            audio.srcObject = destination.stream;
                            audio.play().catch(e => console.warn('[VoicePanel] Processed stream play failed:', e));
                            console.log(`[VoicePanel] Switched to processed stream for volume control for ${userId}`);
                        } catch (err) {
                            console.warn(`[VoicePanel] AudioContext setup failed, continuing with raw stream:`, err);
                        }
                        */
                    }).catch((err) => {
                        console.warn(`[VoicePanel] Autoplay blocked for user ${userId}:`, err);
                        // Add a click handler to retry
                        const startAudio = () => {
                            audio.play().then(() => {
                                console.log(`[VoicePanel] Audio started after interaction for ${userId}`);
                            }).catch(e => console.error('Failed to play audio after interaction:', e));
                            document.removeEventListener('click', startAudio);
                            document.removeEventListener('keydown', startAudio);
                        };
                        document.addEventListener('click', startAudio, { once: true });
                        document.addEventListener('keydown', startAudio, { once: true });
                    });
                }

                // Set up voice activity detection for remote stream. Renegotiation
                // (mute cycles, screen share start/stop) can re-deliver a stream for
                // the same user — tear down the previous detector first or its stale
                // interval keeps voting on this user's indicator with dead audio.
                voiceDetectorCleanups.current.get(userId)?.();
                const remoteCleanup = webrtcManager.createVoiceActivityDetector(
                    stream,
                    (isSpeaking) => setUserSpeaking(userId, isSpeaking),
                    0.02 // threshold
                );
                voiceDetectorCleanups.current.set(userId, remoteCleanup);

                refreshVoiceUsersList();
            };
            deliverVoiceRef.current = attachVoice;
            webrtcManager.setOnRemoteStream(handleRemoteStream);
            sfuManager.setOnRemoteStream(handleRemoteStream);

            // Define listeners
            const onStreamStarted = (msg: ServerMessage) => {
                const payload = msg.payload as { room_id: string; streamer: { id: number; username: string } };
                if (payload.room_id !== roomId) return;

                const streamer = payload.streamer;
                console.log(`[VoicePanel] User ${streamer.username} (${streamer.id}) joined voice`);

                // Add to our list (status-preserving — this is a replay for
                // anyone already in the room)
                upsertVoiceUser(roomId, { id: streamer.id, username: streamer.username });

                // Initiate when we're the lower id (first-contact convention) OR
                // whenever we have NO peer entry for an in-room streamer — no
                // entry means no negotiation is in flight at all, and the other
                // side may be silently stuck on a STALE pc for us (its callUser
                // no-ops on the existing entry), e.g. after we reloaded mid-call
                // and rejoined with an empty roster. callUser no-ops when a peer
                // exists, and a double offer is ordinary glare (politeness).
                // SFU rooms have no mesh to build — LiveKit delivers everyone's
                // media through the server; this event only drives the roster.
                if (!sfuMode
                    && streamer.id !== currentUserId
                    && (currentUserId < streamer.id || !webrtcManager.hasPeer(streamer.id))) {
                    console.log(`[VoicePanel] StreamStarted from ${streamer.id} — ensuring mesh (initiating if unmeshed)`);
                    setTimeout(() => webrtcManager.callUser(streamer.id), 500);
                }

                refreshVoiceUsersList();
            };

            const onStreamStopped = (msg: ServerMessage) => {
                const payload = msg.payload as { room_id: string; streamer_id: number };
                if (payload.room_id !== roomId) return;

                const streamerId = payload.streamer_id;
                console.log(`[VoicePanel] User ${streamerId} left voice`);

                const roomUsers = globalVoiceUsers.get(roomId);
                if (roomUsers) {
                    roomUsers.delete(streamerId);
                }

                // Same SFU-liveness guard as the always-on handler: a peer
                // whose LiveKit session survives a WS blip must keep their
                // audio element — it is never recreated for a live session.
                if (!(sfuMode && sfuManager.hasParticipant(streamerId))) {
                    webrtcManager.closePeer(streamerId);
                    const audio = document.getElementById(`audio-${streamerId}`);
                    audio?.remove();
                }

                const cleanup = voiceDetectorCleanups.current.get(streamerId);
                if (cleanup) {
                    cleanup();
                    voiceDetectorCleanups.current.delete(streamerId);
                }

                // Leaving voice implies any screen share ended — mirror the
                // always-on handler so a missed ScreenShareStopped can't leave
                // a stale LIVE badge + black tile behind.
                setScreenSharers(prev => {
                    if (!prev.has(streamerId)) return prev;
                    const newMap = new Map(prev);
                    newMap.delete(streamerId);
                    return newMap;
                });
                deselectStream(streamerId, 'sharer-left');

                refreshVoiceUsersList();
            };

            // Register and store listeners
            wsClient.on('StreamStarted', onStreamStarted);
            wsClient.on('StreamStopped', onStreamStopped);
            onStreamStartedRef.current = onStreamStarted;
            onStreamStoppedRef.current = onStreamStopped;

            // Define screen share listeners
            const onScreenShareStarted = (msg: ServerMessage) => {
                const payload = msg.payload as { room_id: string; streamer: { id: number; username: string } };
                if (payload.room_id !== roomId) return;
                const streamer = payload.streamer;
                console.log(`[VoicePanel] User ${streamer.username} (${streamer.id}) started screen share`);

                // Add to screenSharers list (stream will be null until WebRTC
                // delivers it). Same liveness guard as the always-on handler:
                // keep an existing entry only while its stream is actually
                // live, so a rejoining sharer's stale dead-stream entry gets
                // reset instead of pinning a black tile forever.
                setScreenSharers(prev => {
                    const newMap = new Map(prev);
                    if (!hasLiveVideo(newMap.get(streamer.id))) {
                        newMap.set(streamer.id, { username: streamer.username, stream: null });
                    }
                    return newMap;
                });

                // Trigger renegotiation to get the video stream (mesh only —
                // the SFU pushes new tracks without client renegotiation).
                // Deliberately NOT deduped against a re-announce: a redundant
                // offer is absorbed by perfect negotiation, while skipping one
                // that WAS needed leaves the viewer with no video at all.
                if (!sfuMode && streamer.id !== currentUserId && currentUserId < streamer.id) {
                    console.log(`[VoicePanel] Renegotiating to get screen share from ${streamer.id}`);
                    setTimeout(() => webrtcManager.callUser(streamer.id), 500);
                }
            };

            const onScreenShareStopped = (msg: ServerMessage) => {
                const payload = msg.payload as { room_id: string; streamer_id: number };
                if (payload.room_id !== roomId) return;
                const streamerId = payload.streamer_id;
                console.log(`[VoicePanel] User ${streamerId} stopped screen share`);

                setScreenSharers(prev => {
                    const newMap = new Map(prev);
                    newMap.delete(streamerId);
                    return newMap;
                });

                // Remove from selected streams if being watched
                deselectStream(streamerId, 'sharer-stopped');
            };

            // Register screen share listeners
            wsClient.on('ScreenShareStarted', onScreenShareStarted);
            wsClient.on('ScreenShareStopped', onScreenShareStopped);
            onScreenShareStartedRef.current = onScreenShareStarted;
            onScreenShareStoppedRef.current = onScreenShareStopped;

            // Set up callback for screen share streams - store per user
            const handleScreenShareStream = (userId: number, stream: MediaStream) => {
                console.log(`Got screen share stream from ${userId}`);
                setScreenSharers(prev => {
                    const newMap = new Map(prev);
                    const existing = newMap.get(userId);
                    if (existing) {
                        newMap.set(userId, { ...existing, stream });
                    } else {
                        newMap.set(userId, { username: `User ${userId}`, stream });
                    }
                    return newMap;
                });
            };
            webrtcManager.setOnScreenShareStream(handleScreenShareStream);
            sfuManager.setOnScreenShareStream(handleScreenShareStream);

            // Define camera event listeners
            const onCameraStarted = (msg: ServerMessage) => {
                const payload = msg.payload as { room_id: string; user: { id: number; username: string } };
                if (payload.room_id !== roomId) return;
                const user = payload.user;
                console.log(`[VoicePanel] User ${user.username} (${user.id}) started camera`);

                // Add to global camera users tracking
                globalCameraUsers.set(user.id, user.username);
                notifyStreamStateChange();
            };

            const onCameraStopped = (msg: ServerMessage) => {
                const payload = msg.payload as { room_id: string; user_id: number };
                if (payload.room_id !== roomId) return;
                const userId = payload.user_id;
                console.log(`[VoicePanel] User ${userId} stopped camera`);

                // Same liveness rule as StreamStopped: a sender's WS blip makes
                // the server broadcast CameraStopped while their LiveKit camera
                // publication is still live — tearing the tile down then loses
                // the feed permanently (no new TrackSubscribed fires). Genuine
                // camera-off unpublishes BEFORE sending CameraStop, and the
                // onCameraEnded callback below covers the unpublish race.
                if (sfuMode && sfuManager.hasCameraPublication(userId)) return;

                // Remove from global camera users tracking
                globalCameraUsers.delete(userId);
                globalCameraStreams.delete(userId);
                notifyStreamStateChange();
            };

            // Register camera listeners
            wsClient.on('CameraStarted', onCameraStarted);
            wsClient.on('CameraStopped', onCameraStopped);
            onCameraStartedRef.current = onCameraStarted;
            onCameraStoppedRef.current = onCameraStopped;

            // Set up callback for camera streams
            const handleCameraStream = (userId: number, stream: MediaStream) => {
                console.log(`[VoicePanel] Got camera stream from ${userId}`);
                const username = globalVoiceUsers.get(roomId)?.get(userId)?.username || `User ${userId}`;
                globalCameraUsers.set(userId, username);
                // Publish the feed so the voice-stage tile renders the video.
                globalCameraStreams.set(userId, stream);
                notifyStreamStateChange();
            };
            webrtcManager.setOnCameraStream(handleCameraStream);
            sfuManager.setOnCameraStream(handleCameraStream);
            // Authoritative SFU end-of-camera: the LiveKit unpublish. Covers
            // the case where CameraStopped arrived first and was skipped by
            // the liveness guard in onCameraStopped above.
            sfuManager.setOnCameraEnded((userId) => {
                globalCameraUsers.delete(userId);
                globalCameraStreams.delete(userId);
                notifyStreamStateChange();
            });

            const handlePeerDisconnected = (userId: number, terminal: boolean) => {
                console.log(`Peer ${userId} disconnected (terminal=${terminal})`);
                // A transient ICE blip must be a complete NO-OP. Everything
                // below is destructive and nothing recreates it on recovery:
                // the <audio> element is only ever built by onRemoteStream, and
                // a recovered connection fires no new ontrack — so tearing it
                // down here left the peer permanently silent to this listener.
                if (!terminal) return;
                const audio = document.getElementById(`audio-${userId}`);
                audio?.remove();
                // Drop any camera feed for the departed peer.
                globalCameraStreams.delete(userId);
                // Clean up voice detector for this user
                const cleanup = voiceDetectorCleanups.current.get(userId);
                if (cleanup) {
                    cleanup();
                    voiceDetectorCleanups.current.delete(userId);
                }
                setUserSpeaking(userId, false);
                refreshVoiceUsersList();

                // SELF-HEAL for a sharer who vanished without a clean goodbye.
                // Their tile is otherwise only ever cleared by a WS event, and
                // an unclean disconnect (Wi-Fi off, sleep, power cut) produces
                // none — leaving a BLACK tile with a LIVE badge indefinitely.
                setScreenSharers(prev => {
                    if (!prev.has(userId)) return prev;
                    const next = new Map(prev);
                    next.delete(userId);
                    return next;
                });
                globalCameraUsers.delete(userId);
                // The global set is the only copy now (no component mirror to
                // resurrect from), so a plain deselect is safe and final.
                deselectStream(userId, 'sharer-disconnected');
                notifyStreamStateChange();
            };
            webrtcManager.setOnPeerDisconnected(handlePeerDisconnected);
            sfuManager.setOnPeerDisconnected(handlePeerDisconnected);

            // AFK channel: hard-mute the mic so no audio is transmitted here
            // ("can't talk in AFK"). The track stays negotiated but sends
            // silence; toggleMute is blocked below so the user can't lift it.
            if (isAfkChannel) {
                // An imposed mute; the member's own choice is kept.
                setMute(imposeMute(muteNow()));
                webrtcManager.setAudioEnabled(false);
            } else {
                // Arm the idle-move timer for a normal voice channel.
                resetInactivity();
                // Push-to-talk must not transmit between track acquisition and
                // the first render's gate effect — close the window here.
                applyMicGate();
            }

            // SFU channel: connect LiveKit as the media transport. The Púca
            // WS room (JoinRoom/StartStream above/below) stays — presence, voice
            // status, and conn-scoped relays (remote control) all depend on it.
            // Publishing the SAME mic track keeps mute (track.enabled) and the
            // noise-suppression pipeline working unchanged. Fail-closed: any
            // error here (capacity, no channel key, no insertable-streams
            // support) aborts the join — never a plaintext fallback.
            if (sfuMode) {
                sfuManager.setOnDisconnected((cutByServer) => {
                    if (isInVoiceRef.current) {
                        console.log('[VoicePanel] SFU disconnected — leaving voice');
                        leaveVoiceRef.current();
                        onDisconnectRef.current?.(cutByServer);
                    }
                });
                // P2P INPUT over the SFU (R3): hand controlDc a publisher so
                // remote-control frames take the room's data path instead of
                // the WS relay. Same frames and same sealed-hello gate as the
                // mesh lanes — remoteControl never learns which pipe it is.
                if (__RC_ENABLED__) setSfuControlSender((userId, frame) => sfuManager.publishControlFrame(userId, frame));
                const channelId = parseInt(roomId.replace(/^voice_/, ''), 10);
                const micTrack = localStream.getAudioTracks()[0] ?? null;
                const { micAllowed } = await sfuManager.connect(channelId, micTrack);
                // The grant has no microphone (no SPEAK) but we opened one: the
                // hint was stale. Joined all the same — listen-only — and the
                // mic is closed rather than left hot and unpublished.
                if (!micAllowed && micTrack) await denySpeakLocallyRef.current();
                // The publish held the gate shut where it was shut (livekit-
                // client would have opened it: holdMicGateWhilePublishing), and
                // a push-to-talk press during it was not let through: re-assert
                // the gate as it stands now.
                else if (micTrack) applyMicGate();
            }

            // Out already: the call ended while LiveKit was connecting (the panel unmounted,
            // or they hung up), and the leave has gone. Saying we joined now would be a start
            // for a room we have left, which comes back as "Not in this room", and a join
            // chime for a call that is over.
            if (!isInVoiceRef.current) return;

            // Broadcast that we joined
            wsClient.startStream(roomId);
            // ...and our mute/deafen right behind it. A status ping is one-shot
            // and the room keeps a member's row (and its flags) across every
            // replay, so after "Move here" to this device, a reload or a
            // rejoin, everyone still held the OLD session's status: a member
            // who had deafened on their PC showed deafened - and DeepFilter
            // stayed paused for them (dfPause.ts) - while this device, not
            // deafened, heard everything. The server tells the room nothing
            // on a take-over, so only we can.
            restateStatusSoon();
            playJoinSound(); // Play join sound

            // CRITICAL: The JOINER initiates to everyone already in the room,
            // regardless of id order. Only we know our pcs are brand-new: on a
            // REJOIN, waiting for the lower id to call left the pair silent —
            // the other side's callUser found its old (stale) peer entry and
            // no-op'd, so no offer ever flowed. Our fresh offer also carries a
            // new connId, telling a peer that still holds a stale pc for us to
            // replace it. If the peer initiates too (lower-id StreamStarted
            // path), the double offer is ordinary glare, resolved by perfect-
            // negotiation politeness.
            if (!sfuMode) {
                const existingRoomUsers = globalVoiceUsers.get(roomId);
                if (existingRoomUsers) {
                    for (const [userId, _user] of existingRoomUsers) {
                        if (userId !== currentUserId) {
                            console.log(`[VoicePanel] Joining mesh — calling existing user ${userId}`);
                            webrtcManager.callUser(userId);
                        }
                    }
                }
            }

            refreshVoiceUsersList();

        } catch (err) {
            console.error('Failed to join voice:', err);

            // Tear down everything the join already acquired before it threw —
            // the mic track (was left live → OS mic indicator stayed on after a
            // "call at capacity" error), the WS room subscription, the six Block-B
            // listeners (each retry re-registered them → leaked handlers), the
            // roster entry and any SFU session. leaveVoice is idempotent and
            // clears isInVoice, so a retry starts from a clean slate.
            leaveVoiceRef.current();

            // Check if it's a permission denied error
            const error = err as Error;
            const isPermissionDenied = error.name === 'NotAllowedError' ||
                error.name === 'PermissionDeniedError' ||
                error.message?.includes('Permission denied') ||
                error.message?.includes('not allowed');

            if (isPermissionDenied) {
                setError('Microphone access was blocked.');
                setShowPermissionHelp(true);
            } else if (sfuMode && error.message) {
                // SFU join failures carry user-appropriate messages (call at
                // capacity, channel key unavailable, device unsupported).
                setError(error.message);
            } else {
                setError('Failed to access microphone. Please check permissions.');
            }

            setIsInVoice(false);
            isInVoiceRef.current = false;
        } finally {
            joiningRef.current = false;
            setIsConnecting(false);
            // An eviction RoomLeft arrived mid-join (see handleRoomLeft):
            // honor it now that the join's state writes are done. If the join
            // itself failed there's nothing to tear down — catch handled it.
            if (evictedWhileJoiningRef.current) {
                evictedWhileJoiningRef.current = false;
                if (isInVoiceRef.current) {
                    console.log('[VoicePanel] Eviction arrived during join — tearing down now');
                    leaveVoiceRef.current();
                    onDisconnectRef.current?.();
                }
            }
        }
    }, [roomId, currentUserId, currentUsername, refreshVoiceUsersList, isAfkChannel, resetInactivity, sfuMode, applyMicGate, restateStatusSoon, setMute, muteNow, armLocalDetectors]);

    // Handle leaving voice
    // Apply the CURRENT noise mode to a live call: fresh mic through the new
    // pipeline, swapped into the mesh senders and (on SFU) republished. Also
    // the recovery path the audio-device watchdog below reuses — "restart the
    // mic through the current pipeline" is the same operation either way.
    // Returns the whole chain so the watchdog can coalesce restarts, and
    // what it came to so the watchdog can log it (undefined: not attempted).
    // `opts.keepOldOnFailure` is the watchdog following a moved OS default:
    // the old capture still works, so a new one that will not open keeps it
    // (the re-acquire rejects and nothing below runs) rather than going
    // listen-only.
    const applyNoiseModeLive = useCallback((opts?: MicReacquireOptions): Promise<MicRestartOutcome | undefined> => {
        if (!isInVoiceRef.current) return Promise.resolve(undefined);
        // No SPEAK: there is no mic to rebuild, and none may be opened.
        if (speakDeniedRef.current) return Promise.resolve(undefined);
        let swapped = false;
        // Whether a failure came from opening the new mic (the old one is
        // still the call's) or from publishing it afterwards.
        let opened = false;
        return webrtcManager.reapplyNoiseMode(opts)
            .then((didSwap) => {
                swapped = didSwap;
                opened = true;
                // SPEAK withdrawn while the re-acquire was running: the mic is
                // closed on purpose (denySpeakLocally owns the UI), so none of
                // the "mic came back" / "mic died" re-sync below applies.
                if (speakDeniedRef.current) return;
                // A mode change re-acquires the mic, so a listen-only user whose
                // device has since freed up now has a LIVE track — which
                // replaceMicTrack would publish while the UI still says
                // "nobody can hear you". Re-sync honestly instead of becoming a
                // silent hot mic.
                if (!webrtcManager.isListenOnly()) {
                    if (listenOnlyRef.current) {
                        // The microphone is back. Listen-only was a mute the
                        // call imposed; lifting it restores what the MEMBER
                        // last chose — muted if they muted (before the mic
                        // died or while it was gone) or deafened, open only
                        // if they were — unless another imposed mute still
                        // holds (an AFK channel). It used to unmute
                        // unconditionally, so a member who had muted
                        // themselves came back live (selfMute.ts micBack).
                        // The refs are written now: the gate below reads
                        // them in this tick. (The new track itself came up
                        // shut: media.ts.)
                        const next = micBack(muteNow(), constraintsNow());
                        listenOnlyRef.current = false;
                        setListenOnly(false);
                        setMute(next);
                        setMicNotice(null);
                        broadcastStatus(next.muted, next.deafened);
                        // The first microphone of a call joined without one:
                        // its speaking ring and silence sentinel start now.
                        const local = webrtcManager.getLocalStreamSync();
                        if (local) armLocalDetectors(local);
                    }
                } else if (!listenOnlyRef.current) {
                    // The OTHER direction: the re-acquire found NO usable mic
                    // (device died mid-call with nothing to fall back to).
                    // Surface it honestly — roster shows muted, banner explains
                    // — instead of leaving a dead track behind healthy-looking
                    // UI. The device watchdog retries when a device returns.
                    // An imposed mute: the member's own choice is kept.
                    listenOnlyRef.current = true;
                    setListenOnly(true);
                    const next = imposeMute(muteNow());
                    setMute(next);
                    setMicNotice(MIC_LOST_NOTICE);
                    broadcastStatus(next.muted, next.deafened);
                }
                // reapplyNoiseMode stops the old mic track and swaps a fresh
                // one into the mesh senders only. On an SFU call the LiveKit
                // publication would keep holding the ended track (→ silence to
                // the whole room), so re-publish the new track there too.
                if (sfuMode && sfuManager.connected && !speakDeniedRef.current) {
                    const newMic = webrtcManager
                        .getVideoStreamForPreview()?.getAudioTracks()[0];
                    if (newMic) return sfuManager.replaceMicTrack(newMic);
                }
            })
            .then(() => {
                // Re-assert the gate on the NEW track. reacquireAudioTrack
                // already stamps it with the gate as it stood at the swap (a
                // mute or PTT change during its awaits went to the old track,
                // which it reads), so this is the backstop — and, out of
                // listen-only, the only opener: that track comes up SHUT (the
                // dead one's gate says nothing), and applyMicGate opens it from
                // the member's own choice restored above.
                applyMicGate();
                return { ok: true, swapped } as MicRestartOutcome;
            })
            .catch((err): MicRestartOutcome => {
                console.warn('[VoicePanel] Failed to apply noise mode live:', err);
                return { ok: false, error: describeMicError(err), kept: !opened };
            });
    }, [sfuMode, broadcastStatus, applyMicGate, muteNow, constraintsNow, setMute, armLocalDetectors]);
    // Ref for the settingsChanged listener above, which is declared earlier in
    // the file (and deliberately mounted once).
    const applyNoiseModeLiveRef = useRef(applyNoiseModeLive);
    useEffect(() => { applyNoiseModeLiveRef.current = applyNoiseModeLive; }, [applyNoiseModeLive]);

    // The noise mode has TWO pickers — this panel's dropdown and Settings →
    // Voice — and one source of truth (noiseFilter). Both pickers call
    // changeNoiseModeLive(), which persists and fires NOISE_MODE_EVENT with
    // apply=true; this ONE listener re-syncs the dropdown and, if we are in
    // a call, swaps the mic through the new pipeline. Automatic downgrades
    // (setNoiseSuppressionMode from a graph-dead handler) fire apply=false:
    // sync only — the code that detected the death re-acquires itself.
    useEffect(() => {
        const onModeChange = (e: Event) => {
            const detail = (e as CustomEvent<NoiseModeChange>).detail;
            setNoiseMode(getNoiseSuppressionMode());
            if (detail?.apply) applyNoiseModeLiveRef.current();
        };
        window.addEventListener(NOISE_MODE_EVENT, onModeChange);
        return () => window.removeEventListener(NOISE_MODE_EVENT, onModeChange);
    }, []);

    // Re-announce our voice presence after a WS reconnect.
    //
    // The socket layer replays JoinRoom for every remembered room but NEVER
    // StartStream — and `streamers` is what voice presence actually is on the
    // server (it backs the voice roster and the REST voice-users snapshot). So
    // after any blip we were a room member the server no longer counted as
    // being in voice: once the dead connection was reaped, everyone was told
    // we left, our peer connections were closed, and nothing ever re-added us.
    // Re-stating it also re-claims the media against the NEW connection, so
    // reaping the old one releases only what it still held.
    useEffect(() => {
        const onReconnected = () => {
            if (!isInVoiceRef.current) return;
            // Don't narrate the replay that follows.
            speechMuteUntilRef.current = Date.now() + 3000;
            wsClient.startStream(roomId);
            if (isScreenSharingRef.current) {
                wsClient.startScreenShare(roomId, webrtcManager.getScreenShareStreamForPreview()?.id);
            }
            if (isCameraOnRef.current) wsClient.startCamera(roomId);
            // Re-state mute/deafen too: the StreamStarted echo above used to
            // wipe our own flags in everyone's roster (ours included), and a
            // toggle sent while the socket was down was dropped outright.
            // Short delay so it lands after peers have applied that echo.
            restateStatusSoon();
        };
        window.addEventListener('wsConnected', onReconnected);
        return () => window.removeEventListener('wsConnected', onReconnected);
    }, [roomId, restateStatusSoon]);

    // A noise-suppression graph died (worklet wasm crash, or the liveness
    // watchdog caught it emitting pure silence against live speech): fall back
    // a tier so the user KEEPS TRANSMITTING, and say so.
    //
    // A DeepFilter that is only BEHIND does not come here: its RNNoise bridge
    // covers the gap and it settles on that bridge by itself when it has to
    // (useDfSettledOffer). The one overload that still arrives is a graph
    // with no working bridge, marked kind 'overload'.
    useEffect(() => {
        const onDead = (e: Event) => {
            const mode = getNoiseSuppressionMode();
            if (mode !== 'rnnoise' && mode !== 'deepfilter') return; // stale event
            const kind = (e as CustomEvent<{ kind?: string } | null>).detail?.kind;
            // Cascade one tier at a time: DeepFilter's failure says nothing
            // about RNNoise (different thread, different wasm), so a DF death
            // lands on the lighter ML tier; an RNNoise death lands on
            // Standard. A dead RNNoise fallback then cascades again via this
            // same handler.
            const fallback: NoiseSuppressionMode = mode === 'deepfilter' ? 'rnnoise' : 'standard';
            console.error(`[VoicePanel] Noise-suppression graph dead — falling back from ${mode} to ${fallback}`);
            setNoiseMode(fallback);
            // Session-only: a heuristic must not silently rewrite the user's
            // saved preference. Next launch retries their mode and falls back
            // again if it really is broken here.
            setNoiseSuppressionMode(fallback, false);
            setDfOffer(null);
            // No "for this call": the downgrade lasts until the member picks
            // a mode again or restarts, and the notice used to promise less.
            setMicNotice(mode === 'deepfilter'
                ? (kind === 'overload'
                    ? 'DeepFilter can’t keep up on this device — switched to RNNoise. Pick DeepFilter again to retry.'
                    : 'DeepFilter stopped working — switched to RNNoise. Pick DeepFilter again to retry.')
                : 'RNNoise isn’t working on this device — switched to Standard noise suppression so others can hear you.');
            applyNoiseModeLive();
        };
        window.addEventListener('sovereign:noise-graph-dead', onDead);
        return () => window.removeEventListener('sovereign:noise-graph-dead', onDead);
    }, [applyNoiseModeLive, setDfOffer]);

    // The graph failed to BUILD (import/wasm/addModule threw) rather than dying
    // later. media.ts has already downgraded the mode and re-captured the mic
    // with native NS, so this only has to tell the user — and it needs its own
    // event, because the handler above bails out when the mode is no longer an
    // ML one, which it no longer is by the time that work is done.
    useEffect(() => {
        const onFallback = () => {
            setMicNotice('Noise suppression couldn’t start on this device — using Standard for this session.');
            // Resync the picker to module truth: media.ts has already
            // downgraded the mode (session-only), and a select still showing
            // the ML tier would claim a suppressor that never processed a
            // sample is running.
            setNoiseMode(getNoiseSuppressionMode());
        };
        window.addEventListener('sovereign:noise-fallback', onFallback);
        return () => window.removeEventListener('sovereign:noise-fallback', onFallback);
    }, []);

    // ── Audio-device watchdog ────────────────────────────────────────────
    // A dead or vanished mic, a chosen device coming back, an OS default that
    // moved while the call kept recording the old device, and the output
    // sinks: micDeviceWatchdog.ts decides, applyNoiseModeLive restarts
    // (re-acquire -> replaceTrack on every mesh sender -> SFU republish ->
    // re-assert the mute/PTT gate). Mounted once; it reads live state through
    // refs and never restarts the mic of a member without SPEAK.
    useEffect(() => startMicDeviceWatchdog({
        mediaDevices: navigator.mediaDevices,
        inVoice: () => isInVoiceRef.current,
        isSpeakDenied: () => webrtcManager.isSpeakDenied(),
        isListenOnly: () => webrtcManager.isListenOnly(),
        rawMic: () => webrtcManager.rawMicState(),
        selectedInput: selectedInputDeviceId,
        restartMic: (opts) => applyNoiseModeLiveRef.current(opts),
        rerouteOutputs: () => document.querySelectorAll('audio[id^="audio-"]').forEach(el =>
            applyOutputDevice(el as HTMLAudioElement)),
        log: logMicDiag,
        subscribeNative: isTauri() ? subscribeNativeMicDefault : undefined,
    }), []);

    const leaveVoice = useCallback(() => {
        clearInactivity();
        // The clip ring is tied to THIS call's roster — hanging up wipes it.
        if (getReplayState().phase !== 'idle') void disarmClipBuffer('leave-voice');
        playLeaveSound(); // Play leave sound
        // End our own share EXPLICITLY and first. leaveVoice used to rely
        // entirely on the StopStream broadcast and the server's room teardown —
        // but wsClient.send is a silent no-op on a closed socket, so a hang-up
        // caused BY the connection dying (or an SFU-disconnect auto-leave, or a
        // forced eviction) told nobody, and viewers kept a frozen tile.
        if (isScreenSharingRef.current) {
            void sfuManager.stopScreenShare();
            webrtcManager.stopScreenShare();
            wsClient.stopScreenShare(roomId); // must precede leaveRoom
            setSharing(false);
        }
        setCurrentStreamingUser(null);
        webrtcManager.closeAll();
        // No-op when the call wasn't SFU; prevents a dangling LiveKit session
        // (and its capacity slot) when it was.
        sfuManager.setOnDisconnected(null);
        // The publisher dies with the room: a frame sent into a disconnected
        // room is silently lost, and the relay must take over instead.
        if (__RC_ENABLED__) setSfuControlSender(null);
        void sfuManager.disconnect();
        // Every media stop MUST precede leaveRoom: once we're out of the room
        // the server's membership gate refuses them, so the event is never
        // broadcast and everyone keeps a ghost tile. (stopCamera used to run
        // ~40 lines below this, i.e. after we'd already left.)
        if (isCameraOnRef.current) wsClient.stopCamera(roomId);
        wsClient.stopStream(roomId);
        wsClient.leaveRoom(roomId); // Leave the WebSocket room

        // Remove listeners using refs
        if (onStreamStartedRef.current) {
            wsClient.off('StreamStarted', onStreamStartedRef.current);
            onStreamStartedRef.current = null;
        }
        if (onStreamStoppedRef.current) {
            wsClient.off('StreamStopped', onStreamStoppedRef.current);
            onStreamStoppedRef.current = null;
        }
        if (onScreenShareStartedRef.current) {
            wsClient.off('ScreenShareStarted', onScreenShareStartedRef.current);
            onScreenShareStartedRef.current = null;
        }
        if (onScreenShareStoppedRef.current) {
            wsClient.off('ScreenShareStopped', onScreenShareStoppedRef.current);
            onScreenShareStoppedRef.current = null;
        }
        if (onCameraStartedRef.current) {
            wsClient.off('CameraStarted', onCameraStartedRef.current);
            onCameraStartedRef.current = null;
        }
        if (onCameraStoppedRef.current) {
            wsClient.off('CameraStopped', onCameraStoppedRef.current);
            onCameraStoppedRef.current = null;
        }

        globalVoiceUsers.get(roomId)?.delete(currentUserId);
        announcedRef.current.clear(); // a rejoin re-seeds from scratch
        // Other users' roster entries survive for the sidebar, so their
        // connecting chips must be cleared explicitly, not just the set.
        for (const id of pendingJoinsRef.current.clear()) setConnecting(id, false);
        stopPendingTimer();
        document.querySelectorAll('[id^="audio-"]').forEach(el => el.remove());

        // Clean up all voice activity detectors (incl. the -1 silence
        // sentinel), and every ring they lit.
        stopSpeakingDetectors(voiceDetectorCleanups.current);
        setMicNotice(null);
        setDfOffer(null);

        // Local camera teardown (the WS notify already went out above, before
        // we left the room). Full screen and the camera menu go with it: the
        // next call's camera would otherwise open straight into full screen,
        // or with a menu under a control that is gone.
        setIsCameraOn(false);
        setIsFullscreen(false);
        setCameraMenu(null);
        globalCameraUsers.delete(currentUserId);
        globalCameraStreams.clear(); // drop everyone's camera feeds (ours included)

        setIsInVoice(false);
        isInVoiceRef.current = false;
        // A join the member makes starts unmuted, as it always has. (A move
        // they did not make carries their choice instead: joinVoice, and a
        // carried choice never outlives the call it was for.)
        setMute(UNMUTED);
        arrivalChoiceRef.current = null;
        listenOnlyRef.current = false;
        setListenOnly(false); // a rejoin retries the microphone
        speakDeniedRef.current = false; // and re-decides SPEAK
        setSpeakDenied(false);
        micOffByChoiceRef.current = false; // and re-reads the setting
        setMicOffByChoice(false);
        clearStreamOnlyMembers(); // the next call's frames say who is
        setSpeakGrantedPending(false);
        speakGateRef.current.reset();
        deliverVoiceRef.current = null;
        refreshVoiceUsersList();

        // Clear all stream viewing state - this will switch view back to chat
        clearAllStreams(); // wipes globalSelectedStreams/StreamData/ScreenSharers
        // clearAllStreams only wipes the GLOBAL maps. Without this the
        // component's own screenSharers state survives a leave that doesn't
        // unmount the panel (SFU auto-leave, eviction) and the sync effect
        // immediately republishes every ghost back into the global maps.
        setScreenSharers(new Map());
        // Same reasoning as announcedRef above: a rejoin must re-seed from
        // scratch, or every share still running when we left would be silently
        // treated as a replay and never chime or open a tile.
        sharingAnnouncedRef.current.clear();
    }, [roomId, currentUserId, refreshVoiceUsersList, clearInactivity, setConnecting, stopPendingTimer, setDfOffer, setMute, setSharing]);

    // Keep the eviction handler's teardown pointer fresh (see RoomLeft handler).
    useEffect(() => { leaveVoiceRef.current = leaveVoice; }, [leaveVoice]);

    // Auto-join voice when the panel mounts (user clicked a voice channel)
    useEffect(() => {
        // Auto-join when mounted
        // Not into a call this engine cannot take part in: the notice above
        // the Join button says why and what to do, and a deliberate press of
        // Join still works (media stays fail-closed either way) — but nobody is
        // dropped into a silent call by merely clicking the channel. This is
        // the mount render's closure, which is exactly when the decision is
        // made; it cannot go stale here.
        if (!isInVoice && !isConnecting && preJoinNotice?.level !== 'blocked') {
            joinVoice();
        }

        // Stable ref object (identity never changes; only its contents mutate) —
        // captured here so the cleanup can drain its FINAL contents at unmount.
        const vadCleanups = voiceDetectorCleanups.current;

        // Auto-leave when unmounted (user clicked disconnect or switched channels).
        // What the call was watching is Chat's to drop, when the channel changes: this
        // also runs for a layout change, which rejoins the same call.
        return () => {
            if (isInVoiceRef.current) {
                // A channel switch (incl. VoiceMoved) remounts the panel without
                // leaveVoice; the ring must not span two rooms' rosters.
                if (getReplayState().phase !== 'idle') void disarmClipBuffer('channel-switch');
                webrtcManager.closeAll();
                // A channel switch remounts this panel WITHOUT leaveVoice — the
                // LiveKit session must die here too, or it lingers publishing
                // the mic (ghost sessions = users hearing themselves).
                sfuManager.setOnDisconnected(null);
                void sfuManager.disconnect();
                // Same ordering rule as leaveVoice: announce every media stop
                // BEFORE leaving, or the server's membership gate drops them
                // and the room keeps a ghost tile. This is the channel-switch
                // path, which remounts the panel without running leaveVoice.
                if (isScreenSharingRef.current) {
                    wsClient.stopScreenShare(roomId);
                    // End any live remote-control session while we can still
                    // reach the viewer: resetRemoteControl sends ControlEnd,
                    // which the server relays only while we share a room — so
                    // this MUST run before leaveRoom. Without it a granted
                    // controller kept injecting input after the share died.
                    window.dispatchEvent(new CustomEvent('voiceControlReset'));
                }
                if (isCameraOnRef.current) wsClient.stopCamera(roomId);
                wsClient.stopStream(roomId);
                wsClient.leaveRoom(roomId); // Leave the WebSocket room
                // We are OUT as of the LeaveRoom above. Flip the ref so no
                // latecomer (async camera/share paths, stray timers) sends a
                // media mutation for a room we already left.
                isInVoiceRef.current = false;
                globalVoiceUsers.get(roomId)?.delete(currentUserId);
                globalCameraStreams.clear(); // stage tiles die with the room
                document.querySelectorAll('[id^="audio-"]').forEach(el => el.remove());
                // Update the sidebar so this user stops showing in the old channel.
                notifyVoiceUsersChange();
            }
            // ALWAYS detach the joinVoice (Block B) WS listeners on unmount, even
            // if leaveVoice() didn't run (a channel switch remounts this panel via
            // its key without calling leaveVoice). Without this, every remount
            // permanently leaked 6 handlers that keep firing — and re-initiating
            // calls — forever. off() is a no-op when the ref is already cleared.
            if (onStreamStartedRef.current) { wsClient.off('StreamStarted', onStreamStartedRef.current); onStreamStartedRef.current = null; }
            if (onStreamStoppedRef.current) { wsClient.off('StreamStopped', onStreamStoppedRef.current); onStreamStoppedRef.current = null; }
            if (onScreenShareStartedRef.current) { wsClient.off('ScreenShareStarted', onScreenShareStartedRef.current); onScreenShareStartedRef.current = null; }
            if (onScreenShareStoppedRef.current) { wsClient.off('ScreenShareStopped', onScreenShareStoppedRef.current); onScreenShareStoppedRef.current = null; }
            if (onCameraStartedRef.current) { wsClient.off('CameraStarted', onCameraStartedRef.current); onCameraStartedRef.current = null; }
            if (onCameraStoppedRef.current) { wsClient.off('CameraStopped', onCameraStoppedRef.current); onCameraStoppedRef.current = null; }
            // Tear down any remaining VAD detectors + their intervals, and
            // the rings they lit (a switch while talking left yours lit in
            // the next channel, and streams ducked under it).
            stopSpeakingDetectors(vadCleanups);
            // Unconditional, like the (removed) legacy unmount effect: a stale
            // currentStreamingUserId is remote control's final host-side gate
            // (remoteControl.ts handleIncomingInput) — leaving it set after a
            // switch-while-sharing let a granted controller keep injecting.
            setCurrentStreamingUser(null);
        };
        // Only run on mount/unmount, not on every state change
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [roomId]);

    // Bind the camera to the self-view when it is on: again when the self-view
    // goes full screen or back (another <video>), and whenever another TRACK
    // is on (a switch, or the same camera opened again after a switch that
    // failed: same device, new track); a fresh stream, so the element takes it.
    useEffect(() => {
        if (isCameraOn && cameraPreviewRef.current) {
            // Use a small delay to allow toggleVideo to complete first
            // The localStream already has the video track added by toggleVideo
            const timer = setTimeout(() => {
                const el = cameraPreviewRef.current;
                const track = webrtcManager.getVideoStreamForPreview()?.getVideoTracks().find(t => t.readyState === 'live');
                if (el && track && (el.srcObject as MediaStream | null)?.getVideoTracks()[0] !== track) {
                    el.srcObject = new MediaStream([track]);
                    void el.play().catch(() => { /* autoplay retries */ });
                }
            }, 100);
            return () => clearTimeout(timer);
        } else if (!isCameraOn && cameraPreviewRef.current) {
            cameraPreviewRef.current.srcObject = null;
        }
    }, [isCameraOn, isFullscreen, ownCamera.trackId]);

    // Handle mute toggle
    const toggleMute = useCallback(() => {
        // Everything from the refs, through selfMute.ts pressMute, written
        // back before anything reads it again: the closure's copies lag a
        // render behind, and two presses handled before the next render (two
        // desktop-global hotkeys in one task, a Stream Deck macro) each saw
        // the state from before the first. Toggle Deafen then Toggle Mute in
        // one task left a deafened member transmitting, unmuted.
        //   - AFK channels are talk-disabled, and without SPEAK no microphone
        //     comes back in this call: refused (their own copy says why).
        //   - Deafen force-mutes and DISABLES the mute button; the hotkey path
        //     must match it, or it opens the mic while deafened. A silent
        //     no-op reads as "the hotkey is broken" (field report): say why.
        //   - No microphone right now (listen-only): nothing to gate, and the
        //     room already sees us muted. The press decides how we come back
        //     when one returns (micBack restores selfMuted). It used to be a
        //     silent no-op, so a member whose mic had dropped could not make
        //     sure they would not come back live.
        const press = pressMute(muteNow(), constraintsNow());
        if (press.kind === 'refused') {
            if (press.why === 'deafened') setMuteNotice("You're deafened — undeafen to unmute.");
            return;
        }
        resetInactivity(); // toggling mute counts as activity
        setMute(press.next);
        if (press.kind === 'toggled') {
            // Through the gate, not straight to the track: unmuting in
            // push-to-talk must NOT open the mic — it only re-arms the key.
            applyMicGate();
            broadcastStatus(press.next.muted, press.next.deafened);
        }
        if (press.next.selfMuted) playMuteSound(); else playUnmuteSound();
    }, [muteNow, constraintsNow, setMute, broadcastStatus, resetInactivity, applyMicGate]);

    // Tell the room we're muted once we're actually in voice. Kept as an
    // effect (rather than inline in joinVoice) so it runs after the join has
    // fully committed — broadcastStatus now guards on isInVoiceRef, which
    // joinVoice flips synchronously, so either shape would send; the effect
    // is simply the later, safer moment.
    useEffect(() => {
        if (isInVoice && listenOnly) {
            // An imposed mute; the member's own choice is kept.
            const next = imposeMute(muteNow());
            setMute(next);
            broadcastStatus(next.muted, next.deafened);
        }
        // eslint-disable-next-line react-hooks/exhaustive-deps -- fire on entry to listen-only, not on every deafen change
    }, [isInVoice, listenOnly]);

    // Hold-key registration + gate normalization for the current input mode.
    // Registering through the shared hotkey registry (not a local listener)
    // means the desktop native hook can feed the same actions later. The
    // binding is read per-event, so a rebind in Settings applies live.
    useEffect(() => {
        if (!isInVoice || isAfkChannel || listenOnly) return;
        // Entering (or switching) a mode normalizes the track: push-to-talk
        // closes the mic until held, voice-activity/push-to-mute reopen it
        // (unless explicitly muted).
        applyMicGate();
        if (voiceInputMode === 'open') return;
        const action = voiceInputMode === 'pushToTalk' ? 'voice.ptt' : 'voice.ptm';
        const bindingOf = voiceInputMode === 'pushToTalk'
            ? () => loadSettings().pttBinding
            : () => loadSettings().ptmBinding;
        registerHold(action, bindingOf, {
            onDown: () => { holdKeyDownRef.current = true; setHoldKeyDown(true); applyMicGate(); },
            // unregisterHold fires onUp for a held key, so leaving voice (or
            // switching modes) mid-press releases cleanly through this path.
            onUp: () => { holdKeyDownRef.current = false; setHoldKeyDown(false); applyMicGate(); },
            // Push-to-mute: holding is what keeps the mic shut, so a release that
            // may not be one (hotkeys.ts, HoldOptions) does not end it.
        }, { keepOnBlockedRelease: voiceInputMode === 'pushToMute' });
        return () => unregisterHold(action);
    }, [isInVoice, voiceInputMode, isAfkChannel, listenOnly, applyMicGate]);

    // Toggle Mute / Toggle Deafen shortcuts (Keybinds tab). Registered only
    // while in voice — outside a call they no-op by not existing. Not on a
    // touch device either: the Keybinds tab is absent there (settingsSections),
    // and both ship BOUND, so without this gate a phone with a keyboard
    // attached would keep firing two bindings nobody can see, rebind or clear.
    // Same predicate as the tab, so the two cannot drift apart.
    const toggleMuteRef = useRef<() => void>(() => { });
    const toggleDeafenRef = useRef<() => void>(() => { });
    useEffect(() => {
        if (!isInVoice || isTouchDevice()) return;
        registerPress('voice.toggleMute', () => loadSettings().toggleMuteBinding, () => toggleMuteRef.current());
        registerPress('voice.toggleDeafen', () => loadSettings().toggleDeafenBinding, () => toggleDeafenRef.current());
        return () => {
            unregisterPress('voice.toggleMute');
            unregisterPress('voice.toggleDeafen');
        };
    }, [isInVoice]);

    /** What the feed was last asked to watch — for __pucaHotkeysDebug.snapshot(). */
    const lastNativeWatchRef = useRef<{ ids: string[]; keys: number[]; at: number } | null>(null);
    // Lend the diag the inputs the feed decision is made from. Refs, not
    // state, so this stays fresh with [] deps — and so a snapshot taken while
    // the feed is DOWN still says why. That is the case that matters: every
    // cause of "hotkeys die when Púca loses focus" found so far was this
    // decision producing an empty list, with nothing recording that it had.
    useEffect(() => {
        setNativeFeedHost(() => {
            const s = loadSettings();
            return {
                isInVoice: isInVoiceRef.current,
                isAfkChannel: isAfkChannelRef.current,
                listenOnly: listenOnlyRef.current,
                // No SPEAK also joins listen-only, and drops every mic hotkey
                // (hotkeyScope.ts): this tells that permission from a feed bug.
                speakDenied: speakDeniedRef.current,
                voiceInputMode: voiceInputModeRef.current,
                clipArmed: isBufferingRef.current,
                globalVoiceHotkeys: s.globalVoiceHotkeys === true,
                voiceBindsUserSet: s.voiceBindsUserSet ?? {},
                bindings: {
                    toggleMute: s.toggleMuteBinding,
                    toggleDeafen: s.toggleDeafenBinding,
                    ptt: s.pttBinding,
                    ptm: s.ptmBinding,
                    saveClip: s.saveClipBinding,
                },
                lastComputed: lastNativeWatchRef.current,
            };
        });
        return () => setNativeFeedHost(null);
    }, []);

    // DESKTOP-GLOBAL feed: while in a call, the native WH_KEYBOARD_LL hook
    // reports the bound voice keys system-wide, so PTT/PTM and mute/deafen
    // keep working while a fullscreen game has focus. Scoped to the voice
    // actions only, and re-synced on every settings save so a rebind swaps
    // the watch list live. No-op on web.
    //
    // WHICH keys qualify is decided in api/hotkeyScope.ts — one predicate,
    // shared with the Keybinds tab, so the row's "works from other apps" and
    // the hook's watch list cannot disagree. (The rule used to live here and
    // inferred "the user chose this" from the bind differing from the shipped
    // default; that reclassified a deliberate choice of the same combination
    // as untouched, and the feed silently watched nothing.)
    useEffect(() => {
        if (!isInVoice || !isTauri()) return;
        // AFK / no SPEAK: no mic, so no mic hotkeys; no microphone right now
        // (listen-only): Toggle Mute and Toggle Deafen still work (Mute decides
        // how the member comes back), push-to-talk has nothing to gate
        // (hotkeyScope.ts). The save-clip key still works while the buffer is
        // armed (a system-audio-only clip).
        const sync = () => {
            const { ids, keys } = computeNativeWatch(loadSettings(), {
                afk: isAfkChannel,
                speakDenied,
                listenOnly,
                voiceInputMode: voiceInputModeRef.current,
                // In this effect's deps, so arming re-syncs the watch list
                // immediately (a settings save is not something the user does
                // mid-match).
                clipArmed,
            });
            lastNativeWatchRef.current = { ids, keys, at: Math.round(performance.now()) };
            // Nothing qualifies: the feed is torn down rather than left idle.
            // Named, because a silent stop here and "never started" used to
            // be indistinguishable from outside.
            if (ids.length === 0) { void stopNativeFeed('sync: no bind qualifies for system-wide'); return; }
            void startNativeFeed(ids, keys);
        };
        sync();
        window.addEventListener('settingsChanged', sync);
        return () => {
            window.removeEventListener('settingsChanged', sync);
            // NOT stopNativeFeed. This effect re-runs for every input the
            // watch list depends on — and clipArmed flips when a game goes
            // fullscreen, mid-call. Stopping here tore the hook thread down,
            // released a held push-to-talk (the mic shut mid-sentence) and
            // rebuilt everything a moment later, with the key's eventual
            // release then unseen. sync() swaps the watch list in place; the
            // feed's lifetime is the call's, in the effect below.
        };
    }, [isInVoice, voiceInputMode, isAfkChannel, listenOnly, speakDenied, clipArmed]);

    // The feed lives exactly as long as the call. Declared AFTER the sync
    // effect, so its cleanup runs after that one's on leave: listener off,
    // then the feed down.
    useEffect(() => {
        if (!isInVoice || !isTauri()) return;
        return () => { void stopNativeFeed('left voice'); };
    }, [isInVoice]);

    // React to Settings changes mid-call: input-mode swaps apply immediately;
    // mic CONSTRAINT changes (echo cancellation, native noise suppression,
    // auto gain) and a gain slider that now needs a graph re-acquire the mic
    // through the live-swap path. Debounced — a slider drag saves settings on
    // every tick, and one swap at the end is enough. A live gain stage is
    // adjusted by noiseFilter's own listener without any re-acquire.
    const audioConstraintSigRef = useRef('');
    const dfTuningSigRef = useRef(false);
    const reacquireTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
    useEffect(() => {
        const sigOf = (s: ReturnType<typeof loadSettings>) =>
            JSON.stringify([s.echoCancellation, s.noiseSuppression, s.autoGainControl, s.inputDeviceId]);
        audioConstraintSigRef.current = sigOf(loadSettings());
        dfTuningSigRef.current = loadSettings().deepFilterPostFilter;
        let inputDevice = loadSettings().inputDeviceId;
        const onSettings = () => {
            const s = loadSettings();
            setVoiceInputMode(s.voiceInputMode ?? 'open');
            const sig = sigOf(s);
            const constraintsChanged = sig !== audioConstraintSigRef.current;
            audioConstraintSigRef.current = sig;
            const deviceChanged = s.inputDeviceId !== inputDevice;
            inputDevice = s.inputDeviceId;
            // deepFilterPostFilter is a DeepFilter-worker CONSTRUCTOR argument,
            // so flipping it needs the same graph re-acquire as a constraint
            // change — but ONLY while DeepFilter is the live mode. It is
            // tracked apart from the constraint sig because in every other
            // mode the value is never read, and a re-acquire there is a
            // room-audible track swap for nothing (worse: the listen-only
            // unwind in applyNoiseModeLive could flip a listen-only user live
            // off the back of an unrelated checkbox). A toggle made in another
            // mode is picked up for free when the user switches to DeepFilter,
            // because the mode switch rebuilds the graph anyway.
            const dfTuningChanged = s.deepFilterPostFilter !== dfTuningSigRef.current
                && getNoiseSuppressionMode() === 'deepfilter';
            dfTuningSigRef.current = s.deepFilterPostFilter;
            // Gain needs a graph it doesn't have (was 1.0 at join in a native
            // mode, slider moved since).
            const gainNeedsGraph = inputGain() !== 1 && !hasLiveGainStage();
            // Listen-only: only a microphone picked (settingsMicReacquire.ts).
            if (!settingsReacquireMic({
                inVoice: isInVoiceRef.current,
                listenOnly: webrtcManager.isListenOnly(),
                deviceChanged, constraintsChanged, dfTuningChanged, gainNeedsGraph,
            })) return;
            if (reacquireTimerRef.current) clearTimeout(reacquireTimerRef.current);
            reacquireTimerRef.current = setTimeout(() => {
                reacquireTimerRef.current = null;
                applyNoiseModeLiveRef.current();
            }, 600);
        };
        window.addEventListener('settingsChanged', onSettings);
        return () => {
            window.removeEventListener('settingsChanged', onSettings);
            if (reacquireTimerRef.current) clearTimeout(reacquireTimerRef.current);
        };
    }, []);


    // Handle deafen toggle
    const toggleDeafen = useCallback(() => {
        // From the refs and written back at once (selfMute.ts pressDeafen), like
        // toggleMute: a Toggle Mute handled before the next render must see
        // this deafen, or it unmutes a deafened member. Deafening mutes, as
        // the member's own choice (it outlives the undeafen, as it always
        // has), so deafening while listen-only does not come back live when
        // the microphone returns.
        const next = pressDeafen(muteNow());
        setMute(next);
        applyMicGate();

        // Mute all incoming voice audio. Deafen means "stop hearing people's
        // VOICE" — screen-share/stream audio is deliberately left alone (it
        // plays through StreamStage / StreamPip, not these elements), so you
        // can deafen the chatter and still hear the game. Per-stream mute and
        // volume remain the way to silence a stream.
        document.querySelectorAll('[id^="audio-"]').forEach((el) => {
            (el as HTMLAudioElement).muted = next.deafened;
        });

        broadcastStatus(next.muted, next.deafened);

        // Play appropriate sound
        if (next.deafened) {
            playDeafenSound();
        } else {
            playUndeafenSound();
        }
    }, [muteNow, setMute, broadcastStatus, applyMicGate]);
    // Keep the shortcut refs pointing at the freshest closures (the press
    // registrations above are mounted once per call).
    useEffect(() => { toggleMuteRef.current = toggleMute; }, [toggleMute]);
    useEffect(() => { toggleDeafenRef.current = toggleDeafen; }, [toggleDeafen]);

    // An embedding host's controls for this call (docs/EMBEDDING.md): the
    // same presses as the buttons, read from the same refs. A no-op without
    // a host.
    const isConnectingRef = useRef(isConnecting);
    isConnectingRef.current = isConnecting;
    // A host's Share and Stop (startHostShare and stopMyScreenShare below).
    const startHostShareRef = useRef<(() => Promise<EmbedResult>) | null>(null);
    const stopMyScreenShareRef = useRef<(() => void) | null>(null);
    useEffect(() => registerEmbedCall({
        roomId,
        state: () => ({
            connected: isInVoiceRef.current,
            connecting: isConnectingRef.current,
            muted: isMutedRef.current,
            deafened: isDeafenedRef.current,
            noMicrophone: listenOnlyRef.current,
            inputMode: voiceInputModeRef.current,
            holdDown: holdKeyDownRef.current,
            sharing: isScreenSharingRef.current,
        }),
        setMuted: (want) => {
            // Without a microphone a press only decides how the member comes
            // back (selfMute.ts pressMute), so that is what is compared.
            const now = () => (listenOnlyRef.current ? selfMutedRef.current : isMutedRef.current);
            if (now() !== want) toggleMuteRef.current();
            return now() === want;
        },
        setDeafened: (want) => {
            if (isDeafenedRef.current !== want) toggleDeafenRef.current();
            return want === isDeafenedRef.current;
        },
        leave: () => { leaveVoiceRef.current(); onDisconnectRef.current?.(); },
        startShare: () => (startHostShareRef.current
            ? startHostShareRef.current()
            : Promise.resolve<EmbedResult>({ ok: false, error: 'the call is still starting' })),
        stopShare: () => {
            if (isScreenSharingRef.current) {
                stopMyScreenShareRef.current?.();
                return true;
            }
            // Still starting: it will not go live (shareStarts.ts).
            return shareStarts.cancel();
        },
    }), [roomId, shareStarts]);
    useEffect(() => { notifyEmbedChanged(); },
        [isInVoice, isConnecting, isMuted, selfMuted, isDeafened, listenOnly, voiceInputMode, holdKeyDown, isScreenSharing]);

    /** The camera menu, under the control that opened it (ContextMenu: a key's
     *  menu takes the focus to its first row and gives it back). The list is
     *  looked at again as it opens: a webcam plugged in since shows up. */
    const openCameraMenu = useCallback((opener: HTMLElement, fromKeyboard: boolean, from: CameraMenuOpener) => {
        const box = opener.getBoundingClientRect();
        setCameraMenu({ at: { x: box.left, y: box.bottom + 4 }, opener, fromKeyboard, from });
        void listCameras().then(cameras => { if (cameras.length > 0) setLocalCameraState({ cameras }); });
    }, []);
    const closeCameraMenu = useCallback(() => setCameraMenu(null), []);

    const { isTap: isPipTap } = pipDrag;
    const handlePipTap = useCallback((e: React.MouseEvent<HTMLButtonElement>) => {
        // The click that ends a drag is not a tap.
        if (!isPipTap(e)) return;
        openCameraMenu(e.currentTarget, e.detail === 0, 'self-view');
    }, [openCameraMenu, isPipTap]);

    /**
     * The ONE on/off path for the local camera. The main toggle, the PiP
     * "Close" button and the fullscreen "Turn Off Camera" button must all go
     * through here: the side buttons used to call only toggleVideo(false), so
     * on SFU calls the camera KEPT PUBLISHING to LiveKit and peers kept the
     * icon (and the video) until the user left — a ghost camera.
     */
    const setCameraEnabled = useCallback(async (on: boolean) => {
        if (!on) {
            // Off by any path (the menu, the panel's button, a switch that
            // could open no camera at all): full screen and the menu with it,
            // or the camera turned on again opens straight into full screen.
            setIsFullscreen(false);
            setCameraMenu(null);
        }
        // ON acquires only: the track reaches peers after the server accepts
        // the announcement (B7 — announce first, publish on the echo — so a
        // camera the server refuses never puts a frame on the wire, and peers
        // now render only announced video anyway). OFF is unchanged.
        const acquired = on ? await webrtcManager.acquireCamera() : null;
        if (!on) await webrtcManager.toggleVideo(false);
        // The camera-permission prompt can hold the await open indefinitely.
        // If we left voice (or switched channels) meanwhile, bail BEFORE the
        // SFU block: getLocalStream would RE-ACQUIRE a hot microphone into a
        // call that no longer exists. toggleVideo(false) releases the camera
        // (media.toggleVideo itself stops a track acquired after teardown).
        if (!isInVoiceRef.current) {
            if (on) await webrtcManager.toggleVideo(false);
            return;
        }
        if (on) {
            if (!acquired) {
                setError('Camera unavailable — check that no other app is using it and that Púca has permission.');
                return;
            }
            const ack = await wsClient.startCameraAcked(roomId, currentUserId);
            if (!ack.ok) {
                console.warn('[VoicePanel] camera refused by the server:', ack.message);
                setError(ack.message);
                // Retract too: on a timeout the server may have accepted the
                // announcement and told everyone; a stop is a harmless no-op
                // when it never did.
                wsClient.stopCamera(roomId);
                await webrtcManager.toggleVideo(false);
                return;
            }
            if (!isInVoiceRef.current) {
                await webrtcManager.toggleVideo(false);
                return;
            }
            webrtcManager.publishCameraTrack(acquired);
        }
        if (sfuMode) {
            if (on) {
                const camTrack = (await webrtcManager.getLocalStream(true, false)).getVideoTracks()[0];
                if (camTrack) await sfuManager.publishCamera(camTrack);
            } else {
                await sfuManager.unpublishCamera();
            }
        }
        // Second check: the SFU publish awaits yield too. Announcing into the
        // old room would be rejected by the server's membership gate —
        // release anything acquired/published and bail.
        if (!isInVoiceRef.current) {
            if (on) {
                await webrtcManager.toggleVideo(false);
                if (sfuMode) await sfuManager.unpublishCamera();
            }
            return;
        }
        setIsCameraOn(on);
        if (on) {
            globalCameraUsers.set(currentUserId, currentUsername);
            // Only publish a stream that actually carries video: binding an
            // audio-only stream would blank the tile (black video, no avatar).
            const stream = webrtcManager.getVideoStreamForPreview();
            if (stream && stream.getVideoTracks().some(t => t.readyState === 'live')) {
                globalCameraStreams.set(currentUserId, stream);
            }
            // Announced (and acknowledged) above, before the track was published.
        } else {
            globalCameraUsers.delete(currentUserId);
            globalCameraStreams.delete(currentUserId);
            wsClient.stopCamera(roomId);
        }
        // Notify sidebar/stage to update camera icons + tiles
        notifyStreamStateChange();
    }, [sfuMode, roomId, currentUserId, currentUsername]);

    /**
     * A camera switch (Flip, or a camera from the menu), carried to the rest
     * of the call: the SFU publication (sfuManager.replaceCameraTrack; mesh
     * peers were given it by webrtcManager already), every surface that shows
     * your own camera, and a line when it did not go as asked. One at a time:
     * a phone cannot open two cameras, so a press while a switch is under way
     * is not taken (Flip shows itself busy meanwhile).
     */
    const applyCameraSwitch = useCallback(async (run: () => Promise<CameraSwitch>) => {
        if (cameraSwitchingRef.current) return;
        cameraSwitchingRef.current = true;
        setCameraSwitching(true);
        let result: CameraSwitch;
        try {
            result = await run();
        } catch (err) {
            console.error('Failed to switch camera:', err);
            setError('Could not switch camera.');
            return;
        } finally {
            cameraSwitchingRef.current = false;
            setCameraSwitching(false);
        }
        if (!isInVoiceRef.current) return;
        // Nothing changed (one camera), or the camera went off meanwhile.
        if (!result.ok && (result.reason === 'only-one' || result.reason === 'no-camera')) return;
        const live = result.track;
        // Every switch goes to the SFU manager, connected or reconnecting: a
        // switch held back while LiveKit reconnected left the publication on
        // the stopped camera for the rest of the call (sfuManager keeps the
        // camera wanted and puts it back after the reconnect).
        if (live && sfuMode) {
            try {
                await sfuManager.replaceCameraTrack(live);
            } catch (err) {
                // The swap failed AND publishing the new camera afresh failed
                // (sfuManager.replaceCameraTrack): the call has no camera from
                // us any more, though the panel, the server's announcement and
                // our own tile all still said it was on. It was only logged.
                // Off, all of it, and said: turned on again it is published
                // afresh.
                console.error('[VoicePanel] could not put the new camera on the SFU:', err);
                if (!isInVoiceRef.current) return;
                setError(CAMERA_NOT_SENT_NOTICE);
                await setCameraEnabled(false).catch(e => console.error('Failed to stop camera:', e));
                return;
            }
        }
        // Only while still on (voiceState.showOwnCamera): turned off, or the
        // call left, while the switch finished, it would come back as a black
        // tile of you.
        if (live) showOwnCamera(currentUserId, live);
        if (result.ok) return;
        if (!live) {
            setError('Your camera could not be opened again, so it is off.');
            await setCameraEnabled(false).catch(err => console.error('Failed to stop camera:', err));
            return;
        }
        setError(result.reason === 'denied'
            ? 'Púca is not allowed to use that camera.'
            : 'That camera could not be opened, so you are still on the one you had.');
    }, [sfuMode, currentUserId, setCameraEnabled]);

    const flipCamera = useCallback(() => applyCameraSwitch(() => webrtcManager.flipCamera()), [applyCameraSwitch]);
    const chooseCamera = useCallback((deviceId: string) => applyCameraSwitch(() => webrtcManager.switchCamera({ deviceId })), [applyCameraSwitch]);

    /** The camera menu (cameraMenuItems.ts): its cameras and Flip held back
     *  while a switch is under way. */
    const cameraMenuRows = (): ContextMenuItem[] => cameraMenuItems({
        camera: ownCamera,
        switching: cameraSwitching,
        fullscreen: isFullscreen,
        choose: (deviceId) => { void chooseCamera(deviceId); },
        flip: () => { void flipCamera(); },
        fullScreen: () => setIsFullscreen(true),
        turnOff: () => {
            setIsFullscreen(false);
            void setCameraEnabled(false).catch(err => console.error('Failed to stop camera:', err));
        },
    });

    // Function to stop own screen sharing - callable from StreamStage via global callback.
    // Also the manager's onScreenShareEnded: the picture ending while a share is
    // still starting cancels the start, so it never goes live as an empty tile.
    const stopMyScreenShare = useCallback(() => {
        if (!isScreenSharingRef.current) {
            shareStarts.cancel();
            return;
        }

        void sfuManager.stopScreenShare(); // no-op on mesh calls
        webrtcManager.stopScreenShare();
        wsClient.stopScreenShare(roomId);
        setSharing(false);
        setCurrentStreamingUser(null);

        // Remove own stream from screenSharers
        setScreenSharers(prev => {
            const newMap = new Map(prev);
            newMap.delete(currentUserId);
            return newMap;
        });

        // Only OUR stream leaves the stage: what we are watching stays.
        dropOwnStream(currentUserId);
    }, [roomId, currentUserId, shareStarts, setSharing]);
    useEffect(() => { stopMyScreenShareRef.current = stopMyScreenShare; }, [stopMyScreenShare]);

    // Register the stop screen share callback when component mounts. The
    // manager's onScreenShareEnded fires when the share ends on its own
    // (shared window closed / picker's stop button) so the full stop flow
    // (WS broadcast + state) runs, not just media teardown.
    useEffect(() => {
        registerStopScreenShareCallback(stopMyScreenShare);
        webrtcManager.setOnScreenShareEnded(stopMyScreenShare);
        // An SFU share that a failed re-publish could not put back ends the
        // same way, and says why (sfuManager.restoreShare).
        sfuManager.setOnShareLost((message) => {
            setError(message);
            stopMyScreenShare();
        });
        return () => {
            registerStopScreenShareCallback(() => { });
            webrtcManager.setOnScreenShareEnded(null);
            sfuManager.setOnShareLost(null);
        };
    }, [stopMyScreenShare]);

    // NOTE: an older duplicate unmount-cleanup effect lived here. It re-sent
    // wsClient.stopStream AFTER the mount effect's cleanup above had already
    // sent every media stop followed by leaveRoom (React runs unmount cleanups
    // in mount order), so the server rejected it with "Not in this room" —
    // surfaced as a blocking alert on EVERY channel switch. The mount effect's
    // cleanup already does the entire teardown (closeAll, stops, leaveRoom,
    // roster + audio-element removal); VoicePanel always remounts on a switch
    // (keyed by channel id in Chat.tsx), so nothing else ran this path.

    // Human-readable explanation of why a call is not (fully) end-to-end
    // encrypted, per peer. Shown in the (i) tooltip next to the E2EE badge.
    const nameFor = (userId: number) => globalVoiceUsers.get(roomId)?.get(userId)?.username || `User ${userId}`;
    const enforced = mediaSecure.enforced;
    // Deduplicate: if OUR device can't do it, that's the single cause for all
    // peers — and if it could not be confirmed on this call, THAT is, said
    // as such (never "this browser can't", never "turn the setting off").
    const downgradeLines = downgradeExplanations({
        detail: e2eeDetail, summary: mediaSecure, enforced,
        serverRequired: serverRequireMediaE2ee, sfuMode, nameFor,
    });

    // Unified E2EE badge content — every state (including fully encrypted) gets
    // the same hover/focus popup, so the indicator always explains itself.
    const allEncrypted = mediaSecure.total > 0 && mediaSecure.encrypted === mediaSecure.total;
    const someEncrypted = mediaSecure.encrypted > 0;
    // E2EE tooltip portal: measured, viewport-clamped fixed placement (the
    // sidebar clips anything absolutely-positioned inside it).
    const e2eeBadgeRef = useRef<HTMLSpanElement>(null);
    const e2eeTipRef = useRef<HTMLSpanElement>(null);
    const [e2eeTipOpen, setE2eeTipOpen] = useState(false);
    useBackClose(() => setE2eeTipOpen(false), e2eeTipOpen);
    const [e2eeTipPos, setE2eeTipPos] = useState<{ top: number; left: number } | null>(null);
    const positionE2eeTip = useCallback(() => {
        const b = e2eeBadgeRef.current?.getBoundingClientRect();
        if (!b) return;
        // Measure the REAL node. The old estimates (260x150) were up to ~180px
        // short for the multi-line downgrade states, so the first painted frame
        // landed in the wrong place — and if that frame was dropped, it stayed
        // there. The portal now renders hidden-but-measurable before this runs.
        const tip = e2eeTipRef.current;
        const w = tip?.offsetWidth ?? 260;
        const h = tip?.offsetHeight ?? 150;
        const margin = 8;
        let top = b.top - h - 8; // prefer above the badge (panel sits at the bottom)
        if (top < margin) top = b.bottom + 8; // flip below
        // Clamp BOTH ends: a tall popup in a short window used to compute a
        // negative top, putting the headline above the viewport where it could
        // not be read or scrolled to.
        top = Math.min(top, window.innerHeight - h - margin);
        top = Math.max(margin, top);
        let left = Math.min(b.left, window.innerWidth - w - margin);
        left = Math.max(margin, left);
        setE2eeTipPos({ top, left });
    }, []);
    useLayoutEffect(() => {
        if (!e2eeTipOpen) { setE2eeTipPos(null); return; }
        positionE2eeTip();
        const raf = requestAnimationFrame(positionE2eeTip);
        // The content changes UNDER an open tooltip: mediaSecure/e2eeDetail are
        // polled every 2s, so lines appear/disappear while hovering. The box is
        // anchored by `top` and grows downward, so without this it grew past the
        // bottom of the screen and got cut off.
        const ro = typeof ResizeObserver !== 'undefined'
            ? new ResizeObserver(() => positionE2eeTip())
            : null;
        if (ro && e2eeTipRef.current) ro.observe(e2eeTipRef.current);
        window.addEventListener('scroll', positionE2eeTip, true);
        window.addEventListener('resize', positionE2eeTip);
        return () => {
            cancelAnimationFrame(raf);
            ro?.disconnect();
            window.removeEventListener('scroll', positionE2eeTip, true);
            window.removeEventListener('resize', positionE2eeTip);
        };
    }, [e2eeTipOpen, positionE2eeTip]);
    // The badge unmounts when the last peer leaves (mediaSecure.total → 0);
    // mouseleave never fires on a removed node, so close the portaled tooltip
    // explicitly or it lingers on screen (pointer-events: none — undismissable).
    useEffect(() => {
        if (mediaSecure.total === 0) setE2eeTipOpen(false);
    }, [mediaSecure.total]);

    const e2eeBadge = {
        cls: allEncrypted ? 'on' : (someEncrypted ? 'partial' : 'off'),
        label: allEncrypted ? 'Encrypted'
            : enforced ? (someEncrypted ? 'Enforced' : 'Blocked')
                : (someEncrypted ? 'Partial' : 'Not E2EE'),
        // Short native-tooltip fallback (screen readers / no-hover).
        title: allEncrypted
            ? 'Voice, video and screen share are end-to-end encrypted'
            : enforced
                ? (someEncrypted ? 'Some participants’ media is blocked (encryption required)' : 'Media blocked — encryption required')
                : (someEncrypted ? 'Some connections aren’t end-to-end encrypted' : 'This call isn’t end-to-end encrypted'),
        headline: allEncrypted ? 'End-to-end encrypted'
            : enforced ? (someEncrypted ? 'Some participants’ media is blocked' : 'Media is blocked — encryption required')
                : (someEncrypted ? 'Some connections aren’t end-to-end encrypted' : 'This call isn’t end-to-end encrypted'),
    };
    const e2eeTooltipLines: string[] = allEncrypted
        ? ['Everyone’s microphone, camera and screen share is encrypted end-to-end — only the people in this call can access it. The server only ever relays data it can’t read.']
        : [
            ...(enforced
                ? [sfuMode
                    ? 'This is an encrypted-only call — the relay refuses unencrypted media and only ever carries data it can’t read.'
                    : serverRequireMediaE2ee
                        ? 'This server requires encrypted calls.'
                        : 'You’ve turned on “Require encryption for calls” in Settings.']
                : []),
            ...downgradeLines,
        ];
    // Fallback so a transient "not all encrypted yet" state is never blank.
    if (!allEncrypted && e2eeTooltipLines.length === 0) {
        e2eeTooltipLines.push('Setting up encryption…');
    }

    // Go Live's whole path, from a captured share to a live one: the dialog's
    // Go Live, and an embedding host's startShare (startHostShare below). Says
    // how it ended, which a host is told: live, or why not. `start` is the
    // start this belongs to (shareStarts.ts): stopped, or its picture gone,
    // before it is live, it stops at the next step instead of going live with
    // nothing to show.
    const goLive = async (audioChoice: GoLiveAudio, apps?: GoLiveApps, start?: ShareStart | null): Promise<EmbedResult> => {
        // The start's own picture: the capture is one slot, and a start
        // replaced as stale (shareStarts.ts) finds its replacement's there,
        // which it must neither go live with nor take down.
        const picture = () => start?.picture ?? webrtcManager.getScreenShareStreamForPreview();
        /** Take this start's capture down (and what it announced or
         *  published); true when it was still its own to take down. */
        const release = (opts: { retract?: boolean; unpublish?: boolean } = {}): boolean => {
            if (!ownsCapture(start, webrtcManager.getScreenShareStreamForPreview())) return false;
            if (opts.unpublish) void sfuManager.stopScreenShare(); // no-op unless it was published there
            if (opts.retract) wsClient.stopScreenShare(roomId); // retract the announcement
            stopHidingCaptureBar();
            webrtcManager.stopScreenShare();
            return true;
        };
        const abandon = (announced: boolean): EmbedResult => {
            // Only a Stop is 'stopped': the picture ending cancels the start
            // too (stopMyScreenShare), and then the picture is the reason.
            const ended = !stillWanted(null, picture());
            if (release({ retract: announced, unpublish: announced })) {
                goLiveEnd('cancelled');
                // A Stop needs no word; a picture that vanished (the shared
                // window closed) does, or the dialog just closes with nothing live.
                if (ended) setError('The picture ended before the stream started.');
            }
            return { ok: false, error: ended ? 'the picture ended before the share went live' : 'stopped' };
        };
        // A hang-up takes the picture with it (closeAll): that is a quiet
        // "left the call", never "the picture ended", so it is asked first.
        const leftCall = (published = false): EmbedResult => {
            release({ unpublish: published });
            return { ok: false, error: 'left the call' };
        };
        // Stopped, or the picture gone, before this even began (the dialog
        // waits on its app step): no audio to attach to it.
        if (!isInVoiceRef.current) return leftCall();
        if (!stillWanted(start, picture())) return abandon(false);
        const isDesktop = isTauri();
        try {
            if (isDesktop && audioChoice === 'app' && apps && apps.length > 0) {
                const { startMultiAppAudioTrack, startGameAudioTrack } = await import('../api/appAudio');
                try {
                    // Mixer: exactly the ticked apps, mixed natively. One app
                    // closing drops its audio; the stream itself continues.
                    const track = await startMultiAppAudioTrack(apps, (_pid, name) => {
                        setError(`${name} closed — its audio was removed from the stream.`);
                    });
                    webrtcManager.addGameAudioToScreenShare(track);
                } catch (mixerErr) {
                    // Fall back to legacy single-app capture ONLY when the
                    // installed binary predates the mixer command — a genuine
                    // capture failure must surface as one (outer catch), not
                    // silently retry as something else.
                    const msg = String(mixerErr);
                    const commandMissing = /not found|unknown|not allowed/i.test(msg)
                        && msg.includes('start_multi_app_audio_capture');
                    if (!commandMissing) throw mixerErr;
                    console.warn('[VoicePanel] Mixer command missing (older binary), falling back to single-app:', mixerErr);
                    const first = apps[0];
                    const gameTrack = await startGameAudioTrack(first.pid, () => {
                        setError(`${first.name} closed — stream ended.`);
                        stopOwnScreenShare();
                    });
                    webrtcManager.addGameAudioToScreenShare(gameTrack);
                    if (apps.length > 1) {
                        setError('Multi-app audio needs the latest desktop update — streaming the first app only.');
                    }
                }
            } else if (!isDesktop && audioChoice === 'none') {
                // Drop the browser-captured audio track the user opted out of.
                webrtcManager.getScreenShareStreamForPreview()?.getAudioTracks().forEach(t => t.stop());
            }
        } catch (audioErr) {
            console.error('[VoicePanel] Stream audio capture failed:', audioErr);
            setError('Audio capture failed — streaming video only.');
        }
        goLiveMark('audio');
        // Announce FIRST, publish on the server's echo (B7): the
        // STREAM bit is enforced on the announcement, and peers
        // render only announced video — publishing first would
        // put the tracks on the wire for a share the server is
        // about to refuse.
        if (!isInVoiceRef.current) return leftCall();
        if (!stillWanted(start, picture())) return abandon(false);
        const announcedStream = webrtcManager.getScreenShareStreamForPreview();
        const ack = await wsClient.startScreenShareAcked(roomId, announcedStream?.id, currentUserId);
        goLiveMark('ack');
        // The server's answer can take a while: hung up meanwhile (a refusal
        // then is the hang-up's, not news), stopped, or the picture gone?
        if (!isInVoiceRef.current) return leftCall();
        if (!ack.ok) {
            // Retracted: a timeout may still have been accepted.
            if (release({ retract: true })) {
                goLiveEnd('refused');
                console.warn('[VoicePanel] screen share refused by the server:', ack.message);
                setError(ack.message);
            }
            return { ok: false, error: ack.message || 'the server refused the share' };
        }
        if (!stillWanted(start, picture())) return abandon(true);

        if (sfuMode) {
            // SFU path: publish the captured stream (video + any game/system
            // audio) to LiveKit — capped bitrate, refuses past the share cap.
            try {
                const sfuStream = webrtcManager.getScreenShareStreamForPreview();
                if (sfuStream) await sfuManager.startScreenShare(sfuStream);
            } catch (shareErr) {
                // A hang-up mid-publish is not a failed share.
                if (!isInVoiceRef.current) return leftCall();
                console.warn('[VoicePanel] SFU screen share refused:', shareErr);
                if (release({ retract: true })) {
                    goLiveEnd('failed');
                    setError((shareErr as Error).message || 'Screen share failed');
                }
                return { ok: false, error: (shareErr as Error).message || 'Screen share failed' };
            }
        } else {
            try {
                await webrtcManager.addScreenShareToPeers();
            } catch (shareErr) {
                // addTrack on a connection that closed meanwhile. Taken back here
                // like the SFU's refusal: thrown, it left the announcement standing
                // (a share everyone was told of, with nothing sent), and the
                // dialog's Cancel then found no start of its own to go by.
                if (!isInVoiceRef.current) return leftCall();
                console.warn('[VoicePanel] screen share could not be sent to the call:', shareErr);
                if (release({ retract: true })) {
                    goLiveEnd('failed');
                    setError((shareErr as Error).message || 'Screen share failed');
                }
                return { ok: false, error: (shareErr as Error).message || 'Screen share failed' };
            }
        }
        goLiveMark('published');
        // The capture + publish awaits above can outlive the call
        // (channel switch / hang-up mid-picker): announcing then
        // would hit the server's membership gate. Same guard as
        // the camera path — release and bail.
        if (!isInVoiceRef.current) return leftCall(true);
        // Last look before it is live: never live with nothing to show.
        if (!stillWanted(start, picture())) return abandon(true);
        const stream = webrtcManager.getScreenShareStreamForPreview();
        // Announced (and acknowledged) above, before any track was published.
        setSharing(true); // the effect below keeps WebView2's redundant "is sharing" bar hidden
        goLiveEnd('live');
        setCurrentStreamingUser(currentUserId);
        if (selfPreviewRef.current && stream) selfPreviewRef.current.srcObject = stream;
        if (stream) {
            setScreenSharers(prev => new Map(prev).set(currentUserId, { username: currentUsername || `User ${currentUserId}`, stream }));
            globalStreamData.set(currentUserId, { username: currentUsername || `User ${currentUserId}`, stream });
            selectStream(currentUserId); // adds to the global set + notifies
        }
        return { ok: true };
    };

    // An embedding host's Share (docs/EMBEDDING.md, startShare): the host's
    // picture at the Deck's own size, no audio, then Go Live's own path. One
    // start at a time, the dialog's or a host's (shareStarts.ts).
    const startHostShare = async (): Promise<EmbedResult> => {
        if (!isInVoiceRef.current) return { ok: false, error: 'not in a call' };
        if (isScreenSharingRef.current) return { ok: true };
        const start = shareStarts.begin('host');
        if (!start) return { ok: false, error: 'already starting' };
        goLiveBegin();
        shareStarting.begin();
        try {
            try {
                await captureFor(start, () => webrtcManager.getScreenShareStream({ width: 1280, height: 800, fps: 30, audio: false }));
            } catch (err) {
                goLiveEnd('cancelled');
                webrtcManager.stopScreenShare();
                const e = err as { name?: string; message?: string } | null;
                return { ok: false, error: e?.name === 'NotAllowedError' ? 'not allowed' : (e?.message || 'no picture') };
            }
            goLiveMark('picker');
            return await goLive('none', undefined, start);
        } finally {
            shareStarts.end(start);
            shareStarting.end();
        }
    };
    startHostShareRef.current = startHostShare;
    // Inside a host that supplies no picture the Share button could only fail.
    const shareAvailable = screenShareAvailable();

    return (
        <>
        {/* Why a mute toggle refused (deafened) — Toast portals to <body>, so
            it is visible however the panel is clipped. */}
        {muteNotice && <Toast message={muteNotice} onDismiss={() => setMuteNotice(null)} />}
        {/* The camera menu (Flip, every camera, Full screen, Turn off): on
            <body>, above the full-screen self-view and outside the panel's
            right-click diagnostics menu. */}
        {cameraMenu && isCameraOn && createPortal(
            <ContextMenu
                items={cameraMenuRows()}
                position={cameraMenu.at}
                onClose={closeCameraMenu}
                opener={cameraMenu.opener}
                fromKeyboard={cameraMenu.fromKeyboard}
                label="Camera"
                className="camera-menu"
            />,
            document.body
        )}
        {/* E2EE badge tooltip — portaled to <body> (same anti-clipping pattern
            as the reaction emoji picker): the sidebar is overflow:hidden and
            only ~240px wide, so the old in-place absolute tooltip was chopped
            to a strip. Fixed-position + measured + viewport-clamped instead. */}
        {e2eeTipOpen && createPortal(
            <span
                ref={e2eeTipRef}
                className="e2ee-tooltip e2ee-tooltip-portal"
                role="tooltip"
                // Rendered (hidden) BEFORE a position is known so the first
                // measurement reads the real box. `visibility`, never
                // `display:none` — that would measure zero.
                style={{
                    top: e2eeTipPos?.top ?? 0,
                    left: e2eeTipPos?.left ?? 0,
                    visibility: e2eeTipPos ? 'visible' : 'hidden',
                }}
            >
                <strong>{e2eeBadge.headline}</strong>
                {e2eeTooltipLines.map((line, i) => (
                    <span key={i} className="e2ee-tooltip-line">{line}</span>
                ))}
                <span className="e2ee-tooltip-foot">
                    Text messages, DMs and files remain end-to-end encrypted regardless.
                </span>
            </span>,
            document.body
        )}
        <div
            ref={panelRef}
            className={`voice-panel-compact${isPhonePanel && isInVoice && !controlsExpanded ? ' vp-collapsed' : ''}`}
            onContextMenu={(e) => showContextMenu(e, [{
                id: 'copy-diagnostics',
                label: 'Copy diagnostics',
                icon: 'copy' as const,
                onClick: async () => {
                    setDiagNote('Measuring for a few seconds…');
                    setDiagNote(await copyDiagnostics());
                },
            }, {
                id: 'send-diagnostics',
                label: 'Send diagnostics to the server owner…',
                icon: 'send' as const,
                // Chat.tsx owns the dialog (api/supportReport.ts).
                onClick: () => { window.dispatchEvent(new CustomEvent('sovereign:send-diagnostics')); },
            }])}
        >
            {contextMenu && (
                <ContextMenu
                    items={contextMenu.items}
                    position={contextMenu.position}
                    onClose={hideContextMenu}
                />
            )}
            {diagNote && (
                <div className="voice-diag-note" onClick={() => setDiagNote('')}>{diagNote}</div>
            )}
            {loadOffer && (
                <div className="voice-diag-note voice-load-offer">
                    <span>{loadOffer.text}</span>
                    <button
                        className="voice-load-offer-btn"
                        onClick={() => {
                            const { to, remember } = loadOffer;
                            // Read BEFORE the save, so the note can say what
                            // actually changed rather than restating both axes
                            // (and after a step for this share alone, what
                            // the share runs at, which nothing saved).
                            const from = liveShareQuality(rememberedQuality(loadSettings()));
                            // The CPU step is remembered as well as applied:
                            // the next share starts here instead of at 1080p
                            // again, which is the whole reason the machine
                            // ended up starved. A share short of frames is
                            // stepped for itself alone (shareHealth.ts
                            // framesOffer): kept, it would start the next
                            // game share at 30 fps.
                            if (remember) saveSettings({ ...loadSettings(), shareResolution: to.resolution, shareFps: to.fps });
                            setLoadOffer(null);
                            void applyShareQuality(to, { remember }).then(applied => {
                                // An engine that refuses to re-cap a live
                                // display track leaves the share exactly as it
                                // was. Saying nothing there would be a button
                                // that reports success it did not get — the
                                // setting IS saved, so the next share is
                                // genuinely lower, and that is what to say.
                                // `applied` false covers two real cases —
                                // the engine refused, and the cap would have
                                // changed nothing. (A share sent at several
                                // sizes used to be a third; its rungs are now
                                // re-sized with it, sfuManager.retuneShare.)
                                // Both leave the running share alone and the
                                // SAVED setting doing the work, which is what
                                // to say.
                                if (applied) {
                                    // They asked for help and got a real
                                    // change; let the watch speak once more if
                                    // that change was not enough. A DECLINE
                                    // deliberately does not do this — that was
                                    // an answer.
                                    shareWatchRef.current?.rearm();
                                }
                                // SAY ONLY WHAT CHANGED.
                                //
                                // Not the rung's name alone ("720p"), because a
                                // rung is a CEILING and an ultrawide capped at
                                // 1080p is really 1920x810. Not the live
                                // track's size either — reading getSettings()
                                // the instant applyConstraints resolves is the
                                // race media.ts documents. And not both axes
                                // unconditionally, which was the version before
                                // this: a frame-rate-only step from "Source"
                                // announced "capped at 3840x2160" — the
                                // sentinel this module uses to mean NO cap at
                                // all — to somebody who had just asked for less.
                                const cap = shareDimensions(to.resolution);
                                const changed: string[] = [];
                                // "OR SMALLER", because the number is a CEILING
                                // and only an exactly-16:9 surface ever reaches
                                // it. A portrait 1080x1920 monitor stepped to
                                // 720p becomes 405x720 — printing a bare
                                // "1280x720" there states a width three times
                                // the real one, and on a 1200x800 window it
                                // states one WIDER than the share was before
                                // the click. Saying it as a bound is both
                                // shorter and true everywhere.
                                if (to.resolution !== from.resolution) changed.push(`${cap.width}x${cap.height} or smaller`);
                                if (to.fps !== from.fps) changed.push(`${to.fps} fps`);
                                setDiagNote(applied
                                    ? `Screen share lowered to ${changed.join(', ') || qualityLabel(to)}${remember ? '' : ' for this share'}.`
                                    : remember
                                        ? `Couldn't change the share that's already running — your next one will start at ${qualityLabel(to)}.`
                                        : 'Couldn\'t change the share that\'s already running.');
                            });
                        }}
                    >
                        Lower it
                    </button>
                    <button className="voice-load-offer-btn ghost" onClick={() => setLoadOffer(null)}>Keep it</button>
                </div>
            )}
            {dfOffer && (
                <div className="voice-diag-note voice-load-offer" role="status">
                    <span>{dfOffer}</span>
                    <button
                        className="voice-load-offer-btn"
                        onClick={() => {
                            setDfOffer(null);
                            // The mode is still DeepFilter, so re-applying it
                            // builds a fresh graph: a new Worker and bridge.
                            void applyNoiseModeLive();
                        }}
                    >
                        Try DeepFilter again
                    </button>
                    <button
                        className="voice-load-offer-btn ghost"
                        onClick={() => {
                            setDfOffer(null);
                            // The bridge already carries the call, but the
                            // MODE was still DeepFilter: the picker kept
                            // naming it and the next mic restart rebuilt it.
                            // Keep = the RNNoise tier for this session (the
                            // picker follows via NOISE_MODE_EVENT), and the
                            // mic rebuilt on that lighter graph.
                            keepRnnoiseForSession();
                            setNoiseMode('rnnoise');
                            setMicNotice(KEEP_RNNOISE_NOTICE);
                            void applyNoiseModeLive();
                        }}
                    >
                        Keep RNNoise
                    </button>
                </div>
            )}
            {/* Permission Help Modal — per-platform instructions (MicPermissionHelp) */}
            {showPermissionHelp && (
                <MicPermissionHelp
                    platform={isTauri() ? 'tauri' : isAndroidApp() ? 'android' : 'web'}
                    onRetry={() => {
                        setShowPermissionHelp(false);
                        setError(null);
                        // Small delay then try again
                        setTimeout(() => joinVoice(), 100);
                    }}
                    onDismiss={() => {
                        setShowPermissionHelp(false);
                        setError(null);
                    }}
                    onOpenAndroidSettings={openMobileAppSettings}
                    // Reset Permissions button for desktop (clears WebView2 data)
                    onResetDesktop={async () => {
                        try {
                            const { invoke } = await import('@tauri-apps/api/core');
                            const result = await invoke<string>('clear_webview_permissions');
                            await tellUserAndWait(result);
                            // Close app after showing message
                            const { exit } = await import('@tauri-apps/plugin-process');
                            await exit(0);
                        } catch (e) {
                            tellUser('Failed to reset permissions: ' + e);
                        }
                    }}
                />
            )}

            {/* This engine cannot do what the call requires — or can, only
                without encryption: say so in plain sight, before Join and for
                as long as it holds. The E2EE badge's tooltip explains the same
                thing, but it only mounts once a peer is present and only on
                hover — a user on an engine that cannot encrypt (once every
                Firefox and Safari user) under the default enforcement
                otherwise joined a call where nobody could hear them and nothing
                on screen said why. Static probe, not the polled summary: see
                `engineSupported`. */}
            {preJoinNotice ? (
                <div className={preJoinNotice.level === 'blocked' ? 'voice-e2ee-blocked' : 'voice-e2ee-warning'} role="status">
                    <span className="voice-e2ee-blocked-icon" aria-hidden="true"><WarningIcon /></span>
                    <span>{preJoinNotice.text}</span>
                </div>
            ) : null}

            {/* Connection Status */}
            {!isInVoice ? (
                <button
                    className="voice-join-btn-compact"
                    // Automation contract (docs/AUTOMATION.md): join, when the
                    // automatic join on opening the channel did not happen.
                    data-testid="voice-join"
                    onClick={joinVoice}
                    disabled={isConnecting}
                >
                    {isConnecting ? 'Connecting...' : 'Join Voice'}
                </button>
            ) : (
                <>
                    {/* Connection Info: "Connecting…" until the join is done
                        (on an SFU channel, until LiveKit is connected), then
                        "Voice Connected" (VoiceConnectionLine). */}
                    <VoiceConnectionLine
                        joining={isConnecting}
                        isAfkChannel={isAfkChannel}
                        micOffByChoice={micOffByChoice}
                        speakDenied={speakDenied}
                        listenOnly={listenOnly}
                        channelName={channelName || roomId}
                    >
                        {mediaSecure.total > 0 && (
                            <span
                                className={`voice-e2ee ${e2eeBadge.cls}`}
                                ref={e2eeBadgeRef}
                                tabIndex={0}
                                role="button"
                                aria-label={`Media encryption: ${e2eeBadge.title}. Hover for details.`}
                                onMouseEnter={() => setE2eeTipOpen(true)}
                                onMouseLeave={() => setE2eeTipOpen(false)}
                                onFocus={() => setE2eeTipOpen(true)}
                                onBlur={() => setE2eeTipOpen(false)}
                            >
                                {/* The phone's one-row bar shows this alone (VoicePanel.css). */}
                                <span className="voice-e2ee-lock" aria-hidden="true">{e2eeBadge.cls === 'on' ? <LockIcon size={14} /> : <LockOpenIcon size={14} />}</span>
                                <span className="voice-e2ee-label">{e2eeBadge.label}</span>
                                <span className="e2ee-info" aria-hidden="true"><InfoIcon /></span>
                            </span>
                        )}
                    </VoiceConnectionLine>

                    {/* Compact Controls */}
                    <div className="voice-controls-compact">
                        {/* The button reflects the EFFECTIVE gate, not just the
                            toggle: a held push-to-mute (or an idle push-to-talk)
                            closes the mic with no toggle change, and showing
                            nothing made a working hold read as broken. */}
                        {(() => {
                            const holdClosed = voiceInputMode === 'pushToMute' && holdKeyDown && !isMuted;
                            const pttIdle = voiceInputMode === 'pushToTalk' && !holdKeyDown && !isMuted;
                            return (
                                <button
                                    // Listen-only without a microphone: the button sets how
                                    // the member comes back when one returns (toggleMute),
                                    // red while that is "muted". The refusals first, in
                                    // the order toggleMute refuses (no SPEAK, AFK, then
                                    // deafened): a disabled button must not say "click".
                                    className={`voice-btn ${listenOnly ? (selfMuted && !speakDenied && !isAfkChannel ? 'no-mic active' : 'no-mic') : (isMuted || holdClosed ? 'active' : pttIdle ? 'ptt-idle' : '')}`}
                                    onClick={toggleMute}
                                    title={speakDenied ? "You don't have permission to speak in this channel"
                                        : micOffByChoice ? NO_MIC_CHOSEN_TITLE
                                        : isAfkChannel ? 'Microphone is disabled in AFK channels'
                                        : listenOnly ? (isDeafened ? MIC_GONE_DEAFENED_TITLE : selfMuted ? MIC_GONE_MUTED_TITLE : MIC_GONE_TITLE)
                                            : holdClosed ? 'Push-to-mute held — mic muted'
                                                : pttIdle ? 'Push to talk — hold your key to speak'
                                                    : (isMuted ? 'Unmute' : 'Mute')}
                                    disabled={speakDenied || micOffByChoice || isDeafened || isAfkChannel}
                                >
                                    {listenOnly || isMuted || holdClosed || pttIdle
                                        ? <MicOffIcon size={18} />
                                        : <MicIcon size={18} />}
                                </button>
                            );
                        })()}
                        <button
                            className={`voice-btn ${isDeafened ? 'active' : ''}`}
                            onClick={toggleDeafen}
                            title={isDeafened ? 'Undeafen' : 'Deafen'}
                        >
                            {isDeafened ? <HeadphonesOffIcon size={18} /> : <HeadphonesIcon size={18} />}
                        </button>
                        <select
                            className="voice-dropdown"
                            value={noiseMode}
                            onChange={(e) => {
                                // Persist + fire NOISE_MODE_EVENT; the listener
                                // above re-syncs this dropdown and applies the
                                // mode live if we are in a call. Same path the
                                // Settings → Voice picker takes.
                                changeNoiseModeLive(e.target.value as NoiseSuppressionMode);
                            }}
                            title="Noise suppression"
                        >
                            <option value="off">No suppression</option>
                            <option value="standard">Standard</option>
                            <option value="rnnoise">RNNoise (ML)</option>
                            {/* Gated behind Settings → Advanced → Experimental.
                                Also rendered while ACTIVE with the gate off
                                (gate flipped mid-call) so the select never
                                shows a phantom value; next launch loadSavedMode
                                migrates ungated users to RNNoise. */}
                            {(dfGateOpen || noiseMode === 'deepfilter') && (
                                <option value="deepfilter">DeepFilter (Max)</option>
                            )}
                        </select>
                        <button
                            ref={cameraButtonRef}
                            className={`voice-btn vp-camera ${isCameraOn ? 'active' : ''}`}
                            onClick={async () => {
                                try {
                                    await setCameraEnabled(!isCameraOn);
                                } catch (err) {
                                    console.error('Failed to toggle camera:', err);
                                    setError('Camera access denied');
                                }
                            }}
                            title={isCameraOn ? 'Turn Off Camera' : 'Turn On Camera'}
                        >
                            {isCameraOn ? <CameraIcon size={18} /> : <CameraOffIcon size={18} />}
                        </button>
                        {/* The camera split button's other half: which camera
                            (every one the device has), Flip, Full screen. Only
                            with the camera on and more than one to choose. */}
                        {isCameraOn && ownCamera.cameras.length > 1 && (
                            <button
                                className="voice-btn vp-camera-options"
                                data-testid="camera-options"
                                aria-haspopup="menu"
                                aria-expanded={cameraMenu?.from === 'panel'}
                                onClick={(e) => openCameraMenu(e.currentTarget, e.detail === 0, 'panel')}
                                title="Camera: choose which camera"
                                aria-label="Choose a camera"
                            >
                                <ChevronDownIcon size={14} />
                            </button>
                        )}
                        {/* Activities (docs/GAMES.md): the rocket beside the
                            camera and screen share, as in Discord. On a phone,
                            behind the chevron with the camera (.vp-collapsed);
                            opening the picker folds the expanded controls away -
                            the table needs the height. */}
                        {onOpenActivities && (
                            <button
                                className="voice-btn vp-activities"
                                onClick={() => { setControlsExpanded(false); onOpenActivities(); }}
                                title="Activities"
                                aria-label="Activities"
                            >
                                <RocketIcon size={18} />
                            </button>
                        )}
                        {/* Mobile only: collapsed, the bar shows just mic /
                            deafen / hang-up; everything else (noise mode,
                            camera, any future control) is behind this
                            chevron. CSS keys the hiding on .vp-collapsed. */}
                        {isPhonePanel && (
                            <button
                                className="voice-btn vp-expand"
                                onClick={() => setControlsExpanded(e => !e)}
                                title={controlsExpanded ? 'Fewer voice controls' : 'More voice controls'}
                                aria-label={controlsExpanded ? 'Fewer voice controls' : 'More voice controls'}
                                aria-expanded={controlsExpanded}
                            >
                                {controlsExpanded ? <ChevronDownIcon size={18} /> : <ChevronUpIcon size={18} />}
                            </button>
                        )}
                        {/* Where this device cannot share (a phone's browser, an old
                            APK), Share explains why instead of being missing. Inside an
                            embedding host that supplies no picture it stays hidden. */}
                        {!shareHere.canShare && shareAvailable && (
                            <ShareUnavailableButton reason={shareHere.reason} />
                        )}
                        {/* Hide screen share on mobile - not supported - and inside an
                            embedding host that supplies no picture, where it could only fail */}
                        {!isMobile && shareAvailable && (
                            <button
                                className={`voice-btn vp-screenshare ${isScreenSharing || shareStarting.showing ? 'active screen-share' : ''}${shareStarting.showing ? ' starting' : ''}`}
                                // Automation contract (docs/AUTOMATION.md): one button,
                                // named for what a click does now.
                                data-testid={isScreenSharing ? 'voice-stop-share' : 'voice-share-screen'}
                                aria-busy={shareStarting.showing}
                                onClick={async () => {
                                    // Already on its way: a second click would open a second picker.
                                    if (shareStarting.showing) return;
                                    if (isScreenSharing) {
                                        void sfuManager.stopScreenShare(); // no-op on mesh calls
                                        webrtcManager.stopScreenShare();
                                        wsClient.stopScreenShare(roomId);
                                        setSharing(false);
                                        setShowStreamAudio(false);
                                        setShowLiveQuality(false);
                                        // Remove own stream from screenSharers
                                        setScreenSharers(prev => {
                                            const newMap = new Map(prev);
                                            newMap.delete(currentUserId);
                                            return newMap;
                                        });
                                        // Only OUR stream leaves the stage: what we are watching stays.
                                        dropOwnStream(currentUserId);
                                    } else {
                                        // The dialog is open already: its overlay covers this
                                        // button, but a key still reaches it. Pressing it then
                                        // switched the open dialog to a quick launch: on its
                                        // settings, a capture from behind it; on its app step,
                                        // a start refused (its own is held), which closed the
                                        // dialog with that start, its capture and its OS-bar
                                        // hold still live, so later Shares did nothing.
                                        if (showStreamSettings) return;
                                        // Straight to the picker with the remembered
                                        // settings: the dialog is the arrow's job now.
                                        setShareLaunch('quick');
                                        setShowStreamSettings(true);
                                    }
                                }}

                                title={isScreenSharing ? 'Stop Sharing' : shareStarting.showing ? 'Starting your stream…' : 'Share Screen'}
                            >
                                <ScreenShareIcon size={18} />
                            </button>
                        )}
                        {!isMobile && shareAvailable && (
                            <button
                                className="voice-btn vp-share-options"
                                onClick={() => {
                                    // A share on its way (the dialog's, or a host's):
                                    // a second dialog would start a second capture.
                                    if (shareStarting.showing) return;
                                    // Live: change the running share. Otherwise:
                                    // the settings the next share starts with.
                                    if (isScreenSharing) { setShowLiveQuality(true); return; }
                                    // Already open (a key reaches this through the overlay):
                                    // nothing to open, and switching a quick launch's status
                                    // line to the settings view mid-picker only confuses.
                                    if (showStreamSettings) return;
                                    setShareLaunch('settings');
                                    setShowStreamSettings(true);
                                }}
                                title={isScreenSharing
                                    ? 'Stream quality: change resolution and frame rate while live'
                                    : 'Stream settings: resolution, frame rate, audio'}
                                aria-label={isScreenSharing ? 'Stream quality' : 'Stream settings'}
                            >
                                <ChevronDownIcon size={14} />
                            </button>
                        )}
                        {!isMobile && isScreenSharing && isTauri() && (
                            <button
                                className="voice-btn vp-stream-audio"
                                onClick={() => setShowStreamAudio(true)}
                                title="Stream audio: add or remove apps while live"
                                aria-label="Stream audio sources"
                            >
                                <SlidersIcon size={18} />
                            </button>
                        )}
                        <ClipButtons
                            inVoice={isInVoice}
                            isAfkChannel={isAfkChannel}
                            listenOnly={listenOnly}
                            roomId={roomId}
                            policy={clipPolicy}
                            getDeclaredParticipants={(windowStartMs, windowEndMs) => {
                                // Re-observe first: a roster change that never
                                // reached refreshVoiceUsersList (Chat.tsx's
                                // REST rebuild) is stamped now, which is LATER
                                // than reality and so errs toward declaring.
                                declaredRef.current.observe(clipPresence(roomId), Date.now());
                                return declaredRef.current.declaredFor(windowStartMs, windowEndMs, {
                                    self: currentUserId,
                                    // Belt and braces over clipPresence(): a peer
                                    // the SFU still carries is present through now
                                    // whatever their spans say — see the
                                    // StreamStopped handler's identical guard.
                                    stillAudible: (id) => sfuManager.hasParticipant(id),
                                });
                            }}
                        />
                        <button
                            className="voice-btn disconnect"
                            // Automation contract (docs/AUTOMATION.md): leave.
                            data-testid="voice-leave"
                            onClick={() => { leaveVoice(); onDisconnect?.(); }}
                            title="Disconnect"
                        >
                            <DisconnectIcon size={18} />
                        </button>
                    </div>
                    <ClipStatusRow policy={clipPolicy} />

                    {/* Camera Preview (when camera is on) - Draggable PiP.
                        A tap on the picture opens the camera menu; the corner
                        button flips; a drag moves it. Mirrored only while the
                        camera faces you (cameraChoice.selfViewMirrored). */}
                    {isCameraOn && !isFullscreen && (
                        <div
                            ref={pipRef}
                            className={`camera-preview-mini pip-draggable ${isDragging ? 'dragging' : ''}`}
                            data-testid="camera-self-view"
                            style={{
                                position: 'fixed',
                                left: pipPosition.x,
                                top: pipPosition.y,
                                zIndex: 500,
                                touchAction: 'none',
                                cursor: isDragging ? 'grabbing' : 'grab'
                            }}
                            {...pipDrag.handlers}
                        >
                            <video
                                ref={cameraPreviewRef}
                                className={selfViewMirrored(ownCamera.facing) ? 'mirrored' : undefined}
                                autoPlay
                                playsInline
                                muted
                            />
                            <span className="camera-label">You (Camera)</span>
                            <button
                                ref={selfViewMenuRef}
                                type="button"
                                className="pip-open-menu"
                                data-testid="camera-self-view-menu"
                                aria-haspopup="menu"
                                aria-expanded={cameraMenu?.from === 'self-view'}
                                aria-label="Your camera: cameras, full screen, turn off"
                                title="Your camera: tap for cameras, full screen and turning it off; drag to move it"
                                onClick={handlePipTap}
                            />
                            {canFlip(ownCamera) && (
                                <button
                                    type="button"
                                    className="pip-flip-btn"
                                    data-testid="camera-flip"
                                    aria-label={flipLabel(ownCamera)}
                                    title={flipLabel(ownCamera)}
                                    aria-busy={cameraSwitching}
                                    // Its own press: no drag, no menu.
                                    onTouchStart={(e) => e.stopPropagation()}
                                    onTouchMove={(e) => e.stopPropagation()}
                                    onTouchEnd={(e) => e.stopPropagation()}
                                    onMouseDown={(e) => e.stopPropagation()}
                                    onClick={(e) => { e.stopPropagation(); void flipCamera(); }}
                                >
                                    <FlipCameraIcon size={20} />
                                </button>
                            )}
                        </div>
                    )}

                    {/* Fullscreen camera view */}
                    {isCameraOn && isFullscreen && (
                        <div className="camera-fullscreen">
                            <video
                                ref={cameraPreviewRef}
                                className={selfViewMirrored(ownCamera.facing) ? 'mirrored' : undefined}
                                autoPlay
                                playsInline
                                muted
                            />
                            <div className="camera-fullscreen-controls">
                                {canFlip(ownCamera) && (
                                    <button
                                        className="fullscreen-btn"
                                        data-testid="camera-flip"
                                        // The words on it are its name (what voice control
                                        // says to press); what it does is the description.
                                        title={flipLabel(ownCamera)}
                                        aria-busy={cameraSwitching}
                                        onClick={() => { void flipCamera(); }}
                                    >
                                        <FlipCameraIcon size={18} /> Flip Camera
                                    </button>
                                )}
                                {ownCamera.cameras.length > 1 && (
                                    <button
                                        className="fullscreen-btn"
                                        data-testid="camera-choose"
                                        aria-haspopup="menu"
                                        aria-expanded={cameraMenu?.from === 'fullscreen'}
                                        onClick={(e) => openCameraMenu(e.currentTarget, e.detail === 0, 'fullscreen')}
                                    >
                                        <CameraIcon size={18} /> Cameras
                                    </button>
                                )}
                                <button
                                    ref={fullscreenExitRef}
                                    className="fullscreen-btn exit-btn"
                                    onClick={() => setIsFullscreen(false)}
                                >
                                    <FullscreenIcon size={18} /> Exit Fullscreen
                                </button>
                                {/* Not `close-btn`: that class is a round 32 px X
                                    elsewhere in the app (FriendsPanel.css,
                                    ServerSettingsModal.css), and it squeezed this
                                    button into a red circle with its words
                                    spilling out of it. */}
                                <button
                                    className="fullscreen-btn cam-off-btn"
                                    onClick={() => {
                                        setIsFullscreen(false);
                                        // Full stop path: unpublishes from the SFU and
                                        // notifies peers (used to skip both — ghost camera).
                                        void setCameraEnabled(false).catch(err =>
                                            console.error('Failed to stop camera:', err));
                                    }}
                                >
                                    <CloseIcon size={18} /> Turn Off Camera
                                </button>
                            </div>
                        </div>
                    )}
                    {/* Remote camera feeds render inside the voice-stage tiles
                        (VoiceStage) via globalCameraStreams — no floating grid. */}
                </>
            )
            }

            {error && <div className="voice-error-mini">{error}</div>}
            {micNotice && <div className="voice-error-mini">{micNotice}</div>}
            {/* Joined without a microphone on purpose: Speak is moot (and a
                stream-only account, which never has it, may not hear anyone
                either: No receive). */}
            {speakDenied && !micOffByChoice && (
                <div className="voice-error-mini">
                    {speakGrantedPending ? SPEAK_GRANTED_NOTICE : SPEAK_DENIED_NOTICE}
                </div>
            )}
            {listenOnly && !speakDenied && !micOffByChoice && (
                <div className="voice-error-mini">
                    {NO_MIC_NOTICE}
                    {/* Some WebView2 builds report a privacy-blocked mic as
                        "not found", so offer the permission help from here. */}
                    <button className="listen-only-help" onClick={() => setShowPermissionHelp(true)}>
                        Microphone help
                    </button>
                </div>
            )}

            {/* Stream Settings Modal — 2-step: pick quality → OS picker → choose audio */}
            <ScreenShareModal
                isOpen={showStreamSettings}
                launch={shareLaunch}
                // Closing never ends the dialog's start: the dialog cannot close
                // while it works (ScreenShareModal), and every way its start
                // can end ends it (shareStarts.ts).
                onClose={() => { setShowStreamSettings(false); shareStarting.end(); }}
                onCancelAfterCapture={() => {
                    // User backed out after the OS picker; drop the captured
                    // surface: this dialog's own, never a capture that replaced it.
                    shareStarting.end();
                    const start = shareStarts.takeDialog();
                    shareStarts.end(start);
                    if (ownsCapture(start, webrtcManager.getScreenShareStreamForPreview())) {
                        stopHidingCaptureBar();
                        webrtcManager.stopScreenShare();
                    }
                }}
                onCaptureScreen={async ({ resolution, fps, prefetchApps }) => {
                    // Live already (a host's share went live while this dialog
                    // was open): a second capture would stop that share's
                    // picture under it and leave its senders and announcement.
                    if (isScreenSharingRef.current) {
                        setShowStreamSettings(false);
                        return null;
                    }
                    // One start at a time: a host's may be on its way, and a
                    // second capture would stop its picture (shareStarts.ts).
                    const start = shareStarts.begin('dialog');
                    if (!start) return null;
                    // One source of truth with the step-down offer: two copies
                    // of this ladder is how "lower it" ends up capturing a size
                    // the dialog never offered.
                    const { width, height } = shareDimensions(resolution);

                    const isDesktop = isTauri();
                    
                    // Start fetching apps BEFORE waiting on the OS picker so the
                    // 0.5s scan happens while the user is looking at it, but only
                    // when the app step will certainly want the list ('pick'
                    // mode). A window share in 'auto' goes live from the window's
                    // own app and never scans at all.
                    // Assign the CHAIN synchronously, not from inside .then().
                    // Assigning in the callback meant that if the user answered
                    // the picker before the dynamic import resolved, this was
                    // still null at the await below and the app list silently
                    // became [] — app-audio matching skipped, with no error.
                    // The .catch keeps a cancelled picker (which never awaits
                    // this) from producing an unhandled rejection.
                    const appsPromise: Promise<import('../api/appAudio').CaptureApp[]> | null = isDesktop && prefetchApps
                        ? import('../api/appAudio')
                            .then(({ listCaptureApps }) => listCaptureApps())
                            .catch(err => {
                                console.error('[VoicePanel] Failed to list capture apps:', err);
                                return [];
                            })
                        : null;

                    try {
                        // Desktop captures video-only (native audio is attached later);
                        // browsers must request audio at getDisplayMedia time.
                        goLiveBegin();
                        shareStarting.begin();
                        const shareStream = await captureFor(start, () => webrtcManager.getScreenShareStream({ width, height, fps, audio: !isDesktop }));
                        goLiveMark('picker');
                        // WebView2's "… is sharing a window" bar appears a beat after
                        // the picker resolves, i.e. NOW — long before go-live. Hide it
                        // from capture, not from the announce/publish round trip (the
                        // effect on isScreenSharing keeps it hidden for the share, and
                        // every abandoned path below releases it again).
                        startHidingCaptureBar();

                        if (isDesktop) {
                            const { sharedWindowOwner, listCaptureApps } = await import('../api/appAudio');
                            const label = shareStream.getVideoTracks()[0]?.label ?? '';
                            // The shared window's own app, from the window handle in
                            // the label: exact, where title matching never worked
                            // under WebView2 (its labels carry no title).
                            const windowOwner = await sharedWindowOwner(label);
                            goLiveMark('window-owner');
                            const isScreenShare = /^(screen|monitor)/i.test(label.trim());
                            return {
                                windowOwner,
                                loadApps: () => appsPromise ?? listCaptureApps(),
                                isScreenShare,
                                hasBrowserAudio: false,
                            };
                        }
                        return {
                            windowOwner: null,
                            loadApps: async () => [],
                            isScreenShare: false,
                            hasBrowserAudio: shareStream.getAudioTracks().length > 0,
                        };
                    } catch (err) {
                        // getDisplayMedia throws when the user cancels the OS picker.
                        // The appsPromise is safely orphaned and ignored.
                        console.warn('[VoicePanel] Screen capture cancelled/failed:', err);
                        goLiveEnd('cancelled');
                        shareStarting.end();
                        shareStarts.end(start);
                        webrtcManager.stopScreenShare();
                        return null;
                    }
                }}
                onGoLive={async (audioChoice, apps) => {
                    // The start this dialog captured for, carried from
                    // onCaptureScreen: never whichever start runs NOW, which
                    // may be a host's that replaced it as stale (shareStarts.ts).
                    const start = shareStarts.takeDialog();
                    try {
                        await goLive(audioChoice, apps, start);
                    } finally {
                        shareStarts.end(start);
                    }
                }}
            />

            <StreamAudioSourcesModal
                isOpen={showStreamAudio && isScreenSharing}
                onClose={() => setShowStreamAudio(false)}
            />

            <LiveShareQualityModal
                isOpen={showLiveQuality && isScreenSharing}
                onClose={() => setShowLiveQuality(false)}
            />

            {/* Camera preview is now in camera-preview-mini above - removed duplicate */}
        </div>
        </>
    );
}

