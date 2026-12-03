import React, { useState, useEffect, useLayoutEffect, useCallback, useMemo, useRef, useSyncExternalStore, type FormEvent } from 'react';
import { noteRender } from '../api/healthLog';
import { SpeakingDiv, SpeakingLi } from './SpeakingClass';
import { pruneExpiredTyping } from './stableState';
import { noteTyping, clearTyper, dropRoom, typersIn, RunClock, RUN_TICK_MS, type TypingRow } from './typingIndicator';
import { createPortal } from 'react-dom';
import { useQueryClient } from '@tanstack/react-query';
import { wsClient, type ServerMessage } from '../api/websocket';
import { VoicePanel } from './VoicePanel';
import { OwnVoiceBanner } from './OwnVoiceBanner';
import { setChatRoot } from './chatRoot';
import { carriedFromOtherDevice, roomLeftNotice, thisDeviceShape, type OwnVoiceState } from '../api/ownVoice';
import { getVoiceUsersInRoom, globalVoiceUsers, globalCameraUsers, isUserStreaming, subscribeToStreamState, subscribeToVoiceUsers, getSelectedStreams, getStreamData, getAllStreamers, selectStream, deselectStream, clearAllStreams, upsertVoiceUser, getSelfVoiceChoice, isStreamOnlyMember } from './voiceState';
import { autoWatchPlan, browserSavesData } from '../utils/autoWatch';
import { useStreamStore } from '../stores/streamStore';
import type { VoiceUserStatus, SelfVoiceChoice } from './voiceState';
import './FileUpload.css';
import { StreamStage } from './StreamStage';
import { screenTakenOver } from './streamTakeover';
import { VoiceStage } from './VoiceStage';
import { ServerList } from './ServerList';
import { ServerCreateWizard, type WizardResult } from './ServerCreateWizard';
import { finishServerCreation } from '../api/serverTemplates';
import { consumePendingInvite } from '../api/pendingInvite';
import { setInviteOpener } from '../api/linkRouter';
import { ReportModal, type ReportTarget } from './ReportModal';
import { JoinServerModal } from './JoinServerModal';
import { InviteModal } from './InviteModal';
import { ServerSettingsModal } from './ServerSettingsModal';
import { UserProfilePopup } from './UserProfilePopup';
import { ContextMenu } from './ContextMenu';
import { useContextMenu, menuItems, imageMenuItems, formatQuote, canSaveToNotes } from './contextMenuUtils';
import { MessagePreview } from './MessagePreview';
import { messagePreviewText, splitEditableContent, joinEditedContent } from '../api/messagePreview';
import { clipsAvailable, focusClipProposal, refreshPendingClips } from '../api/clips/clipProposals';
import { hasClipRef } from '../api/clips/clipRef';
import { Toast } from './Toast';
import { MessageToasts } from './MessageToasts';
import { pushMessageToast } from './messageToastBus';
import { joinsReturnPile } from './messageToastStack';
import { hideMessage, isMessageHidden, unhideMessage } from './hiddenMessagesStore';
import {
    bumpServerUnread, clearServerUnread, hydrateServerUnread, refreshServerUnreadSoon,
} from './unreadStore';
import { addReaction, notifyReactionChanged } from '../api/reactions';
import { ForwardModal } from './ForwardModal';
import { SupportReportModal } from './SupportReportModal';
import { onPendingInviteAnnounced } from '../api/pendingInvite';
import { SaveToNoteModal } from './SaveToNoteModal';
import { currentUserIdFromToken, getToken } from '../api/auth';
import { appIsForeground, isMobile as isNativeMobile, isTauri, RC_ENABLED } from '../api/platform';
import {
    // getOrCreateDefaultServer removed - no auto-join default server
    listServers,
    createChannel,
    deleteChannel,
    createServer,
    leaveServer,
    deleteServer,
    getMessages,
    sendChannelMessageEncrypted,
    editChannelMessageEncrypted,
    decryptChannelMessages,
    decryptChannelContent,
    deleteMessage as deleteMessageApi,
    pinMessage,
    unpinMessage,
    listPinnedMessages,
    type PinnedMessage,
    getUnreadCounts,
    markChannelRead,
    toggleTaskCompletion,
    reorderChannels,
    setServerNickname,
    kickMember,
    banMember,
    moveMemberVoice,
    listChannels,
    setMemberCustomSoundsDisabled,
    fetchVoiceUsers,
    type Server,
    type Channel,
    type Message as ApiMessage,
    type ClipConsent,
    type MemberWithRoles,
    type ChannelUnreadCount,
} from '../api/servers';
import { useChannelKeyUpkeep } from './useChannelKeyUpkeep';
import {
    getDMMessages,
    listDMConversations,
    startDMConversation,
    encryptDMContent,
    decryptDMContent,
    decryptDMMessages,
    type DMConversation,
    type DMMessage,
    type SearchUserResult,
    liveDmEncState,
} from '../api/dms';
import { SecureSendError, liveEncState, type MessageEncState } from '../api/e2ee';
import { ENC_HISTORY_LOCKED } from '../api/decryptMarkers';
import { unlockHistoryWithRecoveryCode, ensureSignAttestation, type UnlockResult } from '../api/dmKeys';
import { HomeSidebar } from './HomeSidebar';
import { encryptAndUploadRef, parseEncAttachment } from '../api/attachments';
import { convertHeifForUpload, hasHeifName, isHeifType } from '../api/heif';
import { ImageMetadataError } from '../api/imageMetadata';
import { FileTooLargeError, MAX_UPLOAD_BYTES, discardUpload } from '../api/uploads';
import {
    buildOutgoingContent,
    canSendComposer,
    markFailed,
    markReady,
    markUploading,
    pendingAttachment,
    removeAttachment,
    replaceFile,
    setPreviewUrl,
    toggleSpoiler as toggleChipSpoiler,
    type PendingAttachment,
} from '../api/composerAttachments';
import { createComposerPreviews, type ComposerPreviews } from '../api/composerPreviews';
import { ComposerAttachments } from './ComposerAttachments';
import { ApiError, isNetworkError } from '../api/client';
import { decodeJwtPayload } from '../api/auth';
import { fileTransferManager, p2pTransfersEnabled } from '../api/fileTransferManager';
import { FileTransfers } from './FileTransfers';
import { prepareSink } from '../api/transferSinks';
import { MessageContent } from './MessageContent';
import { MessageErrorBoundary } from './MessageErrorBoundary';
import { messageMentionsUser } from '../utils/messageMentions';
import { FriendsPanel } from './FriendsPanel';
import { MessageReactions } from './MessageReactions';
import { UserProfileSettings } from './UserProfileSettings';
import { SettingsModal } from './SettingsModal';
import { UserContextMenu } from './UserContextMenu';
import { LinkPreview } from './LinkPreview';
import { EmojiPicker } from './EmojiPicker';
import { WelcomePopup } from './WelcomePopup';
import { EditChannelModal } from './EditChannelModal';
import { ChecklistPanel } from './ChecklistPanel';
import { ChecklistBody } from './ChecklistBody';
import { AllChecklistsView } from './AllChecklistsView';
import { StreamPip } from './StreamPip';
import { StreamPopout } from './StreamPopout';
import { StreamDocPipWindow } from './StreamDocPipWindow';
import { StreamPopoutWindows } from './StreamPopoutWindows';
import { MAX_POPOUT_WINDOWS, noteOsWindowRefused, osWindowsSupported, primeOsWindowSupport } from './streamOsWindows';
import { useStickyDesktop } from './sticky/useStickyDesktop';
import { StreamAudioHost } from './StreamAudioHost';
import { docPipSupported, popoutMode, togglePopped, type PopoutMode } from './streamDocPip';
import { logPipDiag } from '../api/pipDiag';
import { pipEngine, primePipSupport } from './streamPopout.utils';
import {
    HomeIcon, ChannelsIcon, ChatIcon, MembersIcon, TasksIcon, MonitorIcon,
    HashIcon, ChecklistIcon, FolderIcon, NoteIcon, MessageIcon, CrownIcon,
    SpeakerIcon, MicOffIcon, NoMicIcon, HeadphonesOffIcon, MoonIcon, ClipIcon,
    CameraIcon, ScreenShareIcon, LiveDotIcon,
    SmileIcon, ReplyIcon, ForwardIcon, PencilIcon, PinIcon, TrashIcon,
    PaperclipIcon, LockIcon, LockOpenIcon, BanIcon, EyeOffIcon, SendIcon,
    CloseIcon, PendingIcon, SettingsIcon, ChevronDownIcon, ChevronRightIcon,
    CheckboxIcon, CheckboxCheckedIcon, WarningIcon, RocketIcon, CardsIcon,
} from './Icons';
import { mediaE2eeExplanation } from '../api/rtc/e2eeStatus';
import { ChannelDashboard } from './ChannelDashboard';
/* StreamViewer removed - now using StreamStage */
import './Chat.css';
import { parseServerTimestampSecs } from '../utils/serverTime';
import { mergeMissing } from './chatHistory.utils';
import { resolveAfkTarget } from '../utils/afkMove';
import { canMoveVoiceMember, cutAfterRoomLeft, movedOutOfHere, opensFromNav, userMenuVoiceModeration, type SfuCut } from '../utils/voiceMove';
import { serverGoneNotice } from '../utils/serverGone';
import { useVoiceMemberDrag } from '../hooks/useVoiceMemberDrag';
import { collapseTextRows, deleteChannelQuestion, drawnAtTop, drawnUnderCollection, keptByHideMuted, keptVoiceWhenCollapsed, parentChoices, reorderedChannelIds, withoutDeletedChannel } from './sidebarChannels';
import { ALL_SERVERS, foldedCollections, toggleCollapsed, useCollapsed } from './sidebarCollapseStore';
import { VoiceRosterTip } from './VoiceRosterCard';
import { ActiveInServers } from './ActiveInServers';
import { activeServersView, useActiveInServers } from './activeServers';
import {
    useServers,
    useChannels,
    useServerMembers,
    fetchMembersWithPresence,
    keys,
    useServerModes,
} from '../hooks/queries';
import { presenceOf, usePresence, usePresenceKey, PRESENCE_LABEL } from '../api/presenceStore';
import { startActivityReporter } from '../api/activityReporter';
import { startWebPushAwayReporter } from '../api/webPushAway';
import { PresenceDot } from './PresenceDot';
import { PERM, hasPerm, isRestricted } from '../api/permissionBits';
import { notifyEmbedChanged, registerEmbedSession } from '../api/embedApi';
import {
    attachGamesSocket, dismissActivityNotice, getGamesState, onGamesServedChanged, requestJoin, setGamesRoom, startActivity, subscribeGames,
} from '../api/games/gamesStore';
import { useCallActivity } from '../api/games/callActivity';
import { gamesGate, gamesRowContradictedBy } from '../api/games/gamesGate';
import { parseGamesEnabled } from '../api/games/protocol';
import { applyGamesEnabled } from '../api/games/activities';
import { applyMediaE2eeRequired, parseMediaE2eeRequired } from '../api/serverMediaPolicy';
import { useOpenWhile } from './games/useOpenWhile';
import { GAME_NAMES } from '../api/games/gameWords';
import { ActivityPicker } from './games/ActivityPicker';
import { ActivityNotice } from './games/ActivityNotice';
import { ModeNotice, ModeSelector } from './modes/ModeSelector';
import { endedCallsWarning, modeMenuItems, noticeJoinName } from './modes/modeMenu';
import { useModeLook } from './modes/useModeLook';
import {
    adoptModeFrame, callEveryoneBack, channelInMode, channelsEndedBySwitch, parseServerModeChanged, parseServerModesEdited,
    listedNow, notificationNav, setActiveMode, shownByMode, shownWithParent, usableHome, type ServerModes,
    MODES_CHANGED_EVENT,
    pictureRoleColour,
} from '../api/serverModes';
import { useSwipe } from '../hooks/useSwipe';
import { isServerMuted, isServerQuiet } from './mutedServersStore';
import { isChannelMuted, toggleChannelMute, isHideMutedChannels } from './mutedChannelsStore';
import { playMessageSound, playMentionSound } from '../utils/audioFeedback';
import { registerPress, unregisterPress } from '../api/hotkeys';
import { loadSettings } from './settingsStore';
import { useDiscordEntry } from './useDiscordEntry';
import {
    clearAllConversationNotifications, endConversationBursts, groupChannelIdsOf, notifyNewMessage, seeConversation,
    takeAwayReadElsewhere,
} from '../api/desktopNotify';
import { startReadElsewhere } from '../api/readElsewhere';
import { chatCovered, subscribeChatCover } from './chatCover';
import {
    type ConversationReader, type OpenConversation, messageListSeenFrom, startConversationReader,
} from '../api/conversationReads';
import { channelGroupKey, channelWhere, dmGroupKey, joinGroupKey } from '../api/notifyGroups';
import { startTaskReminders } from '../api/taskReminders';
import { requestTasksTab } from '../api/tasksViewIntent';
import {
    clearMobileNotifications, consumePendingNav, deferNav, mobileAppAvailable,
    syncConversationShortcuts, reportConversationShortcutUsed, initialsIconPng,
} from '../api/mobileApp';
import { setUnreadBadge } from '../api/unreadBadge';
import { SmartAvatar } from './SmartAvatar';
import { repinOnResize, scrollToEnd } from './repinOnResize';
import { growToFit } from './growToFit';
import { isBlocked, loadBlockedUsers, useBlockedUsers } from './blockStore';
import { searchChannel, searchDM, type SearchOutcome } from '../api/searchMessages';
import { useUnsentWork } from '../api/workInFlight';
import { askConfirm, askText, leaveNotice, tellUser } from '../api/appDialogs';
import { useBackClose } from '../hooks/useBackClose';
import { pressBeganIn, trackPressStarts, useTouchMessageActions } from './touchMessageActions';

/** A file that may be a HEIC (its type or name says so, or it has no type:
 *  what Windows gives a .heic); its first bytes decide (api/heif.ts). */
const mayBeHeif = (file: File) => isHeifType(file.type) || hasHeifName(file.name) || file.type === '' || file.type === 'application/octet-stream';

// Lazy + code-split, not a static import: DevicesView pulls in the whole
// remote-control API surface (host agent bridge, grants/shares, WoL, device
// identity keys). React.lazy's factory only runs when the component actually
// renders, so gating every render site on RC_ENABLED means a lite build
// (VITE_ENABLE_RC=false) never fetches this chunk at all — not just hides it.
// Behind the FOLDED LITERAL, not the imported const: a module-scope
// React.lazy factory is an unconditional edge in Rollup's graph, which is what
// emitted a 42 kB DevicesView chunk into a lite bundle that could never load
// it. Inside `if (__RC_ENABLED__)` the whole expression — and the import edge
// with it — is dropped.
const DevicesView = __RC_ENABLED__
    ? React.lazy(() => import('./DevicesView').then(m => ({ default: m.DevicesView })))
    : (() => null);

// Púca Notes inside the desktop app (NotesDesktopView.tsx). Lazy, and only
// ever rendered under Tauri, so the web app and the phone apps never fetch
// Notes' tree or its stylesheet. Carries no remote-control code, so the Lite
// desktop build has it too.
const NotesDesktopView = React.lazy(() => import('./NotesDesktopView').then(m => ({ default: m.NotesDesktopView })));

// The in-call card table (docs/GAMES.md). Lazy: most sessions never open it,
// so its components and stylesheet stay out of the first load. The STORE is
// imported statically below — it must hear the socket from the start.
const GamesView = React.lazy(() => import('./games/GamesView').then(m => ({ default: m.GamesView })));

/**
 * The socket was not OPEN at send time. Distinct from SecureSendError so the
 * composer can say "reconnecting, try again" rather than blaming encryption —
 * the two failures need different advice.
 */
class OfflineSendError extends Error {
    constructor() { super('not connected'); this.name = 'OfflineSendError'; }
}

// Read user info from the JWT (no verification needed client-side). Uses the
// shared decoder: a plain `atob` mangles any non-ASCII name, which is why
// "Brónach" showed as "BrÃ³nach" on the profile while messages — decoded from
// the API as real UTF-8 — looked right.
function decodeJwt(token: string): { sub: number; username: string } | null {
    const decoded = decodeJwtPayload(token);
    if (!decoded) return null;
    return { sub: decoded.sub as number, username: decoded.username as string };
}

interface DisplayMessage {
    id: string;
    sender: { id: number; username: string; display_name?: string | null };
    content: string;
    timestamp: number;
    /** The server's created_at string VERBATIM (history-loaded messages).
     *  Echoed as the pagination cursor: reconstructing it from the parsed
     *  seconds float truncates Postgres microseconds to JS milliseconds, and
     *  the strict `<` cursor predicate then skips same-millisecond rows at a
     *  page boundary. */
    created_at?: string;
    edited?: boolean;
    edited_at?: string | null;
    reply_to_id?: string;
    reply_to?: { id: string; username: string; display_name?: string | null; content: string };
    // For collection view - track which channel the message is from
    channelId?: number;
    channelName?: string;
    // Task message fields
    is_task?: boolean;
    is_completed?: boolean;
    parent_message_id?: string;
    /** E2EE state of `content`. `legacy` (server sent plaintext) is flagged in
     *  the bubble so an injected cleartext message can't pose as a decrypted
     *  one (audit H-1). Undefined on optimistic bubbles = treated as secure. */
    encState?: MessageEncState;
    /** Server-stamped consent record on a clip post (docs/CLIPS.md). */
    clip_consent?: ClipConsent | null;
}

/** What the composer held when a send began: all that goes back if it does not go. */
interface UnsentMessage {
    text: string;
    chips: PendingAttachment[];
    replyTo: DisplayMessage | null;
    channelId: number | null;
    dmId: string | null;
    /** conversationVisitRef when it was sent. */
    visit: number;
    /** How to name the conversation, if the person has left it by then. */
    where: string;
    /** A DM, once it is on the socket: what its echo will carry, and when it went. */
    wire?: string;
    wentAt?: number;
}

/** What the notice says of a message that cannot go back in the box it was written in. */
function unsentNotice(reason: string, text: string, hadChips: boolean, where: string | null): string {
    const attachments = hadChips ? ' Its attachments were not sent either.' : '';
    return text.trim()
        ? `${reason}${attachments}\n\nWhat you wrote${where ? ` in ${where}` : ''}:\n${text}`
        : `${reason}${attachments}`;
}

/** What is said of a call whose channel left the list: deleted, or View taken away. */
const callGoneToast = (channelName: string) => `${channelName} is no longer available, so you left its call.`;

/** How long after a DM goes its refusal may still be on the way. */
const DM_REFUSAL_WINDOW_MS = 10_000;

/** A channel seen on another device: the unread counts are asked again this
 *  long after, once that device's own read (its history loaded, its cursor
 *  moved) has had time to reach the server. */
const READ_ELSEWHERE_SETTLE_MS = 2500;
/** Window event: a server's unread counts are stale (detail: { serverId }). */
const UNREAD_STALE_EVENT = 'pucaUnreadStale';

interface User {
    id: number;
    username: string;
    display_name?: string | null;
}

/**
 * Map decrypted API history to display rows, resolving `reply_to` previews
 * within the batch. Shared by the initial channel load and the reconnect
 * catch-up so both produce identical rows — a catch-up that built them
 * differently would show the same message two ways depending on how it arrived.
 */
function toDisplayMessages(history: ApiMessage[]): DisplayMessage[] {
    const displayMessages: DisplayMessage[] = history.map((msg: ApiMessage) => ({
        id: msg.id,
        sender: { id: msg.user_id, username: msg.username },
        content: msg.content,
        timestamp: parseServerTimestampSecs(msg.created_at),
        created_at: msg.created_at,
        reply_to_id: msg.reply_to_id,
        is_task: msg.is_task,
        is_completed: msg.is_completed,
        parent_message_id: msg.parent_message_id,
        encState: msg.encState,
        clip_consent: msg.clip_consent ?? undefined,
    }));
    const messagesById = new Map(displayMessages.map(m => [m.id, m]));
    displayMessages.forEach(msg => {
        if (msg.reply_to_id) {
            const parentMsg = messagesById.get(msg.reply_to_id);
            if (parentMsg) {
                // The WHOLE text, not a slice: the snapshot is display-only and
                // in memory already, and `.slice(0, 100)` cut an attachment ref
                // mid-key, which no ref parser can turn back into a label.
                // MessagePreview caps it at render time.
                msg.reply_to = {
                    id: parentMsg.id,
                    username: parentMsg.sender.username,
                    content: parentMsg.content,
                };
            }
        }
    });
    return displayMessages;
}

/**
 * Small inline badge shown on a message whose content was NOT end-to-end
 * encrypted — i.e. the server delivered plaintext that passed through the
 * decrypt path verbatim (encState 'legacy'). Every other message in this app is
 * E2EE, so without this affordance an injected or legacy cleartext message is
 * indistinguishable from a decrypted one (audit H-1). Rendered only for
 * 'legacy'; 'failed' already shows its own marker text, and 'secure' (the norm)
 * gets no chrome. Mirrors the `.edited-tag` placement next to MessageContent.
 */
function NotEncryptedBadge({ encState }: { encState?: MessageEncState }) {
    if (encState === 'unexpected') {
        // Plaintext that arrived AFTER this conversation was carrying sealed
        // messages: no client of ours writes that. Named, not merely flagged.
        return (
            <span
                className="not-encrypted-tag unexpected"
                title="Not encrypted — and unexpected: this conversation is end-to-end encrypted, and this message arrived after that was in place. No app of ours wrote it as plaintext; treat it as something the server inserted."
            >
                <WarningIcon />
                <span>Not encrypted — unexpected</span>
            </span>
        );
    }
    if (encState !== 'legacy') return null;
    return (
        <span
            className="not-encrypted-tag"
            title="Not encrypted — this message was sent as plaintext, not end-to-end encrypted."
        >
            <WarningIcon />
            <span>Not encrypted</span>
        </span>
    );
}

/**
 * Shown above a DM conversation when some of its messages are v4 envelopes
 * this device holds no key for — wrapped to other sessions and to the
 * account's history key, which the recovery code unlocks. The code is used
 * on this device only; nothing about it is sent anywhere (dmKeys.ts).
 */
function HistoryLockBanner({ onUnlock }: { onUnlock: (code: string) => Promise<UnlockResult> }) {
    const [open, setOpen] = useState(false);
    const [code, setCode] = useState('');
    const [busy, setBusy] = useState(false);
    const [error, setError] = useState('');
    const submit = async (e: React.FormEvent) => {
        e.preventDefault();
        if (busy || !code.trim()) return;
        setBusy(true);
        setError('');
        try {
            const r = await onUnlock(code.trim());
            if (r === 'ok') { setOpen(false); setCode(''); }
            else if (r === 'wrong-code') setError('That is not this account’s recovery code.');
            else setError('This account has no message-history key yet — generate a new recovery code in Settings → My Account first.');
        } catch (err) {
            setError(err instanceof Error ? err.message : 'Could not unlock history.');
        } finally {
            setBusy(false);
        }
    };
    return (
        <div className="history-lock-banner" role="status">
            <span className="history-lock-banner-icon" aria-hidden="true"><WarningIcon /></span>
            <div className="history-lock-banner-body">
                <span>
                    Some older messages here are locked on this device: they were sealed for your other
                    devices and for your recovery code, not for your password. Enter the 12-word code
                    to read them here — it stays on this device until you sign out.
                </span>
                {!open ? (
                    <button type="button" className="secondary-btn" onClick={() => setOpen(true)}>Enter recovery code</button>
                ) : (
                    <form className="history-lock-form" onSubmit={submit} autoComplete="off">
                        <input
                            type="password"
                            placeholder="word1 word2 word3 …"
                            value={code}
                            onChange={e => setCode(e.target.value)}
                            autoComplete="off"
                            required
                        />
                        <button type="submit" className="secondary-btn" disabled={busy || !code.trim()}>{busy ? 'Unlocking…' : 'Unlock'}</button>
                        <button type="button" className="secondary-btn" onClick={() => { setOpen(false); setCode(''); setError(''); }}>Cancel</button>
                        {error && <div className="history-lock-error">{error}</div>}
                    </form>
                )}
            </div>
        </div>
    );
}


// Helper to get member avatar URL from members list
function getMemberAvatar(members: MemberWithRoles[], userId: number): string | null {
    const member = members.find(m => m.id === userId);
    return member?.avatar_file_id || null;
}

// First usable initial from a preference-ordered list of names. Trims each
// candidate so a whitespace-only nickname can't produce a blank avatar.
function avatarInitial(...names: Array<string | null | undefined>): string {
    for (const name of names) {
        const trimmed = name?.trim();
        if (trimmed) return trimmed[0].toUpperCase();
    }
    return '?';
}

// Unified per-message hover toolbar rendered on every message row (server
// channels and DMs alike). Optional handlers control which actions appear —
// DM rows omit Reply/Edit/Pin/Delete because the DM message API has no
// reply_to_id, edit, pin or delete endpoints (only get/send). The React
// button opens a portaled, viewport-clamped quick picker (same technique as
// MessageReactions' full picker, so tall media rows can't push it off-screen)
// and calls addReaction directly: the backend's ReactionUpdate broadcast makes
// the <MessageReactions> strip under the message refresh itself.
interface MessageToolbarProps {
    messageId: string;
    /** Omitted for a clip post — its body carries the clip key (docs/CLIPS.md). */
    onForward?: () => void;
    /** Omitted where there's no composer to quote into (collection view). */
    onQuote?: () => void;
    onReply?: () => void;
    onEdit?: () => void;
    onPin?: () => void;
    /** Delete for EVERYONE (author or Manage Messages). */
    onDelete?: () => void;
    /** Delete for ME — local hide, available on any persisted message. */
    onHide?: () => void;
}

function MessageToolbar({ messageId, onQuote, onForward, onReply, onEdit, onPin, onDelete, onHide }: MessageToolbarProps) {
    // Optimistic local_ ids don't exist server-side yet: every action needing
    // the real id stays disabled until handleSend swaps in the server id.
    // Quote/Forward only need the content, so they stay live.
    const isLocal = messageId.startsWith('local_');
    // A press counts only where it began (components/touchMessageActions.ts): on Android a tap
    // that showed this bar was then hit-tested on it, and pressed Reply or Quote by itself.
    useEffect(() => trackPressStarts(document), []);
    const pressed = (act: () => void) => (e: React.MouseEvent<HTMLButtonElement>) => {
        if (!pressBeganIn(e.currentTarget.closest('.message-actions'), e.nativeEvent)) return;
        act();
    };
    const [showPicker, setShowPicker] = useState(false);
    useBackClose(() => setShowPicker(false), showPicker);
    const triggerRef = useRef<HTMLButtonElement>(null);
    const popoverRef = useRef<HTMLDivElement>(null);
    // Viewport-fixed picker position; null until measured.
    const [pos, setPos] = useState<{ top: number; left: number } | null>(null);

    // Prefer opening above the trigger, flip below when there isn't room, and
    // clamp to the viewport so the picker is always fully visible.
    const positionPicker = useCallback(() => {
        const trigger = triggerRef.current;
        const pop = popoverRef.current;
        if (!trigger || !pop) return;
        const b = trigger.getBoundingClientRect();
        const pw = pop.offsetWidth || 280;
        const ph = pop.offsetHeight || 140;
        const margin = 8;
        let top = b.top - ph - 4;
        if (top < margin) {
            const below = b.bottom + 4;
            top = below + ph <= window.innerHeight - margin
                ? below
                : Math.max(margin, window.innerHeight - ph - margin);
        }
        let left = b.left;
        if (left + pw > window.innerWidth - margin) left = window.innerWidth - pw - margin;
        if (left < margin) left = margin;
        setPos({ top, left });
    }, []);

    // Position before paint on open; keep anchored under scroll/resize. On close
    // we don't reset `pos` (that synchronous setState-in-effect is unnecessary):
    // the portal isn't rendered while closed, and on reopen positionPicker()
    // re-measures inside this layout effect before the browser paints, so a stale
    // position never shows.
    useLayoutEffect(() => {
        if (!showPicker) return;
        // Measuring the portal's rect and setting its position before paint is the
        // canonical valid use of useLayoutEffect + setState (a one-shot
        // measure-and-place, not a cascading render loop), so the rule's caveat
        // doesn't apply here.
        // eslint-disable-next-line react-hooks/set-state-in-effect
        positionPicker();
        window.addEventListener('scroll', positionPicker, true);
        window.addEventListener('resize', positionPicker);
        return () => {
            window.removeEventListener('scroll', positionPicker, true);
            window.removeEventListener('resize', positionPicker);
        };
    }, [showPicker, positionPicker]);

    // Close on outside click/tap. The picker is portaled out of this subtree,
    // so check it separately from the trigger.
    useEffect(() => {
        if (!showPicker) return;
        const handleClickOutside = (e: MouseEvent | TouchEvent) => {
            const target = e.target as Node;
            if (triggerRef.current?.contains(target)) return;
            if (popoverRef.current?.contains(target)) return;
            setShowPicker(false);
        };
        document.addEventListener('mousedown', handleClickOutside);
        document.addEventListener('touchstart', handleClickOutside);
        return () => {
            document.removeEventListener('mousedown', handleClickOutside);
            document.removeEventListener('touchstart', handleClickOutside);
        };
    }, [showPicker]);

    const handleReact = async (emoji: string) => {
        try {
            // Quick-row emojis are always standard unicode, never :custom:.
            await addReaction(messageId, emoji, false);
            // Nudge the <MessageReactions> strip to refetch. In collection view
            // no channel room is joined, so the WS ReactionUpdate echo never
            // arrives and the strip would otherwise never show the new reaction.
            notifyReactionChanged(messageId);
        } catch (err) {
            console.error('Failed to add reaction:', err);
            tellUser('Could not add that reaction. Please try again.');
        }
    };

    return (
        <div className="message-actions">
            <button
                ref={triggerRef}
                className="msg-action-btn"
                disabled={isLocal}
                onClick={pressed(() => setShowPicker(v => !v))}
                title={isLocal ? 'Sending…' : 'Add Reaction'}
            >
                <SmileIcon />
            </button>
            {onReply && (
                <button className="msg-action-btn" disabled={isLocal} onClick={pressed(onReply)} title={isLocal ? 'Sending…' : 'Reply'}>
                    <ReplyIcon />
                </button>
            )}
            {onQuote && (
                <button className="msg-action-btn" onClick={pressed(onQuote)} title="Quote">
                    <NoteIcon />
                </button>
            )}
            {onForward && (
                <button className="msg-action-btn" onClick={pressed(onForward)} title="Forward">
                    <ForwardIcon />
                </button>
            )}
            {onEdit && (
                <button className="msg-action-btn" disabled={isLocal} onClick={pressed(onEdit)} title={isLocal ? 'Sending…' : 'Edit'}>
                    <PencilIcon />
                </button>
            )}
            {onPin && (
                <button className="msg-action-btn" disabled={isLocal} onClick={pressed(onPin)} title={isLocal ? 'Sending…' : 'Pin Message'}>
                    <PinIcon />
                </button>
            )}
            {onHide && (
                <button className="msg-action-btn" disabled={isLocal} onClick={pressed(onHide)} title={isLocal ? 'Sending…' : 'Delete for me (hides it only for you)'}>
                    <EyeOffIcon />
                </button>
            )}
            {onDelete && (
                <button className="msg-action-btn delete" disabled={isLocal} onClick={pressed(onDelete)} title={isLocal ? 'Sending…' : 'Delete for everyone'}>
                    <TrashIcon />
                </button>
            )}
            {showPicker && createPortal(
                <div
                    className="toolbar-react-picker"
                    ref={popoverRef}
                    style={{
                        position: 'fixed',
                        top: pos?.top ?? -9999,
                        left: pos?.left ?? -9999,
                        zIndex: 3000,
                        visibility: pos ? 'visible' : 'hidden',
                    }}
                >
                    <EmojiPicker
                        quickMode
                        onSelect={handleReact}
                        onClose={() => setShowPicker(false)}
                    />
                </div>,
                document.body
            )}
        </div>
    );
}

interface ChatProps {
    onLogout?: () => void;
}

/**
 * A press on a button beside the message box, while a phone's soft keyboard is
 * up, keeps the box's focus. Measured on the real Android app (2026-11-29; the
 * owner's "the send button gets rid of the keyboard and then send needs pressed
 * again"): a tap's mousedown moved the focus to the button, api/keyboardUp.ts
 * took `<html data-keyboard-up>` away on that focusin at once, the bottom bar came
 * back and moved the composer up 60 px before the tap's mouseup, so the mouseup
 * and the click landed below the button (the form, a tab) and nothing happened.
 * Only while the keyboard is up: with it down nothing moves, and keeping the
 * focus would bring the keyboard back up after Back had put it away; on a desktop
 * the attribute is never set, so a mouse press is as before. mousedown, never
 * pointerdown: in WebKit (the iPhone) a prevented pointerdown cancels the click.
 */
function keepComposerFocus(e: React.MouseEvent): void {
    if (typeof document !== 'undefined' && 'keyboardUp' in document.documentElement.dataset) e.preventDefault();
}

export function Chat({ onLogout }: ChatProps) {
    noteRender('chat');
    const queryClient = useQueryClient();

    // Data Queries
    const { data: servers = [], isLoading: isServersLoading } = useServers();

    // Selection state
    const [currentServer, setCurrentServer] = useState<Server | null>(null);

    // Dependent queries
    const { data: channels = [], isFetched: channelsFetched } = useChannels(currentServer?.id || '');
    // Server modes (docs/SERVER_MODES.md). The server row says which mode is on:
    // it is pushed live, and its absence means a backend that predates modes.
    const modesSupported = currentServer?.active_mode_id !== undefined;
    const activeModeId = currentServer?.active_mode_id ?? null;
    const { data: modesData } = useServerModes(currentServer?.id || '', modesSupported);
    const activeMode = modesData?.modes.find(m => m.id === activeModeId) ?? null;
    // What the mode that is on lists. Only for lists of places to go: `channels`
    // stays whole, so a #mention or a notification can still open a hidden one.
    const modeShownChannels = useMemo(
        () => channels.filter(c => shownWithParent(c, channels, activeModeId)),
        [channels, activeModeId],
    );
    const { data: allMembers = [] } = useServerMembers(currentServer?.id || '');
    // Always-fresh view of the member list for WS handlers. The ChatMessage
    // handler lives in an effect keyed on the channel/server ids, so its
    // closure kept whatever `allMembers` was when the channel opened — on app
    // start that's [] (the members query resolves after the channel list), and
    // the @mention ping then never fired in the landing channel: the handler
    // couldn't see your nickname even while the render path highlighted it.
    const allMembersRef = useRef(allMembers);
    allMembersRef.current = allMembers;

    // Who the current user has blocked — drives message collapsing and
    // notification suppression. Loaded once after login; the block/unblock
    // call sites keep it current from then on.
    const blockedUserIds = useBlockedUsers();
    useEffect(() => { void loadBlockedUsers(); }, []);
    /** Blocked members' usernames. `reply_to` carries a username but no id, so
     *  a reply preview can only be matched by name — without this, a blocked
     *  user's text was quoted verbatim inside someone else's reply, defeating
     *  the collapse of their own message. */
    const blockedUsernames = useMemo(
        () => new Set(allMembers.filter(m => blockedUserIds.has(m.id)).map(m => m.username)),
        [allMembers, blockedUserIds]
    );

    // Task attribution: member id → display name, same fallback chain as the
    // voice stage / typing indicators. Departed members resolve to undefined
    // (TaskTree degrades to "user #<id>").
    const memberNames = new Map(allMembers.map(m => [m.id, m.display_name || m.server_nickname || m.username]));
    const resolveMemberName = (id: number) => memberNames.get(id);

    const [currentChannel, setCurrentChannel] = useState<Channel | null>(null);
    const [currentCollection, setCurrentCollection] = useState<Channel | null>(null); // For collection unified view
    const [messages, setMessages] = useState<DisplayMessage[]>([]);
    const [loadingOlder, setLoadingOlder] = useState(false);
    const [showPins, setShowPins] = useState(false);
    const [pinnedMessages, setPinnedMessages] = useState<PinnedMessage[]>([]);
    /** Goes up on each press of the pin button, each switch of conversation and each
     *  view taking the channel's place: a pins answer from before is for nobody. */
    const pinsRequestRef = useRef(0);
    // allMembers state replaced by hook
    const [input, setInput] = useState('');
    // Composer autocomplete (@members / #channels) — token being typed before the cursor.
    const [autocomplete, setAutocomplete] = useState<{ type: 'user' | 'channel'; query: string; start: number; index: number } | null>(null);
    const [isTaskMode, setIsTaskMode] = useState(false); // Toggle for creating task messages
    const [isLoading, setIsLoading] = useState(true);

    // --- Sticky auto-scroll (the familiar chat-app pattern) ---------------
    // Stay pinned to the newest message, but NEVER yank the viewport while the
    // user is reading further up. Refs (not state) because WS-driven effects
    // read these without wanting a re-render per scroll tick.
    const messagesContainerRef = useRef<HTMLDivElement>(null);
    // On a touchscreen a message's action bar opens with a tap on it, not with :hover
    // (components/touchMessageActions.ts).
    const touchActions = useTouchMessageActions(messagesContainerRef);
    const atBottomRef = useRef(true);
    const lastTailIdRef = useRef<string>('');
    const lastLenRef = useRef(0);
    // Restores the reading position after older messages are prepended.
    const pendingRestoreRef = useRef<number | null>(null);
    // Armed on every conversation switch; the tail effect's first non-empty
    // render consumes it by scrolling to the latest message.
    const needsAnchorRef = useRef(true);
    // Live view of the open channel id, for async handlers (loadOlderMessages)
    // that must notice a switch happening across their awaits.
    const currentChannelIdRef = useRef<number | null>(null);
    const currentDmIdRef = useRef<string | null>(null);
    /** The open conversation as its notification key names it (set with the two
     *  above, on every switch): what a read mark here is for. */
    const openConversationRef = useRef<OpenConversation | null>(null);
    /** A DM whose history arrived before its switch was drawn (its key): read
     *  once it is the open conversation, by the layout effect that sets
     *  openConversationRef, never as whatever was open before it. */
    const dmReadOnOpenRef = useRef<string | null>(null);
    /** When this device has read the open conversation (api/conversationReads.ts):
     *  the one rule its read mark, its badge and what the account's other devices
     *  are told all follow. Started with the session (below). */
    const readerRef = useRef<ConversationReader | null>(null);
    /** Goes up each time the conversation on screen changes, which replaces the
     *  message list and any bubble in it. */
    const conversationVisitRef = useRef(0);
    /** Channel sends nothing has confirmed yet, by their bubble's id: not the answer
     *  to the request, not the socket's echo. */
    const unconfirmedSendsRef = useRef(new Set<string>());
    /** What each DM with no answer yet held, by its bubble's id, and it outlives the
     *  bubble: a switch of conversation replaces the list, and the answer still comes.
     *  A DM's only refusal is a frame that names no message (the Error handler). Its
     *  echo is the only word that it landed (handleDirectMessage). */
    const unsentDmsRef = useRef(new Map<string, UnsentMessage>());
    const [showJumpLatest, setShowJumpLatest] = useState(false);
    const [missedCount, setMissedCount] = useState(0);
    const AT_BOTTOM_SLOP = 120; // px of slack that still counts as "at the bottom"
    // Mirror of showingMessageList for the scroll handler: the .messages-container
    // scroller is SHARED with the voice/stream/checklist/dashboard views, and a
    // scroll there must not rewrite the message list's at-bottom state. A ref,
    // because the handler is a one-shot useCallback and showingMessageList is
    // computed further down the component.
    const showingMessageListRef = useRef(true);
    // A programmatic scroll to the newest message, from its start until it has
    // got there (repinOnResize.ts, scrollToEnd). A smooth scroll fires
    // intermediate scroll events that would read as "the user scrolled up",
    // flipping atBottomRef back off and re-showing the pill mid-animation, so
    // they are swallowed while it lasts; and while it lasts a change of the
    // list's box takes it to the end (the effect with repinOnResize below).
    // It lasts until the list is AT its end, not within AT_BOTTOM_SLOP: let go
    // there, Jump to latest stopped 31 px short when the typing indicator came
    // up in its last stretch; or until a step goes back UP, which is the
    // reader's (a scrollbar drag, a key: the wheel and a finger cancel it
    // below). Safety valve: if the scroll stops short (or scrollTo produced no
    // event because we were already at the bottom), it stops swallowing
    // scrolls a beat after its last step, not its start (a long smooth scroll
    // takes Chromium 1.5 s), and RECONCILES the state with where the viewport
    // actually is, because the events that would have corrected it were
    // swallowed.
    const [pinning] = useState(() => scrollToEnd(800, () => {
        const c = messagesContainerRef.current;
        if (!c || !showingMessageListRef.current) return;
        const atBottom = c.scrollHeight - c.scrollTop - c.clientHeight <= AT_BOTTOM_SLOP;
        if (atBottom !== atBottomRef.current) {
            atBottomRef.current = atBottom;
            if (atBottom) { setShowJumpLatest(false); setMissedCount(0); }
            else setShowJumpLatest(true);
        }
    }));

    const scrollToLatest = useCallback((behavior: ScrollBehavior = 'auto') => {
        const el = messagesContainerRef.current;
        if (!el) return;
        pinning.start(el);
        el.scrollTo({ top: el.scrollHeight, behavior });
        atBottomRef.current = true;
        setShowJumpLatest(false);
        setMissedCount(0);
    }, [pinning]);

    // Explicit user input during a pinning animation means the user took the
    // wheel back: stop swallowing scroll events immediately, or their scroll
    // up would be discarded and the next message would yank them down.
    const cancelPinning = pinning.cancel;

    const handleMessagesScroll = useCallback(() => {
        const el = messagesContainerRef.current;
        if (!el) return;
        // A checklist/voice/stream/dashboard view scrolling the shared
        // container must not poison the message list's state (every READER of
        // atBottomRef already gates on showingMessageList; this makes the
        // writer agree with them).
        if (!showingMessageListRef.current) return;
        // Intermediate events of our own scroll animation. Only the arrival at
        // the end is meaningful (it lets go); ignore the rest.
        if (pinning.ownScroll(el)) return;
        const atBottom = el.scrollHeight - el.scrollTop - el.clientHeight <= AT_BOTTOM_SLOP;
        // Only act on a TRANSITION — setState on every wheel tick would
        // re-render this whole component and visibly stutter the list.
        if (atBottom === atBottomRef.current) return;
        atBottomRef.current = atBottom;
        if (atBottom) {
            setShowJumpLatest(false);
            setMissedCount(0);
            // Scrolled down to what arrived while they read further up: read
            // now, if that was somebody (api/conversationReads.ts).
            readerRef.current?.retry();
        } else setShowJumpLatest(true);
    }, [pinning]);

    // Get current user from JWT
    const token = getToken();
    const currentUser = token ? decodeJwt(token) : null;
    const currentUserId = currentUser?.sub ?? 0;

    // Idle/away presence (src/presence.rs). Every status this view draws —
    // the member list and its Online/Offline split, your own profile bar,
    // the profile popup — reads the presence store. This view re-renders only
    // when one of the CURRENT server's members changes (usePresenceKey), not
    // for every status change of everyone. Above every early return.
    usePresenceKey(allMembers);
    const ownPresence = usePresence(currentUserId, true);
    // Tell the server whether the person at THIS device is active. It sends
    // nothing until this socket's server confirms the capability, so an older
    // server never sees a frame it would answer with an Error.
    useEffect(() => {
        if (!currentUserId) return;
        return startActivityReporter({ userId: currentUserId });
    }, [currentUserId]);
    // Web Push: tell the server when this page, on a phone gone to the
    // background, cannot notify by itself, so it pushes instead. The same
    // handshake: nothing is sent until this socket's server confirms it.
    useEffect(() => {
        if (!currentUserId) return;
        return startWebPushAwayReporter();
    }, [currentUserId]);
    // Read on another device (api/readElsewhere.ts): another device of this
    // account marked a conversation read (by the rule this one's reader
    // follows, api/conversationReads.ts), so this one's notification for it
    // goes, and the unread counts are asked again once that device's own read
    // mark has reached the server.
    const unreadSettleRef = useRef<ReturnType<typeof setTimeout> | null>(null);
    const currentServerIdForReadsRef = useRef<string | null>(null);
    useEffect(() => { currentServerIdForReadsRef.current = currentServer?.id ?? null; }, [currentServer?.id]);
    useEffect(() => {
        if (!currentUserId) return;
        const stop = startReadElsewhere(wsClient, (read) => {
            void takeAwayReadElsewhere(read);
            if (read.kind !== 'channels') return; // DMs keep no unread count
            if (read.wholeServer) {
                // Marked read there, after the write: zero it as this device's
                // own Mark as Read does.
                clearServerUnread(read.serverId);
                if (read.serverId === currentServerIdForReadsRef.current) setUnreadCounts(new Map());
                return;
            }
            // Read there: its read cursor moved with it, a request that may
            // land after this frame, so the counts are asked a moment later.
            if (unreadSettleRef.current !== null) clearTimeout(unreadSettleRef.current);
            unreadSettleRef.current = setTimeout(() => {
                unreadSettleRef.current = null;
                refreshServerUnreadSoon();
                window.dispatchEvent(new CustomEvent(UNREAD_STALE_EVENT, { detail: { serverId: read.serverId } }));
            }, READ_ELSEWHERE_SETTLE_MS);
        });
        return () => {
            stop();
            if (unreadSettleRef.current !== null) clearTimeout(unreadSettleRef.current);
            unreadSettleRef.current = null;
        };
    }, [currentUserId]);

    // May this user create invites on the CURRENT server? Server carries no
    // resolved bits, but every channel's my_permissions is resolved from the
    // server-level set, so CREATE_INVITE shows up there. Three-valued:
    // undefined = cannot tell (channels not loaded, or a backend that sends
    // no my_permissions) and the menu item stays — the server is the
    // authority either way; the client only stops OFFERING what it knows
    // will 403.
    const canCreateInvite: boolean | undefined = (() => {
        if (!currentServer) return undefined;
        if (currentServer.owner_id === currentUserId) return true;
        if (!channelsFetched || channels.length === 0) return undefined;
        if (channels.every(c => c.my_permissions == null)) return undefined;
        return channels.some(c => hasPerm(c.my_permissions, PERM.CREATE_INVITE));
    })();


    const [initError] = useState<string | null>(null);

    // Channel creation modal state
    const [showCreateModal, setShowCreateModal] = useState(false);
    const [newChannelName, setNewChannelName] = useState('');
    const [newChannelType, setNewChannelType] = useState<0 | 1 | 2>(0); // 0 = Text, 1 = Voice, 2 = Collection
    const [newChannelHasChecklist, setNewChannelHasChecklist] = useState(false); // text channel rendered as a checklist
    const [newChannelParentId, setNewChannelParentId] = useState<number | null>(null);


    // Server wizard state
    const [showServerModal, setShowServerModal] = useState(false);
    const [showJoinModal, setShowJoinModal] = useState(false);
    // A code that arrived on an invite link (/invite/:code → InviteLanding),
    // possibly across a sign-in or registration. Consumed once, here.
    const [pendingInviteCode, setPendingInviteCode] = useState<string | null>(null);
    // Report-to-moderators dialog (message or member); null = closed.
    const [reportTarget, setReportTarget] = useState<ReportTarget | null>(null);
    const [showInviteModal, setShowInviteModal] = useState(false);
    const [showSettingsModal, setShowSettingsModal] = useState(false);
    // Devices is a first-class view (the FriendsPanel pattern), not a modal.
    const [showDevicesView, setShowDevicesView] = useState(false);
    // Púca Notes, desktop only: the same slot beside the rail. Once opened it
    // stays mounted (`notesOpened`) and leaving it only hides it — see
    // NotesDesktopView.tsx for what unmounting would cost.
    const [showNotesView, setShowNotesView] = useState(false);
    const [notesOpened, setNotesOpened] = useState(false);
    // Sticky notes (docs/STICKY_NOTES.md) are drawn from inside Notes, so
    // Notes is mounted — hidden — as soon as there are any to bring back or
    // a new one is asked for, before the rail's button is ever pressed.
    const notesForStickies = useStickyDesktop();

    // User profile popup state
    const [selectedMember, setSelectedMember] = useState<MemberWithRoles | null>(null);
    const [popupPosition, setPopupPosition] = useState<{ x: number; y: number }>({ x: 0, y: 0 });

    // Voice channel state
    // `movedWith`: the member's own mute/deafen to arrive with (VoicePanel's
    // arrivalChoice), set when the call CONTINUES somewhere else: a
    // moderator's move, the member switching channel mid-call, or Move here
    // (the call as the other device left it). A fresh join carries none: it
    // starts unmuted, as a join always has.
    const [currentVoiceChannel, setCurrentVoiceChannel] = useState<(Channel & { movedWith?: SelfVoiceChoice }) | null>(null);
    // Mirror for handlers that must read it SYNCHRONOUSLY, before an await can
    // let something else change it. See handleVoiceMoved.
    const currentVoiceChannelRef = useRef<Channel | null>(null);
    // Servers this device has pressed Leave or Disband on and has no answer for yet, and
    // whether the server's RemovedFromServer came first. See handleRemovedFromServer.
    const ownDeparturesRef = useRef(new Map<string, boolean>());
    // Where the server last cut this device's LiveKit session. See handleVoiceMoved.
    const sfuCutRef = useRef<SfuCut | null>(null);
    // The mode a ServerModeChanged just ended, for the RoomLeft that follows it.
    const endedModeNameRef = useRef<string | null>(null);
    useEffect(() => { currentVoiceChannelRef.current = currentVoiceChannel; }, [currentVoiceChannel]);

    // Members of the server the VOICE CHANNEL belongs to — which is not always
    // the server on screen, because voice deliberately persists while you
    // browse elsewhere. Custom join/leave sounds must be resolved from THIS
    // roster: `custom_sounds_disabled` is per (server, member) and the server
    // nulls the sound ids of a silenced member, so reading the ids off another
    // shared server's roster would play a clip that this server's moderators
    // had muted. Same query key as useServerMembers when the ids match, so
    // viewing the voice server costs no extra request.
    const { data: voiceServerMembers = [] } = useServerMembers(currentVoiceChannel?.server_id || '');
    /** Sound ids keyed by user id, empty until the right roster is in hand —
     *  absent entries degrade to the default chime, which is the safe way to
     *  be wrong. */
    const voiceMemberSounds = useMemo(
        () => new Map(voiceServerMembers.map(m => [m.id, {
            join: m.join_sound_file_id ?? null,
            leave: m.leave_sound_file_id ?? null,
        }])),
        [voiceServerMembers]
    );

    // DM state
    const [dmConversations, setDmConversations] = useState<DMConversation[]>([]);
    /** True once the DM list has genuinely loaded — gates the launcher
     *  shortcuts sync, which would otherwise wipe persisted shortcuts with
     *  the initial [] on every launch (permanently, if the fetch fails). */
    const [dmsLoaded, setDmsLoaded] = useState(false);
    // Search box in the home/DM sidebar ("Find or start a conversation").
    const [homeSearchQuery, setHomeSearchQuery] = useState('');

    // "Edit Server Profile" (per-server nickname) — opened from the server
    // rail's context menu. window.prompt is unreliable in WebView2, so this is
    // a real (tiny) modal.
    const [nickEditServer, setNickEditServer] = useState<Server | null>(null);
    const [nickEditValue, setNickEditValue] = useState('');
    const [nickSaving, setNickSaving] = useState(false);
    // Fetching the existing nickname for a server that isn't the current one.
    // Saving is blocked while true — a blank field the user hasn't seen yet
    // must never be written back as "clear my nickname".
    const [nickLoading, setNickLoading] = useState(false);
    // Which server the in-flight nickname fetch is for: a stale response must
    // not populate a dialog that has since been reopened for another server.
    const nickFetchServerRef = useRef<string | null>(null);

    // Re-render when per-server "hide muted channels" (or a channel mute)
    // changes — the channel list filters read the stores at render time.
    const [, setChannelVisRev] = useState(0);
    useEffect(() => {
        const bump = () => setChannelVisRev(r => r + 1);
        window.addEventListener('hideMutedChanged', bump);
        window.addEventListener('channelMuteChanged', bump);
        return () => {
            window.removeEventListener('hideMutedChanged', bump);
            window.removeEventListener('channelMuteChanged', bump);
        };
    }, []);

    // App shortcuts (Keybinds tab): open settings, focus message search.
    // Bindings are read per keypress, so a rebind applies live.
    useEffect(() => {
        registerPress('app.openSettings', () => loadSettings().openSettingsBinding,
            () => setShowSettings(true));
        registerPress('app.search', () => loadSettings().searchBinding, () => {
            const el = document.querySelector<HTMLInputElement>('.search-bar input');
            el?.focus();
            el?.select();
        });
        return () => {
            unregisterPress('app.openSettings');
            unregisterPress('app.search');
        };
    }, []);
    const [currentDM, setCurrentDM] = useState<DMConversation | null>(null);
    // Conversation id of the most recent DM-history fetch (staleness guard).
    const openDMFetchRef = useRef<string | null>(null);
    // Which top-level Friends-panel view is showing — the rail's Tasks (notes)
    // button opens 'tasks', the DM home button opens 'online'.
    const [friendsTab, setFriendsTab] = useState<'online' | 'tasks'>('online');
    const [dmMessages, setDmMessages] = useState<DMMessage[]>([]);

    // SEND_MESSAGES gate for the open channel. hasPerm's undefined fallback
    // keeps old backends (no my_permissions yet) fully permissive; DMs have no
    // channel bits and are never blocked here.
    const canSendHere = currentDM != null || currentChannel == null ||
        hasPerm(currentChannel.my_permissions, PERM.SEND_MESSAGES);

    // Trigger to force re-render when voice users change
    const [_voiceRefreshTrigger, setVoiceRefreshTrigger] = useState(0);
    const triggerVoiceRefresh = () => setVoiceRefreshTrigger(prev => prev + 1);

    // Pending composer attachments — chips above the input, markdown built
    // only at send time (api/composerAttachments). This replaced both the
    // raw-markdown-in-the-textarea flow and the paste-preview modal.
    const [pendingAttachments, setPendingAttachments] = useState<PendingAttachment[]>([]);
    /** Mirror for side-effectful handlers (revoke/discard), so no setState
     *  updater carries side effects (StrictMode double-invokes them). */
    const pendingAttachmentsRef = useRef<PendingAttachment[]>([]);
    useEffect(() => { pendingAttachmentsRef.current = pendingAttachments; }, [pendingAttachments]);
    // A message written but not sent lives only here, in React state, so a
    // restart drops it: a PC updating itself waits while the composer holds
    // one (workInFlight.ts, HostAutoUpdate).
    useUnsentWork('chat-composer', input.trim().length > 0 || pendingAttachments.length > 0);
    /** The original File per chip, kept for retry. A ref: files aren't render data. */
    const pendingFilesRef = useRef(new Map<string, File>());
    /** The chips' thumbnails, hosted off the page and let go of with the chip,
     *  so a pasted picture does not stay on disk after it is sent
     *  (api/composerPreviews.ts). Made once, on first use. */
    const previewsRef = useRef<ComposerPreviews | null>(null);
    const chipPreviews = useCallback((): ComposerPreviews => {
        previewsRef.current ??= createComposerPreviews((localId, url) => setPendingAttachments(prev => setPreviewUrl(prev, localId, url)));
        return previewsRef.current;
    }, []);
    /** Chips abandoned WHILE their upload was still in flight (X mid-spinner,
     *  conversation switch, unmount). The upload cannot be cancelled — when it
     *  lands, its .then consults this set and discards the ciphertext instead
     *  of marking a chip that no longer exists. Without this, every cancelled
     *  in-progress attachment leaked its quota forever: the href (the only
     *  copy of the file id) was dropped in a no-op markReady. A ref (not the
     *  state mirror): it must be readable after unmount, when no effect runs. */
    const abandonedUploadsRef = useRef(new Set<string>());

    /**
     * One failure message for every way a file can be sent — picker,
     * drag-and-drop, paste. Shown on the failed chip (tooltip + retry), not an
     * alert. A rejected size is worth stating exactly, since the fix is
     * entirely in the user's hands.
     */
    const describeUploadFailure = useCallback((err: unknown, file: File): string => {
        console.error('Failed to upload file:', file.name, err);
        return err instanceof FileTooLargeError || err instanceof ImageMetadataError
            ? err.message
            // 507 is the storage quota, and it is PERMANENT until the user frees
            // space — "Please try again" invited an infinite retry that could
            // never succeed. Say what is actually wrong and what fixes it.
            : err instanceof ApiError && err.status === 507
                ? `Your upload storage is full, so "${file.name}" couldn't be sent. Delete some older attachments, emojis or images to free space.`
                // 403 is the channel's Attach Files permission: say so, in the
                // server's words. Retry stays — a role change makes it work.
                : err instanceof ApiError && err.status === 403
                    ? `"${file.name}" wasn't sent: ${err.message}`
                    : `Couldn't upload "${file.name}". Please try again.`;
    }, []);

    /** Shared tail of enqueue/retry: mark ready — unless the chip was
     *  abandoned while the upload flew, in which case the freshly stored
     *  ciphertext is discarded on arrival (see abandonedUploadsRef). */
    const settleUpload = useCallback((localId: string, file: File) => {
        // Name the channel so the server can honour ATTACH_FILES at the upload
        // door; a DM (no current channel) is not gated.
        void encryptAndUploadRef(file, { channelId: currentChannelIdRef.current ?? undefined })
            .then(ref => {
                if (abandonedUploadsRef.current.delete(localId)) {
                    const fileId = parseEncAttachment(ref.href)?.id;
                    if (fileId) discardUpload(fileId);
                    return;
                }
                setPendingAttachments(prev => markReady(prev, localId, ref.href));
            })
            .catch((err: unknown) => {
                if (abandonedUploadsRef.current.delete(localId)) return; // nothing stored, nothing shown
                setPendingAttachments(prev => markFailed(prev, localId, describeUploadFailure(err, file)));
            });
    }, [describeUploadFailure]);

    /** Every insertion path (picker, drop, paste) funnels here: chip first,
     *  E2EE upload in the background, ready/failed reflected on the chip.
     *  Only image/* gets a thumbnail object URL — the chip renders it in an
     *  <img>, and a video blob in an <img> paints an empty square (worse than
     *  the file icon it would otherwise get).
     *
     *  A photo that may be a HEIC (a phone camera's; api/heif.ts) is made a
     *  JPEG first, so every reader's app can show it: its chip waits (no
     *  thumbnail: no engine but WebKit could draw one) until the JPEG is
     *  ready, then shows the JPEG's thumbnail and name and uploads that. One
     *  it cannot convert goes as a HEIC with its metadata removed, or, when
     *  even that cannot be done, fails its chip saying why (HeifNotSendableError):
     *  never silently with the sender's location in it. */
    const prepareAndSettle = useCallback((localId: string, file: File) => {
        if (!mayBeHeif(file)) {
            settleUpload(localId, file);
            return;
        }
        void convertHeifForUpload(file).then((sent) => {
            // Removed while it was converted: nothing was uploaded, so
            // nothing is waiting to be discarded either.
            if (!pendingFilesRef.current.has(localId)) {
                abandonedUploadsRef.current.delete(localId);
                return;
            }
            if (sent !== file) {
                pendingFilesRef.current.set(localId, sent);
                setPendingAttachments(prev => replaceFile(prev, localId, sent, null));
                if (sent.type.startsWith('image/') && !isHeifType(sent.type)) chipPreviews().show(localId, sent);
                else chipPreviews().drop(localId);
            }
            settleUpload(localId, sent);
        }, (err: unknown) => {
            if (abandonedUploadsRef.current.delete(localId) || !pendingFilesRef.current.has(localId)) return;
            setPendingAttachments(prev => markFailed(prev, localId, err instanceof Error ? err.message : `Couldn't send "${file.name}".`));
        });
    }, [settleUpload, chipPreviews]);

    const enqueueUpload = useCallback((file: File, opts?: { spoiler?: boolean }) => {
        const chip = pendingAttachment(file, null, opts?.spoiler ?? false);
        pendingFilesRef.current.set(chip.localId, file);
        setPendingAttachments(prev => [...prev, chip]);
        if (!mayBeHeif(file) && file.type.startsWith('image/')) chipPreviews().show(chip.localId, file);
        prepareAndSettle(chip.localId, file);
    }, [prepareAndSettle, chipPreviews]);

    const retryUpload = useCallback((localId: string) => {
        const file = pendingFilesRef.current.get(localId);
        if (!file) return;
        setPendingAttachments(prev => markUploading(prev, localId));
        // Through the conversion again: a HEIC refused the first time is
        // still the original here.
        prepareAndSettle(localId, file);
    }, [prepareAndSettle]);

    const removePendingAttachment = useCallback((localId: string) => {
        const chip = pendingAttachmentsRef.current.find(a => a.localId === localId);
        // A ready chip's ciphertext already sits on the server against the
        // quota — removing the chip means it will never be referenced. One
        // still UPLOADING has no href yet; flag it so settleUpload discards
        // the ciphertext the moment the upload lands.
        if (chip?.status === 'uploading') abandonedUploadsRef.current.add(localId);
        const fileId = chip?.href && !chip.mayBeSent ? parseEncAttachment(chip.href)?.id : null;
        if (fileId) discardUpload(fileId);
        pendingFilesRef.current.delete(localId);
        chipPreviews().drop(localId);
        setPendingAttachments(prev => removeAttachment(prev, localId));
    }, [chipPreviews]);

    /** Drop every chip. `discardUploads` distinguishes "the message took
     *  them" (false — they are referenced now) from "abandoned" (true —
     *  reclaim the quota, including uploads still in flight via
     *  abandonedUploadsRef). */
    const clearComposerAttachments = useCallback((opts: { discardUploads: boolean }) => {
        for (const chip of pendingAttachmentsRef.current) {
            if (opts.discardUploads) {
                if (chip.status === 'uploading') abandonedUploadsRef.current.add(chip.localId);
                if (chip.href && !chip.mayBeSent) {
                    const fileId = parseEncAttachment(chip.href)?.id;
                    if (fileId) discardUpload(fileId);
                }
            }
        }
        pendingFilesRef.current.clear();
        chipPreviews().dropAll();
        setPendingAttachments([]);
    }, [chipPreviews]);

    /** The send-time clear: the message took the READY chips; FAILED chips
     *  stay in the strip with their warning and Retry — clearing them too
     *  silently dropped a file the user attached ("here you go" went out
     *  without it, and the retry affordance vanished with it). */
    const takeSentAttachments = useCallback(() => {
        for (const chip of pendingAttachmentsRef.current) {
            if (chip.status !== 'failed') {
                pendingFilesRef.current.delete(chip.localId);
                chipPreviews().drop(chip.localId);
            }
        }
        setPendingAttachments(prev => prev.filter(a => a.status === 'failed'));
    }, [chipPreviews]);

    // Abandoned on unmount (logout/navigation): reclaim like any abandonment.
    useEffect(() => () => clearComposerAttachments({ discardUploads: true }), [clearComposerAttachments]);

    // Advanced editor mode (Enter doesn't send)

    // Context menu for text formatting
    const [formatMenu, setFormatMenu] = useState<{ x: number; y: number } | null>(null);
    // Android's BACK closes what is open here first (hooks/useBackClose.ts).
    useBackClose(() => setShowCreateModal(false), showCreateModal);
    useBackClose(() => setNickEditServer(null), nickEditServer !== null);
    // Pins are drawn only in a channel's header. What covers the channel closes them
    // (pinsCovers, below), and so does a switch of conversation.
    useBackClose(() => setShowPins(false), showPins && !currentDM && currentChannel !== null);
    useBackClose(() => setFormatMenu(null), formatMenu !== null);
    const inputRef = useRef<HTMLInputElement | HTMLTextAreaElement>(null);

    // Friends panel
    const [showFriendsPanel, setShowFriendsPanel] = useState(false);

    // Welcome popup for new users
    const [showWelcomePopup, setShowWelcomePopup] = useState(false);

    // User profile settings (quick profile edit)
    const [showUserSettings, setShowUserSettings] = useState(false);

    // Full settings modal
    const [showSettings, setShowSettings] = useState(false);
    // "Send diagnostics" (api/supportReport.ts). Opened by an event so the
    // voice panel's menu and the Settings button need no prop threading.
    const [showSupportReport, setShowSupportReport] = useState(false);
    useEffect(() => {
        const open = () => setShowSupportReport(true);
        window.addEventListener('sovereign:send-diagnostics', open);
        return () => window.removeEventListener('sovereign:send-diagnostics', open);
    }, []);

    // A `puca://` invite link that woke the desktop app while Chat is up
    // (api/deepLink.ts): the same join flow as an invite link that arrived
    // before sign-in (the mount effect below), code filled in and looked up.
    // Never a join: the person still presses Join Server.
    useEffect(() => onPendingInviteAnnounced(() => {
        const code = consumePendingInvite();
        if (!code) return;
        setPendingInviteCode(code);
        setShowJoinModal(true);
        setShowWelcomePopup(false);
    }), []);

    // Emoji settings
    const [draggingChannelId, setDraggingChannelId] = useState<number | null>(null);
    const [editingChannel, setEditingChannel] = useState<Channel | null>(null);
    const [showChecklist, setShowChecklist] = useState(false);
    // Server-wide "All checklists" board (aggregates every checklist channel).
    const [showAllChecklists, setShowAllChecklists] = useState(false);

    // Emoji picker in chat input
    const [showEmojiPicker, setShowEmojiPicker] = useState(false);

    // View mode: 'chat' shows messages, 'stream' shows StreamStage,
    // 'voice' shows the VoiceStage (participant tiles for the connected room),
    // 'table' the call's card table (GamesView, docs/GAMES.md) — like
    // VoiceStage, presentation only: entering or leaving it never touches the call.
    const [viewMode, setViewMode] = useState<'chat' | 'stream' | 'voice' | 'table'>('chat');

    /** Is the shared `.messages-container` scroller currently showing the
     *  MESSAGE LIST? It's also the scroller for StreamStage, VoiceStage,
     *  ChannelDashboard, ChecklistBody and AllChecklistsView — none of which
     *  want message auto-scroll or a "jump to latest" pill. Mirrors the render
     *  branches below. */
    const showingMessageList = viewMode === 'chat'
        && !showAllChecklists
        && currentChannel?.channel_type !== 2
        && !currentChannel?.has_checklist;
    // Keep the scroll handler's mirror in sync BEFORE the browser can deliver
    // a scroll event for the newly shown view.
    useLayoutEffect(() => {
        showingMessageListRef.current = showingMessageList;
    }, [showingMessageList]);

    /** The composer (and its attachment chips) exists only in a plain
     *  conversation — not a collection, a checklist channel or the
     *  All-checklists board. */
    const composerShown = !currentCollection && !showAllChecklists && !currentChannel?.has_checklist;
    /** A dropped file is encrypted and uploaded at once, so the chat may only
     *  take one where the composer could SEND it: an open conversation, the
     *  composer shown, SEND_MESSAGES granted. Anywhere else the drop is left
     *  unclaimed, and api/fileDropGuard refuses it. */
    const acceptsFileDrop = composerShown && canSendHere && (currentChannel != null || currentDM != null);

    // PiP (Picture-in-Picture) mode: shows chat with stream overlay
    const [showPip, setShowPip] = useState(false);
    // An AUTO-watch (Open streams automatically, below; off unless the viewer
    // chose it) started while the chat view was up: the stream-state effect
    // opens the picture-in-picture for it instead of switching the screen to
    // the stream view. One-shot.
    const autoWatchPipRef = useRef(false);
    // OS-level picture-in-picture: which stream (if any) is popped out into
    // the system PiP window (StreamPopout). Pinned to the tile that was
    // clicked; toggling the same tile brings it back, another tile switches.
    // W4: a LIST — the Doc-PiP grid holds any number of popped streams in one
    // OS window; the legacy single-video engines keep exactly one (the newest
    // pick replaces). `docPipFailed` latches when requestWindow rejects, so
    // the rest of the session uses the engine that actually works.
    const [poppedStreams, setPoppedStreams] = useState<number[]>([]);
    const [docPipFailed, setDocPipFailed] = useState(false);
    // The desktop shell's own pop-out windows (streamOsWindows.ts): one
    // resizable, always-on-top window per stream. popoutMode() answers
    // 'windows' once the shell has said so at boot; these two only make Chat
    // re-render when that answer arrives, or when a refusal latches it off.
    const [, setOsWindowsProbed] = useState(false);
    const [osWindowsLatched, setOsWindowsLatched] = useState(false);
    const usingOsWindows = !osWindowsLatched && popoutMode() === 'windows';
    const usingDocPip = !usingOsWindows && !docPipFailed && popoutMode() === 'docpip';
    // The engine actually in use — after a Doc-PiP fallback that is the
    // element engine. The in-app float reads it to know which streams the
    // OS window is showing (inAppPipPlan), on EVERY engine, not just the grid.
    const activePopoutMode: PopoutMode | null = usingOsWindows ? 'windows' : usingDocPip ? 'docpip' : pipEngine();
    const togglePopout = useCallback((userId: number) => {
        const mode = popoutMode();
        const windows = mode === 'windows';
        const multi = windows || (!docPipFailed && mode === 'docpip');
        setPoppedStreams(prev => togglePopped(prev, userId, multi, windows ? MAX_POPOUT_WINDOWS : Infinity));
    }, [docPipFailed]);
    // The Android APP's PiP is native and only knowable by asking the plugin;
    // ask once, here, so pipSupported() can answer at render time by the time
    // any stream tile exists. A no-op on every other platform. The [doc-pip]
    // line is the W4 spike's field answer: whether THIS embedder (WebView2 /
    // a browser) implements documentPictureInPicture is not documented
    // anywhere — the log on the real machine is the measurement. It goes
    // through logPipDiag, i.e. into puca.log on the desktop: as a bare
    // console.info it never left the WebView, and release builds keep no
    // WebView console, so the measurement was never readable. After the
    // native probe, so the element engine it names is the settled one.
    useEffect(() => {
        void primePipSupport().catch(() => false)
            .then(() => primeOsWindowSupport())
            .then(() => {
                setOsWindowsProbed(true);
                logPipDiag(`[doc-pip] documentPictureInPicture is ${docPipSupported() ? 'AVAILABLE' : 'absent'} in this runtime; element PiP engine: ${pipEngine() ?? 'none'}; pop-out windows: ${osWindowsSupported() ? 'AVAILABLE' : 'absent'}`);
            });
    }, []);
    // A stream that ENDS must leave the popped set: nothing else clears it,
    // and the always-on-top window otherwise sits holding frozen tiles for
    // streams that no longer exist (review W4-UI-4 — the single-stream
    // popout had the same hole; the grid multiplied it).
    useEffect(() => subscribeToStreamState(() => {
        setPoppedStreams(prev => {
            const next = prev.filter(id => !!getStreamData(id)?.stream);
            return next.length === prev.length ? prev : next;
        });
    }), []);

    // Mobile panel navigation state: 'chat' | 'servers' | 'channels' | 'members'
    type MobilePanel = 'chat' | 'servers' | 'channels' | 'members';
    const [mobilePanel, setMobilePanel] = useState<MobilePanel>('chat');

    // Detect mobile device. MUST match mobile.css's media gate
    // `(pointer: coarse) and (max-width: 1024px)` exactly — if JS renders the
    // mobile chrome while the CSS doesn't style it (or vice versa) the layout
    // is half-hijacked. isNativeMobile() checks Capacitor.isNativePlatform(),
    // true only inside the shipped phone app — unlike `'Capacitor' in window`
    // (always true: @capacitor/core sets that global unconditionally on every
    // platform, including desktop), so a narrow desktop window never is.
    const isMobile = typeof window !== 'undefined' && (
        isNativeMobile() ||
        window.matchMedia('(pointer: coarse) and (max-width: 1024px)').matches
    );
    // Where the rail's "Tasks & notes" goes: Púca Notes itself, inside the
    // app, on desktop; the Tasks view everywhere else — the web app (Notes
    // has its own page there), the phone app, and a desktop window narrow
    // and touch-driven enough to take the phone layout, whose panels the
    // Tasks view is built for.
    const notesInApp = isTauri() && !isMobile;
    const notesOnScreen = notesInApp && showNotesView;
    // The pins close when something takes the channel's place: the Friends/Tasks dashboard,
    // Devices or Notes opening over it, or, on a phone, the chat panel giving way to another.
    // Left open under a phone's dashboard or another panel, they held Back, and Back closed
    // something nobody could see. Where the desktop layout applies (a desktop window, an
    // Android tablet wider than 1024 px) .pins-panel (z-index 200) was drawn over the
    // dashboard and Devices (z-index 100). Each bit is one of those views; a bit turning on
    // closes the pins. Only the turning on: on that tablet the chat is on screen while
    // mobilePanel rests at 'channels', and the pins must still open there.
    const pinsCovers = (showFriendsPanel ? 1 : 0)
        | (RC_ENABLED && showDevicesView ? 2 : 0)
        | (notesOnScreen ? 4 : 0)
        | (isMobile && mobilePanel !== 'chat' ? 8 : 0);
    const [pinsCoversBefore, setPinsCoversBefore] = useState(pinsCovers);
    if (pinsCovers !== pinsCoversBefore) {
        setPinsCoversBefore(pinsCovers);
        if ((pinsCovers & ~pinsCoversBefore) !== 0 && showPins) setShowPins(false);
    }
    // ...and pins still loading when one of them turns on never open: not over it, and
    // not when it closes again either (the person left before they came).
    const pinsCoversSeenRef = useRef(pinsCovers);
    useLayoutEffect(() => {
        if ((pinsCovers & ~pinsCoversSeenRef.current) !== 0) pinsRequestRef.current++;
        pinsCoversSeenRef.current = pinsCovers;
    }, [pinsCovers]);
    // A mode's look belongs to its server's own screen. These paint over that slot with
    // currentServer still set, and the accent is on the document.
    const modeLook = useModeLook(showFriendsPanel || showDevicesView || notesOnScreen ? null : activeMode);
    /** A role's colour for a name in the chat: it may be written on a mode's picture. */
    const nameColour = (colour: string | null | undefined) =>
        (colour && modeLook && !currentDM ? pictureRoleColour(colour, modeLook.limit) : colour) || undefined;
    // Forward state — the decrypted content being forwarded (null = closed).
    // Content is all a forward needs: it's re-encrypted by the target's own
    // send path, and attachment markdown carries its own key.
    const [forwardingContent, setForwardingContent] = useState<string | null>(null);
    // The message being kept in a note (SaveToNoteModal), or null.
    const [savingToNote, setSavingToNote] = useState<string | null>(null);
    // The message list can be what the shared scroller holds and still not be
    // SEEN: Notes lies over the chat as a view of its own, without touching
    // the scroller, so showingMessageList — which the scroll state follows —
    // stays true under it; the Friends/Tasks dashboard and Devices take the
    // chat's place with the channel still open; a phone may be showing another
    // of its panels; and a dialog may cover it (Settings at 85% black).
    // Everything that reads "it arrived on screen, so it is read" (the open
    // conversation's read mark, the unread poll's zero, a DM into the open
    // conversation making no sound) asks this instead, or a message nobody saw
    // would be marked read (api/conversationReads.ts, messageListSeenFrom).
    // The dialogs Chat holds the state of are listed here; every other layer
    // over the whole window (the picture viewer, a fullscreen video, the
    // desktop app's own questions, a call's dialogs, …) says so itself
    // (components/chatCover.ts; tests/chatCoverCoverage.test.ts finds each).
    const layerOverWindow = useSyncExternalStore(subscribeChatCover, chatCovered, () => false);
    const dialogOverChat = showSettings || showUserSettings || showSettingsModal || showInviteModal
        || showJoinModal || showServerModal || showCreateModal || reportTarget !== null || showSupportReport
        || showWelcomePopup || editingChannel !== null || showChecklist || forwardingContent !== null
        || savingToNote !== null || nickEditServer !== null || layerOverWindow;
    const messageListSeen = messageListSeenFrom({
        showingMessageList,
        notesOnScreen,
        friendsPanel: showFriendsPanel,
        devicesView: RC_ENABLED && showDevicesView,
        phonePanelElsewhere: isMobile && mobilePanel !== 'chat',
        dialogOverChat,
    });
    const messageListSeenRef = useRef(messageListSeen);
    useLayoutEffect(() => {
        messageListSeenRef.current = messageListSeen;
    }, [messageListSeen]);

    // Swipe between the mobile panels (servers ↔ channels ↔ chat ↔ members),
    // reusing the existing panel state + CSS slide transitions. Guarded so it
    // can't switch panels behind an open overlay, and disabled while the
    // Friends/Tasks panel is up (that view has its own swipe for list tabs).
    /** Leaving the Devices view. With NO server selected, a server-scoped
     *  panel has nothing to show for the tap anyway — and worse, dropping
     *  showDevicesView while the friends panel is closed re-arms the
     *  auto-select effect below, which would pick servers[0] and jump to
     *  'channels' OVER the user's navigation. The home dashboard is where the
     *  user came from, so that is where leaving Devices lands serverless. */
    const leaveDevicesView = (next: MobilePanel) => {
        setShowDevicesView(false);
        if (!currentServer) {
            setShowFriendsPanel(true);
            setMobilePanel('chat');
            return;
        }
        setMobilePanel(next);
    };
    const stepPanel = (delta: 1 | -1) => {
        // Open overlays pin the panel. `.server-context-menu` is portaled to
        // <body> (ServerList), so it no longer slides away with the rail: a
        // swipe under it would leave it floating over the next panel. The
        // member profile popup is the same kind of overlay (a fixed sheet on
        // phones) and closes only on a mousedown outside it, which a swipe
        // never makes.
        if (document.querySelector('.modal-overlay, .settings-modal, .paste-preview-modal, .welcome-popup, .user-context-menu, .server-context-menu, .user-profile-popup, .format-menu, .stream-settings-modal')) return;
        // Devices is a virtual fifth stop after 'members', mirroring its
        // bottom-nav position. It is an overlay FLAG rather than a panel
        // value, so entering and leaving it are side effects here: while it
        // is open the underlying panel stays 'servers' (DevicesView anchors
        // beside the rail and its sidebar-eviction CSS keys on that), which
        // is why the current position is derived instead of read straight
        // from mobilePanel.
        const order = ['servers', 'channels', 'chat', 'members', 'devices'] as const;
        const current: (typeof order)[number] = (RC_ENABLED && showDevicesView) ? 'devices' : mobilePanel;
        const i = order.indexOf(current);
        if (i < 0) return;
        // 'devices' is skipped as a landing stop in a lite build — showDevicesView
        // can never become true there, so there is one fewer valid stop.
        const maxIndex = RC_ENABLED ? order.length - 1 : order.length - 2;
        const next = order[Math.min(maxIndex, Math.max(0, i + delta))];
        if (next === current) return;
        if (next === 'devices') {
            setShowDevicesView(true);
            setShowNotesView(false);
            setShowFriendsPanel(false);
            setShowChecklist(false);
            setMobilePanel('servers');
            return;
        }
        if (current === 'devices') {
            leaveDevicesView(next);
            return;
        }
        setMobilePanel(next);
    };
    const panelSwipe = useSwipe({
        // Disabled under the Friends/Tasks overlay (it has its own swipe for
        // its list tabs). Devices no longer disables it: the view is a stop
        // on the run itself now, so a horizontal swipe over a device card
        // moves the Devices view away — the thing the user is looking at is
        // what changes, which is the guarantee the old guard existed to
        // protect when Devices sat outside the run.
        enabled: isMobile && !showFriendsPanel,
        threshold: 70,
        onSwipeLeft: () => { if (!screenTakenOver()) stepPanel(1); },
        onSwipeRight: () => { if (!screenTakenOver()) stepPanel(-1); },
    });

    // Trigger re-renders when globalVoiceUsers changes (updated by global stream listeners)
    const [, setVoiceUpdateTrigger] = useState(0);

    // Subscribe to stream state changes - switch to stream view when watching
    // BUT don't switch if PiP mode is enabled (user chose to stay in chat)
    useEffect(() => {
        const update = () => {
            const streams = getSelectedStreams();
            const hasStreams = streams.length > 0;
            console.debug('[Chat] Stream state update - hasStreams:', hasStreams, 'currentViewMode:', viewMode, 'showPip:', showPip);
            // Only auto-switch to stream if NOT in PiP mode
            if (hasStreams && (viewMode === 'chat' || viewMode === 'voice') && !showPip) {
                if (autoWatchPipRef.current && viewMode === 'chat') {
                    // Nobody clicked: watch it in the PiP (docked on a phone)
                    // and leave the chat where it is. The flag is cleared
                    // only once the PiP is up (the effect below): one
                    // notification can run this callback twice, the second
                    // time with the same stale showPip.
                    setShowPip(true);
                    return;
                }
                setViewMode('stream');
            } else if (!hasStreams && viewMode === 'stream') {
                // Last stream ended — fall back to the voice tiles if we're
                // still connected to voice, else to chat.
                setViewMode(currentVoiceChannel ? 'voice' : 'chat');
                setShowPip(false); // Also close PiP if no streams
            } else if (!hasStreams && showPip) {
                setShowPip(false); // Close PiP if no streams
            }
        };
        update(); // Check initial state
        return subscribeToStreamState(update);
    }, [viewMode, showPip, currentVoiceChannel]);

    // The auto-watch's PiP is up, or the view moved on: its one-shot is spent.
    useEffect(() => {
        if (showPip || viewMode !== 'chat') autoWatchPipRef.current = false;
    }, [showPip, viewMode]);

    // AUTO-WATCH (docs/STREAM_ONLY.md): only once the viewer has chosen it in
    // Settings → Voice & Video → Open streams automatically (Off by default),
    // a share from a stream-only member of the call (From stream-only
    // accounts), or any share (All streams), starts playing here without a
    // Watch click, once per share - when we join while it is live and when it
    // goes live while we are here. Off, nothing does.
    // The rule is utils/autoWatch.ts; this applies it on every stream-state
    // change (a share starting or ending, a member flagged stream-only, a
    // selection) and on a settings change. The stream list only ever holds
    // the call this client is in.
    const autoWatchedRef = useRef(new Set<number>());
    const viewModeRef = useRef(viewMode);
    useEffect(() => { viewModeRef.current = viewMode; }, [viewMode]);
    const viewerStreamOnlyRef = useRef(false);
    useEffect(() => {
        const row = currentVoiceChannel ? (channels.find(c => c.id === currentVoiceChannel.id) ?? currentVoiceChannel) : null;
        viewerStreamOnlyRef.current = isRestricted(row?.my_permissions, PERM.STREAM_ONLY);
    }, [channels, currentVoiceChannel]);
    useEffect(() => {
        const run = () => {
            const plan = autoWatchPlan({
                streamers: getAllStreamers().map(s => s.userId),
                me: currentUserId,
                selected: getSelectedStreams(),
                handled: autoWatchedRef.current,
                isStreamOnly: isStreamOnlyMember,
                mode: loadSettings().autoOpenStreams,
                saveData: browserSavesData(),
                viewerIsStreamOnly: viewerStreamOnlyRef.current,
            });
            for (const id of plan.forget) autoWatchedRef.current.delete(id);
            for (const id of plan.adopt) autoWatchedRef.current.add(id);
            for (const id of plan.open) {
                autoWatchedRef.current.add(id);
                console.log(`[Chat] opening the share of ${id} by itself (Open streams automatically)`);
                autoWatchPipRef.current = viewModeRef.current === 'chat';
                selectStream(id);
            }
        };
        run();
        window.addEventListener('settingsChanged', run);
        const unsub = subscribeToStreamState(run);
        return () => {
            unsub();
            window.removeEventListener('settingsChanged', run);
        };
    }, [currentUserId]);

    // Leaving voice (hang-up, kicked, moved) while the voice tiles are up —
    // fall back to chat so the main area never shows a stage for a dead room.
    useEffect(() => {
        if ((viewMode === 'voice' || viewMode === 'table') && !currentVoiceChannel) setViewMode('chat');
    }, [viewMode, currentVoiceChannel]);

    // What a call was watching goes with that call, however it ended. Only a hang-up runs
    // VoicePanel's leaveVoice: a channel deleted, a kick or a move just unmounts the panel,
    // which stops the media and left the stage on a dead picture, or on a header with no
    // tiles in the next call. Keyed on the channel and not on the panel's own unmount: a
    // touch screen crossing the phone layout's width moves the panel in or out of its portal
    // below, a remount in the SAME call, which rejoins with what they watch still chosen.
    const voiceChannelId = currentVoiceChannel?.id;
    useEffect(() => {
        if (voiceChannelId === undefined) return undefined;
        return () => clearAllStreams();
    }, [voiceChannelId]);

    // Games (docs/GAMES.md): the store hears the socket for the whole session
    // (a newcomer's GameTable arrives right after RoomJoined, before anyone
    // opens the view), and is told which call this client shows.
    useEffect(() => attachGamesSocket(wsClient), []);
    useEffect(() => {
        setGamesRoom(currentVoiceChannel ? `voice_${currentVoiceChannel.id}` : null);
    }, [currentVoiceChannel]);

    // Increments on genuine ROSTER mutations only (users added/removed from a
    // voice room). The REST snapshot rebuild below only applies when no such
    // event landed while its fetch was in flight — a snapshot taken BEFORE a
    // join/eviction but resolving AFTER the events would resurrect the vacated
    // room's entry (the sticky "AFK + voice channel at once" duplicate).
    // Deliberately NOT bumped from the subscribeToVoiceUsers callback: that
    // fires for every speaking/mute tick, and counting those would starve the
    // reconnect catch-up snapshot forever in any active call.
    const voiceEventSeqRef = useRef(0);

    // Subscribe to voice user changes - force sidebar re-render when users join/leave voice
    useEffect(() => {
        return subscribeToVoiceUsers(() => {
            setVoiceUpdateTrigger(prev => prev + 1);
        });
    }, []);

    // ...and when a stream or a camera starts or stops. The sidebar's LIVE and
    // camera badges and the "Live Stream — Click to Watch" button read the
    // stream maps during render, and nothing re-rendered Chat for them: they
    // only ever appeared because every speaking flip used to re-render the
    // whole of Chat, several times a second. With speaking off that path
    // (voiceState.ts's speaking store), a stream that started while nobody
    // spoke never got its badge. This bus fires on stream/camera/selection
    // changes only — a handful of times a call.
    useEffect(() => subscribeToStreamState(() => {
        setVoiceUpdateTrigger(prev => prev + 1);
    }), []);

    // Typing indicators: who is typing, in which room, until when. Shown only for
    // the open channel, and a message ends its sender's (typingIndicator.ts).
    const [typingUsers, setTypingUsers] = useState<Map<number, TypingRow>>(new Map());
    const typingNames = typersIn(typingUsers, currentChannel ? `channel_${currentChannel.id}` : null);
    const lastTypingSent = useRef<number>(0);
    // Whether the page has just started again after being stopped (an app switched
    // away from), so a typing ping that waited through it is not shown as new
    // (typingIndicator.ts, HELD PINGS). Its own timer, whatever channel is open.
    const runClockRef = useRef<RunClock | null>(null);
    useEffect(() => {
        const clock = new RunClock(Date.now());
        runClockRef.current = clock;
        // The typing rows are pruned here too, not only by the open channel's own
        // timer: that one stops while no channel is open (a DM, Home, the board), so
        // a row that ran out there was still drawn under the message that ended it
        // on the way back, for up to a second, and a row for a channel left before
        // its typer sent was drawn on returning to it (0.9.868's review).
        const id = setInterval(() => {
            const now = Date.now();
            clock.tick(now);
            setTypingUsers(prev => pruneExpiredTyping(prev, now));
        }, RUN_TICK_MS);
        return () => {
            clearInterval(id);
            if (runClockRef.current === clock) runClockRef.current = null;
        };
    }, []);

    // Search state
    const [searchQuery, setSearchQuery] = useState('');
    const [searchOutcome, setSearchOutcome] = useState<SearchOutcome | null>(null);
    /** Shown when a hit is outside the loaded history — better than a dead click. */
    const [jumpNotice, setJumpNotice] = useState<string | null>(null);
    /**
     * Transient failure message, e.g. an image the clipboard would not take.
     *
     * Carries a sequence number because the message alone is not enough: the
     * text comes from a small enum of failure reasons, so a second failure of
     * the SAME kind sets state to an identical string, React bails out on
     * Object.is, nothing re-renders, and the user gets no feedback at all
     * while the first toast quietly expires on its original timer.
     */
    const [toast, setToast] = useState<{ text: string; seq: number } | null>(null);
    const showToast = useCallback((text: string) => {
        setToast(prev => ({ text, seq: (prev?.seq ?? 0) + 1 }));
    }, []);
    // The rail's Discord entry: the Windows desktop app, when Settings turns it
    // on. Opens Discord's own window; nothing of it is ever in this one.
    const openDiscord = useDiscordEntry(showToast);

    // Server-side rejections of a WS send (ServerMessage::Error) had NO handler
    // at all: the socket layer dispatches strictly by type, so a rejected DM —
    // the friends-only privacy flag, or a block — left the optimistic bubble on
    // screen forever and told the sender nothing. DMs persist only through the
    // WS path, so this was silent data loss on the private path.
    //
    // A notice that waits, never an alert(): this frame answers ANY frame the client
    // sent, background ones included, and reaches someone who may be in a call or a
    // game. A modal would take the focus and stop the page's JavaScript until it was
    // answered; a toast would expire behind whatever they went to.
    /**
     * Leave on the "You're in Lounge on your PC" banner: end the account's
     * call on its other device. The server takes that device out and tells
     * it why; this device just watches the banner go. `leaveOwnVoice` sends
     * nothing to a server that has not said it understands the frame.
     */
    const leaveOwnCallElsewhere = useCallback((call: OwnVoiceState) => {
        if (!call.roomId || !wsClient.leaveOwnVoice(call.roomId)) {
            showToast('Not connected to the server — try again in a moment.');
        }
    }, [showToast]);
    const [isSearching, setIsSearching] = useState(false);
    /** Cancels an in-flight search when the query changes or the view closes. */
    const searchAbortRef = useRef<{ aborted: boolean } | null>(null);
    const searchDebounceRef = useRef<ReturnType<typeof setTimeout> | null>(null);

    // Reply state
    const [replyingTo, setReplyingTo] = useState<DisplayMessage | null>(null);

    // A message that did not go, and what to say about it. The send cleared the
    // composer and took the chips, so without this the words are gone along with the
    // bubble. Back where it was written, ahead of anything typed since; into another
    // conversation's composer it would be one Enter from being sent to the wrong
    // people, so if they have moved on the notice carries the words instead.
    const giveBackUnsent = useCallback((unsent: UnsentMessage, reason: string, options?: { mayHaveLanded?: boolean }): string => {
        const mayHaveLanded = options?.mayHaveLanded === true;
        const stillHere = unsent.channelId === currentChannelIdRef.current && unsent.dmId === currentDmIdRef.current;
        if (!stillHere) {
            // Nothing will ever name these uploads now, unless the message did land.
            if (!mayHaveLanded) {
                for (const chip of unsent.chips) {
                    const fileId = chip.href ? parseEncAttachment(chip.href)?.id : null;
                    if (fileId) discardUpload(fileId);
                }
            }
            return unsentNotice(reason, unsent.text, unsent.chips.length > 0, unsent.where);
        }
        setInput(prev => (prev.trim() ? `${unsent.text}\n${prev}` : unsent.text));
        // takeSentAttachments revoked the previews; the uploads themselves stand.
        const chips = unsent.chips.map(chip => ({ ...chip, previewUrl: null, mayBeSent: mayHaveLanded }));
        setPendingAttachments(prev => [...chips, ...prev]);
        if (unsent.replyTo) setReplyingTo(prev => prev ?? unsent.replyTo);
        return reason;
    }, []);

    // Server-side rejections of a WS send (ServerMessage::Error) had NO handler
    // at all: the socket layer dispatches strictly by type, so a rejected DM —
    // the friends-only privacy flag, or a block — left the optimistic bubble on
    // screen forever and told the sender nothing. DMs persist only through the
    // WS path, so this was silent data loss on the private path.
    //
    // A notice that waits, never an alert(): this frame answers ANY frame the client
    // sent, background ones included, and reaches someone who may be in a call or a
    // game. A modal would take the focus and stop the page's JavaScript until it was
    // answered; a toast would expire behind whatever they went to.
    useEffect(() => {
        const onServerError = (msg: ServerMessage) => {
            const text = (msg.payload as { message?: string } | undefined)?.message
                ?? 'The server rejected that action.';
            console.warn('[WS] server error:', text);
            // Drop any optimistic DM bubbles that can no longer land. They are
            // the only fire-and-forget sends (channel messages go over REST and
            // surface their own errors), and they are identifiable by prefix.
            let dropped: string[] = [];
            setDmMessages(prev => {
                dropped = prev.filter(m => String(m.id).startsWith('local_')).map(m => String(m.id));
                return prev.filter(m => !String(m.id).startsWith('local_'));
            });
            // After the updater has run, as the channel send's give-up does. Their words
            // go back like any send's, for a bubble in this list, and for a DM that went
            // moments ago from a list since replaced, with no echo yet. This frame may be
            // about something else entirely, so one of them may have landed: its uploads
            // are left alone.
            setTimeout(() => {
                let notice = text;
                const now = Date.now();
                for (const [id, unsent] of unsentDmsRef.current) {
                    const wentJustNow = unsent.wentAt !== undefined && now - unsent.wentAt < DM_REFUSAL_WINDOW_MS;
                    if (dropped.includes(id) || wentJustNow) notice = giveBackUnsent(unsent, notice, { mayHaveLanded: true });
                }
                unsentDmsRef.current.clear();
                leaveNotice(notice);
            }, 0);
        };
        wsClient.on('Error', onServerError);
        return () => wsClient.off('Error', onServerError);
    }, [giveBackUnsent]);

    // A reply target belongs to ONE conversation: clear it whenever the active
    // channel / DM / collection changes, so a reply drafted in A can't be sent
    // into B (the backend doesn't validate that reply_to belongs to the target
    // channel). (audit M16) Pending attachment chips are conversation-scoped
    // for the same reason — and abandoned ones reclaim their quota.
    useEffect(() => {
        setReplyingTo(null);
        clearComposerAttachments({ discardUploads: true });
    }, [currentChannel?.id, currentDM?.id, currentCollection?.id, clearComposerAttachments]);

    // The box grew with what was written. Emptied, by whatever emptied it, it goes back;
    // an Enter that sent nothing leaves it the size of the words still in it.
    useEffect(() => {
        if (!input && inputRef.current) inputRef.current.style.height = 'auto';
    }, [input]);

    // The open conversation is going and they did not ask to go anywhere else: a channel
    // deleted or its View taken away, a collection deleted, the server gone. The composer
    // belongs to no conversation, so what it holds would be there in whichever one opens
    // next, one Enter from being sealed for the wrong people. It goes in a notice instead,
    // as a send that comes back too late does. Their own click on another channel keeps it.
    // The effect above takes the reply and the chips, as the conversation's id changes.
    // A ref refreshed every render: a frame's handler can be older than the words.
    const composerGoesWithRef = useRef<(gone: 'channel' | 'collection' | 'server') => void>(() => { });
    composerGoesWithRef.current = (gone) => {
        const channelName = currentChannel ? `#${currentChannel.name}` : null;
        const goneName = gone === 'server' ? currentServer?.name : gone === 'collection' ? currentCollection?.name : channelName;
        if (input.trim() || pendingAttachments.length > 0) {
            // A checklist channel has no box: what is in it was written somewhere earlier.
            leaveNotice(unsentNotice(`${goneName} is no longer available, so your message was not sent.`, input, pendingAttachments.length > 0, composerShown ? channelName : null));
        }
        setInput('');
        setAutocomplete(null);
    };

    // (Forwarding and keeping a message in a note: their state is declared with
    // messageListSeen above, which their dialogs count as covering the chat.)

    // "Add Reaction" from the message context menu: tells that message's
    // <MessageReactions> to open its full picker (custom emojis included),
    // anchored at the press point. The nonce makes every request distinct so
    // the same message can be long-pressed twice; rows compare messageId
    // before passing it down.
    const [reactRequest, setReactRequest] = useState<{ messageId: string; nonce: number; x: number; y: number } | null>(null);

    // Opening a channel from a clicked notification. Held in a ref because the
    // WS handler below is registered once: closing over `channels` and
    // `handleChannelClick` directly would capture whichever versions existed
    // when the handler was registered, and a click could then jump to a channel
    // list from minutes ago. It opens and never joins (opensFromNav).
    const openChannelRef = useRef<(channelId: number, serverId?: string) => void>(() => { });
    useEffect(() => {
        openChannelRef.current = (channelId: number, serverId?: string) => {
            const ch = channels.find(c => c.id === channelId);
            if (ch) {
                if (opensFromNav(ch)) handleChannelClick(ch);
                return;
            }
            // Another server's channel. Fetched rather than left to that server's list:
            // a channel a mode hides has no row there to press.
            const server = serverId ? servers.find(s => s.id === serverId) : undefined;
            if (!server) return;
            void queryClient.fetchQuery({
                queryKey: keys.channels(server.id),
                queryFn: () => listChannels(server.id),
                staleTime: 30_000,
            }).then((list: Channel[]) => {
                const target = list.find(c => c.id === channelId);
                if (!target) return;
                setShowFriendsPanel(false);
                setShowDevicesView(false);
                setShowNotesView(false);
                switchServer(server);
                if (opensFromNav(target)) handleChannelClick(target);
            }).catch(() => { /* stays where it is, like a click on a channel that is gone */ });
        };
    });

    // Experimental peer-to-peer transfers, read reactively so toggling the
    // setting takes effect without a restart.
    const [p2pOn, setP2pOn] = useState(p2pTransfersEnabled);
    useEffect(() => {
        const sync = () => setP2pOn(p2pTransfersEnabled());
        window.addEventListener('settingsChanged', sync);
        return () => window.removeEventListener('settingsChanged', sync);
    }, []);

    // Peer-to-peer transfers must be listening app-wide, not only while a DM is
    // on screen: an offer that arrives while you are reading a channel would
    // otherwise be dropped on the floor with nothing to show for it. The cards
    // render per-conversation; the LISTENING is global.
    //
    // And UNCONDITIONAL — never behind the p2p opt-in. The flag is per-device
    // (localStorage), so gating RECEIVING on it meant a phone whose user had
    // only enabled it on the desktop silently discarded every incoming offer:
    // the WS frame arrived, found no handler, and vanished — while the sender
    // sat on "Waiting for your other device to accept…" until the server's
    // 120s offer TTL reaped it. A receiver has already been CHOSEN by a sender
    // who deliberately opted in; the opt-in belongs on the send path alone.
    // wire() is idempotent and the manager is inert until an offer arrives,
    // so always-on costs nothing when the feature is unused.
    useEffect(() => {
        fileTransferManager.wire();
        fileTransferManager.setSinkFactory(prepareSink);
    }, []);

    /**
     * Announce an INCOMING offer the same way a message is announced.
     *
     * A direct transfer needs both people present and expires in about two
     * minutes, so it is the one thing in the app that genuinely cannot wait
     * for you to notice it. Rendering the tray is not enough on its own: with
     * the window behind a game, nothing on screen is visible at all.
     *
     * Announced once per transfer id — the subscription fires on every
     * progress tick, so without the seen-set this would ping continuously for
     * the whole transfer.
     */
    const announcedOffersRef = useRef<Set<string>>(new Set());
    useEffect(() => {
        // Not behind p2pOn either — see the wire() effect above: an offer can
        // arrive on a device that never opted in, and it must still ping.
        return fileTransferManager.subscribe(list => {
            for (const t of list) {
                if (t.direction !== 'receive' || t.state !== 'offered') continue;
                if (announcedOffersRef.current.has(t.id)) continue;
                announcedOffersRef.current.add(t.id);
                notifyNewMessage({
                    title: `${t.peerName} wants to send you ${t.name}`,
                    isOwn: false,
                    isMuted: false,   // an expiring offer is never "quiet"
                    // One notification per offer (never collapsed with a
                    // message from the same person), and a tap lands on the
                    // conversation list where the offer card is waiting.
                    notifyKey: `file:${t.id}`,
                    nav: 'dms',
                });
                playMessageSound();
            }
            // Forget ids that are gone, so the set cannot grow for the life of
            // the app (and a re-offer of the same file announces again).
            if (announcedOffersRef.current.size > list.length) {
                const live = new Set(list.map(t => t.id));
                for (const id of announcedOffersRef.current) {
                    if (!live.has(id)) announcedOffersRef.current.delete(id);
                }
            }
        });
    }, []);


    // Unread counts state - Map of channel_id to unread count
    const [unreadCounts, setUnreadCounts] = useState<Map<number, number>>(new Map());

    // Advance the server-side read cursor and zero the local badge in one
    // step. The cursor used to move ONLY when the selected channel id changed,
    // so replying to (or reading) live messages in the open channel left them
    // "unread" server-side and the 30s poll re-lit the badge on the channel
    // being stared at — the reported "doesn't go away unless I switch away
    // and back".
    const markReadNow = useCallback((channelId: number) => {
        setUnreadCounts(prev => {
            const next = new Map(prev);
            next.set(channelId, 0);
            return next;
        });
        markChannelRead(channelId).catch(err => console.error('Failed to mark channel read:', err));
        // The rail bubble can't know how much of its server total this
        // channel accounted for — rehydrate the aggregate instead of guessing.
        refreshServerUnreadSoon();
    }, []);

    // When the open conversation is READ here (api/conversationReads.ts): its
    // history loaded, the window back in front, a message sent, a message
    // arriving (once per burst), or what the person does next after one of
    // those was refused. Each needs the page shown with the window in front of
    // its person, the desktop not locked, the message list what the chat shows
    // (messageListSeen) and at its end, and somebody having used this window
    // in the last minute. The read mark (a channel's cursor and badge) and what
    // the account's other devices are told (ConversationSeen) go together, so
    // neither says "read" where the other would not.
    useEffect(() => {
        const reader = startConversationReader({
            open: () => openConversationRef.current,
            listSeen: () => messageListSeenRef.current,
            atBottom: () => atBottomRef.current,
            // A DM keeps no read state here or on the server: the mark is a
            // channel's alone.
            markRead: (c) => { if (c.channelId !== null) markReadNow(c.channelId); },
        });
        readerRef.current = reader;
        return () => {
            reader.stop();
            if (readerRef.current === reader) readerRef.current = null;
        };
    }, [markReadNow]);

    // The list uncovered (Notes lifted, a dialog closed, back from the voice
    // view, the phone's chat panel back): what arrived under it is on screen
    // now, and read if a read of it was refused meanwhile. Left for another
    // conversation instead, that one's history load reads it.
    useEffect(() => {
        if (messageListSeen) readerRef.current?.retry();
    }, [messageListSeen]);

    // Rail bubbles: hydrate the cross-server unread totals on mount, on every
    // WS (re)connect (events missed while the socket was down are invisible
    // otherwise), and on a slow poll as the drift backstop.
    useEffect(() => {
        void hydrateServerUnread();
        const onConnected = () => void hydrateServerUnread();
        window.addEventListener('wsConnected', onConnected);
        const interval = setInterval(() => void hydrateServerUnread(), 60_000);
        return () => {
            window.removeEventListener('wsConnected', onConnected);
            clearInterval(interval);
        };
    }, []);

    // Muted server (per-device, mutedServersStore): suppress its unread badges.
    // The counts keep polling untouched, so unmuting instantly restores them.
    const [, setMuteRev] = useState(0);
    useEffect(() => {
        const bump = () => setMuteRev(r => r + 1);
        window.addEventListener('serverMuteChanged', bump);
        return () => window.removeEventListener('serverMuteChanged', bump);
    }, []);
    const currentServerMuted = currentServer ? isServerMuted(currentServer.id) : false;
    // "Hide Muted Channels" for the server being viewed (per-device toggle in
    // the server rail's context menu).
    const hideMutedHere = currentServer ? isHideMutedChannels(currentServer.id) : false;

    // Folded groups of the channel list (this device, per server: sidebarCollapseStore.ts) and the
    // member list's "Active in your servers" panel, which the Appearance setting turns off.
    const foldedHere = useCollapsed(currentServer?.id);
    const activePanelFolded = useCollapsed(ALL_SERVERS).has('active');
    const [activeInServersOn, setActiveInServersOn] = useState(() => loadSettings().activeInServers !== false);
    useEffect(() => {
        const sync = () => setActiveInServersOn(loadSettings().activeInServers !== false);
        window.addEventListener('settingsChanged', sync);
        return () => window.removeEventListener('settingsChanged', sync);
    }, []);
    // The other servers' calls: read once and then kept right (activeServers.ts). The open
    // server's are Chat's own, above.
    const activeReadStatus = useActiveInServers({
        enabled: activeInServersOn,
        servers,
        currentServerId: currentServer?.id,
        eventSeq: () => voiceEventSeqRef.current,
        callRoomId: currentVoiceChannel ? `voice_${currentVoiceChannel.id}` : null,
        onChange: () => setVoiceUpdateTrigger(prev => prev + 1),
    });

    // Context menu for channels, messages, users
    const { contextMenu, showContextMenu, showContextMenuAt, hideContextMenu } = useContextMenu();

    // User context menu state (for voice users and member list)
    const [userContextMenuTarget, setUserContextMenuTarget] = useState<{
        userId: number;
        username: string;
        /** Offer the LOCAL listener controls (volume, mute, give screen
         *  control). Voice moderation is decided separately, from where the
         *  member actually is — see userContextMenuVoice. */
        listenerControls: boolean;
        position: { x: number; y: number };
    } | null>(null);

    // Handle channel deletion
    const handleDeleteChannel = async (channelId: number) => {
        if (!currentServer) return;
        if (!await askConfirm(deleteChannelQuestion(channels, channelId))) return;

        try {
            await deleteChannel(channelId);
            // Update cache. A collection's channels went with it: a voice room is
            // drawn apart from its collection, so it would otherwise stay listed.
            queryClient.setQueryData(keys.channels(currentServer.id), (old: Channel[] | undefined) => {
                return withoutDeletedChannel(old || [], channelId);
            });

            // If we deleted the current channel, switch to another. Asked of the ref: this
            // press may be a while old, and they may have gone somewhere else meanwhile.
            if (currentChannelIdRef.current === channelId) {
                composerGoesWithRef.current('channel');
                // accessing channels from cache would be ideal, but we can look at local state 'channels'
                const remaining = modeShownChannels.filter(c => c.id !== channelId && c.channel_type === 0);
                setCurrentChannel(remaining[0] || null);
            }
        } catch (error) {
            console.error('Failed to delete channel:', error);
            // A 409: a collection holding a channel this person cannot see. The server says what to do.
            tellUser(error instanceof ApiError && error.status === 409 && error.message
                ? error.message
                : 'Could not delete the channel. You may not have permission.');
        }
    };

    // Handle input change with typing indicator
    const handleInputChange = (value: string) => {
        setInput(value);
        // Send typing indicator (throttled to every 3 seconds)
        if (currentChannel && value.length > 0) {
            const now = Date.now();
            if (now - lastTypingSent.current > 3000) {
                wsClient.sendTyping(`channel_${currentChannel.id}`);
                lastTypingSent.current = now;
            }
        }
    };

    // Detect an @user / #channel token immediately before the cursor.
    const detectAutocomplete = (value: string, cursor: number) => {
        const before = value.slice(0, cursor);
        const m = before.match(/(?:^|\s)([@#])([\p{L}\p{N}_.-]*)$/u);
        if (!m) { setAutocomplete(null); return; }
        setAutocomplete({
            type: m[1] === '@' ? 'user' : 'channel',
            query: m[2],
            start: before.length - m[2].length - 1,
            index: 0,
        });
    };

    // Replace the active token with the chosen member/channel.
    const applyAutocomplete = (item: { username?: string; name?: string }) => {
        if (!autocomplete) return;
        const insert = autocomplete.type === 'user' ? '@' + item.username : '#' + item.name;
        const end = autocomplete.start + 1 + autocomplete.query.length;
        const newValue = input.slice(0, autocomplete.start) + insert + ' ' + input.slice(end);
        setInput(newValue);
        setAutocomplete(null);
        requestAnimationFrame(() => {
            const el = inputRef.current as HTMLTextAreaElement | null;
            if (el) { el.focus(); const p = autocomplete.start + insert.length + 1; el.setSelectionRange(p, p); }
        });
    };

    // Suggestions for the current token (members or text channels).
    const autocompleteItems: MemberWithRoles[] | Channel[] = !autocomplete ? [] :
        autocomplete.type === 'user'
            ? allMembers.filter(mm => {
                const q = autocomplete.query.toLowerCase();
                return mm.username.toLowerCase().includes(q) ||
                    (mm.display_name || '').toLowerCase().includes(q) ||
                    (mm.server_nickname || '').toLowerCase().includes(q);
            }).slice(0, 8)
            : modeShownChannels.filter(c => c.channel_type === 0 && c.name.toLowerCase().includes(autocomplete.query.toLowerCase())).slice(0, 8);

    /**
     * Search the OPEN conversation (channel or DM).
     *
     * Debounced and minimum-length gated: this used to run on every keystroke
     * with no floor, so typing one word meant five history fetches and several
     * hundred AES-GCM decrypts. There is no server-side search to fall back on
     * — content is E2EE, so the database only holds ciphertext.
     */
    const MIN_SEARCH_CHARS = 2;
    const SEARCH_DEBOUNCE_MS = 200;

    const runSearch = useCallback(async (query: string) => {
        const q = query.trim();
        if (q.length < MIN_SEARCH_CHARS) { setSearchOutcome(null); setIsSearching(false); return; }

        // Supersede any in-flight walk; a long channel scan must not land
        // after a newer query and overwrite its results.
        if (searchAbortRef.current) searchAbortRef.current.aborted = true;
        const signal = { aborted: false };
        searchAbortRef.current = signal;

        setIsSearching(true);
        try {
            const blocked = (id: number) => isBlocked(id);
            let outcome: SearchOutcome;
            if (currentDM) {
                outcome = await searchDM(currentDM.id, currentDM.other_user_id, q, blocked);
            } else if (currentChannel) {
                outcome = await searchChannel(currentChannel.id, q, blocked, signal);
            } else {
                setIsSearching(false);
                return;
            }
            if (!signal.aborted) setSearchOutcome(outcome);
        } catch (err) {
            console.error('Search failed:', err);
            if (!signal.aborted) setSearchOutcome({ hits: [], searched: 0, undecryptable: 0, truncated: false });
        } finally {
            if (!signal.aborted) setIsSearching(false);
        }
    }, [currentDM, currentChannel]);

    /**
     * Drop the search entirely: cancel any in-flight walk, cancel a pending
     * debounce, and clear the results. Without the two cancellations, closing
     * the panel left a channel scan running that then re-opened the dropdown
     * seconds later with results the user had dismissed.
     */
    const clearSearch = useCallback(() => {
        if (searchDebounceRef.current) clearTimeout(searchDebounceRef.current);
        searchDebounceRef.current = null;
        if (searchAbortRef.current) searchAbortRef.current.aborted = true;
        searchAbortRef.current = null;
        setSearchQuery('');
        setSearchOutcome(null);
        setJumpNotice(null);
        setIsSearching(false);
    }, []);

    // A search belongs to the conversation it was run in. Switching away must
    // discard it — results from the previous channel presented under the new
    // one's header are worse than no results, and an in-flight walk would
    // otherwise land after the switch and populate the wrong conversation.
    useEffect(() => {
        clearSearch();
    }, [currentChannel?.id, currentDM?.id, currentCollection?.id, clearSearch]);

    const handleSearch = (query: string) => {
        setSearchQuery(query);
        if (searchDebounceRef.current) clearTimeout(searchDebounceRef.current);
        if (query.trim().length < MIN_SEARCH_CHARS) {
            setSearchOutcome(null);
            return;
        }
        searchDebounceRef.current = setTimeout(() => void runSearch(query), SEARCH_DEBOUNCE_MS);
    };

    /** Jump to a hit that is already rendered. Deliberately does NOT replace
     *  the message list to reach one that is not: that would rewrite the very
     *  scroll/pagination path the channel-open regression test pins, and a
     *  chat that opens on the wrong message is a worse failure than a search
     *  result you have to scroll to yourself. */
    const jumpToHit = (id: string) => {
        const el = document.getElementById(`msg-${id}`);
        if (!el) { setJumpNotice('That message is further back than the loaded history — scroll up to load it.'); return; }
        setJumpNotice(null);
        el.scrollIntoView({ behavior: 'smooth', block: 'center' });
        el.classList.add('highlight');
        setTimeout(() => el.classList.remove('highlight'), 2000);
    };

    // Wrap selected text with formatting
    const wrapSelection = (prefix: string, suffix: string) => {
        const el = inputRef.current;
        if (!el) return;
        const start = el.selectionStart || 0;
        const end = el.selectionEnd || 0;
        const text = input;
        const selected = text.substring(start, end);
        const newText = text.substring(0, start) + prefix + selected + suffix + text.substring(end);
        setInput(newText);
        setFormatMenu(null);
        // Restore focus
        setTimeout(() => {
            el.focus();
            el.setSelectionRange(start + prefix.length, end + prefix.length);
        }, 0);
    };

    // fetchMembers function removed - handled by useServerMembers hook

    // Keep the currentServer snapshot in step with the servers query: a refetch
    // (save, WS ServerUpdated, reconnect) that changes the server's row must
    // reach everything reading `currentServer` — the settings modal's initial
    // values and the header name. Compared by identity: react-query's
    // structural sharing hands back the SAME object for an unchanged row, so
    // this is a no-op until the row actually changes.
    useEffect(() => {
        if (!currentServer) return;
        const fresh = servers.find(s => s.id === currentServer.id);
        if (fresh && fresh !== currentServer) setCurrentServer(fresh);
        // eslint-disable-next-line react-hooks/exhaustive-deps -- currentServer is only READ to find its row; re-running on it would loop
    }, [servers]);

    // What was open over a server that has gone. The two flags have no server of their own,
    // they are the one on screen's: left set they would open over whichever comes next, and
    // another server going must not close them with what is being typed in them.
    const closeDialogsOfGoneServer = (serverId: string, onScreen: boolean) => {
        if (onScreen) {
            setShowSettingsModal(false);
            setShowInviteModal(false);
        }
        setNickEditServer(prev => (prev?.id === serverId ? null : prev));
        setEditingChannel(prev => (prev?.server_id === serverId ? null : prev));
    };

    // If the current server vanishes from our list (kicked/banned/deleted),
    // drop it — otherwise the auto-select below can resurrect a stale copy.
    useEffect(() => {
        if (currentServer && !isServersLoading && !servers.some(s => s.id === currentServer.id)) {
            composerGoesWithRef.current('server');
            closeDialogsOfGoneServer(currentServer.id, true);
            setCurrentServer(null);
            setCurrentChannel(null);
            // With no server the list is a new [] every render, and a collection's feed is keyed on it.
            setCurrentCollection(null);
            setMessages([]);
            setShowFriendsPanel(true);
            setShowDevicesView(false);
            setShowNotesView(false);
            if (isMobile) setMobilePanel('chat');
        }
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [servers, isServersLoading]);

    // Initialize server selection
    useEffect(() => {
        // Only auto-select a server when the user isn't intentionally in the
        // home/DM view — opening a DM clears currentServer on purpose, and
        // this effect would otherwise immediately resurrect the last server
        // (leaving the DM stuck behind a server's channel sidebar).
        // !showDevicesView for the same reason as !showFriendsPanel: opening
        // Devices from the home/DM view clears showFriendsPanel, which is a
        // dependency here — so this effect re-ran and, on mobile, immediately
        // set the panel to 'channels', sliding the view the user had just
        // opened off-screen. Every full-slot overlay has to be listed.
        if (!currentServer && servers.length > 0 && !currentDM && !showFriendsPanel && !showDevicesView && !showNotesView) {
            setCurrentServer(servers[0]);
            // On mobile, start on the channels panel so users see the channel list
            setMobilePanel('channels');
        } else if (servers.length === 0 && !isServersLoading && !currentDM && !showDevicesView && !showNotesView) {
            // !currentDM: a zero-server user reading a DM (e.g. Notes to self)
            // must not have the dashboard force-reopened over the conversation
            // the instant they open it — this effect refires on every
            // showFriendsPanel/currentDM change.
            // No servers — show the Friends panel. The full-screen welcome popup
            // is first-run onboarding only: without the guard it re-appeared
            // (blocking the whole UI) any time the server count hit zero, e.g.
            // right after being kicked from your last server.
            setShowFriendsPanel(true);
            if (!localStorage.getItem('welcome_seen')) {
                setShowWelcomePopup(true);
            }
            // The Friends dashboard renders in the "chat" panel slot on mobile
            // (mobile.css tracks its transform off .chat-main) — 'servers' would
            // slide it off-screen behind the empty server rail.
            setMobilePanel('chat');
        }
    }, [servers, currentServer, isServersLoading, currentDM, showFriendsPanel, showDevicesView, showNotesView]);

    // Load the DM conversation list that backs the home/DM sidebar menu.
    // Refreshes when a DM is opened so a freshly-created conversation (incl.
    // the "Notes to self" self-DM) shows up in the list.
    useEffect(() => {
        listDMConversations().then(cs => {
            setDmConversations(cs);
            // Only a SUCCESSFUL fetch may declare the list known — the
            // launcher-shortcuts sync below must not mistake "not loaded
            // yet" (or a failed fetch) for "the user has no conversations".
            setDmsLoaded(true);
        }).catch(() => {});
    }, [currentDM]);


    // Initialize channel selection (but not if viewing a collection)
    useEffect(() => {
        if (currentServer && channels.length > 0 && !currentChannel && !currentCollection) {
            // A stream-only account (docs/STREAM_ONLY.md) sees only the voice
            // channels opened for it and may read none of them: opening one as
            // the text view would join a room the server refuses it (an alert)
            // and fetch history it refuses too. It gets no text view at all.
            // Nor into a channel a mode hides: entering a server would otherwise open
            // it for every member, and being open would keep it listed. (A channel under
            // a collection denied to them is not in the list at all: the server decides.)
            const rows = modeShownChannels;
            const fallback = isRestricted(channels[0].my_permissions, PERM.STREAM_ONLY) ? undefined : rows[0];
            const landing = rows.find(c => c.channel_type === 0) || fallback;
            // A collection opens as a click on its row opens it: one page, the feed of
            // its text channels, which says so when it has none.
            if (landing?.channel_type === 2) setCurrentCollection(landing);
            else if (landing) setCurrentChannel(landing);
        }
    }, [currentServer, channels, modeShownChannels, currentChannel, currentCollection]);

    // DM loading handled by hooks, skipping specific DM init for now or relying on defaults

    // We can remove the manual isLoading state and rely on isServersLoading
    useEffect(() => {
        if (!isServersLoading) {
            setIsLoading(false);
        }
    }, [isServersLoading]);

    // Member polling handled by useServerMembers hook (refetchInterval)

    // Fetch unread counts when server changes
    useEffect(() => {
        if (!currentServer) return;

        const fetchUnreadCounts = async () => {
            try {
                const result = await getUnreadCounts(currentServer.id);
                const countsMap = new Map<number, number>();
                result.channels.forEach((c: ChannelUnreadCount) => {
                    countsMap.set(c.channel_id, c.unread_count);
                });
                // Never re-light the badge on the channel the user is
                // CAUGHT UP on: a poll in flight when a mark-read POST lands
                // would otherwise overwrite the zero with a stale count. The
                // suppression is the read rule's (api/conversationReads.ts
                // caughtUp) — a scrolled-up reader, a covered chat, a hidden
                // or locked app, or a message that arrived with nobody there
                // keeps a real badge. Via refs so this effect stays keyed on
                // the server id alone.
                const activeId = currentChannelIdRef.current;
                if (activeId !== null && readerRef.current?.caughtUp()) {
                    countsMap.set(activeId, 0);
                }
                setUnreadCounts(countsMap);
            } catch (error) {
                console.error('[Chat] Failed to fetch unread counts:', error);
            }
        };

        fetchUnreadCounts();

        // Refresh unread counts every 30 seconds
        const interval = setInterval(fetchUnreadCounts, 30000);
        // And when another device of this account read one of its channels
        // (the read-elsewhere listener above).
        const serverId = currentServer.id;
        const onStale = (e: Event) => {
            if ((e as CustomEvent<{ serverId?: string }>).detail?.serverId === serverId) void fetchUnreadCounts();
        };
        window.addEventListener(UNREAD_STALE_EVENT, onStale);
        return () => {
            clearInterval(interval);
            window.removeEventListener(UNREAD_STALE_EVENT, onStale);
        };
        // eslint-disable-next-line react-hooks/exhaustive-deps -- keyed on the selection id, not the object identity
    }, [currentServer?.id]);

    // Fetch active voice users when the server changes AND on every WS
    // (re)connect: presence is otherwise event-driven, so a device whose
    // socket was down (phone waking up, network blip) missed the events for
    // good and showed an empty/stale voice sidebar until changing servers.
    //
    // Keyed on a VALUE-stable string of voice-channel ids, not the channels
    // array: react-query's `= []` default is a fresh identity every render
    // while the query is unresolved, and this effect's own success setState
    // re-renders — an array dep made that a self-sustaining refetch loop.
    const voiceRoomKey = channels.filter(c => c.channel_type === 1).map(c => c.id).join(',');
    useEffect(() => {
        if (!currentServer) return;

        const loadVoiceUsers = async () => {
            try {
                const seqAtFetch = voiceEventSeqRef.current;
                const voiceResponse = await fetchVoiceUsers(currentServer.id);
                if (voiceEventSeqRef.current !== seqAtFetch) {
                    // Stale: WS events already advanced the roster past this
                    // snapshot. The next wsConnected/server switch refetches.
                    return;
                }
                // AUTHORITATIVE merge for this server's voice rooms: rebuild
                // each room from the snapshot, pruning users the server no
                // longer lists (the old add-only merge kept ghosts forever)
                // while preserving the local mute/deafen statuses of retained
                // users (the snapshot doesn't carry status).
                const byRoom = new Map<string, typeof voiceResponse.voice_users>();
                for (const vu of voiceResponse.voice_users) {
                    if (!byRoom.has(vu.room_id)) byRoom.set(vu.room_id, []);
                    byRoom.get(vu.room_id)!.push(vu);
                }
                const serverRoomIds = new Set(
                    channels.filter(c => c.channel_type === 1).map(c => `voice_${c.id}`)
                );
                for (const roomId of serverRoomIds) {
                    const snapshot = byRoom.get(roomId) ?? [];
                    const existing = globalVoiceUsers.get(roomId) ?? new Map();
                    const rebuilt = new Map<number, VoiceUserStatus>();
                    for (const vu of snapshot) {
                        rebuilt.set(vu.user_id, existing.get(vu.user_id) ?? {
                            id: vu.user_id,
                            username: vu.username,
                            isMuted: false,
                            isDeafened: false,
                        });
                    }
                    globalVoiceUsers.set(roomId, rebuilt);
                }
                // Notify sidebar to re-render
                setVoiceUpdateTrigger(prev => prev + 1);
            } catch (error) {
                console.warn('[Chat] Failed to fetch voice users:', error);
            }
        };

        loadVoiceUsers();
        window.addEventListener('wsConnected', loadVoiceUsers);
        return () => window.removeEventListener('wsConnected', loadVoiceUsers);
        // eslint-disable-next-line react-hooks/exhaustive-deps -- keyed on selection id + value-stable room key, not object identity
    }, [currentServer?.id, voiceRoomKey]);

    // Listen for voice events to refresh the voice users display
    useEffect(() => {
        const handleStreamStarted = (msg: ServerMessage) => {
            const payload = msg.payload as {
                room_id: string;
                streamer: { id: number; username: string }
            };

            // Directly update global voice users for instant sync — status-
            // preserving: StreamStarted is replayed for existing members on
            // every join/reconnect and must not reset their mute/deafen.
            upsertVoiceUser(payload.room_id, { id: payload.streamer.id, username: payload.streamer.username });

            // Trigger re-render
            triggerVoiceRefresh();
        };

        const handleStreamStopped = (msg: ServerMessage) => {
            const payload = msg.payload as { room_id: string; streamer_id: number };

            // Directly remove from global voice users
            globalVoiceUsers.get(payload.room_id)?.delete(payload.streamer_id);

            // Trigger re-render
            triggerVoiceRefresh();
        };

        wsClient.on('StreamStarted', handleStreamStarted);
        wsClient.on('StreamStopped', handleStreamStopped);

        return () => {
            wsClient.off('StreamStarted', handleStreamStarted);
            wsClient.off('StreamStopped', handleStreamStopped);
        };
    }, []);

    // Listen for real-time channel creation from other users
    useEffect(() => {
        const handleChannelCreated = (msg: ServerMessage) => {
            const payload = msg.payload as { server_id: string; channel: Channel };
            // Refetch rather than cache-append: the broadcast ChannelInfo has no
            // my_permissions, and hasPerm's undefined-fallback is allow — an
            // appended row would enable the composer/add-task UI for recipients
            // whose roles lack the bits until the next natural refetch.
            if (currentServer && payload.server_id === currentServer.id) {
                queryClient.invalidateQueries({ queryKey: keys.channels(currentServer.id) });
            }
        };

        wsClient.on('ChannelCreated', handleChannelCreated);
        return () => {
            wsClient.off('ChannelCreated', handleChannelCreated);
        };
        // eslint-disable-next-line react-hooks/exhaustive-deps -- keyed on the selection id, not the object identity
    }, [currentServer?.id]);

    // Live channel SETTINGS changes: somebody renamed a channel, moved it
    // between categories, changed slowmode, or switched a voice channel
    // between peer-to-peer and server-routed calls.
    //
    // Until this existed the only client that learned was the one whose editor
    // made the change — it updates its own state locally — and everyone else
    // kept the old values until an app restart. Harmless for a rename; not for
    // the voice transport, where a client still holding the old value asks for
    // a token the server refuses and cannot rejoin the channel at all. The
    // server evicts anyone in the call when that particular field flips, so
    // this handler only has to make the NEXT join read the new value.
    useEffect(() => {
        const handleChannelUpdated = (msg: ServerMessage) => {
            const payload = msg.payload as { server_id: string };
            queryClient.invalidateQueries({ queryKey: keys.channels(payload.server_id) });
        };
        wsClient.on('ChannelUpdated', handleChannelUpdated);
        return () => {
            wsClient.off('ChannelUpdated', handleChannelUpdated);
        };
    }, [queryClient]);

    // Live permission changes: someone edited channel overwrites / role bits /
    // member roles in a server → refetch that server's channel list (channels
    // may appear, vanish, or carry different my_permissions). The effect below
    // deselects the open channel if it vanished from the refreshed list.
    useEffect(() => {
        const handleChannelPermsChanged = (msg: ServerMessage) => {
            const payload = msg.payload as { server_id: string };
            queryClient.invalidateQueries({ queryKey: keys.channels(payload.server_id) });
        };
        wsClient.on('ChannelPermsChanged', handleChannelPermsChanged);
        return () => {
            wsClient.off('ChannelPermsChanged', handleChannelPermsChanged);
        };
    }, [queryClient]);

    // If the open channel disappears from the refreshed list (VIEW_CHANNEL
    // revoked, or deleted while we looked away), deselect it — mirroring the
    // kicked-from-server fallback: steer the mobile panel back to the channel
    // list and close overlays covering the now-gone channel. The channel
    // auto-select effect above then picks the first channel we can still see.
    useEffect(() => {
        if (!currentServer || !channelsFetched) return;
        if (currentChannel) {
            const fresh = channels.find(c => c.id === currentChannel.id);
            if (!fresh) {
                composerGoesWithRef.current('channel');
                setCurrentChannel(null);
                setMessages([]);
                setShowChecklist(false);
                setShowPins(false);
                if (isMobile) setMobilePanel('channels');
            } else if (fresh !== currentChannel) {
                // Same channel, refreshed row — adopt it so my_permissions (the
                // composer/checklist gates) can't go stale after a perms change.
                setCurrentChannel(fresh);
            }
        }
        if (currentCollection) {
            const freshCollection = channels.find(c => c.id === currentCollection.id);
            if (!freshCollection) {
                composerGoesWithRef.current('collection');
                setCurrentCollection(null);
                setMessages([]);
                if (isMobile) setMobilePanel('channels');
            } else if (freshCollection !== currentCollection) {
                // Same collection, refreshed row: the header and its page show its name and topic.
                setCurrentCollection(freshCollection);
            }
        }
        // A voice channel we can no longer see — but only if it belongs to THIS
        // server: voice persists while browsing other servers, and their
        // channel lists must not disconnect it.
        if (currentVoiceChannel && currentVoiceChannel.server_id === currentServer.id &&
            !channels.some(c => c.id === currentVoiceChannel.id)) {
            setCurrentVoiceChannel(null);
            showToast(callGoneToast(currentVoiceChannel.name));
        }
        // eslint-disable-next-line react-hooks/exhaustive-deps -- keyed on the refreshed channel list
    }, [channels, channelsFetched, currentServer?.id]);

    // Listen for real-time direct messages
    useEffect(() => {
        const handleDirectMessage = async (msg: ServerMessage) => {
            const payload = msg.payload as {
                message_id: string;
                conversation_id: string;
                sender: { id: number; username: string; display_name?: string | null };
                content: string;
                timestamp: number;
            };

            // Blocked sender: the server refuses their sends, so this only
            // fires for frames already in flight when the block landed — but a
            // blocked user must never ping you, so belt and braces.
            if (isBlocked(payload.sender.id)) return;

            // One of ours landed, wherever the person has gone since: the list it may
            // have left, so nothing below would ever notice, and a later Error must not
            // print its words. By what it carries, because the echo of what the same
            // account sent from another device comes here too.
            if (payload.sender.id === currentUserId) {
                for (const [id, unsent] of unsentDmsRef.current) {
                    if (unsent.wire === payload.content) {
                        unsentDmsRef.current.delete(id);
                        break;
                    }
                }
            }

            // Ping for an incoming DM from someone else that isn't the
            // conversation already on screen — the open one with Notes over
            // it is not. (self-gates on the `message` setting.)
            if (payload.sender.id !== currentUserId) {
                // Same rule as channels: notify on FOCUS, ping on what is open.
                const notified = notifyNewMessage({
                    title: `${payload.sender.display_name || payload.sender.username} sent you a message`,
                    isOwn: false,
                    isMuted: false,     // DMs have no per-conversation mute yet
                    // Android: one notification per conversation, tap lands in it.
                    notifyKey: `dm:${payload.conversation_id}`,
                    nav: `dm:${payload.conversation_id}`,
                    // Desktop and web: the same, keeping count (api/notifyGroups.ts).
                    group: {
                        key: dmGroupKey(payload.conversation_id),
                        kind: 'dm',
                        where: payload.sender.display_name || payload.sender.username,
                        author: payload.sender.display_name || payload.sender.username,
                        messageId: payload.message_id,
                    },
                });
                if (!(currentDM && payload.conversation_id === currentDM.id && messageListSeenRef.current)) {
                    // Quiet: it only updated the conversation's notification
                    // while you are away (see the channel path).
                    // A pile landing as the app comes back blips once per
                    // conversation, not once per message (messageToastStack.ts).
                    const conversationKey = dmGroupKey(payload.conversation_id);
                    const inReturnPile = joinsReturnPile(conversationKey, Date.now());
                    if (!(notified.fire && notified.quiet) && !inReturnPile) playMessageSound();
                    // In-app shade, WITH the decrypted body — a DM's plaintext
                    // is available here (pairwise key = the sender), unlike
                    // the content-free channel notification.
                    if (appIsForeground() && loadSettings().messageToasts) {
                        const from = payload.sender.display_name || payload.sender.username;
                        // A pile of this conversation's messages landing as the
                        // app comes back shares one card that counts them.
                        const conversation = {
                            key: conversationKey,
                            summary: (n: number) => ({ title: from, body: `${n} new messages` }),
                        };
                        decryptDMContent(payload.content, payload.sender.id, payload.sender.id)
                            .then(body => pushMessageToast({
                                title: from,
                                // As every preview says it (api/messagePreview.ts): an attachment by its
                                // name and not its ref with the file's key in it, and a spoiler's words
                                // not at all.
                                body: messagePreviewText(body, 120),
                                conversation,
                            }))
                            .catch(() => pushMessageToast({ title: `${from} sent you a message`, conversation }));
                    }
                }
            }

            // Only add if we're in DM mode and it's for this conversation
            if (currentDM && payload.conversation_id === currentDM.id) {
                // Decrypt with the conversation partner's key (works for both
                // incoming messages and the server's echo of our own).
                const displayContent = await decryptDMContent(payload.content, currentDM.other_user_id, payload.sender.id);
                const newDMMessage = {
                    id: payload.message_id,
                    conversation_id: payload.conversation_id,
                    sender_id: payload.sender.id,
                    sender_username: payload.sender.username,
                    sender_display_name: payload.sender.display_name || null,
                    content: displayContent,
                    created_at: new Date(payload.timestamp * 1000).toISOString(),
                    encState: liveDmEncState(payload.content, displayContent),
                };

                setDmMessages(prev => {
                    // Avoid duplicates
                    if (prev.some(m => m.id === payload.message_id)) return prev;
                    // Remove the optimistic bubble for our own just-sent message
                    // (matched on decrypted content, since the wire form differs).
                    const filtered = prev.filter(m =>
                        !(m.id.startsWith('local_') && m.sender_id === payload.sender.id && m.content === displayContent)
                    );
                    return [...filtered, newDMMessage];
                });
                // In the open conversation: read a moment after the burst, by
                // the read rule (api/conversationReads.ts).
                readerRef.current?.arrived(dmGroupKey(payload.conversation_id));
            }
        };

        wsClient.on('DirectMessage', handleDirectMessage);
        return () => {
            wsClient.off('DirectMessage', handleDirectMessage);
        };
        // eslint-disable-next-line react-hooks/exhaustive-deps -- keyed on the selection id, not the object identity
    }, [currentDM?.id]);

    // Load message history when channel changes
    useEffect(() => {
        if (!currentChannel) return;

        // Guard against a slow fetch for a previous channel resolving after the
        // user has already switched away — without this, channel A's history can
        // land in (and overwrite) channel B's view.
        let cancelled = false;

        async function loadMessages() {
            try {
                console.debug('[Chat] Loading messages for channel:', currentChannel!.id);
                const raw = await getMessages(currentChannel!.id, 50);
                const history = await decryptChannelMessages(currentChannel!.id, raw);
                if (cancelled) return;
                console.debug('[Chat] Loaded messages count:', history.length);
                const displayMessages = toDisplayMessages(history);

                if (cancelled) return;
                console.debug('[Chat] Setting messages:', displayMessages.length);
                setMessages(displayMessages);

                // Read, by the read rule (api/conversationReads.ts): not for a
                // desktop app that opened in the tray, a window behind another,
                // a chat under Settings, or nobody there; refused, it is read
                // when they come back to it.
                readerRef.current?.read('opened');
            } catch (error) {
                console.error('Failed to load messages:', error);
            }
        }
        loadMessages();
        return () => { cancelled = true; };
        // eslint-disable-next-line react-hooks/exhaustive-deps -- keyed on the selection id, not the object identity
    }, [currentChannel?.id]);

    // Catch the OPEN conversation up after a socket gap.
    //
    // The backend fan-out is fire-and-forget with no queue or replay (see
    // reconnectCatchup.ts's header), so a MessageNotification/DirectMessage sent
    // while this device had no live session is simply gone. Nothing re-fetched it
    // for the channel the user is LOOKING AT: the two history effects are keyed
    // on the selection id so they do not re-run on a reconnect, and
    // handleChannelClick suppresses the reload when the same channel is
    // re-clicked, so there was not even a click-to-refresh. The messages stayed
    // missing until the user switched away and back.
    //
    // reconnectCatchup.ts cannot cover this and is not meant to: it returns early
    // unless isAndroidApp(), every branch is gated on document.hidden ("Reconnecting
    // while the app is VISIBLE posts nothing"), and it only raises notifications —
    // it never touches message state.
    //
    // Merging is additive (see mergeMissing) so a message sent while the socket
    // was down keeps its optimistic bubble until the real row arrives. Read state
    // is never marked here directly: once what the socket missed is in the list
    // it is handed to the reader as an arrival (api/conversationReads.ts), and
    // read ARRIVAL_SETTLE_MS later only if the rule holds then (a tab in the
    // background, the list scrolled up or covered, or nobody there reads
    // nothing). That is also the only way a read reaches the account's other
    // devices after a reconnect: a read from before the gap is not told again
    // (api/readElsewhere.ts), since it cannot cover what came during it.
    useEffect(() => {
        const chanId = currentChannel?.id;
        const dmId = currentDM?.id;
        const dmPeer = currentDM?.other_user_id;
        if (chanId === undefined && dmId === undefined) return;

        // Same staleness guard as the history loader above, and needed for the
        // same reason: a fetch started for channel A must not land its messages
        // in channel B's view if the user switches while it is in flight.
        // Removing the listener does not cancel a promise already awaiting.
        let cancelled = false;
        let running = false;

        const catchUp = async () => {
            if (running) return; // a burst of reconnects must not stack fetches
            running = true;
            try {
                // Both are refreshed when both are set, rather than picking one:
                // opening a DM does not necessarily clear the selected channel,
                // so an either/or would silently skip whichever lost the toss.
                // Each writes only its own state, and the merge is additive.
                if (chanId !== undefined) {
                    const raw = await getMessages(chanId, 50);
                    const fetched = toDisplayMessages(await decryptChannelMessages(chanId, raw));
                    if (cancelled) return;
                    setMessages(prev => mergeMissing(prev, fetched, m => m.id, m => m.timestamp));
                }
                if (dmId !== undefined && dmPeer !== undefined) {
                    const raw = await getDMMessages(dmId);
                    const fetched = await decryptDMMessages(raw, dmPeer);
                    if (cancelled) return;
                    setDmMessages(prev => mergeMissing(
                        prev, fetched, m => String(m.id), m => parseServerTimestampSecs(m.created_at),
                    ));
                }
                // What the socket missed is in the list: the open conversation
                // may be read now, by the rule, as any arrival is.
                const open = openConversationRef.current;
                if (open) readerRef.current?.arrived(open.key);
            } catch (error) {
                console.error('[Chat] reconnect catch-up failed:', error);
            } finally {
                running = false;
            }
        };

        window.addEventListener('wsConnected', catchUp);
        return () => {
            cancelled = true;
            window.removeEventListener('wsConnected', catchUp);
        };
    }, [currentChannel?.id, currentDM?.id, currentDM?.other_user_id]);

    // Load messages from all subchannels when collection is selected
    useEffect(() => {
        if (!currentCollection) return;

        // Same stale-response guard as the single-channel loader above.
        let cancelled = false;

        async function loadCollectionMessages() {
            try {
                // Get all subchannels of this collection
                // Not one a mode hides: the list does not show it, so neither does its feed.
                const subchannels = channels.filter(c => c.parent_id === currentCollection!.id && c.channel_type === 0
                    && shownByMode(c, activeModeId));
                console.debug('[Chat] Loading collection messages for', subchannels.length, 'subchannels');

                if (subchannels.length === 0) {
                    if (!cancelled) setMessages([]);
                    return;
                }

                // Load messages from all subchannels in parallel
                const allMessagePromises = subchannels.map(async (subchannel) => {
                    try {
                        const rawSub = await getMessages(subchannel.id, 50);
                        const history = await decryptChannelMessages(subchannel.id, rawSub);
                        return history.map((msg: ApiMessage) => ({
                            id: msg.id,
                            sender: { id: msg.user_id, username: msg.username },
                            content: msg.content,
                            timestamp: parseServerTimestampSecs(msg.created_at),
                    created_at: msg.created_at,
                            reply_to_id: msg.reply_to_id,
                            channelId: subchannel.id,
                            channelName: subchannel.name,
                            encState: msg.encState,
                            clip_consent: msg.clip_consent ?? undefined,
                        }));
                    } catch (err) {
                        console.error(`Failed to load messages for ${subchannel.name}:`, err);
                        return [];
                    }
                });

                const allMessagesArrays = await Promise.all(allMessagePromises);

                // Flatten and sort chronologically
                const allMessages: DisplayMessage[] = allMessagesArrays
                    .flat()
                    .sort((a, b) => a.timestamp - b.timestamp);

                if (cancelled) return;
                console.debug('[Chat] Loaded collection messages total:', allMessages.length);
                setMessages(allMessages);
            } catch (error) {
                console.error('Failed to load collection messages:', error);
            }
        }
        loadCollectionMessages();
        return () => { cancelled = true; };
        // eslint-disable-next-line react-hooks/exhaustive-deps -- keyed on the selection id, not the object identity
    }, [currentCollection?.id, channels, activeModeId]);

    // Presence (UserOnline / UserOffline / UserStatus) is no longer patched
    // into the members query here: the presence store hears every frame
    // whichever view is mounted, and every status render reads it.

    // Real-time removal: if we get kicked or banned from a server, it is disbanded, or we
    // left it on another device, drop it immediately instead of showing a stale server
    // until the next reload.
    useEffect(() => {
        const handleRemovedFromServer = (msg: ServerMessage) => {
            const payload = msg.payload as { server_id: string; reason?: string };
            // This device pressed Leave or Disband, and its answer is on the way. The two
            // arrive in either order, and what comes next is the answer's to do: it goes on
            // to the next server, where this path goes home.
            if (ownDeparturesRef.current.has(payload.server_id)) {
                ownDeparturesRef.current.set(payload.server_id, true);
                return;
            }
            // Read before the refetch. No row: this device has let go of it already.
            const row = queryClient.getQueryData<Server[]>(keys.servers)?.find(s => s.id === payload.server_id);
            queryClient.invalidateQueries({ queryKey: keys.servers });
            const onScreen = currentServer?.id === payload.server_id;
            // Only a call on this server, wherever they are looking: voice persists while
            // browsing other servers, and this server going says nothing about those.
            const callEnds = currentVoiceChannelRef.current?.server_id === payload.server_id;
            const notice = row && serverGoneNotice(payload.reason, row, currentUserId, callEnds);
            if (notice && (onScreen || callEnds || !isServerMuted(payload.server_id))) showToast(notice);
            if (callEnds) setCurrentVoiceChannel(null);
            closeDialogsOfGoneServer(payload.server_id, onScreen);
            // Notes has a query client of its own, and stays mounted once opened.
            window.dispatchEvent(new CustomEvent(MODES_CHANGED_EVENT));
            if (onScreen) {
                composerGoesWithRef.current('server');
                setCurrentServer(null);
                setCurrentChannel(null);
                setCurrentCollection(null);
                setMessages([]);
                setShowFriendsPanel(true);
                setShowDevicesView(false);
                setShowNotesView(false);
                if (isMobile) setMobilePanel('chat');
            }
        };
        wsClient.on('RemovedFromServer', handleRemovedFromServer);
        return () => wsClient.off('RemovedFromServer', handleRemovedFromServer);
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [currentServer?.id, currentUserId, showToast]);

    // The call's server has left the list and no frame said so: this device's socket was
    // down when it went, or the host predates the frame. Wherever they are looking: the
    // effect above drops only the server on screen. The row is read from the cache, not
    // `servers`, which is also what a list that has not loaded looks like. Only a server the
    // list has had during this call can have left it: Move here to a call on a server this
    // account joined on another device finds a list from before that, which nothing told
    // this device to refresh, and a list that is behind is fetched again instead.
    const callServerListedRef = useRef<string | null>(null);
    useEffect(() => {
        const listed = queryClient.getQueryData<Server[]>(keys.servers);
        if (!currentVoiceChannel) callServerListedRef.current = null;
        if (!currentVoiceChannel || !listed) return;
        const serverId = currentVoiceChannel.server_id;
        if (listed.some(s => s.id === serverId)) {
            callServerListedRef.current = serverId;
        } else if (callServerListedRef.current === serverId) {
            setCurrentVoiceChannel(null);
            showToast(callGoneToast(currentVoiceChannel.name));
        } else {
            queryClient.invalidateQueries({ queryKey: keys.servers });
        }
    }, [servers, currentVoiceChannel, queryClient, showToast]);

    // WebSocket for real-time updates (channel-specific)
    useEffect(() => {
        if (!currentChannel) return;

        // Use unique channel ID as room ID
        const roomId = `channel_${currentChannel.id}`;
        wsClient.joinRoom(roomId);

        const handleRoomJoined = (msg: ServerMessage) => {
            const payload = msg.payload as { room_id: string; members: User[] };
            if (payload.room_id === roomId && currentServer) {
                queryClient.invalidateQueries({ queryKey: keys.members(currentServer.id) });
            }
        };

        const handleUserJoined = (msg: ServerMessage) => {
            const payload = msg.payload as { room_id: string; user: User };
            if (payload.room_id === roomId && currentServer) {
                queryClient.invalidateQueries({ queryKey: keys.members(currentServer.id) });
            }
        };

        const handleUserLeft = (msg: ServerMessage) => {
            const payload = msg.payload as { room_id: string; user_id: number };
            if (payload.room_id === roomId && currentServer) {
                queryClient.invalidateQueries({ queryKey: keys.members(currentServer.id) });
            }
        };

        const handleChatMessage = async (msg: ServerMessage) => {
            const payload = msg.payload as {
                room_id: string;
                sender: User;
                content: string;
                timestamp: number;
                message_id?: string;
                clip_consent?: ClipConsent | null;
            };

            if (payload.content.startsWith('__VOICE_STATUS__')) return;
            // They sent it, so they are no longer typing it. Here, before the
            // decrypt's await, so it lands in frame order: a ping that came after
            // this message (they started the next one) is not wiped by it.
            if (payload.room_id === roomId) setTypingUsers(prev => clearTyper(prev, payload.sender.id));
            // Own-sender frames are NOT dropped: the server includes the sender
            // in the broadcast on purpose (multi-device sync — see
            // message_handlers.rs), and the reconcile below adopts the echo
            // into the optimistic bubble. A blanket drop here meant a phone
            // whose REST response was lost (or another device of this account)
            // never saw its own message until the channel reloaded.
            const ownEcho = payload.sender.id === currentUserId;

            if (payload.room_id === roomId && currentChannel) {
                const displayContent = await decryptChannelContent(currentChannel.id, payload.content, payload.sender.id);
                // @mention ping. This can only exist HERE: messages are E2EE, so
                // the cross-channel MessageNotification carries no content — the
                // open channel is the one place decrypted text is in hand. (When
                // this channel isn't on screen the generic message blip may fire
                // too; the pair ~100ms apart reads as emphasis, not a bug.)
                // Members via the REF: this closure outlives the members query,
                // and the render path already reads the fresh list — a mention
                // must not highlight without pinging.
                const self = allMembersRef.current.find(m => m.id === currentUserId);
                if (!ownEcho && currentUser && messageMentionsUser(displayContent, {
                    username: currentUser.username,
                    display_name: self?.display_name,
                    server_nickname: self?.server_nickname,
                }) && !(currentChannel.server_id && isServerMuted(currentChannel.server_id))
                    && !isChannelMuted(currentChannel.id)
                    // A blocked member @mentioning you must not ping. The
                    // message still enters state — the render path collapses
                    // it, and unblocking reveals it without a refetch.
                    && !isBlocked(payload.sender.id)) {
                    playMentionSound();
                    // Away from the window: the channel's notification pops
                    // for this one even mid-conversation (api/notifyGroups.ts).
                    // Counted once with the cross-channel report of the same
                    // message, by its id; says nothing where notifications are
                    // not grouped, since that report did everything there.
                    if (payload.message_id && currentChannel.server_id) {
                        const serverId = currentChannel.server_id;
                        const channelId = currentChannel.id;
                        const server = queryClient.getQueryData<Server[]>(keys.servers)?.find(s => s.id === serverId);
                        notifyNewMessage({
                            title: `${payload.sender.username} sent a message`,
                            isOwn: false,
                            isMuted: false,     // the mute rules for a mention are the ones just checked
                            notifyKey: `chan:${serverId}`,
                            // A click lands through the 'channel:<server>:<id>'
                            // target its key names, the opener's own door.
                            onlyIfGrouped: true,
                            group: {
                                key: channelGroupKey(serverId, channelId),
                                kind: 'channel',
                                where: channelWhere(currentChannel.name, server?.name),
                                author: payload.sender.username,
                                messageId: payload.message_id,
                                important: true,
                            },
                        });
                    }
                }
                // Prefer the persisted DB id (REST-created messages) so
                // reactions/edits/pins key to the real message; fall back to a
                // synthetic-but-unique id for legacy WS-only relays (timestamp is
                // per-second, so two rapid messages from one sender would collide).
                const id = payload.message_id
                    ?? `ws-${payload.timestamp}-${payload.sender.id}-${Math.random().toString(36).slice(2, 8)}`;
                setMessages(prev => {
                    // Dedup: a re-broadcast (e.g. after a room re-join) must not
                    // append the same message twice. Mirrors the DM handler.
                    if (payload.message_id && prev.some(m => m.id === payload.message_id)) return prev;
                    // Our own echo: ADOPT the persisted id into the optimistic
                    // bubble rather than replacing it — the WS frame carries no
                    // reply_to/is_task, so a replace would strip the reply
                    // banner/task checkbox off our own message until reload.
                    // Matching by content mirrors the DM handler's shape.
                    if (ownEcho) {
                        const i = prev.findIndex(m =>
                            String(m.id).startsWith('local_')
                            && m.sender.id === payload.sender.id
                            && m.content === displayContent);
                        if (i !== -1) {
                            unconfirmedSendsRef.current.delete(String(prev[i].id));
                            const next = [...prev];
                            next[i] = { ...next[i], id, ...(payload.clip_consent ? { clip_consent: payload.clip_consent } : {}) };
                            return next;
                        }
                    }
                    return [...prev, {
                        id,
                        sender: payload.sender,
                        content: displayContent,
                        timestamp: payload.timestamp,
                        encState: liveEncState(payload.content, displayContent, prev.some(m => m.encState === 'secure')),
                        clip_consent: payload.clip_consent ?? undefined,
                    }];
                });
                // On screen as it arrives: advance the read cursor a moment
                // after the burst, or the 30s poll re-lights the badge on the
                // open channel. By the read rule (api/conversationReads.ts):
                // the window in front of somebody, the message list what the
                // chat shows and pinned at the bottom, checked when it fires,
                // so nothing unseen is ever marked read.
                readerRef.current?.arrived(channelGroupKey(currentChannel.server_id ?? '', currentChannel.id));
            }
        };

        const handleUserTyping = (msg: { payload?: Record<string, unknown> }) => {
            const payload = msg.payload as {
                room_id: string;
                user: { id: number; username: string };
            };
            const channelRoomId = `channel_${currentChannel?.id}`;
            if (payload.room_id !== channelRoomId) return;
            if (payload.user.id === currentUserId) return;
            // "X is typing…" names a blocked user in the UI and telegraphs a
            // message you have chosen not to see.
            if (isBlocked(payload.user.id)) return;

            const { id, username } = payload.user;
            const now = Date.now();
            // A ping that waited while the page was stopped counts from when it
            // stopped, not from now (typingIndicator.ts, HELD PINGS).
            const since = runClockRef.current?.waitingSince(now) ?? now;
            setTypingUsers(prev => noteTyping(prev, id, username, payload.room_id, now, since));
        };

        wsClient.on('RoomJoined', handleRoomJoined);
        wsClient.on('UserJoined', handleUserJoined);
        wsClient.on('UserLeft', handleUserLeft);
        wsClient.on('ChatMessage', handleChatMessage);
        wsClient.on('UserTyping', handleUserTyping);

        return () => {
            wsClient.off('RoomJoined', handleRoomJoined);
            wsClient.off('UserJoined', handleUserJoined);
            wsClient.off('UserLeft', handleUserLeft);
            wsClient.off('ChatMessage', handleChatMessage);
            wsClient.off('UserTyping', handleUserTyping);
            wsClient.leaveRoom(roomId);
            // Left: its pings and the message that ends a typer's no longer reach us
            // (typingIndicator.ts dropRoom).
            setTypingUsers(prev => dropRoom(prev, roomId));
        };
        // eslint-disable-next-line react-hooks/exhaustive-deps -- keyed on the selection id, not the object identity
    }, [currentChannel?.id, currentUserId, currentServer?.id, queryClient]);

    // Global voice listener
    useEffect(() => {
        const handleGlobalStreamStarted = (msg: ServerMessage) => {
            const payload = msg.payload as {
                room_id: string;
                streamer: { id: number; username: string }
            };
            // Status-preserving (see upsertVoiceUser): a replay must not
            // un-deafen people.
            upsertVoiceUser(payload.room_id, { id: payload.streamer.id, username: payload.streamer.username });
            voiceEventSeqRef.current += 1;
            setVoiceUpdateTrigger(prev => prev + 1);
        };

        const handleGlobalStreamStopped = (msg: ServerMessage) => {
            const payload = msg.payload as { room_id: string; streamer_id: number };
            globalVoiceUsers.get(payload.room_id)?.delete(payload.streamer_id);
            voiceEventSeqRef.current += 1;
            setVoiceUpdateTrigger(prev => prev + 1);
        };

        // Belt-and-braces for multi-device voice: when the server evicts us from
        // a voice room (joining voice elsewhere, or losing access), drop our own
        // entry immediately on EVERY device instead of waiting for a snapshot
        // refetch — otherwise we linger in the old channel's roster and appear
        // to be in two places at once. No-op for text rooms.
        const handleGlobalRoomLeft = (msg: ServerMessage) => {
            const payload = msg.payload as { room_id: string; reason?: string };
            if (globalVoiceUsers.get(payload.room_id)?.delete(currentUserId)) {
                voiceEventSeqRef.current += 1;
                setVoiceUpdateTrigger(prev => prev + 1);
            }
            // Another device of this account ended or took this device's call
            // (Leave / Move here on its "You're in ... on your PC" banner). The
            // server sends the reason ONLY to the connection it took out, so
            // this device was in that call: say why it ended rather than
            // dropping silently. VoicePanel's own RoomLeft handler does the
            // teardown, exactly as for any eviction.
            const voice = currentVoiceChannelRef.current;
            // This socket slept through its call's room going, and the server says so on waking.
            const callGone = voice && payload.reason === 'room_gone' && payload.room_id === `voice_${voice.id}`;
            const notice = callGone ? callGoneToast(voice.name) : roomLeftNotice(msg.payload, endedModeNameRef.current);
            if (notice) showToast(notice);
            sfuCutRef.current = cutAfterRoomLeft(sfuCutRef.current, payload.room_id);
        };

        // The remove-side mirror of UserJoined for VOICE rooms only: the
        // voice-exclusivity eviction announces the vacated room with UserLeft,
        // and without this handler nothing ever retracted ANOTHER user's entry
        // on that event — the "shows as AFK and in the voice channel at once"
        // duplicate. Text rooms keep their members-query invalidation in the
        // channel-scoped listener; this touches only the voice roster.
        const handleGlobalUserLeft = (msg: ServerMessage) => {
            const payload = msg.payload as { room_id: string; user_id: number };
            if (!payload.room_id?.startsWith('voice_')) return;
            if (globalVoiceUsers.get(payload.room_id)?.delete(payload.user_id)) {
                voiceEventSeqRef.current += 1;
                setVoiceUpdateTrigger(prev => prev + 1);
            }
        };

        // A moderator moved US to another voice channel. The server has already
        // removed us from the old room and cut our media there, so this is a
        // directive, not a request: ignoring it would leave us out of voice.
        //
        // It arrives WITHOUT a RoomLeft, deliberately — see ws::SelfNotice. The
        // RoomLeft handler above calls onDisconnect, which nulls
        // currentVoiceChannel, and that would land in the same dispatch tick as
        // the switch below and race it.
        //
        // The roster delete below is belt-and-braces: the eviction also sends us
        // a StreamStopped, which handleGlobalStreamStopped already acts on. Kept
        // because it is the one retraction whose subject is US, and it must not
        // depend on the order two messages happen to arrive in.
        const handleVoiceMoved = (msg: ServerMessage) => {
            const payload = msg.payload as {
                server_id: string;
                channel_id: number;
                from_channel_id: number;
                moved_by: string;
            };
            if (globalVoiceUsers.get(`voice_${payload.from_channel_id}`)?.delete(currentUserId)) {
                voiceEventSeqRef.current += 1;
                setVoiceUpdateTrigger(prev => prev + 1);
            }
            // Were we actually in the room this directive is about? Sampled
            // SYNCHRONOUSLY, because by the time the resolve below settles the
            // answer can already have been erased:
            //
            // on an SFU channel the server's forced LiveKit removal reaches the
            // browser over LiveKit's OWN socket and fires VoicePanel's
            // onDisconnected -> onDisconnect -> setCurrentVoiceChannel(null),
            // with no network hop to wait for. Judging the move on `prev` alone
            // therefore saw null and dropped it: every move on an SFU channel
            // silently became a disconnect, under a toast that said otherwise.
            // The removal can also get here BEFORE this frame, so it leaves a
            // note of where it cut us (movedOutOfHere).
            const wasInSource = movedOutOfHere(payload.from_channel_id, currentVoiceChannelRef.current?.id, sfuCutRef.current, Date.now());
            if (!wasInSource) return; // stale, duplicated, or for another device
            /** Destination unreachable: say so and leave voice, rather than
             *  rendering a call the server has already taken us out of. */
            const stranded = (what: string) => {
                setCurrentVoiceChannel(prev =>
                    (prev === null || prev.id === payload.from_channel_id) ? null : prev
                );
                showToast(`${payload.moved_by} ${what}.`);
            };
            // Resolve the destination from the query cache of ITS OWN server —
            // being moved while browsing a different server is ordinary, so the
            // viewed server's channel list is the wrong place to look. Ids only
            // ride the wire because ChannelInfo carries no sfu_mode, and mounting
            // the voice panel without it negotiates a mesh into an SFU channel.
            //
            // staleTime: 0 — the destination is very often a channel the mover
            // just created, and this cache entry is NOT invalidated for a server
            // we are not currently viewing, so the default 5-minute staleness
            // would answer from a list that predates the channel.
            queryClient.fetchQuery({
                queryKey: keys.channels(payload.server_id),
                queryFn: () => listChannels(payload.server_id),
                staleTime: 0,
            }).then((list: Channel[]) => {
                const target = list.find(c => c.id === payload.channel_id);
                if (!target) {
                    // The server has ALREADY removed us from the old room, so
                    // "do nothing" would leave a panel rendering a call that
                    // exists nowhere, mic still open. Land on the truth instead.
                    stranded('moved you out of the channel');
                    return;
                }
                // The destination mounts a NEW voice panel, which used to join
                // with a fresh, open microphone: a member who had muted (or
                // deafened) themselves arrived live, by someone else's hand.
                // Their own choice rides WITH the channel (`movedWith`, the
                // panel's arrivalChoice), so the move and the carry are one
                // decision: when the move is not applied, nothing is carried.
                const movedWith = getSelfVoiceChoice();
                setCurrentVoiceChannel(prev =>
                    // `prev === null` is accepted only because wasInSource was
                    // true: that is the SFU teardown above having beaten us to
                    // it. The cost is a narrow window in which someone who hangs
                    // up between the directive and this resolve is placed in the
                    // destination anyway — which is what the moderator asked for,
                    // and they can hang up again.
                    (prev === null || prev.id === payload.from_channel_id) ? { ...target, movedWith } : prev
                );
                showToast(`${payload.moved_by} moved you to ${target.name}`);
            }).catch((err: unknown) => {
                console.error('VoiceMoved: failed to resolve destination channel:', err);
                stranded('moved you out of the channel');
            });
        };

        wsClient.on('StreamStarted', handleGlobalStreamStarted);
        wsClient.on('StreamStopped', handleGlobalStreamStopped);
        wsClient.on('RoomLeft', handleGlobalRoomLeft);
        wsClient.on('UserLeft', handleGlobalUserLeft);
        wsClient.on('VoiceMoved', handleVoiceMoved);

        return () => {
            wsClient.off('StreamStarted', handleGlobalStreamStarted);
            wsClient.off('StreamStopped', handleGlobalStreamStopped);
            wsClient.off('RoomLeft', handleGlobalRoomLeft);
            wsClient.off('UserLeft', handleGlobalUserLeft);
            wsClient.off('VoiceMoved', handleVoiceMoved);
        };
        // queryClient and showToast are both stable identities (useQueryClient,
        // and a useCallback with no deps), so listing them re-registers nothing.
    }, [currentUserId, queryClient, showToast]);

    /**
     * Move here on the banner: join the account's call on THIS device. Only
     * sets the voice channel - the voice panel mounts and joins as for any
     * click, and its JoinRoom carries `take_over` because the own-voice store
     * says the call is in that room on another device (VoicePanel joinVoice),
     * so the server moves it rather than connecting both devices.
     *
     * The channel is resolved from ITS server's list (the call may be on a
     * server this device is not viewing), fresh, as VoiceMoved does - ids are
     * all the frame carries, and mounting the panel without the channel's
     * real `sfu_mode` would negotiate the wrong transport.
     */
    /**
     * Join `channel`'s call, or move this device's call there: the channel
     * click's path, and an embedding host's (docs/EMBEDDING.md).
     *
     * Seamless switch: directly set the new channel. VoicePanel handles the
     * cleanup of the old room and the join of the new one on remount. The
     * call continues, so the member's own mute and deafen come along (as
     * Discord does) - the new channel mounts a new panel, and a new panel
     * used to mean an open microphone:
     *   - mid-call here: as this device has it, read NOW, at the click (the
     *     old panel's teardown gets no say);
     *   - out of voice here while the account's call is live on another
     *     device: this join takes it over (the same channel moves it, another
     *     ends it there), as that device left it.
     * A join with no call anywhere starts unmuted, as it always has.
     */
    const joinVoiceChannel = useCallback((channel: Channel) => {
        const own = getSelfVoiceChoice();
        const elsewhere = carriedFromOtherDevice();
        setCurrentVoiceChannel(prev => (prev
            ? { ...channel, movedWith: own }
            : elsewhere ? { ...channel, movedWith: elsewhere } : channel));
    }, []);

    // An embedding host's view of this session (docs/EMBEDDING.md): no-ops
    // without a host. The getters read refs, so registering once is enough;
    // the change notice below tells the host when to read again.
    const embedServersRef = useRef(servers);
    embedServersRef.current = servers;
    const embedCurrentServerRef = useRef(currentServer);
    embedCurrentServerRef.current = currentServer;
    const embedUserRef = useRef(currentUser ? { id: currentUser.sub, username: currentUser.username } : null);
    embedUserRef.current = currentUser ? { id: currentUser.sub, username: currentUser.username } : null;
    useEffect(() => registerEmbedSession({
        user: () => embedUserRef.current,
        servers: () => embedServersRef.current.map(s => ({ id: s.id, name: s.name })),
        currentServerId: () => embedCurrentServerRef.current?.id ?? null,
        voiceChannel: () => {
            const c = currentVoiceChannelRef.current;
            return c ? { id: c.id, serverId: c.server_id, name: c.name } : null;
        },
        listVoiceChannels: async (serverId) => {
            const [list, voice] = await Promise.all([
                queryClient.fetchQuery({ queryKey: keys.channels(serverId), queryFn: () => listChannels(serverId), staleTime: 30_000 }),
                fetchVoiceUsers(serverId).catch(() => ({ voice_users: [] })),
            ]);
            const active = queryClient.getQueryData<Server[]>(keys.servers)?.find(s => s.id === serverId)?.active_mode_id;
            // What the channel list shows: docs/EMBEDDING.md.
            const occupants = (id: number) => voice.voice_users.filter(v => v.room_id === `voice_${id}`).length;
            const here = { voiceChannelId: currentVoiceChannelRef.current?.id, occupants };
            return list.filter(c => c.channel_type === 1 && listedNow(c, list, active, here)).map(c => ({
                id: c.id,
                name: c.name,
                canConnect: hasPerm(c.my_permissions, PERM.CONNECT),
                members: voice.voice_users
                    .filter(v => v.room_id === `voice_${c.id}`)
                    .map(v => ({ id: v.user_id, username: v.username })),
            }));
        },
        joinVoice: async (serverId, channelId) => {
            let list: Channel[];
            try {
                // Fresh, as moveOwnCallHere: the panel must mount with the
                // channel's real sfu_mode and permissions.
                list = await queryClient.fetchQuery({ queryKey: keys.channels(serverId), queryFn: () => listChannels(serverId), staleTime: 0 });
            } catch {
                return { ok: false, error: "couldn't reach the server" };
            }
            const target = list.find(c => c.id === channelId && c.channel_type === 1);
            if (!target) return { ok: false, error: 'no such voice channel' };
            if (!hasPerm(target.my_permissions, PERM.CONNECT)) return { ok: false, error: 'you may not join that channel' };
            if (currentVoiceChannelRef.current?.id !== target.id) joinVoiceChannel(target);
            return { ok: true };
        },
    }), [queryClient, joinVoiceChannel]);
    useEffect(() => { notifyEmbedChanged(); }, [servers, currentServer?.id, currentVoiceChannel?.id, currentUserId]);

    const moveOwnCallHere = useCallback((call: OwnVoiceState) => {
        const serverId = call.serverId;
        const channelId = call.channelId;
        if (!serverId || channelId === null) {
            showToast("Couldn't find that voice channel.");
            return;
        }
        queryClient.fetchQuery({
            queryKey: keys.channels(serverId),
            queryFn: () => listChannels(serverId),
            staleTime: 0,
        }).then((list: Channel[]) => {
            const target = list.find(c => c.id === channelId);
            if (!target) {
                showToast("Couldn't find that voice channel.");
                return;
            }
            // The call arrives as the other device left it: muted if it was,
            // deafened if it was (the server relays what that device last
            // reported). Read at the press, from the call the banner showed.
            const movedWith = carriedFromOtherDevice({ supported: true, state: call }) ?? undefined;
            // Never yank a device that joined something meanwhile.
            setCurrentVoiceChannel(prev => prev ?? (movedWith ? { ...target, movedWith } : target));
        }).catch((err: unknown) => {
            console.error('Move here: failed to resolve the channel:', err);
            showToast("Couldn't reach the server — try again in a moment.");
        });
    }, [queryClient, showToast]);

    // Cross-channel message ping: the backend notifies every online server
    // member (except the author) on each new channel message. Sound it unless
    // the server or channel is muted, or it's the channel already on screen
    // (you're looking at it). playMessageSound self-gates on the `message`
    // setting. Re-registers on channel switch so the "active channel" check
    // uses the current selection.
    useEffect(() => {
        const handleMessageNotification = (msg: ServerMessage) => {
            const p = msg.payload as {
                server_id: string; channel_id: number;
                message_id: string; author: { id: number; username: string };
            };
            if (p.author.id === currentUserId) return;
            // No toast/blip for people you blocked.
            if (isBlocked(p.author.id)) return;
            // "You're looking at it" requires the CHAT to actually be on screen.
            // currentChannel keeps pointing at the last text channel while the
            // voice or stream view owns the main area, so in a call every
            // message to that channel was silently swallowed — the reported
            // "text messages in voice make no noise". The friends dashboard and
            // the checklists board cover the chat for the same reason.
            const chatOnScreen = viewMode === 'chat' && !showFriendsPanel && !showAllChecklists && !notesOnScreen;
            // isServerQuiet: 'nothing' AND 'mentions only' both silence the
            // GENERIC blip/toast — under mentions-only, the mention sound (the
            // open-channel ChatMessage path) is what still pings.
            const muted = isServerQuiet(p.server_id) || isChannelMuted(p.channel_id);
            // A desktop notification is for when you are NOT here at all, so it
            // is judged on window focus rather than on which channel is open —
            // and it is content-free, because messages are E2EE and a toast is
            // rendered by the OS on a lock screen.
            const cachedChannels = queryClient.getQueryData<Channel[]>(keys.channels(p.server_id));
            const server = queryClient.getQueryData<Server[]>(keys.servers)?.find(s => s.id === p.server_id);
            const notified = notifyNewMessage({
                title: `${p.author.username} sent a message`,
                isOwn: false,           // already returned above if it were ours
                isMuted: muted,
                // Android: collapse per server, tap lands on that server (or on the
                // channel, when a mode leaves no row for it there).
                notifyKey: `chan:${p.server_id}`,
                nav: notificationNav(p.server_id, p.channel_id, cachedChannels, server?.active_mode_id),
                onActivate: () => openChannelRef.current(p.channel_id, p.server_id),
                // Desktop and web: one notification per CHANNEL that keeps
                // count (api/notifyGroups.ts).
                group: {
                    key: channelGroupKey(p.server_id, p.channel_id),
                    kind: 'channel',
                    where: channelWhere(cachedChannels?.find(c => c.id === p.channel_id)?.name, server?.name),
                    author: p.author.username,
                    messageId: p.message_id,
                },
            });
            if (chatOnScreen && currentChannel?.id === p.channel_id) return;
            // Rail bubble: live nudge for anything not on screen. Deliberately
            // NOT behind the mute gate — the render suppresses muted servers,
            // so unmuting shows the truth without a refetch.
            bumpServerUnread(p.server_id, p.channel_id);
            if (muted) return;
            // A message that only updated its conversation's notification, in
            // a conversation that is going on while you are away, makes no
            // sound either: the burst's first one did.
            // Nor does one of a pile landing as the app comes back, after
            // the pile's first (messageToastStack.ts).
            const conversationKey = channelGroupKey(p.server_id, p.channel_id);
            const inReturnPile = joinsReturnPile(conversationKey, Date.now());
            if (!(notified.fire && notified.quiet) && !inReturnPile) playMessageSound();
            // In-app shade — the OS notification's complement (it fires only
            // UNfocused). Content-free by design: messages are E2EE and this
            // cross-channel frame carries none. A pile of a channel's
            // messages landing as the app comes back shares one card that
            // counts them (messageToastStack.ts).
            if (appIsForeground() && loadSettings().messageToasts) {
                const where = channelWhere(cachedChannels?.find(c => c.id === p.channel_id)?.name, server?.name);
                pushMessageToast({
                    title: `${p.author.username} sent a message`,
                    onClick: () => openChannelRef.current(p.channel_id, p.server_id),
                    conversation: {
                        key: conversationKey,
                        summary: (n: number) => ({ title: `${n} new messages`, body: where }),
                    },
                });
            }
        };
        wsClient.on('MessageNotification', handleMessageNotification);
        return () => wsClient.off('MessageNotification', handleMessageNotification);
    }, [currentChannel?.id, currentUserId, viewMode, showFriendsPanel, showAllChecklists, notesOnScreen, queryClient]);

    // Somebody joined a server you are in.
    //
    // Quieter than a message by design: it is news, not something waiting for
    // you, so it never plays the message sound and never raises an in-app
    // toast — an OS notification while you are away, and nothing more. The
    // server's own mute silences it, on the principle that a server you have
    // muted should not find another way to speak.
    useEffect(() => {
        const handleMemberJoined = (msg: ServerMessage) => {
            const p = msg.payload as { server_id: string; user: { id: number; username: string } };
            if (p.user.id === currentUserId) return;   // the server excludes us; belt and braces
            if (isBlocked(p.user.id)) return;
            const serverName = servers.find(s => s.id === p.server_id)?.name;
            notifyNewMessage({
                title: serverName
                    ? `${p.user.username} joined ${serverName}`
                    : `${p.user.username} joined a server`,
                isOwn: false,
                isMuted: isServerQuiet(p.server_id),
                notifyKey: `join:${p.server_id}`,
                nav: `server:${p.server_id}`,
                // A wave of arrivals is one notification per server, too.
                group: {
                    key: joinGroupKey(p.server_id),
                    kind: 'join',
                    where: serverName || 'A server',
                    author: p.user.username,
                },
            });
        };
        wsClient.on('MemberJoined', handleMemberJoined);
        return () => wsClient.off('MemberJoined', handleMemberJoined);
    }, [currentUserId, servers]);

    // Give every member a key they can write and call under: on MemberJoined,
    // and once per server per sign-in for anyone who joined while no holder
    // was online. Text AND voice channels (components/useChannelKeyUpkeep.ts
    // says why voice was missing until 0.9.861). Separate from the
    // notification effect above ON PURPOSE: that one is muted for quiet
    // servers and skips blocked users, and neither should decide whether
    // somebody can speak.
    useChannelKeyUpkeep({ currentUserId, servers, currentServerId: currentServer?.id, channels, channelsFetched });

    // Clear the taskbar/tray unread badge the moment the user comes back —
    // matching the "focused messages don't notify" philosophy, the badge is a
    // latch for "something arrived while you were away". Also cleared on
    // unmount (logout) so a signed-out app never keeps a stale badge.
    //
    // Coming back to the open conversation, pinned at the bottom, reads it a
    // moment later: whatever arrived while away is on screen now
    // (api/conversationReads.ts, `returned`). Not when a click on another
    // conversation's notification brought the window up (that one is read when
    // it opens), and scrolled-up readers and a covered chat keep their unread
    // state. The conversation comes via refs so this effect keeps its one-shot
    // [] deps. Sees the conversation on screen (the effect below keeps it
    // current).
    const seeOnScreenRef = useRef<() => void>(() => { });
    useEffect(() => {
        const clear = () => {
            setUnreadBadge(false);
            // Android: the tray of message notifications is the badge's
            // sibling latch — you are looking at the app now.
            void clearMobileNotifications();
            // Desktop and web: the conversation on screen is seen, so its
            // notification goes (and its count starts again), and every
            // conversation's next message after you leave again pops.
            seeOnScreenRef.current();
            endConversationBursts();
            // Message list on screen AND pinned at the bottom: read, and the
            // account's other devices told, unless the window came up for
            // another conversation's notification.
            readerRef.current?.returned();
        };
        const onVisibility = () => {
            if (document.visibilityState === 'visible' && document.hasFocus()) clear();
        };
        window.addEventListener('focus', clear);
        document.addEventListener('visibilitychange', onVisibility);
        return () => {
            window.removeEventListener('focus', clear);
            document.removeEventListener('visibilitychange', onVisibility);
            setUnreadBadge(false);
            // Signed out: no conversation's notification outlives the session.
            clearAllConversationNotifications();
        };
    }, []);

    // The conversations on screen, as the notification keys name them
    // (api/notifyGroups.ts): the open channel or DM while the chat shows it,
    // and the open server for its join notifications. Seen whenever the
    // window is focused with them in front of you: on every switch here, and
    // on coming back (the listener above). What the window shows behind a
    // game is not seen: that is what the notification is for.
    const onScreenDmId = currentDM?.id ?? null;
    const onScreenChannelId = currentChannel?.id ?? null;
    const onScreenChannelServerId = currentChannel?.server_id ?? null;
    const onScreenServerId = currentServer?.id ?? null;
    useEffect(() => {
        const keysOnScreen: string[] = [];
        const chatView = viewMode === 'chat' && !showFriendsPanel && !showAllChecklists && !notesOnScreen && !showDevicesView;
        if (chatView && onScreenDmId) keysOnScreen.push(dmGroupKey(onScreenDmId));
        else if (chatView && onScreenChannelServerId && onScreenChannelId !== null) {
            keysOnScreen.push(channelGroupKey(onScreenChannelServerId, onScreenChannelId));
        }
        if (onScreenServerId && !onScreenDmId && !showFriendsPanel && !showDevicesView) keysOnScreen.push(joinGroupKey(onScreenServerId));
        // This device's own notifications only: the account's other devices
        // hear of a conversation when it is READ here (api/conversationReads.ts).
        seeOnScreenRef.current = () => { for (const k of keysOnScreen) seeConversation(k); };
        if (appIsForeground()) seeOnScreenRef.current();
    }, [onScreenDmId, onScreenChannelId, onScreenChannelServerId, onScreenServerId, viewMode, showFriendsPanel, showAllChecklists, notesOnScreen, showDevicesView]);

    // Conversation switch: forget the previous tail so the first page lands
    // pinned to the bottom, and drop a stale pill. MUST be declared above the
    // tail effect — layout effects run in declaration order, and inverting
    // them makes a channel switch re-scroll using the old conversation's
    // counters.
    useLayoutEffect(() => {
        lastTailIdRef.current = '';
        lastLenRef.current = 0;
        atBottomRef.current = true;
        // Explicit channel-open anchor (consumed by the tail effect): the old
        // prevLen===0 heuristic was a consumable one-shot — a WS message
        // landing between this reset and the history replace consumed it, the
        // replace then matched tailId===prevTail ("older page prepended") and
        // the view stayed parked at the TOP of the page. This is the "opens
        // on prior messages instead of the latest" bug.
        needsAnchorRef.current = true;
        // A restore captured for the PREVIOUS conversation must never scroll
        // this one (loadOlderMessages racing a switch).
        pendingRestoreRef.current = null;
        currentChannelIdRef.current = currentChannel?.id ?? null;
        currentDmIdRef.current = currentDM?.id ?? null;
        conversationVisitRef.current++;
        setShowJumpLatest(false);
        setMissedCount(0);
        // The pins on screen, or on their way, are the previous channel's: left open,
        // they listed it under this one, and an Unpin there asked this channel to unpin
        // a message of the other's.
        pinsRequestRef.current++;
        setShowPins(false);
    }, [currentChannel?.id, currentDM?.id, currentCollection?.id]);
    // What a read mark here is for (api/conversationReads.ts): the DM, or the
    // channel, by its notification key; a collection is neither. Set with the
    // refs above, before anything that reads it can run.
    const openDmIdForReads = currentDM?.id ?? null;
    const openChannelIdForReads = currentChannel?.id ?? null;
    const openChannelServerForReads = currentChannel?.server_id ?? null;
    useLayoutEffect(() => {
        openConversationRef.current = openDmIdForReads
            ? { key: dmGroupKey(openDmIdForReads), channelId: null }
            : openChannelIdForReads !== null
                ? { key: channelGroupKey(openChannelServerForReads ?? '', openChannelIdForReads), channelId: openChannelIdForReads }
                : null;
        // A DM's history that came before this switch was drawn is read now
        // that it is the open one (openDMConversation); any other switch
        // forgets it.
        const waiting = dmReadOnOpenRef.current;
        dmReadOnOpenRef.current = null;
        if (waiting !== null && openConversationRef.current?.key === waiting) readerRef.current?.read('opened');
    }, [openDmIdForReads, openChannelIdForReads, openChannelServerForReads]);

    // Sticky auto-scroll. Reacts ONLY to a genuinely new tail message:
    //   length unchanged -> in-place edit / task toggle / optimistic-id swap
    //   length shrank    -> a delete
    //   same tail id     -> an older page prepended by loadOlderMessages
    // None of those may move the viewport. The old effect scrolled on EVERY
    // mutation of `messages`, which is why "Load older messages" threw you
    // straight back to the newest one and scrolling up was impossible to hold.
    useLayoutEffect(() => {
        const isDM = !!currentDM;
        const len = isDM ? dmMessages.length : messages.length;
        if (len === 0) { lastLenRef.current = 0; lastTailIdRef.current = ''; return; }
        const tailId = isDM ? dmMessages[len - 1].id : messages[len - 1].id;
        const prevLen = lastLenRef.current;
        const prevTail = lastTailIdRef.current;
        lastLenRef.current = len;
        lastTailIdRef.current = tailId;
        // Channel-open anchor: fires on the FIRST non-empty render after a
        // conversation switch, no matter how the transition interleaved (WS
        // appends during the fetch+decrypt window defeat the prevLen===0
        // heuristic below).
        if (needsAnchorRef.current) {
            needsAnchorRef.current = false;
            scrollToLatest('auto');
            return;
        }
        if (len <= prevLen) return;      // edit / delete / optimistic-id swap
        if (tailId === prevTail) return; // older page prepended
        if (prevLen === 0) { scrollToLatest('auto'); return; } // first page
        const mine = isDM
            ? dmMessages[len - 1].sender_id === currentUserId
            : messages[len - 1].sender.id === currentUserId;
        // Your own message always pulls you down; someone else's only if you
        // were already at the bottom.
        if (mine || atBottomRef.current) { scrollToLatest('auto'); return; }
        setShowJumpLatest(true);
        setMissedCount(n => n + (len - prevLen));
    }, [messages, dmMessages, currentDM, currentUserId, scrollToLatest]);

    // Older-page prepend: keep the reading position exactly where it was.
    useLayoutEffect(() => {
        const el = messagesContainerRef.current;
        if (!el || pendingRestoreRef.current == null) return;
        el.scrollTop = el.scrollHeight - pendingRestoreRef.current;
        pendingRestoreRef.current = null;
    }, [messages]);

    // Returning to the message list from a view that shared this container
    // (voice stage, stream, checklist, dashboard — all of which clamp
    // scrollTop to 0) re-renders the SAME conversation, so neither the switch
    // reset nor the tail effect fires — re-anchor here. Unconditionally on the
    // false→true transition: those views keep the scroller at 0, so there is
    // no reading position to preserve, and gating on atBottomRef meant a ref
    // poisoned by a scroll in the other view could never recover (the old
    // "clicking a text channel doesn't bring me to the latest message").
    const prevShowingListRef = useRef(showingMessageList);
    useLayoutEffect(() => {
        const was = prevShowingListRef.current;
        prevShowingListRef.current = showingMessageList;
        if (showingMessageList && !was) {
            atBottomRef.current = true;
            // Deliberately NOT arming needsAnchorRef here: `messages` does not
            // change on this transition, so nothing would consume the flag now
            // — it would sit armed until an unrelated later mutation (a new
            // message, an older-page prepend) and force-scroll the user to the
            // bottom mid-read. scrollToLatest alone does the anchoring.
            scrollToLatest('auto');
        }
    }, [showingMessageList, scrollToLatest]);

    // Late-loading media (lazy <img> in MessageContent, LinkPreview cards)
    // grows the list AFTER the effects above ran and would strand the view
    // short of the bottom. `load` does not bubble — listen in CAPTURE phase.
    // Content that grows WITHOUT a load event (text-only link-preview cards,
    // decrypted-attachment swaps) is covered by a ResizeObserver over the
    // container's children. The same observer watches the container ITSELF:
    // the soft keyboard, a line more in the message box, the typing indicator
    // or the reply banner shrink it from the bottom, and the newest message
    // slid under the box (repinOnResize says what was measured); that change
    // moves only a list that was at its very end (or Jump to latest's scroll
    // on its way there, until it has got there: scrollToEnd), never a
    // reader a notch up. Depends on isLoading because the
    // component early-returns before the container exists, so a [] dep would
    // bind to a null ref forever. Only a change that MOVES the list re-pins it
    // (repinOnResize): one that moves nothing must not pull back a reader who
    // has just scrolled up less than AT_BOTTOM_SLOP.
    useEffect(() => {
        const el = messagesContainerRef.current;
        if (!el || !showingMessageList) return;
        const repin = repinOnResize(el, () => atBottomRef.current, pinning.heading);
        el.addEventListener('load', repin, true);
        el.addEventListener('error', repin, true);
        const ro = new ResizeObserver(repin);
        ro.observe(el);
        for (const child of el.children) ro.observe(child);
        const mo = new MutationObserver((muts) => {
            for (const m of muts) {
                m.addedNodes.forEach((n) => { if (n instanceof Element) ro.observe(n); });
            }
            repin();
        });
        // subtree: an <img> inserted DEEP inside an existing row (AuthedImg
        // renders null until its authed fetch resolves) must also repin —
        // childList alone only sees direct children of the scroller.
        mo.observe(el, { childList: true, subtree: true });
        return () => {
            el.removeEventListener('load', repin, true);
            el.removeEventListener('error', repin, true);
            ro.disconnect();
            mo.disconnect();
        };
        // Gated on the view: this container is SHARED with the checklist and
        // dashboard views, whose task thumbnails decrypt asynchronously — each
        // one fired `load` and slammed those lists to the bottom while the user
        // was reading the top. The observers keep the same gate (plus the
        // atBottomRef check inside repin) for exactly that reason.
    }, [isLoading, showingMessageList, pinning]);

    // Open/close the pinned-messages panel, decrypting each pin's content.
    // The answer can land after the person has moved on: another channel, or
    // Friends, Devices or Notes over this one. It opened the panel there anyway
    // (over those views, or on a phone holding Back for a panel nobody could
    // see), so an answer is used only while it is still the newest request
    // (pinsRequestRef goes up on every press, switch and cover) for the channel
    // still open.
    const togglePins = async () => {
        const request = ++pinsRequestRef.current;
        if (showPins) { setShowPins(false); return; }
        if (!currentChannel) return;
        const chanId = currentChannel.id;
        const stillWanted = () => request === pinsRequestRef.current && currentChannelIdRef.current === chanId;
        try {
            const pins = await listPinnedMessages(chanId);
            const decrypted = await Promise.all(
                pins.map(async (p) => ({ ...p, content: await decryptChannelContent(chanId, p.content, p.user_id) }))
            );
            if (!stillWanted()) return;
            setPinnedMessages(decrypted);
            setShowPins(true);
        } catch (err) {
            console.error('Failed to load pinned messages:', err);
            if (!stillWanted()) return;
            tellUser('Could not load pinned messages. Check your connection and try again.');
        }
    };

    const handleUnpin = async (messageId: string) => {
        if (!currentChannel) return;
        try {
            await unpinMessage(currentChannel.id, messageId);
            setPinnedMessages(prev => prev.filter(p => p.id !== messageId));
        } catch (err) {
            console.error('Failed to unpin:', err);
            tellUser('Could not unpin that message. Please try again.');
        }
    };

    // Load an older page of messages (pagination) and prepend them.
    const loadOlderMessages = async () => {
        if (!currentChannel || loadingOlder || messages.length === 0) return;
        setLoadingOlder(true);
        // A switch during the fetch/decrypt awaits must abandon this page:
        // prepending channel A's history into channel B (and the stale
        // pendingRestore scroll that followed) was one of the "opens on prior
        // messages" paths.
        const chanId = currentChannel.id;
        try {
            const oldest = messages[0];
            // Echo the server's cursor string verbatim when we have it —
            // rebuilding from the seconds float loses microsecond precision
            // and the strict `<` predicate then skips same-ms boundary rows.
            const before = oldest.created_at ?? new Date(oldest.timestamp * 1000).toISOString();
            const raw = await getMessages(chanId, 50, before);
            const older = await decryptChannelMessages(chanId, raw);
            if (currentChannelIdRef.current !== chanId) return;
            if (older.length === 0) return;
            const olderDisplay: DisplayMessage[] = older.map((m: ApiMessage) => ({
                id: m.id,
                sender: { id: m.user_id, username: m.username },
                content: m.content,
                timestamp: parseServerTimestampSecs(m.created_at),
                created_at: m.created_at,
                reply_to_id: m.reply_to_id,
                is_task: m.is_task,
                is_completed: m.is_completed,
                parent_message_id: m.parent_message_id,
                encState: m.encState,
                clip_consent: m.clip_consent ?? undefined,
            }));
            // Anchor the reading position: record the distance from the
            // bottom now, and restore it after the prepend commits (see the
            // layout effect) so the page you were reading doesn't jump.
            const scroller = messagesContainerRef.current;
            if (scroller) pendingRestoreRef.current = scroller.scrollHeight - scroller.scrollTop;
            setMessages(prev => {
                const existing = new Set(prev.map(m => m.id));
                const deduped = olderDisplay.filter(m => !existing.has(m.id));
                return [...deduped, ...prev];
            });
        } catch (err) {
            console.error('Failed to load older messages:', err);
            tellUser('Could not load older messages. Check your connection and try again.');
        } finally {
            setLoadingOlder(false);
        }
    };

    const handleSend = async (e: FormEvent) => {
        e.preventDefault();
        if (!currentUser) return;
        // Never mid-upload — sending then would ship without the file just
        // attached. SAY SO: the Enter path has no other feedback, and a
        // silently swallowed keypress reads as "send is broken".
        if (pendingAttachments.some(a => a.status === 'uploading')) {
            showToast('Waiting for the upload to finish — your message will keep its attachment.');
            return;
        }
        // Nonempty text or a ready attachment.
        if (!canSendComposer(input, pendingAttachments)) return;
        if (!canSendHere) return; // SEND_MESSAGES denied on this channel

        const text = input.trim();
        const timestamp = Date.now() / 1000;
        const replyToMessage = replyingTo;

        // Handle /nick command (typed text only; chips stay put)
        if (text.startsWith('/nick ') && currentServer) {
            const nickname = text.slice(6).trim();
            setInput('');
            try {
                await setServerNickname(currentServer.id, nickname || null);
                await queryClient.invalidateQueries({ queryKey: keys.members(currentServer.id) });
            } catch (err) {
                console.error('Failed to set nickname:', err);
                // The command already cleared the input, so silence here loses
                // what the user typed AND tells them nothing.
                tellUser('Could not set your nickname. You may not have permission on this server.');
            }
            return;
        }

        if (text === '/nick' && currentServer) {
            setInput('');
            try {
                await setServerNickname(currentServer.id, null);
                await queryClient.invalidateQueries({ queryKey: keys.members(currentServer.id) });
            } catch (err) {
                console.error('Failed to clear nickname:', err);
                tellUser('Could not clear your nickname. Please try again.');
            }
            return;
        }

        // Nowhere to send it, as while a new server's list is on its way and the
        // header says "No channel selected". Everything below empties the box, so
        // this comes first. SAY SO, like the upload above.
        if (!currentDM && !currentChannel) {
            showToast('No channel is open yet. Your message is still in the box.');
            return;
        }

        // Typed text + the ready chips' markdown, built ONLY now — the
        // sovereign-enc hrefs (which carry file keys) never touch the textarea.
        const content = buildOutgoingContent(input, pendingAttachments);
        const unsent: UnsentMessage = {
            text: input,
            chips: pendingAttachments.filter(a => a.status === 'ready'),
            replyTo: replyToMessage,
            channelId: currentChannel?.id ?? null,
            dmId: currentDM?.id ?? null,
            visit: conversationVisitRef.current,
            where: currentDM ? `your conversation with ${currentDM.other_username}` : `#${currentChannel?.name ?? ''}`,
        };

        setInput('');
        setReplyingTo(null); // Clear reply state
        // The message took the ready uploads; failed chips stay for retry.
        takeSentAttachments();

        // The answer to this send can outlive the session: a request or a ten second wait
        // still running when they sign out. What is said then would stay on the screen
        // for whoever signs in next, their words included. Asked of the token, not of
        // Chat having gone: leaving it for an invite link is no reason to lose the words.
        const stillSignedIn = () => currentUserIdFromToken() === currentUserId;

        // Handle DM messages
        if (currentDM) {
            const optimisticDMMessage = {
                id: `local_${timestamp}_${currentUserId}`,
                conversation_id: currentDM.id,
                sender_id: currentUserId,
                sender_username: currentUser.username,
                sender_display_name: null, // JWT doesn't include display_name
                content: content,
                created_at: new Date().toISOString(),
            };
            setDmMessages(prev => [...prev, optimisticDMMessage]);
            unsentDmsRef.current.set(optimisticDMMessage.id, unsent);

            // Encrypt for the recipient, then send via WebSocket for realtime
            // delivery. The optimistic bubble above already shows our plaintext.
            // encryptDMContent fails CLOSED (audit H4): if the recipient's key is
            // unavailable / changed it throws instead of sending plaintext, so
            // drop the optimistic bubble and surface why the send was blocked.
            try {
                // DMs persist ONLY through the WS path (no REST fallback), and
                // wsClient.send() silently NO-OPS when the socket isn't OPEN —
                // it cannot throw. Without these guards a DM typed during a
                // reconnect window (laptop wake, wifi blip, a deploy; the
                // backoff grows to 30s) was encrypted, handed to a no-op and
                // lost, while the optimistic bubble stayed on screen with no
                // error. Silent data loss on the primary private path.
                //
                // Checked twice because the socket can drop DURING encryption.
                // Same guard ForwardModal.tsx already uses for the same reason;
                // this composer never got it.
                if (!wsClient.isConnected) throw new OfflineSendError();
                const wire = await encryptDMContent(content, currentDM.other_user_id);
                if (!wsClient.isConnected) throw new OfflineSendError();
                unsent.wire = wire;
                unsent.wentAt = Date.now();
                wsClient.sendDirectMessage(currentDM.other_user_id, wire);
                // Replying reads it, as in a channel (api/conversationReads.ts).
                if (openConversationRef.current?.key === dmGroupKey(currentDM.id)) readerRef.current?.read('sent');
            } catch (err) {
                console.error('Failed to send DM:', err);
                setDmMessages(prev => prev.filter(m => m.id !== optimisticDMMessage.id));
                unsentDmsRef.current.delete(optimisticDMMessage.id);
                if (!stillSignedIn()) return;
                tellUser(giveBackUnsent(
                    unsent,
                    err instanceof OfflineSendError
                        ? 'Not connected — reconnecting. Try again in a moment.'
                        : err instanceof SecureSendError
                            ? err.message
                            : 'Message failed to send. Check your connection and try again.',
                ));
            }
            return;
        }

        // Handle server channel messages (one is open, by the check above: this is for the compiler)
        if (!currentChannel) return;

        // Optimistic update - add message to local state immediately
        const optimisticMessage: DisplayMessage = {
            id: `local_${timestamp}_${currentUserId}`,
            sender: { id: currentUserId, username: currentUser.username },
            content: content,
            timestamp: timestamp,
            reply_to_id: replyToMessage?.id,
            reply_to: replyToMessage ? {
                id: replyToMessage.id,
                username: replyToMessage.sender.username,
                content: replyToMessage.content,
            } : undefined,
            is_task: isTaskMode,
            is_completed: false,
        };
        setMessages(prev => [...prev, optimisticMessage]);
        unconfirmedSendsRef.current.add(optimisticMessage.id);

        // Save to database via REST API (encrypted under the channel group key).
        // The backend broadcasts the stored wire content to the channel room, so
        // peers receive it in real time without a duplicate client-side WS send
        // (which would double-deliver) — and a REST failure never leaks a
        // plaintext fallback over the socket.
        try {
            const sent = await sendChannelMessageEncrypted(currentChannel.id, content, replyToMessage?.id, isTaskMode);
            unconfirmedSendsRef.current.delete(optimisticMessage.id);
            // This message ended their "is typing" on every screen (typingIndicator.ts
            // clearTyper), so the next key pings at once: the 3 s throttle, counting
            // from the ping before it, hid someone typing straight on for up to 3 s.
            // Only now, answered: the server sent the message to the room before it
            // answered, so this ping reaches everyone after it. Reset before the
            // request, a ping could get there first and be wiped by the message.
            lastTypingSent.current = 0;
            // The WS echo can land BEFORE this response (the server broadcasts
            // before serializing the reply) and may have already adopted
            // sent.id into the bubble — in that case drop the stale optimistic
            // row instead of minting a duplicate id.
            setMessages(prev => prev.some(m => m.id === sent.id)
                ? prev.filter(m => m.id !== optimisticMessage.id)
                : prev.map(m => m.id === optimisticMessage.id ? { ...m, id: sent.id } : m));
            if (isTaskMode) setIsTaskMode(false); // Reset task mode after sending
            // Replying is unambiguous proof of presence: read it (the cursor,
            // so the badge for this channel clears instead of re-lighting on
            // the next unread poll, and the account's other devices told), if
            // it is still the one open (api/conversationReads.ts, 'sent').
            if (openConversationRef.current?.channelId === currentChannel.id) readerRef.current?.read('sent');
        } catch (error) {
            console.error('Failed to save message:', error);
            // A lost RESPONSE is not a rejected write: on a network-level
            // failure the server may well have persisted the message (common
            // on mobile right after a large upload saturated the uplink), and
            // the WS echo will adopt the bubble when it arrives. Only a
            // definitive server refusal deletes it immediately — but silence
            // is not an option either: if NOTHING confirms the bubble within
            // a grace window (echo lost too, genuinely offline), take it down
            // and say so, or the user walks away believing it sent.
            if (isNetworkError(error)) {
                setTimeout(() => {
                    // A bubble gone from the list normally means the echo took it.
                    // Not if the person has been to another conversation since: that
                    // replaced the list, and the echo may never come to a room they
                    // left. There the record of the echo is what says.
                    const neverEchoed = unconfirmedSendsRef.current.delete(optimisticMessage.id);
                    const listReplaced = conversationVisitRef.current !== unsent.visit;
                    let stillUnconfirmed = listReplaced && neverEchoed;
                    setMessages(prev => {
                        if (prev.some(m => m.id === optimisticMessage.id)) stillUnconfirmed = true;
                        return prev.filter(m => m.id !== optimisticMessage.id);
                    });
                    setTimeout(() => {
                        if (stillUnconfirmed && stillSignedIn()) {
                            // Ten seconds on, the person may be anywhere, and this is the
                            // only copy of what they wrote: the composer gets it back, and
                            // the notice waits for them. Nothing confirmed it landed, and
                            // nothing says it did not.
                            leaveNotice(giveBackUnsent(unsent, 'Message failed to send. Check your connection and try again.', { mayHaveLanded: true }));
                        }
                    }, 0);
                }, 10_000);
                return;
            }
            // Surface the failure instead of silently keeping a phantom message.
            // A SecureSendError (fail-closed E2EE, audit H4) carries a specific,
            // actionable reason — show it verbatim.
            unconfirmedSendsRef.current.delete(optimisticMessage.id);
            setMessages(prev => prev.filter(m => m.id !== optimisticMessage.id));
            if (!stillSignedIn()) return;
            tellUser(giveBackUnsent(unsent, error instanceof SecureSendError ? error.message : 'Message failed to send. Check your connection and try again.'));
        }
    };

    // Quote a message into the composer (a "> " markdown blockquote).
    // No-op in collection view: the composer is unmounted there, so the text
    // would silently persist and later leak into another channel's composer.
    const handleQuote = (content: string) => {
        if (currentCollection) return;
        // Quote what a reader SEES: an attachment becomes its label ("Image:
        // photo.png"), never its ref. The old key-stripped ref was a dead link
        // that also put `sovereign-enc:<id>?m=…` in the composer. (audit LOW
        // still holds: no key reaches the composer.)
        // A spoiler keeps its bars here, and only here: this copies the message into the box, and the
        // bars are what make the quote a spoiler too (every other preview hides the words).
        const quoted = formatQuote(messagePreviewText(content, undefined, { spoilers: 'keep' }));
        setInput(prev => prev && !prev.endsWith('\n') ? `${prev}\n${quoted}` : prev + quoted);
        inputRef.current?.focus();
    };

    // Channel id a message's own-message actions should target — collection
    // view rows carry their own channelId, the single-channel view falls back
    // to the open channel. Null/undefined = no channel context (e.g. DMs).
    const messageChannelId = (msg: DisplayMessage) => msg.channelId ?? currentChannel?.id;

    // Own-message actions shared by the hover toolbar and the context menu so
    // the two entry points can't drift apart.
    const editOwnMessage = async (msg: DisplayMessage) => {
        const channelId = messageChannelId(msg);
        if (!channelId) return;
        // Edit the TEXT; the attachments ride along untouched. Prefilling the
        // raw content put each file's key and fetch capability in the box and
        // let one stray keystroke break the attachment.
        const { text, refs } = splitEditableContent(msg.content);
        const edited = await askText(refs.length ? 'Edit message (attachments are kept):' : 'Edit message:', text);
        if (edited === null || edited === text) return;
        const newContent = joinEditedContent(edited, refs);
        if (newContent && newContent !== msg.content) {
            try {
                // Encrypt the edit under the current channel-key epoch, exactly like
                // a fresh send — a raw-plaintext PATCH would defeat E2EE for the
                // edited message. (audit H3)
                await editChannelMessageEncrypted(channelId, msg.id, newContent);
                // encState must be re-set, not inherited: editing a message
                // that arrived as LEGACY plaintext re-sends it ENCRYPTED (the
                // call above always seals), so carrying the old 'legacy' state
                // through the spread would leave a now-false "Not encrypted"
                // badge on a message that is, at this point, encrypted.
                setMessages(prev => prev.map(m =>
                    m.id === msg.id ? { ...m, content: newContent, edited: true, encState: 'secure' as const } : m
                ));
            } catch (err) {
                console.error('Failed to edit:', err);
                // A 409 carries the server's own explanation (an envelope-version
                // refusal, or the body changed underneath the edit) — show it.
                const explained = err instanceof SecureSendError || (err instanceof ApiError && err.status === 409);
                tellUser(explained ? (err as Error).message : 'Failed to edit message. Please try again.');
            }
        }
    };

    // "Delete for Me": purely local, works on ANY persisted message (channel
    // or DM, yours or not). No confirm — the toast IS the undo affordance,
    // scoped to the toast's own 6s lifetime; after that the hide is permanent
    // for this account+device (the message still exists for everyone else).
    const hideMessageForMe = (messageId: string) => {
        hideMessage(messageId);
        pushMessageToast({
            title: 'Message hidden for you',
            body: 'It still exists for everyone else. Click to undo.',
            onClick: () => unhideMessage(messageId),
        });
    };

    // Re-render when the hidden set changes (this account, any tab).
    const [, setHiddenRev] = useState(0);
    useEffect(() => {
        const bump = () => setHiddenRev(r => r + 1);
        window.addEventListener('hiddenMessagesChanged', bump);
        return () => window.removeEventListener('hiddenMessagesChanged', bump);
    }, []);

    // Filtered BEFORE grouping/date-divider logic, so hiding a run's first
    // message regroups its neighbours instead of leaving orphaned headers.
    const visibleMessages = messages.filter(m => !isMessageHidden(m.id));
    const visibleDmMessages = dmMessages.filter(m => !isMessageHidden(m.id));

    // Someone deleted a message — drop it from every surface still rendering
    // it. ALWAYS registered (not inside the channel-scoped effect): message
    // ids are globally unique, so pruning needs no channel gate, and gating on
    // currentChannel silently excluded the collection view, which renders rows
    // from several channels with currentChannel null. (Collection view still
    // only receives events for rooms this client joined — the same refresh-on-
    // reopen limitation live ChatMessage delivery has there.)
    useEffect(() => {
        const handleMessageDeleted = (msg: ServerMessage) => {
            const payload = msg.payload as { channel_id: number; message_id: string };
            setMessages(prev => prev.filter(m => m.id !== payload.message_id));
            setPinnedMessages(prev => prev.filter(p => p.id !== payload.message_id));
            setSearchOutcome(prev => prev === null ? prev : {
                ...prev,
                hits: prev.hits.filter(h => h.id !== payload.message_id),
            });
        };
        wsClient.on('MessageDeleted', handleMessageDeleted);
        return () => wsClient.off('MessageDeleted', handleMessageDeleted);
    }, []);

    // Deletes for EVERYONE. Allowed for the author, and — matching the server
    // rule that has always existed — for a Manage Messages holder in this
    // channel; the confirm names the author on the moderator path so nobody
    // moderates a message they misread as their own.
    const deleteMessageForEveryone = async (msg: DisplayMessage) => {
        const channelId = messageChannelId(msg);
        if (!channelId) return;
        const own = msg.sender.id === currentUserId;
        const ask = own
            ? 'Delete this message for everyone?'
            : `Delete this message by ${msg.sender.username} for everyone?`;
        if (!await askConfirm(ask)) return;
        try {
            await deleteMessageApi(channelId, msg.id);
            setMessages(prev => prev.filter(m => m.id !== msg.id));
        } catch (err) {
            console.error('Failed to delete:', err);
            tellUser('Could not delete that message. Please try again.');
        }
    };

    const pinOwnMessage = async (msg: DisplayMessage) => {
        const channelId = messageChannelId(msg);
        if (!channelId) return;
        try {
            await pinMessage(channelId, msg.id);
            // Never a dialog, on any platform: nobody should have to answer every pin.
            leaveNotice('Message pinned.', { brief: true });
        } catch (err) {
            console.error('Failed to pin:', err);
            // Success already says so; staying silent only on FAILURE was the
            // worst of both — the user learns nothing went wrong.
            tellUser('Could not pin that message. You may not have permission.');
        }
    };

    // Open the Friends dashboard on its Tasks view — the rail's Notes button.
    // Personal lists (including "Notes to self") and the cross-server board
    // all live there now.
    const openTasksView = () => {
        setFriendsTab('tasks');
        setShowFriendsPanel(true);
        setShowDevicesView(false);
        setShowNotesView(false);
        setShowAllChecklists(false);
        setShowChecklist(false); // channel drawer would otherwise keep covering
        if (isMobile) setMobilePanel('chat');
    };

    // Púca Notes inside the desktop app: the rail's "Tasks & notes" there,
    // and where "Saved to …" leads. Opened into the dashboard slot beside the
    // rail as Devices is; mounted the first time and kept from then on.
    const openNotesView = () => {
        setNotesOpened(true);
        setShowNotesView(true);
        setShowFriendsPanel(false);
        setShowDevicesView(false);
        setShowAllChecklists(false);
        setShowChecklist(false); // the channel drawer would cover it
    };
    // Its rail button again: to the channel or conversation under it, not
    // back to the Tasks view or a server's All Checklists board Notes
    // covered. With neither under it, the home dashboard, on the tab it was
    // showing (Tasks included), as leaving Devices does (leaveDevicesView);
    // otherwise the auto-select effect would pick a server the person never
    // chose.
    const leaveNotesView = () => {
        setShowNotesView(false);
        if (!currentServer && !currentDM) setShowFriendsPanel(true);
    };

    // The Tasks view, opened on its Reminders tab: what a clicked due-item
    // notification wants. The tab is asked for BEFORE the view opens, because
    // opening it is what mounts it (api/tasksViewIntent.ts); the event the
    // dispatcher also fires covers a Tasks view already on screen.
    //
    // ONLY when it is not already up: a mounted TasksView answers that event
    // itself, and the handover is a one-slot module — a request nobody is
    // about to read would sit there until some unrelated later open of Tasks
    // spent it and jumped to Reminders out of nowhere.
    const openRemindersView = (dueIds: number[] = []) => {
        if (!(showFriendsPanel && friendsTab === 'tasks')) requestTasksTab('reminders', dueIds);
        openTasksView();
    };

    // Due-time task reminders: the loop lives for the whole session (Chat is
    // the app shell), and a clicked reminder toast lands on the Reminders tab
    // — the grouped list of what is due, not the All-tasks board.
    // The handler goes through a ref so the mount-only effect never holds a
    // stale closure. See api/taskReminders.ts for why reminders are
    // client-side (no push transport; content is E2EE).
    // ONE event name, 'sovereign:open-reminders', settled at the integration
    // merge: every due-item tap — web, desktop and the Notes phone app —
    // raises it, and it carries the due ids so the Reminders tab can flash
    // the one item (api/desktopNotify.ts, notes/native/useNativeReminders).
    const openRemindersViewRef = useRef(openRemindersView);
    useEffect(() => { openRemindersViewRef.current = openRemindersView; });
    useEffect(() => {
        const stopReminders = startTaskReminders();
        const onOpenReminders = (ev: Event) => {
            const ids = (ev as CustomEvent).detail?.ids;
            openRemindersViewRef.current(Array.isArray(ids) ? ids.map(Number) : []);
        };
        window.addEventListener('sovereign:open-reminders', onOpenReminders);
        return () => {
            stopReminders();
            window.removeEventListener('sovereign:open-reminders', onOpenReminders);
        };
    }, []);

    // A sticky note's Open in Notes, Ctrl+H or Ctrl+F (components/sticky/):
    // the Notes view, in the desktop app. Elsewhere nothing raises it.
    const openNotesViewRef = useRef(openNotesView);
    useEffect(() => { openNotesViewRef.current = openNotesView; });
    useEffect(() => {
        const onOpenNotes = () => openNotesViewRef.current();
        window.addEventListener('sovereign:open-notes', onOpenNotes);
        return () => window.removeEventListener('sovereign:open-notes', onOpenNotes);
    }, []);

    // Open a DM conversation. DMs live in the home/DM view, never inside a
    // server — the sidebar keeps the Friends/Tasks nav + DM list (HomeSidebar)
    // so only the main content swaps to the conversation. Every DM entry
    // point (Friends panel, member popup, context menu, home sidebar) goes
    // through here so they can't drift apart again.
    const openDMConversation = (conversation: DMConversation) => {
        // Launcher ranking for this conversation's long-press shortcut
        // (Android only; a no-op everywhere else).
        reportConversationShortcutUsed(`dm:${conversation.id}`);
        setCurrentServer(null);
        setCurrentDM(conversation);
        setCurrentChannel(null);
        setCurrentCollection(null); // the composer is gated on !currentCollection
        setDmMessages([]); // clear the previous conversation while this one loads
        setShowFriendsPanel(false);
        setShowDevicesView(false);
        setShowNotesView(false);
        setShowAllChecklists(false); // board would otherwise cover the DM
        // Keep a live stream visible as a movable PiP rather than a full stage.
        if (getSelectedStreams().length > 0) setShowPip(true);
        setViewMode('chat'); // leave stream view if it was up
        if (isMobile) setMobilePanel('chat');
        // Staleness guard: on a fast A→B switch, A's slower fetch must not
        // land its messages under B's header.
        openDMFetchRef.current = conversation.id;
        dmReadOnOpenRef.current = null;
        // Vouch for this account's DM signing key to the other side (once per
        // conversation per run) — what lets THEM send us v4 (dmKeys.ts).
        void ensureSignAttestation(conversation.id, conversation.other_user_id);
        getDMMessages(conversation.id)
            .then(msgs => decryptDMMessages(msgs, conversation.other_user_id))
            .then(msgs => {
                if (openDMFetchRef.current !== conversation.id) return;
                setDmMessages(msgs);
                // Read, by the read rule (api/conversationReads.ts), as a
                // channel's history load is: the account's other devices
                // take its notification away. Only as THIS conversation: the
                // switch to it is not drawn yet when it was asked for outside
                // React (a notification's click, an Android tap) and the
                // history came first, and the reader would read the one
                // before it, so it is read once the switch lands.
                const key = dmGroupKey(conversation.id);
                if (openConversationRef.current?.key === key) readerRef.current?.read('opened');
                else dmReadOnOpenRef.current = key;
            })
            .catch(err => console.error('Failed to load DM messages:', err));
    };

    // "Find or start a conversation" in the home sidebar picked a user.
    const startDMWithUser = (user: SearchUserResult) => {
        startDMConversation(user.id)
            .then(conv => {
                setHomeSearchQuery(''); // only clear once it worked
                openDMConversation(conv);
            })
            .catch(err => {
                console.error('Failed to start DM:', err);
                // A 403 is a standing refusal with its reason in the body (the
                // recipient only accepts DMs from friends and server-mates, or
                // a block); offering "try again" for it sends the user in
                // circles. Show what the server said, and the remedy.
                const refusal = err instanceof ApiError && err.status === 403 && err.message
                    ? `${err.message}. Send them a friend request, or join a server they are in.`
                    : null;
                tellUser(refusal ?? 'Could not start that conversation. You may be offline.');
            });
    };

    const handleChannelClick = (channel: Channel) => {
        setShowAllChecklists(false); // selecting a channel exits the All-checklists board
        setShowFriendsPanel(false); // the Friends dashboard otherwise keeps covering the channel
        setShowDevicesView(false); // same reason — it shares the dashboard slot
        setShowNotesView(false);
        if (channel.channel_type === 0) { // Text channel
            // If watching streams, switch to PiP mode instead of fully switching away
            const hasStreams = getSelectedStreams().length > 0;
            if (hasStreams && viewMode === 'stream') {
                setShowPip(true);
            }
            setViewMode('chat');
            setCurrentChannel(channel);
            setCurrentCollection(null); // Clear collection view
            // Leave any open DM — otherwise handleSend keeps routing messages to
            // the DM even though the user is now looking at a channel.
            setCurrentDM(null);
            // Clear only when actually CHANGING channel: the history loader is
            // keyed on currentChannel.id, so clicking the already-open channel
            // used to clear and never refetch — a blank list until you switched
            // away and back. (The setters above must still run: re-clicking the
            // channel while a DM/collection is displayed re-routes the view.)
            if (currentChannel?.id !== channel.id) {
                setMessages([]); // Clear messages while loading new channel
            }
            if (isMobile) setMobilePanel('chat');
        } else if (channel.channel_type === 1) { // Voice channel
            if (currentVoiceChannel?.id === channel.id) {
                // Already connected — open the persistent voice view in the
                // main area (leaving is only via the hang-up button, clicking
                // the channel again must never disconnect).
                setViewMode('voice');
                if (isMobile) setMobilePanel('chat');
            } else {
                joinVoiceChannel(channel);
            }
        } else if (channel.channel_type === 2) { // Collection (category)
            // Show unified view of all subchannels
            const hasStreams = getSelectedStreams().length > 0;
            if (hasStreams && viewMode === 'stream') {
                setShowPip(true);
            }
            setViewMode('chat');
            setCurrentCollection(channel);
            setCurrentChannel(null); // Clear single channel selection
            setCurrentDM(null); // Leave any open DM (sends would route there)
            // Same-id guard as the text branch: the collection loader is keyed
            // on currentCollection.id, so re-clicking the open collection would
            // clear and never refetch.
            if (currentCollection?.id !== channel.id) {
                setMessages([]); // Clear messages while loading collection
            }
            if (isMobile) setMobilePanel('chat');
        }
    };

    const handleCreateChannel = async (e: FormEvent) => {
        e.preventDefault();
        console.log('[CREATE CHANNEL] Form submitted! Name:', newChannelName, 'Type:', newChannelType);
        if (!newChannelName.trim() || !currentServer) return;

        try {
            // If parent ID is empty string or "null", use undefined. A collection has no
            // parent: Nest Under is hidden for it, and Create Subchannel may have set one.
            const parentId = newChannelType === 2 ? undefined : newChannelParentId ?? undefined;
            const newChannel = await createChannel(currentServer.id, newChannelName.trim(), newChannelType, parentId, false, newChannelHasChecklist);

            // Update cache
            queryClient.setQueryData(keys.channels(currentServer.id), (old: Channel[] | undefined) => {
                return [...(old || []), newChannel];
            });

            setShowCreateModal(false);
            setNewChannelName('');
            setNewChannelType(0);
            setNewChannelHasChecklist(false);
            setNewChannelParentId(null);

            // The server broadcasts ChannelCreated to this server's members
            // authoritatively (see create_channel); no client-side WS emit — that
            // path let any client inject a fake channel to everyone.

            // Auto-select the new channel if it's a text channel
            if (newChannelType === 0) {
                setCurrentChannel(newChannel);
                setCurrentCollection(null); // Made from a collection's page: its page would stay on top
                setMessages([]); // What is on screen is not the new channel's, and would stay if its history fails
                setShowFriendsPanel(false);
                setShowDevicesView(false);
                setShowNotesView(false);
                if (isMobile) setMobilePanel('chat');
            }
        } catch (error) {
            console.error('Failed to create channel:', error);
            // The modal deliberately stays open so the typed name isn't lost.
            tellUser('Could not create the channel. You may not have permission, or the name may be taken.');
        }
    };


    // Every way into the form starts clean: Cancel only hides it, and a parent left behind
    // can be a collection on another server by now, which every create is then refused for.
    const openCreateChannel = (type: 0 | 1, parent: number | null = null) => {
        setNewChannelType(type);
        setNewChannelHasChecklist(false);
        setNewChannelParentId(parent);
        setShowCreateModal(true);
    };

    // --- Mouse-based Channel Drag and Drop (WebView2 compatible) ---
    // WebView2 doesn't fire dragover/drop events, so we use mouse events instead

    const [dragOverChannelId, setDragOverChannelId] = useState<number | null>(null);

    const handleChannelMouseDown = (e: React.MouseEvent, channel: Channel) => {
        // Only allow if user has permission (owner for now)
        if (currentServer?.owner_id !== currentUserId) return;

        // Only start drag on left click
        if (e.button !== 0) return;

        // Prevent text selection during drag
        e.preventDefault();

        console.log('[MOUSE DRAG] Starting drag for channel:', channel.id, channel.name);
        setDraggingChannelId(channel.id);
    };

    const handleChannelMouseEnter = (channel: Channel) => {
        // Only track hover target if we're actively dragging
        if (draggingChannelId && draggingChannelId !== channel.id) {
            console.log('[MOUSE DRAG] Hovering over:', channel.id, channel.name);
            setDragOverChannelId(channel.id);
        }
    };

    const handleChannelMouseLeave = () => {
        setDragOverChannelId(null);
    };

    // Global mouseup handler to complete drag
    useEffect(() => {
        if (!draggingChannelId) return;

        const handleMouseUp = async () => {
            console.log('[MOUSE DRAG] Mouse up - dragging:', draggingChannelId, 'over:', dragOverChannelId);

            if (draggingChannelId && dragOverChannelId && currentServer) {
                const newOrder = reorderedChannelIds(channels, draggingChannelId, dragOverChannelId);

                if (newOrder) {
                    console.log('[MOUSE DRAG] Reordering to:', newOrder);

                    // Call API
                    try {
                        await reorderChannels(currentServer.id, newOrder);
                        queryClient.invalidateQueries({ queryKey: keys.channels(currentServer.id) });
                    } catch (err) {
                        console.error('Failed to reorder channels:', err);
                        // Refetch so the sidebar shows the server's real
                        // order rather than the optimistic one that failed.
                        queryClient.invalidateQueries({ queryKey: keys.channels(currentServer.id) });
                        tellUser('Could not save the new channel order. You may not have permission.');
                    }
                }
            }

            setDraggingChannelId(null);
            setDragOverChannelId(null);
        };

        document.addEventListener('mouseup', handleMouseUp);
        return () => document.removeEventListener('mouseup', handleMouseUp);
    }, [draggingChannelId, dragOverChannelId, channels, currentServer, queryClient]);

    // --- Moderator drag: move a MEMBER between voice channels ---------------
    //
    // Separate from the channel-reorder drag above in every respect: it moves a
    // person rather than a channel, and it is pointer-based rather than
    // mouse-based, because `onMouseEnter` — how the reorder drag finds its drop
    // target — is never synthesised while a finger slides, so that pattern is
    // silently dead on touch.

    /** Does the viewer hold MOVE_MEMBERS on this server? */
    const canMoveVoiceMembers = useMemo(() => {
        if (!currentServer) return false;
        if (currentServer.owner_id === currentUserId) return true;
        // Deliberately NOT hasPerm's fail-open behaviour on a missing bitset.
        // Failing open is right for hiding content on an older server; for a
        // moderation gesture it would offer every member a drag the API then
        // refuses. The API check is server-scoped (matching kick/ban), so a
        // per-channel MOVE_MEMBERS overwrite is the one case where this and the
        // server can disagree — the 403 surfaces as the alert in commitVoiceMove.
        // `some`, not "the first voice channel with known bits": these are
        // CHANNEL-effective bits, so a deny overwrite on whichever channel
        // happened to come first would hide the affordance from a moderator who
        // genuinely holds MOVE_MEMBERS server-wide — the API check is
        // server-scoped and would have allowed it.
        return channels.some(c =>
            c.channel_type === 1
            && c.my_permissions !== undefined
            && hasPerm(c.my_permissions, PERM.MOVE_MEMBERS));
    }, [currentServer, currentUserId, channels]);

    // Games in the call, as ACTIVITIES (docs/GAMES.md, *Activities*):
    // offered only with the socket's `games` feature, the VOICE channel's
    // server's games_enabled, this socket in the call, and CONNECT +
    // PLAY_GAMES in that channel to start or join (watching needs only the
    // first three). Permissions from the fresh channel-list row of the voice
    // channel's server - the viewed server's list, or (in a call on another
    // server) that server's own list; ChannelPermsChanged refetches either,
    // so a role or overwrite change reaches the launcher live.
    const voiceRoomId = currentVoiceChannel ? `voice_${currentVoiceChannel.id}` : null;
    // The call's activity - who is seated, which game, the announcement - and
    // NOT the table's pots and turns: Chat re-renders when this slice
    // changes, never for a bet (api/games/callActivity.ts).
    const callActivity = useCallActivity(voiceRoomId);
    const voiceServerId = currentVoiceChannel?.server_id ?? '';
    const { data: voiceServerChannels } = useChannels(voiceServerId && voiceServerId !== currentServer?.id ? voiceServerId : '');
    const voiceChannelRow = currentVoiceChannel
        ? (channels.find(c => c.id === currentVoiceChannel.id)
            ?? voiceServerChannels?.find(c => c.id === currentVoiceChannel.id)
            ?? currentVoiceChannel)
        : null;
    // A call on another server whose channel was deleted: the deselect above only reads the
    // viewed server's list, and this one is the list the delete's ChannelUpdated refetches.
    useEffect(() => {
        if (currentVoiceChannel && voiceServerChannels && !voiceServerChannels.some(c => c.id === currentVoiceChannel.id)) {
            setCurrentVoiceChannel(null);
            showToast(callGoneToast(currentVoiceChannel.name));
        }
    }, [currentVoiceChannel, voiceServerChannels, showToast]);
    const voiceGamesEnabled = currentVoiceChannel
        ? (servers.find(s => s.id === currentVoiceChannel.server_id) ?? currentServer)?.games_enabled
        : undefined;
    // The owner's switch is pushed (GamesEnabled) to every online member and
    // lands in the cached server rows (below). A client the push missed (it
    // reconnected through it, or the host predates it) still holds a stale
    // row; when the server's own frames say otherwise (a table in this call;
    // an ending or a refusal that says `disabled`), refetch the rows.
    const gamesRowStale = gamesRowContradictedBy(voiceGamesEnabled, !!callActivity.table, callActivity.saidDisabled);
    useEffect(() => {
        if (gamesRowStale) void queryClient.invalidateQueries({ queryKey: keys.servers });
    }, [gamesRowStale, queryClient]);
    // A reconnect landed on a host that now plays games (an upgrade, a roll
    // forward) or no longer does (a rollback): the server rows and channel
    // rows this client cached from the old host say the wrong thing about
    // games (games_enabled, PLAY_GAMES), and nothing else would refetch them
    // before a reload. keys.servers is the prefix of every server's channel
    // and member lists too.
    useEffect(() => onGamesServedChanged(() => {
        void queryClient.invalidateQueries({ queryKey: keys.servers });
    }), [queryClient]);
    // The owner switched games on or off: every online member's launcher
    // appears or goes at once, no reload (switching off has already ended
    // every table with GameEnded `disabled`).
    useEffect(() => {
        const onGamesEnabled = (msg: ServerMessage) => {
            const f = parseGamesEnabled(msg as { type: string; payload?: unknown });
            if (f) queryClient.setQueryData(keys.servers, (old: Server[] | undefined) => applyGamesEnabled(old, f));
        };
        wsClient.on('GamesEnabled', onGamesEnabled);
        return () => wsClient.off('GamesEnabled', onGamesEnabled);
    }, [queryClient]);
    // The owner saved "Require encryption for calls": the voice channel's
    // server row is what VoicePanel's serverRequireMediaE2ee reads, so a call
    // already running applies it now (api/serverMediaPolicy.ts).
    useEffect(() => {
        const onMediaE2eeRequired = (msg: ServerMessage) => {
            const f = parseMediaE2eeRequired(msg as { type: string; payload?: unknown });
            if (f) queryClient.setQueryData(keys.servers, (old: Server[] | undefined) => applyMediaE2eeRequired(old, f));
        };
        wsClient.on('MediaE2eeRequired', onMediaE2eeRequired);
        return () => wsClient.off('MediaE2eeRequired', onMediaE2eeRequired);
    }, [queryClient]);
    // A server's mode was switched: its channels and its look change at once, for
    // everyone online, with no reload. Someone in a voice channel the switch hid
    // gets a RoomLeft right after this frame, whose reason says why; this remembers
    // what to call the mode that ended.
    const [modeNotice, setModeNotice] = useState<{ serverId: string; modeId: number } | null>(null);
    useEffect(() => {
        const onSwitched = (msg: ServerMessage) => {
            const f = parseServerModeChanged(msg as { type: string; payload?: unknown });
            if (!f) return;
            const known = queryClient.getQueryData<ServerModes>(keys.modes(f.server_id))?.modes;
            endedModeNameRef.current = known?.find(m => m.id === f.previous_mode_id)?.name ?? null;
            adoptModeFrame<Server>(queryClient, keys.servers, f);
            void queryClient.invalidateQueries({ queryKey: keys.modes(f.server_id) });
            // Notes has a query client of its own, and stays mounted once opened.
            window.dispatchEvent(new CustomEvent(MODES_CHANGED_EVENT));
            setModeNotice(prev => {
                const quiet = f.active_mode_id === null || f.by === currentUserId || isServerMuted(f.server_id);
                if (quiet) return prev?.serverId === f.server_id ? null : prev;
                return { serverId: f.server_id, modeId: f.active_mode_id as number };
            });
        };
        const onEdited = (msg: ServerMessage) => {
            const serverId = parseServerModesEdited(msg as { type: string; payload?: unknown });
            if (!serverId) return;
            void queryClient.invalidateQueries({ queryKey: keys.modes(serverId) });
            void queryClient.invalidateQueries({ queryKey: keys.channels(serverId) });
        };
        // Roles changed: may this person still switch, edit, call everyone back?
        const onPermsChanged = (msg: ServerMessage) => {
            const serverId = (msg.payload as { server_id?: string } | undefined)?.server_id;
            if (serverId) void queryClient.invalidateQueries({ queryKey: keys.modes(serverId) });
        };
        // A switch while this device had no socket: the server rows say what is on
        // now (keys.servers is the prefix of each server's modes and channels too).
        const onConnected = () => {
            endedModeNameRef.current = null;
            void queryClient.invalidateQueries({ queryKey: keys.servers });
        };
        wsClient.on('ServerModeChanged', onSwitched);
        wsClient.on('ServerModesEdited', onEdited);
        wsClient.on('ChannelPermsChanged', onPermsChanged);
        window.addEventListener('wsConnected', onConnected);
        return () => {
            wsClient.off('ServerModeChanged', onSwitched);
            wsClient.off('ServerModesEdited', onEdited);
            wsClient.off('ChannelPermsChanged', onPermsChanged);
            window.removeEventListener('wsConnected', onConnected);
        };
    }, [queryClient, showToast, currentUserId]);
    const noticeServer = modeNotice ? servers.find(s => s.id === modeNotice.serverId) : undefined;
    const { data: noticeModes } = useServerModes(modeNotice?.serverId ?? '', !!modeNotice);
    const noticeMode = noticeModes?.modes.find(m => m.id === modeNotice?.modeId) ?? null;
    const activeHome = usableHome(activeMode, channels);
    const noticeHome = modeNotice?.serverId === currentServer?.id ? usableHome(noticeMode, channels) : null;
    const [settingsInitialTab, setSettingsInitialTab] = useState<'overview' | 'modes'>('overview');

    // A press in the mode menu knows only the render that built the menu. The page goes on running
    // behind a menu left open, on every platform, and behind a desktop question (api/appDialogs.ts),
    // and a frame moves this row at once. Each request names only the server and what it wants, and
    // the server acts on whichever mode is on when it arrives. With nothing moved, as behind a native
    // dialog, which stops the page, this finds nothing.
    const modeMovedBehindMenu = () => {
        const row = queryClient.getQueryData<Server[]>(keys.servers)?.find(s => s.id === currentServer?.id);
        if (!row || (row.active_mode_id ?? null) === activeModeId) return false;
        showToast('The mode changed while you were deciding. Nothing was switched.');
        return true;
    };
    const switchMode = async (modeId: number | null) => {
        if (!currentServer || !modesData || modeId === activeModeId) return;
        const people = channelsEndedBySwitch(channels, activeModeId, modeId)
            .reduce((sum, id) => sum + getVoiceUsersInRoom(`voice_${id}`).length, 0);
        const warning = endedCallsWarning(activeMode, people);
        if (warning && !await askConfirm(warning)) return;
        // The warning, or the empty rooms that asked for none, may have been about a mode that is
        // no longer on, and this would end the calls of the one that is.
        if (modeMovedBehindMenu()) return;
        try {
            await setActiveMode(currentServer.id, modeId);
        } catch {
            showToast("Couldn't switch the mode. Try again in a moment.");
        }
    };
    const callBackToHome = async () => {
        if (!currentServer || !activeHome) return;
        // It would move everyone in the rooms of the mode that is on to that mode's main channel, say
        // they went to this one, and walk the presser here, away from them.
        if (modeMovedBehindMenu()) return;
        try {
            const { moved, skipped } = await callEveryoneBack(currentServer.id);
            // The server moves everyone but the person asking: walk over like them.
            const inCall = currentVoiceChannelRef.current;
            const row = inCall && (channels.find(c => c.id === inCall.id) ?? inCall);
            if (row && activeMode && row.id !== activeHome.id && channelInMode(row, channels, activeMode.id)) {
                handleChannelClick(activeHome);
            }
            const held = skipped > 0 ? ` ${skipped} could not be moved: ranked at or above you, or not allowed in.` : '';
            showToast(`Moved ${moved} to ${activeHome.name}.${held}`);
        } catch {
            showToast("Couldn't call everyone back. Try again in a moment.");
        }
    };
    // The row whose page is open. Opening a collection clears currentChannel.
    const openRowId = currentChannel?.id ?? currentCollection?.id;
    const listed = (c: Channel): boolean => listedNow(c, channels, activeModeId, {
        openChannelId: openRowId,
        voiceChannelId: currentVoiceChannel?.id,
        occupants: (id) => getVoiceUsersInRoom(`voice_${id}`).length,
    });

    // The text list: the rows it always drew, then the folds. A folded section or collection keeps
    // the channel that is open and every unread one, so nothing waiting for you is folded out of
    // sight (sidebarChannels.ts, collapseTextRows).
    const textListBase = channels
        .filter(c => (c.channel_type === 0 || c.channel_type === 2) && drawnAtTop(c, channels))
        // A hidden collection stays as the header of an open subchannel.
        .filter(c => listed(c) || channels.some(sub => sub.parent_id === c.id && drawnUnderCollection(sub) && openRowId === sub.id))
        .filter(c => !hideMutedHere || keptByHideMuted(c, channels, isChannelMuted, openRowId))
        .map(channel => ({
            channel,
            subchannels: channels.filter(sub => sub.parent_id === channel.id && !drawnAtTop(sub, channels))
                .filter(drawnUnderCollection)
                .filter(listed)
                .filter(sub => !hideMutedHere || !isChannelMuted(sub.id) || openRowId === sub.id),
        }));
    const textList = collapseTextRows(
        textListBase,
        { section: foldedHere.has('text'), collections: foldedCollections(foldedHere) },
        { openId: openRowId, unread: id => (currentServerMuted ? 0 : (unreadCounts.get(id) || 0)), isMuted: isChannelMuted },
    );
    // The voice list: a folded section keeps the rooms with somebody in them, the one you are in,
    // and the one whose page is open (a server with no text channel opens on a voice room's).
    const voiceListed = channels.filter(c => c.channel_type === 1).filter(listed);
    const voiceDrawn = foldedHere.has('voice')
        ? voiceListed.filter(c => keptVoiceWhenCollapsed(c.id, {
            occupants: id => getVoiceUsersInRoom(`voice_${id}`).length,
            voiceChannelId: currentVoiceChannel?.id,
            openId: openRowId,
        }))
        : voiceListed;

    // "Active in your servers": every server's voice rooms with somebody in them. The open server's
    // list is this component's own; the others' come from the cache that useActiveInServers fills.
    const activeView = activeInServersOn
        ? activeServersView({
            servers,
            currentServerId: currentServer?.id,
            channelsOf: sid => (sid === currentServer?.id ? channels : queryClient.getQueryData<Channel[]>(keys.channels(sid))),
            rosterOf: roomId => getVoiceUsersInRoom(roomId),
        })
        : [];
    // Going to a room the panel named: its server's sidebar, scrolled to that voice row once it is
    // drawn. It never joins the call (a join opens the microphone, and is a press on the row itself).
    const revealVoiceRef = useRef<{ channelId: number; until: number } | null>(null);
    const goToActiveRoom = (serverId: string, channelId: number) => {
        const server = servers.find(s => s.id === serverId);
        if (!server) return;
        setShowFriendsPanel(false);
        setShowDevicesView(false);
        setShowNotesView(false);
        setShowAllChecklists(false);
        // A few seconds to arrive: a room that has emptied meanwhile is not chased later.
        revealVoiceRef.current = { channelId, until: Date.now() + 5000 };
        if (server.id !== currentServer?.id) switchServer(server);
        if (isMobile) setMobilePanel('channels');
        // Already the open server: nothing re-renders to run the effect below, so look now.
        revealVoiceRow();
    };
    // Scroll to the row and mark it for a moment. Not focused: a focused voice row joins on Enter or
    // Space, and the next key after a press on the panel must never join a call with the microphone open.
    const revealVoiceRow = () => {
        const wanted = revealVoiceRef.current;
        if (!wanted) return;
        if (Date.now() > wanted.until) { revealVoiceRef.current = null; return; }
        const row = document.querySelector<HTMLElement>(`[data-testid="voice-channel"][data-channel-id="${wanted.channelId}"]`);
        if (!row) return;
        revealVoiceRef.current = null;
        row.scrollIntoView({ block: 'nearest' });
        row.setAttribute('data-revealed', '');
        window.setTimeout(() => row.removeAttribute('data-revealed'), 2500);
    };
    useEffect(() => { revealVoiceRow(); });

    const voiceGamesGate = gamesGate({
        feature: callActivity.feature,
        gamesEnabled: voiceGamesEnabled,
        perms: voiceChannelRow?.my_permissions,
        inCall: callActivity.inCall,
        hasTable: !!callActivity.table,
    });
    // The call's running activity, as everyone in the call sees it.
    const voiceTable = callActivity.table;
    const seatedInCall = useMemo(() => new Set(voiceTable ? voiceTable.seated : []), [voiceTable]);
    const iAmSeated = !!voiceTable && voiceTable.viewerSeated;
    // Open the table view (the tile, the notice, the picker). Steers the phone
    // to the chat slot it renders in (DESIGN_PHILOSOPHY §3). Looking at the
    // table answers "<name> started Poker": it does not come back on the grid.
    const openGames = () => {
        dismissActivityNotice();
        setShowFriendsPanel(false);
        setShowDevicesView(false);
        setShowNotesView(false);
        setShowAllChecklists(false);
        setViewMode('table');
        if (isMobile) setMobilePanel('chat');
    };
    // Join: the table view seats me at the first open seat (the disclosure
    // first, the first time on this server).
    const joinActivity = () => {
        requestJoin();
        openGames();
    };
    // Open only while the launcher is there, and forgotten when it goes: a
    // switch-off (or a deny, or leaving the call) must not leave the picker
    // to reappear by itself when the launcher comes back.
    const [activityPickerOpen, setActivityPickerOpen] = useOpenWhile(voiceGamesGate.launcher && !!voiceRoomId);
    const openActivityPicker = useCallback(() => setActivityPickerOpen(true), [setActivityPickerOpen]);
    // The table THIS client started arrived: it opens for the starter (who is
    // then seated by the view). Heard from the store directly, not an effect
    // on a render value, so a re-render never opens it twice.
    const openGamesRef = useRef(openGames);
    openGamesRef.current = openGames;
    useEffect(() => {
        let handled = getGamesState().openViewAt;
        return subscribeGames(() => {
            const at = getGamesState().openViewAt;
            if (at !== null && at !== handled) {
                handled = at;
                openGamesRef.current();
            }
        });
    }, []);
    /** Who started the call's activity, by name: the viewed server's member
     *  list, else the call's own roster (a call on another server). */
    const activityStarterName = (uid: number | null) => {
        if (uid === null) return 'Someone';
        return memberNames.get(uid)
            ?? (voiceRoomId ? getVoiceUsersInRoom(voiceRoomId).find(u => u.id === uid)?.username : undefined)
            ?? 'Someone';
    };

    const commitVoiceMove = useCallback(async (
        subject: { userId: number; username: string; fromChannelId: number },
        toChannelId: number,
    ) => {
        if (!currentServer) return;
        const from = channels.find(c => c.id === subject.fromChannelId);
        const to = channels.find(c => c.id === toChannelId);
        if (!from || !to) return;
        const verdict = canMoveVoiceMember(from, to);
        if (!verdict.ok) { showToast(verdict.message); return; }
        try {
            await moveMemberVoice(currentServer.id, subject.userId, toChannelId);
        } catch (err) {
            console.error('Failed to move member between voice channels:', err);
            showToast(`Could not move ${subject.username} to ${to.name}. You may not have permission, or they may not be able to join that channel.`);
        }
    }, [currentServer, channels, showToast]);

    const {
        setContainer: setVoiceDragContainer,
        state: voiceDragState,
        onPointerDown: onVoiceDragPointerDown,
    } = useVoiceMemberDrag({
        enabled: canMoveVoiceMembers,
        canDropOn: (subject, toChannelId) => {
            const from = channels.find(c => c.id === subject.fromChannelId);
            const to = channels.find(c => c.id === toChannelId);
            return !!from && !!to && canMoveVoiceMember(from, to).ok;
        },
        onDrop: (subject, toChannelId) => { void commitVoiceMove(subject, toChannelId); },
    });

    /** Disconnect a member from voice (context menu). No timeout, no membership
     *  change — they can rejoin immediately. */
    const disconnectVoiceMember = useCallback(async (userId: number, username: string) => {
        if (!currentServer) return;
        try {
            await moveMemberVoice(currentServer.id, userId, null);
        } catch (err) {
            console.error('Failed to disconnect member from voice:', err);
            showToast(`Could not disconnect ${username} from voice. You may not have permission.`);
        }
    }, [currentServer, showToast]);

    // The voice channel of this server the context-menu target is sitting in,
    // whichever surface opened the menu and wherever the VIEWER is (in no call,
    // or another channel, still finds them — the member list used to look only
    // in the viewer's own call). Both voice-moderation actions target THAT
    // channel, never the one being viewed.
    // A plain const rather than a memo on purpose: the correct dependency is the
    // voice roster, which lives in a module-global Map that no dependency array
    // can observe — memoising it would serve a stale channel after someone moves.
    const userContextMenuVoice = userContextMenuTarget
        ? userMenuVoiceModeration({
            userId: userContextMenuTarget.userId,
            channels,
            rosterOf: (channelId) => getVoiceUsersInRoom(`voice_${channelId}`),
            canMoveVoiceMembers,
            isListed: listed,
        })
        : null;
    const userContextMenuVoiceChannel = userContextMenuVoice?.voiceChannel ?? null;

    // Switch to a different server
    const switchServer = (server: Server) => {
        if (server.id === currentServer?.id) return;

        // Keep the voice connection + any live stream running across servers —
        // the VoicePanel is keyed on currentVoiceChannel, independent of the
        // viewed server (persistent voice, independent of navigation). If a stream is up,
        // minimize it to a movable PiP so the new server's chat is visible,
        // instead of a full stage that (with voice previously torn down) went
        // black. NOTE: leaving a voice channel is done explicitly via the voice
        // controls / kick-ban / leave-server paths, not by browsing servers.
        if (getSelectedStreams().length > 0) {
            setShowPip(true);
        }
        setViewMode('chat');

        setCurrentServer(server);
        setMessages([]);
        setCurrentChannel(null); // Will be auto-selected by useEffect when channels load
        // Its row is not in this server's list, which would read as the collection deleted.
        setCurrentCollection(null);
        setCurrentDM(null); // Leaving the DM/home view for a server
        setDmMessages([]);
    };

    // --- Android navigation intents (widget buttons, notification taps) ---
    // The target rides an activity intent; mobileApp.ts holds it (Chat mounts
    // seconds after launch, behind the OTA gate and the connect screen) and
    // announces late arrivals as 'sovereign-navigate'. A target whose DATA has
    // not loaded yet — a DM before the conversation list, a server before the
    // servers query — is put back with deferNav and retried when the deps
    // change. Applying a target sets the same guard states the auto-select
    // effect checks, so the user cannot be yanked to servers[0] afterwards.
    //
    // The applier lives in a ref refreshed every render, exactly like
    // openChannelRef above and for the same reason: the event listener
    // otherwise captures switchServer/currentServer from whichever render
    // last re-ran the effect, and a 'server:' tap made after the user had
    // manually switched servers early-returned against the STALE
    // currentServer — a notification tap that silently did nothing.
    const applyPendingNavRef = useRef<() => void>(() => { });
    // One refetch per missing DM target: a first message from a new contact
    // creates a conversation the cached list has never seen, so one miss
    // means "refresh the list", while a second means it is genuinely gone.
    const dmNavRefetchedRef = useRef<string | null>(null);
    const clipNavRetriedRef = useRef<string | null>(null);
    useEffect(() => {
        applyPendingNavRef.current = () => {
            const target = consumePendingNav();
            if (!target) return;
            if (target === 'friends') {
                setFriendsTab('online');
                setShowFriendsPanel(true);
                setShowDevicesView(false);
                setShowNotesView(false);
                setShowChecklist(false);
                setShowAllChecklists(false);
                if (isMobile) setMobilePanel('chat');
            } else if (target === 'tasks' || target === 'notes') {
                // 'notes' is the launcher shortcut's name for the same view.
                openTasksView();
            } else if (target === 'reminders') {
                // A due-item notification tapped on the phone: the grouped
                // list, not the board. An APK older than this target simply
                // passes the string through (it is opaque in Java), so the
                // web bundle is the only place that has to know it.
                //
                // The EVENT, not openRemindersView() directly — the same door
                // the web notification click uses (api/desktopNotify.ts). Our
                // own listener below opens Tasks for a cold tap, and a Tasks
                // view ALREADY on screen (tapped with the board open) hears it
                // too and switches tabs; calling the helper would only refill
                // a slot nothing is about to read.
                window.dispatchEvent(new CustomEvent('sovereign:open-reminders'));
            } else if (target === 'dms') {
                // The launcher's "Messages" shortcut: the home view, where the
                // sidebar is the DM list (HomeSidebar renders only with no
                // current server).
                setCurrentServer(null);
                setCurrentChannel(null);
                setCurrentCollection(null);
                setFriendsTab('online');
                setShowFriendsPanel(true);   // home content on desktop
                setShowDevicesView(false);
                setShowNotesView(false);
                setShowChecklist(false);
                setShowAllChecklists(false);
                // 'chat', same as the 'friends' branch: on mobile the home
                // dashboard renders in the chat slot and carries the DM list.
                // 'channels' here showed an EMPTY column — with the friends
                // panel up, HomeSidebar is not mounted and the dashboard is
                // translated off-screen in that slot.
                if (isMobile) setMobilePanel('chat');
            } else if (RC_ENABLED && target === 'devices') {
                setShowFriendsPanel(false);
                setShowChecklist(false);
                setShowAllChecklists(false);
                setShowDevicesView(true);
                setShowNotesView(false);
                // 'servers', not 'chat': the Devices view keeps the rail
                // visible on mobile (same choice as the rail's own button).
                if (isMobile) setMobilePanel('servers');
            } else if (target === 'settings') {
                setShowSettings(true);
            } else if (target.startsWith('dm:')) {
                const conv = dmConversations.find(c => c.id === target.slice(3));
                if (conv) {
                    dmNavRefetchedRef.current = null;
                    openDMConversation(conv);
                } else if (dmNavRefetchedRef.current !== target) {
                    dmNavRefetchedRef.current = target;
                    deferNav(target);
                    listDMConversations()
                        .then(setDmConversations) // state change re-runs apply
                        .catch(() => { /* the deferred target waits for the next attempt */ });
                }
                // else: refetched and still absent — genuinely gone; stay put.
            } else if (target.startsWith('channel:')) {
                // A channel the server's list would not show (api/serverModes.ts
                // notificationNav). 'channel:<server id>:<channel id>'.
                const [, serverId, channelId] = target.split(':');
                if (servers.some(sv => sv.id === serverId)) {
                    openChannelRef.current(Number(channelId), serverId);
                    if (isMobile) setMobilePanel('chat');
                } else if (isServersLoading || servers.length === 0) {
                    deferNav(target);
                }
            } else if (target.startsWith('server:')) {
                const server = servers.find(sv => sv.id === target.slice(7));
                if (server) {
                    setShowFriendsPanel(false);
                    setShowDevicesView(false);
                    setShowNotesView(false);
                    switchServer(server);
                    if (isMobile) setMobilePanel('channels');
                } else if (isServersLoading || servers.length === 0) {
                    deferNav(target);
                }
                // else: left or deleted since the notification; stay put.
            } else if (target.startsWith('clip:')) {
                // A clip-approval doorbell tap (docs/CLIPS.md). The prompt is
                // global (App.tsx), so "navigating" means bringing that request
                // to the front; the store may still be hydrating it after a
                // cold start, so try again once the socket has reconciled.
                if (!focusClipProposal(target.slice(5))) {
                    if (clipNavRetriedRef.current !== target) {
                        clipNavRetriedRef.current = target;
                        deferNav(target);
                        // The proposal store is a module bus, not React state, so
                        // re-run apply ourselves once the server has been asked.
                        void refreshPendingClips().then(() => applyPendingNavRef.current());
                    } else {
                        clipNavRetriedRef.current = null;
                        showToast('That clip request is no longer waiting for you.');
                    }
                }
                if (isMobile) setMobilePanel('chat');
            }
        };
    });
    useEffect(() => {
        const apply = () => applyPendingNavRef.current();
        apply();
        window.addEventListener('sovereign-navigate', apply);
        return () => window.removeEventListener('sovereign-navigate', apply);
        // The deps are the DATA a deferred target waits for; the applier
        // itself is always render-fresh through the ref.
    }, [servers, dmConversations, isServersLoading]);

    // Publish the most recent DMs as launcher long-press shortcuts (Android
    // only — a no-op elsewhere). Re-synced when the conversation list changes
    // and when the setting flips; OFF pushes an empty list, which CLEARS what
    // the launcher already shows, so the OFF path must not short-circuit.
    useEffect(() => {
        const sync = () => {
            if (!mobileAppAvailable()) return;
            const on = loadSettings().launcherConversationShortcuts;
            // With the setting ON, an empty push is only ever a CLEAR — and
            // before the list has loaded, [] means "unknown", not "none".
            // Pushing it wiped the launcher's persisted shortcuts on every
            // cold start, permanently when the fetch failed.
            if (on && !dmsLoaded) return;
            const items = on
                ? [...dmConversations]
                    .sort((a, b) => (b.last_message_at ?? '').localeCompare(a.last_message_at ?? ''))
                    .slice(0, 4)
                    .map(c => {
                        const label = c.other_display_name || c.other_username;
                        return { id: `dm:${c.id}`, label, nav: `dm:${c.id}`, icon: initialsIconPng(label) };
                    })
                : [];
            void syncConversationShortcuts(items);
        };
        sync();
        window.addEventListener('settingsChanged', sync);
        return () => window.removeEventListener('settingsChanged', sync);
    }, [dmConversations, dmsLoaded]);

    // An invite link's code, stashed by InviteLanding before sign-in: open
    // the join flow with it looked up. Once, on mount — a link opened from
    // outside the app later is a fresh navigation and remounts.
    useEffect(() => {
        const code = consumePendingInvite();
        if (!code) return;
        setPendingInviteCode(code);
        setShowJoinModal(true);
        setShowWelcomePopup(false);
    }, []);

    // An invite link to this server CLICKED in the app — in a message, a link
    // preview, a note — opens the same join flow, in place (api/linkRouter.ts),
    // in the desktop app, the Android app and the web app alike: never a
    // browser tab showing the web app. Whatever was on screen stays where it
    // was behind the dialog (a note, a call, a half-typed message); a join
    // switches to the server, closing it returns to it. A second link while
    // the dialog is open replaces the code, and it is looked up at once.
    useEffect(() => setInviteOpener(code => {
        setPendingInviteCode(code);
        setShowJoinModal(true);
        setShowWelcomePopup(false);
    }), []);

    /** A press of Leave or Disband on the rail, whichever comes first of its answer and its frame. */
    const goFromServer = async (server: Server, ask: (id: string) => Promise<unknown>, failed: string) => {
        const own = ownDeparturesRef.current;
        own.set(server.id, false);
        try {
            await ask(server.id);
        } catch (error) {
            // The frame came and the answer did not (a proxy cut it, say): it happened.
            if (!own.get(server.id)) {
                own.delete(server.id);
                console.error(failed, error);
                tellUser(failed);
                return;
            }
        }
        own.delete(server.id);
        // Remove from local list
        queryClient.setQueryData(keys.servers, (old: Server[] | undefined) => (old || []).filter(s => s.id !== server.id));
        // Theirs to know, so nothing says it. In the same tick as the row going, so that
        // the effect that notices a call on a server no longer listed finds none.
        setCurrentVoiceChannel(prev => (prev?.server_id === server.id ? null : prev));
        window.dispatchEvent(new CustomEvent(MODES_CHANGED_EVENT));

        // Asked of the ref: this press is a round trip old, and they may have gone
        // somewhere else meanwhile, where the box and the screen are that place's.
        const stillThere = embedCurrentServerRef.current?.id === server.id;
        closeDialogsOfGoneServer(server.id, stillThere);
        if (stillThere) {
            composerGoesWithRef.current('server');
            const remaining = servers.filter(s => s.id !== server.id);
            if (remaining.length > 0) {
                switchServer(remaining[0]);
            } else {
                setCurrentServer(null);
                // Channels/Messages cleaned up by hooks/state
                setCurrentChannel(null);
                setCurrentCollection(null);
            }
        }
    };

    // Handle server creation from wizard. Everything it collected is acted on
    // (api/serverTemplates.ts): the template's channel set, the icon, and the
    // explicit public listing. Until 0.9.2 only the name survived the call.
    const handleWizardComplete = async ({ name: serverName, template, isPublic, iconFile }: WizardResult) => {
        try {
            const newServer = await createServer(serverName) as Server;
            queryClient.setQueryData(keys.servers, (old: Server[] | undefined) => [...(old || []), newServer]);
            setShowServerModal(false);
            const warnings = await finishServerCreation(newServer.id, { template, iconFile, isPublic });
            if (warnings.length > 0) showToast(warnings.join(' '));
            // The template renamed/added channels after the server was cached.
            void queryClient.invalidateQueries({ queryKey: keys.channels(newServer.id) });
            void queryClient.invalidateQueries({ queryKey: keys.servers });

            // Switch to the new server. Close the Friends dashboard too — the
            // wizard is reachable from the Friends home (always, for a fresh
            // account's first server), and the overlay would otherwise keep
            // covering the server you just created. The join path already
            // does this (onServerJoined).
            setShowFriendsPanel(false);
            setShowDevicesView(false);
            setShowNotesView(false);
            await switchServer(newServer);
            if (isMobile) setMobilePanel('channels');
        } catch (error) {
            console.error('Failed to create server:', error);
            tellUser('Could not create the server. Check your connection and try again.');
        }
    };

    // Open server creation wizard
    const openServerWizard = () => {
        setShowServerModal(true);
    };

    const formatTime = (ts: number) =>
        new Date(ts * 1000).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });

    // Familiar "Today at HH:MM" / "Yesterday at HH:MM" / date + time format.
    const formatFullTimestamp = (ts: number) => {
        const d = new Date(ts * 1000);
        const now = new Date();
        const time = d.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
        const yesterday = new Date(now); yesterday.setDate(now.getDate() - 1);
        if (d.toDateString() === now.toDateString()) return `Today at ${time}`;
        if (d.toDateString() === yesterday.toDateString()) return `Yesterday at ${time}`;
        return `${d.toLocaleDateString()} ${time}`;
    };

    // Label for the divider between days of messages.
    const formatDateDivider = (ts: number) => {
        const d = new Date(ts * 1000);
        const now = new Date();
        const yesterday = new Date(now); yesterday.setDate(now.getDate() - 1);
        if (d.toDateString() === now.toDateString()) return 'Today';
        if (d.toDateString() === yesterday.toDateString()) return 'Yesterday';
        return d.toLocaleDateString([], { weekday: 'long', month: 'long', day: 'numeric', year: 'numeric' });
    };

    // Two messages group when same author, close in time, no reply/task/channel break.
    /**
     * The search box, defined once and rendered in BOTH the channel and DM
     * headers. It used to live only inside the channel branch, so there was no
     * search in DMs at all and the Ctrl+K hotkey — which does
     * querySelector('.search-bar input') — was a silent no-op there.
     */
    const searchBar = (
        <div className="search-bar">
            <input
                type="text"
                placeholder={isMobile ? 'Search' : 'Search this conversation...'}
                value={searchQuery}
                onChange={(e) => handleSearch(e.target.value)}
            />
            {isSearching && <span className="search-spinner"><PendingIcon /></span>}
            {searchOutcome && (() => {
                // ONE filtered list drives the count, the empty state and the
                // rows — a header claiming "1 result" above zero rows (the hit
                // was hidden) reads as a broken search.
                const visibleHits = searchOutcome.hits.filter(h => !isMessageHidden(h.id));
                return (
                <div className="search-results">
                    <div className="search-results-header">
                        {visibleHits.length} result{visibleHits.length !== 1 ? 's' : ''}
                        <button onClick={clearSearch} aria-label="Clear search"><CloseIcon /></button>
                    </div>
                    {visibleHits.length === 0 && (
                        <div className="search-no-results">No messages found</div>
                    )}
                    {visibleHits.slice(0, 20).map(hit => (
                        <div
                            key={hit.id}
                            className="search-result-item"
                            onClick={() => jumpToHit(hit.id)}
                            title="Jump to this message"
                        >
                            <strong>{hit.senderName}:</strong>
                            <span><MessagePreview content={hit.content} max={60} /></span>
                        </div>
                    ))}
                    {jumpNotice && <div className="search-jump-notice">{jumpNotice}</div>}
                    {/* State the REAL numbers. "No results" means something
                        different over 40 messages than over 4000, and content
                        that could not be decrypted was never searched at all. */}
                    <div className="search-footer">
                        Searched {searchOutcome.searched} message{searchOutcome.searched !== 1 ? 's' : ''}
                        {searchOutcome.undecryptable > 0 && ` · ${searchOutcome.undecryptable} could not be decrypted`}
                        {searchOutcome.truncated && ' · older history not searched'}
                    </div>
                </div>
                );
            })()}
        </div>
    );

    const GROUP_WINDOW_SECONDS = 7 * 60;

    if (isLoading) {
        return <div className="chat-loading">Loading...</div>;
    }

    if (initError) {
        return (
            <div className="chat-error">
                <h3>Failed to initialize</h3>
                <p>{initError}</p>
                <button onClick={() => window.location.reload()}>Retry</button>
            </div>
        );
    }

    // NOTE: Don't return early if no channels/DM - we still need to show ServerList so users can create/join servers
    // The "no channels" message will be shown in the main content area instead

    // Split members into online and offline
    const memberPresence = (m: MemberWithRoles) => presenceOf(m.id, m.is_online, m.status);
    const onlineMembers = allMembers.filter(m => memberPresence(m) !== 'offline');
    const offlineMembers = allMembers.filter(m => memberPresence(m) === 'offline');

    return (
        // The ref hands this element to bars mounted outside Chat that must be
        // stacked among its layers (chatRoot.ts says why: on a phone this is
        // a stacking context, and everything Chat draws is inside it).
        <div ref={setChatRoot} className="chat-container" data-mobile-panel={isMobile ? mobilePanel : undefined} {...panelSwipe}>
            {/* App-wide transfer tray. Deliberately at the root and outside
                every view condition: an incoming offer must be answerable no
                matter which channel, DM or panel is on screen. Desktop docks it
                bottom-right; mobile makes it a full-width sheet above the nav
                (see FileTransfers.css) — 390px has no room for a floating card.
                And NOT behind p2pOn — that gate was the same class of bug this
                comment warns about, moved from the view to a per-device flag:
                a phone that never opted in received offers it could not answer.
                The tray renders null while there are no transfers. */}
            <FileTransfers />

            {/* Create Channel Modal */}
            {showCreateModal && (
                <div className="modal-overlay" onClick={() => setShowCreateModal(false)}>
                    <div className="modal" onClick={e => e.stopPropagation()}>
                        <h3>Create Channel</h3>
                        <form onSubmit={handleCreateChannel}>
                            <div className="form-group">
                                <label>Channel Type</label>
                                <div className="channel-type-selector">
                                    <button
                                        type="button"
                                        className={`type-btn ${newChannelType === 0 && !newChannelHasChecklist ? 'active' : ''}`}
                                        onClick={() => { setNewChannelType(0); setNewChannelHasChecklist(false); }}
                                    >
                                        <span className="icon">#</span>
                                        Text
                                    </button>
                                    <button
                                        type="button"
                                        className={`type-btn ${newChannelType === 0 && newChannelHasChecklist ? 'active' : ''}`}
                                        onClick={() => { setNewChannelType(0); setNewChannelHasChecklist(true); }}
                                    >
                                        <span className="icon"><ChecklistIcon /></span>
                                        Checklist
                                    </button>
                                    <button
                                        type="button"
                                        className={`type-btn ${newChannelType === 2 ? 'active' : ''}`}
                                        onClick={() => { setNewChannelType(2); setNewChannelHasChecklist(false); }}
                                    >
                                        <span className="icon"><FolderIcon /></span>
                                        Collection
                                    </button>
                                    <button
                                        type="button"
                                        className={`type-btn ${newChannelType === 1 ? 'active' : ''}`}
                                        onClick={() => { setNewChannelType(1); setNewChannelHasChecklist(false); }}
                                    >
                                        <span className="icon"><SpeakerIcon /></span>
                                        Voice
                                    </button>
                                </div>
                            </div>

                            {/* Parent Channel Selection - Only for Text/Voice channels */}
                            {(newChannelType === 0 || newChannelType === 1) && (
                                <div className="form-group">
                                    <label>Nest Under (Optional)</label>
                                    <select
                                        className="parent-channel-select"
                                        value={newChannelParentId ?? ''}
                                        onChange={(e) => {
                                            const val = e.target.value;
                                            setNewChannelParentId(val ? parseInt(val) : null);
                                        }}
                                    >
                                        <option value="">(No Parent - Top Level)</option>
                                        {parentChoices(channels)
                                            .map(c => (
                                                <option key={c.id} value={c.id}>
                                                    {c.name}
                                                </option>
                                            ))}
                                    </select>
                                </div>
                            )}

                            <div className="form-group">
                                <label>Channel Name</label>
                                <input
                                    type="text"
                                    value={newChannelName}
                                    onChange={e => setNewChannelName(e.target.value)}
                                    placeholder={newChannelType === 0 ? 'new-text-channel' : 'General Voice'}
                                    autoFocus
                                />
                            </div>
                            <div className="modal-buttons">
                                <button type="button" className="cancel-btn" onClick={() => setShowCreateModal(false)}>
                                    Cancel
                                </button>
                                <button type="submit" className="create-btn" disabled={!newChannelName.trim()}>
                                    Create Channel
                                </button>
                            </div>
                        </form>
                    </div>
                </div>
            )}

            {/* Server Creation Wizard */}
            <ServerCreateWizard
                isOpen={showServerModal}
                onClose={() => setShowServerModal(false)}
                onComplete={handleWizardComplete}
                onJoinInstead={() => { setShowServerModal(false); setShowJoinModal(true); }}
            />

            {/* The Activities picker (docs/GAMES.md): what the launcher opens. */}
            {activityPickerOpen && voiceRoomId && currentVoiceChannel && voiceGamesGate.launcher && (
                <ActivityPicker
                    isPhone={isMobile}
                    channelName={currentVoiceChannel.name}
                    running={voiceTable ? { kind: voiceTable.kind, playing: seatedInCall.size } : null}
                    canJoin={voiceGamesGate.canSit}
                    seated={iAmSeated}
                    onStart={(kind) => {
                        setActivityPickerOpen(false);
                        if (startActivity(voiceRoomId, kind)) openGames();
                    }}
                    onJoin={() => { setActivityPickerOpen(false); joinActivity(); }}
                    onWatch={() => { setActivityPickerOpen(false); openGames(); }}
                    onClose={() => setActivityPickerOpen(false)}
                />
            )}

            {/* Join Server Modal */}
            <JoinServerModal
                isOpen={showJoinModal}
                initialCode={pendingInviteCode ?? undefined}
                onClose={() => { setShowJoinModal(false); setPendingInviteCode(null); }}
                onServerJoined={(server) => {
                    setPendingInviteCode(null);
                    // A server you are ALREADY in (its invite is one click away
                    // in any message it was posted to; the server answers
                    // "Already a member") is switched to, never listed twice.
                    const known = servers.find(s => s.id === server.id);
                    queryClient.setQueryData(keys.servers, (old: Server[] | undefined) =>
                        (old ?? []).some(s => s.id === server.id) ? old : [...(old || []), server]);
                    setShowFriendsPanel(false);
                    setShowDevicesView(false);
                    setShowNotesView(false);
                    switchServer(known ?? server);
                }}
            />

            {/* Report a message or member to this server's moderators */}
            {reportTarget && (
                <ReportModal target={reportTarget} onClose={() => setReportTarget(null)} />
            )}

            {/* Invite Modal */}
            {currentServer && (
                <InviteModal
                    isOpen={showInviteModal}
                    onClose={() => setShowInviteModal(false)}
                    serverId={currentServer.id}
                    serverName={currentServer.name}
                />
            )}

            {/* Server Settings Modal */}
            {currentServer && (
                <ServerSettingsModal
                    // Keyed on the server: a server switch while the modal is open
                    // (an Android notification tap can do that) must remount it with
                    // the NEW server's values — the reset effect inside only runs on
                    // the open transition, so without this key a stale form for A
                    // could be saved onto B.
                    key={currentServer.id}
                    isOpen={showSettingsModal}
                    onClose={() => { setShowSettingsModal(false); setSettingsInitialTab('overview'); }}
                    onSave={async () => {
                        // `currentServer` is a useState SNAPSHOT taken at switch time and
                        // the rail reads the react-query cache, so a save must refresh the
                        // query (the old code fetched the fresh list and then dispatched a
                        // 'refreshServers' event nothing listened to — every setting looked
                        // reverted on reopen). fetchQuery goes THROUGH the query, so the
                        // cache gets the structurally-shared row and the sync effect above
                        // re-seats currentServer from it; a blind setQueryData of a
                        // pre-fetched list could resurrect a server a concurrent
                        // RemovedFromServer had just dropped. Throws if the GET fails, so
                        // the modal can say "saved, but couldn't refresh" instead of lying.
                        await queryClient.fetchQuery({ queryKey: keys.servers, queryFn: listServers, staleTime: 0 });
                    }}
                    serverId={currentServer.id}
                    serverName={currentServer.name}
                    isOwner={currentServer.owner_id === currentUser?.sub}
                    initialIsPublic={currentServer.is_public ?? false}
                    initialRequireMediaE2ee={currentServer.require_media_e2ee ?? false}
                    initialDescription={currentServer.description ?? ''}
                    initialIconFileId={currentServer.icon_file_id}
                    // Clips policy (docs/CLIPS.md). `clipsSupported` false = a
                    // pre-Clips server: the block renders disabled with a note.
                    clipsSupported={typeof currentServer.clip_max_seconds === 'number'}
                    initialClipsEnabled={currentServer.clips_enabled === true}
                    initialClipMaxSeconds={currentServer.clip_max_seconds ?? 120}
                    initialClipChannelId={currentServer.clip_channel_id ?? null}
                    // Deliberately NOT defaulted here: undefined = the backend
                    // predates the setting, and the modal renders the control
                    // disabled instead of pretending a save would stick.
                    initialAfkTimeoutMinutes={currentServer.afk_timeout_minutes}
                    // Games (docs/GAMES.md): undefined = a pre-games backend.
                    initialGamesEnabled={currentServer.games_enabled}
                    modesSupported={modesSupported}
                    initialTab={settingsInitialTab}
                />
            )}

            {/* Edit Server Profile — per-server nickname */}
            {nickEditServer && (
                <div className="settings-modal-overlay" onClick={() => setNickEditServer(null)}>
                    <div className="nick-edit-modal" onClick={e => e.stopPropagation()}>
                        <h3>Your profile on {nickEditServer.name}</h3>
                        <p className="settings-hint">
                            A nickname shows instead of your display name, on this server only.
                            Leave it empty to clear.
                        </p>
                        <input
                            type="text"
                            value={nickEditValue}
                            maxLength={32}
                            placeholder={nickLoading ? 'Loading…' : 'Nickname'}
                            autoFocus
                            disabled={nickLoading}
                            onChange={e => setNickEditValue(e.target.value)}
                            onKeyDown={e => { if (e.key === 'Escape') setNickEditServer(null); }}
                        />
                        <div className="nick-edit-actions">
                            <button className="secondary-btn" onClick={() => setNickEditServer(null)}>
                                Cancel
                            </button>
                            <button
                                className="save-btn"
                                disabled={nickSaving || nickLoading}
                                onClick={async () => {
                                    if (!nickEditServer) return;
                                    setNickSaving(true);
                                    try {
                                        await setServerNickname(nickEditServer.id, nickEditValue.trim() || null);
                                        queryClient.invalidateQueries({ queryKey: keys.members(nickEditServer.id) });
                                        setNickEditServer(null);
                                    } catch (err) {
                                        console.error('Failed to set nickname:', err);
                                        tellUser('Could not set your nickname. You may not have permission on this server.');
                                    } finally {
                                        setNickSaving(false);
                                    }
                                }}
                            >
                                {nickSaving ? 'Saving…' : 'Save'}
                            </button>
                        </div>
                    </div>
                </div>
            )}

            {/* Friends Dashboard */}
            {showFriendsPanel && (
                <FriendsPanel
                    onStartDM={openDMConversation}
                    onClose={() => setShowFriendsPanel(false)}
                    initialTab={friendsTab}
                    onTabChange={setFriendsTab}
                    onOpenSettings={() => setShowSettings(true)}
                />
            )}

            {/* User Profile Settings */}
            <UserProfileSettings
                isOpen={showUserSettings}
                onClose={() => setShowUserSettings(false)}
            />

            {/* Full Settings Modal */}
            <SettingsModal
                isOpen={showSettings}
                onClose={() => setShowSettings(false)}
                onLogout={onLogout}
            />

            {showSupportReport && (
                <SupportReportModal
                    servers={servers}
                    currentUserId={currentUserId}
                    preferredServerId={currentVoiceChannel?.server_id ?? currentServer?.id ?? null}
                    onClose={() => setShowSupportReport(false)}
                />
            )}

            {/* Devices — first-class view. Rendered after FriendsPanel so it
                paints above the dashboard at the shared z-band while open.
                Absent entirely from a lite build (RC_ENABLED false): the
                chunk this Suspense would load is never fetched. */}
            {RC_ENABLED && showDevicesView && (
                <React.Suspense fallback={null}>
                    <DevicesView
                        onClose={() => leaveDevicesView('servers')}
                        onOpenSettings={() => setShowSettings(true)}
                    />
                </React.Suspense>
            )}

            {/* Púca Notes — desktop only, in the same slot. Mounted on first
                open and kept, hidden, until Chat itself goes (sign-out,
                expiry); `active` is whether it is the view on screen. */}
            {isTauri() && (notesOpened || notesForStickies) && (
                <React.Suspense fallback={null}>
                    <NotesDesktopView active={notesOnScreen} onSignOut={() => onLogout?.()} />
                </React.Suspense>
            )}

            {/* User Context Menu */}
            {userContextMenuTarget && (
                <UserContextMenu
                    userId={userContextMenuTarget.userId}
                    username={userContextMenuTarget.username}
                    showListenerControls={userContextMenuTarget.listenerControls}
                    position={userContextMenuTarget.position}
                    currentUserId={currentUserId}
                    canModerate={currentServer?.owner_id === currentUser?.sub}
                    onReport={currentServer && userContextMenuTarget.userId !== currentUserId
                        ? () => setReportTarget({
                            // Reported to the server being viewed. (The voice
                            // channel found above always belongs to it, so it
                            // never named another server; a stage tile for a
                            // call elsewhere still lands here. The report route
                            // checks the reported user is a member of it.)
                            serverId: currentServer.id,
                            userId: userContextMenuTarget.userId,
                            username: userContextMenuTarget.username,
                        })
                        : undefined}
                    customSoundsDisabled={allMembers.find(m => m.id === userContextMenuTarget.userId)?.custom_sounds_disabled ?? false}
                    // Voice moderation, from ANY surface that opened the menu —
                    // the member list included, whether or not the viewer is in
                    // voice (Discord does the same) — whenever we can locate the
                    // channel they are actually in: the target of both actions
                    // is that channel, not the one being viewed.
                    canMoveMembers={userContextMenuVoice?.canMoveMembers ?? false}
                    voiceMoveTargets={(userContextMenuVoice?.targets ?? [])
                        .map(c => ({ id: c.id, name: c.name, isAfk: c.is_afk }))}
                    onVoiceMove={(channelId) => {
                        if (!userContextMenuVoiceChannel) return;
                        void commitVoiceMove({
                            userId: userContextMenuTarget.userId,
                            username: userContextMenuTarget.username,
                            fromChannelId: userContextMenuVoiceChannel.id,
                        }, channelId);
                    }}
                    onVoiceDisconnect={() => {
                        const { userId, username } = userContextMenuTarget;
                        void disconnectVoiceMember(userId, username);
                    }}
                    onToggleCustomSounds={async (disable) => {
                        if (!currentServer) return;
                        try {
                            await setMemberCustomSoundsDisabled(currentServer.id, userContextMenuTarget.userId, disable);
                            queryClient.invalidateQueries({ queryKey: keys.members(currentServer.id) });
                        } catch (err) {
                            console.error('Failed to toggle custom sounds:', err);
                            tellUser('Failed to update custom sounds. You may not have permission.');
                        }
                    }}
                    onClose={() => setUserContextMenuTarget(null)}
                    onOpenProfile={() => {
                        const member = allMembers.find(m => m.id === userContextMenuTarget.userId);
                        if (member) {
                            setPopupPosition(userContextMenuTarget.position);
                            setSelectedMember(member);
                        }
                    }}
                    onStartDM={openDMConversation}
                    onKick={async () => {
                        if (!currentServer) return;
                        const { userId, username } = userContextMenuTarget;
                        if (!await askConfirm(`Kick ${username} from ${currentServer.name}? They can rejoin with a new invite.`)) return;
                        try {
                            await kickMember(currentServer.id, userId);
                            queryClient.invalidateQueries({ queryKey: keys.members(currentServer.id) });
                        } catch (err) {
                            console.error('Failed to kick member:', err);
                            tellUser('Failed to kick member. You may not have permission.');
                        }
                    }}
                    onBan={async () => {
                        if (!currentServer) return;
                        const { userId, username } = userContextMenuTarget;
                        if (!await askConfirm(`Ban ${username} from ${currentServer.name}? They cannot rejoin unless unbanned.`)) return;
                        try {
                            await banMember(currentServer.id, userId);
                            queryClient.invalidateQueries({ queryKey: keys.members(currentServer.id) });
                        } catch (err) {
                            console.error('Failed to ban member:', err);
                            tellUser('Failed to ban member. You may not have permission.');
                        }
                    }}
                />
            )}

            {/* User Profile Popup */}
            {selectedMember && currentServer && (
                <UserProfilePopup
                    member={selectedMember}
                    serverId={currentServer.id}
                    isOwner={currentServer.owner_id === currentUser?.sub}
                    currentUserId={currentUserId}
                    position={popupPosition}
                    onClose={() => setSelectedMember(null)}
                    onRolesUpdated={() => queryClient.invalidateQueries({ queryKey: keys.members(currentServer.id) })}
                    onStartDM={openDMConversation}
                    presentation={isMobile ? 'sheet' : 'anchored'}
                />
            )}

            {/* Server List - Far Left */}
            <ServerList
                currentServerId={currentServer?.id || null}
                onSelectServer={(server) => {
                    setShowFriendsPanel(false);
                    setShowDevicesView(false);
                    setShowNotesView(false);
                    switchServer(server);
                    if (isMobile) setMobilePanel('channels');
                }}
                onCreateServer={openServerWizard}
                onJoinServer={() => setShowJoinModal(true)}
                onOpenDevices={!RC_ENABLED ? undefined : () => {
                    // Toggle, like the Friends/Tasks rail buttons: pressing the
                    // active button again returns to wherever you were.
                    if (showDevicesView) {
                        leaveDevicesView('servers');
                        return;
                    }
                    setShowDevicesView(true);
                    setShowNotesView(false);
                    setShowFriendsPanel(false);
                    setShowChecklist(false); // drawer would cover the view
                    // THE SERVERS SLOT, not the chat slot — so the rail stays on
                    // screen beside the view (DevicesView.css anchors it at
                    // left: 72px there). Devices is the only destination whose
                    // ONLY entry point is the rail: Tasks has a bottom-nav
                    // button, Friends has the home icon. Sending it to the chat
                    // slot slid the rail away and left no visible way back
                    // except a non-obvious "Servers" tap — reported as "clicking
                    // devices doesn't show the rail".
                    if (isMobile) setMobilePanel('servers');
                }}
                devicesActive={RC_ENABLED && showDevicesView}
                onMarkedRead={(serverId) => {
                    // Only the current server has live per-channel badge state;
                    // clear it optimistically (server-side is already updated).
                    if (serverId === currentServer?.id) setUnreadCounts(new Map());
                    clearServerUnread(serverId);
                    // And its notifications here, every one of them (the server
                    // tells this account's other devices: src/read_elsewhere.rs).
                    const known = queryClient.getQueryData<Channel[]>(keys.channels(serverId))?.map(c => c.id) ?? [];
                    const channelIds = [...new Set([...known, ...groupChannelIdsOf(serverId)])];
                    if (channelIds.length > 0) {
                        void takeAwayReadElsewhere({ kind: 'channels', serverId, channelIds, wholeServer: true });
                    }
                }}
                onEditServerProfile={(server) => {
                    setNickEditServer(server);
                    if (server.id === currentServer?.id) {
                        nickFetchServerRef.current = null;
                        setNickLoading(false);
                        setNickEditValue(allMembers.find(m => m.id === currentUserId)?.server_nickname ?? '');
                        return;
                    }
                    // Any OTHER server: its member list isn't loaded, so fetch it
                    // before showing the field. Starting blank was silent data
                    // loss — the empty box read as "no nickname set", and Save
                    // sends `trim() || null`, so dismissing the dialog with the
                    // button deleted a nickname the user never saw.
                    setNickEditValue('');
                    setNickLoading(true);
                    nickFetchServerRef.current = server.id;
                    queryClient
                        .fetchQuery({
                            queryKey: keys.members(server.id),
                            queryFn: () => fetchMembersWithPresence(server.id),
                        })
                        .then((members: MemberWithRoles[]) => {
                            if (nickFetchServerRef.current !== server.id) return; // dialog moved on
                            setNickEditValue(members.find(m => m.id === currentUserId)?.server_nickname ?? '');
                        })
                        .catch(err => {
                            console.error('Failed to load nickname for server:', err);
                            // Re-enabling Save over a field that never populated
                            // recreates the exact data loss this fetch prevents:
                            // Save sends `trim() || null`, deleting a nickname
                            // the user never saw. Close the dialog instead.
                            if (nickFetchServerRef.current === server.id) {
                                nickFetchServerRef.current = null;
                                setNickEditServer(null);
                                tellUser('Could not load your current nickname for that server. Try again.');
                            }
                        })
                        .finally(() => {
                            if (nickFetchServerRef.current === server.id) setNickLoading(false);
                        });
                }}
                // These two existed as menu items but the callbacks were never
                // passed — "Server Settings" and "Invite People" in the rail's
                // context menu silently did nothing. Both modals read
                // currentServer, so switch first when invoked from another
                // server's icon.
                onServerSettings={(server) => {
                    if (server.id !== currentServer?.id) switchServer(server);
                    setShowSettingsModal(true);
                }}
                onInviteToServer={(server) => {
                    if (server.id !== currentServer?.id) switchServer(server);
                    setShowInviteModal(true);
                }}
                canInviteCurrent={canCreateInvite}
                // Desktop: Púca Notes, a toggle like Devices, and the
                // highlight follows it — the Tasks view is then the home
                // dashboard's tab (the sidebar's Tasks, the Friends panel's
                // tab), so it lights the home button. Elsewhere: the Tasks view.
                onOpenNotes={notesInApp ? (showNotesView ? leaveNotesView : openNotesView) : openTasksView}
                onOpenDiscord={openDiscord}
                notesActive={notesInApp ? showNotesView : showFriendsPanel && friendsTab === 'tasks'}
                showingFriends={notesInApp ? showFriendsPanel : showFriendsPanel && friendsTab !== 'tasks'}
                onShowFriends={() => {
                    setFriendsTab('online');
                    setShowFriendsPanel(true);
                    setShowDevicesView(false);
                    setShowNotesView(false);
                    setShowChecklist(false); // drawer would cover the dashboard
                    if (isMobile) setMobilePanel('chat');
                }}
                currentUserId={currentUserId}
                onLeaveServer={(server) => goFromServer(server, leaveServer, 'Failed to leave server')}
                onDisbandServer={(server) => goFromServer(server, deleteServer, 'Failed to delete server')}
            />

            {/* Left Sidebar - Channels and Voice */}
            <aside className="sidebar">
                {/* Server Header with Settings — only when a server is selected
                    (after a kick/ban or with no servers there is nothing to head). */}
                {currentServer && (
                    <div className="server-header">
                        <h2 className="server-name">{currentServer.name}</h2>
                        <button
                            className="server-settings-btn"
                            onClick={() => setShowSettingsModal(true)}
                            title="Server Settings"
                        >
                            <SettingsIcon />
                        </button>
                    </div>
                )}
                {currentServer && modesSupported && (
                    <ModeSelector
                        data={modesData}
                        activeModeId={activeModeId}
                        homeName={activeHome?.name ?? null}
                        onOpen={(at, opener, fromKeyboard) => modesData && showContextMenuAt(at, modeMenuItems({
                            data: modesData,
                            activeModeId,
                            homeName: activeHome?.name ?? null,
                            onSwitch: (id) => { void switchMode(id); },
                            onCallBack: () => { void callBackToHome(); },
                            onManage: () => { setSettingsInitialTab('modes'); setShowSettingsModal(true); },
                        }), opener, 'Mode', fromKeyboard)}
                    />
                )}

                {/* Scrollable middle: channel/DM sections. Scrolls on its own so
                    the voice panel + profile bar below stay pinned and visible
                    at any window height. */}
                <div className="sidebar-scroll">

                {/* Server channel sections — only in a server. In the home/DM
                    view (currentServer null) the sidebar collapses to just the
                    DM list below, so we don't show empty channel headers. */}
                {currentServer && (<>
                {/* Text Channels Section */}
                <div className="sidebar-section">
                    <div className="sidebar-header">
                        <h3>
                            <button
                                type="button"
                                className="section-toggle"
                                data-testid="toggle-text-channels"
                                aria-expanded={!foldedHere.has('text')}
                                aria-controls="text-channel-list"
                                aria-label={foldedHere.has('text')
                                    ? `Text Channels, folded${textList.hidden > 0 ? `, ${textList.hidden} hidden` : ''}. Show them`
                                    : 'Text Channels. Fold them away'}
                                onClick={() => toggleCollapsed(currentServer.id, 'text')}
                            >
                                {foldedHere.has('text') ? <ChevronRightIcon /> : <ChevronDownIcon />}
                                <span>Text Channels</span>
                                {foldedHere.has('text') && textList.hidden > 0 && <span className="section-hidden">{textList.hidden} hidden</span>}
                            </button>
                        </h3>
                        <button
                            className="add-channel-btn"
                            onClick={() => openCreateChannel(0)}
                            title="Create Text Channel"
                        >
                            +
                        </button>
                    </div>
                    <ul className="channel-list" id="text-channel-list">

                        {/* Server-wide "All checklists" board — only when the server
                            has at least one checklist channel. */}
                        {modeShownChannels.some(c => c.has_checklist) && (!foldedHere.has('text') || showAllChecklists) && (
                            <li
                                className={`channel ${showAllChecklists ? 'active' : ''}`}
                                onClick={() => {
                                    setShowAllChecklists(true);
                                    setCurrentChannel(null);
                                    setCurrentCollection(null);
                                    setCurrentDM(null);
                                    setShowFriendsPanel(false);
                                    setShowDevicesView(false);
                                    setShowNotesView(false);
                                    if (isMobile) setMobilePanel('chat');
                                }}
                                title="View every checklist in this server"
                            >
                                <span className="hash"><ChecklistIcon /></span>
                                <span className="channel-name">All Checklists</span>
                            </li>
                        )}

                        {/* Parent Channels (Collections) and Top-level Text Channels.
                            "Hide Muted Channels" (server context menu) filters muted
                            ones out — except the channel currently open, which must
                            never vanish from under the reader. */}
                        {textList.rows
                            .map(({ channel, subchannels, folded }) => {
                                const unreadCount = currentServerMuted ? 0 : (unreadCounts.get(channel.id) || 0);
                                const isCollection = channel.channel_type === 2;

                                return (
                                    <React.Fragment key={channel.id}>
                                        <li
                                            className={`channel ${currentChannel?.id === channel.id ? 'active' : ''} ${unreadCount > 0 ? 'has-unread' : ''} ${draggingChannelId === channel.id ? 'dragging' : ''} ${dragOverChannelId === channel.id ? 'drag-over' : ''} ${isCollection ? 'collection-parent' : ''}`}
                                            onClick={() => handleChannelClick(channel)}
                                            onContextMenu={(e) => showContextMenu(e, [
                                                ...(isCollection ? [{
                                                    id: 'create-subchannel',
                                                    label: 'Create Subchannel',
                                                    // `as const`: this literal sits inside a spread, which
                                                    // does NOT inherit the array's ContextMenuItem context,
                                                    // so a bare 'plus' widens to string and fails IconName.
                                                    icon: 'plus' as const,
                                                    onClick: () => openCreateChannel(0, channel.id),
                                                }] : []),
                                                {
                                                    id: 'mute-channel',
                                                    label: isChannelMuted(channel.id) ? 'Unmute Channel' : 'Mute Channel',
                                                    icon: isChannelMuted(channel.id) ? 'bell' : 'bell-off',
                                                    onClick: () => { toggleChannelMute(channel.id); setVoiceUpdateTrigger(p => p + 1); },
                                                },
                                                menuItems.channel.edit(() => setEditingChannel(channel)),
                                                menuItems.channel.delete(() => handleDeleteChannel(channel.id)),
                                                menuItems.separator(),
                                                menuItems.channel.copyId(channel.id),
                                            ])}
                                            onMouseDown={(e) => handleChannelMouseDown(e, channel)}
                                            onMouseEnter={() => handleChannelMouseEnter(channel)}
                                            onMouseLeave={handleChannelMouseLeave}
                                            style={{ cursor: draggingChannelId ? 'grabbing' : (currentServer?.owner_id === currentUserId ? 'grab' : 'pointer') }}
                                        >
                                            {/* Fold this collection's subchannels away, as Discord's category arrow
                                                does. Not offered while the whole section is folded: that fold
                                                decides first, and the section's own button is the one to press. */}
                                            {isCollection && !foldedHere.has('text') && (
                                                <button
                                                    type="button"
                                                    className="collection-toggle"
                                                    data-testid="toggle-collection"
                                                    data-channel-id={channel.id}
                                                    aria-expanded={!folded}
                                                    aria-label={folded ? `${channel.name}, folded. Show its channels` : `${channel.name}. Fold its channels away`}
                                                    onMouseDown={(e) => e.stopPropagation()}
                                                    onClick={(e) => { e.stopPropagation(); toggleCollapsed(currentServer.id, `c${channel.id}`); }}
                                                >
                                                    {folded ? <ChevronRightIcon /> : <ChevronDownIcon />}
                                                </button>
                                            )}
                                            <span className="hash">{channel.has_checklist ? <ChecklistIcon /> : isCollection ? <FolderIcon /> : <HashIcon />}</span>
                                            <span className="channel-name">{channel.name}</span>
                                            {folded && (() => {
                                                const held = (textListBase.find(r => r.channel.id === channel.id)?.subchannels.length ?? 0) - subchannels.length;
                                                return held > 0 ? <span className="section-hidden">{held} hidden</span> : null;
                                            })()}
                                            {unreadCount > 0 && (
                                                <span className="unread-badge">{unreadCount > 99 ? '99+' : unreadCount}</span>
                                            )}
                                        </li>
                                        {/* Render Subchannels if Collection */}
                                        {isCollection && subchannels.map(sub => {
                                            const subUnread = currentServerMuted ? 0 : (unreadCounts.get(sub.id) || 0);
                                            return (
                                                <li
                                                    key={sub.id}
                                                    className={`channel subchannel ${currentChannel?.id === sub.id ? 'active' : ''} ${subUnread > 0 ? 'has-unread' : ''} ${draggingChannelId === sub.id ? 'dragging' : ''} ${dragOverChannelId === sub.id ? 'drag-over' : ''}`}
                                                    onClick={() => handleChannelClick(sub)}
                                                    onContextMenu={(e) => showContextMenu(e, [
                                                        {
                                                            id: 'mute-channel',
                                                            label: isChannelMuted(sub.id) ? 'Unmute Channel' : 'Mute Channel',
                                                            icon: isChannelMuted(sub.id) ? 'bell' : 'bell-off',
                                                            onClick: () => { toggleChannelMute(sub.id); setVoiceUpdateTrigger(p => p + 1); },
                                                        },
                                                        menuItems.channel.edit(() => setEditingChannel(sub)),
                                                        menuItems.channel.delete(() => handleDeleteChannel(sub.id)),
                                                        menuItems.separator(),
                                                        menuItems.channel.copyId(sub.id),
                                                    ])}
                                                    onMouseDown={(e) => handleChannelMouseDown(e, sub)}
                                                    onMouseEnter={() => handleChannelMouseEnter(sub)}
                                                    onMouseLeave={handleChannelMouseLeave}
                                                    style={{ cursor: draggingChannelId ? 'grabbing' : (currentServer?.owner_id === currentUserId ? 'grab' : 'pointer') }}
                                                >
                                                    <span className="sub-icon">↳</span>
                                                    <span className="hash">{sub.has_checklist ? <ChecklistIcon /> : <HashIcon />}</span>
                                                    <span className="channel-name">{sub.name}</span>
                                                    {subUnread > 0 && (
                                                        <span className="unread-badge">{subUnread > 99 ? '99+' : subUnread}</span>
                                                    )}
                                                </li>
                                            );
                                        })}
                                    </React.Fragment>
                                );
                            })}
                    </ul>
                </div>

                {/* Voice Channels Section */}
                <div className="sidebar-section">
                    <div className="sidebar-header">
                        <h3>
                            <button
                                type="button"
                                className="section-toggle"
                                data-testid="toggle-voice-channels"
                                aria-expanded={!foldedHere.has('voice')}
                                aria-controls="voice-channel-list"
                                aria-label={foldedHere.has('voice')
                                    ? `Voice Channels, folded${voiceListed.length - voiceDrawn.length > 0 ? `, ${voiceListed.length - voiceDrawn.length} empty hidden` : ''}. Show them`
                                    : 'Voice Channels. Fold away the empty ones'}
                                onClick={() => toggleCollapsed(currentServer.id, 'voice')}
                            >
                                {foldedHere.has('voice') ? <ChevronRightIcon /> : <ChevronDownIcon />}
                                <span>Voice Channels</span>
                                {foldedHere.has('voice') && voiceListed.length - voiceDrawn.length > 0 && (
                                    <span className="section-hidden">{voiceListed.length - voiceDrawn.length} empty</span>
                                )}
                            </button>
                        </h3>
                        <button
                            className="add-channel-btn"
                            onClick={() => openCreateChannel(1)}
                            title="Create Voice Channel"
                        >
                            +
                        </button>
                    </div>
                    <ul
                        className="channel-list voice-channel-list"
                        id="voice-channel-list"
                        ref={setVoiceDragContainer}
                        onPointerDown={onVoiceDragPointerDown}
                    >
                        {voiceDrawn
                            // AFK is always pinned last; the rest keep server order.
                            .sort((a, b) => (a.is_afk ? 1 : 0) - (b.is_afk ? 1 : 0))
                            .map(channel => {
                            const voiceUsers = getVoiceUsersInRoom(`voice_${channel.id}`);
                            return (
                                // The drop target is the WHOLE block, not just
                                // the name row: when you drag someone into a
                                // channel you aim at the people already in it,
                                // and the occupant list is a sibling of that
                                // row. Targeting the row alone meant dropping
                                // onto the obvious place hit nothing at all.
                                <li
                                    key={channel.id}
                                    className={`voice-channel-container ${voiceDragState.overChannelId === channel.id ? 'voice-drop-target' : ''}`}
                                    data-voice-drop={channel.id}
                                >
                                    <div
                                        className={`channel voice-channel ${channel.is_afk ? 'afk' : ''} ${currentVoiceChannel?.id === channel.id ? 'active' : ''} ${draggingChannelId === channel.id ? 'dragging' : ''} ${dragOverChannelId === channel.id ? 'drag-over' : ''}`}
                                        // Automation contract (docs/AUTOMATION.md): open + join.
                                        data-testid="voice-channel"
                                        data-channel-id={channel.id}
                                        // Reachable by keyboard, which brings up who is in the room
                                        // (VoiceRosterTip below). Enter or Space does what a click does.
                                        role="button"
                                        tabIndex={0}
                                        aria-label={`${channel.name}, ${voiceUsers.length === 0 ? 'empty' : `${voiceUsers.length} in the channel`}`}
                                        onKeyDown={(e) => {
                                            // A push-to-talk or mute key on Space or Enter is taken by the hotkeys first (api/hotkeys.ts
                                            // preventDefaults it), and a control's own handler has to ask.
                                            if (e.defaultPrevented || e.target !== e.currentTarget || e.repeat || e.ctrlKey || e.metaKey || e.altKey) return;
                                            if (e.key === 'Enter' || e.key === ' ') {
                                                e.preventDefault();
                                                handleChannelClick(channel);
                                            }
                                        }}
                                        onClick={() => handleChannelClick(channel)}
                                        onContextMenu={(e) => showContextMenu(e, [
                                            menuItems.channel.edit(() => setEditingChannel(channel)),
                                            menuItems.channel.delete(() => handleDeleteChannel(channel.id)),
                                            menuItems.separator(),
                                            menuItems.channel.copyId(channel.id),
                                        ])}
                                        onMouseDown={(e) => { if (!channel.is_afk) handleChannelMouseDown(e, channel); }}
                                        onMouseEnter={() => { if (!channel.is_afk) handleChannelMouseEnter(channel); }}
                                        onMouseLeave={handleChannelMouseLeave}
                                        style={{ cursor: draggingChannelId ? 'grabbing' : (!channel.is_afk && currentServer?.owner_id === currentUserId ? 'grab' : 'pointer') }}
                                    >
                                        <span className="voice-icon">{channel.is_afk ? <MoonIcon /> : <SpeakerIcon />}</span>
                                        {channel.name}
                                        {/* The call's activity is on (docs/GAMES.md) - known
                                            to the people in this call only. */}
                                        {voiceTable && voiceRoomId === `voice_${channel.id}` && (
                                            <span className="voice-activity-chip" title={`${GAME_NAMES[voiceTable.kind]} is on in this call`}>
                                                <RocketIcon /> {GAME_NAMES[voiceTable.kind]}
                                            </span>
                                        )}
                                        {/* Mouse resting on the row, or the keyboard on it: who is in the
                                            room, or that nobody is (VoiceRosterCard.tsx). */}
                                        <VoiceRosterTip
                                            title={channel.name}
                                            people={voiceUsers.map(u => {
                                                const m = allMembers.find(x => x.id === u.id);
                                                return {
                                                    id: u.id,
                                                    name: m?.server_nickname || m?.display_name || u.username,
                                                    muted: u.isMuted,
                                                    deafened: u.isDeafened,
                                                    noMic: u.noMic,
                                                    live: isUserStreaming(u.id),
                                                };
                                            })}
                                        />
                                    </div>
                                    {/* Show users in this voice channel */}
                                    {voiceUsers.length > 0 && (
                                        <ul className="voice-users-list">
                                            {voiceUsers.map(user => {
                                                const member = allMembers.find(m => m.id === user.id);
                                                const avatarId = member?.avatar_file_id;
                                                const isStreaming = isUserStreaming(user.id);
                                                const isDraggableVoiceRow = canMoveVoiceMembers
                                                    && !channel.is_afk
                                                    && user.id !== currentUserId;
                                                return (
                                                    <SpeakingLi
                                                        key={user.id}
                                                        userId={user.id}
                                                        className={`voice-user-item ${user.isMuted ? 'muted' : ''} ${user.connecting ? 'connecting' : ''} ${voiceDragState.dragging?.userId === user.id ? 'voice-dragging' : ''}`}
                                                        // Drag source. The attributes are what the hook
                                                        // picks rows up by, so a row that must not move
                                                        // simply does not carry them:
                                                        //  - AFK, because nobody is dragged OUT of it.
                                                        //    Leaving it draggable meant a drag that
                                                        //    highlighted nothing and did nothing on
                                                        //    release — indistinguishable from broken.
                                                        //    Mirrors the channel-reorder drag, which
                                                        //    also excludes AFK.
                                                        //  - yourself, which the API refuses outright
                                                        //    ("use the channel list"); offering the
                                                        //    gesture would only ever produce an error.
                                                        // The context menu carries the same rules, so
                                                        // neither surface promises what the other denies.
                                                        {...(isDraggableVoiceRow ? {
                                                            'data-voice-user': user.id,
                                                            'data-voice-username': member?.display_name || user.username,
                                                            'data-voice-from': channel.id,
                                                            title: 'Drag onto another voice channel to move them',
                                                            style: { cursor: voiceDragState.dragging ? 'grabbing' : 'grab' },
                                                        } : {})}
                                                        onClick={(e) => {
                                                            if (isStreaming) {
                                                                selectStream(user.id);
                                                                useStreamStore.getState().setFocusedStream(user.id);
                                                                setViewMode('stream');
                                                            } else {
                                                                setUserContextMenuTarget({
                                                                    userId: user.id,
                                                                    username: user.username,
                                                                    listenerControls: true,
                                                                    position: { x: e.clientX, y: e.clientY }
                                                                });
                                                            }
                                                        }}
                                                        onContextMenu={(e) => {
                                                            e.preventDefault();
                                                            setUserContextMenuTarget({
                                                                userId: user.id,
                                                                username: user.username,
                                                                listenerControls: true,
                                                                position: { x: e.clientX, y: e.clientY }
                                                            });
                                                        }}
                                                    >
                                                        <SpeakingDiv userId={user.id} className="voice-user-avatar-small">
                                                            <SmartAvatar
                                                                userId={user.id}
                                                                fileId={avatarId}
                                                                fallback={<span>{user.username[0]?.toUpperCase()}</span>}
                                                            />
                                                        </SpeakingDiv>
                                                        <span className="voice-user-name">
                                                            {member?.display_name || user.username}
                                                            {globalCameraUsers.has(user.id) && <span className="camera-badge-mini" title="Camera On"><CameraIcon /></span>}
                                                            {isStreaming && <span className="live-badge-mini">LIVE</span>}
                                                        </span>
                                                        <div className="voice-user-indicators">
                                                            {/* Clip replay buffer armed on their machine: the last few
                                                                minutes of this call are being kept (advisory — a
                                                                cooperating client asserts it; docs/CLIPS.md). */}
                                                            {user.isBuffering && <span className="voice-status-icon buffering" title="Clip buffer on — the last few minutes of this call are being kept on their PC" aria-label="Clip buffer on"><ClipIcon /></span>}
                                                            {/* Seated at the call's activity (docs/GAMES.md). */}
                                                            {voiceTable && voiceRoomId === `voice_${channel.id}` && seatedInCall.has(user.id) && (
                                                                <span className="voice-status-icon playing" title={`Playing ${GAME_NAMES[voiceTable.kind]}`} aria-label={`Playing ${GAME_NAMES[voiceTable.kind]}`}>
                                                                    <CardsIcon />
                                                                </span>
                                                            )}
                                                            {/* In the channel, media not yet reachable — the join
                                                                chime is being held (set only by the in-call panel). */}
                                                            {user.connecting && <span className="voice-status-icon connecting" title={mediaE2eeExplanation('negotiating', member?.display_name || user.username) ?? ''}><LockOpenIcon /></span>}
                                                            {/* Mic, not speaker: "muted" here is the user's own mic, and
                                                                VoiceStage renders the same isMuted flag as MicOffIcon. */}
                                                            {/* No microphone at all (docs/STREAM_ONLY.md) reads
                                                                as that, not as muted: there is nothing to unmute. */}
                                                            {user.noMic
                                                                ? <span className="voice-status-icon no-mic" title="No microphone" aria-label="No microphone"><NoMicIcon /></span>
                                                                : user.isMuted && <span className="voice-status-icon muted" title="Muted"><MicOffIcon /></span>}
                                                            {user.isDeafened && <span className="voice-status-icon deafened" title="Deafened"><HeadphonesOffIcon /></span>}
                                                        </div>
                                                    </SpeakingLi>
                                                );
                                            })}
                                        </ul>
                                    )}
                                </li>
                            );
                        })}
                    </ul>
                </div>
                </>)}

                {/* Home/DM view — the same left column the Friends dashboard
                    shows (search + Friends/Tasks nav + DM list), so opening a
                    DM only swaps the main content instead of dumping the user
                    on a bare stand-alone screen. NEVER rendered inside a
                    server: a server's sidebar is channels only. Skipped while
                    the dashboard overlay is up — it has its own copy, and two
                    mounted instances just duplicate DOM behind the overlay. */}
                {!currentServer && !showFriendsPanel && (
                    <HomeSidebar
                        dmConversations={dmConversations}
                        friendsActive={false}
                        tasksActive={false}
                        activeDMId={currentDM?.id ?? null}
                        searchQuery={homeSearchQuery}
                        onSearchQueryChange={setHomeSearchQuery}
                        onNavFriends={() => {
                            setFriendsTab('online');
                            setShowFriendsPanel(true);
                            setShowDevicesView(false);
                            setShowNotesView(false);
                            setShowChecklist(false); // drawer would cover the dashboard
                            if (isMobile) setMobilePanel('chat');
                        }}
                        onNavTasks={openTasksView}
                        onSelectDM={openDMConversation}
                        onStartUserDM={startDMWithUser}
                    />
                )}

                {/* Spacer to push user profile to bottom. Server context only —
                    in the home/DM view the HomeSidebar is itself flex:1, and a
                    flex:1 spacer beside it would steal half the column. */}
                {currentServer && <div className="sidebar-spacer"></div>}

                </div>{/* /sidebar-scroll */}

                {/* "You're in Lounge on your PC" - Leave / Move here. Only while
                    this device is in no call; the store is filled only by a
                    server that understands both actions. Desktop: in the
                    sidebar where the voice panel sits. Mobile: portaled, like
                    the voice panel, so it rides above the bottom nav on every
                    panel. */}
                {(() => {
                    const banner = (
                        <OwnVoiceBanner
                            inCallHere={!!currentVoiceChannel}
                            onLeave={leaveOwnCallElsewhere}
                            onMoveHere={moveOwnCallHere}
                            here={thisDeviceShape(isMobile, isTauri(), isNativeMobile())}
                        />
                    );
                    return isMobile ? createPortal(banner, document.body) : banner;
                })()}

                {/* Voice Control Panel */}
                {currentVoiceChannel && (() => {
                    const panel = (
                        <VoicePanel
                            key={currentVoiceChannel.id}
                            roomId={`voice_${currentVoiceChannel.id}`}
                            channelName={currentVoiceChannel.name}
                            currentUserId={currentUserId}
                            currentUsername={currentUser?.username || 'Unknown'}
                            memberAvatars={new Map(allMembers.map(m => [m.id, m.avatar_file_id || null]))}
                            memberSounds={voiceMemberSounds}
                            onDisconnect={(cutByServer) => {
                                if (cutByServer) sfuCutRef.current = { channelId: currentVoiceChannel.id, at: Date.now(), leaveUnanswered: true };
                                setCurrentVoiceChannel(null);
                            }}
                            // The voice channel may belong to a different server than the
                            // one currently viewed — resolve its own server's policy.
                            serverRequireMediaE2ee={
                                (servers.find(s => s.id === currentVoiceChannel.server_id) ?? currentServer)
                                    ?.require_media_e2ee ?? false
                            }
                            isAfkChannel={!!currentVoiceChannel.is_afk}
                            // Same voice-channel's-own-server resolution as the
                            // E2EE policy above; missing field = older backend,
                            // keep the historic 15 minutes.
                            afkTimeoutMs={
                                ((servers.find(s => s.id === currentVoiceChannel.server_id) ?? currentServer)
                                    ?.afk_timeout_minutes ?? 15) * 60_000
                            }
                            sfuMode={!!currentVoiceChannel.sfu_mode}
                            // Activities (docs/GAMES.md): the rocket beside camera and
                            // screen share, for someone who may play here.
                            onOpenActivities={voiceGamesGate.launcher ? openActivityPicker : undefined}
                            // SPEAK / CONNECT hints for this voice channel, read at join
                            // (hasPerm keeps an old server's missing bits "allowed").
                            // The server's VoiceSpeakState is the authority in the call.
                            // From the FRESH channel-list row when the voice channel is on
                            // the viewed server (ChannelPermsChanged refetches that list),
                            // else the row captured when it was clicked. currentVoiceChannel
                            // itself is not swapped: the panel reads sfuMode once at join.
                            canSpeak={hasPerm((channels.find(c => c.id === currentVoiceChannel.id) ?? currentVoiceChannel).my_permissions, PERM.SPEAK)}
                            canConnect={hasPerm((channels.find(c => c.id === currentVoiceChannel.id) ?? currentVoiceChannel).my_permissions, PERM.CONNECT)}
                            // A stream-only account (docs/STREAM_ONLY.md) joins with no
                            // microphone and no idle move.
                            streamOnly={isRestricted((channels.find(c => c.id === currentVoiceChannel.id) ?? currentVoiceChannel).my_permissions, PERM.STREAM_ONLY)}
                            arrivalChoice={currentVoiceChannel.movedWith ?? null}
                            // Clips policy of the VOICE channel's server (docs/CLIPS.md) —
                            // not the viewed one; the default post target is the viewed
                            // channel only when it belongs to that server.
                            clipPolicy={(() => {
                                const vs = servers.find(s => s.id === currentVoiceChannel.server_id) ?? currentServer ?? null;
                                return {
                                    available: clipsAvailable(vs),
                                    serverClipsEnabled: vs && typeof vs.clip_max_seconds === 'number' ? vs.clips_enabled === true : undefined,
                                    viewerIsOwner: !!vs && vs.owner_id === currentUser?.sub,
                                    serverId: vs?.id ?? null,
                                    maxSeconds: vs?.clip_max_seconds ?? 120,
                                    pinnedChannelId: vs?.clip_channel_id ?? null,
                                    defaultTargetChannelId: currentChannel && vs && currentChannel.server_id === vs.id && currentChannel.channel_type === 0 ? currentChannel.id : null,
                                    voiceChannelPerms: currentVoiceChannel.my_permissions ?? null,
                                };
                            })()}
                            onInactive={() => {
                                // Move an idle user to the AFK channel of the server the
                                // VOICE channel belongs to. `channels` is the VIEWED
                                // server's list — browsing server B while in voice on
                                // server A would look up B's AFK channel — so resolve
                                // against the voice channel's own server instead.
                                resolveAfkTarget(queryClient, currentVoiceChannel)
                                    .then(afk => {
                                        if (!afk) return;
                                        // The resolve may have hit the network: the user
                                        // can have left voice or switched channels while
                                        // it ran, and moving them now would drag them
                                        // back into a call they already exited.
                                        setCurrentVoiceChannel(prev =>
                                            prev && prev.id === currentVoiceChannel.id && !prev.is_afk ? afk : prev
                                        );
                                    })
                                    .catch(err => console.error('AFK move: failed to resolve target channel:', err));
                            }}
                        />
                    );
                    // On mobile, .sidebar always carries a CSS `transform` (mobile.css
                    // slides panels in/out with it) — any non-`none` transform on an
                    // ancestor makes it a containing block for position:fixed
                    // descendants, trapping the voice panel inside the sidebar's box
                    // and hiding it (along with the sidebar) whenever you're actually
                    // looking at chat instead of the channel list. Portal it to <body>
                    // so its fixed positioning is relative to the real viewport,
                    // matching mobile.css's intent of a persistent mini-bar above the
                    // bottom nav regardless of which panel is active.
                    return isMobile ? createPortal(panel, document.body) : panel;
                })()}

                {/* User Profile Bar at Bottom */}
                <div className="user-profile-bar">
                    <div
                        className="user-profile-info"
                        onClick={() => setShowUserSettings(true)}
                        title="Edit Profile"
                    >
                        <div className="user-avatar">
                            {(() => {
                                const member = allMembers.find(m => m.id === currentUserId);
                                return (
                                    <SmartAvatar
                                        userId={currentUserId}
                                        fileId={member?.avatar_file_id}
                                        fallback={currentUser?.username?.[0]?.toUpperCase() || '?'}
                                    />
                                );
                            })()}
                        </div>
                        <div className="user-details">
                            <span className="user-username">{currentUser?.username || 'Unknown'}</span>
                            <span className={`user-status ${ownPresence}`}>{PRESENCE_LABEL[ownPresence === 'offline' ? 'online' : ownPresence]}</span>
                        </div>
                    </div>
                    <div className="user-actions">
                        <button
                            className="user-action-btn"
                            onClick={() => setShowSettings(true)}
                            title="Settings"
                        >
                            <SettingsIcon />
                        </button>
                    </div>
                </div>
            </aside>

            {/* Main Chat Area */}
            <main className="chat-main" style={currentDM ? undefined : modeLook?.style}>
                <header className="chat-header">
                    {currentDM ? (
                        <>
                            <span className="dm-icon">{currentDM.other_user_id === currentUserId ? <NoteIcon /> : <MessageIcon />}</span>
                            <h2>{currentDM.other_username}</h2>
                            <button
                                className="back-to-server-btn"
                                onClick={() => {
                                    // DMs live in the home/DM view now — closing one
                                    // returns to the Friends/DM home, not a server.
                                    setCurrentDM(null);
                                    setDmMessages([]);
                                    setFriendsTab('online');
                                    setShowFriendsPanel(true);
                                    setShowDevicesView(false);
                                    setShowNotesView(false);
                                    if (isMobile) setMobilePanel('chat');
                                }}
                                title="Back to messages"
                            >
                                Back
                            </button>
                            {/* DMs get the same search box as channels — it used
                                to exist only in the channel branch. */}
                            {searchBar}
                        </>
                    ) : (
                        <>
                            <span className="hash">
                                {currentCollection ? <FolderIcon /> : currentChannel?.has_checklist ? <ChecklistIcon /> : currentChannel?.channel_type === 2 ? <FolderIcon /> : currentChannel?.channel_type === 1 ? <SpeakerIcon /> : <HashIcon />}
                            </span>
                            <h2>{currentCollection?.name || currentChannel?.name || 'No channel selected'}</h2>
                            {(currentCollection?.description || currentChannel?.description) && (
                                <span className="channel-description">{currentCollection?.description || currentChannel?.description}</span>
                            )}
                            {/* Watch Streams button - shows when streams are active and user is in chat mode */}
                            {viewMode === 'chat' && getSelectedStreams().length > 0 && (
                                <button
                                    className="watch-streams-btn"
                                    onClick={() => setViewMode('stream')}
                                    title="Watch live streams"
                                    aria-label={`Watch live streams (${getSelectedStreams().length})`}
                                >
                                    <LiveDotIcon /><span className="watch-streams-label"> Watch Streams ({getSelectedStreams().length})</span>
                                    <span className="watch-streams-count" aria-hidden="true">{getSelectedStreams().length}</span>
                                </button>
                            )}
                            <button
                                className="checklist-toggle-btn"
                                onClick={() => setShowChecklist(!showChecklist)}
                                title={showChecklist ? "Hide Checklist" : "Show Checklist"}
                            >
                                <ChecklistIcon />
                            </button>
                            {currentChannel && (
                                <div className="pins-wrapper">
                                    <button
                                        className="pins-toggle-btn"
                                        onClick={togglePins}
                                        title="Pinned messages"
                                    >
                                        <PinIcon />
                                    </button>
                                    {showPins && (() => {
                                        // One filtered list drives the empty state AND the
                                        // rows, or hiding every pin leaves a blank panel
                                        // with no explanation.
                                        const visiblePins = pinnedMessages.filter(p => !isMessageHidden(p.id));
                                        return (
                                        <div className="pins-panel">
                                            <div className="pins-panel-header">
                                                <span>Pinned Messages</span>
                                                <button onClick={() => setShowPins(false)} title="Close"><CloseIcon /></button>
                                            </div>
                                            {visiblePins.length === 0 ? (
                                                <div className="pins-empty">No pinned messages yet.</div>
                                            ) : (
                                                visiblePins.map(p => (
                                                    <div key={p.id} className="pin-item">
                                                        <div className="pin-item-body">
                                                            <strong>{p.display_name || p.username}</strong>
                                                            <span><MessagePreview content={p.content} max={120} /></span>
                                                        </div>
                                                        <button
                                                            className="pin-unpin-btn"
                                                            onClick={() => handleUnpin(p.id)}
                                                            title="Unpin"
                                                        >
                                                            <CloseIcon />
                                                        </button>
                                                    </div>
                                                ))
                                            )}
                                        </div>
                                        );
                                    })()}
                                </div>
                            )}
                            {searchBar}
                        </>
                    )}
                    {/* Settings, from the chat itself. The only other cog
                        lives at the bottom of the channel sidebar, which the
                        overlay views cover on desktop and mobile keeps
                        off-canvas — this one is the always-reachable way in. */}
                    <button
                        className="chat-header-cog"
                        onClick={() => setShowSettings(true)}
                        title="Settings"
                        aria-label="Open settings"
                    >
                        <SettingsIcon />
                    </button>
                </header>

                {/* Mobile: the stream mini-player DOCKS here, between header and
                    messages, as a normal flex row of .chat-main. The floating
                    StreamPip (rendered near the end of this component for
                    desktop) is mouse-only and floated over the composer and
                    voice bar on phones; docked, the video reserves its own row
                    so you can watch, read replies and type at the same time.
                    Same component either way (picture only — stream audio is
                    StreamAudioHost's), and only ONE instance ever mounts
                    (isMobile picks which). */}
                {isMobile && showPip && viewMode === 'chat' && (
                    <StreamPip
                        docked
                        onExpand={() => {
                            setShowPip(false);
                            setShowNotesView(false);
                            setViewMode('stream');
                        }}
                        onClose={() => setShowPip(false)}
                        onStopWatching={() => {
                            // Deselecting every stream also closes the pip via
                            // the stream-state effect (no streams → showPip off).
                            getSelectedStreams().forEach(id => deselectStream(id, 'stop-watching-all'));
                        }}
                        poppedStreams={poppedStreams}
                        onTogglePopout={togglePopout}
                        // Never shows a stream that is in the OS window, on
                        // any engine; hidden (row collapsed) only when every
                        // watched stream is out there.
                        popoutMode={activePopoutMode}
                    />
                )}

                {/* "<mode> is on - Join <channel>" (docs/SERVER_MODES.md): the
                    activity notice's shape. No focus taken, no sound. */}
                {modeNotice && noticeMode && noticeServer?.active_mode_id === modeNotice.modeId && (
                    <ModeNotice
                        modeName={noticeMode.name}
                        otherServerName={modeNotice.serverId !== currentServer?.id ? noticeServer.name : null}
                        joinName={noticeJoinName(noticeHome, currentVoiceChannel?.id)}
                        onJoin={() => {
                            setModeNotice(null);
                            if (noticeHome) handleChannelClick(noticeHome);
                        }}
                        onOpenServer={() => { if (noticeServer) switchServer(noticeServer); }}
                        onDismiss={() => setModeNotice(null)}
                    />
                )}

                {/* "<name> started Poker - Join / Watch" (docs/GAMES.md,
                    *Activities*): to everyone in the call when an activity
                    starts. A status line, not a dialog - no focus taken, no
                    sound; gone when dismissed, acted on, or the table ends.
                    Not over the table itself. */}
                {callActivity.announce && voiceTable && callActivity.announce.table_id === voiceTable.table_id
                    && voiceGamesGate.available && viewMode !== 'table' && (
                    <ActivityNotice
                        name={activityStarterName(callActivity.announce.opened_by)}
                        kind={callActivity.announce.kind}
                        canJoin={voiceGamesGate.canSit}
                        onJoin={joinActivity}
                        onWatch={() => { dismissActivityNotice(); openGames(); }}
                        onDismiss={dismissActivityNotice}
                    />
                )}

                <div
                    ref={messagesContainerRef}
                    onScroll={handleMessagesScroll}
                    onWheel={cancelPinning}
                    onTouchStart={cancelPinning}
                    className="messages-container"
                    // Drag-and-drop attachments: any file dropped on the chat
                    // area goes through the same E2EE encrypt-and-upload path
                    // as the attach picker (dropping used to be a silent no-op)
                    // — only where the composer could send it (acceptsFileDrop).
                    onDragOver={(e) => {
                        if (acceptsFileDrop && e.dataTransfer?.types?.includes('Files')) e.preventDefault();
                    }}
                    onDrop={(e) => {
                        if (!acceptsFileDrop) return;
                        const files = Array.from(e.dataTransfer?.files ?? []);
                        if (files.length === 0) return;
                        e.preventDefault();
                        for (const file of files) enqueueUpload(file);
                    }}
                >
                    {/* Stream Stage - takes over main area when viewing streams */}
                    {showAllChecklists ? (
                        /* Server-wide "All checklists" board */
                        <AllChecklistsView
                            serverName={currentServer?.name || 'Server'}
                            channels={modeShownChannels}
                            onOpenChannel={(ch) => { setShowAllChecklists(false); handleChannelClick(ch); }}
                            currentUserId={currentUserId}
                            resolveUserName={resolveMemberName}
                        />
                    ) : viewMode === 'stream' ? (
                        <StreamStage
                            currentUserId={currentUserId}
                            onBackToChat={() => setViewMode('chat')}
                            // Mobile: leaving the fullscreen stage KEEPS the
                            // streams playing in the docked mini-player over
                            // chat — the desktop button deselects everything,
                            // which on a phone made "go type something" mean
                            // "stop watching".
                            onMinimize={isMobile ? () => {
                                setShowPip(true);
                                setViewMode('chat');
                            } : undefined}
                            poppedStreams={poppedStreams}
                            onTogglePopout={togglePopout}
                        />
                    ) : viewMode === 'voice' && currentVoiceChannel ? (
                        /* Persistent voice view — clicking the connected
                           voice channel lands here instead of disconnecting */
                        <VoiceStage
                            roomId={`voice_${currentVoiceChannel.id}`}
                            channelName={currentVoiceChannel.name}
                            currentUserId={currentUserId}
                            memberAvatars={new Map(allMembers.map(m => [m.id, m.avatar_file_id || null]))}
                            memberNames={new Map(allMembers.map(m => [m.id, m.display_name || m.server_nickname || m.username]))}
                            onBackToChat={() => setViewMode('chat')}
                            onWatchStream={(userId) => {
                                selectStream(userId);
                                setShowPip(false);
                                setViewMode('stream');
                            }}
                            onInvite={currentServer && currentServer.id === currentVoiceChannel.server_id && canCreateInvite !== false
                                ? () => setShowInviteModal(true)
                                : undefined}
                            onUserMenu={(user, pos) => setUserContextMenuTarget({
                                userId: user.userId,
                                username: user.username,
                                listenerControls: true,
                                position: pos,
                            })}
                            // The running activity as a tile in the grid (Discord's).
                            activity={voiceTable && voiceGamesGate.available ? {
                                kind: voiceTable.kind,
                                playing: seatedInCall.size,
                                seated: iAmSeated,
                                canJoin: voiceGamesGate.canSit,
                                onOpen: openGames,
                                onJoin: joinActivity,
                                onWatch: openGames,
                            } : undefined}
                        />
                    ) : viewMode === 'table' && currentVoiceChannel ? (
                        /* The call's card table (docs/GAMES.md) — presentation
                           only, beside VoiceStage; the call is untouched. */
                        <React.Suspense fallback={null}>
                            <GamesView
                                roomId={`voice_${currentVoiceChannel.id}`}
                                serverId={currentVoiceChannel.server_id ?? ''}
                                channelName={currentVoiceChannel.name}
                                currentUserId={currentUserId}
                                memberNames={new Map(allMembers.map(m => [m.id, m.display_name || m.server_nickname || m.username]))}
                                memberAvatars={new Map(allMembers.map(m => [m.id, m.avatar_file_id || null]))}
                                gate={voiceGamesGate}
                                isPhone={isMobile}
                                onBack={() => setViewMode('voice')}
                            />
                        </React.Suspense>
                    ) : currentChannel?.channel_type === 2 ? (
                        /* Channel Collection Dashboard */
                        <ChannelDashboard channel={currentChannel} />
                    ) : currentChannel?.has_checklist ? (
                        /* Checklist channel — the Keep-style list IS the main content */
                        <ChecklistBody
                            channelId={currentChannel.id}
                            myPerms={currentChannel.my_permissions}
                            currentUserId={currentUserId}
                            resolveUserName={resolveMemberName}
                        />
                    ) : (
                        /* Messages - show when in chat mode */
                        currentDM ? (<>
                            {visibleDmMessages.some(m => m.content === ENC_HISTORY_LOCKED) && (
                                <HistoryLockBanner onUnlock={async (code) => {
                                    const conv = currentDM;
                                    const r = await unlockHistoryWithRecoveryCode(code);
                                    if (r === 'ok') {
                                        // Re-read the conversation now that the history key is
                                        // here — under the same staleness guard as the loader
                                        // above: the user may have switched DMs meanwhile.
                                        const raw = await getDMMessages(conv.id);
                                        const msgs = await decryptDMMessages(raw, conv.other_user_id);
                                        if (openDMFetchRef.current === conv.id) setDmMessages(msgs);
                                    }
                                    return r;
                                }} />
                            )}
                            {/* DM messages — same grouped layout + date dividers as
                                server channels so the conversation reads cleanly. */}
                            {visibleDmMessages.map((msg, idx) => {
                                const prevMsg = idx > 0 ? visibleDmMessages[idx - 1] : null;
                                const ts = parseServerTimestampSecs(msg.created_at);
                                const prevTs = prevMsg ? parseServerTimestampSecs(prevMsg.created_at) : 0;
                                const showDateDivider = idx === 0 || (prevMsg !== null &&
                                    new Date(prevTs * 1000).toDateString() !== new Date(ts * 1000).toDateString());
                                const grouped = !!prevMsg && !showDateDivider &&
                                    prevMsg.sender_id === msg.sender_id &&
                                    (ts - prevTs) < GROUP_WINDOW_SECONDS;
                                return (
                                    <React.Fragment key={msg.id}>
                                        {showDateDivider && (
                                            <div className="date-divider"><span>{formatDateDivider(ts)}</span></div>
                                        )}
                                        <div
                                            // Search results jump by element id. Without this only
                                            // CHANNEL rows had one, so every DM hit was a dead click
                                            // that then blamed "further back than loaded history".
                                            id={`msg-${msg.id}`}
                                            className={`message ${grouped ? 'grouped' : ''}${touchActions.openId === msg.id ? ' actions-open' : ''}`}
                                            onClick={(e) => touchActions.onMessageClick(e, msg.id)}
                                            onContextMenu={(e) => {
                                                const pressX = e.clientX, pressY = e.clientY;
                                                showContextMenu(e, [
                                                    // Right-clicking an image inside the message gets image
                                                    // actions first. The row handler calls preventDefault, so
                                                    // the WebView's own "Copy image" never appears — without
                                                    // these there is no way to copy a picture at all.
                                                    ...imageMenuItems(e.target, showToast),
                                                    // Reactions work in DMs (see the strip below); local_
                                                    // ids don't exist server-side yet.
                                                    ...(!msg.id.startsWith('local_')
                                                        ? [menuItems.message.react(() => setReactRequest(r => ({
                                                            messageId: msg.id,
                                                            nonce: (r?.nonce ?? 0) + 1,
                                                            x: pressX,
                                                            y: pressY,
                                                        })))]
                                                        : []),
                                                    menuItems.message.quote(() => handleQuote(msg.content)),
                                                    // A clip post is never forwarded: it carries the clip KEY, and a
                                                    // forwarded copy would play in rooms nobody consented to, with no stamp.
                                                    ...(hasClipRef(msg.content) ? [] : [menuItems.message.forward(() => setForwardingContent(msg.content))]),
                                                    // Keep it in one of your own notes. Not for a clip
                                                    // post or a message this device cannot read —
                                                    // canSaveToNotes is the one rule both sites share.
                                                    ...(canSaveToNotes(msg.content) ? [menuItems.message.saveToNotes(() => setSavingToNote(msg.content))] : []),
                                                    menuItems.message.copy(msg.content),
                                                    // DMs have no server-side delete — "for me" is the
                                                    // one deletion a DM offers, and it works on both
                                                    // sides' messages because it deletes nothing.
                                                    ...(!msg.id.startsWith('local_')
                                                        ? [menuItems.message.hide(() => hideMessageForMe(msg.id))]
                                                        : []),
                                                    menuItems.separator(),
                                                    menuItems.message.copyId(msg.id),
                                                ]);
                                            }}
                                        >
                                            {grouped ? (
                                                <span className="message-gutter-time">{formatTime(ts)}</span>
                                            ) : (
                                                <div className="message-avatar">{avatarInitial(msg.sender_display_name, msg.sender_username)}</div>
                                            )}
                                            <div className="message-body">
                                                {!grouped && (
                                                    <div className="message-header">
                                                        <span className="message-author">{msg.sender_display_name || msg.sender_username}</span>
                                                        <span className="message-time">{formatTime(ts)}</span>
                                                    </div>
                                                )}
                                                <div className="message-content"><MessageErrorBoundary resetKey={msg.content}><MessageContent content={msg.content} members={allMembers} channels={channels} onChannelClick={handleChannelClick} /></MessageErrorBoundary><NotEncryptedBadge encState={msg.encState} /></div>
                                                {/* Reactions work on DM messages too (no serverId — custom
                                                    server emojis don't apply in DMs). Skip optimistic local_
                                                    bubbles: their ids don't exist server-side yet. */}
                                                {!msg.id.startsWith('local_') && (
                                                    <MessageReactions
                                                        messageId={msg.id}
                                                        currentUserId={currentUserId}
                                                        openRequest={reactRequest?.messageId === msg.id ? reactRequest : undefined}
                                                    />
                                                )}
                                            </div>
                                            {/* Same unified toolbar as channel rows. Reply/Edit/Pin/
                                                Delete-for-everyone are omitted: the DM API has only
                                                get/send (no reply_to_id, edit, pin or delete
                                                endpoints). Hide (delete for me) is local, so it works
                                                here. React works — reactions key on the message id and
                                                the backend broadcasts DM ReactionUpdate to both
                                                participants. */}
                                            <MessageToolbar
                                                messageId={msg.id}
                                                onQuote={() => handleQuote(msg.content)}
                                                onForward={hasClipRef(msg.content) ? undefined : () => setForwardingContent(msg.content)}
                                                onHide={() => hideMessageForMe(msg.id)}
                                            />
                                        </div>
                                    </React.Fragment>
                                );
                            })}
                        </>) : (
                            // Server channel messages (with collection headers if in collection view)
                            <>
                            {/* Under one page of history means we're looking at the very
                                start of the channel, so anchor it with the welcome block
                                instead of leaving unexplained empty space. */}
                            {messages.length < 50 && currentChannel && !currentCollection && (
                                <div className="channel-welcome">
                                    <div className="channel-welcome-icon">#</div>
                                    <h2>Welcome to #{currentChannel.name}!</h2>
                                    <p>This is the start of the #{currentChannel.name} channel.</p>
                                </div>
                            )}
                            {/* A collection's page is the feed of its text channels (the
                                same filter as its loader), so with none it would be blank. */}
                            {currentCollection && !channels.some(c => c.parent_id === currentCollection.id && c.channel_type === 0 && shownByMode(c, activeModeId)) && (
                                <div className="channel-welcome" data-testid="collection-empty">
                                    <div className="channel-welcome-icon"><FolderIcon /></div>
                                    <h2>{currentCollection.name}</h2>
                                    <p>
                                        {channels.some(c => c.parent_id === currentCollection.id && c.channel_type === 1 && listed(c))
                                            ? 'This collection holds voice channels, so there is nothing to read here. You can join them under Voice Channels.'
                                            : 'There is nothing to read here yet. A text channel in this collection would show up here.'}
                                    </p>
                                </div>
                            )}
                            {messages.length >= 50 && (
                                <button className="load-older-btn" onClick={loadOlderMessages} disabled={loadingOlder}>
                                    {loadingOlder ? 'Loading…' : 'Load older messages'}
                                </button>
                            )}
                            {visibleMessages.map((msg, idx) => {
                                // Show channel header when channel changes (collection view)
                                const prevMsg = idx > 0 ? visibleMessages[idx - 1] : null;
                                const showChannelHeader = currentCollection && msg.channelName &&
                                    (idx === 0 || prevMsg?.channelId !== msg.channelId);

                                // Date divider when the calendar day changes.
                                const showDateDivider = idx === 0 || (prevMsg &&
                                    new Date(prevMsg.timestamp * 1000).toDateString() !== new Date(msg.timestamp * 1000).toDateString());

                                // Blocked sender: collapse to a stub instead of removing —
                                // silently missing messages make replies from others read
                                // as non-sequiturs. One stub per run of consecutive
                                // blocked messages; unblocking reveals them in place.
                                if (blockedUserIds.has(msg.sender.id)) {
                                    const prevAlsoBlocked = !!prevMsg && !showDateDivider && !showChannelHeader &&
                                        blockedUserIds.has(prevMsg.sender.id);
                                    if (prevAlsoBlocked) return null;
                                    return (
                                        <React.Fragment key={msg.id}>
                                            {showDateDivider && (
                                                <div className="date-divider"><span>{formatDateDivider(msg.timestamp)}</span></div>
                                            )}
                                            {/* The channel header must survive too. In the collection
                                                view it marks where one channel's run begins; dropping it
                                                because that run happens to START with a blocked message
                                                files every following message under the PREVIOUS channel's
                                                heading. */}
                                            {showChannelHeader && (
                                                <div className="collection-channel-header">
                                                    <span className="hash"><HashIcon /></span>
                                                    <span className="channel-name">{msg.channelName}</span>
                                                </div>
                                            )}
                                            <div className="message blocked-message-stub" title="Message hidden because you blocked this user">
                                                <BanIcon /> Blocked message
                                            </div>
                                        </React.Fragment>
                                    );
                                }

                                // Group with the previous message (compact, no avatar/header).
                                const grouped = !!prevMsg && !showDateDivider && !showChannelHeader &&
                                    prevMsg.sender.id === msg.sender.id &&
                                    (msg.timestamp - prevMsg.timestamp) < GROUP_WINDOW_SECONDS &&
                                    !msg.reply_to && !msg.is_task;

                                // Highlight messages that @mention the current user (not your own).
                                const mentionsMe = msg.sender.id !== currentUserId && currentUser != null &&
                                    messageMentionsUser(msg.content, {
                                        username: currentUser.username,
                                        server_nickname: allMembers.find(m => m.id === currentUserId)?.server_nickname,
                                        display_name: allMembers.find(m => m.id === currentUserId)?.display_name,
                                    });

                                return (
                                    <React.Fragment key={msg.id}>
                                        {showDateDivider && (
                                            <div className="date-divider"><span>{formatDateDivider(msg.timestamp)}</span></div>
                                        )}
                                        {showChannelHeader && (
                                            <div className="collection-channel-header">
                                                <span className="hash"><HashIcon /></span>
                                                <span className="channel-name">{msg.channelName}</span>
                                            </div>
                                        )}
                                        <div
                                            key={msg.id}
                                            id={`msg-${msg.id}`}
                                            className={`message ${grouped ? 'grouped' : ''} ${mentionsMe ? 'mentioned' : ''}${touchActions.openId === msg.id ? ' actions-open' : ''}`}
                                            onClick={(e) => touchActions.onMessageClick(e, msg.id)}
                                            onContextMenu={(e) => {
                                                // Optimistic local_ ids: only content-based actions
                                                // (quote/forward/copy) work before the server id lands.
                                                const isLocal = msg.id.startsWith('local_');
                                                const pressX = e.clientX, pressY = e.clientY;
                                                const items = [
                                                    // Image actions first when the click landed on a picture;
                                                    // empty otherwise. See the channel-view handler above.
                                                    ...imageMenuItems(e.target, showToast),
                                                    // On touch this is the only reaction entry point — the
                                                    // inline + button is hidden there (MessageReactions.css).
                                                    ...(!isLocal
                                                        ? [menuItems.message.react(() => setReactRequest(r => ({
                                                            messageId: msg.id,
                                                            nonce: (r?.nonce ?? 0) + 1,
                                                            x: pressX,
                                                            y: pressY,
                                                        })))]
                                                        : []),
                                                    // Reply, like Quote, needs the composer — collection view
                                                    // hides it, so a reply there would strand a dead banner.
                                                    ...(!isLocal && !currentCollection ? [menuItems.message.reply(() => setReplyingTo(msg))] : []),
                                                    // Quote needs the composer, which collection view hides.
                                                    ...(!currentCollection ? [menuItems.message.quote(() => handleQuote(msg.content))] : []),
                                                    // Never for a clip post (docs/CLIPS.md): the body carries the clip key.
                                                    ...(hasClipRef(msg.content) ? [] : [menuItems.message.forward(() => setForwardingContent(msg.content))]),
                                                    // Keep it in one of your own notes (see the DM site).
                                                    ...(canSaveToNotes(msg.content) ? [menuItems.message.saveToNotes(() => setSavingToNote(msg.content))] : []),
                                                    menuItems.message.copy(msg.content),
                                                    // Local hide, any persisted message — deletes nothing.
                                                    ...(!isLocal ? [menuItems.message.hide(() => hideMessageForMe(msg.id))] : []),
                                                    // Report to this server's moderators: someone
                                                    // else's persisted message, inside a server.
                                                    ...(!isLocal && currentServer && msg.sender.id !== currentUserId
                                                        ? [menuItems.message.report(() => setReportTarget({
                                                            serverId: currentServer.id,
                                                            userId: msg.sender.id,
                                                            username: msg.sender.username,
                                                            messageId: msg.id,
                                                        }))]
                                                        : []),
                                                    menuItems.separator(),
                                                ];
                                                // Edit is author-only (matches the server); pin and
                                                // delete follow the server's actual rule — author OR
                                                // Manage Messages in this channel. The perm branch
                                                // requires my_permissions to be PRESENT: hasPerm
                                                // fails open on undefined for pre-migration servers,
                                                // and "fail open" must not mean "offer moderation
                                                // buttons that will 403".
                                                const canModerate = currentChannel?.my_permissions != null
                                                    && hasPerm(currentChannel.my_permissions, PERM.MANAGE_MESSAGES);
                                                const isOwnMsg = msg.sender.id === currentUserId;
                                                if (!isLocal && messageChannelId(msg) && (isOwnMsg || canModerate)) {
                                                    items.push(
                                                        // A clip post cannot be edited (the body IS the clip; the server refuses with 400).
                                                        ...(isOwnMsg && !msg.clip_consent ? [menuItems.message.edit(() => editOwnMessage(msg))] : []),
                                                        // Pin is MANAGE_MESSAGES-only server-side —
                                                        // authors without it got a button that 403'd.
                                                        ...(canModerate ? [menuItems.message.pin(() => pinOwnMessage(msg))] : []),
                                                        menuItems.message.delete(() => deleteMessageForEveryone(msg)),
                                                        menuItems.separator(),
                                                    );
                                                }
                                                items.push(menuItems.message.copyId(msg.id));
                                                showContextMenu(e, items);
                                            }}
                                        >
                                            {grouped ? (
                                                <span className="message-gutter-time">{formatTime(msg.timestamp)}</span>
                                            ) : (
                                                <div className="message-avatar">
                                                    <SmartAvatar
                                                        userId={msg.sender.id}
                                                        fileId={getMemberAvatar(allMembers, msg.sender.id)}
                                                        fallback={msg.sender.username[0]?.toUpperCase()}
                                                    />
                                                </div>
                                            )}
                                            <div className="message-body">
                                                {/* Reply reference */}
                                                {msg.reply_to && (
                                                    <div
                                                        className="message-reply-ref"
                                                        onClick={() => {
                                                            // Scroll to the referenced message
                                                            const el = document.getElementById(`msg-${msg.reply_to_id}`);
                                                            el?.scrollIntoView({ behavior: 'smooth', block: 'center' });
                                                            el?.classList.add('highlight');
                                                            setTimeout(() => el?.classList.remove('highlight'), 2000);
                                                        }}
                                                    >
                                                        <span className="reply-icon"><ReplyIcon /></span>
                                                        {blockedUsernames.has(msg.reply_to.username) ? (
                                                            // Quoting is a second delivery path for the text the
                                                            // stub hides — redact it here too, or blocking someone
                                                            // just means other people relay them to you.
                                                            <span className="reply-preview"><BanIcon /> blocked message</span>
                                                        ) : isMessageHidden(msg.reply_to.id) ? (
                                                            // Same rule for "Delete for Me": the reply snapshot
                                                            // must not keep re-delivering content the user hid.
                                                            <span className="reply-preview"><EyeOffIcon /> hidden message</span>
                                                        ) : (
                                                            <>
                                                                <span className="reply-author">@{msg.reply_to.username}</span>
                                                                <span className="reply-preview"><MessagePreview content={msg.reply_to.content} max={50} /></span>
                                                            </>
                                                        )}
                                                    </div>
                                                )}
                                                {!grouped && (
                                                    <div className="message-header">
                                                        <span
                                                            className="message-author"
                                                            style={{ color: nameColour(allMembers.find(m => m.id === msg.sender.id)?.top_role_color) }}
                                                        >
                                                            {msg.sender.display_name || msg.sender.username}
                                                        </span>
                                                        <span className="message-time">{formatFullTimestamp(msg.timestamp)}</span>
                                                    </div>
                                                )}
                                                {/* Task checkbox — same completion rule as checklists:
                                                    COMPLETE_TASKS (or MANAGE_TASKS) on that channel */}
                                                {msg.is_task && (() => {
                                                    const taskChannelId = msg.channelId || currentChannel?.id;
                                                    const taskChanPerms = channels.find(c => c.id === taskChannelId)?.my_permissions;
                                                    const canToggle = hasPerm(taskChanPerms, PERM.COMPLETE_TASKS) || hasPerm(taskChanPerms, PERM.MANAGE_TASKS);
                                                    return (
                                                        <div
                                                            className={`task-checkbox ${msg.is_completed ? 'completed' : ''} ${canToggle ? '' : 'no-perm'}`}
                                                            title={canToggle ? undefined : 'No permission to complete tasks'}
                                                            onClick={async (e) => {
                                                                e.stopPropagation();
                                                                if (!taskChannelId || !canToggle) return;
                                                                try {
                                                                    const result = await toggleTaskCompletion(taskChannelId, msg.id);
                                                                    setMessages(prev => prev.map(m =>
                                                                        m.id === msg.id ? { ...m, is_completed: result.is_completed } : m
                                                                    ));
                                                                } catch (err) {
                                                                    console.error('Failed to toggle task:', err);
                                                                    tellUser('Could not update that task. You may not have permission.');
                                                                }
                                                            }}
                                                        >
                                                            {msg.is_completed ? <CheckboxCheckedIcon /> : <CheckboxIcon />}
                                                            {/* The old checkbox glyphs were TEXT, so a screen reader
                                                                read the completion state out. An icon is aria-hidden,
                                                                and an aria-label on this div would be dropped — a
                                                                div's implicit role is `generic`, which ARIA forbids
                                                                from having an accessible name. A visually-hidden
                                                                span restores exactly what the glyph used to say. */}
                                                            <span className="sr-only">
                                                                {msg.is_completed ? 'Task complete' : 'Task not complete'}
                                                            </span>
                                                        </div>
                                                    );
                                                })()}
                                                <div className={`message-content ${msg.is_task && msg.is_completed ? 'task-completed' : ''}`}>
                                                    <MessageErrorBoundary resetKey={msg.content}>
                                                        <MessageContent content={msg.content} members={allMembers} channels={channels} onChannelClick={handleChannelClick} clipConsent={msg.clip_consent} />
                                                    </MessageErrorBoundary>
                                                    {(msg.edited || !!msg.edited_at) && <span className="edited-tag" title="Edited">(edited)</span>}
                                                    <NotEncryptedBadge encState={msg.encState} />
                                                </div>
                                                <LinkPreview content={msg.content} />
                                                {!msg.id.startsWith('local_') && (
                                                    <MessageReactions
                                                        messageId={msg.id}
                                                        currentUserId={currentUserId}
                                                        serverId={currentServer?.id}
                                                        openRequest={reactRequest?.messageId === msg.id ? reactRequest : undefined}
                                                    />
                                                )}
                                            </div>
                                            {/* Unified hover toolbar: React/Reply/Quote/Forward + own
                                                Edit/Pin/Delete. The toolbar's React button is safe to
                                                bring back (unlike the old removed one): it goes through
                                                addReaction, whose ReactionUpdate broadcast refreshes the
                                                <MessageReactions> strip above. */}
                                            {(() => {
                                                const inChannel = messageChannelId(msg) != null;
                                                const isOwn = msg.sender.id === currentUserId && inChannel;
                                                // Same rule as the context menu: pin/delete for the
                                                // author OR a Manage Messages holder (perms must be
                                                // PRESENT — hasPerm fails open on undefined).
                                                const canModerate = inChannel
                                                    && currentChannel?.my_permissions != null
                                                    && hasPerm(currentChannel.my_permissions, PERM.MANAGE_MESSAGES);
                                                return (
                                                    <MessageToolbar
                                                        messageId={msg.id}
                                                        onReply={currentCollection ? undefined : () => setReplyingTo(msg)}
                                                        onQuote={currentCollection ? undefined : () => handleQuote(msg.content)}
                                                        onForward={hasClipRef(msg.content) ? undefined : () => setForwardingContent(msg.content)}
                                                        onEdit={isOwn && !msg.clip_consent ? () => editOwnMessage(msg) : undefined}
                                                        onPin={canModerate ? () => pinOwnMessage(msg) : undefined}
                                                        onDelete={isOwn || canModerate ? () => deleteMessageForEveryone(msg) : undefined}
                                                        onHide={() => hideMessageForMe(msg.id)}
                                                    />
                                                );
                                            })()}
                                        </div>
                                    </React.Fragment>
                                );
                            })}
                            </>
                        )
                    )}
                    {/* Jump-to-latest pill. Sits INSIDE the scroller on a
                        zero-height sticky anchor, so showing it never reflows
                        the message list. Gated to chat view — this container
                        is shared with the stream/voice/checklist views. */}
                    {showJumpLatest && showingMessageList && (
                        <div className="jump-latest-anchor">
                            <button className="jump-latest-pill" onClick={() => {
                                scrollToLatest('smooth');
                                // Taken to what arrived: read it, if a read of it was
                                // refused (api/conversationReads.ts).
                                readerRef.current?.retry();
                            }}>
                                {missedCount > 0
                                    ? `${missedCount} new message${missedCount === 1 ? '' : 's'}`
                                    : 'Jump to latest'}
                                <span className="jump-latest-arrow"><ChevronDownIcon /></span>
                            </button>
                        </div>
                    )}
                </div>

                {/* Typing Indicator */}
                {
                    typingNames.length > 0 && (
                        <div className="typing-indicator">
                            <span className="typing-dots">•••</span>
                            {typingNames.join(', ')}
                            {typingNames.length === 1 ? ' is typing...' : ' are typing...'}
                        </div>
                    )
                }

                {/* Reply Preview Banner */}
                {
                    replyingTo && (
                        <div className="reply-preview-banner">
                            <span className="reply-icon"><ReplyIcon /></span>
                            <span className="replying-to">Replying to <strong>@{replyingTo.sender.username}</strong></span>
                            <span className="reply-content-preview"><MessagePreview content={replyingTo.content} max={60} /></span>
                            <button
                                className="cancel-reply-btn"
                                onMouseDown={keepComposerFocus}
                                onClick={() => setReplyingTo(null)}
                                title="Cancel reply"
                            >
                                <CloseIcon />
                            </button>
                        </div>
                    )
                }

                {/* Message input — hidden in collection view (read-only) and on
                    checklist channels / the All-checklists board (they have their
                    own add-item input, so a chat composer would be dead weight). */}
                {/* Live peer-to-peer transfers with THIS person. Kept out of the
                    message list on purpose: a transfer is a live handshake, not
                    something stored in history. DMs only — a channel-wide send
                    would be N uploads from one uplink (plan §6). */}
                {/* Transfers are NOT rendered here any more. They live in the
                    app-wide tray near the root of this component: mounting them
                    inside the open DM meant an incoming offer had no Accept
                    button anywhere else in the app, so a recipient who was not
                    already looking at that exact conversation was never told.
                    One surface, so a transfer can never appear twice. */}

                {/* On a phone the card table needs every pixel of the chat slot
                    for its two-row action bar (docs/GAMES.md, *Phone*): the
                    composer steps aside while the table is up and comes back
                    with "Call". The desktop keeps it — there is room to chat. */}
                {composerShown && !(isMobile && viewMode === 'table') && (
                    <>
                    <ComposerAttachments
                        attachments={pendingAttachments}
                        onRemove={removePendingAttachment}
                        onToggleSpoiler={(id) => setPendingAttachments(prev => toggleChipSpoiler(prev, id))}
                        onRetry={retryUpload}
                    />
                    <form className={`message-form ${acceptsFileDrop ? '' : 'composer-disabled'}`} onSubmit={handleSend}>
                        <label className="file-upload-btn" title="Attach file">
                            <PaperclipIcon />
                            <input
                                type="file"
                                style={{ display: 'none' }}
                                disabled={!acceptsFileDrop}
                                onChange={async (e) => {
                                    const file = e.target.files?.[0];
                                    if (!file) return;
                                    // THE HYBRID (plan §1). Small files take the
                                    // server path: stored, collectable later,
                                    // works everywhere. Anything over the upload
                                    // cap goes peer-to-peer instead of simply
                                    // being refused — uncapped, but it needs the
                                    // other person online right now.
                                    // Your OWN conversation is included on
                                    // purpose: PC -> phone is the main reason to
                                    // move something large peer-to-peer. The
                                    // server routes that by CONNECTION, so the
                                    // offer lands on your other device rather
                                    // than echoing back here; it refuses with a
                                    // clear reason if nothing else is signed in.
                                    if (p2pOn
                                        && currentDM
                                        && file.size > MAX_UPLOAD_BYTES) {
                                        e.target.value = '';
                                        const toSelf = currentDM.other_user_id === currentUserId;
                                        void fileTransferManager.offerFile(
                                            currentDM.other_user_id,
                                            toSelf ? 'your other device' : (currentDM.other_username || 'them'),
                                            file,
                                        );
                                        return;
                                    }
                                    // E2EE: encrypt the bytes client-side; the key rides inside the
                                    // (encrypted) message, so the server only stores ciphertext.
                                    // Chip-first: the upload runs in the background.
                                    enqueueUpload(file);
                                    e.target.value = ''; // Reset input
                                }}
                            />
                        </label>
                        {/* Task mode toggle button */}
                        <button
                            type="button"
                            className={`task-mode-btn ${isTaskMode ? 'active' : ''}`}
                            onMouseDown={keepComposerFocus}
                            onClick={() => setIsTaskMode(prev => !prev)}
                            title={isTaskMode ? 'Task mode ON - click to disable' : 'Click to create a task'}
                            disabled={!canSendHere}
                        >
                            <CheckboxCheckedIcon />
                        </button>
                        <div className="input-wrapper">
                            <textarea
                                ref={inputRef as React.RefObject<HTMLTextAreaElement>}
                                className="message-textarea"
                                disabled={!canSendHere}
                                value={input}
                                onChange={(e) => {
                                    handleInputChange(e.target.value);
                                    detectAutocomplete(e.target.value, e.target.selectionStart);
                                    // Auto-grow up to a max height, leaving the
                                    // message list where it was (growToFit).
                                    growToFit(e.target, 200, messagesContainerRef.current);
                                }}
                                onKeyUp={(e) => detectAutocomplete(e.currentTarget.value, e.currentTarget.selectionStart)}
                                onClick={(e) => detectAutocomplete(e.currentTarget.value, e.currentTarget.selectionStart)}
                                onKeyDown={(e) => {
                                    // Autocomplete navigation takes priority over send.
                                    if (autocomplete && autocompleteItems.length > 0) {
                                        if (e.key === 'ArrowDown') { e.preventDefault(); setAutocomplete(a => a && { ...a, index: (a.index + 1) % autocompleteItems.length }); return; }
                                        if (e.key === 'ArrowUp') { e.preventDefault(); setAutocomplete(a => a && { ...a, index: (a.index - 1 + autocompleteItems.length) % autocompleteItems.length }); return; }
                                        if (e.key === 'Enter' || e.key === 'Tab') { e.preventDefault(); applyAutocomplete(autocompleteItems[autocomplete.index]); return; }
                                        if (e.key === 'Escape') { e.preventDefault(); setAutocomplete(null); return; }
                                    }
                                    // Enter sends; Shift+Enter inserts a newline (the familiar chat-app convention).
                                    if (e.key === 'Enter' && !e.shiftKey) {
                                        e.preventDefault();
                                        handleSend(e as unknown as FormEvent);
                                    }
                                }}
                                placeholder={!canSendHere
                                    ? 'Read-only channel'
                                    : currentDM
                                        ? `Message @${currentDM.other_username}`
                                        : `Message #${currentChannel?.name || ''}`}
                                onContextMenu={(e) => {
                                    e.preventDefault();
                                    setFormatMenu({ x: e.clientX, y: e.clientY });
                                }}
                                onPaste={(e) => {
                                    const items = e.clipboardData?.items;
                                    if (!items) return;
                                    // A file goes up for the conversation it is added in, as a drop does
                                    // (acceptsFileDrop), and here there is none. Any words paste as usual.
                                    if (!acceptsFileDrop) {
                                        if (Array.from(items).some(item => item.kind === 'file')) showToast('No channel is open yet, so that file was not added.');
                                        return;
                                    }
                                    // A pasted image becomes a chip directly —
                                    // its thumbnail IS the preview, and the
                                    // spoiler toggle lives on the chip. (This
                                    // replaced the paste-preview modal.)
                                    for (const item of items) {
                                        if (item.type.startsWith('image/')) {
                                            e.preventDefault();
                                            const file = item.getAsFile();
                                            if (file) enqueueUpload(file);
                                            break;
                                        }
                                    }
                                    // Non-image FILES pasted from the OS used to be
                                    // silently ignored — same chip path as the picker.
                                    const pastedFiles = Array.from(e.clipboardData?.files ?? [])
                                        .filter(f => !f.type.startsWith('image/'));
                                    if (pastedFiles.length > 0) {
                                        e.preventDefault();
                                        for (const file of pastedFiles) enqueueUpload(file);
                                    }
                                }}
                                rows={1}
                            />
                            {autocomplete && autocompleteItems.length > 0 && (
                                <div className="composer-autocomplete">
                                    <div className="autocomplete-header">
                                        {autocomplete.type === 'user' ? 'MEMBERS' : 'CHANNELS'}
                                    </div>
                                    {(autocompleteItems as Array<{ id: number; username?: string; display_name?: string; server_nickname?: string; top_role_color?: string; name?: string }>).map((item, i) => (
                                        <div
                                            key={autocomplete.type === 'user' ? item.id : item.id}
                                            className={`autocomplete-item ${i === autocomplete.index ? 'active' : ''}`}
                                            onMouseEnter={() => setAutocomplete(a => a && { ...a, index: i })}
                                            onMouseDown={(e) => { e.preventDefault(); applyAutocomplete(item); }}
                                        >
                                            {autocomplete.type === 'user' ? (
                                                <>
                                                    <span className="ac-avatar" style={{ background: item.top_role_color || undefined }}>
                                                        {(item.server_nickname || item.display_name || item.username || '')[0]?.toUpperCase()}
                                                    </span>
                                                    <span className="ac-name">{item.server_nickname || item.display_name || item.username}</span>
                                                    <span className="ac-sub">@{item.username}</span>
                                                </>
                                            ) : (
                                                <>
                                                    <span className="ac-hash">#</span>
                                                    <span className="ac-name">{item.name}</span>
                                                </>
                                            )}
                                        </div>
                                    ))}
                                </div>
                            )}
                        </div>
                        <div className="emoji-picker-wrapper" style={{ position: 'relative' }}>
                            <button
                                type="button"
                                className="emoji-toggle"
                                onClick={() => setShowEmojiPicker(!showEmojiPicker)}
                                title="Insert emoji"
                                disabled={!canSendHere}
                            >
                                <SmileIcon />
                            </button>
                            {showEmojiPicker && (
                                <div className="emoji-picker-anchor">
                                    <EmojiPicker
                                        onSelect={(emoji) => {
                                            setInput(prev => prev + emoji);
                                            setShowEmojiPicker(false);
                                            inputRef.current?.focus();
                                        }}
                                        onClose={() => setShowEmojiPicker(false)}
                                    />
                                </div>
                            )}
                        </div>
                        {/* aria-label because mobile hides the text label and
                            shows only the icon (mobile.css). Disabled while an
                            attachment uploads — sending then would drop it
                            (handleSend guards the Enter path the same way). */}
                        <button
                            type="submit"
                            disabled={!canSendHere || pendingAttachments.some(a => a.status === 'uploading')}
                            title={pendingAttachments.some(a => a.status === 'uploading') ? 'Waiting for the upload to finish' : undefined}
                            aria-label="Send message"
                            // Keeps the message box's focus while the phone's keyboard is up
                            // (keepComposerFocus): Send's first tap was lost there.
                            onMouseDown={keepComposerFocus}
                        >
                            <SendIcon className="send-icon" />
                            <span className="send-label">Send</span>
                        </button>
                    </form>
                    </>
                )}

                {/* Format Context Menu */}
                {
                    formatMenu && (
                        <div
                            className="format-menu"
                            style={(() => {
                                // The composer sits at the bottom, so a menu
                                // anchored by its top gets clipped. Open it
                                // UPWARD when there isn't room below, and clamp
                                // to the viewport so it's never cut off.
                                const MARGIN = 8;
                                const W = 180, H = 220; // generous menu bounds
                                const left = Math.max(MARGIN, Math.min(formatMenu.x, window.innerWidth - W - MARGIN));
                                return formatMenu.y + H > window.innerHeight
                                    ? { left, bottom: window.innerHeight - formatMenu.y }
                                    : { left, top: formatMenu.y };
                            })()}
                            onClick={() => setFormatMenu(null)}
                        >
                            <button onClick={() => wrapSelection('**', '**')}>
                                <b>B</b> Bold
                            </button>
                            <button onClick={() => wrapSelection('*', '*')}>
                                <i>I</i> Italic
                            </button>
                            <button onClick={() => wrapSelection('~~', '~~')}>
                                <s>S</s> Strikethrough
                            </button>
                            <button onClick={() => wrapSelection('||', '||')}>
                                <LockIcon /> Spoiler
                            </button>
                            <button onClick={() => wrapSelection('`', '`')}>
                                &lt;&gt; Code
                            </button>
                        </div>
                    )
                }

            </main>

            {/* Right Sidebar - Member List. Hidden while the checklist panel is
                open (side by side they crush the chat column), and in the
                home/DM view (currentServer null → no members to list). */}
            {!showChecklist && currentServer && (
            <aside className="member-sidebar">
                {/* Online Members */}
                <div className="member-section">
                    <h4 className="member-section-title">Online — {onlineMembers.length}</h4>
                    <ul className="member-list">
                        {onlineMembers.map(member => {
                            // In a call WITH ME: gates only the local listener
                            // controls (volume / mute / give screen control).
                            // Voice moderation does not depend on it — the menu
                            // finds the member in any voice channel of this
                            // server (userContextMenuVoice).
                            const inMyCall = currentVoiceChannel
                                ? getVoiceUsersInRoom(`voice_${currentVoiceChannel.id}`).some(u => u.id === member.id)
                                : false;
                            return (
                                <li
                                    key={member.id}
                                    className="member-item online clickable"
                                    onClick={(e) => {
                                        setPopupPosition({ x: e.clientX, y: e.clientY });
                                        setSelectedMember(member);
                                    }}
                                    onContextMenu={(e) => {
                                        e.preventDefault();
                                        setUserContextMenuTarget({
                                            userId: member.id,
                                            username: member.username,
                                            listenerControls: inMyCall,
                                            position: { x: e.clientX, y: e.clientY }
                                        });
                                    }}
                                >
                                    <div className="member-avatar" style={{ borderColor: member.top_role_color }}>
                                        <span>{avatarInitial(member.server_nickname, member.display_name, member.username)}</span>
                                        {/* Sits on top of the initial; broken/hidden falls back to it. */}
                                        <SmartAvatar
                                            userId={member.id}
                                            fileId={member.avatar_file_id}
                                            fallback={null}
                                        />
                                        <PresenceDot status={memberPresence(member)} className="status-dot" />
                                    </div>
                                    <span className="member-name" style={{ color: member.top_role_color }}>
                                        {member.is_owner && <span className="owner-crown" title="Server Owner"><CrownIcon /></span>}
                                        {member.server_nickname || member.display_name || member.username}
                                    </span>
                                    {/* The crown already marks the owner; an "Owner" role chip
                                        next to it is redundant (visible since migration 042
                                        backfilled the bootstrap Owner role as their top role). */}
                                    {member.roles.length > 0 && !member.roles[0]?.is_default
                                        && !(member.is_owner && member.roles[0]?.name === 'Owner') && (
                                        <span className="member-role-badge" style={{ backgroundColor: member.top_role_color }}>
                                            {member.roles[0]?.name}
                                        </span>
                                    )}
                                </li>
                            );
                        })}
                    </ul>
                </div>

                {/* Offline Members */}
                {offlineMembers.length > 0 && (
                    <div className="member-section">
                        <h4 className="member-section-title">Offline — {offlineMembers.length}</h4>
                        <ul className="member-list">
                            {offlineMembers.map(member => (
                                <li
                                    key={member.id}
                                    className="member-item offline clickable"
                                    onClick={(e) => {
                                        setPopupPosition({ x: e.clientX, y: e.clientY });
                                        setSelectedMember(member);
                                    }}
                                    onContextMenu={(e) => {
                                        e.preventDefault();
                                        setUserContextMenuTarget({
                                            userId: member.id,
                                            username: member.username,
                                            listenerControls: false, // Offline users are never in voice
                                            position: { x: e.clientX, y: e.clientY }
                                        });
                                    }}
                                >
                                    <div className="member-avatar">
                                        <span>{avatarInitial(member.server_nickname, member.display_name, member.username)}</span>
                                        <PresenceDot status="offline" className="status-dot" />
                                    </div>
                                    <span className="member-name">
                                        {member.is_owner && <span className="owner-crown" title="Server Owner"><CrownIcon /></span>}
                                        {member.username}
                                    </span>
                                </li>
                            ))}
                        </ul>
                    </div>
                )}

                {/* Last in the column, at the bottom of a short list: who is in a voice channel in ANY of your
                    servers, not only this one (components/ActiveInServers.tsx). */}
                {activeInServersOn && (
                    <ActiveInServers
                        view={activeView}
                        status={activeReadStatus}
                        collapsed={activePanelFolded}
                        onToggle={() => toggleCollapsed(ALL_SERVERS, 'active')}
                        onGo={goToActiveRoom}
                        nameOf={(serverId, userId, username) => {
                            // Nicknames are per server, and only the open server's members are loaded.
                            const m = serverId === currentServer?.id ? allMembers.find(x => x.id === userId) : undefined;
                            return m?.server_nickname || m?.display_name || username;
                        }}
                        personOf={(serverId, channelId, userId, username) => {
                            const m = serverId === currentServer?.id ? allMembers.find(x => x.id === userId) : undefined;
                            const s = globalVoiceUsers.get(`voice_${channelId}`)?.get(userId);
                            return {
                                id: userId,
                                name: m?.server_nickname || m?.display_name || username,
                                muted: s?.isMuted,
                                deafened: s?.isDeafened,
                                noMic: s?.noMic,
                                live: isUserStreaming(userId),
                            };
                        }}
                    />
                )}
            </aside>
            )}

            {/* Context Menu */}
            {contextMenu && (
                <ContextMenu
                    items={contextMenu.items}
                    position={contextMenu.position}
                    onClose={hideContextMenu}
                    opener={contextMenu.opener}
                    label={contextMenu.label}
                    fromKeyboard={contextMenu.fromKeyboard}
                />
            )}

            {/* Portaled to <body>, so its position here doesn't matter.
                Keyed on seq so a repeat of the same message remounts and
                restarts the countdown instead of silently doing nothing. */}
            {toast && (
                <Toast key={toast.seq} message={toast.text} onDismiss={() => setToast(null)} />
            )}

            {/* In-app message shade stack (also portaled). Always mounted so
                pushMessageToast from the WS handlers has a sink. */}
            <MessageToasts />

            {/* Keep a message in one of your own notes (a copy, not a link). */}
            {savingToNote !== null && (
                <SaveToNoteModal
                    content={savingToNote}
                    onClose={() => setSavingToNote(null)}
                    onSaved={title => pushMessageToast({
                        title: `Saved to “${title}”`,
                        onClick: () => (notesInApp ? openNotesView() : openTasksView()),
                    })}
                />
            )}

            {/* Forward Message Modal */}
            {forwardingContent !== null && (
                <ForwardModal
                    content={forwardingContent}
                    servers={servers}
                    dmConversations={dmConversations}
                    onClose={() => setForwardingContent(null)}
                    onSentToChannel={(channelId, messageId, text) => {
                        // The ChatMessage handler now consumes our own echoes
                        // (deduped by message id), but this append still covers
                        // the collection view, whose subchannels are not the
                        // handler's roomId. On screen means the open single
                        // channel OR — in collection view — any subchannel of
                        // the open collection (stamp channelId/channelName so
                        // the collection header groups it). Other targets
                        // render on switch.
                        if (!currentUser) return;
                        const inCollection = currentCollection != null &&
                            channels.some(c => c.id === channelId && c.parent_id === currentCollection.id);
                        if (currentChannel?.id !== channelId && !inCollection) return;
                        const targetName = channels.find(c => c.id === channelId)?.name;
                        setMessages(prev => prev.some(m => m.id === messageId) ? prev : [...prev, {
                            id: messageId,
                            sender: { id: currentUserId, username: currentUser.username },
                            content: text,
                            timestamp: Date.now() / 1000,
                            ...(inCollection ? { channelId, channelName: targetName } : {}),
                        }]);
                    }}
                />
            )}

            {/* Edit Channel Modal */}
            {editingChannel && (
                <EditChannelModal
                    isOpen={!!editingChannel}
                    onClose={() => setEditingChannel(null)}
                    channel={editingChannel}
                    collections={parentChoices(channels, editingChannel.parent_id)}
                    onChannelUpdated={(updated) => {
                        // Optimistic update
                        queryClient.setQueryData(keys.channels(currentServer?.id || ''), (old: Channel[] | undefined) => {
                            if (!old) return old;
                            return old.map(c => c.id === updated.id ? updated : c);
                        });
                    }}
                />
            )}

            {/* Channel Checklist Panel */}
            {currentChannel && (
                <ChecklistPanel
                    channelId={currentChannel.id}
                    isOpen={showChecklist}
                    onClose={() => setShowChecklist(false)}
                    myPerms={currentChannel.my_permissions}
                    currentUserId={currentUserId}
                    resolveUserName={resolveMemberName}
                />
            )}

            {/* Welcome Popup for New Users (first run only — see welcome_seen) */}
            {showWelcomePopup && (
                <WelcomePopup
                    onCreateServer={() => {
                        localStorage.setItem('welcome_seen', '1');
                        setShowWelcomePopup(false);
                        setShowServerModal(true);
                    }}
                    onJoinServer={() => {
                        localStorage.setItem('welcome_seen', '1');
                        setShowWelcomePopup(false);
                        setShowJoinModal(true);
                    }}
                    onDismiss={() => {
                        localStorage.setItem('welcome_seen', '1');
                        setShowWelcomePopup(false);
                    }}
                />
            )}

            {/* PiP Stream overlay - shows when viewing chat but streams are
                active. Desktop only: on mobile the SAME component mounts
                docked inside .chat-main instead (see below the chat header). */}
            {!isMobile && showPip && viewMode === 'chat' && (
                <StreamPip
                    // It floats above Notes, so the stage it opens must not
                    // open underneath it.
                    onExpand={() => {
                        setShowPip(false);
                        setShowNotesView(false);
                        setViewMode('stream');
                    }}
                    onClose={() => setShowPip(false)}
                    poppedStreams={poppedStreams}
                    onTogglePopout={togglePopout}
                    // The float never shows a stream that is in the OS window
                    // (grid, element PiP or webkit): it shows the next watched
                    // stream, and goes invisible only when every one is out
                    // there. It is picture only — audio is the host below.
                    popoutMode={activePopoutMode}
                />
            )}

            {/* Stream AUDIO outside the stage: every watched stream, once,
                wherever you are (chat, the voice view, Notes, a DM). Like the
                popout host below it is NOT behind any viewMode gate — the
                float voiced only the first stream, and the voice view with
                the float up mounted no audio path at all. Silent while
                StreamStage is mounted: its graph owns stream audio then
                (streamAudioRouting.ts). */}
            <StreamAudioHost />

            {/* OS-level picture-in-picture host. Deliberately a SIBLING of the
                block above and NOT behind any viewMode gate: StreamStage and
                StreamPip both destroy their <video> on navigation and Chromium
                closes the PiP window when its element leaves the document —
                this host is what lets the popped-out stream survive chat ↔
                stream ↔ DM navigation. Moving it inside a viewMode condition
                would kill the window on every click. */}
            {poppedStreams.length > 0 && (usingOsWindows ? (
                <StreamPopoutWindows
                    userIds={poppedStreams}
                    onCloseOne={id => setPoppedStreams(l => l.filter(x => x !== id))}
                    onRefused={id => {
                        if (noteOsWindowRefused() === 'latched') {
                            // The shell would not open even the first window:
                            // the browser engines take over for the session,
                            // keeping the newest pick (the same rule as the
                            // Doc-PiP fallback below).
                            setOsWindowsLatched(true);
                            setPoppedStreams(l => l.slice(-1));
                        } else {
                            // One refused window (its slot's old window
                            // would not close, a stream past the cap): that
                            // stream stays in the app.
                            setPoppedStreams(l => l.filter(x => x !== id));
                        }
                    }}
                />
            ) : usingDocPip ? (
                <StreamDocPipWindow
                    userIds={poppedStreams}
                    onCloseOne={id => setPoppedStreams(l => l.filter(x => x !== id))}
                    onCloseAll={() => setPoppedStreams([])}
                    onFallback={() => {
                        // requestWindow rejected: latch to the legacy engine
                        // and keep the NEWEST pick — the single-engine rule
                        // is "the newest pick replaces" and the last click is
                        // the live intent (review W4-UI-3). NOTE the legacy
                        // element-PiP also needs transient activation, which
                        // the failed requestWindow may have consumed — the
                        // fallback then quietly un-pops, which is the honest
                        // floor, not a bug to chase.
                        setDocPipFailed(true);
                        setPoppedStreams(l => l.slice(-1));
                    }}
                />
            ) : (
                <StreamPopout
                    key={poppedStreams[0]}
                    userId={poppedStreams[0]}
                    onClose={() => setPoppedStreams([])}
                />
            ))}

            {/* Floating 'Watch Live' button - shows when there are streamers but user isn't watching */}
            {(() => {
                const streamers = getAllStreamers();
                const selectedCount = getSelectedStreams().length;
                const hasUnwatchedStreams = streamers.length > 0 && selectedCount === 0 && viewMode === 'chat';
                if (!hasUnwatchedStreams) return null;

                return (
                    <div className="watch-live-floating">
                        <button
                            className="watch-live-btn"
                            onClick={() => {
                                // Select all available streams
                                streamers.forEach(s => selectStream(s.userId));
                                // It floats above Notes too.
                                setShowNotesView(false);
                                setViewMode('stream');
                            }}
                        >
                            <span className="live-indicator-dot"></span>
                            <ScreenShareIcon /> {streamers.length} Live Stream{streamers.length > 1 ? 's' : ''} — Click to Watch
                        </button>
                    </div>
                );
            })()}
            {/* Mobile Bottom Navigation */}
            {isMobile && (
                <nav className="mobile-bottom-nav">
                    <button
                        className={`mobile-nav-btn ${mobilePanel === 'servers' && !showDevicesView ? 'active' : ''}`}
                        onClick={() => {
                            // The checklist drawer is a persistent overlay (fixed, above
                            // every panel) so it stays reachable regardless of which panel
                            // is active — but that means it lingers on top of whatever the
                            // user navigates to next unless explicitly closed here.
                            setShowChecklist(false);
                            // Devices holds mobilePanel at 'servers' while open, so this
                            // tab must also CLOSE it or the tap looks like a no-op.
                            if (showDevicesView) { leaveDevicesView('servers'); return; }
                            setMobilePanel('servers');
                        }}
                    >
                        <span className="nav-icon"><HomeIcon size={20} /></span>
                        <span className="nav-label">Servers</span>
                    </button>
                    <button
                        className={`mobile-nav-btn ${mobilePanel === 'channels' ? 'active' : ''}`}
                        onClick={() => {
                            setShowChecklist(false);
                            if (showDevicesView) { leaveDevicesView('channels'); return; }
                            setMobilePanel('channels');
                        }}
                    >
                        <span className="nav-icon"><ChannelsIcon size={20} /></span>
                        <span className="nav-label">Channels</span>
                    </button>
                    <button
                        className={`mobile-nav-btn ${mobilePanel === 'chat' && !showFriendsPanel && !showDevicesView ? 'active' : ''}`}
                        onClick={() => {
                            // Also LEAVE the Devices view: it renders in this
                            // slot, so without closing it "Chat" highlights
                            // itself and shows the device grid.
                            if (showDevicesView) { leaveDevicesView('chat'); return; }
                            // And the Tasks view: it is the friends dashboard
                            // on its Tasks tab, in this same slot, and it sets
                            // the panel to 'chat' itself, so a bare
                            // setMobilePanel left it on screen and the tap did
                            // nothing. Back to the conversation under it, or,
                            // with none, to the home dashboard's Friends tab.
                            if (showFriendsPanel && friendsTab === 'tasks') {
                                if (currentServer || currentDM) setShowFriendsPanel(false);
                                else setFriendsTab('online');
                            }
                            setMobilePanel('chat');
                        }}
                    >
                        <span className="nav-icon"><ChatIcon size={20} /></span>
                        <span className="nav-label">Chat</span>
                    </button>
                    <button
                        className={`mobile-nav-btn ${mobilePanel === 'members' ? 'active' : ''}`}
                        onClick={() => {
                            setShowChecklist(false);
                            if (showDevicesView) { leaveDevicesView('members'); return; }
                            setMobilePanel('members');
                        }}
                    >
                        <span className="nav-icon"><MembersIcon size={20} /></span>
                        <span className="nav-label">Members</span>
                    </button>
                    {/* Tasks sits BETWEEN the panel tabs and Devices (field
                        request 2026-08-11: Devices takes the far-right slot).
                        It opens an overlay view, not a panel in the swipe run
                        (servers↔channels↔chat↔members↔devices) — button order
                        here is presentation only and doesn't affect swipes. */}
                    <button
                        className={`mobile-nav-btn ${showFriendsPanel && friendsTab === 'tasks' ? 'active' : ''}`}
                        onClick={() => { setShowChecklist(false); openTasksView(); }}
                    >
                        <span className="nav-icon"><TasksIcon size={20} /></span>
                        <span className="nav-label">Tasks</span>
                    </button>
                    {RC_ENABLED && (
                        <button
                            className={`mobile-nav-btn ${showDevicesView ? 'active' : ''}`}
                            onClick={() => {
                                setShowChecklist(false);
                                setShowFriendsPanel(false);
                                setShowDevicesView(true);
                                setShowNotesView(false);
                                // THE SERVERS SLOT, matching the rail's onOpenDevices:
                                // DevicesView anchors at left:72px beside the rail and
                                // its sidebar-eviction CSS keys on 'servers'.
                                setMobilePanel('servers');
                            }}
                        >
                            <span className="nav-icon"><MonitorIcon size={20} /></span>
                            <span className="nav-label">Devices</span>
                        </button>
                    )}
                </nav>
            )}

            {/* Mobile Panel Overlay - tap to close panel */}
            {isMobile && mobilePanel !== 'chat' && (
                <div
                    className="mobile-panel-overlay"
                    onClick={() => setMobilePanel('chat')}
                />
            )}

            {/* Camera is now handled in VoicePanel - these old components have been removed */}
        </div>
    );
}
