/**
 * What lies over the whole window covers the chat's messages
 * (components/chatCover.ts; api/conversationReads.ts: a conversation is read
 * only while its messages are what the chat shows, nothing over them).
 *
 * The review of c9d6c389 (finding 2) found Chat's list of dialogs missing
 * every layer over the whole window that Chat does not hold the state of (the
 * picture viewer, a video in the app's own fullscreen, the desktop app's own
 * questions) and one it does (the nickname editor): a message that arrived
 * behind any of them was marked read and taken off the account's other
 * devices. Its old check read six names out of Chat's list, so it could not
 * see a layer nobody had put there.
 *
 * This pins the coverage, not the behaviour (chatReadRule.test.tsx drives
 * real layers under the real Chat; chatCover.test.ts the store): every
 * stylesheet rule that draws a layer over the WHOLE window (position: fixed,
 * every edge at 0, and a background you cannot read the messages through, or
 * a modal dialog's ::backdrop) is found, and every source file that draws one
 * of those classes says it covers the chat, or is drawn by Chat under a state
 * its dialogOverChat names, or is listed below with why it need not. A new
 * layer that says nothing fails here, naming its file.
 */
import { describe, it, expect } from 'vitest';
import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join, relative } from 'node:path';

const src = join(__dirname, '..');

function walk(dir: string, keep: (p: string) => boolean): string[] {
    return readdirSync(dir).flatMap((name) => {
        const p = join(dir, name);
        if (statSync(p).isDirectory()) return name === 'tests' ? [] : walk(p, keep);
        return keep(p) ? [p] : [];
    });
}
const rel = (p: string) => relative(src, p).replace(/\\/g, '/');

/** A background the messages do not show through: anything but transparent,
 *  none, or an rgba()/hsla() under 0.4 (a tint, like the drop zone's). */
function opaqueBackground(body: string): boolean {
    const m = /(?:^|[;\s])background(?:-color)?\s*:\s*([^;]+)/.exec(body);
    if (!m) return false;
    const value = m[1].trim();
    if (/^(transparent|none)\b/.test(value)) return false;
    const alpha = /^(?:rgba|hsla)\([^)]*,\s*([\d.]+)\s*\)/.exec(value);
    if (alpha) return Number(alpha[1]) >= 0.4;
    return true;
}

/** Fixed, with every edge at the window's. */
function wholeWindow(body: string): boolean {
    if (!/(?:^|[;\s])position\s*:\s*fixed\b/.test(body)) return false;
    const zero = (prop: string) => new RegExp(String.raw`(?:^|[;\s])${prop}\s*:\s*0(?:px)?\s*(?:;|$)`).test(body);
    const full = (prop: string) => new RegExp(String.raw`(?:^|[;\s])${prop}\s*:\s*100(?:%|vw|vh|dvh|svh)\s*(?:;|$)`).test(body);
    if (/(?:^|[;\s])inset\s*:\s*0(?:px)?(?:\s+0(?:px)?){0,3}\s*(?:;|$)/.test(body)) return true;
    if (zero('top') && zero('bottom') && zero('left') && zero('right')) return true;
    return zero('top') && zero('left') && full('width') && full('height');
}

/** The class that names a selector's subject: the last class of its last
 *  compound (`.vpl.vpl-app-fs::backdrop` -> vpl-app-fs). */
function subjectClass(selector: string): string | null {
    const last = selector.trim().split(/\s+|>|\+|~/).filter(Boolean).pop() ?? '';
    const classes = [...last.replace(/::?[\w-]+(\([^)]*\))?/g, '').matchAll(/\.([\w-]+)/g)].map(m => m[1]);
    return classes.pop() ?? null;
}

/** Every class a stylesheet draws over the whole window, with where. */
function wholeWindowLayers(): Map<string, string> {
    const found = new Map<string, string>();
    for (const p of walk(src, f => f.endsWith('.css'))) {
        const css = readFileSync(p, 'utf8').replace(/\/\*[\s\S]*?\*\//g, '');
        for (const m of css.matchAll(/([^{}]+)\{([^{}]*)\}/g)) {
            const [, selectors, body] = m;
            for (const sel of selectors.split(',')) {
                const backdrop = /::backdrop\s*$/.test(sel.trim());
                if (!(backdrop ? opaqueBackground(body) : wholeWindow(body) && opaqueBackground(body))) continue;
                const cls = subjectClass(sel);
                if (cls && !found.has(cls)) found.set(cls, `${rel(p)}: ${sel.trim()}`);
            }
        }
    }
    return found;
}

const sources = walk(src, f => /\.tsx?$/.test(f) && !/\.test\.tsx?$/.test(f))
    .map(p => ({ name: rel(p), src: readFileSync(p, 'utf8') }));

/** The code without its comments, which name classes in passing. */
const code = (text: string) => text.replace(/\/\*[\s\S]*?\*\//g, '').replace(/(^|\s)\/\/.*$/gm, '$1');

/** Does a component file draw `cls` (as a class in a string or a template)?
 *  Only .tsx draws markup; a .ts that names a class is a selector or an id. */
const draws = (file: { name: string; src: string }, cls: string) => file.name.endsWith('.tsx')
    && new RegExp(String.raw`(?<=["'\`\s])${cls.replace(/[-]/g, '\\-')}(?=["'\`\s$])`).test(code(file.src));

/** Says it covers the chat while drawn (chatCover.ts, or the media
 *  fullscreen hook that holds it). */
const SAYS_SO = /\buseCoversChat\(|\bcoverChat\(\)|\buseAppMediaFullscreen\(/;

const chat = sources.find(f => f.name === 'components/Chat.tsx')!;
const dialogOverChat = /const dialogOverChat = ([^;]+);/.exec(chat.src)?.[1] ?? '';
/** Everything messageListSeen counts: the dialogs, and what takes the chat's place. */
const listSeenFrom = /const messageListSeen = messageListSeenFrom\(\{([^}]+)\}\);/.exec(chat.src)?.[1] ?? '';
const counted = `${dialogOverChat}\n${listSeenFrom}`;

/** Drawn only by Chat, under a state messageListSeen counts (its
 *  dialogOverChat, or what takes the chat's place). */
const DRAWN_BY_CHAT: Record<string, { component: string; state: string }> = {
    'components/SettingsModal.tsx': { component: 'SettingsModal', state: 'showSettings' },
    'components/UserProfileSettings.tsx': { component: 'UserProfileSettings', state: 'showUserSettings' },
    'components/ServerSettingsModal.tsx': { component: 'ServerSettingsModal', state: 'showSettingsModal' },
    'components/InviteModal.tsx': { component: 'InviteModal', state: 'showInviteModal' },
    'components/JoinServerModal.tsx': { component: 'JoinServerModal', state: 'showJoinModal' },
    'components/ServerCreateWizard.tsx': { component: 'ServerCreateWizard', state: 'showServerModal' },
    'components/ReportModal.tsx': { component: 'ReportModal', state: 'reportTarget' },
    'components/SupportReportModal.tsx': { component: 'SupportReportModal', state: 'showSupportReport' },
    'components/WelcomePopup.tsx': { component: 'WelcomePopup', state: 'showWelcomePopup' },
    'components/EditChannelModal.tsx': { component: 'EditChannelModal', state: 'editingChannel' },
    'components/ForwardModal.tsx': { component: 'ForwardModal', state: 'forwardingContent' },
    'components/SaveToNoteModal.tsx': { component: 'SaveToNoteModal', state: 'savingToNote' },
    'components/ChecklistPanel.tsx': { component: 'ChecklistPanel', state: 'showChecklist' },
    'components/FriendsPanel.tsx': { component: 'FriendsPanel', state: 'showFriendsPanel' },
};

/** Chat's own layers, one by one: how each is drawn and the state it is drawn
 *  under, which messageListSeen must count. */
const CHAT_LAYERS: Array<{ layer: string; drawn: RegExp; state: string; inList: RegExp }> = [
    { layer: 'Create Channel', drawn: /\{showCreateModal && \(\s*<div className="modal-overlay"/, state: 'showCreateModal', inList: /\bshowCreateModal\b/ },
    { layer: 'the nickname editor', drawn: /\{nickEditServer && \(\s*<div className="settings-modal-overlay"/, state: 'nickEditServer', inList: /\bnickEditServer !== null\b/ },
];

/** Draws a whole-window layer and need not say so, and why. */
const NEED_NOT: Record<string, string> = {
    'components/RoleSettingsModal.tsx': 'drawn only inside Server Settings, which Chat counts (showSettingsModal)',
    'components/EmojiSettings.tsx': 'drawn only inside Server Settings, which Chat counts (showSettingsModal)',
    'components/DeviceShareModal.tsx': 'drawn only in My Devices, which takes the chat\'s place (devicesView)',
    'components/DeviceStageTypeText.tsx': 'drawn only inside the device stage, which covers the chat itself',
    'components/DeviceStagePinnedKeys.tsx': 'drawn only inside the device stage, which covers the chat itself',
    'components/DeviceStageWindowPicker.tsx': 'drawn only inside the device stage, which covers the chat itself',
    'components/NotesDialog.tsx': 'drawn only by Tasks, a checklist and Púca Notes, each in the chat\'s place or over it already',
    'components/DrawingCanvas.tsx': 'drawn only by Tasks, a checklist and Púca Notes, each in the chat\'s place or over it already',
    'components/calendar/Calendar.tsx': 'the Tasks calendar and Púca Notes\' calendar, in the chat\'s place',
    'components/calendar/CalendarAddSheet.tsx': 'the Tasks calendar and Púca Notes\' calendar, in the chat\'s place',
    'components/schedule/ScheduleEditor.tsx': 'drawn only by Tasks, a checklist and Púca Notes, each in the chat\'s place or over it already',
    'components/games/GamesView.tsx': 'the card table, which takes the chat\'s place (showingMessageList is false)',
    'components/games/GameBits.tsx': 'the card table\'s raise sheet, drawn only at the table (in the chat\'s place)',
    'components/StreamPopoutWindows.tsx': 'a stream popped out into a window of its own, not over this one',
    'components/UpdateGate.tsx': 'in the app\'s place: the app (and Chat) is not drawn under it',
};
/** Púca Notes' own files: its page, or the view Chat counts (notesOnScreen). */
const NOTES_DIR = /^notes\//;

/** Layers over the whole window that no stylesheet rule above finds (a
 *  picture that fills it with no background of its own), which must say so. */
const MUST_SAY_SO = [
    'components/VideoPlayer.tsx', 'components/StreamStage.tsx', 'components/CameraRail.tsx',
    'components/VoiceStage.tsx', 'components/mediaFullscreen.ts', 'components/VoicePanel.tsx',
    'components/AppDialogs.tsx', 'components/ImageLightbox.tsx', 'components/DeviceStage.tsx',
];

const layers = wholeWindowLayers();

function uncovered(files: typeof sources, inChat = counted): string[] {
    const out: string[] = [];
    for (const f of files) {
        if (f.name === chat.name || NOTES_DIR.test(f.name) || f.name in NEED_NOT) continue;
        const drawn = [...layers.keys()].filter(cls => draws(f, cls));
        if (drawn.length === 0 || SAYS_SO.test(f.src)) continue;
        const byChat = DRAWN_BY_CHAT[f.name];
        if (byChat && new RegExp(String.raw`\b${byChat.state}\b`).test(inChat)) continue;
        out.push(`${f.name} (${drawn.join(', ')})`);
    }
    return out;
}

describe('every layer over the whole window covers the chat, or says why not', () => {
    it('every source file that draws one says so, or Chat counts it', () => {
        expect(uncovered(sources)).toEqual([]);
    });

    it('the layers no stylesheet rule finds say so too', () => {
        const missing = MUST_SAY_SO.filter(name => {
            const f = sources.find(x => x.name === name);
            return !f || !SAYS_SO.test(f.src);
        });
        expect(missing).toEqual([]);
    });

    it("each of Chat's own layers is counted in messageListSeen, and it draws no other", () => {
        expect(dialogOverChat.length).toBeGreaterThan(50);
        for (const { layer, drawn, inList } of CHAT_LAYERS) {
            expect(drawn.test(chat.src), `Chat.tsx: ${layer}: ${drawn} no longer matches how it is drawn`).toBe(true);
            expect(inList.test(dialogOverChat), `Chat.tsx: ${layer} is not in dialogOverChat`).toBe(true);
        }
        // Every whole-window class Chat draws is one of those (the phone's
        // panel scrim is phonePanelElsewhere, counted on its own).
        const drawnInChat = [...layers.keys()].filter(cls => draws(chat, cls));
        expect(drawnInChat.sort()).toEqual(['mobile-panel-overlay', 'modal-overlay', 'settings-modal-overlay']);
        expect(chat.src).toMatch(/phonePanelElsewhere: isMobile && mobilePanel !== 'chat'/);
        // And what the other layers say reaches it.
        expect(dialogOverChat).toMatch(/\blayerOverWindow\b/);
        expect(chat.src).toMatch(/const layerOverWindow = useSyncExternalStore\(subscribeChatCover, chatCovered,/);
    });

    it('what Chat counts for a component is the only place that component is drawn', () => {
        for (const [file, { component, state }] of Object.entries(DRAWN_BY_CHAT)) {
            expect(sources.some(f => f.name === file), `${file} no longer exists`).toBe(true);
            const drawers = sources.filter(f => new RegExp(String.raw`<${component}\b`).test(f.src)).map(f => f.name);
            expect(drawers, component).toEqual([chat.name]);
            expect(counted, `${component}: ${state}`).toMatch(new RegExp(String.raw`\b${state}\b`));
        }
    });

    it('every exception is still a file that draws a layer over the whole window and says nothing (no stale entries)', () => {
        for (const name of Object.keys(NEED_NOT)) {
            const f = sources.find(x => x.name === name);
            expect(f, `${name} no longer exists`).toBeTruthy();
            expect([...layers.keys()].some(cls => draws(f!, cls)), `${name} no longer draws one`).toBe(true);
            expect(SAYS_SO.test(f!.src), `${name} says so now: take it off the list`).toBe(false);
        }
    });

    it('CONTROL: the scan finds the layers, and fails one that says nothing', () => {
        for (const cls of ['image-lightbox', 'settings-modal-overlay', 'clip-approval-backdrop', 'app-question',
            'host-consent-backdrop', 'stream-modal-overlay', 'device-stage', 'safety-overlay', 'activity-scrim']) {
            expect([...layers.keys()], cls).toContain(cls);
        }
        // Not a layer over the whole window: a tint the messages show through,
        // a banner along one edge, a transparent click-catcher.
        for (const cls of ['drop-zone-overlay', 'update-banner', 'profile-popup-overlay', 'context-menu-backdrop']) {
            expect([...layers.keys()], cls).not.toContain(cls);
        }
        expect(layers.size).toBeGreaterThan(30);
        const lightbox = sources.find(f => f.name === 'components/ImageLightbox.tsx')!;
        const without = { name: lightbox.name, src: lightbox.src.replace(/useCoversChat\(/g, 'useNothing(') };
        expect(uncovered([without])).toEqual(['components/ImageLightbox.tsx (image-lightbox)']);
        // A component Chat draws under a state it does not count fails too.
        const settings = sources.find(f => f.name === 'components/SettingsModal.tsx')!;
        expect(uncovered([settings])).toEqual([]);
        expect(uncovered([settings], counted.replace(/\bshowSettings\b/g, 'nothing'))).toEqual(['components/SettingsModal.tsx (settings-modal-overlay)']);
        // Comments, and a .ts naming a class, are not drawing it.
        expect(draws({ name: 'x.tsx', src: '// the device-stage walk\n' }, 'device-stage')).toBe(false);
        expect(draws({ name: 'x.ts', src: "const id = 'camera-fullscreen';" }, 'camera-fullscreen')).toBe(false);
        expect(draws({ name: 'x.tsx', src: "className={`camera-rail-tile${on ? ' is-app-fullscreen' : ''}`}" }, 'is-app-fullscreen')).toBe(true);
    });
});
