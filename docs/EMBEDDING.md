# Embedding Púca (embedding hosts)

An **embedding host** is a program that runs Púca's web client somewhere that
is not an ordinary browser tab and drives it from controls of its own. The one
that exists is **Púca for Steam Deck** ([STEAM_DECK.md](STEAM_DECK.md), source
in `integrations/decky/`). It keeps the web client in a hidden Steam browser
view, puts the call in the Deck's Quick Access menu, and shows notifications
as Steam toasts.

This page is the contract between the web client and a host:

- `frontend/src/api/embedHost.ts` and `frontend/src/api/embedApi.ts`
  implement it;
- `frontend/src/tests/embedHost.test.ts` and `embedApi.test.ts` pin it.

A change that breaks something listed here raises `apiVersion`.

## Opting in

The host defines `window.__PUCA_EMBED_HOST__` **before the app's scripts run**,
for example with DevTools' `Page.addScriptToEvaluateOnNewDocument` or a webview
preload script:

```js
window.__PUCA_EMBED_HOST__ = {
  apiVersion: 1,                    // required; any other value: not embedded
  name: 'Púca for Steam Deck',      // shown in Settings and log lines
  getUserMedia(constraints) {},     // optional: supplies the microphone
  getDisplayMedia(options) {},      // optional: supplies a screen share's picture
  notify(notification) {},          // optional: shows notifications
  onStateChange(state) {},          // optional: receives the state below
  isForeground() {},                // optional: is the app on screen?
  idleSeconds() {},                 // optional: how long since the person used the device?
};
```

Without that object nothing changes. The app does not install
`window.pucaEmbed`, and every hook below does exactly what the browser would
have done. The declaration is read once, on first use, and its functions are
copied out. A script that runs later therefore cannot opt a page in, and
cannot swap a host function.

The host must declare itself only on the Púca origin it means to embed. The
declaration gives the page nothing a page script could not already do. It
gives the HOST the page's microphone track, its notifications and its call
state, and the choice of what a screen share shows.

## What the app asks of the host

### `getUserMedia(constraints) → Promise<MediaStream>`

When this is present, the app calls it instead of
`navigator.mediaDevices.getUserMedia` for every microphone capture: joining a
call, a restart after a lost device, a noise-mode change, and the mic test in
Settings. A camera asked for in the same call still comes from the browser.

The host receives the app's audio constraints as they are. It decides what it
can honour.

- **Errors.** Refuse with a `DOMException` carrying the browser's error names.
  The app chooses between showing the microphone-permission help
  (`NotAllowedError`) and joining listen-only (`NotFoundError`,
  `NotReadableError`, `AbortError`, `OverconstrainedError`) by that name.
- **No audio track.** An answer without an audio track is treated as
  `NotReadableError`.
- **Stopping.** The app stops tracks it no longer needs with `track.stop()`.
  That is the host's signal to close its own capture.
- **Settings.** The input-device list is replaced by
  "*name* supplies the microphone: the system's default input", because the
  host, not the app, chooses the device.

Why it exists: Steam's browser refuses `getUserMedia` to every site that is
not Steam's own. Measured on a Deck (Steam client build 1791918634,
Chromium 126), the refusal (`NotAllowedError`) came in each of these places:

- in a browser view;
- in an iframe inside Steam's own page;
- with a DevTools permission grant in force.

### `getDisplayMedia(options) → Promise<MediaStream>`

When this is present, the app calls it instead of
`navigator.mediaDevices.getDisplayMedia` for a screen share: the Share
dialog's capture and the host's own `startShare()`. The host decides what is
shared. The app's options (size, frame rate, whether to ask for sound) are
what it would have asked the browser for, and the host may ignore them.

- **No hook, no button.** Inside a host without it, the app hides **Share**
  and the arrow beside it: Steam's browser refuses `getDisplayMedia` to web
  pages as it refuses the microphone, so they could only fail there.
- **Errors.** Refuse with a `DOMException`. The app treats a refusal like a
  cancelled browser picker: the share does not start.
- **No video track.** An answer without one is treated as
  `NotReadableError`, and any tracks in it are stopped.
- **Stopping.** The app stops the share's tracks with `track.stop()`: the
  host's signal to stop capturing. A host that ends the picture itself ends
  the track (its `ended` event), and the app ends the share as it does when
  the browser's own "Stop sharing" is pressed.
- **Encoding.** The app encodes a host's picture like any other share: H.264
  through the server (SFU mode), the browser's own choice (VP8) peer to peer.
  Peer-to-peer media encryption (`mediaCrypto.ts`) knows only VP8's header
  sizes, so a host's share must not be steered to H.264 there, however much
  cheaper that would be (in Steam's browser about a quarter of VP8's cost,
  measured at 1280x800 and 30 fps): `hostShareWiring.test.ts` keeps it so.

### `notify({ id, title, body, key, kind })`

When this is present, the app's notifications go to the host instead of the
browser's Notification API. That covers:

- message notifications;
- due-task reminders;
- a clip that needs the person's approval (docs/CLIPS.md), content-free,
  and not while the app is on screen, where the prompt already shows;
- the Settings test notification, whose button shows when a host takes
  notifications.

The app judges each one with the same rules as everywhere else:

- the **Enable Desktop Notifications** setting;
- muted servers and channels;
- never your own messages;
- only while the app is not on screen.

There is no browser permission to ask. The setting's switch needs none with a
host.

- `kind`: `'message' | 'tasks' | 'test' | 'clip'`.
- `key`: collapses repeats from one conversation: `dm:<id>`,
  `chan:<serverId>`, `tasks-due`, `test`, `clip:<id>`.
- `body`: **content-free** ("New message"), as on every platform: messages
  are end-to-end encrypted, and a notification survives where people can see
  it.
- When the person taps it, call `pucaEmbed.activateNotification(id)`. The
  app then does what clicking the browser's notification would have done
  (for a channel message, open that channel). This works once; only the 20
  most recent notifications are kept. Call it as you bring the app's view to
  the front, within a second either way: for a notification the app acts on
  (a channel message's), it then knows which conversation the person tapped
  (docs/SECURITY_MODEL.md, *Read on another device*). Unlike the desktop and
  web apps, the page hears no focus or visibility change when the host's view
  comes up, so a message that arrives in the conversation left open while the
  tapped channel is still being fetched can still count as read there (not
  yet closed). A notification the app does not act on (a DM's, a join's)
  opens nothing, so the view shows what was open, which counts as it would
  with no tap.

### `isForeground() → boolean`

This answers "is the app on screen?" when deciding whether a notification is
due. A hidden Steam browser view reports `document.hasFocus()` as true all
the time, which alone would hold every notification back. It also decides
whether the open conversation can count as read: while the host answers
false, nothing is marked read there and nothing is reported to the account's
other devices as read (docs/SECURITY_MODEL.md, *Read on another device*), so a
game in front of the person takes nothing off their phone. A host that cannot
answer (missing, or throwing) falls back to the page's own focus.

### `idleSeconds() → number | null` (may return a Promise)

This answers "how many seconds since the person last used the device?" for
input the page itself never receives. Two things use it where the desktop app
uses the system's idle time: the move to the AFK channel, and the person's
idle and away status (the presence others see). Whether a conversation counts
as read does not ask it: that needs input inside the page itself
(docs/SECURITY_MODEL.md, *Read on another device*). Rules:

- **Who is idle.** By Discord's rules: someone who has neither spoken nor
  touched anything for the server's AFK time is moved. Someone playing a game
  is not.
- **Why a host must answer.** A page in a hidden view sees no input while its
  person plays. Without an answer, a player who only listens is moved
  mid-game. Púca for Steam Deck answers from the Deck's own controls: whether
  any is touched or pressed, never which.
- **Page input still counts.** Input inside the page (typing in the full view)
  counts as well; the more recent of the two decides.
- **No answer.** `null` means "cannot tell right now": the app falls back to
  input inside the page alone, as in a browser tab (a hidden page then counts
  as idle at once). Púca for Steam Deck reads the Deck's controls only during
  a call, so outside one it answers `null`.
- **Errors.** A function that throws, or answers anything but a finite
  number ≥ 0, is treated like a failed desktop probe. The app waits a whole
  window again rather than move someone who may be there.
- **Fractions are fine.** The app reports whole seconds to the server, so a
  host need not round.
- **Desktop.** The desktop app's own probe is used instead whenever it has
  one.

### `onStateChange(state)`

The app calls this with the state snapshot below whenever it changes.

- Bursts are coalesced; speaking flips several times a second per talker.
- A snapshot is sent only when something in it changed.
- An exception thrown here is logged and ignored.

## What the host can call: `window.pucaEmbed`

The app installs this object, frozen, at startup when a host declared itself.
Every command goes through the same code as the app's own controls:

- joining is the voice channel click's path;
- mute and deafen are the buttons' presses;
- push-to-talk is the registered hold action.

| Call | Returns | What it does |
|---|---|---|
| `apiVersion` | `1` | |
| `getState()` | `EmbedState` | The snapshot below, now. |
| `listVoiceChannels(serverId)` | `Promise<{ id, name, canConnect, members: { id, username }[] }[]>` | The voice channels the app's own list shows right now, and who is in each: a server mode hides some (docs/SERVER_MODES.md), but never one with people in it or the call this device is in. Empty when signed out. |
| `joinVoice(serverId, channelId)` | `Promise<{ ok: true } \| { ok: false, error }>` | Joins that channel's call, or moves this device's call there (mute and deafen come along, as with a click). `ok` means the call is starting; `state.call.connected` says when it has. A warning the app shows before some joins can hold it back until the person opens the app. |
| `leaveVoice()` | `boolean` | Leaves the call, as **Disconnect**. |
| `setMuted(muted)` | `boolean` (got there) | Presses **Mute** if needed. Refused while deafened, in an AFK channel, or without SPEAK, as the button is. |
| `setDeafened(deafened)` | `boolean` | Presses **Deafen** if needed. |
| `setInputMode('open' \| 'pushToTalk' \| 'pushToMute')` | `boolean` | Saves **Settings → Voice & Video → Input mode** for this device. |
| `holdPushToTalk(held)` | `boolean` (an action was held) | The host's push-to-talk button. See below. |
| `activateNotification(id)` | `boolean` | The person tapped notification `id`. |
| `signIn(username, password, staySignedIn?)` | `Promise<{ ok: true, keys? } \| { ok: false, error }>` | Signs in through the sign-in form's own code, while the form is on screen: the same exchange, socket and success hand-off. `keys` is there when the account's encryption keys did not come back with the sign-in (`'refused'` or `'unavailable'`, as in the state below): the person is signed in all the same. `error`: `'invalid'` (wrong username or password), `'reset-required'` (the account needs the security update the form then shows, finished in the full view), `'unavailable'` (no form on screen: signed in, or loading), `'busy'` (a sign-in, reset or recovery already running, from the host or the form itself), `'missing'`, `'signed-in'`, or a message. `staySignedIn` is yes when it is `true` or left out, and no for anything else; it is remembered like the form's box once the sign-in worked. A host that offers this handles a password: it should pass it straight through and never keep it. |
| `downloadSite()` | `Promise<string \| null>` | The server's download site: the origin of `download_url` in its `/app-version`, read fresh, or `null` when it publishes none. https only, or plain http on the device's own loopback (a local test server). A host looks for its own updates there, so the address comes from the server the person uses. |
| `startShare()` | `Promise<{ ok: true } \| { ok: false, error }>` | Shares this device's screen into the call through the Share dialog's own **Go Live**: video only, 1280x800 at 30 fps, the picture from the host's `getDisplayMedia`. `ok` once the server took the share (and at once when already sharing). `error`: `'not in a call'`, `'this host supplies no picture'` (no `getDisplayMedia`), `'already starting'` (a share is already on its way, the dialog's or the host's), `'not allowed'` (the host refused), `'stopped'` (a `stopShare()` came before it went live), `'the picture ended before the share went live'`, `'left the call'`, or a message (the server refused, the capture failed). |
| `stopShare()` | `boolean` | Stops this device's share, as **Stop Sharing**. A share still on its way (a `startShare()`, or the Share dialog's own) stops instead of going live, and its `startShare()` answers `'stopped'`. `false` when it was neither sharing nor starting. |

### Push-to-talk is a lease

`holdPushToTalk(true)` holds the current input mode's hold action:

- push-to-talk opens the microphone;
- push-to-mute shuts it;
- voice activity, or being out of a call, has nothing to hold, and the call
  returns `false`.

A hold lasts **1.5 seconds** unless `true` is sent again. Send it every half
second or so while the button is down, and `false` on release. A host that
dies mid-press, or loses its connection to the page, therefore cannot leave a
microphone open. Losing window focus does not release a host's hold (it does
release a held key), because the host's button is not a key the window can
lose.

## The state

```ts
interface EmbedState {
  apiVersion: 1;
  appVersion: string;             // the web client's version
  features: string[];             // optional calls this page has: 'downloadSite', 'signIn', 'share'
  signedIn: boolean;
  keys: 'ok' | 'refused' | 'unavailable' | null; // the account's encryption keys here; null signed out
  user: { id: number; username: string } | null;
  servers: { id: string; name: string }[];
  currentServerId: string | null; // open in the full app: a default for a picker
  call: null | {
    serverId: string | null;
    channelId: number;
    channelName: string;
    connected: boolean;           // in the call
    connecting: boolean;
    muted: boolean;               // the mute in force (own, or imposed by the call)
    deafened: boolean;
    noMicrophone: boolean;        // in the call without one (none, no SPEAK, or by choice)
    inputMode: 'open' | 'pushToTalk' | 'pushToMute';
    holdDown: boolean;            // push-to-talk / push-to-mute held right now
    sharing: boolean;             // this device is sharing its screen
    members: {
      id: number; username: string;
      speaking: boolean; muted: boolean; deafened: boolean;
      noMicrophone: boolean;
      self: boolean;              // the signed-in account
    }[];
  };
}
```

`features` lets a host tell an older page apart: a call that is not listed
is not on `window.pucaEmbed`. A page from before the list sends no
`features` at all.

`keys` is what the full app's banner says about the account's encryption
keys on this device, for a host that shows the person only a panel:

- `'ok'`: in use.
- `'refused'`: they unlocked, but they are not the keys this server publishes
  for the account, so Púca did not use them.
- `'unavailable'`: they were not restored here.

Until they are put right in the full view, messages cannot be sent or read on
this device, and calls may not be end-to-end encrypted: say so, and offer the
full view. A page from before it sends no `keys`.

## What embedding does not change

- **End-to-end encryption.** Calls, messages and files are encrypted in the
  page exactly as in a browser. The host receives the microphone track
  before encryption, which is what supplying the microphone means, and
  supplies a shared screen's picture before encryption too. It never
  receives keys or message text.
- **Where the code comes from.** An embedded web client is still code the
  server sends on every load, with the trust that implies
  ([SECURITY_MODEL.md](SECURITY_MODEL.md)). The desktop app, which ships its
  own code, is not affected.
- **The automation hooks.** [AUTOMATION.md](AUTOMATION.md)'s `data-testid`
  contract is for driving the page in a headless browser. This API is for a
  host that lives beside the page.
