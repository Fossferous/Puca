# Changelog

User-facing changes per release, newest first. The desktop updater shows the
one-line summary; this file is the full story. Versions follow
`frontend/src-tauri/tauri.conf.json`.

## 0.9.878 — 2026-12-25

Security updates for the server's email library and JSON reader
### Security

- **The server's email library and its JSON reader are updated.** lettre, which the server uses to
  send email where its operator set up SMTP (address verification and password resets), had five new
  published flaws, among them a line break in an SMTP command's argument that could smuggle in
  another command; it is now on 0.11.26. serde_json, which reads what clients send the server, could overflow its
  stack on a deeply nested value, and is now on 1.0.157 in the server and the desktop app. This comes
  with the server and app updates; nothing changes for anyone using Púca.

## 0.9.877 — 2026-12-25

SFU calls count devices, not connections: a phone that drops and joins again is no longer refused as a device too many
### Fixed

- **Joining an SFU channel's call again no longer says it is "already open on your maximum number of devices".**
  An account may be in an SFU channel's call on two devices at once, but Púca counted each
  connection to the call rather than each device, and a device makes a new connection every time
  it joins. So a phone that dropped out and joined again while the desktop was still in the call
  was refused as if it were a third device, until the server noticed the old connection had gone,
  and a single device was refused after two tries that did not connect. It now counts devices, and a device's own
  earlier connection no longer counts against it, also after a server restart. A third device is
  still refused, and one account can hold no more than three places in a call however it asks.
  This is a server change: no app update is needed.

## 0.9.876 — 2026-12-04

Púca Notes in the desktop app can ask a model on your own PC about the notes you pick
### Added

- **Púca Notes in the desktop app can ask a model running on your own PC about notes you pick.** Off until you
  turn it on in Notes' account menu (*Ask your local model…*), for Ollama, LM Studio or anything with an
  OpenAI-style chat endpoint: ask about the open note, the selected notes or a label's notes, watch the answer
  arrive, stop it, then copy it or add it as a new note. Nothing is sent until you press Ask, nothing is kept,
  and the answer is shown as plain text, so nothing in it is opened or loaded. An address that is not this PC
  works only after you confirm, for that address, that notes would leave it unencrypted. Needs the desktop app
  update.

## 0.9.875 — 2026-12-03

On Android, background delivery switched off now stays off after the app reloads
### Fixed

- **On Android, "Connected" no longer stays on with background delivery off.** When
  Púca reloaded itself (an update applying, Android restarting its
  web view) with "Deliver in the background" switched off, the new page never
  told the phone it wanted nothing kept running, so the background service
  left by the page before kept going: "Connected" in the notification shade
  with the switch off, or "In a voice call" with the microphone service still
  held after the call had ended with the reload. The app now tells the phone
  what it wants every time it starts, including "nothing". This comes with the
  app's automatic update; no new APK is needed.

### Security

- **React Router is updated past three new advisories.** 7.18.7 replaces
  7.18.3. None of the three could reach Púca, which uses React Router's
  browser-only router and none of the server features they concern, but the
  update takes the affected code out of the app anyway. The build tools
  cross-spawn and ws are updated too; tar stays on 7 because Capacitor needs
  it, and only ever unpacks Capacitor's own templates (docs/NPM_ADVISORIES.md).

## 0.9.874 — 2026-12-03

RuneLite clicks from a phone no longer bring the keyboard back, and reopening the mobile app no longer floods it with message popups
### Fixed

- **Coming back to the app no longer fills the screen with message pop-ups.**
  When several messages arrived while the phone was away and reached the app
  only as it came back, all at once, each one drew its own card ("<name> sent
  a message", four on screen at once) and played its own blip, for messages
  Android had already notified about. For 30 seconds after the app comes
  back, messages of one conversation that land within a second and a half of
  each other now share one card that counts them ("5 new messages") and blip
  once. Messages arriving any other way still get a card each, as before. A
  web change: it reaches phones with the app's next update, no new APK needed.
- **Clicking on a game from a phone no longer brings the keyboard up.** In
  remote control on Android, once the keyboard had been put away with Back
  while the keyboard bar was still open, the next tap on the picture or the
  mouse pad brought it straight back, often over the very place you were
  clicking (seen in RuneLite). The bar now lets go of its text field when the
  keyboard stays down; Tap to type or the keyboard button brings it back.
  Arrives with the app's over-the-air update: no new APK, nothing on the PC.
- **Typing follows the text caret again on older Android phones.** On Android
  14 and older, where the app shrinks for the keyboard, the picture did not
  follow the text caret while you typed, and in an app with no caret to follow
  (RuneLite and other Java games) it could jump to the mouse pointer or lose
  the zoom you had set. The caret is now followed there, and with no caret the
  view stays where you put it while you type, still following the mouse
  pointer.

## 0.9.873 — 2026-11-30

Scrolling on a phone no longer replies to or quotes a message by itself
### Fixed

- **Scrolling on a phone no longer replies to or quotes a message by itself.** On the Android
  app, a tap near the top right of a message (often the thumb stopping or nudging the list) drew
  the message's action bar and pressed the Reply or Quote under the finger in the same tap, and a
  bar kept popping up under the thumb as the list scrolled. On a touchscreen the bar now opens
  only when you tap a message, closes when the list scrolls or you press elsewhere, and a button
  on it works only when your finger came down on it after the bar was showing. Reply and Quote
  are still in the long-press menu on Android. Comes with the next update; no new app is needed.

## 0.9.872 — 2026-11-29

Reading a conversation on one device takes its notification off your other devices
### Added

- **Reading a conversation on one device clears its notification on the others.**
  Opening a channel or a DM on your phone used to leave its notification
  sitting on the PC, and the other way round, until you opened it there too.
  Now, while Púca is running on the other device (the desktop app in the tray
  counts), its notification for that conversation goes within a moment, and
  its unread counts catch up; **Mark as Read** on a server does the same for
  every channel of it. A device counts a conversation as read only when it
  marks it read for itself: Púca shown and in front of you (not in the tray,
  behind another window or game, or on a locked PC), the conversation's
  messages on screen with nothing over them (Settings, another panel, a
  picture opened full size, a video in full screen, one of the desktop app's
  own questions) and scrolled down to the newest, and the window used in the
  last minute (a click, a key, the wheel or a touch in it, or bringing it to
  the front; a pointer passing over it, or using another monitor, does not
  count). So a conversation left open on a PC nobody is at takes nothing off
  your phone; it counts when you come back and use the window. Coming back
  by clicking another conversation's notification does not count the one you
  had open: the one you clicked is read when it opens. When Púca's
  connection drops and comes back, nothing read before it counts for what
  arrived meanwhile: the conversation is read again once that is on screen.
  In the web app with **Notifications while Púca is closed**, a notification
  read elsewhere goes the next time that device is notified of anything
  within the hour, even if you opened Púca there in between, or when you
  open that conversation there, and a server's notification goes once all of
  its channels have been read, even one at a time. Only ids travel, over your own devices'
  connections to your server: nothing new reaches Google's, Apple's or any
  other push service. It comes with the update, and needs your server updated
  too. Not yet in the Android app while it is in the background (that needs a
  new APK; opening the app clears its notifications, as before), and since
  Android keeps one notification per server, a channel's notification there
  goes only when the whole server is marked read.

### Fixed

- **A channel is no longer marked read when nobody saw it.** The desktop app
  starting in the tray marked the channel it opened on as read, and so did
  messages arriving while Settings or another dialog, a picture opened full
  size, a video in full screen, the Friends or Tasks dashboard, My Devices,
  or on a phone the channel list covered the chat, or while Púca sat open on
  a desk nobody was at, and coming back to Púca by clicking the notification
  of another conversation marked the channel left open as read before the
  clicked one opened. A channel's unread count now goes by the same rule as
  reading on another device, and scrolling down to new messages, or closing
  what covered them, marks them read. It comes with the update.

## 0.9.871 — 2026-11-29

Send sends at the first press on a phone, and a security update to the URL library
### Fixed

- **Send sends at the first press on a phone.** Pressing Send while typing put
  the keyboard away instead of sending, and Send had to be pressed a second
  time: the press brought the bottom bar back and moved the message box up
  under the finger, so the press landed below the button. Now, while the
  keyboard is up, Send (and the task toggle and the cancel-reply button beside
  the message box) keeps the keyboard up and works at the first press. With the
  keyboard already put away, or on a computer, nothing changes. This comes
  with the update; no new install is needed.

### Security

- **The URL library is updated.** The library Púca's server and desktop app
  use to read web addresses, url, had a flaw where an address with many
  nested `blob:` parts could crash whatever asked for its origin
  (RUSTSEC-2026-0592). Púca's own code asks only of push-service addresses it
  has already checked, which cannot take that shape; the libraries it builds
  on may ask too, so it is now on the fixed version, 2.5.9. This comes with
  the server update and the desktop app update.

## 0.9.870 — 2026-11-23

Decrypted copies the app makes leave the disk once let go, pictures and videos lose their hidden metadata in every format, and remote-control fixes
### Fixed

- **A remote-control session you paused stays paused.** With **Pause control**
  on for one computer, connecting to a second one and then leaving it (or it
  going offline) brought the first back with control on, and on Android with
  its pinned keys back on the notification, also when it came back put away
  behind the chat. It now comes back paused until you press **Resume**, and so
  does the session that carries it on when someone signs in at that computer
  or it locks. A computer you connect to afterwards still starts with control
  on. Comes with the update (no new install, no server update).
- **A closed keyboard comes back in another program's text box.** On a phone
  controlling a computer, closing the keyboard over a web browser's address
  bar kept it closed for a classic Windows program's text box at the same
  height after switching to it, so every tap there needed the Keyboard
  button. It now comes up by itself there. Comes with the update (no new
  install, no server update).
- **Audio Hub names the computer when it asks for the passphrase.** Opening
  Audio Hub on a computer set up for unattended access asked for its
  passphrase calling it "This device" instead of its name, and using it did
  not keep the computer's sign-in screen passphrase remembered the way Control
  does. Comes with the update (no new install, no server update).

### Security

- **Kept internal details out of the app's own session list.** Comes with the
  update (no new install, no server update).
- **Videos, GIFs, TIFFs, HEIC and AVIF photos and SVG drawings lose their hidden details before they are sent.**
  Until now only JPEG, PNG and WebP photos had their location, camera and time taken off. Now a
  phone video's recording place, camera and date (MP4, MOV, WebM, MKV), a dashcam's GPS track,
  a GIF's comments and XMP, a TIFF's camera and GPS tags, a HEIC or AVIF photo's EXIF and XMP
  (and a Samsung photo's own trailer), and an SVG's editor notes, file path and anything in it
  that would run or reach out when it is opened go too. The picture or the video itself is not
  re-encoded: it is the same, frame for frame, and a drawing keeps its labels, embedded fonts and
  icons (a Mermaid, draw.io or Excalidraw diagram looks the same wherever it is opened). The copy
  of the diagram draw.io and Excalidraw put inside a drawing goes with the rest, because draw.io's
  names the website, browser and system it was drawn on and when: the drawing arrives as a
  picture, and to edit it someone needs the original `.drawio` or `.excalidraw` file. A GIF
  with stray bytes after its last frame is sent as the browsers show it, and a large TIFF or GIF
  sent directly to someone is not loaded into memory whole. A file that claims to be one of
  these but cannot be read is not sent, and its chip says why. Comes with the update.
- **Pictures waiting to be sent no longer stay on your disk after you stop looking at them.**
  A Púca Notes picture still waiting for a connection, a picture pasted into the message box,
  and a clip you save with Download could stay on the device's storage, unencrypted, for some
  time after nothing showed them. Now they go within seconds of being closed, sent or saved,
  and the desktop app saves a clip without that extra copy at all. Comes with the update.

## 0.9.869 — 2026-11-22

The way back to a computer you put away no longer covers the message box, and names the computer
### Fixed

- **The way back to a remote-control session no longer covers the message box.**
  With the stage put away to chat (**Chat** on a phone, **Back to Púca** on a
  computer), the blue "Return to remote device" pill sat in the bottom-right
  corner over everything: on a phone with the keyboard up it covered the message
  box and Send, with the keyboard down it covered the tabs at the bottom (a tap
  on Chat brought the remote screen back instead), and on a computer it covered
  Send. It also named the session by a code instead of the computer. It is now a
  button that says **Return to** and the computer's name, in a bar the app makes
  room for: along the bottom of the window on a computer, and above the tabs (and
  the voice bar in a call) on a phone, with the message box above it. While the
  phone's keyboard is up it steps aside, like the tabs. A dialog or sheet opened
  over the chat (a member's profile, Settings, Server Settings, Edit Channel,
  Create Channel) or in the Devices view (Share) now covers it, so a tap meant
  for the dialog no longer brings the remote screen back. It can be reached with Tab and pressed with Enter or
  Space, and its live dot keeps still for anyone who asked their system for less
  motion. Comes with the update (no new install, no server update).
- **A new remote-control session opens on screen, not put away.** If a
  session ended while it was put away to the chat, the next Connect showed only
  the way back to it instead of the other computer's screen, and so did a
  second computer connected while the first was put away. A session that newly
  opens is now shown. A session you put away stays away until you press its
  bar, also when a computer you connected to after it ends its session, and
  when it moves by itself because someone signed in at that computer or it
  locked. Comes with the update (no new install, no server update).

## 0.9.868 — 2026-11-22

Phones stop saying someone is still typing, a busy server says try again instead of no, and signing out takes away what the account left in the running app
### Fixed

- **A busy database no longer answers "not found" or waves a request through.**
  When the server could not look something up for a moment, many
  routes answered as if the answer were "no": "Channel not found" for a
  channel that is there, a clip prompt dropped as "no longer waiting", a
  sign-in that refused your own encryption identity as "not the one this
  server publishes for you", and an edit to a Púca Notes note thrown away as
  "did not save" after "List not found", and a server's channel list refused
  as "Not a member of this server". Some answered with an empty list
  instead: a server shown with no channels until the next refresh (and its
  owner shown only what a plain member sees), its unread marks and who is in
  voice left out, a collection's feed with nothing in it, a channel or DM
  shown with no messages (and marked read), a
  search that stopped early, and a reminder feed with a channel's reminders
  left out, which made Púca Notes cancel their alarms until the next
  refresh, or a channel's encryption keys served as none, so its messages
  showed as unreadable and a send was refused as "can't send securely".
  Deleting a collection was refused as "also holds channels you cannot see",
  reordering channels or calling everyone back answered as done having done
  nothing, a mode's channels were refused as "not on this server", and Manage
  Channels read as "missing" when creating, editing, deleting or reordering
  channels.
  Others let the request past a check they could
  not make: an upload past your storage quota, a moderator's kick, ban,
  timeout or role change reaching the server owner, a blocked person's
  reaction to a DM, a message through slowmode, and a voice channel switched
  between its two kinds of call without ending the call in it, which left the
  people in it in two halves that could not hear each other. Each now answers "try again
  shortly" (503 with `Retry-After`) and changes nothing, and trying again
  gets the real answer. Comes with the server update; no app update is needed.
- **"Is typing…" no longer names someone who has stopped.** Coming back to the
  app on a phone after switching away, a chat often said someone was still
  typing when they were not: their message was already there, or they had
  stopped minutes ago. A message now ends its sender's "is typing" at once (and
  someone who goes straight on to their next message is shown typing again from
  its first key), typing that ended while the app was in the background is not
  shown when you come back (also when the app was paused and everything sent
  meanwhile arrives at once as it wakes, as on an iPhone), and someone typing in
  one channel is not shown in the next one you open, nor in that channel again
  when you come back to it after they sent. Comes with the update (no
  new install, no server update).

### Security

- **A check the server cannot make now refuses the request.** Owner and rank
  protection for kick, ban, timeouts, custom sounds and role changes, the
  storage quota and clip-part cap, slowmode, the report, verification-mail
  and password-reset limits, the reaction and checklist caps, the DM block on
  reactions, the write-once identity key, the "you still own servers" check
  on account deletion and the history-key check on a new recovery code all
  failed OPEN when their lookup failed. And a channel whose keys could not be
  read was served as a channel with no keys yet, which could lead a device
  that had not opened the channel before back to an old channel key that
  someone removed from the channel still holds. They fail closed now
  (docs/SECURITY_MODEL.md, section 12). Server update only.
- **Signing out takes your notifications, and what you read, with it.** Signing out does not
  restart the app, and some of your account stayed for whoever signed in next on the same
  device: your notifications (in Windows' notification centre, in an Android phone's
  notification shade, and the ones the web app shows while it is closed), the unread counts on
  the server icons and a clip approval request could still be shown to them, and the last few
  hundred messages you read, with the addresses of their link cards, were still in the app's
  memory (no screen showed them, but an attachment's key is in its link). All of it goes at a
  sign-out now, in every open Púca and Púca Notes tab. When your session ran out instead and
  somebody else signs in on the same device, it goes before they see anything too: until now
  they were shown your clip approval request and your unread counts at once, a tap on one of
  your Steam Deck notifications opened your conversation, and the people you had blocked were
  hidden from them until their own list arrived. If the app was closed without signing out, the
  notifications you were left go when somebody else signs in. Deleting your account, and
  Settings' Clear Local Storage & Reload, take your notifications away too: until now a deleted
  account's stayed for whoever signed in next. A new account's recovery code is
  shown only to that account: when the automatic sign-in after creating an account failed, the
  next person to sign in on that screen was shown it. The reminder that a recovery code was
  never saved is now that account's alone too: the next person to sign in on the device was
  told their own code was never saved, and answering it took the warning away from the account
  it was for. Arrives as an ordinary update.

## 0.9.867 — 2026-11-20

Fullscreen in the Android app is the picture alone, a computer you control can show just one window, a locked PC stops asking for its passphrase, and taps on a controlled PC no longer open the keyboard by themselves
### Added

- **Show one window of a computer you control.** In My Devices, **Screen →
  Show one window…** (on a phone, **Display → Show one window…**) lists that
  computer's open windows with their icons and names, searchable from the
  keyboard, and shows the one you pick on its own: the picture is just that
  window, sized to it, and your clicks and keys go to it. It is brought to the
  front, and restored if it was minimised. **Whole screen**, beside the
  window's name in the bar (above the bottom bar on a phone), goes back. If
  the window is closed, minimised or hidden there, or moves to a screen that was not
  shared, the picture goes back to the whole screen and says why; dragged to
  a screen that was shared, it is followed. Windows on screens the person at
  that computer did not share are never listed. Not offered at the sign-in
  screen, while control is paused, or on a computer shared with you to watch
  only. Needs this version of the Púca desktop app on the computer you
  control (its agent does the cropping), and this version where you control
  it from.

### Fixed

- **Fullscreen in the Android app is the picture and nothing else.** A stream
  or a camera put in fullscreen in the Android app could keep parts of Púca
  around or over the picture (the voice bar and the stream header), the
  phone's status and navigation bars stayed, and in some cases its button
  never turned into an exit, while Android's Back closed the app and the
  call with it. Now fullscreen fills the whole screen with only that picture
  and its own buttons, hides Android's bars (a swipe from the edge shows
  them), and its Exit fullscreen button or Android's Back gives the layout
  back with the call still going. That holds in Focus view with several
  streams too, where the picture used to stop short of the bottom of the
  screen, and for a stream from the row of small ones under it put in
  fullscreen from its menu, which was dimmed and had no Exit fullscreen
  button. Controlling a shared screen while it is
  fullscreen, on any phone, puts Stop controlling above the picture and the
  call's buttons below it, never over the top or the bottom of the other
  screen. This comes with the update; no new install is needed.
- **A locked computer stops asking for its passphrase every time.** Power
  off, Control or Files on a computer that was locked, at its sign-in screen,
  or had just restarted or been woken asked for the sign-in screen's
  passphrase again, even though the app had remembered it, while the same
  computer signed in did not ask. The app forgot it after a week without a
  connection to the sign-in screen itself, however often you used that
  computer otherwise, and it forgot it whenever the connection dropped just
  as the computer powered off, before the computer's answer arrived. Now
  using the computer either way keeps both of its passphrases remembered, and
  losing the connection as a Power off goes through no longer makes it
  forget. A week of not reaching the computer at all, a passphrase it
  refuses, or a new one set on it still makes the app ask again. The sign-in
  screen's passphrase is still its own, so the first time it is needed it is
  still asked for, once. This comes with the update; no new install is
  needed.
- **A locked computer asks for the right passphrase.** When a computer was
  locked or at its sign-in screen, the box asking for its passphrase said
  "Unattended passphrase", though what it needs then is the passphrase set
  for its sign-in screen. If you had chosen different words for the two, you
  typed the wrong one, and Power off said the unattended-access passphrase
  was not accepted. The box now asks for the **Passphrase for the sign-in
  screen** by that name and names the computer, and Power off says which
  passphrase was not accepted. This comes with the update; no new install is
  needed.
- **Controlling a computer from a phone, taps on buttons no longer open the keyboard or zoom the picture.** In My Devices on a phone, a tap on a button beside a text box (Back beside an address bar, Send or emoji beside a message box), a long press, or any tap along the line of the last text box you typed into in Chrome, Edge or another Chromium-based app opened the keyboard, and the computer's picture zoomed in with it. The keyboard now opens by itself only when a tap puts the text cursor where you tapped: in a text box, or elsewhere in its text. A tap on a text box that already has the cursor and leaves it in place opens nothing: open the keyboard with **Keyboard** then. Closed with **Keyboard** or the phone's Back, the keyboard stays closed while your taps move the cursor along the line you closed it on (it came back after five seconds); a tap that puts the cursor on another line, in another text box or in the same text, brings it back, and so does the cursor leaving the text and a text box taking it (the keyboard going down because you switched to another app, locked the phone or turned it is no close: the next tap into the text brings it back); in Chrome, Edge and other Chromium-based apps on a computer whose Púca is not yet updated, a tap along that line still brings it back after five seconds. While you type, the picture follows only the text cursor: a tap on a button, or a button taking the focus, no longer moves or zooms it. Comes with the phone's in-app update; the computer's half (Púca there no longer reports a Chromium app's hidden cursor as a text cursor) comes with its next desktop update.

### Security

- **The server's email library is updated.** Púca's server sends email only
  where its operator set up SMTP (for address verification and password
  resets). The library it uses for that, lettre, had six published flaws:
  among them a message line that could smuggle extra SMTP commands, a
  STARTTLS reply a machine in the middle could forge, and an address with a
  quoted local part sent somewhere else. It is now on the fixed version,
  0.11.24. A server without SMTP set up never used the affected code. This
  comes with the server update; nothing changes for anyone using Púca.

## 0.9.866 — 2026-11-20

Profile pictures that failed to load once come back by themselves, a busy server says try again instead of not found, and Show Stream Stats says when a picture is frozen
### Fixed

- **Pictures that failed to load once come back by themselves.** A profile
  picture, server icon or custom emoji that could not be fetched once (the
  server busy for a moment, a dropped connection) stayed as initials or a
  blank until the app was restarted, while everyone else saw it. Now the app
  tries again after a short wait, and if the server or the network is still
  away, again when you are back online, return to the app or it reconnects.
  The app also asks for fewer pictures at once, so a busy server is less
  likely to turn them away in the first place. This comes with the update; no
  new install is needed.
- **A busy server no longer tells the app that a picture does not exist.**
  When the server's database was slow to answer, asking it for a profile
  picture, server icon, emoji or attachment could be answered "no such file",
  which the app believes, so the picture stayed missing. The server now
  answers "try again in a moment" whenever it could not check, and keeps "no
  such file" for files that are really gone or that you may not see. Deleting
  a file while the server is busy is refused the same way, where before it
  could remove a picture that was still in use. This is a server update.
- **Show Stream Stats says when a picture is frozen.** When a stream you were
  watching stood still while its sound kept playing, the readout went on
  saying "0 freezes" the whole time, because a freeze is only counted once
  the picture moves again. Now, while the picture is frozen and the stream is
  still arriving, that row reads "Frozen for 12 s" and counts up; once the
  picture moves, the dropped frames and freezes are back as before. A sharer
  who stops sending is not called frozen once nothing more is arriving, and
  a camera turned off or a slow share of a still screen is not called frozen
  at all. This comes with the update; no new install is needed.

## 0.9.865 — 2026-11-17

Sticky notes on the Windows desktop with formatting in notes, links and buttons that read clearly on every theme, Jump to latest that goes all the way, two fingers that pan a zoomed picture to its edge, and a tablet that looks like one
### Added

- **Sticky notes on the Windows desktop.** In the desktop app (full and Lite),
  *Open as sticky note* on a note's menu, or in an open note's footer, puts a
  Púca Notes note on the desktop in a small coloured window of its own: drag
  it by its bar, resize it from its edges, keep it on top of other windows
  with its pin, or dock it to the left or right of the screen. Type in it,
  tick its items, add pictures (a button, paste or drop); it is the same note
  as in Notes, end-to-end encrypted and synced like any other. **Win+Shift+N**
  makes a new sticky note from anywhere (Settings › Desktop App › *Sticky
  notes* changes or removes it, and says when Windows or another app holds
  it), as does the tray's *New sticky note*; the tray also shows and hides
  them all. The notes that were open come back where they were when Púca
  starts. In a sticky note: Ctrl+N new, Ctrl+W close (the note stays in
  Notes), Ctrl+D delete (to the trash, asking first unless you said not to),
  Ctrl+H and Ctrl+F open Notes, Ctrl+Tab goes to the next one. Needs the new
  desktop app (full or Lite). docs/STICKY_NOTES.md has the whole list against
  Microsoft's Sticky Notes, and what is not built and why.
- **Bold, italic, underline, strikethrough and bullets in a note's text.**
  Ctrl+B, Ctrl+I, Ctrl+U, Ctrl+T (in the desktop app: a browser tab keeps
  Ctrl+T for itself) and Ctrl+Shift+L, in Púca Notes, Púca's Tasks view and
  a sticky note (which has the buttons too); Enter on a bullet
  starts the next one. The note reads formatted wherever it is not being
  typed in, on the grid's cards too. It is written as Markdown marks in the
  note's text (`**bold**`, `*italic*`, `<u>underline</u>`, `~~strike~~`,
  `- `), so an export keeps it and an older app shows the marks; ordinary
  text such as `2*3*4` or `__init__` is never read as formatting.

### Changed

- **A tablet has a tablet's picture.** "You're in Lounge on your tablet" now
  shows a tablet beside it instead of a phone, and on a tablet, Move here
  shows a tablet too, held either way. Arrives as an ordinary update.

### Fixed

- **Jump to latest always ends at the newest message.** When the other side's typing
  indicator came up, or the message box grew a line, while the jump was in its last
  stretch, it stopped up to 31 px short and stayed there; on the desktop a long jump (a
  few screens) could do the same anywhere after its first 0.8 seconds. It now goes all the
  way, and a reader who scrolls back up during the jump, with the wheel, a finger, the
  scrollbar or the keyboard, is left where they scrolled to.
- **Links in messages are readable on every theme.** On Dark, Pink and Purple a link was
  under the contrast words need, at rest and under the pointer (3.5 to 4.2:1); it is now
  the theme's brand colour made for words, as on Light. So are the other words drawn in
  the brand colour (a name with no role colour, who a reply answers, the typing dots, a
  note's links, a search hit's name) and the initials on avatars. A revealed spoiler's box is
  the theme's deepest surface, so a link in one holds too (it was a blurple wash).
- **A done task's words are readable on every theme.** It was faded, which took its links,
  quotes and code under 4.5:1 on the dark and colour themes (as low as 1.7:1); it is now
  drawn in the muted colour with its line through, as on Light.
- **White words on filled buttons are readable on the colour themes.** On Purple, Green,
  Orange and Yellow the brand colour was too bright for the white words on it (2.9 to 4.2:1):
  filled buttons, selected tabs and badges now take a deeper shade of the same colour,
  held to the rule a server mode's accent already follows, and a mode's accent still
  colours them. The composer's Send and Create Channel no longer fade into a pale lavender
  under their white words (Light keeps its own), and buttons that brightened or faded under
  the pointer darken instead. Settings' and the profile's Save and Upload buttons, which had
  dark words on the brand, have white ones like every other brand button.
- **The device list's red buttons (Revoke, Sign this device out, Reset) are readable.** Their
  white words were 3.7:1 on every theme but Light; the red is now one that carries them.
- **Two fingers pan a zoomed picture all the way to its edge.** In the picture
  viewer, moving a zoomed picture with two fingers could stop well short of
  its edge, depending on which finger the phone reported first (up to about
  240 pixels on a phone), and sliding two fingers sideways over a picture
  zoomed in only a little could jump it to a much larger zoom. Both now
  follow your fingers, the way the remote-control screen has since 0.9.864.
  Arrives as an ordinary update.
- **A message from the PC you control no longer covers the down arrow.**
  Controlling a PC from Púca on an iPhone's Home Screen, held upright, a red
  message from that PC (such as typed text it refused) was drawn across most
  of the small arrow that goes to the screen below, and on any phone with
  control paused it covered part of that arrow and the top of the "Control
  paused" bar with its Resume button. The message now sits above them.
  Arrives as an ordinary update.

## 0.9.864 — 2026-11-16

Phone notifications the moment the web app goes to the background, the newest message stays above the box while you type, two fingers pan a controlled screen to every edge with a small arrow to the next one, Light reads clearly, web auto gain off by default, and a tablet is your tablet
### Changed

- **Auto Gain Control is off by default in the web app.** In a browser, auto
  gain can turn down your system microphone level (on Windows, the input level
  in Sound settings), and the level stays low after the call: the same thing
  took three microphones down to 7.8 % in the desktop app before it was
  stopped there. A web page cannot stop the browser doing it, so in the web
  app (any browser, and the iPhone and iPad Home Screen app) **Settings ›
  Voice & Video › Auto Gain Control** now starts off, with the reason beside
  it, and Manual Gain sets your level. Púca Notes' voice notes in a browser
  follow the same setting. A web profile that still had the old default is
  switched off once, with Manual Gain at 100 %; switch it on again if you want
  it, and that choice is kept. The desktop app and the Android app keep it on,
  as before: there it never changes your microphone's own level. Arrives as an
  ordinary update.
- **Back from a game, you turn green again within about 3 seconds.** While the
  desktop app has you down as idle it now checks for input anywhere on the PC
  every 3 seconds instead of every 15, so the dot others see turns green again
  about 3 seconds after you touch the mouse or keyboard. Arrives as an ordinary
  update.
- **A tablet is called your tablet.** "You're in Lounge on your tablet", "You
  moved the call to your tablet": a touch screen whose shorter side is 600
  pixels or more is now named a tablet, held either way, and anything smaller
  is still your phone. Needs the new server and the new app on both devices;
  until then a tablet is called what it was before (your phone, or a browser
  for a tablet's browser held sideways).

### Fixed

- **The newest message stays just above the message box while you type.** On an
  iPhone, each line the message box grew covered more of the newest message,
  and with the box at several lines every keystroke covered it again (up to
  154 px). The other person's typing indicator covered it too, and closing the
  keyboard left it cut off. On the desktop, a growing message box and the typing
  indicator covered it the same way. The list now follows the box and the
  indicator for as long as you are at the newest message. If you have scrolled
  up to read, the list stays exactly where you were. Android's app already kept
  it in place and behaves as before. A web update is all that is needed: no new
  APK, no server change.
- **Two fingers pan a controlled computer's screen all the way to its edge.**
  Controlling a computer from a phone or a touch screen, zoomed in, a
  two-finger pan toward the right or bottom edge of the picture stopped short
  of it, so the last strip of that screen could not be brought into view that
  way and the arrow to the screen beyond it never came up; now and then the
  same happened at the left and top edges. A two-finger pan now goes all the
  way to every edge. Arrives with the app's next update; no new APK needed.
- **The button for the next screen no longer covers the picture on a phone.**
  Controlling a computer from a phone, zoomed in and panned to the edge of one
  screen, the button that goes to the screen beyond it was a dark bar with the
  screen's name that took up to 42% of the phone's width. On a touch screen it
  is now a small see-through circle with an arrow pointing the way the other
  screen lies, in a full-size 44 px touch area. It moves along its edge out
  from under the mouse buttons and pinned keys instead of hiding beneath them
  (in landscape they used to cover it), it stays put while pressed, and a tap
  on it switches screens, clicks nothing on the computer and no longer takes
  the typing focus from the keyboard bar. Screen readers still say which
  screen it goes to. Desktops keep the named button. Arrives with the app's
  next update; no new APK needed.
- **Words on the Light theme read clearly.** Over 200 places on Light had words or icon buttons
  too faint against what is behind them, the worst nearly invisible: the Roles tab in Server
  Settings (dark panels under dark words), the call's "Encrypted" badge, the selected Server
  Settings tab, the moderation tab's badges, the voice panel's clip controls and errors, unread and
  LIVE badges, Add Friend, avatars' initials, the brand-blue names and links in messages, "Idle",
  "Away" and "Offline", "Key changed", the microphone test's lines in Settings, buttons whose words
  turned white or pale under the pointer (Log Out, a window's close button), and words that were
  dimmed: a done task, a done calendar chip, an earlier month's days. Each now holds the WCAG
  contrast ratio (4.5:1 for words, 3:1 for icon buttons), at rest and under the pointer, with and
  without High Contrast, on desktop and phone. Light's reds and greens for buttons and badges are a
  little deeper, and done tasks keep a line through them in place of the fading. A role's own
  colour on a name is the server's choice and is shown as it is. Arrives as an ordinary update.
- **The sign-in page, the update banners and a few fixed-colour controls are easier to read.** The
  sign-in page's labels, errors and subtitle, its title, the update banners, LIVE and unread badges,
  the role editor, the Join Server window, the remote control's phone buttons and the "Jump to
  latest" pill were drawn in the same colours on every theme and fell short of that ratio on all of
  them; they now meet it, with slightly darker reds, blues and purples behind white words. The Sign
  In button meets it on the Dark, AMOLED and Light themes (the colour themes draw it in their own
  colour, as before). A Notes dialog's main button and the drawing's Save inside Púca no longer turn
  blue on blue while Notes is open, nor the invite page's "Open in the Púca app" under the pointer.
  On a phone, a button you tap keeps its own colour: many filled buttons (the card table's Sit, a
  mode notice's Join, Approve, Allow, Send) lost their fill after a tap, white words on white on
  Light. Arrives as an ordinary update.
- **The web app on a phone notifies as soon as you switch away from it.** With
  **Notifications while Púca is closed** on, a message that arrived in about the
  first minute after you left Púca on an iPhone, iPad or Android phone showed no
  notification at all: the phone had already paused Púca, but its connection
  stayed up for another minute or so, so your server took Púca to be open and sent
  no push. Púca now tells your server the moment it goes to the background, so that
  message notifies, and it shows no second notification of its own; back on screen
  it says so again, and the open app shows what arrives. Needs this release of both
  the web app and your server; a desktop browser's hidden tab keeps notifying by
  itself as before.

## 0.9.863 — 2026-11-14

Turning your camera off and on works again on mesh calls, a phone's screen share stays right after the phone turns, desktop task reminders play a sound and open Reminders, and hidden channels stay hidden on the server
### Changed

- **A message is read once, not on every redraw of the chat.** The message
  list, mentions, link cards, previews and Edit share one reading of each
  recent message.

### Fixed

- **Pinned messages no longer open over the page you went to.** The pin button loads and decrypts the pins before showing them, and if you moved on meanwhile (Friends, Tasks, Devices, Notes, or another channel) they opened anyway, over that page, and on an Android phone Back then closed a panel nobody could see. Pins that arrive late are now dropped, and opening another channel closes the pins of the one before (they used to stay up listing the old channel's pins, and Unpin there asked the new channel to unpin a message of the old one). Arrives as an ordinary update.
- **The small stream player opens clear of the message box.** On a desktop window of 1280x800 the small player you get by leaving a stream for a channel opened over the right end of the message box and its Send button. It now opens just above the message box, at the right of the chat; you can still drag it anywhere. Arrives as an ordinary update.
- **A screen share that fails to start is taken back.** When a share failed at the last step (the call's connection closing just then), everyone in the call was still told you were sharing, with nothing on the tile, and the dialog's Cancel could stop the wrong capture. Now the share is taken back, the panel says why, and Share works again at once. Arrives as an ordinary update.
- **A device card's buttons keep their colour after a tap on a phone.** Tapping Power off, Control or Revoke on a phone left that button without its fill, the colour of the card behind it, until you tapped elsewhere. They now keep their own colours. Arrives as an ordinary update.
- **The Friends page's search boxes use the whole width on the desktop.** On the All and Pending tabs the search box was a narrow 200 px box at the left (it grew a little when you clicked in it), borrowed from the channel header's; it now spans the list, as it does on phones. Arrives as an ordinary update.
- **A folded Voice Channels list keeps the voice channel you have open.** In a server with no text channel, folding Voice Channels hid the channel whose page was open when nobody was in it. It stays now, like the one you are in. Arrives as an ordinary update.
- **Signing out forgets the previous account's channel lists and calls.** After a sign-out (which does not reload the app), the next account signed in on the same running app could be shown the last one's servers, channel lists and "Active in your servers" calls for a few minutes; so could a tab left open when you signed out in another, or when a session ran out and somebody else signed in. They are now emptied in every one of those cases. "Active in your servers" also asks a few servers at a time instead of all at once, which in many servers could trip the server's request limit. Arrives as an ordinary update.
- **A task reminder in the desktop app makes a sound, and clicking it opens Reminders.** It used to
  come up silent, and a click on it did nothing. Now it plays Windows' notification sound, and a
  click on it while it is on screen opens the Tasks view on its **Reminders** tab (from the
  notification centre afterwards, a click may only bring Púca's window up). Needs the new desktop
  app (full and Lite). In the web app, a reminder that comes while the last one is still listed now
  pops up and sounds again in Chrome and Edge, where it used to replace the old one in silence.
- **With Púca's notifications turned off in Windows, you still hear every message.** While a
  conversation went on, Púca played its message sound only for the first message, as if the
  notification was showing, when Windows was showing nothing at all. Now every message plays it
  then, and, while **Group notifications by conversation** is on (the default), **Settings →
  Notifications → Send test** says Windows has Púca's notifications turned off, or refused the
  test, instead of reporting success. Needs the new desktop app.
- **In Firefox and Safari a busy conversation no longer pops a notification for every message.**
  Those browsers show a replaced notification as a new one, popping it up again, so the web app's
  quiet updates were not quiet there. Now the notification keeps its words until the conversation
  pops it again.
- **A conversation with more than 50 people writing says "more than 49 others".** It used to stop
  at "49 others" however many more wrote.
- **Edit no longer shows a file's key, or uncovers a spoilered file when saved.**
  Edit takes out exactly the files the message draws. A file after a stray
  backtick (`` `[file](sovereign-enc:…)``` ``) was left in the edit box, key and
  all, because Edit took that for code; and a spoilered file came back in the
  clear after a save when the words kept a `||` that nothing closed, or when a
  typed file address ran into the code after it, or when the spoilers of the
  message shared their bars. Each file is now drawn again where it was, and
  hidden if it was, and so are the words of each spoiler; nothing drawn as code
  or a link loses a character to Edit. Client only: the web app and a mobile
  update.
- **Previews, search and Quote no longer name a file the message hides.** Where
  a message's spoilers pair up other than the bars count
  (`_||[_](sovereign-enc:…)||[file](sovereign-enc:…)||`), the reply bar, the
  pinned list, search and Quote printed the name of a file the message keeps
  hidden. They now take which files are hidden from the message as it is drawn,
  and Quote no longer leaves a spoiler's words open in the composer when a file
  sits right against its bars (`||![a](sovereign-enc:…) the butler did it||`).
- **Words and emoji at a spoiler's edge beside a quote or code stay hidden.**
  A message whose spoiler ends right before a quote or a code block
  (`||⏎> l||:w8```||⏎````) printed words that 0.9.855 hid, as every version
  since had. Nothing 0.9.857, 0.9.855 or the version before them hid is printed
  now, emoji and symbols included; where no one reading hides all they did,
  everything from the first `||` to the last is one spoiler.
- **A channel delete that fails now says so.** When the server could not delete a channel, it answered as if it had: the channel left the list of whoever pressed Delete while it stayed in everyone else's, every member's list was refreshed for nothing, and clips were turned off if it was the clips channel. Now the app says the channel could not be deleted, and nothing changes. Needs the new server.
- **When a mode turns off, the people in its calls no longer hear each other leave.** Everyone in a voice channel the mode hides was taken out one at a time, so each app still in the call played a leave sound (and read the name aloud, with Read Joins and Leaves Aloud on) for every other person before its own call ended. They now leave together, as when a channel is deleted: each is told their call ended, and nobody hears a run of leave sounds first. Needs the new server.
- **Turning a phone that shares its screen no longer leaves viewers on a black picture.** When you turned the phone sideways (or back upright) while sharing its screen from the Android app, the people watching could get a mostly black picture with your screen as a small strip in one corner, and it stayed like that until you turned the phone again. It happened on some turns and not others. Android fits your screen into the share using the size of the picture it is handed, and Púca resized the share a moment before handing over the picture of the new size, so Android could fit your turned screen to the old shape. Púca now hands over the new picture first. Needs the new Android app (APK), in Púca Lite too; nothing changes for the people watching or on the server.
- **The FAQ and the security model now match what Púca does about iPhone alerts, call encryption in Firefox and Safari, and dependency scanning.** The FAQ said the iPhone's Home Screen app gets no message alerts. Since Web Push it can, on iOS 16.4 or newer, once **Settings → Notifications → Notifications while Púca is closed** is on and your server has a VAPID key; it has not yet been tried on a real iPhone. `docs/SECURITY_MODEL.md` said only Chromium-based clients encrypt call media end to end, when Firefox 117+ and Safari 15.4+ do too. It also said nothing scans this project's dependencies. It now says which lockfiles CI checks for known vulnerabilities, which it does not, and what Dependabot is set up to do. Documentation only: nothing to update.
- **Turning your camera off and on no longer freezes it for the others.** In
  a call without the media server, everyone else's tile of you stayed on your
  last picture, or went black, once you had turned your camera off and on.
  Your camera now goes back out the way it went before, and the camera of
  somebody still on an older version is shown live too, also after they flip
  it.
- **"Voice Connected" waits until you are connected.** On a channel whose
  calls go through the media server, the voice panel said "Voice Connected"
  while it was still connecting, with no sound in or out yet. It now says
  "Connecting…" until the call's sound and pictures can flow.
- **Your speaking ring goes out when you switch voice channel.** Switching
  while you were talking left your green ring lit in the next channel (for
  good if you were muted or in an AFK channel) and kept every stream you
  were watching turned down under it.
- **The camera menu and Full screen are easier to use.** While a camera is
  being switched, the menu's cameras and Flip are greyed out instead of
  doing nothing when pressed; a webcam plugged in during a call appears with
  its Flip and camera menu at once; the keyboard's place is kept when your
  picture goes full screen and back, or the camera is turned off; and in
  Settings > Voice & Video > Camera, a camera chosen before that is not
  listed today can be chosen again instead of falling back to Default.
- **A camera switch that cannot reach a media-server call says so.** If your
  new camera could not be sent to the call, your camera stayed "on" with
  nothing reaching anyone. It is now turned off, with a line saying why;
  turn it on again to send it.
- **Settings no longer opens a microphone you joined without.** In a call
  you joined with no working microphone, saving any setting (choosing a
  camera, a checkbox) tried to open a microphone again whenever Input Volume
  was not at 100%, which could bring back the permission question each
  time. Only picking a microphone does that now.
- **Switching cameras right after turning one on works in Firefox.** Under
  "Require encryption", a switch in the first moments of a camera could fail
  because the old camera was still held open.

### Security

- **Someone with Manage Channels who cannot see a channel can no longer change it.** A member denied View Channel on a channel, or on the collection it is in, could still rename it, move it, read and rewrite its permissions or delete it with everything in it, by its number, and the answers told them which numbers were channels hidden from them. The server now answers them as if the channel did not exist, and changes nothing. Nor can they make a channel in a collection they cannot see, move one into it, or reorder a channel they cannot see. Undoing a deny that hides a channel from you takes the owner, an administrator or someone who can still see it; a permissions save of your own that hides the channel from you partway through still finishes. A collection's own permissions, edited by someone who can see the collection, still reach every channel inside it. Needs the new server.
- **A web app notification names only what you can still see.** When the web app (the iPhone and iPad Home Screen app above all) was closed, its notification said who had written and in which server from what the server noted when the message arrived. If you lost the channel in the meantime (a permission change, or being removed from the server), it still named it. The server now checks again when the notification is shown, as it already did for the Android app, and the same goes for a direct message from someone who has blocked you since. Needs the new server.
- **A channel let back inside a collection you cannot see no longer gives that collection away.** Its row in your channel list carried the collection's number and which modes it belongs to. It now carries neither. The channel is still listed at the top of your list, and shows and hides with the modes exactly as before. Needs the new server; no app update.

## 0.9.862 — 2026-11-13

One notification per conversation, a Discord window, the phone's rear cameras, letting someone control your phone's shared screen, and a sweep of the phone layout
### Added

- **Discord in a window of its own, in the Windows desktop app.** **Settings → Advanced → Show Discord in the server rail** (off by default) puts a Discord button in the server rail. It opens Discord's own website in a window of its own: you sign in on Discord's page and use your DMs and servers as yourself, and pressing the button again brings that window forward, at the size and place you left it. Púca's code never runs in that window, and Púca cannot read the page, your messages or your Discord sign-in. Your Púca server never sees any of it: the window talks to Discord directly. It is a separate program with no part of Púca in it, and its sign-in is kept in a separate store on this PC. Discord's own pages stay in the window, and the title bar names the site it is on. Links to other sites open in your browser, and only when you click them; a link that would start another program does nothing. Only Discord's own site can ever be granted anything, and only after a question: the microphone and camera through the window's own question, notifications through Púca's (OK allows them, and Windows then shows Discord's own). The one thing nobody is asked about is whether Discord's page may play sound by itself, which the window decides as a browser would. **Sign out of Discord and clear its data on this PC**, beside the switch and offered again when you turn it off, closes the window and deletes what Discord keeps in it on this PC (its sign-in, cookies, cache and settings; files you downloaded stay). Downloads go to your Downloads folder and nothing opens by itself. Calls work, with push to talk only while the window is focused. A screen share from that window keeps Windows' "sharing your screen" bar and its Stop sharing button, even with Púca's **Hide Windows' "sharing your screen" bar** on. `docs/DISCORD.md` explains how it is kept apart, with the code to check, and the risks that remain. Works in the full and the Lite app alike, and not in the web app or on phones. It needs this version of the desktop app (installer); nothing changes on the server.
- **Let someone in a call control your phone.** While you share your whole screen from the Android app, a person watching can press **Request control** on your stream, as with a computer; you are asked on the phone every time (with a notification if you are in another app), and nothing happens until you press **Allow control** and then **Allow** in Android's own **Let "Name" control this phone?**, which nothing in Púca's page can press for you. Once allowed, their click is a tap on your screen, a drag a swipe (played as they make it, so a list scrolls and flings), a right-click a long press and the wheel a scroll; their typing goes into the text box that is open, and their stream view gains **Back**, **Home** and **Recent apps** for your phone. It works over Android's accessibility service: the first time, Púca's prompt takes you to **Settings › Accessibility › Púca remote control** to switch it on (and, on Android 13 and later, says how to **Allow restricted settings** for an app installed from the download page); switch it off there to turn it off. Púca uses it only while you have allowed someone, and does not read your screen with it. While someone is in control, an orange frame and **"Name" is controlling this phone** with a **Stop** button sit over every app, and the share's notification has **Stop control**; either Stop, Púca's own **Stop control**, locking the phone, stopping the share or leaving the call ends it at once, and it never comes back by itself, not even when you share again. It needs Android 8 or newer, the share to be of the entire screen (choose **Entire screen**: a shared app is refused where Android lets Púca tell it apart, and switching away from it ends control), the full app (Púca Lite has none of it, in its APK too) and the new Android app (APK); the person controlling needs only this update. A pending request can now be cancelled from its button (that person can then be asked again after a short wait), and one nobody answers (a Púca Lite device, say) is dropped after a little under three minutes instead of waiting for ever. Nothing changes on the server.

### Changed

- **Hide Windows' "sharing your screen" bar now hides only Púca's own bar.** With it on (**Settings → Privacy & Safety**), Púca hid that bar while it was capturing, and also the same bar of any other app built on Microsoft Edge WebView2 that was sharing at the time, with that app's Stop sharing button. Now it hides only Púca's own bar, never another app's or the Discord window's, so their Stop sharing button stays. It needs this version of the desktop app (installer).
- **Share Screen explains itself where it cannot work.** On a phone's browser (Android or iPhone), on an iPad asking for desktop sites and in an Android app too old to share, the voice panel's **Share Screen** used to be missing with no reason given (or, on that iPad, there and failing). It is now dimmed, and pressing it says why: browsers on Android cannot share a screen with a web page, so it points you to the Púca app for Android; Safari on iPhone and iPad cannot either before iOS 27, and Púca does not offer iOS 27's new screen sharing yet, as it has not been tried with Púca. Arrives as an ordinary update.

### Fixed

- **Flip switches to the rear camera, and you can choose any camera.** In a call on a phone, Flip opened the front camera again every time, so all it seemed to do was flicker the picture. It now switches between the front camera and the main rear one, and the round button for it sits in the corner of your own picture, where a thumb finds it. Tap your picture, or use the new arrow beside the camera button, for a menu of every camera the device has by its name (on an iPhone, each rear lens: ultra wide, telephoto and the rest), with Full screen and Turn off camera. On a computer with two webcams Flip goes to the other one, and the same menu picks among them. Your own picture is mirrored only while the camera faces you, so a rear camera shows writing the right way round. The camera you switch to is the one your camera opens next time, and **Settings → Voice & Video → Camera** chooses it before a call (it lists the cameras once Púca has been allowed to use the camera; on a phone, once your camera has been on since Púca was opened). The other camera goes out on the same encrypted connection, in ordinary calls and SFU channels alike. Also fixed: in full screen, **Turn Off Camera** was squeezed into a small red circle with its words spilling out of it. Arrives as an ordinary update (the Android app takes it over the air); nothing changes on the server.
- **Stopping a screen share ends remote control of it.** Stopping your share from the voice panel's **Stop Sharing**, or the share ending by itself, used to leave the person controlling it in control: sharing again within a minute and a half gave them control of the new share without a new **Allow**. Now any way a share stops ends control at once, and a request still waiting is answered no. A second request also no longer takes over the prompt under your finger: **Allow control** waits a moment before it can be pressed for each new person asking. Needs the desktop update on the computer that shares (Púca's page there comes with the desktop app); the person controlling needs nothing new. On a phone this is part of control of a phone, which needs the new Android app (APK).
- **An iPhone no longer zooms in when you tap the message box.** On a phone the message box, the password field on the sign-in page and the recovery code box behind "Forgot your password?", the emoji search and a server's description in Server Settings used slightly smaller text than iOS accepts (14 to 15 px instead of 16), so tapping one zoomed the whole app in, and it did not zoom back out. They now use 16 px on a phone, and the empty message box's "Message #channel" stays on one line instead of showing half of a second one. Arrives as an ordinary update.
- **The list that comes up when you type @ or # on a phone is as wide as the message box area.** It used to be only as wide as the text box itself (about 160 px on a phone), so a longer name was cut off mid-letter and the list could be dragged sideways. It now spans the bottom of the screen, its rows are big enough for a finger, and a name too long for the row ends in "…". Arrives as an ordinary update.
- **A message's time stays in one piece beside a long name.** On a phone, a long username squeezed the time next to it into a column ("Today / at / 17:54"), and on a narrower phone pushed it off the edge of the screen. When the name and the time do not fit on one line, the time now goes under the name, whole. Arrives as an ordinary update.
- **The checklist button at the top of a channel no longer sits in a grey box.** It was the only button in the channel's header drawn as a plain grey square (the browser's default look, on every theme); it now looks like the pin button beside it. On phones and on the desktop. Arrives as an ordinary update.
- **In Settings, tapping a setting's name turns it on or off.** Most on/off settings (Compact Mode, notifications, high contrast and the rest) answered only a press on their small tick box, which on a phone sits alone under the description and is about a third of the size of a fingertip. A tap anywhere on the setting's row, its name or its description, now ticks or unticks it; the box itself works as before. The same applies to a click on the desktop. Arrives as an ordinary update.
- **The bar along the bottom of the phone app follows your theme.** It was always dark navy, Light theme included, and the name of the tab you were on was too faint to read comfortably on every theme (high contrast too). It now uses your theme's colours, like the channel list, and every tab's name meets the usual readability standard on all eight themes. Arrives as an ordinary update.
- **In a call, the LIVE badge on someone's camera is no longer hidden under the fullscreen button.** When a person was sharing their screen with their camera on, their camera's LIVE badge and its fullscreen button were drawn in the same corner, so on a phone (where the button is always shown) the button covered the badge. The badge now sits just left of the button. Arrives as an ordinary update.
- **The call bar at the bottom of a phone no longer piles its buttons on top of each other.** Where screen sharing is offered on a phone-sized screen (the Android app, a touchscreen laptop), the share's small arrow button joined the call bar's one row, which only has room for four buttons, so the "Encrypted" badge slid under the mute button and the channel's name disappeared. That arrow now waits behind the bar's "More voice controls" button, with Share itself. Arrives as an ordinary update.
- **A long link's card shows the address on two tidy lines.** The card under a link to a site without a preview repeats the address, and a long address ran past the edge of the card and was cut off mid-word, most visibly on a phone. It now wraps inside the card and ends in "…". Arrives as an ordinary update.
- **Tasks' "Create a list…" hint no longer touches the edges of a phone's screen.** With no lists yet, the sentence under the icon ran from one edge of the screen to the other; it now has a margin and is centred. Arrives as an ordinary update.
- **On a phone, Chat in the bottom bar takes you back from Tasks.** After opening Tasks from the bottom bar, pressing Chat did nothing: Tasks stayed on the screen until you closed it with its X. Chat now goes back to the channel or conversation you last had open (or, with none, to the Friends page). Arrives as an ordinary update.
- **Settings on a phone no longer shows an "ESC" key label beside its close button.** A phone has no Esc key; the X is the button. Arrives as an ordinary update.
- **In the Android app, Back closes what is open before it leaves the app.** Back used to send the app to the home screen from every menu, dialog, sheet, Settings, Server Settings, a profile and the picture viewer, leaving it open behind it. It now closes the one on top first, newest first (a question over Settings, then Settings), and leaves the app only when nothing is open. While a question that must be answered is up (a recovery code shown once, a vote on someone's clip), Back waits for the answer instead of closing what is behind it. On **Allow control of this phone?**, and on someone's offer to let you take control of their screen, Back answers no; it never allows. Pinned messages now close when you open Friends, Tasks, Devices or Notes, or go to another panel on a phone, so they are never left open, and holding Back, under another page. Needs an Android app installed after 0.9.836, which every current one is; arrives as an ordinary update.
- **A long press on a message in the Android app no longer selects a word under the menu.** The press opens the message menu, and it also highlighted the word under your finger, with selection handles and Android's own Copy bar under the menu. Messages, members and channels no longer start a text selection on an Android phone; the menu's Copy Text copies a message. iPhones are unchanged: they have no long-press menu, and selecting is how they copy. Arrives as an ordinary update.
- **The bottom bar steps aside while you type on a phone.** With the keyboard up the tab bar stayed on top of it, taking 60 px of the little room left; it now hides while the keyboard is up and comes back as soon as the keyboard goes, including when Back closes it. Arrives as an ordinary update.
- **Friends' Add Friend button fits on a phone's screen.** It was cut off at the right edge (and mostly hidden on a narrower phone); the Friends tabs now fit beside the close button, and the search box on the All and Pending tabs uses the whole width instead of a narrow box borrowed from the channel header. Arrives as an ordinary update.
- **A channel's name stays readable at the top of a phone and in the call bar.** In the call bar the "Encrypted" badge squeezed the channel's name to two letters, or to nothing on a narrower phone; the badge there is now a lock (closed when the call is encrypted, open when it is not, in the same colours), and a tap still explains it. The channel's header leaves the name more room with a shorter search box that says "Search", and the call view puts "2 people" under the name. Arrives as an ordinary update.
- **Watching a stream with the phone sideways, your cameras are no longer under the call bar.** With a camera on, the strip of cameras along the bottom was covered by the call bar floating over the picture. While the controls are shown the strip now rises above the bar, and it drops back when you tap them away. Arrives as an ordinary update.
- **Hints, timestamps and offline members are easier to read on the dark themes.** Their grey was below the usual readability standard on all seven dark themes (about 3.5:1); it now meets it (4.5:1) everywhere, and offline members are no longer drawn at half strength. Arrives as an ordinary update.
- **Small fixes.** In Settings, one click on a setting's words that were already highlighted now ticks it, instead of needing two; in a call viewed full screen on an iPhone the LIVE badge no longer sits on the exit button; and on a touch screen the checklist button no longer keeps a grey box after you tap it. Arrives as an ordinary update.
- **A conversation is one notification, not one per message.** In the Windows desktop app every message that arrived while you were in another window raised a Windows notification of its own, so a lively channel or DM filled the screen and the notification centre (Windows' own toasts carried nothing to tell them apart). Now each channel and each DM has one notification that keeps count, such as *#general · Lads: alice and 2 others: 5 new messages*. It pops up for the first message; while the conversation goes on, new messages change it where it is, without popping up again or making a sound (Púca's own message sound plays only when it pops up). After a quiet minute, or once you have been back in Púca and left again, the next message pops it up again. A DM pops up at most once a minute while it goes on, and so does an @mention of you in the channel you have open, even mid-conversation. Reading the conversation in Púca takes its notification out of the notification centre; clicking it while it is on screen opens that conversation. People joining a server are one notification per server too. Notifications still never say what a message says, and nothing shows while you are using Púca. **Settings → Notifications → Group notifications by conversation** is on by default; turning it off brings back one per message. The web app's notifications are grouped the same way, though how a browser draws a replaced notification is up to it. The desktop app, full and Lite, needs this version's installer; Android's notifications are unchanged (they already replace one another, one per server and one per DM).

### Security

- **Two of Púca's building blocks are updated to their patched releases.** The Rust libraries `tokio` (1.53.3) and `rustix` (1.1.6) had each been flagged for a function that can misbehave in a way Rust is meant to rule out (RUSTSEC-2026-0386 and RUSTSEC-2026-0486). Both functions exist only on Linux and other Unix systems, and Púca's own code calls neither, so this is a precaution. It comes with the server update and with the desktop app's installer.

## 0.9.861 — 2026-11-13

Newcomers can join voice channels, power off a PC from My Devices, pictures above the words, and Notes search on Android works again
### Added

- **Power off a PC from My Devices.** Each online Windows PC's card in **Devices** has **Power off**, which shuts it down straight away without opening its screen. It asks first, naming the PC, because it is forced: Windows closes every app there without asking it to save, the way `shutdown /s /f /t 0` does, so anything unsaved on it is lost, in every account signed in to it (**More → Shut down…** in a session is still the gentle one). It is for a PC set up for unattended access: it asks for that PC's passphrase first, as Control does, and works while the PC is locked or at its sign-in screen when it has lock-screen access. A PC without unattended access refuses it, because whoever let the connection in there agreed to a connection, not to losing their work. The card then says how it went: that the PC is powering off, or why not — it is offline, it runs a Púca too old to know the command (update Púca on it, or use Control and **More → Shut down…**), it is in another remote session, it is not set up for unattended access, the passphrase was not given or not accepted, or Windows refused. It is a full shutdown, not Fast Startup's hybrid one, so **Wake & connect** can start it again where Wake-on-LAN is set up. A friend's PC shared with you with control has it too, when that PC is set up for unattended access; a view-only or files-only share does not. The PC being powered off needs this version of the desktop app (installer), its lock-screen service included; the button itself arrives with the ordinary update, and nothing changes on the server.

### Fixed

- **Someone new to a server can join its voice channels.** When a person joined a server, the members' apps handed them the keys of its text channels but not of its voice channels, so every voice channel that had been used before they arrived refused them with "Channel encryption key unavailable — cannot join encrypted call" until somebody who had been in that channel joined it again. Voice channels now get the same treatment as text channels. And someone who joined while nobody else was online is handed their keys the next time a member who holds them opens that server (until now their messages in a quiet channel were refused until a member wrote there). It is the members already in the server whose apps hand the keys over, so it takes effect as their apps update; until then, a member who has been in the voice channel before joining it once lets everyone in.
- **A message sent just as a channel's key changed can always be read.** When one account changed a channel's key twice at the same moment (its desktop and its phone, or a message sent while the app was handing a newcomer their keys), the second change was silently dropped by the server and that device carried on with a key nobody else had: the message it sent could not be opened by anyone, and a voice call it joined was silent both ways until it rejoined. The server now refuses the second change and the device takes the key that was stored, each device makes one change at a time per channel, and a call notices a changed key even when its number has not moved. The server half comes with the server update, the rest with the app update.
- **A picture sent with words is drawn above them, not beside them.** A message with a picture and a few words put the picture to the right of the words, with the words sitting on its bottom edge (on a phone, the picture went under them). The picture now has its own line at the top of the message and the words follow it across the full width. The same goes for several pictures (in the order they were sent), a video, a spoilered picture (still covered until you press it) and a picture from another site. Files and audio stay where they were, after the words, and a message that is only pictures and files (spoilered or not) looks as it did. Pictures put on separate lines stay one above the other, and the words keep their line breaks, paragraph breaks and punctuation. It is how the app draws messages, so it applies to every message already sent too, in channels and in DMs; nothing changes in what is sent.
- **Púca Notes' search works on Android phones again, deleting included.** On a phone the search box was squeezed to a sliver between the Notes name and the buttons. Once it held a letter, the keyboard put each new letter at the start ("milk" went in as "klmi"), and Backspace deleted nothing, so the results stayed filtered until you pressed the X. While you search on a phone, the box now takes the top bar: the Notes name, Refresh and the grid/list switch step aside, and the menu and your account button stay. They come back when you clear the search. A tap anywhere on the search box opens it, the magnifier included, and the X keeps the keyboard up only if you were typing. Arrives as an ordinary update of the Púca Notes app and the Notes web page.
- **Lock and Shut down from a remote-control session now say why Windows refused.** When the computer you control could not lock or shut down, the message read only "the power action failed"; it now gives Windows' own reason. This comes with the desktop app update on the computer being controlled.

## 0.9.860 — 2026-11-08

Pin any key beside the virtual mouse in remote control, and press up to three from the Android notification
### Added

- **Pin any key to the remote-control screen, and press it from the notification.** In **My Devices**, **More → Pinned keys…** on a phone (**Keyboard → Pinned keys…** on a computer) puts a key or a shortcut on the screen as a button beside the virtual mouse: any letter or digit, F1 to F24, the arrows, Enter, Esc, Tab, Space, Backspace, Delete, Home, End, Page Up and Down, Insert, the number pad, Print Screen and the other system keys, held with any of Ctrl, Alt, Shift and Win, and Ctrl + Alt + Del (sent through the Púca service, as in the More menu). Hold a button to hold the key. Move them up and down, unpin them, drag the row by its grip; they stay pinned on that phone or browser for every computer. In the Android app, mark up to three **In the notification**: while you control a computer they are buttons on Púca's notification, so you can press them from any app without opening Púca. They need the phone unlocked (a press on the lock screen sends nothing while it stays locked; on Android 12 and later it asks you to unlock and then sends), they come off while control is paused, and they go away with the session. Media and volume keys cannot be pinned yet: Púca on the computer cannot press them. The notification buttons need the new Android app (APK); the rest arrives as an ordinary update.

## 0.9.859 — 2026-11-06

Fold the channel lists, see who is in a voice channel and which calls run in all your servers, a collection's deny now holds on the server, and Púca reopens with its window after an update
### Changed

- **A permission denied on a collection now applies to every channel inside it, on the server.** Until now only the sidebar looked at it: a member denied View Channel on a collection could still open each channel inside by number or from a mention, read what had been written there and decrypt it, write in it, join its voice room, and get its messages, typing and notifications live, and it counted in their unread bubble. They no longer can: the channel is not in their list, the same as when the denial is on the channel itself, and it answers "not found" everywhere. The rule is that a collection can only take away: a tick on a channel inside takes a cross back for that channel (and it is then drawn on its own, since the collection is not theirs to see), and a tick on a collection gives nothing inside it, so nobody gains access from this. Edit Channel says so on a collection's and on a channel's **Permissions** tab. **Deploy-time change:** members who reached channels through a collection their role was denied lose that access when this server goes live. What they already hold stays readable, and the key they hold does not change the moment the server goes live: it changes the next time a permission or role is saved in that server, or someone joins or leaves it, or you save the cross again. Until then they are still not sent the channel, its messages or its key, so there is nothing new for them to read. A call in a voice room under a collection they are denied ends for them when the server restarts into this version. A channel moved into or out of a collection now changes who sees it at once, like any permission change, and a collection cannot be put under one of its own channels. Ship the server before the apps for this change: a new app against a server that does not yet enforce it draws those channels at the top of the list. Older apps keep working: they are simply no longer sent these channels, and one still showing a channel it was sent earlier loses it on its next refresh.

### Added

- **Fold the Text Channels and Voice Channels lists, and each collection, as in Discord.** The headings and the collections' arrows are buttons (they work from the keyboard). A folded Text Channels keeps the channel you have open and every channel with unread messages, so nothing waiting for you is folded out of sight, and says how many it is holding back; a folded Voice Channels keeps the rooms with someone in them. The fold is yours, kept per server on this device, and changes nobody else's list.
- **Rest the mouse on a voice channel, or Tab to it, to see who is in it.** A card names everyone in the room and who is muted, deafened or sharing, or says **Nobody is here**. Enter or Space on a focused voice row joins it, as a click does. A touch screen has no hover, so a phone shows the people under the room as before.
- **Active in your servers.** Under the member list, the voice channels that have people in them in every server you belong to, not only the one you have open. Pressing a row takes you to that server without joining the call. It shows only servers you are in and channels you may see, folds with its arrow, and **Settings → Appearance → Active in Your Servers** turns it off. Works with the server you already run: no server update is needed.

### Fixed

- **Púca reopens with its window after an update.** If Windows had started Púca for you at sign-in, an update would install and Púca would be running again, but only in the tray with its window closed, so it looked as if the update had quit it and you had to open it by hand. The next update did the same, until you restarted Púca yourself. An update you start, with **Update** on the banner or with **Install updates automatically**, now brings Púca back with its window, in Púca and Púca Lite. Púca still starts in the tray when Windows starts it, and a computer that keeps itself up to date while nobody is connected still comes back in the tray. The installer of the new version does this, so the first update that installs it is the first to reopen with its window.


## 0.9.858 — 2026-11-05

A file sent as a spoiler stays hidden after a sad face like :[, and Save to Notes keeps the words before one
### Fixed

- **A file you send as a spoiler stays hidden after a sad face like `:[`.** A `[` left open in your words (`:[`, or `[1`) made the message list read everything from it up to the file as one link: the spoiler was gone, the file was drawn in the clear, and your words were eaten into its name. The `[` is words now and the file is under its spoiler, as the previews already showed it. A link's label takes no `[` in it, as in other chat apps, so `[a [b](https://example.org)` is the words `[a ` and a link, and `[[1](https://example.org)]` is a link in brackets. An `@mention`, a `#channel` or an address that stood between a stray `[` and a link was swallowed into the link's label, and now counts as what it is: the mention notifies and the address gets its card. A message the new reading would print a word of that 0.9.857 hid is read as 0.9.857 read it.
- **Save to Notes keeps the words before a sad face.** `hello :[ world` followed by a picture saved only `hello :` and named the picture ` world ![beach.png`; the same open `[` that opened a spoilered file now stops there. The words stay in the note and the picture keeps its own name.

## 0.9.857 — 2026-11-05

Spoilers open from the keyboard and stay hidden in previews, and a deleted channel ends its calls
### Fixed

- **Deleting a channel or a collection ends the calls in it on the server too.** Your own app leaves a call whose channel was deleted, but one that did not hear in time stayed in it: a build from before 0.9.855 looking at another server, a phone that had lost its connection mid-call, a session nobody was driving. The server went on counting it as in the deleted channel, and on a channel using the media server LiveKit went on carrying its microphone, for as long as that app stayed open, while it was answered "Not a member of this channel's server" every time it pinged. The server now takes everyone out of the room when the channel goes, as it does when a server is disbanded, and says why: "*Name* is no longer available, so you left its call". The same goes for the voice channels in a deleted collection and for a mode's main voice channel (the mode stays on, with no main channel). A card table in the room ends with it, as before. People taken out together are not told of each other leaving (they are told their call ended), so nobody still in the call hears a burst of leave sounds, or each name read out, first; the same holds when a server is disbanded. Needs the new server.
- **A spoiler can be opened from the keyboard, and a screen reader no longer reads out what is in it.** Tab to a spoiler and press Enter or Space to reveal it, and again to hide it. It has a ring while the keyboard is on it, on every theme and with High Contrast. A screen reader says "Spoiler, button" and nothing of the words until you open it, and you cannot Tab to a link or a player inside one that is shut. A voice hotkey on Space or Enter still takes that key first, as it does for every button, so a push-to-talk never opens one, and typing in the box is as before.
- **A spoiler's words show only in the message itself.** The line above a reply, the **Replying to** bar, **Pinned messages**, search results, a collection's feed and the toast for a direct message printed `||the words||` as they were typed, with a link, a file's name or a mention in it, and the toast the key of an attached file as well. They now say **Spoiler** (**Spoiler image** and so on for a file), whatever the spoiler holds, and opening it in the message changes none of them. Search no longer finds a message by what is inside a spoiler. Left as they were on purpose: **Quote** copies the message as it is, with the `||` around the spoiler, so your quote hides it too, but you can read it in the box until you send it. **Copy Text**, **Save to Notes** (Púca Notes has no spoilers) and **Edit** on your own message keep the words as written. Notifications from the system never carried what a message says.
- **On a Windows contrast theme, a hidden spoiler hides.** Those themes paint over the colour that made the words invisible, so a hidden spoiler printed them in the clear. It is now a solid bar in the theme's text colour, which stays a bar when the pointer is over it or the keyboard is on it, and it reads as ordinary text once opened.

## 0.9.856 — 2026-11-04

Spoilers stay hidden, a server going reaches everyone, and the Light theme is readable
### Fixed

- **Disbanding or leaving a server reaches everyone straight away.** When an owner disbanded a server, its other members stayed on it until their server list next refreshed, and everyone in a call on it, the owner included, stayed connected to a room that no longer existed. When you left a server, your other devices kept showing it. Now it goes at once, and says why: "*Name* was disbanded by its owner", or "You left *Name* on another device". A call on that server ends, a call on another server carries on, anything you were writing is kept in a notice, and you land on your home page. A device that was asleep at the time catches up when it wakes, without a "Not a member of this channel's server" message left on its screen.
- **The Light theme is readable where it was not.** Púca Notes' menus and bars, a calendar item's menu, snooze, the drawing window, dates and repeats, the nickname dialog, the card table's amount sheet and its notice, the encryption tooltip, the clip dialogs and the prompts for controlling a PC all put dark words on a near-black surface. Labels and what you type in the forms of **Server Settings**, **Edit Channel** and **Modes**, a link preview's words, and red, amber and green messages were pale on a pale surface. **Role Settings** and the safety number dialog stay dark, with their words readable. On the other themes a few small words and the main button in these places are a little clearer, because they were hard to read there too. The main button in Púca Notes' own page, as in **Trash**, no longer has a label the colour of its background.
- **A spoiler stays hidden, whatever the words before it say.** `my_file ||secret_word||` printed the spoiler, because the underscore in `my_file` paired up with the one inside the bars, and so did `a*b ||c*d||`, `a__b ||c__d||` and `~~a ||b~~c||`. A mark in your words no longer pairs up with one inside a spoiler. It stays hidden too when it holds a code block or a quote, which used to print, and straight after an address: `https://example.org/a||secret||` put the secret in the link and in the preview under the message. In a message where the `||` could pair up more than one way, such as `my_file ||a_b|| and ||c_d||`, everything between the first `||` and the last is hidden now, each stretch to be revealed on its own.
- **A picture or a file is no longer lost to an underscore in your words.** In a message with one `_` in the words before an attachment, about three times in four the `_` paired up with one inside the attachment's key: the picture was gone, and part of the key showed as text. The same went for a link with a `_` in its address or its label. A name after one is read whole as well, so `@alice_c` in such a message mentions alice_c, not alice.

## 0.9.855 — 2026-11-03

Server modes, and the desktop app asks before destructive actions again
### Added

- **Server modes: channels that only show when you need them.** A mode is a set of channels that are listed only while it is on, such as the town square and private rooms of a game of Blood on the Clocktower. Set one up under **Server Settings > Modes** (Manage Channels), then pick it from **Mode** under the server's name. A new **Switch Modes** permission decides who can do that, so someone can run a game without being able to delete channels. One mode is on at a time, and everyone online sees the change at once. **Turning a mode off disconnects everyone in its voice channels**, with a warning first; messages in its text channels are kept and come back with it. A mode can also have:
    - a **background** behind the chat, in its own colours. Each person's device darkens or lightens it only as far as messages need to stay readable on their theme, and softens the fine detail of a very busy picture, keeping its colours. It is stored unencrypted, like the server icon;
    - an **accent colour**, adjusted for each person's theme so button labels stay readable;
    - a **main voice channel**, with a quiet notice and a **Join** button when the mode starts, and **Call everyone to** it, to pull people out of the private rooms;
    - **Turn off when empty**, after 30 minutes with nobody in its voice channels.

  A mode tidies the list. It does not keep anyone out: anyone allowed to see a channel can still open it from a mention or a notification, and people on an older version see every channel. Use channel permissions to keep someone out. High Contrast hides the background and colour, and anyone can turn them off under **Settings > Server Backgrounds and Colours**. Needs the new server. (docs/SERVER_MODES.md)

### Changed

- **Reports say how your voice hotkeys are set up.** **Send diagnostics** and **Copy diagnostics** now include your voice input mode, the keys you bound as hotkeys, and what is being held right now, and the desktop app's log notes it when Púca had to work out for itself that you let go of a hotkey. A stuck push-to-talk can then be explained from the report. Nothing you type is ever recorded: the only keys named anywhere are the ones you bound.

### Fixed

- **A voice channel in a collection is listed once.** A voice channel under a collection also showed up in the collection's list with a # beside it. It is now only under **Voice Channels**, where a click joins it and you can see who is in it. It still belongs to its collection, so a mode that ticks the collection still shows and hides it. A collection holding only voice channels says so when you open it, instead of showing a blank page, and deleting a collection now names the channels that go with it and takes them off your list straight away. A muted collection you have open stays listed under **Hide Muted Channels** until you leave it, and choosing **Collection** after **Create Subchannel** makes a collection of its own, not one inside the other.
- **No parent (top level) works in Edit Channel.** Choosing it for a channel under a collection seemed to work, then the channel went back to the collection as soon as the list refreshed, and nobody else saw it move. It now leaves the collection for everyone, and a mode that ticks that collection no longer hides it.
- **Dragging a voice channel keeps the list in order.** Dragging a voice channel onto another in the same collection could throw both of them above every other voice channel, and dragging one onto a channel outside its collection did nothing. **Voice Channels** now has one order, and a drag changes only where that channel sits. It stays in its collection.
- **Everyone sees a deleted channel go, and a dragged one move.** When someone deleted a channel or a collection, or dragged a channel to a new place, nobody else's list changed until it next happened to refresh. A deleted channel stayed listed and did nothing when pressed, and someone reading it kept typing into it. Everyone's list now changes straight away. If you were reading that channel, on that collection's page or in a call in one of its voice channels, you are taken off it. Needs the new server.
- **What you were writing does not follow you to another channel when its channel goes away.** If the channel you were writing in was deleted or you lost access to it, Púca moved you to another channel with your words still in the box and the focus still on it, and said nothing. One Enter posted them there, where everyone could read them. Losing the server left them waiting for the next conversation you opened. The box is now empty, and a notice that stays until you dismiss it has your words, says where you wrote them, and says if attachments you had added were dropped with them. Clicking another channel or server yourself still keeps what you wrote.
- **Being kicked or banned from a server no longer hangs up a call on another one.** If you were in a call on one server while looking at another, and were removed from the one you were looking at, your call ended too, with no message, and the people in it saw you leave. Now only a call on the server you were removed from ends.
- **A call that ends because its channel went away says so, and closes the stream you were watching.** If a voice channel was deleted or you lost access to it, your call ended with no message. If you were watching a share when that happened, or when you were kicked, you were left on a stopped picture with **Watch Streams** still showing, and on a phone it covered the voice bar. You now go back to the chat, and a message names the channel that went away. A kick closes the stream too, and takes you to **Friends** with no message, as it did. Being moved to another voice channel while watching no longer leaves you on an empty stage: you get the new call's tiles.
- **Entering a server opens a channel you can see in the list.** If a collection was closed to you but a channel inside it was not, entering the server could open that channel, with no row in the list to come back to. You now land on a channel that is listed, and the same goes for where you land when the open channel is deleted. A server with nothing else still opens, and a mention or a notification still opens such a channel.
- **Losing a server while one of its collections is open no longer keeps Púca busy.** If you were kicked from the server, it was disbanded or you left your last one with a collection's page open, Púca went on redrawing that page in the background until you opened something else, using your processor and battery for nothing.
- **A collection holding a channel you cannot see is no longer deleted out from under you.** Deleting a collection deletes everything in it for good, and that took channels hidden from the person deleting it, who was never told they were there. If you have Manage Channels but cannot see one of the channels in it, you are now told so, nothing is deleted, and someone who can see every channel has to do it. Server owners and administrators are not affected. Deleting a collection also now does what deleting the channel itself does for what is inside it: if it holds the server's clips channel, clips turn off, and a card table in one of its voice channels ends. Needs the new server.
- **Creating a channel works after you cancel Create Subchannel.** Cancelling it left that collection chosen. On the same server the next **+** started inside the collection, and on another server, or once that collection was gone, every create failed saying you might not have permission. **+** now always starts at the top level.
- **A text channel you create while a collection's page is open opens.** You stayed on the collection's page, with the new channel only in the list. It now opens, as it does from anywhere else, and the messages you were reading no longer stay on screen under the new channel's name.
- **Words typed while a server's channels are still loading are no longer lost.** Pressing Enter before a channel had opened emptied the box and sent nothing. The words now stay in the box, with a note saying so, and go when you press Enter in the channel that opens. A file can be added once the channel is open.
- **A channel under a collection inside another collection has its row back.** It had no row at all, so nobody could mute, edit or delete it, and **Modes** could not tick it. It is now listed at the top level and in **Modes**. **Nest Under** and **Parent Collection** no longer offer a collection that is inside another, since nothing would show what you put in it.
- **A channel's topic can be removed.** Emptying **Channel Topic** in **Edit Channel** seemed to work, then the old topic came back, and nobody else ever saw it go.
- **An open collection's page follows a rename.** Renaming a collection left its old name and topic at the top of the page until you pressed its row again, which looked as if half the save had failed.
- **You can see the switches in Server Settings.** On **Overview**, **Private Server**, **Require encryption for calls**, **Allow clips** and **Allow games in voice calls** were a white dot with no track, so you could not tell on from off. They now have a track and a label beside them, on every theme with or without High Contrast, and you can reach and press them from the keyboard, which you could not before. The AFK, SFU and Checklist boxes in **Edit Channel** are no longer in small capitals.
- **The desktop app asks before destructive actions again, and shows its error messages again.** Since 0.8.134, in the desktop app only, every question such as **Disband Server**, deleting a channel, **Kick**, **Ban**, **Delete forever** in Notes or signing out with unsent edits went ahead as if you had answered yes, without asking, and error messages that should have popped up showed nothing. The web app and Android were not affected. In the desktop app these questions now appear inside Púca's window, so push-to-talk, mute keys and someone controlling this PC all keep working while one is open. Error messages there are a notice that does not take the focus and stays until you dismiss it, as are messages that can arrive while you are doing something else, on every platform: the server refusing something, a message that still could not be sent after ten seconds, an attachment that failed to upload. **Message pinned** no longer needs answering anywhere: it shows briefly and goes.
- **A message that could not be sent comes back to the box you wrote it in**, with its attachments and the reply it was part of. If you have moved to another conversation by then, the notice carries your words instead, so they cannot go to the wrong people. That notice goes when you sign out or your session ends, so it never waits for whoever signs in next.
- **Removing a player from a card table removes the person you were asked about.** If they had left and someone else had taken that seat before you answered, the new player stays seated and you are told.
- **Save As keeps the whole name of a received file**, including a long name outside English and a name starting with a dot such as `.env`. In **Ask where to save files** it could suggest a name cut short with its extension gone.
- **Push-to-mute can be cleared inside an anti-cheat protected game.** With a game in front that Púca cannot inspect, a mute key that only the 20 ms check could see stayed muted until you left the game. A press and release there now clears it.
- **Being moved between voice channels no longer drops you from voice.** On a channel using the media server, a move could reach you after the media server had already ended your call. The move was then ignored, and you were left out of voice.
- **Right-click menus and calendar import are readable on the Light theme.** Right-click menus, the server icon's among them, put dark text on their dark background. So did calendar import and the question about pasted lines in Tasks and Notes, and in Púca Notes the keyboard shortcuts, the labels dialog and **Send to Púca**.
- **A spoiler hides the code, links, mentions and file names in it until you reveal it.** Inline code, a link, a mention or a channel, and the name on a spoilered file, showed through the spoiler in their own colours, and a press on a link opened it. A link also got a preview under the message, printing the whole address, however hidden the spoiler was, and a picture from another site showed **Show image from** that site, where one press both revealed the spoiler and asked the site for the picture. They are now hidden like the words around them, a link in a spoiler has no preview, and the first press only reveals. Once revealed, a press on a link, a file or a picture opens or saves it and leaves the spoiler revealed.
- **Links in messages open the right address, and so does the preview under them.** Some addresses opened the wrong page or were no link at all: one ending in a bracket, such as a Wikipedia page, one after words with an underscore, one straight after a colon, one typed with a capital H, as a phone's keyboard does, and one in `< >` or quotes. If reading an address this way could print a spoiler in the same message, that message reads as it did, and the spoiler stays hidden.
- **A push-to-talk or push-to-mute key on Space or Enter no longer presses buttons.** Every press also clicked whatever had the focus: **Mute** after you had clicked it, a checkbox, a note, a calendar day. It now only does its job, except in a text box, where the key still types as it did.
- **Push-to-talk and push-to-mute no longer stick when a setting changes while you hold the key.** Turning on **Use Mute and Deafen from other apps**, or pressing **Reset** on a keybind, while holding your push-to-talk or push-to-mute key could lose the moment you let go, if you let go right away. You then stayed muted, or stayed live, until your next press. Removing or resetting the keybind you were holding could be worse: nothing could end it until you left the call or changed input mode. Púca now keeps hold of a key through the change, and lets go at once if the key no longer does anything.
- **Choosing a new key for a keybind no longer presses it.** In a call, picking a new key for **Toggle Mute** could unmute you, and the same went for Toggle Deafen or a moment of push-to-talk, because the keypress that chose the key also counted as using it. Only your next press does anything now.
- **Push-to-mute keeps you muted when a program running as administrator comes to the front.** Windows hides every key from Púca while such a program is in front, which read as letting go of the key and opened your microphone while you were still holding it. You now stay muted until Púca can see the key again, within a second of leaving that program. Push-to-talk still closes straight away.
- **Púca for Steam Deck: sharing your screen shows your game, not black.** A share started from the plugin showed viewers only black, with a game in front, a non-Steam game or Steam's own menus. The Deck's screen capture let through the first frame and dropped every one after it, so no picture ever reached the call. It now sends the game at 30 frames a second, and pauses for menus, the keyboard and notifications as before. One Steam setting still stops it: with **Game Recording** set to **Record in Background**, Steam's own recorder takes the screen while a game runs, and Púca gets no picture. The plugin now tells you so instead of sending black, and asks you to turn that setting off. This is Púca for Steam Deck 0.4.2, which comes separately from Púca: the panel offers it as an update once it is out. (docs/STEAM_DECK.md)

## 0.9.854 — 2026-10-29

Share your phone's screen from the Android app
### Added

- **Share your phone's screen from the Android app.** In a call, **Share Screen** is now in the voice panel on Android too (tap the arrow at the panel's edge for the full controls). Android asks first in its own dialog, where you choose the entire screen or, on Android 14 and later, one app. The share then works like one from a computer: everyone in the call can watch it, in mesh and SFU channels alike, and it is encrypted end to end with the call's own keys. It keeps going while you use other apps. A notification says your screen is being shared and has a **Stop sharing** button, and **Stop Sharing** in the app works as before. The picture is at most 1080p and 30 fps whatever the dialog asks, and the phone's sound is not shared. Needs the new Android app (a new APK), in Púca Lite too; an older app keeps the button hidden.

## 0.9.853 — 2026-10-28

The log says why a stream you were watching closed
### Changed

- **When a stream you were watching closes, the log says why.** Nothing in `puca.log` or in **Send diagnostics** said when a stream you were watching stopped playing, or why, so "the stream I was watching closed" could not be told apart from a click of your own. Now each one leaves a line with the sharer's number and the reason: you closed it, **Back to Chat**, you stopped watching every stream, the person stopped sharing, left the call or lost their connection, or you left the call. Stopping your own share leaves a line too, saying how many other streams you are still watching, which stopping your own share has left alone since 0.9.840. As before, people are logged by their number, never by name. Comes with the in-app update on Android and the web app, and with the next desktop update, in Púca Lite too.

## 0.9.852 — 2026-10-27

Streams no longer start playing by themselves unless you turn that on; Púca for Steam Deck updates to the newest version
### Changed

- **Streams no longer start playing by themselves unless you ask.** **Open streams automatically** in **Settings → Voice & Video** is now **Off** by default, for every stream: a share from a stream-only account (an automated account a server owner has set up to stream into calls) now waits for your **Watch stream** click like anyone else's, where it used to start by itself. Púca cannot tell the old default, **From stream-only accounts**, apart from a choice you made, so this update switches it to **Off**, once, on every device that has it; **All streams** and **Off** stay as they are, and whatever you choose after the update is kept. To have streams start by themselves again, choose **From stream-only accounts** or **All streams** in **Settings → Voice & Video → Open streams automatically**, on each device you want it on. Comes with the in-app update on Android and the web app, and with the next desktop update.

### Fixed

- **Púca for Steam Deck: Update installs the newest version, even when the panel offered an older one.** A Deck that slept through a release kept offering the version it had seen last, and **Update** then said "the download site no longer offers that version" and installed nothing. Now **Update** installs the newest version your server's download site has when you press it, as long as it is newer than the one you have, and the panel shows the version it installs; if there is nothing newer after all, the panel says the plugin is up to date. The plugin also looks for a new version when you open its panel (if it last looked more than ten minutes before) and soon after the Deck wakes from sleep, not only every six hours, which on a Deck that sleeps could mean days. Only versions signed with your server's release key are installed, as before. This is Púca for Steam Deck 0.4.1, which comes separately from Púca: the panel offers it as an update once it is out, and the earlier versions install it from their own **Update**. If yours says the version is no longer offered, choose **Settings → Reload Púca** in its panel, wait half a minute and choose **Update** again. (docs/STEAM_DECK.md)

## 0.9.851 — 2026-10-26

Remote control: the pointer moves over a still screen, a lid closed mid-session no longer freezes the picture, and only the screens you shared are ever shown; a PC you control keeps itself up to date
### Security

- **Remote control no longer shows a screen the person at the computer did not share.** When someone at a laptop chose one screen in **Screen to share**, and that screen was the laptop's own with its lid closed, Púca moved the picture to the first other screen that was on, which could be a monitor they had chosen not to share. Now the picture moves to another screen only when they shared **All displays**, or when nobody was asked (unattended access); otherwise the session ends, and the computer you connect from says that the shared screen went dark and that you can connect again with the lid open, or have another screen shared. That includes a laptop with no other screen, where nobody is asked to pick one: with someone there to allow the session, closing its lid now ends it; with unattended access the picture still moves to its virtual screen. The same goes for **Disable other displays** while one screen other than the main one is shared: it keeps the main display, which nobody shared, so the session ends there too. And on any PC, laptop or not, a session that shares one screen now ends when that screen is turned off, unplugged or renumbered away during it, saying "the shared screen changed or was turned off", instead of showing whatever screen took its place; a monitor that drops off the PC when it goes to sleep ends such a session too. With the next desktop update on the computer you control.

### Added

- **A computer set up for remote control keeps Púca up to date by itself, while nobody is connected to it.** A computer you reach with nobody at it (unattended access, or access to its lock screen, in **Devices → This device**) had nobody to click the update banner, so it could stay on an old version for days, and every session to it was the older, laggier kind. Now, when a new version is out, it installs it and restarts, but only when nothing is going on: nobody connected to it, no call in Púca there, no file being sent to or from it directly (being offered or prepared included), none of those in the last 2 minutes, nobody at its keyboard or mouse for 10 minutes, and nothing shown full screen there: a film, a game played on a controller and a presentation all keep it waiting, though nobody touches the keyboard. It also waits while a file uploads from Púca there, and while a message is written there and not sent, which a restart would lose. And it waits 2 minutes after it comes online or wakes up, so someone who woke it to connect gets there first, and a session that starts while the update downloads stops the download and keeps the computer as it is. Nothing appears on its screen while it installs, and Púca comes back in the tray, not as a window in front of whatever that computer is showing. And it waits until it has been behind for a day and the version it installs has been out for 2 hours: someone who updates by hand meets a release with a problem first, and a burst of releases a few hours apart does not keep such a computer on an old one, which ends up about a day and two hours behind at most. What it is waiting for is written in its `puca.log`. It does not update the sign-in-screen service, because Windows asks permission for that and nobody may be there to give it: that keeps its own banner on the computer, as before. On by default on such a computer; turn it off with **Keep Púca up to date on this computer while nobody is connected** in **Devices → This device** on it. Nothing changes on any other computer, or in Púca Lite. With the next desktop update, which such a computer has to be given once: install it there, or turn on **Install updates automatically** there and restart Púca.
- **When the computer you control runs an older Púca, the picture says so.** With a Púca from before 0.9.847 on the other computer, the pointer is drawn into the picture over there, a round trip behind your hand, and over a screen that is not changing it does not move at all, with nothing saying why. Now one line at the top of the picture says "Study PC runs an older Púca: the pointer is drawn there and can lag. Update Púca on Study PC." (with that computer's name), on a computer and on a phone. It appears only once that computer has shown it: it took the pointer and, for 3 seconds after it could have, never said what shape it is. A computer that has answered a delay measurement is never called older, and one that has not answered is not called older for that alone (a busy connection can lose those answers too). It never names a version, because the other computer does not say which it runs. **Dismiss** puts it away for that computer until Púca restarts. Comes with the in-app update on Android and the web app, and with the next desktop update.

### Changed

- **Remote-control sessions you end on purpose are in the log too.** The remote-control lines in `puca.log` and in **Send diagnostics** were written only for a session that failed, so **Disconnect**, connecting again while a session was open, the other computer ending it and signing out left nothing, and a timeline of a problem had to be guessed. Each of those now leaves a line as well, marked "by choice", and every ending says how long the session had been up; as before, no device names or ids. The other computer running an older Púca gets a line there too. Comes with the in-app update on Android and the web app, and with the next desktop update.
- **The remote-control helper's log says when each line was written, and why a stream ended.** Every line of `agent.log` now starts with its date and time (UTC, to the millisecond), the lines Púca itself adds to it included, so it can be lined up with the controlling computer's own log; before, only the line that marks the helper starting had one. A stream that ends because the app stopped it, because the viewer closed the connection, or because the app closed its connection to the helper now says so, with how long it ran and how many frames it sent; those ends used to leave no line at all. With the next desktop update.

### Fixed

- **When the computer you control draws its own pointer, the pointer now moves over a still screen.** It draws it in Game mode, while control is paused, from a phone in touch mode, with **Draw the pointer here** turned off, and whenever that computer runs a Púca too old to send its pointer's shape. In all those cases the pointer in the picture stayed where it was for as long as nothing else on the screen changed, however much you moved the mouse, and jumped when something did; clicks still landed, so it looked as if the mouse had stopped working. Now the pointer moves as you move it, over a still screen too, on one screen or on All Displays. A pointer that is not moving costs nothing, and a moving one at most one frame of the stream's frame rate. With the next desktop update on the computer you control.
- **Closing a laptop's lid during a session no longer freezes the picture.** Púca handled a closed lid only when a session started. When the lid was shut during a session on the laptop's own screen, the screen behind it went dark and the picture froze for the rest of the session. What happens now depends on what was shared. With every screen shared (**All displays**), or on your own laptop with unattended access, the picture moves, as it does at the start of a session: to the laptop's virtual screen within a few seconds (with **Allow remote control with the lid closed** turned on), or to a monitor plugged into it, and back to the laptop's own screen when the lid opens, even after the picture had to reconnect; with no virtual screen and no other monitor to move to, the session ends saying the laptop's screen is off and its lid may be closed. With one screen shared, the picture never moves to another, so the session ends saying the shared screen went dark (see Security). The computer or phone you control it from is told each time the picture moves, so its list of screens marks the one the picture is on, and told again if the connection dropped meanwhile. With the next desktop update on the laptop.
- **Púca's window no longer pops up when Windows starts Púca at sign-in and it is already running.** The start at sign-in is meant to go to the tray; reaching a Púca that was already running, it brought that one's window up instead, in front of whatever you were doing. Opening Púca from its shortcut still brings the window up, as does an invite link. With the next desktop update.
- **Send diagnostics no longer names the computer you controlled.** When a remote-control session ended because that computer's screen was off, the line it left in `puca.log` and in **Send diagnostics** was the sentence shown on screen, with the computer's name in it, although those lines name no device. They now give the reason's code instead (`no-screen:lid`, for example); the screen still names the computer. Comes with the in-app update on Android and the web app, and with the next desktop update.

## 0.9.850 — 2026-10-26

Each stream keeps its own volume, in 1% steps and on touch screens; a share that keeps losing frames says so; a smaller copy on a lossy connection
### Changed

- **Stream Volume moves 1% at a time, shows its level, and follows loudness.** In the menu you get by right-clicking a stream, **Stream Volume** used to jump 5% at a time and showed no number, and everything from silence to fairly quiet was squeezed into the bottom tenth of the slider. It now moves 1% at a time and shows the level beside it as you move it; with the slider selected, the arrow keys move it 1%, Page Up and Page Down 10%, and Home and End to either end. The slider now follows loudness, so quiet levels are as easy to set as loud ones. A level you had already set plays exactly as loud as before; only the number it shows changes (30% now shows as 55%). Comes with the in-app update on Android and the web app, and with the next desktop update.
- **Set a stream's volume on a phone or tablet.** A stream's volume lived only in the menu you get by right-clicking it, which is hard to reach on a phone or tablet. On a touch screen each stream now has a speaker button that opens its own **Stream Volume** and **Mute** (it takes the place of the one-tap **Mute stream** there). With a mouse nothing changes; from the keyboard, Tab to a stream's buttons and press Enter on its **Stream volume** button. Comes with the in-app update on Android and the web app, and with the next desktop update.
- **Every stream keeps its own volume, and someone new starts at the last level you set.** Watching several streams at once, each has its own **Stream Volume**, and moving one never moves another. The level you set for someone is kept on this device for that person and used every time you watch them again. Someone you had never set used to start at 100%; now they start at the last level you set on anyone (100% before you have set any), and keep that level as their own. Comes with the in-app update on Android and the web app, and with the next desktop update.
- **The desktop app's log says much more about a stream that stutters.** For each stream you watch, the minute line in `puca.log` now also has what came with a freeze — packet repair and keyframe requests, keyframes, the rate the stream arrives at and the network jitter — and, in SFU mode, which size your Púca asked for and whether that was a step down. The 5-second samples now run while you watch a stream, not only while you share one, with the stream you watch first so a call full of cameras cannot crowd it out of the line. And these are written as they happen: a stream from someone that will not decrypt (with the reason), the server pausing a stream for your connection, the call reconnecting and how long that took, the size a watched stream arrives at, the step to a smaller copy and back, and your own share losing frames, with what the encoder made of them. Nothing personal is added: people are logged by their number, as before. With the next desktop update.

### Fixed

- **The small player over the chat plays each stream at the volume you set, a boost included, and on an iPhone or iPad too.** Watched from a text channel, a DM or the voice view (the small player, or the strip under the header on a phone), a stream boosted above 100% played at 100% at most, and on an iPhone or iPad neither its volume nor **Output Volume** applied there at all. Now each stream plays at its own level times **Output Volume**, boosts included, exactly as in the stream view; **Stream Attenuation** still lowers streams only in the stream view, as before. On Android a stream may now keep sounding while the app is in the background, as a call's voices do. In a browser that cannot run Web Audio it plays as before, and so it does in Firefox and Safari while an **Output Device** other than the default is chosen in Settings (those browsers can send a page's sound to a chosen device only the old way), so there it plays at 100% at most. Comes with the in-app update on Android and the web app, and with the next desktop update.
- **A stream's right-click menu opens in fullscreen too.** With a stream in fullscreen, right-clicking it opened its menu behind the fullscreen picture, out of sight and out of reach, so **Stream Volume**, **Exit fullscreen** and the rest could not be used there. The menu, and the new volume panel on a touch screen, now open over the stream, and close when it leaves fullscreen. Comes with the in-app update on Android and the web app, and with the next desktop update.
- **A screen share that keeps losing frames now says so, and offers the fix.** Púca offered to lower a running share only when the browser said the encoder was short of CPU. A share can stutter for everyone watching without that: set to 60 frames a second, it can get between 30 and 49 from the screen, unevenly, and send fewer still, with nothing reported as limited, and nobody told the person sharing. Now, when for about half a minute a share keeps sending under about 70% of the frames it captures, the voice panel says what is happening in numbers ("getting only about 30 of the 60 frames a second you chose, and sending fewer still") and asks whether to **Lower it** to 30 fps, which sends about as many frames as the share was managing, more evenly (and in SFU mode, with less data for everyone watching); at 30 already, it offers a smaller picture. That step is for the share that is running only: your next share starts at your own settings, and **Stream quality** shows what the running one is really at. Fewer frames on their own are not counted, however unevenly they come: a film at 24 or a game capped at 30 under a 60 fps setting, scrolling a document, a video, or a screen where little changes (someone typing) loses none, because every frame captured is sent. Any later offer for that share steps down from what it is running at. As before, it asks once, and once more only after you have taken a step. Comes with the web app update and the next desktop update.
- **Watching a stream on a connection that keeps losing packets: Púca asks for a smaller copy.** In a channel that uses SFU mode, a share sent at several sizes gave a viewer a smaller copy only when their connection's bandwidth ran short, so a connection that had the bandwidth but kept losing packets (busy Wi-Fi, say) stayed on the full picture, and froze. Now, when a stream you watch keeps losing more than about 1% of its packets, or freezes twice in a minute while it is losing them (half a percent or more) or has to ask for a fresh picture, your Púca asks for the next smaller size (the middle one, from a share at three sizes) and goes back to the full picture once it has gone about a minute without losing them. If it has to step down again soon after, it waits twice as long before trying again, up to eight minutes, so the picture does not keep switching. Other freezes change nothing: one with no real loss behind it comes from the sharer's side or from a picture that simply stopped changing (slides, code), where a smaller copy would freeze too. Nor does anything change for a share sent at one size, or one you are controlling. Comes with the in-app update on Android and the web app, and with the next desktop update.
- **Pressing Share while the Share dialog is already open no longer leaves a share half-started.** The dialog covers the Share button, but a key can still press it. That used to start a second capture on the open dialog and then close the dialog while the first share was still held, with its picture and the tray's "sharing" badge, so Share did nothing afterwards until you reloaded. Share and the arrow beside it now do nothing while the dialog is open.

## 0.9.849 — 2026-10-24

Notifications for the web app and iPhone; calls encrypted in Safari and Firefox; one-tap iPhone install
### Security

- **Calls in Firefox and Safari are now end-to-end encrypted, iPhone and iPad included.** In a channel that is not in SFU mode, Púca encrypted a call's sound and video frame by frame only in Chrome, Edge, Brave and the Windows and Android apps. In Firefox and Safari, "Require encryption for calls" — on unless you turned it off — therefore kept your microphone, camera and screen share out of the call and played nobody's voice, so from an iPhone you could not take part in such a call at all. Firefox 117 and later and Safari 15.4 and later now encrypt these calls too, through the browser's standard WebRTC Encoded Transform, and one call can mix them with Chrome and the apps. An older browser that cannot is still told so before it joins, and the setting still keeps its media out. Until now "Require encryption for calls" had to be off for such a call to work in Firefox or Safari at all, so where it is off in those two browsers it is switched back on, once, and a notice at the top of the app says so and where to change it: **Settings → Privacy & Safety**. If you turn it off again, it stays off. Chrome, Edge and the apps keep whatever you chose. The voice panel calls a call encrypted in those browsers only once Púca has seen its sound and video actually being sealed and opened, and with the setting on, your microphone, camera and screen share go out there only once their encryption has been seen working (until then the others get silence and a black picture). If Púca cannot confirm the encryption on a call — a browser that lets frames past it, say — it says "End-to-end encryption could not be confirmed on this call" and, with the setting on, holds that call's media back; it tries again shortly and on your next call, and never suggests turning the setting off for that. Comes with the web app update. Server operators: the web app now runs this in a small worker loaded from its own origin, which the Content-Security-Policy that `deploy/ops/add-webapp-csp.py` writes already allows (`worker-src 'self' blob:`); a policy without it leaves those browsers unable to encrypt, and the app says so.
- **Nothing more goes over a call connection that was swapped on the way.** In a channel that is not in SFU mode, each side checks that the connection it is on is the one the other person's app set up. When that check failed and "Require encryption for calls" was off, the call went on over the swapped connection without end-to-end encryption — so whoever had put themselves in the middle could hear and see it. Now, whatever the setting, nothing is sent to that person over it and nothing that comes over it plays, and the voice panel says why. Comes with the in-app update on Android and the web app, and with the next desktop update.

### Added

- **Notifications while Púca is closed, in the web app — including Púca on your iPhone or iPad's Home Screen.** Until now the web app heard nothing once it was closed; only the Windows and Android apps could notify. **Settings → Notifications → Notifications while Púca is closed** now turns on standard Web Push for that device: iPhone and iPad (iOS 16.4 or newer, in the Home Screen app — a Safari tab says so instead), Android Chrome, and Chrome, Edge and Firefox on a computer. A notification names who wrote ("alice sent you a message"), never the message, and tapping it opens that conversation; your mutes and blocks on that device apply, and **Send a test** checks it. Your browser's push service (Apple, Google, Mozilla or Microsoft) is sent only a constant wake and learns that something arrived and when, never who or what (docs/PRIVACY.md, docs/SECURITY_MODEL.md). It is each account's own choice on a browser, so the next person to sign in on a shared one starts with it off; signing out turns it off, and it stops when a sign-in lapses. The desktop and Android apps keep their own notifications and do not show the setting. **Server operators:** it needs a VAPID key — run `puca generate-vapid-key` once and set `VAPID_PRIVATE_KEY` (and `VAPID_SUBJECT`, a mailto: or https: contact, unless `APP_URL` is https), as `.env.example` describes; without one, the setting says the server has not set it up. Behind a CDN, also serve the worker, `/sw.js`, with `Cache-Control: no-cache`: add `@pushSw path /sw.js` and `header @pushSw Cache-Control "no-cache"` beside Notes' two lines in the web app's Caddy block (`deploy/webapp/README.md`, step 3), reload Caddy and purge that one URL from the CDN cache; `check-versions.sh` fails on `push-sw-cache` until it is. This release adds a database table and its columns (migrations 074 and 075).
- **Install Púca with one click from the download page.** On an **iPhone or iPad** the download page now has an **Install with one tap** button above the Share steps: it hands the phone a small profile whose only content is one Home Screen icon named Púca that opens your server full screen (no certificates, no restrictions, no other settings; the page says so, and what "Not Verified" means for an unsigned profile). The Share steps stay as the recommended route: Apple does not document notifications for this one, and we have not been able to try it on a real iPhone. In **Chrome, Edge and other Chromium browsers**, **Install Púca as an app** opens Púca with a small **Install Púca** banner whose button is the browser's own install prompt; it never shows in the Windows or Android app, in an already-installed window, or on an iPhone, and a dismissal sticks. Server note: the profile is served by the backend (`GET /api/ios-web-clip`, rendered at ship time from the web app's address), so the backend must be shipped to every host before the next download-page ship; `dual-ship.sh` proves each host serves it before it uploads anything, and `check-versions.sh` checks it afterwards. No change to the web server's configuration is needed.

### Fixed

- **Watching a stream on a phone held sideways now shows the stream.** Turned sideways, the chat's header, message box, voice bar and bottom bar took the whole height of the screen and the stream got a sliver, on iPhone and Android alike. Now the stream fills the screen. Tap it to show or hide its buttons and the call's (mute, deafen, hang up), which also hide by themselves after a few seconds (not while you are using them, and a key brings them back); **Chat** goes back to the chat, where the stream now sits beside the messages instead of above them. While you control a computer from the phone, the buttons stay above and below its screen instead of over it. The chat itself, sideways, keeps about half the screen for messages: the header, message box, voice bar and bottom bar are slimmer. What counts is the phone turning, not the window's shape, so typing upright with the keyboard open changes nothing. Upright, nothing changes. Comes with the web app update.
- **Fullscreen works on an iPhone.** Safari on an iPhone cannot make part of a page fullscreen, so the Fullscreen button on a stream or a camera did nothing there. It now hands the video to the iPhone's own player, which covers Safari's toolbars too, and the stream's sound carries on at the volume set in Púca; where even that is not possible the stream fills the app instead, with **Exit fullscreen** in the same place. Nothing changes in the desktop app, on Android or on an iPad. Comes with the web app update.
- **The 13-inch iPad's Home Screen app no longer puts the composer under the home indicator.** Upright it uses the computer layout, which leaves no room for the indicator. On a phone, **Watch Streams** in the channel header shrinks to the live dot and a count, so the channel's name stays readable. Comes with the web app update.
- **A screen share that is stopped, or loses its picture, while it is still starting no longer goes live as an empty tile.** Going live takes a moment after the picker closes: the server has to answer, and the desktop app can wait up to five seconds for a window's first frame. If the shared window closed in that moment, the share went live anyway with nothing to show, and everyone saw an empty tile until you pressed Stop. So did a share that Púca for Steam Deck was told to stop just then. Now the share does not go live, any announcement is taken back, and the voice panel says when the picture ended. One share starts at a time: the arrow beside Share waits while one is on its way, and a second start from an embedding host is refused, so two can no longer stop each other's capture.
- **Starting a screen share, the last rough edges.** Hanging up while a share was still starting no longer says the picture ended. The Share dialog's close button now waits while the share starts, as its Cancel does, so a second share can no longer start over the first. A Share dialog left open while Púca for Steam Deck started a share no longer stops that share's picture when you carry on in it. In the desktop app, stopping a share in the instant it went live no longer leaves the tray icon saying you are sharing. For anyone building their own integration: docs/EMBEDDING.md now lists every answer `startShare()` gives (`'stopped'`, `'the picture ended before the share went live'`) and says that `stopShare()` stops a share still on its way.

## 0.9.848 — 2026-10-23

Púca on your iPhone or iPad, from the Home Screen
### Added

- **Púca for Steam Deck: share your screen into a call.** In a call, **Share screen** in the Quick Access panel shows everyone in the call your game, end-to-end encrypted like the rest of the call, and **Stop sharing** ends it. The Deck's own video engine encodes the screen, as Steam's game recording does. Only the game is shared: while the Quick Access menu, the Steam menu, the on-screen keyboard, a notification, Púca's full view or Steam's own pages are on screen, the call sees **Paused** instead, and what was captured in the moment before one of them appeared is never sent. A share starts only from a press in the panel; **Share** in the full Púca app asks there first. The picture is 1280x800 at 30 frames a second, without sound. Needs this web app update and Púca for Steam Deck 0.4.0, which comes separately: the panel offers it as an update once it is out. (docs/STEAM_DECK.md)
- **Púca on an iPhone or iPad, from the Home Screen.** There is still no App Store app, but the web app now installs properly from Safari: **Share**, **Add to Home Screen**, **Add**. It gets Púca's own icon (a real one, not the browser's black square), the name Púca, and opens full screen. The download page has a new **iPhone & iPad** section with those steps, an **Open Púca** button and a QR code to scan from a computer; on an iPhone or iPad it comes first. It says plainly what is different there: no notifications while Púca is closed, calls held back by default because Safari cannot encrypt them frame by frame (Settings → Privacy & Safety has the switch), no remote control of the phone, and that iPhone photos work. The User Guide has an *iPhone and iPad* section. Comes with the web app update; the download page changes with the next ship.

### Fixed

- **Inside Púca for Steam Deck, Share no longer offers a share that cannot work.** Steam's browser refuses screen capture to web pages, so the full app's **Share** button could only fail there. It now shows only where the host supplies the picture, as plugin 0.4.0 does. Nothing changes anywhere else. For anyone building their own integration: `getDisplayMedia`, `startShare` and `stopShare` (docs/EMBEDDING.md).
- **In the iPhone Home Screen app, you stay signed in, and nothing replaces the app under you.** "Stay signed in on this device" now starts ticked there (as in the Android and desktop apps), as the download page and the User Guide already said: you sign in once, not every day. **Open in Púca Notes** (Tasks view) and Púca Notes' **Open Púca** links are not shown inside a Home Screen app, because following one there replaces the app, its connection and any call. The file-transfer and device-download trays now sit above the bottom bar with the home-indicator space included, instead of covering its top. The web app's manifest is served as `/manifest.json`, which every web server sends as JSON, and `check-versions.sh` now checks that it, and the icon it names, are really served.
- **On an iPhone the bottom bar no longer squeezes its buttons or leaves a gap.** The bar was a fixed 60 px with the space for the home indicator taken out of that, so on a phone with an indicator the buttons were cramped and a strip showed above the bar. It is now 60 px plus the indicator's height. Nothing changes on Android or in the desktop app.

## 0.9.847 — 2026-10-23

Desktop remote control catches up with the phone; phone photos show, without their location; tighter encryption checks
### Security

- **The desktop app's updater picks up two more TLS certificate fixes.** It moves to rustls-webpki 0.103.16 and webpki-root-certs 1.0.10 (RUSTSEC-2026-0382 and 0383), which stop it trusting certificate intermediates that certificate authorities have since distrusted. No change to how updates look or behave. With the next desktop update.
- **"Require encryption for calls" now keeps your camera and screen share out of a call too, in browsers that cannot encrypt it.** In Firefox and Safari (including on iPhone and iPad), Púca cannot end-to-end encrypt a call in a channel that is not in SFU mode, so with the setting on it keeps your media out of the call rather than send it in a form the server could access. It did that for your microphone, but a camera you turned on or a screen you shared during the call was still sent, encrypted only in transit, while the voice panel said your media was blocked. Now the camera and the screen share are held back as well: you still see your own preview, nobody else receives it, and the panel names all three. Turning the setting on in the middle of a call now applies at once: yours in **Settings → Privacy & Safety** to your own call, and the server owner's in **Server Settings** to the call of everyone in the server. Before, your own changed only what the panel said until the next call, and the owner's reached nobody else's app until it reloaded. Turning it off brings the call's sound and video back without rejoining, after a moment's reconnect. Calls in SFU-mode channels, and Chrome, Edge, Brave and the Windows and Android apps, were never affected: they encrypt calls end to end. Comes with the web app update; the owner's switch reaching everyone else's call also needs the server update.
- **A channel's key goes only to people in the server's member list, and you are told if the server names anyone else.** Messages, attachments and checklists in a channel (and calls, in SFU-mode channels) are encrypted under a key each member's app shares with the people the server says can read the channel. That list was never compared with the member list you see, so a server could add someone who appeared nowhere on screen and they were given the key. Now the key is shared only with people in the member list the app shows; anyone else the server lists is refused, and a notice names the channel and the server. Someone who has only just joined, or who has since left, is not mistaken for a stranger. If you see the notice and did not expect it, tell the server's owner. Comes with the in-app update on Android and the web app, and with the next desktop update.
- **Púca checks that your encryption key is the one the server publishes for you.** Other people encrypt messages and calls to you with the key your server publishes for your account, and a channel's key reaches you under the key the server lists for you in that channel. Púca now checks both against the key your password unlocks: when you sign in, and every time it shares a channel's key. If the server publishes anything else, Púca stops using your key on this device, and a banner says the key is not the one this server publishes and to tell the server's owner. A check that gets no answer (a dropped connection, a server error) does not stop you signing in; it is made again the next time you open the app or share a channel's key. Comes with the in-app update on Android and the web app, and with the next desktop update.
- **The safety-number screen says when someone's key is not the one your device has been using.** When the key your server gives for someone differs from the one your device first saw for them, Púca already refuses to message them and asks you to check their safety number. That screen now says so too, and to trust the new key only if the number matches theirs; before, it showed the new number with no warning. Comes with the in-app update on Android and the web app, and with the next desktop update.

### Added

- **Controlling a PC from the desktop app now has everything the phone has, and more.** The bar above the picture is now a set of menus. **Screen**: the screens and **All displays**, fit, **Fullscreen** over your whole monitor, zoom (and, zoomed in, push the pointer against an edge of the picture to move along it), **Show stats**, **Privacy mode** and the display power actions. **Quality**. **Keyboard**: **Ctrl + Alt + Del**, **Alt + Tab**, **Alt + F4**, **Esc**, the **Windows key**, **Windows + D**, **Ctrl + Shift + Esc**, **Print Screen**, **Type text…** (typed as characters, so emoji, accented letters and passwords arrive exactly as written whatever that computer's keyboard layout), **Type this computer's clipboard** and **Send the clipboard**. **Mouse**: Game mode and its sensitivity. **Files**, and **More**: **Lock**, **Shut down…**, **Copy diagnostics** and **Back to Púca**. A live chip shows frames a second and the delay on your side; click it for the full numbers over the picture.
- **Esc goes to the computer you control.** It used to pause control, so it was the one key you could never send — closing a dialog or a game's menu over there was impossible from the desktop app. Pause and resume with **Ctrl+Alt+Home** instead; **Ctrl+Alt+End** sends Ctrl+Alt+Del and **Ctrl+Alt+Enter** toggles fullscreen. In fullscreen, where the browser allows it, the Windows key and Alt+Tab go over too.
- **Pausing lets go.** A key or button held when you paused control used to stay held on the other computer until Púca lost focus; pausing now releases it there, and the paused banner has its own **Resume** button (a phone paused from a keyboard had none).
- **Less delay controlling a PC.** The pointer is now drawn by your own computer, so it moves with no delay at all and takes the other computer's pointer shape (**Mouse › Draw the pointer here (no delay)**, on by default). The other computer takes the picture the moment your click or key changes it instead of at its next frame (never more often than the frame rate, so no extra data), the desktop app sends mouse movement twice as often over a direct connection, and on your own network the picture steps up to 60 fps by itself (and back down if the connection stops being your own network or starts losing packets). The stats chip now measures the delay from your hand to the picture, and **Compare with the old timing** shows the difference on your own computers. Needs the desktop update on both computers.

### Changed

- **Viewers on slower connections keep watching a stream instead of freezing.** In channels that use SFU mode, a stream sent at one size had nothing smaller for a viewer whose connection could not carry it, so their picture froze: a 1080p 60 fps stream (up to 10 Mbps) stood still for a viewer on a 6 Mbps line. A stream now goes out at three sizes by itself when your computer encodes video on its graphics card and the stream sends more than 4.5 Mbps (1080p at 30 fps, 720p at 60 fps and up), and each viewer gets the largest size their connection carries, with a new 720p middle size for 1080p and larger streams: the same viewer now gets 720p at about 56 frames a second. On a graphics card the extra sizes cost almost nothing and add about 1.5-2.5 Mbps of upload (where your upload is already the limit, that comes out of the full-size picture's detail, and **Never** keeps it); a computer without a hardware encoder keeps sending one size, and a stream whose encoding turns out to be in software goes back to one size by itself. **Send my screen at several sizes** has moved to **Settings → Voice & Video → Screen Sharing** and is now **Automatic** (the default), **Always** or **Never**; if you had turned the old switch on, it reads **Always**. A change to it while you share applies at once, and so does a **Resolution** or **Frame Rate** change on a stream sent at several sizes, which used to wait for your next share; when a change switches between one size and several, viewers see the picture hold for about a second. Watching one or two streams, you now get the full picture of a stream sent at several sizes rather than its middle size; someone still on an older version of Púca gets that middle size in the grid view until they update (Focus view still shows them the full picture). Server operators: `SFU_SHARE_MAX_MBPS` now goes no lower than 3 Mbps (a lower value reads as 3), so the 720p middle size always fits under the ceiling.

### Improved

- **Púca for Steam Deck: push to talk is chosen by pressing the button.** In the panel's Settings, choose **Choose a back button** and press the one you want. The four back buttons are easy to mix up by name, and in testing the one called "R4" was R5 every time.
- **Púca for Steam Deck: mute and deafen on the back buttons too.** Push to talk, mute and deafen can each have a back button, chosen by pressing it. A press mutes or unmutes, deafens or undeafens, in games too, and a small silent notice over the game says which. A button does one job; giving it another moves it, and the panel says which job lost it.
- **Púca for Steam Deck: "Live now" and signing in from the panel.** The panel lists the voice channels with people in them on every server you are in, with who is there, and one press joins them. Signing in no longer needs the whole app: type your username and password in the panel. It goes through Púca's own sign-in, "Stay signed in" starts on, and a new account or a forgotten password still open Púca. The password passes through the plugin once, in memory, and is never stored or logged. If your encryption keys did not unlock on the Deck, the panel says so, as the full app's banner does. Signing in from the panel needs the web app update as well; until a server has it, the panel offers **Open Púca to sign in** as before.
- **On a Steam Deck you no longer show as idle while you play in a call.** The Deck's controls count as being there for your idle and away status too, not only for the AFK channel. A clip that needs your approval now pops up over your game (unless notifications are off in Settings), and Settings has the Test notification button there as well. "Stay signed in" starts ticked on a Deck, as in the desktop and phone apps. These come with the web app update.
- **Púca for Steam Deck switches a muted microphone on for calls.** If the Deck's microphone is muted in Steam's settings when a call starts, the plugin switches it on (and turns it up if it was all the way down), says so over your game, and mutes it again when you leave. Anything you change during the call is kept, and a plugin that stops mid-call puts the microphone back the next time it starts. **Turn the microphone on for calls** in the panel's Settings switches this off.
- **Púca for Steam Deck keeps itself up to date, and the download page offers it.** The download page has a Púca for Steam Deck section with the address to type into Decky. Once installed, the plugin looks for new versions on your server's download site and shows **Update** in its panel (never during a call). Because the plugin runs inside Steam, it installs only versions signed with the server operator's release key, which stays off the server: whoever broke into a server could change its web page, but not the plugin on your Deck. For that, the web app now tells the plugin where its server's download site is (`downloadSite`, docs/EMBEDDING.md).
- **Púca for Steam Deck says when nobody can hear you.** If the Deck's own microphone is muted or turned all the way down in Steam's settings, the panel says so, and while you are in a call and not muted in Púca a notification pops up over your game, once each time it happens. Until now a call looked fine while it carried only silence.

### Fixed

- **A photo you send no longer tells everyone where it was taken.** Phone photos carry a hidden label, the EXIF block: a GPS position, the phone's make and model, the time to the second, sometimes the name of the editing program. Púca encrypts attachments so the server cannot read them, but the people in the channel or the conversation can open the file and read that label, and until now it went along with every JPEG, PNG and WebP you sent in a channel, a DM, a task or a note (and with an avatar, server icon or custom emoji, which the server stores as pictures, readable by anyone). Now Púca removes the label on your own device, before the photo is encrypted, in every one of those places. The picture itself is not touched: nothing is re-compressed or resized, so every pixel and the file's quality stay exactly as they were, and the file only gets smaller by the size of what was removed. The one thing kept is the rotation flag, as a minimal block of its own, so a portrait photo still arrives upright; it says nothing beyond "turn it this way". Also removed: a thumbnail hidden in the file, text comments, Photoshop and IPTC captions, content-credentials records, and anything stored behind the end of the picture (a Motion Photo's video, for one). The colour profile stays. GIFs, SVG drawings, videos and other files are sent as they are. A JPEG, PNG or WebP that is too damaged for Púca to take apart is not sent, and the message says so: re-save or re-export it and send it again. Photos you sent before this update keep their label. (docs/PRIVACY.md, docs/SECURITY_MODEL.md)

- **Playing on a Steam Deck no longer moves you to the AFK channel.** Púca for Steam Deck now tells Púca when the Deck's controls are in use, never which, so someone who plays while they listen to a call stays in it. The desktop app already did this with the keyboard and mouse. Until now, the hidden page the plugin runs saw no input at all, and after the server's AFK time a listening player was moved out mid-game. Other programs that embed Púca can do the same through `idleSeconds` (docs/EMBEDDING.md). Nothing changes anywhere else.
- **Send diagnostics can no longer trap you in its dialog.** While a report was being sent, Close was switched off, so one step that never answered (the log read, the upload, the server) left you stuck there until you quit the app. Every step now has its own time limit, sized to its job (the measurement gets as long as its own parts can take together, and an upload gets longer the bigger your log is). If the upload, the connection to the owner or the final message runs out of time, the send fails with a plain sentence naming that step; if the measurement or the log read runs out of time, the report is still sent and says which part is missing. Close and clicking outside the dialog always work, and closing it cancels the send. A message already on its way to the server when you close can still arrive, so if you closed while it was sending, look in your direct messages with the owner before sending again.
- **Photos from a phone show in chats instead of a broken picture.** Most phone cameras save photos as HEIC, and the desktop app, the Android app and every browser but Safari cannot display that format, so a photo sent from a phone's gallery showed as a broken picture. Púca now turns a HEIC into a JPEG on your device before it is encrypted and sent, so everyone sees it: in the Android app (Android 9 or newer), in the desktop app when Windows has the HEIF Image Extensions and HEVC Video Extensions from the Microsoft Store (many PCs come with them), and in Safari. The JPEG keeps the picture, the right way up and in the right colours, at up to 4096 pixels on its longest side, and nothing else: not the location, camera or time the phone stored in the original. Where your device cannot convert it (a browser other than Safari, a PC without those extensions), the HEIC is sent with that location and those details removed; in the rare case they cannot be removed, it is not sent, and the message box says so. A HEIC that was already sent, or that came from somewhere that could not convert it, is a card with the file's name and size and a **Download** button that saves the file, never a broken picture. A picture that only claims to be a HEIC (a JPEG named .heic) is shown like any other. The Android app shows the photo itself instead. In the desktop app the card has a **Show photo** button: Windows' own decoder opens it inside the app, outside the protection the app's web view gives every other picture, so the app waits until you ask before it opens a photo someone else sent. The same goes for pictures in Tasks and notes, and for the thumbnail in the message box, which shows the converted photo. The Android conversion comes with the new Android app; the desktop one with the next desktop update.
- **Controlling a PC from the desktop app: the mouse follows you again.** Since July, moving the mouse over the picture in the desktop app did nothing on the other computer: its pointer stayed put and jumped only when you clicked or dragged, so hover menus, tooltips and a game's cursor never followed. It now moves as you move, like the phone's. The phone was not affected.
- **Scrolling in the desktop app goes the right way.** Turning the wheel down scrolled the controlled computer up, and one notch scrolled a little less than a notch. Down is down again, one notch is one notch, and Shift+wheel scrolls sideways where the app on that computer does.
- **When a program on the controlled PC is running as administrator, you are told.** Windows silently ignores remote clicks and keys aimed at a window that runs as administrator — a game started by a launcher run as administrator, Task Manager, an installer — while the picture keeps updating, so it looked as if the mouse had simply stopped working. The picture now says which program it is and what to do about it ("valheim.exe on Work Laptop is running as administrator… start it again without administrator rights"). Needs the desktop update on the controlled PC.
- **Copy diagnostics in remote control always finishes.** It could wait forever — for the picture's statistics, or for the clipboard while a permission prompt nobody could see was open — and its "Measuring…" note vanished after six seconds, so the button looked as if it had done nothing. Every step now gives up after a few seconds, the note stays until the copy is done, and a step that got no answer is named ("the clipboard gave no answer within 3 s. Is a permission prompt waiting?"). On the phone and the desktop app alike.
- **A game that takes the mouse offers Game mode.** When a game on the controlled PC hides and holds the pointer for looking around, the desktop app now says so and offers **Use Game mode**, which captures your mouse in one click and sends its movement, which is what such games read. Needs the desktop update on the controlled PC.

## 0.9.846 — 2026-10-22

Ready for Púca on the Steam Deck
### Added

- **Ready for Púca on the Steam Deck.** The web app can now be driven by Púca for Steam Deck, a plugin for Decky Loader that brings Púca to the Deck's Game Mode: join a voice channel from the Quick Access menu while a game runs, mute, deafen or leave, see who is talking, push to talk on a back button, get message notifications over your game, and open the whole app for text chat. Everyone signs in with their own account, and calls stay end-to-end encrypted. The plugin is still being tested and comes separately; how to install and use it is in docs/STEAM_DECK.md. Nothing changes for anyone not using it. For anyone building their own integration, the embedding API the plugin uses is in docs/EMBEDDING.md.

## 0.9.845 — 2026-10-22

Open streams automatically; streamers are not announced and their streams start by themselves
### Changed

- **Stream-only accounts are not announced, and their streams start by themselves.** With **Speak Join/Leave (TTS)** on, you no longer hear "X joined the channel" or "X left the channel" for a stream-only account (an automated account a server owner has set up to stream into calls); real people are announced as before, and the join and leave chime is unchanged. When such an account is sharing in your call, its stream now starts playing without a Watch click, once per share: from the call's view as the stream view, and from the chat in the small player over the chat (docked under the header on a phone), so whatever you are reading stays where it is. Close it and it stays closed until it next goes live. Needs the app update and the server update.
- **Open streams without clicking Watch, if you want.** **Settings → Voice & Video → Open streams automatically** chooses which streams in your voice channel start playing by themselves: **Off**, **From stream-only accounts** (the default) or **All streams**. Each opens once, so a stream you close stays closed until it starts again. A stream that opens while you are already watching another is added beside it without moving your view: the stream in focus stays in focus, and the small player keeps showing what it was showing. Nothing opens by itself while your browser asks to save data. The setting is per device, so you can keep it off on a phone.

## 0.9.844 — 2026-10-22

Lid-closed remote control on laptops with a dark panel; clips no longer wait on stream-only accounts
### Fixed

- **Clips no longer wait on a stream-only account.** A clip needs the approval of everyone in the call, and an account with the **Stream only** role (one run by automation) cannot answer the prompt, so a clip taken while it was in the call never posted. Stream-only members are no longer asked: a clip needs only the people's approval, and a call of just you and the account needs none. The role's description in **Roles** now says its members are not asked to approve clips, which is why it is meant for accounts run by automation, not for people. Needs the server update.
- **Remote control with the lid closed works on laptops that keep their panel switched on but dark.** On some laptops a closed lid does not remove the built-in screen: Windows keeps it, and simply never draws to it. 0.9.842 counted that as "a screen", so the phone waited, then said "could not connect to the device", and the virtual screen was never offered. The PC now checks the lid and treats its built-in screen behind a closed lid as off: you get "<PC>'s screen is off — is its lid closed? Turn on 'Allow remote control with the lid closed' on that PC" at once, or, with that option on, the virtual screen. When a real screen and a dark one are both there, the picture comes from the real one. And when a screen really never shows a picture, the phone now says "<PC>'s screen did not show anything — it may be asleep, or its lid closed" instead of "could not connect to the device". Needs the desktop update on the PC and the app update on the phone.

## 0.9.843 — 2026-10-22

Stream-only accounts, join voice without a microphone, stable automation hooks
### Added

- **Stream-only accounts.** A server owner can now hold an account that only streams into calls (for example one run by automation) to exactly that, enforced by the server: in **Server Settings → Roles**, **+ Stream Only Role** creates a role whose members can see, join and share their screen in the voice channels the owner ticks under **Voice channels this role may stream in**, and nothing else — no text channels, no messages, no invites, and no channel keys but those calls'. An optional **No receive** means nobody's audio or video is sent to such a member while everyone still sees its stream. Only the owner or an administrator can set either, and neither can be put on @everyone. The full story, including what the encryption does and does not promise, is in docs/STREAM_ONLY.md. Needs the app update and the server update.
- **Join voice without a microphone.** **Settings → Voice & Video → Join voice without a microphone** joins calls with no microphone at all: no microphone prompt, no "microphone is producing silence" warning, no idle move to the AFK channel, and the others see a dashed **No microphone** mark next to your name instead of the muted one. You can still share your screen. Comes with the in-app update on Android and the web app, and with the next desktop update.
- **Stable automation hooks.** The web client's server icons, voice channels, **Join Voice**, **Share Screen** / **Stop Sharing** and **Disconnect** carry `data-testid` attributes that are now a supported contract for driving Púca in a headless browser, listed in docs/AUTOMATION.md; a test keeps them from disappearing in a redesign.

## 0.9.842 — 2026-10-22

Remote control with the lid closed; sharper fast-motion screen shares; reconnect and Download fixes
### Added

- **Remote control of a laptop with its lid closed.** A closed lid switches a laptop's screen off, so there was nothing to show: the phone sat on Connecting and then said only "could not connect to the device". Now it says why — "<PC>'s screen is off — is its lid closed?" — and the PC has a new option in **Devices**, under its sign-in-screen access: **Allow remote control with the lid closed**. Turning it on installs the open-source Virtual Display Driver once, behind Windows' own "install this device software?" prompt. From then on, when you connect to that PC and no screen is on, it switches on a virtual 1080p screen for the session ("<PC>'s screen is off — starting a virtual screen…") and switches it off again when the session ends or a real screen comes back, so it never sits beside your real screens. Turning the option off, or uninstalling Púca, removes the driver. Windows PCs only, not in Púca Lite. Needs the desktop update and the sign-in-screen service update on the PC (Devices offers it), and the app update on the phone.

### Fixed

- **Download in the picture viewer saves the picture again.** Opening a picture full size and pressing Download did nothing in the desktop app, and did nothing on Android for a picture in a note. It now saves the way every other attachment does: through the desktop app's own save (or **Save As**, if you ask where to save files), into Pictures on Android, and as a normal download in a browser. Comes with the in-app update on Android and the web app, and with the next desktop update.
- **Remote control reconnects after a dropped connection without closing the app.** If a remote-control session from your phone ended badly — the phone changed network, the connection died mid-session — connecting again could fail or hang until you closed the Púca app and opened it again. The server now lets your phone replace its own stranded session at once, connects to the PC's current connection rather than one that has gone, and the app gives up on stalled steps instead of waiting forever and reconnects to the server as soon as it knows the old connection is dead. When a connection does fail, why is now recorded in **Settings → Send diagnostics**. Needs the app update and the server update.

### Changed

- **Fast-motion screen shares stay sharp.** In SFU-mode channels every share was held to 4.5 Mbps whatever its quality, so fast motion at 1080p, and anything at 60 fps or 1440p, smeared and broke into blocks while the same picture looked clean on the sharer's screen. The most a share sends now follows its **Resolution** and **Frame Rate**: 4 Mbps for 720p at 30 fps, 6 Mbps for 720p60 and 1080p30, 10 Mbps for 1080p60, 16 Mbps for 1440p60 and up to 20 Mbps for a 4K screen at 60 fps (the full table is in the user guide). These are ceilings: a still desktop sends far less. A quality change mid-share moves the ceiling with it. Each server also sets a ceiling of its own, since every viewer costs it that much upload: its operator can set one (`SFU_SHARE_MAX_MBPS`), and otherwise one sized to its egress budget applies (about 5.5 Mbps on the default budget), with admission counting every live share at that ceiling. Needs the app update and the server update; until the server is updated, shares stay at 4.5 Mbps.

## 0.9.841 — 2026-10-19

Desktop updater security fixes (rustls, no zip)
### Security

- **The desktop app's updater picks up this month's TLS and archive fixes.** It moves to rustls 0.23.46 (RUSTSEC-2026-0346 to 0349, published 14 October) and no longer contains the `zip` library at all (RUSTSEC-2026-0367 to 0369): Púca's updates are signed installers that are never unpacked, so the updater's archive support was dead weight. No change to how updates look or behave. With the next desktop update.

## 0.9.840 — 2026-10-19

Stay signed in on this device; stopping your stream keeps the streams you're watching
### Fixed

- **Stopping your own stream no longer closes the streams you're watching.** If you were sharing your screen while watching someone else's stream, stopping your share also closed their stream on your screen, and it vanished from the list so you couldn't open it again until they restarted it. Now only your own stream goes away: what you're watching keeps playing, and you stay on the stream view if anything is left to watch. Comes with the in-app update on Android and the web app, and with the next desktop update.
- **Púca no longer signs you out after a day away.** A sign-in in Púca lasted a day after you last used it, so someone who opened Púca once an evening, a little later each day, had to type their password again almost every day. Púca's sign-in screen now has **Stay signed in on this device**, as Púca Notes already did: ticked, the device stays signed in for up to a year as long as Púca is opened at least once a month. It starts ticked in the desktop and Android apps and unticked in a browser, the device remembers your choice (Púca Notes shares it), and **Sign out**, **Sign out of every device** and a password change still end the session at once. It applies from the next time you sign in. Comes with the in-app update on Android and the web app, and with the next desktop update.

## 0.9.839 — 2026-10-12

You stay muted across channel switches and Move here; New note opens today's note; roomier notes on phones
### Added

- **New note opens today's note.** In the Púca Notes app, a new note started from outside the app — the long-press **New note** shortcut, the quick tile, the widget, an automation app such as MacroDroid sending the shortcut's intent, or **Open Púca Notes to → A new note** — is now titled with today's date, written out in your phone's language (for example "Monday, October 12, 2026"). If a note with that title already exists, it opens instead, with the cursor at the end of its text and the keyboard up, so you carry on the same day's note rather than starting another. If you close the new dated note without writing anything, nothing is saved. A new list, a drawing, a photo, a share and anything you start inside the app work as before. Comes with the in-app update; no new Notes app install needed.

### Fixed

- **You stay muted when you switch voice channels, and when you move a call to another device.** Switching to another voice channel during a call used to start you with your microphone open, even if you had muted or deafened yourself, so the people in the new channel could hear you at once. Now you arrive as you were: muted if you were muted, deafened if you were deafened (as on Discord). The same goes for moving a call between your devices — **Move here** on the bar that says you're in a call on another device, or tapping that call's channel there — which used to start the moved call with your microphone open. Only a call you start from nothing begins unmuted. Switching channels comes with the in-app update on Android and the web app, and with the next desktop update; moving a call also needs the device the call is on to be updated.
- **Opening a note on a phone no longer fills half the screen with buttons.** In Púca Notes on a phone, a note opened with a block of Add photo, Add file, Take photo, Draw and Voice note buttons and a Show/Hide checkboxes button between its text and its items, and the bar at the bottom took two rows — so a list's first item was halfway down the screen, and off it once the keyboard was up. Those tools are now behind one **+** (Add to note) at the bottom left, the bottom bar is a single row, and **Labels** and **Archive** are in the note's **More** menu (the X at the top closes the note). A list's first item now starts about a quarter of the way down. Nothing was removed, and a computer shows the note as before. Comes with the in-app update; no new Notes app install needed.

## 0.9.838 — 2026-10-12

Calls follow your default microphone, you stay muted when a mic returns, and silent connections reconnect
### Fixed

- **A call follows the system default microphone when it moves.** With your input device on **Default**, a call kept recording from the microphone it started with when the Windows default moved to another one — for example when a headset switcher, or Windows itself, picks a different default as a headset connects — until you left and rejoined. It now moves to the new default about a second after the change, without leaving the call: you stay muted if you were muted (also if you mute while it is switching), push-to-talk and your noise suppression carry over, and the others hear the new microphone without anyone rejoining. A headset that drops out and comes back as the default is followed back, and so is a move between two inputs of one sound card. If the new default cannot be opened, the call keeps the microphone it had. Choosing a specific microphone still locks the call to it. The desktop app's log now records every default-device change and what the call did about it. With the next desktop update, and in the web app in Chrome and Edge.
- **Push-to-talk on SFU-mode channels no longer transmits before you press the key.** Joining a call on a channel using SFU mode with push-to-talk on sent your microphone to everyone from the moment you joined until you first pressed and released the key, while the button said to hold the key to speak. A muted member's microphone was also briefly open whenever it was reopened during such a call (changing noise suppression, a microphone dropping out, or the default microphone moving). It now stays shut until you speak. Calls on other channels were not affected.
- **You stay muted when your microphone comes back.** When your microphone dropped out during a call (a Bluetooth headset going out of range, a USB microphone unplugged) and no other was available, the call carried on listen-only, and when a microphone came back it unmuted you, even if you had muted or deafened yourself, so the others could suddenly hear you. You now come back as you set it: muted if you were muted or deafened, push-to-talk still waiting for its key, and live only if you were. While the microphone is gone, **Mute** and your Toggle Mute key (in the desktop app also from other apps, if it is set to work there) now work, except while you are deafened, in an AFK channel or without permission to speak: press it to make sure you come back muted. Also: if someone moves you to another voice channel, you arrive still muted or deafened instead of with your microphone open; pressing Toggle Deafen and Toggle Mute at the same moment (two keys, or a macro) can no longer leave you deafened with your microphone on; if you joined a call with no microphone, one you plug in later is now heard on channels that don't use SFU mode (it reached nobody while you showed as unmuted), and your own speaking indicator lights for it; and in an AFK channel a returning microphone no longer shows you as unmuted. Comes with the in-app update on Android and the web app, and with the next desktop update.
- **A call no longer stays silent between two people when their connection never starts.** Now and then, usually just after someone joined (seen most when they joined with no microphone), two people's connection finished setting up but never actually started, so they could not hear each other for the rest of the call while everything looked normal. Púca now notices this after 8 seconds and quietly reconnects just that pair (up to three times), and the others in the call are not affected. Comes with the in-app update on Android and the web app, and with the next desktop update.

## 0.9.837 — 2026-10-07

Videos get their own volume, speed and full-screen controls at every size
### Added

- **Every video has its own volume, speed and full-screen buttons, however narrow it is.** A portrait video in a message used to get only Play, a three-dot menu and the timeline, because the built-in player hid the rest when there was no room. Videos now have Púca's own controls: play/pause, the timeline with the time, **volume** (a slider and Mute — beside the speaker on a wide video, in a small panel on a narrow one), **speed** (0.5× to 2×, without changing the pitch) and **full screen**. The same player is used for videos in messages and DMs, posted clips, a clip's preview before you post it, and videos attached to tasks. A very tall video (a phone's screen recording) gets a slightly wider box with black bars at the sides, so all of its buttons fit.
  - A video's volume works with **Settings → Voice & Video → Output Volume**: the video's slider sets its share of what Output Volume allows (at 50 % Output Volume, a video at 100 % plays at half), and moving Output Volume reaches a video that is already playing. Videos used to ignore Output Volume. (A file with no picture, shown as a "Sound only" card, still plays in the plain audio player.)
  - The level you set is where the next video starts, until you close the app; a speed you choose stays with that video. Nothing is saved.
  - With the player focused: **Space** or **K** play/pause, **← →** skip 5 seconds, **↑ ↓** volume, **M** mute, **F** full screen, **Esc** leaves full screen.
  - On a phone, tap the picture to show or hide the controls (a tap on the picture never starts the video; the round button in the middle does), they hide by themselves while it plays, and scrolling the chat over a video no longer moves its timeline. A small or very wide video gets a slightly taller box on a phone, with black bars above and below, so its buttons fit on one row and the round Play button stays clear of the timeline.
  - Full screen fills the screen in a browser and the whole window in the desktop app. In the Android app it fills the whole screen: the status bar and the navigation bar step aside until you leave it (a swipe from the edge brings them back). Turn the phone sideways for a landscape picture. **Back** leaves full screen with the next Android app install — with only the in-app update, Back leaves the app as before, so use the full-screen button to come back out.
  - In the Android app, a video you have not played yet is black with Púca's Play button, instead of a grey picture with a second play symbol drawn under it.
  - The volume and speed panels close when you go full screen, press **Tab** out of them, or scroll the chat until their button is out of sight, and a click on the picture that closes one does not also start the video.
  - Comes with the in-app update on Android and the web app, and with the next desktop update.

### Fixed

- **Esc always takes back remote control of this computer**, even while you are in a video's speed or volume panel, in a video's full screen, or making a drawing in a note or a task — places that use Esc themselves. Before, the first Esc there only closed the panel (or the drawing) and the other person kept control until a second one. With the next desktop update.

## 0.9.836 — 2026-10-07

Phone remote control: typing works again, pointer after the passphrase, steady zoom when switching monitors, no black screen over the keyboard
### Fixed

- **Typing reaches your PC again after you tap a text box.** When you tapped a box on the PC that already had the cursor in it (or tapped the picture while the keyboard was up), the keyboard opened but the tap itself took the focus away from it, so what you typed went nowhere (on some keyboards it arrived as odd key presses instead). A tap on the picture no longer takes the keyboard away. Comes with the phone's in-app update.
- **The mouse pointer is drawn after you type the unattended passphrase.** On a PC armed for unattended access, the phone's request to draw the pointer itself was sent while you were still typing the passphrase, and the PC ignored it — so the PC kept drawing its own pointer, a few pixels tall on a phone, and the phone drew none. The phone now asks again once the PC accepts the passphrase (this alone fixes it, with the phone's in-app update), and the PC now remembers the request instead of ignoring it (with the next PC update, for phones that are not updated yet).
- **Zooming into one screen of All Displays no longer jumps.** The view could land in the wrong place, show the new screen under the old view until the PC confirmed the switch, undo a pinch you were still making, or jump again on the first finger movement afterwards (the pointer kept its position "as a fraction of the screen" instead of its place on the desktop, and a pointer on another screen was pushed to the new screen's far edge). The view now moves to the new screen as soon as its picture arrives, where you were looking; your pinch is kept; and the pointer stays where it was — or, if it was on another screen, appears in the middle of what you are looking at. Comes with the phone's in-app update.
- **Tapping a text box while zoomed in no longer turns the picture black.** When the keyboard came up, the picture was re-laid out in the smaller space above it but your zoomed view was not moved with it, so it could point past the bottom of the picture — usually exactly when the text box was low on the screen. The view now stays on the picture. Comes with the phone's in-app update.
- A text field on one screen is no longer reported to the phone as a cursor on the edge of the screen beside it (the PC's taskbar, on the screen to its right). With the next PC update.

## 0.9.835 — 2026-10-07

Control Audio Hub from My Devices; the phone app is named Púca again
### Added

- **Hand your headphones between your PC and your phone from anywhere.** If you run Audio Hub on your Windows PC, that PC's card in My Devices now has an **Audio Hub** button. It shows your AirPods and XM6 status and four buttons — AirPods to phone, AirPods to PC, XM6 to phone, XM6 to PC — with Audio Hub's own answer underneath. After "to phone", the Android app opens Bluetooth settings so you can tap the headset. It goes through the same sealed link as the rest of My Devices, only your own devices can use it (never a friend you shared a device with), and on a PC armed for unattended access it needs your passphrase first. Both the PC and the phone need this version; the Bluetooth settings shortcut comes with the next Android app install (until then the panel tells you to open Bluetooth settings yourself).

### Fixed

- **The Android app's name on your home screen has its fada again.** The phone showed "Puca" under the icon (and "Puca" for the Lite app too) because the app's main screen carried its own plain-ASCII label; it now uses the app's real name, "Púca" or "Púca Lite", and the home-screen widget is "Púca shortcuts". This arrives with the next Android app install, not with an in-app update.

## 0.9.834 — 2026-10-06

Poker table with side pots and sounds, a proper phone download path, faster clips, an MP3 player, CPU savings in calls, steadier streams on weak connections
### Added
- **Poker is played at a real table.** The table is now a green felt oval
  with a rail, and everyone sits in their own place around it - you at the
  bottom, the player after you on your left - with their picture, chips, bet,
  the dealer button and whose turn it is. The five board cards lie face down
  from the start of a hand and turn over as they are dealt (just appear, if
  you have animations off). When someone is all-in for less than the bet, the
  middle of the table shows the **main pot** and each **side pot** - and which
  ones you can still win - and after the hand, who won which pot. (Side pots
  were always paid out correctly; the table now shows them while you play.
  Seeing them needs the server updated too; until then the table shows the
  total as before.)
- **Card game sounds.** Cards dealt and turned, chips, check, fold, a win and
  a chime when it is your turn, at Poker and Blackjack tables. They play on
  your chosen output device at your output volume, never while you are
  deafened, and only while the table is on screen. Switch them off with the
  speaker button on the table or in Settings > Notifications > **Card Game
  Sounds**.
- **Downloads on Android go where your phone looks — this needs the NEW
  Android app (0.9.834), installed once from the download page.** The update
  that arrives inside the app is not enough: with it alone, saving keeps
  going to Documents/Puca exactly as before (as it always will on Android 9
  and older). With the new app, **Download** on a clip or an attachment saves
  videos to **Movies/Puca**, pictures to **Pictures/Puca**, music to
  **Music/Puca** and anything else to **Download/Puca**, so Google Photos and
  your gallery show them. The phone fetches and decrypts the file itself and
  writes it straight to storage instead of passing it through the app's web
  page, so a large clip no longer has to squeeze through it piece by piece.
  An attachment you can already see in the chat is downloaded once more when
  you save it (at most 25 MB), so the phone can write it into the right
  folder.
- **Saved clips show their length and you can skip around in them** (the
  new Android app). Google Photos and the phone's own player used to show no
  length for a saved Púca Clip and could not seek; the phone now adds the
  missing length and seek index to the file as it saves it (the video and
  sound themselves are not touched). This also works for clips posted before
  this update. A damaged clip is still saved, though it may not get them,
  and a video that already carries its own seek index (one Púca did not
  record) is saved exactly as it was posted, so that index keeps working.
- **Clips downloaded on the Windows app or in a browser carry their length
  too.** **Download** on a clip now adds the same length and seek index there,
  and the file is exactly the one the Android app saves for that clip. File
  Explorer and a file's Properties showed no length for a downloaded clip;
  they now do, and players that read the length from the start of the file
  get it. Nothing is re-encoded, the download is no slower, and it works for
  clips posted before this update.
- **Downloads keep going with the screen off or the app in the background,
  and can be cancelled** (the new Android app). A long download shows a
  notification with its progress and a **Cancel** button; if it finishes
  while you are elsewhere, a notification says it was saved (tap to open) or
  that it failed. Clips also get a **Cancel** button next to **Download**, on
  every device. A cancelled or failed download leaves nothing half-written
  behind.
- **Download in a picture's full-screen view works in the Android app.** It
  used to save nothing there; it now saves the picture to **Pictures/Puca**
  (to Documents/Puca on an older Android app).
- **Audio files play in the chat.** An .mp3, .m4a, .aac, .ogg, .opus, .wav,
  .flac or .weba attachment in a channel or a DM now gets a player under its
  name, on the Output Device you chose in Settings, with its download button
  still underneath; nothing plays until you press play. Tasks and a note's
  gallery, which already played most audio, now recognise the same files (by
  their type, or by their name when the type says nothing). Replies, pinned
  messages and search show an audio file with a music note. A video with no picture your device can show (a sound-only .webm, or
  a video in a format your device cannot decode) gets the same player, marked
  **Sound only: no picture to show**. A file whose contents are a playlist
  never gets a player, whatever it is called: a player would fetch the links
  inside it by itself, telling whoever posted it your IP address and when you
  opened the channel. It stays a download button.

### Improved
- **Clips start playing much sooner.** New clips are cut so that a viewer
  can start after about 2 MB instead of about 24 MB: in a test at 50 Mbit/s a
  2-minute 1440p clip started in about half a second instead of 8. On a link
  slower than about twice the clip's bitrate it waits just long enough to
  play its start without stalling. Clips posted before this start sooner too
  (4.3 s instead of 8.1 s in the same test), because the player now fetches
  the part it needs before the next one instead of sharing the link with it.
  Older apps play the new clips unchanged. While a clip loads, the top of the
  picture says how much has arrived and how much it is waiting for
  (`Loading 1.4 / 13 MB`), clear of the player's controls (on a phone it sat
  over the volume button and the seek bar), and a screen reader hears
  "Loading the clip" once.
- **A playing clip holds far less memory.** The player used to keep every
  part of the clip it had decrypted until you left it; it now keeps the start
  and about 40 seconds around where you are watching (75-90 MB instead of
  144 MB for a 123 MB clip in a test; a long 4K clip could have grown toward
  1 GB on a phone). Going back to a part it let go of downloads that part
  again.
- **Clip downloads in the Android app are faster.** The next part now
  downloads while the previous one is saved (a 2-minute clip took 34 s
  instead of 48 s in one test), and with the new Android app the phone does
  the whole job itself (23 s down to 17 s for the same clip in another, with
  about 200 MB less memory in use). The button counts the percent received,
  then says "Saving…".
- **Attachments still load by themselves, the ones on screen first.**
  Opening a channel used to download and decrypt every attachment in it at
  once, oldest first, so the video you were looking at arrived last: with
  twelve 22 MB videos it took 23 seconds at 100 Mbit (and 17 to 29 seconds on
  an Android phone emulator) before the newest one played. Now the ones on
  screen come first, two big files at a time, then the ones nearest the
  screen, then the rest of the channel in the background, one at a time and
  only while nothing nearer is loading, so a slot is always free for a video
  you scroll to: the newest video was ready in about 5 to 6 seconds (5 to 7
  on the emulator), and scrolling back up through the channel every video was
  ready the moment it came into view. Nothing to click and nothing to set.
  While one loads, its placeholder counts the MB arriving (`Loading
  attachment… 3.2 MB`) instead of saying "Decrypting attachment…".
- **Less memory while a channel full of videos is open, and it is given
  back.** Decrypting everything at once took the app's page from about 65 MB
  to 600-800 MB on a PC; it now stays near 300-400 MB. Decrypted files used
  to stay in memory (on Android, on disk) until you signed out, about 260 MB
  more for every such channel you opened. Now the files within about two
  screens of what you are reading stay ready; those further away, or in a
  channel you left, are kept up to a limit (about 190 MB of files you have
  seen, and as much again loaded ahead), the newest of each channel first, so
  going back to a channel needs no download, and past it the oldest are
  dropped. The ones kept are kept encrypted and decrypted again when you
  come back, a moment later (see *Fixed* below). In a channel of thirty
  22 MB videos, a minute after opening it, the app kept about 520 MB of
  files instead of 900 MB (measured before that change).
- **Only the video and audio players nearest the screen are live**: every
  one on screen, and off screen the next ones in the direction you are
  scrolling, four in all unless more than that are on screen; one that is
  playing keeps playing. A video waiting for its player already takes the
  player's space (for MP4, MOV, WebM and MKV files, nearly all of them), so
  nothing on the page moves as you scroll past videos posted one after
  another, and a video you paused carries on from where you left it when you
  come back to it.
- **Where a saved file goes is decided by what it really is, not by its
  name** (the new Android app). A file called `.mp4` that is not really a
  video goes to Download/Puca with `.bin` added to its name (`cat.mp4.bin`),
  so neither your gallery nor the phone's media scanner treats it as one;
  rename it if you trust it. Some text files get `.bin` too, because phones
  use their extension for media as well: a TypeScript file `notes.ts` is
  saved as `notes.ts.bin`. File names from other people are cleaned up before
  they are saved.
- **Saving an attachment on Android shows how much has arrived**
  (`— 12.3 MB`), and when it fails it says why: no longer on the server, the
  connection dropped, or it could not be decrypted (the new Android app). On
  an older Android app it no longer reads the whole file into memory a second
  time first.
- **The download button is readable in the light theme.** It was light grey
  on white; it now uses dark ink there, under every player and on its own.
- **DeepFilter gives its CPU back while nobody can hear you.** It costs
  about a fifth of a CPU core for every second of a call, and it used to run
  the whole call. It now pauses while you are muted, deafened, holding
  push-to-mute or not holding push-to-talk, in an AFK channel, alone in the
  call, or when everyone else in it is deafened. Nothing goes silent: the
  RNNoise copy that already covers CPU spikes carries your mic meanwhile, so
  your speaking ring keeps working. It pauses only after 1.5 s of that, and
  comes back the moment it stops being true (someone joins or undeafens, you
  unmute or press your push-to-talk key), with RNNoise covering the first
  ~50 ms while it catches up. For about a second after that it filters a
  little less cleanly than if it had never paused (about as well as at the
  start of a call), then it is back to normal. Whenever Púca cannot be sure
  (reconnecting, someone whose status has not arrived yet, someone who has
  just moved the call to another device or rejoined, an SFU call still
  connecting), it keeps running. The minute health line in puca.log now says
  how much of each minute it was paused, and why (`paused42s/alone`).
  **One trade-off, on purpose:** a clip saved while you were alone in a call
  (or everyone else was deafened) has your mic through RNNoise instead of
  DeepFilter for that stretch. Muted stretches are unaffected: the clip
  never records a muted mic.
- **Clips cost the app less while they listen to your PC's sound.** With the
  clip buffer armed, the sound your PC plays reached the app about a hundred
  times a second, each time as text: converted to base64, wrapped in a
  script, run on the app's main thread and converted back, even while
  Windows was reporting silence. It now arrives as raw bytes ten times a
  second, and silence arrives as a few bytes that only say how long it
  lasted. In a test page that replays both, the app's main thread spent
  about 12 ms a second on it instead of 20 while sound played, and 1.5 ms
  instead of 16 while it was silent. Clips stay in sync with the picture.
- **A screen share on a slow upload stays watchable, and recovers much
  sooner.** When the person sharing has a weak connection, Púca now picks the
  picture size itself, from what the connection can carry, and never goes
  below 360p. Before, the share could shrink to a 310x180 smear and stay
  there for minutes. In tests on a throttled connection with a fast-moving
  picture, a 1 Mbit/s upload now gives viewers 540p at 30 fps instead of
  270-360p, and 1.5 Mbit/s gives 720p at 30 fps instead of 540p. At
  0.45 Mbit/s the picture is 360p at about 13 fps, where it used to be 180p.
  On a good connection nothing changes: the share is full quality within
  about 6 seconds of going live. When a connection that collapsed comes back,
  the share returns to full quality about twice as fast as before, and a
  second share on the same call no longer starts stuck at the first one's low
  speed. This applies to calls that go through the server. It does not apply
  if you turned on extra quality layers for your shares in Settings.
- **The diagnostics log says more clearly what happened to a screen share.**
  A share nobody is watching is switched off by the server to save your
  upload; the 5-second `stream-diag` lines now say `out paused` for it
  instead of `out fps=0 size=?`, which looked like a broken share. Each
  outgoing stream also shows the bandwidth the sender is aiming for
  (`target=`) and the round trip and loss the server reports for it
  (`rrtt=`, `rloss=`), which is what tells a slow connection apart from
  other causes. In the minute `health` line, each stream you watch through
  the server is now labelled with who is sending it (`screen_share<7`), so
  two people sharing one after the other no longer read as one stream that
  dropped to a tiny picture and recovered.

### Fixed
- **A picture or video in a run of quick messages no longer covers the line
  above it.** From the third message in a row by the same person, each line
  sat about 5 px into the one above, so a picture, video or clip covered the
  end of the line before it. Lines in a run are now evenly spaced (2 px apart,
  just touching in compact mode), and the gap after a run is the same as
  after a single message. Hovering a message in compact mode no longer
  nudges the messages below it, and a "Blocked message" line keeps its
  compact look and no longer jumps when hovered.
- **A wide picture fits on a phone.** A posted picture could be wider than
  the chat on a phone screen: its right side was cut off, and the whole list
  of messages could be dragged sideways. Pictures now shrink to fit, as
  videos and audio players already did.
- **A clip no longer stops for good after a seek just past what had
  loaded.** Seeking about 10 to 12 seconds past the loaded part could end in
  "Could not play this clip: this clip's parts are too large for the
  browser's playback buffer — use Download". It now plays on.
- **A clip's sound now runs right up to the moment you press Clip.** Your
  PC's sound and your mic reach the clip buffer a moment after the picture
  does (about 0.15 to 0.2 s since the change above, less before it), so a
  clip ended with that moment of silence. Making a clip now waits that
  moment for the sound, then ends the clip exactly where you pressed,
  picture and sound together. The clip appears that moment later.
- **Moving a call to another device no longer leaves your old mute or deafen
  showing.** After **Move here**, or a quick reload that drops you back into
  the call, everyone else kept seeing the mute and deafen icons from before
  until you toggled one, because a device joining a call never said what its
  own state was. It now does, a moment after it joins.
- **Notes: a note holding only a song or a voice note counts it as a file.**
  It said nothing on the All-tasks board, read "Empty note" on its card, and
  was "1 picture" in the trash, the line that says what Delete forever
  destroys.
- **Notes: an attached song's Remove button says "Remove audio file".** Only
  a recording made with **Voice note** is called a voice note, on the button
  and in the question it asks.
- **Notes: a voice note or audio file added with no connection** is a
  download button, saved from this device's own copy, until it has uploaded
  and gets its player. It showed a broken-file warning meanwhile.
- **Pictures, videos and songs you open no longer stay on your phone as
  readable files.** The engine inside the Android app keeps only about 1% of
  the phone's memory for files the app decrypts and writes the rest to the
  app's storage as they are, unencrypted; they stayed there while Púca sat in
  the background and, after the phone closed it, until you opened Púca again
  (a channel of three videos, three pictures and a song left 79 MB of them).
  Now a file is decrypted only while it is on or near the screen, the copies
  kept so that coming back needs no download stay encrypted, and a couple of
  seconds after you switch to another app Púca lets go of everything it is
  not playing, showing in the picture viewer or saving, and those files are
  gone from the phone within seconds (on a test phone, with an avatar on
  screen: none left 5 and 20 seconds after switching away, in three tries
  out of three). Pictures and voice notes in Tasks and Notes are let go the
  same way; they used to stay decrypted until you signed out. Saving a
  message to a note and copying a note no longer leave a readable copy of
  its pictures or videos behind either. On a PC the same files were written
  to disk when Windows ran short of memory, and stayed there for as long as
  Púca kept them in its cache; now they go within seconds of nothing showing
  them. This arrives with the update inside the app. **What it costs:**
  coming back to Púca shows them again from the encrypted copies, with
  nothing downloaded again, but a moment later than before (on a test phone
  a channel's three videos, three pictures and a song were all back about
  1.5 seconds after returning, where they used to be back in under one), and
  going back to a channel of big videos briefly takes more memory while they
  are decrypted again (about 270 to 400 MB for two or three seconds on a
  2 GB test phone, against 150 to 170 MB before; decrypting one at a time
  instead of two made no difference to it). If the phone closes Púca within
  those two seconds, what was on screen is left until Púca next starts (see
  the next point). **Not covered yet:** a picture or recording in Púca Notes
  still waiting to upload, a picture pasted into the message box before it
  is sent, and, on a PC short of memory, the copy a clip's **Download** is
  written from, which can stay on disk for a few minutes after the save.
- **What a crash left behind is removed when the app next starts — this
  part needs the NEW Android app (0.9.834).** If Púca is closed by a crash
  or killed while a picture or video is on screen, that file is still on the
  phone; the new app removes it as soon as it starts again, before anything
  else, even when it only starts to receive a notification. With an older
  app it stays until you next open Púca. Púca Notes' own Android app does
  not do this yet.

## 0.9.833 — 2026-10-03

Poker and Blackjack in voice calls, like Discord's Activities: start one from the rocket button, everyone in the call sees it and can join or watch.
### Added
- **Poker and Blackjack in voice calls, like Discord's Activities.** In a
  call, press the new **Activities** button (the rocket, beside camera and
  screen share; on a phone, behind the arrow on the voice bar) and pick
  **Poker** (No-Limit Hold'em, up to 6 players, 1,000 chips, blinds 5/10) or
  **Blackjack** (6 decks, dealer stands on soft 17, blackjack pays 3:2).
  Everyone in the call sees "<name> started Poker" with **Join** and
  **Watch**, a tile in the call grid and a cards mark beside each player;
  **Back to call** returns to the grid without leaving the call. One game per
  call at a time; anyone in the call can watch.
- **Chips are free and worth nothing.** They belong to that table and nothing
  is kept when it closes. The server deals the cards, so whoever runs it could
  see them; the table says so the first time you sit.
- **On for every server by default.** The owner can turn games off under
  **Server Settings › Overview › Allow games in voice calls**, which ends any
  table and removes the button for everyone at once, with no reload. A new
  permission, **Play Games**, is on for everyone by default; deny it on a role
  or a voice channel. Older apps see none of it.

## 0.9.832 — 2026-10-03

Idle and away dots, Leave or Move here for a call on your other device, pop-out windows for streams, and fixes for SFU channels saying Channel not found and for Notes live updates.
### Added
- **Idle and away.** The green dot beside someone online turns orange after
  10 minutes with no activity on any of their devices, and shows a "zz" after
  an hour. On the Windows app, input anywhere on the PC counts, so someone in
  a game is not idle; in a browser or on a phone, using Púca counts, and
  talking in a call counts everywhere. The server keeps the time, so a phone
  in a pocket still goes idle and then away. The member list, Friends (which
  now updates live), profile popups, the Tasks view and user search all show
  it. New setting: **Settings › Privacy & Safety › Show when I'm idle or
  away** (on by default); with **Show online status** off, nothing is shared.
  Older apps keep seeing plain online and offline.
- **Your call on another device: Leave or Move here.** When your account is
  in a voice channel on one device, your other devices show "You're in
  Lounge on your PC" with **Leave** (ends the call there) and **Move here**
  (moves it to this device without the room hearing you leave). Tapping the
  same channel on the second device moves the call instead of connecting
  both. The device that lost the call says why ("You moved the call to your
  phone"). A PC that was asleep or offline while you did this does not
  rejoin when it wakes, and shows no error popup. Works on mesh and SFU
  channels. On a phone, the bar and the voice panel never cover the end of
  the member list, home or Devices.
- **Pop-out windows (desktop).** Pop out puts each stream in its own Púca
  window, titled with the streamer's name: up to eight at once, kept on top
  unless you turn that off, and resizable up to the whole screen (Windows'
  own picture-in-picture stopped at about 80%). Each window remembers its
  size, place and pin, even if you quit with it open. Closing it, or **Back
  to Púca**, puts the stream back; popping out a ninth replaces the oldest.
  Sound still plays from the app. The web and Android apps keep
  picture-in-picture.

### Fixed
- **SFU voice channels saying "Channel not found".** After any channel had
  been edited, joining an SFU voice channel could intermittently fail until
  the server restarted.
- **Live updates of shared lists in Púca Notes.** A change to a channel's
  list could fail to reach the other people who had it open in Notes until
  they refreshed. The same server fault could make a channel edit fail, or
  leave the sidebar's voice roster stale until its next refresh.

## 0.9.831 — 2026-10-02

Move to works from the member list, profile popups and menus fit every screen, every watched stream stays audible, the speaking ring ignores filtered typing, and Android clip downloads no longer close the app.
### Added
- **Clip sizes before you record.** Settings › Clips, the clip composer and
  Server Settings' *Longest clip* now show what a saved clip will take in
  your clip storage and how many fit, and warn before you record when a clip
  would pass an in-app limit: 64 parts to post, 1 GiB to download, 768 MiB to
  trim. The part count matches how clips are really cut, so a 4K clip longer
  than 10:30 is flagged as too big to post. With *Arm automatically* on, each
  Quality option says what it really records on your monitor. On a 1080p
  screen, 720p 60 fps records 24 fps, and 480p records 24 fps at about
  8 Mbps, more than the 1080p 30 fps default.
- **A 480p 30 fps clip quality** (about 2 Mbps), listed first. It saves memory
  when you arm by hand.
- **Load more in My Devices.** Very large folders open a page at a time with
  **Load more** instead of timing out and stalling every later file action.
  If the folder changes while you page through it, you are told some items
  may be missing, and **Refresh** gives an exact list. The row you are reading
  stays put as more items load. A computer you control needs this update too.

### Improved
- **Move to and the member menus.** Right-click a member, choose **Move to**,
  and the voice channels now open right under it, on desktop and phone.
  Before, nothing visible opened. Anyone with Move Members can move or
  disconnect a member in any voice channel from the member list, even when
  not in voice themselves. The menu fits the window and scrolls, and long
  channel names wrap. The server icon's menu (Notification Settings and the
  rest) now fits a short window and a phone screen.
- **Member profile popup.** Clicking someone in the member list opens a popup
  that scrolls and stays inside the window, so **Manage Roles** is always
  reachable. On a phone it opens as a sheet above the bottom bar.
- **Every stream you watch stays audible across the app**, each at its own
  volume and mute, through your Output Device and Output Volume. While a
  stream is popped out, the small in-app player shows your next watched
  stream instead of a second copy, and it hides when all of them are popped
  out. This works in every browser and on the phone's docked strip. The
  desktop app's log now records whether picture-in-picture works on the
  machine.
- **Attachments in short previews.** Replies, the Replying-to bar, pinned
  messages, search results, Quote and the collection feed show an attachment
  as a file icon and its name, never a long string of text, and the file's
  key is never shown. **Edit** changes only the words and keeps the files.
  Search finds attachments by file name (not spoilered ones), and no longer
  matches every attachment for 'image' or 'file'. The Tasks drag grip is
  faintly visible on desktop before you hover it.
- **Fewer system-wide mouse hooks (Windows).** Púca hooks your mouse only
  while a mouse button is bound as a global hotkey, or during remote control
  with **Stop when I touch my mouse or keyboard** on. Starting and stopping
  remote control no longer waits on the app's main thread.
- **Clip buffer sized to the server.** It never holds more than the call's
  server lets you post.
- **Fullscreen apps on All Displays.** A viewer is now told when a fullscreen
  app is holding the remote computer's pointer.

### Fixed
- **The speaking ring no longer lights for keyboard clicks the noise filter
  removed.** It judged a 5 ms snapshot every 50 ms, so the tiny tick DeepFilter
  leaves of a keystroke could light it although nobody heard anything. It now
  measures about 43 ms of the audio actually sent (after noise suppression,
  gain and mute) and still lights on the first loud tick, so quiet talkers
  light as promptly as before. Noise the room really does hear, such as typing
  in Off, Standard or RNNoise mode, still lights it.
- **Android: downloading a clip no longer closes the app.** Large clips and
  files are written in pieces as `<name>.part` and get their real name in
  Documents/Puca only when complete. On Android 10 and older, refusing storage
  access no longer asks twice or removes an earlier export.
- **Desktop app: drag files onto a chat** where you can send messages. Before,
  the drop did nothing. A link dragged in from another app can no longer
  replace Púca with a web page.
- **Púca Notes (Android) no longer says 'A new Púca Notes app is available'
  after every update.** It asks only when a newer app brings something an
  update cannot. A closed strip stays closed (including when the offered app
  is older than the one you closed it for), and **Check for updates** does not
  bring it back. The Version row shows the installed app, for example
  '0.9.831 (app 0.9.827)'.
- **Phones: swiping between panels with a member's profile open** no longer
  moves the panel underneath and leaves the profile floating.

## 0.9.830 — 2026-09-30

Púca no longer turns your microphone down in Windows.
### Fixed
- **Púca no longer turns your microphone down in Windows.** With **Auto
  gain control** on (the default), the desktop app's built-in browser
  applied its own volume advice to the Windows input level of the
  microphone you called with, and could leave it very low: 7.8 % was seen on
  three microphones, one of them a headset that then barely picked anything
  up. The desktop app now never changes a Windows microphone level. Auto gain
  still evens out your voice inside Púca, and noise suppression and echo
  cancellation are unchanged. A microphone that was already turned down stays
  where it is: set it back in Windows (Settings → System → Sound → your
  microphone → Input volume). Each call now writes every microphone's Windows
  level to `puca.log` when it starts, whenever one changes, and when it ends,
  with a warning if one ended the call at a different level.

## 0.9.829 — 2026-09-30

Invite links can open the desktop app, invite links open Púca's own join screen, and Share shows it worked the moment you click.
### Added
- **Invite links clicked outside Púca can open the desktop app.** An invite
  link clicked in another program opens the invite page in your browser,
  which on a Windows PC now offers **Open in the Púca app** beside
  **Continue in the browser**. The desktop app comes to the front on **Join
  a Server** with the invite looked up — it never joins by itself, and a
  signed-out app keeps the invite until you sign in. **Always open invites
  in the app** remembers the choice in that browser. An invite for a
  different Púca server than the one the app uses says so instead of being
  looked up, and one the app cannot check (its server not answering, or
  publishing no web address) says *that*, with **Try again** when asking
  again can help. Both desktop installers now register Púca's `puca://` links
  for your Windows account, and uninstalling removes them. Some programs'
  built-in browsers (Steam's overlay, for one) refuse to open other apps:
  use **Continue in the browser** there, or open the link in your normal
  browser.

### Improved
- **Share shows it worked the moment you click.** After you pick a window,
  Windows' capture waits for that window to draw its first frame before the
  stream can start, which took about four seconds with a game in the
  background. The Share button now turns on as soon as you click it, pulses
  while the stream starts, and says **Starting your stream…**, so it no
  longer looks as if nothing happened. Cancelling the picker turns it back
  off. The time itself is Windows' and Púca cannot skip it: each go-live's
  `go-live` line in `puca.log` shows it as the picker step.

### Fixed
- **Invite links open Púca's join screen.** Clicking an invite link to the
  server you are signed in to — in a message, a link preview or a note — now
  opens Púca's own **Join a Server** screen with the invite already looked
  up, in the desktop app, the Android app and the web app. Before, the
  desktop app sent it to your browser, where the web app opened instead, and
  the web app opened it in a second tab. Whatever you had open stays where it
  was behind the screen. An invite link to any other site still opens in
  your browser.
- **The invite of a server you are already in takes you to it.** Before,
  **Join Server** on it put a server with no name in the rail, and drawing
  that crashed Púca to its error screen until a reload.
- **Links in the Android app open your browser the way links in notes do.**
  A link in a message, a link preview or Settings now goes to your browser by
  the same route a link in a note already takes, and so does every link in
  Púca Notes' own Android app.
- **A link to `https://localhost` in the Android apps says why it cannot
  open.** On the phone that is the app's own address, and following it
  would reload the app in place — in Púca, dropping any call.

## 0.9.828 — 2026-09-29

Send diagnostics to the server owner in one click, and going live logs where its time goes.
### Added
- **Send diagnostics to the server owner.** When a call or stream misbehaves,
  **Settings → Advanced → Send diagnostics to the server owner** (or the
  voice panel's right-click menu) sends a report to the owner of a server
  you are in, as a file in an encrypted direct message. It holds what
  **Copy diagnostics** measures and, in the desktop app, the whole app log:
  call and stream quality over the last hours, with the rotated files too,
  so nobody has to dig `puca.log` out of `%LOCALAPPDATA%`. You pick which
  server's owner (the one you are in comes first) and can add a note. No
  messages, passwords or addresses are included, and the Windows account
  name is removed from any file path before it leaves your computer.

### Improved
- **Going live writes where its time went.** Each screen share now logs one
  `go-live` line in `puca.log`: how long the picker took, when the window got
  focus back, and each step after it (the shared window's app, starting its
  audio, the server's answer, publishing). A slow go-live can then be traced
  to the step that took the time.

## 0.9.827 — 2026-09-29

Checklist headings show as headings, a copied answer pastes with its headings, new notes go to the top, and a new note from MacroDroid opens with the keyboard up.
### Improved
- **Headings in a checklist show as headings.** The section titles of a
  pasted checklist ("## Before you start", or a line such as "Optional
  extras:" inside the list) now land as headings: bold, a step larger, with
  no checkbox, no due time and no subtasks. They are never ticked and never
  counted, so the "3/10" on a card or a tab, **Completed**, **Uncheck all**,
  **Delete checked**, **Reminders** and the calendar see only the steps.
  Before, each one became one more item to tick ("Before you start:"). To
  make one yourself, start an item with `## `, or use **Turn into heading**
  on a row; **Turn into item** turns it back. An item with a due time asks
  first, because a heading has none, and a ticked one is unticked on the
  way. A heading that turns up with a time anyway (one an older version
  gave it) shows a single **Remove due time** button, so it cannot remind
  you with nothing on screen to stop it. Only a line that is nothing but a
  heading becomes one: a pasted list line such as "- # of guests", a
  `# comment` inside a code block, and whatever the calendar or an `.ics`
  import adds stay items, `#` and all. A heading is edited, dragged and
  deleted like any row, and stays at the top of the list's nesting: the
  steps after it are its section, not its subtasks. **Copy as text**,
  **Export** and **Send to Púca** write it as a Markdown `## ` section,
  **Hide checkboxes** as a `## ` line that **Show checkboxes** turns back
  into a heading, and **Make a copy** keeps it. The paste question lists
  headings as headings and says what it will add ("Add 6 items and 1
  heading"). In Púca Notes, Púca's Tasks view and every checklist channel,
  on the PC and the phone alike. A heading is kept as the item's own text,
  sealed like any other, so nothing changed on the server — which also
  means an older version of Púca shows it as an item reading "## Before you
  start", and a count taken before a list's items have loaded (a tab not
  opened yet, a note in the trash, a tab whose list was changed on another
  device since you last opened it) still includes its headings.
- **A checklist copied off the page keeps its title and headings.** Select
  an assistant's answer (or a list on a web page) and copy it, rather than
  using its Copy button, and the copied text has lost its `#` and `- [ ]`,
  so it used to paste one item per line: the chatty intro, the title and
  every heading each one more box to tick. A paste now also reads the
  formatting the clipboard carries beside the text (its headings, list
  items and checkboxes), so it lands exactly as the Markdown would have: the
  title, the headings as headings, the steps. Text that is already Markdown
  with its own headings (copied out of a code editor, or with the Copy
  button) is read as it was written, and a selection of one of Púca's own
  lists pastes back with its headings. Anything that is not a
  checklist pastes as it always did. The formatting is only read, never
  shown or run, and one too big or too tangled to read in a moment is not
  read at all, so no paste can freeze the app. Everywhere a checklist can
  be pasted: the Notes composer, an open note, Púca's Tasks view and every
  checklist channel.
- **A new note goes to the top.** In Púca Notes, a note you make now
  appears first, directly under your pinned notes, instead of at the end:
  from the composer, a share, a pasted checklist, the calendar's **New
  note…** and a calendar imported into a new note, **Make a copy**, and
  **Save to Notes** in a conversation. Púca's Tasks view does the same for
  **New list**, typed or pasted, and for a calendar imported into a new note
  on its **Calendar** tab: the new list is the first tab after your
  favourites (an imported one now shows on the bar straight away, not only
  after **Refresh** or leaving Tasks). Your pinned notes stay where they
  are and the others keep their order, a pin or a move you have just made,
  here or on another device, included. It is the one saved order both apps
  share, so the note is still at the top after a reload and on your other
  devices, and a note made offline takes its place there when it syncs.
  Sorting by **Title**, **Newest** or **Edited** is unchanged.
- **A new note from outside Púca Notes opens ready to type.** On Android,
  a new note or list opened by a long-press shortcut, the quick tile, the
  widget, **Open Púca Notes to**, or an app such as MacroDroid or Tasker
  sending the shortcut's intent now opens with the keyboard up: a note on
  its text, a list on its first item, whether the app was closed or already
  running. Before, the composer opened with the keyboard down (and a new
  note on its title), so you had to tap before you could type. A drawing
  or a photo opens without the keyboard, even right after a list that had
  it up, and so does a new note that had to wait for you to sign in or that
  opens behind the *Install the new Púca Notes app* screen.
  The intent to send (action, app, and the one word that picks a note, a
  list, a drawing, a photo or Reminders) is in the Púca Notes guide.
  **Install the new Púca Notes app once, from the download page, for the
  keyboard:** an older one takes this update over the air and opens on the
  same field, but the keyboard still waits for a tap.

### Fixed
- **A pasted note copied with Copy as text gains no extra first item.** A
  note that was pinned, labelled or shared in a channel is copied with a
  line under its title ("pinned · labels: work"), and pasting it back made
  that line an item to tick. It is now read as what it is and left out.
- **A title or heading that ends in a hash keeps it.** "# Learn C#" pasted
  as a checklist named the note "Learn C", and a "## Learn C#" section lost
  its "#" the same way. Only Markdown's own closing hashes, after a space,
  are dropped now.

## 0.9.826 — 2026-09-29

Púca Notes inside the desktop app, checklists pasted into Tasks and open notes, Refresh in Tasks, and Púca Notes on Android can open straight to a new note.
### Added
- **Púca Notes inside the desktop app.** On the PC, the rail's **Tasks &
  notes** button now opens Púca Notes in Púca itself: the notes grid, the
  composer, search, labels, reminders, the calendar, the trash and picking
  several notes at once, for the account you are already signed in with.
  Before, the desktop app had only the Tasks view, and Notes meant a
  browser tab and a second sign-in. Going to a channel or a conversation
  keeps your place in Notes: an open note stays open, edits made offline
  keep going out, and a delete's **Undo** is still there if you come
  straight back. Press the button again to go back to the channel or
  conversation you last had open, or to the home screen if there is none. The
  Tasks view is still on the home screen's **Tasks**, and **Saved to …**
  after keeping a message in a note now opens Notes. **Export notes as
  Markdown** and **as JSON** open the Save As dialog, so you choose where
  the file goes. In the full and the Lite desktop app alike; the web app and
  the phone apps are unchanged.
- **Open Púca Notes straight to a new note.** In the Android app, the account
  menu's **Open Púca Notes to** can start the app on **A new note** or **A
  new list**, ready to type in, instead of on your notes. It applies when the
  app starts, and when you come back to it after five minutes or more with
  nothing open; a shortcut, the quick tile, the widget, a share or a reminder
  tap still goes where it was going, and a quick switch away and back leaves
  the app as it was. It is kept on that phone only, and closing the composer
  untouched saves nothing. The web page and the desktop app are unchanged.

### Improved
- **Refresh in Tasks.** The circling arrows at the right end of the tab
  bar read your lists again, with the list you have open, the cards on
  **All tasks**, **Calendar**, **Reminders** and the trash, so a change made
  on another device shows without leaving Tasks and coming back. Anything
  you type, tick or restore, just before or while it reads, is saved first
  and stays as you left it. Checklist channels already update on their own.
- **Paste a step-by-step checklist into Púca's Tasks, and into an open
  note.** An assistant's answer (or any list) pasted into **Add a task…**,
  a checklist channel's **Add an item…**, or a note that is already open in
  Púca Notes now becomes one clean item per step, in order, without the
  numbers, bold marks or the "Here's how:" line. The checklist's own
  heading names a new list or an untitled note, and a section heading
  inside it stays as an item of its own, so the grouping survives. Pasted
  into the **New list** name, it makes the list with the steps in it, named
  after what you had typed there, else the checklist's heading, else its
  first step; pasted into an open note's title, it adds the steps and names
  a note of yours that has no name yet. The question says when it will make
  a list or rename the note, and with what name.
  Before, only a new note in Púca Notes read a paste this way: an open note
  split it line by line, keeping the intro, the closing sentence and the
  bold marks, and Tasks took the whole paste as one long line. It still asks
  first (**Add N items**, **Add as one item** or **Cancel**), nothing is
  added until you answer, pressing Enter while it asks does nothing, and one
  paste adds at most 200 items (the question says so when there were more).

### Fixed
- **Adding several tasks in a row in Tasks shows all of them.** A task added
  while the one before it was still saving could replace it on screen until
  you switched lists, one added while the list was reloading could vanish
  the same way, and a task, item or list the server refused failed without a
  word. Now every one stays, and a refusal says what went wrong, with your
  words still in the box to try again.
- **A checklist someone else is adding to updates in place.** Each item
  another member added swapped the whole checklist for "Loading…" and closed
  any item you were in the middle of editing, so a pasted list of fifty did
  that fifty times. Now it refreshes without leaving the screen, and a burst
  of changes is read together. With the side panel open, switching channels
  quickly could also leave the last channel's checklist showing; it no
  longer does.
- **Snoozing from the Púca Notes calendar is one snooze.** Each tap sent the
  snooze twice, and the two could disagree about when Tomorrow is, so the
  item sometimes woke at 9:00 instead of the morning time you chose. It now
  uses your morning time, once.
- **A calendar export the PC cannot save now says why.** When **Export
  .ics…** could not write its file on the desktop, for example into a folder
  you may not write to or onto a drive that is not ready, the Tasks view's
  and Púca Notes' calendars said only "Export failed". They now show the
  reason Windows gave, and so does Notes' **Export notes**.

## 0.9.825 — 2026-09-28

Change your stream's resolution and frame rate while you are live, and a step-by-step list from an assistant goes into Púca Notes as a checklist.
### Improved
- **Change your stream's resolution and frame rate while you are live.**
  The arrow beside **Stop Sharing** (or right-click your own stream, **Stream
  Quality**) now changes the stream that is already going out, up as well as
  down, straight away and without dropping anyone watching. Before, the only
  way to raise it was to stop sharing and start again, and the only live
  change was the step down Púca offers when your computer struggles. The
  choice is remembered for your next share. A share sent at several sizes
  (Settings → Advanced → Screen sharing) keeps its sizes until the next
  share, because each one is fixed when it starts.
- **A step-by-step list from an assistant goes into Púca Notes as a
  checklist.** Share the answer to Púca Notes on your phone, or paste it into
  a new note's title or first item, and it arrives as a checklist of the
  steps, titled from the list's heading. Numbers, bold marks and the "Here's
  how:" line are left behind. Before, a share came in as one note of raw
  Markdown, and a paste split line by line with the marks still on. Nothing
  is saved until you press **Done**.

## 0.9.824 — 2026-09-28

Going live takes three clicks with the game's sound, stream audio and sounds follow your Output Device, and voice channels get their own Connect, Speak, Video and Stream permissions.
### Added
- **Voice channels have Connect, Speak, Video and Stream permissions of their
  own.** Edit Channel > Permissions on a voice channel now lists them, so you
  can stop a role joining, speaking, turning on a camera or sharing in that
  one channel without changing the role everywhere. Turning Video or Stream
  off stops the next camera or share; one that is already running carries
  on until it is stopped. Someone who may not
  join a voice channel is now told exactly that, before being asked for a
  microphone, instead of being told they are not a member of the server.

### Security
- **The server and the LAN waker use a current web library too.** 0.9.823
  moved the sign-in-screen service off an old version of its web library
  that carried a published denial-of-service flaw; the server's own outbound
  requests (to Google for phone wake-ups, and to the voice server) and the
  LAN waker's token renewals were still on it. Both now use the current one,
  and the flaw is gone from every part of Púca. Nothing changes in how they
  connect; their logs keep saying why a request failed (refused, name not
  found, certificate rejected, timed out), which the new library no longer
  does by itself. Server and waker only: no app update is needed for this.
- **Self-hosting: the maintenance scripts no longer trust the install
  folder.** The backup, restore and health-check scripts run as the
  administrator, but the folder they worked in belongs to the Púca service
  account. Had that account ever been taken over, it could have swapped a
  log, a counter file or the backups folder for a link and made the next
  run overwrite or change files anywhere on the server. They now refuse to
  write through such a link, keep the health check's counters in a folder
  only the administrator can write (`/var/lib/puca-ops`), take a local
  restore drill's backup only from a folder only the administrator can
  write, and unpack restored attachments somewhere private before moving
  them into place. The setup guide now installs the scripts into
  `/usr/local/lib/puca-ops` instead of the install folder; `deploy/ops/README.md`
  says how to move an existing install. Logs stay where they were.
  Installs that use the shipped service file were not exposed in practice:
  it already stops the server process writing to that folder.
- **Turning Speak off now actually silences someone.** In ordinary voice
  calls the Speak permission did nothing: a member whose role could not speak
  was still heard by everyone. Now the server tells everyone in a call who may
  speak, and Púca refuses to play anyone who may not, straight away when it
  changes in the middle of a call. On channels using SFU mode the voice server
  also takes that member's microphone away, whichever version of the app they
  run. In ordinary calls it is the listener's app that refuses, so update
  everyone: someone still on an older version can hear a denied member who is
  also on an older version. Speak does not cover screen-share audio; deny
  Stream as well to silence someone completely.

### Improved
- **Going live takes three clicks, with the game's sound.** **Share Screen**
  now opens the picker straight away with your last resolution, frame rate
  and audio choice: pick the game's window and you are live. Before, a
  settings dialog came first, and after the picker a list asked which apps'
  audio to stream with the game not ticked, because Púca guessed the game
  from window titles that the desktop app never actually saw. It now finds
  the app from the shared window itself, so the right audio is chosen every
  time with nothing to tick. The list still appears when you share a whole
  screen. The settings are one click away, on the arrow beside **Share
  Screen**. Desktop app.
- **Add or remove a stream's audio while you are live.** **Stream audio
  sources**, beside **Stop Sharing**, adds another app's sound to your
  stream (music alongside the game, say), removes one, or changes its
  volume, without restarting the stream or dropping anyone watching.
  Desktop app.
- **Stream stats.** Right-click any stream and choose **Show Stream Stats**
  for a live readout: resolution, frame rate, video and audio bitrate, the
  codec and whether it is handled in hardware, packet loss, dropped frames
  and round trip. On your own stream it shows what you are sending and what
  is holding it back: the CPU, the connection, or nothing.

### Fixed
- **Removing someone from a call works after the server restarts.** The
  server only knew who was in a voice call from events it had seen since it
  started, so after a restart, anyone already in a call could not be removed
  by a kick, a ban or a permission change, and the call counted as empty
  when deciding whether more people could join. It now asks the voice server
  who is there at startup, and again every few minutes (which also repairs
  any update it missed), and checks each person it learns about the way it
  checks anyone joining - so someone removed from the server while it was
  restarting is taken out of the call too. This needs `LIVEKIT_API_URL` set to the voice server
  the server should manage - `http://127.0.0.1:7880` when it runs on the same
  machine, as in the standard setup; the server says so at startup if it is
  missing. See `.env.example`.
- **A busy server is no longer mistaken for a broken or revoked machine.**
  When the server was too busy to hand out a sign-in challenge, the LAN waker
  and the sign-in-screen service both reported an unreadable reply, and the
  waker told you to re-enrol it after any server error. They now say the
  server was busy, give its reason, and try again. Re-enrolling is only
  suggested when the server actually refuses the device.
- **Log lines no longer contain long runs of spaces.** A handful of messages
  (the waker's refusal lines, two server warnings, the app's version-mismatch
  warning, a remote-control notice) had stray spacing in the middle.
- **The server's log says whether removing someone from a call worked.**
  After a kick, ban or permission change, it used to report the person as
  removed from the voice server even when that failed. It now says so only
  when the voice server confirms it.
- **Stream audio and notification sounds use your chosen Output Device.**
  Settings > Voice & Video > Output Device used to apply to voice only. The
  sound of a stream you were watching, notification sounds (join and leave,
  mute and deafen, streams starting and stopping, messages, mentions,
  people's custom join clips) and the preview of your own join clip all
  played on the system's default device instead. So if you picked a
  headset, they could come out of your speakers, or out of whatever else
  was the default at the time, like a TV. They now follow the device you
  chose and move when you change it. So do the players for video and audio
  attachments in chat and Tasks, clips posted in chat, the clip preview
  before you post, and voice notes in Púca Notes on the web. If the chosen
  device is unplugged, all of these fall back to the default, and they move
  back when it returns, the same way voice does. (The Púca Notes Android app
  has no Output Device setting, so it always uses the default.) Switching
  the Output Device quickly, or a device reconnecting in a burst, could also
  leave voice on the wrong device. That is fixed too.
- **A kick or ban always takes effect in calls.** If the moderator's app
  closed or lost its connection at the wrong moment, the person could stay in
  the server's calls and channels until the next permission change. Removing
  them from calls now starts the moment the kick or ban is saved, and a
  voice server that has stopped answering can no longer hold it up for more
  than a few seconds. A ban that fails part-way is now undone and reported,
  instead of half-applied.
- **Members who may not speak can join SFU-mode calls again.** On a channel
  using SFU mode, anyone whose role had Speak turned off could not join the
  call at all ("failed to publish track, insufficient permissions"), so they
  could not even listen. They now join to listen, are never asked for their
  microphone, and the voice panel says "Voice Connected · can't speak". If
  Speak is taken away in the middle of a call their microphone closes; if it
  is given back, they are told to rejoin to use it.
- **Output Volume applies to every stream you watch.** Settings > Output
  Volume turns everything down together. A stream watched in the small
  player over chat ignored it and played at full volume, as did a stream on
  a device that plays it without Web Audio. In the full stream view, moving
  a stream's volume slider or unmuting it briefly aimed past it too. All of
  them now follow it, and a change to it reaches a stream already playing.

## 0.9.823 — 2026-09-26

Stream diagnostics now cover the sending side, and the sign-in-screen service moves to a current web library.
### Improved
- **A slow or choppy stream now explains itself in the log.** A stream that
  arrives at 22 frames a second with nothing lost on the way was decided on
  the streamer's computer, and until now nothing there said why. Once a
  minute during a call, the desktop app's log now records, for each video you
  send, the frame rate you chose, how many frames a second actually reached
  the encoder, how many were sent, at what size, whether the computer was
  lowering the picture to keep up, and whether the graphics card or the
  processor was doing the encoding. So "the screen only changed 22 times a
  second" and "the computer dropped frames" are no longer the same thing in
  the log. Calls that go directly between people, not through the server, are
  now covered too, for incoming video as well as outgoing.

### Security
- **The sign-in-screen service uses a current web library.** The Windows
  service that keeps a computer reachable at its sign-in screen talked to
  your server through an old version of its web library, which carried a
  published denial-of-service flaw in a part it never used. It now uses the
  current one, and the flaw is gone from the desktop app entirely. Nothing
  changes in how it connects. When it cannot reach your server, its log now
  says why (refused, name not found, certificate rejected, timed out)
  instead of only that it failed. After updating, open Púca and choose
  **Update the service** when it asks.

## 0.9.822 — 2026-09-26

Guessing an unattended passphrase is now slow, and remote file access never offers the disk's own system files.
### Security
- **Guessing an unattended passphrase is now slow.** The passphrase is the
  second lock on unattended access, after your account password. Each try
  was already single-use, but nothing limited how quickly someone could keep
  asking, so whoever had your account password could guess the passphrase as
  fast as their connection allowed. Now, after five wrong passphrases in a
  row, the computer makes them wait 30 seconds, and each further miss doubles
  the wait, up to 15 minutes. The right passphrase clears the count. If it is
  you who mistyped, the remote screen says how long to wait.
- **A correct passphrase can no longer be lost on the way in.** Both ends of a
  remote-control session share one key, so a relay could send the computer
  one of its own messages back. The computer ignored it, but still counted it,
  and could then discard the controller's real passphrase proof as a repeat.
  It now refuses its own messages outright.
- **Remote file access never offers the system's own `$` files.** The disk's
  internal files (such as `$MFT`) and Windows' servicing folders at the top of
  each drive are now refused, like the page file already was. And every
  refused write now appears in the file-access log, including one refused
  before any file was opened.
- **The sign-in-screen service checks device signatures strictly.** It now
  refuses the special "weak" keys that can appear to sign anything. The key
  it checks against is made on your own device, so this closes a door nobody
  could open today.

## 0.9.821 — 2026-09-26

A clip buffer can no longer keep recording after it has been switched off: the app checks once a minute and stops any capture nothing owns.
### Fixed
- **A clip buffer can no longer keep recording after it has been switched
  off.** The desktop app records clips with a screen and sound capture that
  has no "you are being recorded" bar of its own; the only signs that it is
  running are the app's own clip status and the badge next to your name. If
  that capture ever outlived the buffer that owned it, it kept using the
  graphics card and the processor with nothing on screen to say so, and
  switching the buffer back on failed with "Already capturing video", until
  the app restarted. The app now checks once a minute, stops any such
  capture within two minutes, and writes a line in its log saying it did.

## 0.9.820 — 2026-09-26

Sitting in a voice call costs far less: no more redrawing the window 165 times a second for speaking rings and LIVE badges, and one person talking no longer redraws the whole app. The clip buffer hands frames over as raw bytes, and calls now keep a minute-by-minute health line in the log.
### Fixed
- **Sitting in a voice call costs far less.** Measured in a six-person call
  on the integrated graphics the desktop app uses: its graphics load fell
  from about 18% to under 2%, and the processor time it needs by about 60%. The speaking rings, the LIVE badges and the "watch" buttons
  pulsed forever in a way the graphics card cannot do cheaply, redrawing the
  window 165 times a second on a 165 Hz screen for as long as anybody talked
  or streamed. Speaking rings are now a steady ring that switches with the
  voice, and LIVE badges pulse three times when they appear, then hold still.
  And every time somebody started or stopped talking, the whole app used to
  redraw itself, messages included; now only that person's row does. On a
  laptop or a PC whose graphics chip also runs the screen, this is the
  difference you are most likely to feel during a long call.
- **The clip buffer costs the app less while it records.** Every recorded
  frame used to reach the app as text: converted to base64, wrapped, handed
  over and converted back on the app's main thread, about 1.3 MB a second
  for as long as the buffer was armed. Frames now arrive as raw bytes and go
  straight to the recorder. Clips themselves are unchanged.
- **Spinners no longer jump.** Two different spinning animations shared one
  name, so whichever loaded last knocked the other one half its height off
  centre. The same kind of clash affected a few pulsing indicators.
- **"Copy diagnostics" no longer gets stuck on "Measuring…".** A step that
  never answered — most often the clipboard, when its permission prompt
  opened somewhere you could not see it — kept the report waiting forever.
  Every step now gives up after a few seconds and the report says which one
  did not answer, and the rest of it is still copied (or printed to the
  developer console when the clipboard refuses).

### Added
- **A health line in the log during calls.** Once a minute while you are in
  a call, Púca writes one line to its log file: how any stream you are
  watching is arriving, how each incoming voice is holding up (buffering,
  gaps, speed-ups), how responsive the app itself is, its memory, and the
  noise filter's and clip buffer's state. It contains no names or message
  content. If a call ever degrades after hours, the log already holds what
  changed, instead of the evidence being gone by the time anyone looks.

## 0.9.819 — 2026-09-25

Clips no longer come back with choppy audio; switching screens in remote control shows the new screen; and a round of fixes so offline and two-device edits in Púca Notes no longer duplicate, drop or overwrite notes, pictures, recordings or ticks, and sessions end when they say they do.
### Fixed
- **Clips no longer have choppy audio.** A clip saved while the buffer was
  armed automatically could come back with its sound broken up: short
  stretches cut out or padded all the way through, and your microphone
  wavering in pitch, although it had all sounded fine live. Your computer's
  sound and your microphone now play through a clip as one continuous
  track, still lined up with the picture. The desktop sound capture also no
  longer falls behind when the computer is busy (a game, say), which could
  lose moments of sound outright.
- **Ticks made on an out-of-date screen are caught in more cases.** A tick
  could still end a repeat another device had just set up: if the repeat was
  saved in the same moment as the tick, if you had edited the item's text
  (or its pictures, due time or snooze) on this device first — offline, or
  before the list reloaded — or if you had added an item to the list since
  it last loaded. Each of those is now refused with *refresh and try again*
  (or listed as not saved, for a change queued offline). The same goes for
  moving a repeating item on to its next time after its repeat was removed
  on another device, which used to put the repeat back, and for ticking an
  item after another device moved something with a repeating item inside it
  under it.
- **Switching screens in remote control shows the new screen, not the old
  one.** Switching to a screen where nothing was moving could keep showing
  the screen you had just left, while your clicks already landed on the new
  one, until something on it happened to redraw. The old picture is no
  longer sent: the new screen appears as soon as it draws, and a screen that
  stays completely still is prompted to redraw within about a second (and
  again whenever your device asks for a fresh picture). The
  same holds when a display change moves the session onto a different
  screen, including when the screen you were watching sleeps or is
  unplugged and another one takes its place.
- **Switching to All Displays no longer blacks out the screen you were
  on.** Zooming back out to All Displays in remote control, or picking it
  from the screen list, could show the screen you had just been watching
  as a black rectangle beside the others, if nothing on it was moving,
  until something there happened to redraw. It now keeps the picture you were already looking at. If that
  picture cannot be used (just after a display change, say), the screen is
  prompted to redraw within about a second, the same way a switch to a
  still single screen is, instead of staying black until something on it
  changes.
- **"Stay signed in" now ends when it says it does.** A session renewed in
  its last month used to get a fresh 30 days, so a year-long sign-in could
  last until about day 395 (and an ordinary 30-day one until about day 31).
  Every renewal now stops at the cap: a year after you signed in with the box
  ticked, or 30 days without it, the password is asked for.
- **An expired session is no longer quietly extended.** A request that
  arrived in the minute after your session expired could renew it for another
  day (or month). That request is still served, but the session is not
  renewed: it ends and the sign-in form appears, as it always said it would.
- **Signing out one session, or revoking a device, always reaches it.** If
  the server hit a database error at the exact moment of a sign-in (or of a
  device's own sign-in), it used to let you in anyway with a session that
  "Sign out" and "revoke device" could not reach, only "Sign out of every
  device" or a password change. It now refuses that one sign-in instead; try
  again and it goes through. A computer signing itself in with its own key
  retries on its own within a minute, and does not report the server as having
  refused it.
- **A device revoked while it was connecting is really signed out.** A
  device you revoked at the moment its connection was identifying itself could
  stay connected as that device until it disconnected; it is now refused or
  hung up.
- **A tick made on an out-of-date screen no longer ends a repeating
  reminder.** If you ticked an item while offline (or on a screen that had
  missed an update) and meanwhile another device gave it — or something
  under it — a repeat, the tick used to complete it and its reminders
  silently stopped. Now the server refuses that tick: you see *refresh and
  try again* (or, for a change queued offline, it is listed as not saved)
  and can tick it again on the up-to-date note. The same goes for ticking a
  repeating item on to its next time with an old copy of its repeat rule,
  which could overwrite a change made on another device. Another device
  changing the date, repeat, tick or place of any dated item under the one
  you tick counts as a change, since the server cannot see which dates
  repeat; a change to its text, pictures, due time or snooze does not, your
  own edits on this device never do, and after a refusal the list reloads
  so you can tick again.
- **Live updates recover after a database restart.** When the server's
  connection for change notifications dropped, Púca Notes kept showing a
  "live" note that no longer updated — with the 30-second refresh off —
  until you switched away and back. Every open note is now told to reload
  as soon as the server is listening again — and on a server whose idle
  connections are cut every few minutes, changes keep arriving at once
  instead of up to 30 seconds late.
- **Signing out and in as someone else no longer mixes your note colours and
  labels.** A colour/label sync still running when one person signed out of
  Púca Notes or Púca (neither reloads the page) could finish after the next
  person signed in on the same browser, copying the first person's labels,
  colours, archive flags and reminder times into the second person's notes,
  and from there to their other devices. It could also leave the first
  person's last-synced labels in the browser's storage after the sign-out had
  cleared them. A sync now stops as soon as the account it started for is no
  longer the one signed in, and one that fails after that no longer shows
  the next person a false "offline" or error.
- **A fast swipe between Púca Notes' lists moves one list, not two.** A swipe
  that went past half-way and was then flicked could carry on past the next
  list and land on the one after it. Every swipe now stops on the next list,
  however fast, the way Google Tasks moves between lists; tapping a tab or a
  label in the rail still goes straight to that list.
- **The grid/list button in Púca Notes now does something on a phone.** On a
  phone or a small tablet the notes were always one column, so the button at
  the top right only swapped its own icon. Grid view is now two columns, like
  Google Keep, and list view one. Drag-to-reorder lives in list view there, as
  it already did on a computer; in grid view the card menu's *Move* items do
  the same job.
- **A voice note made with no signal keeps its recording.** Recording a clip
  in *Take a note…* and pressing Done while offline (or while other changes
  were still waiting to sync) saved the note without the recording and said
  nothing; the clip was gone. It is now encrypted on the device and sent with
  the note when the connection returns, like a photo. A note that is only a
  recording is called "Voice note" rather than "Untitled note".
- **A note whose save timed out is no longer made twice, or left with broken
  pictures.** If the connection dropped just after the server had saved a new
  note, Notes said it couldn't save it, deleted the uploaded pictures the saved
  note still pointed to, and pressing Done again made a second copy. Now the
  pictures are only deleted when the server definitely refused the note, and
  pressing Done again on the same draft finishes the note that was saved
  instead of making another. The same holds for *Make a copy*, for pictures
  added to a note, for pictures waiting to sync, and for *Save to Notes* in
  Púca. On a server that has not been updated yet, pressing Done again still
  makes a second note, as it always did, but the two never share pictures, so
  deleting the extra one can never break the one you keep.
- **Text typed offline no longer silently replaces newer text from another
  device.** If you edited a note's text with no connection while the same
  note's text was changed on another device, your offline version used to
  overwrite theirs when the connection came back, with nothing to say so. Now
  the note keeps the other device's text, and yours is kept as a new note
  beside it, "*title* (offline copy)", with a message telling you. Text you
  go on typing into that note goes into the same copy rather than a new one
  each time. Your own earlier changes to the note on the same device never
  count as a clash.
- **A save that gets no answer no longer duplicates a note, loses your words
  or breaks a picture.** When the connection dropped just as the server saved
  something: a photo or drawing added in Púca's Tasks view had its upload
  deleted although the note had saved it, leaving a broken picture for good
  — it is now kept, and you are told it may or may not have been saved.
  Pressing Done again on such a note in Notes with no connection (or while
  other changes were still waiting) queued it as a new note, so it could be
  made twice; that press now says the note may already have been saved and
  keeps your draft for when it can be sent. Text typed offline whose earlier
  "(offline copy)" had since been deleted for good was dropped; it now goes
  into a new copy. And a new copy whose save got no answer was made again on
  every retry; it is now made once.
- **A colour-and-label choice left waiting at sign-out no longer touches the
  next account.** Pressing *Keep this device's* or *Use the server's copy*
  while an earlier sync was stuck, then signing out, could run that choice
  for whoever signed in next on the same browser — and *Keep this device's*
  then replaced their colours, labels, archived notes and reminder times on
  every device with this browser's nearly empty copy. A sync now belongs to
  the sign-in that asked for it, and does nothing once you have signed out.
- **Two devices adding pictures to one note at the same moment no longer lose
  one of them.** When two phones synced pictures into the same note at once,
  or a picture was removed on one device while another added one, the second
  save could silently drop the first device's picture for good. Each save now
  checks that the note has not changed since it looked, and if it has, adds or
  removes its picture on top of the other device's change. *Save to Notes* in
  Púca no longer drops a picture or a paragraph added elsewhere while its sheet
  was open.
- **Self-hosting: the backend migration check no longer passes a database it
  could not read.** `dual-ship.sh backend`, and the rollback check
  `DUAL_SHIP_PREFLIGHT_ONLY=1`, printed "migrations byte-match" when the read
  of a host's migration history failed outright (postgres down, a `DB_NAME`
  in `hosts.conf` naming no database, ssh unreachable), because a failed read
  looked like an empty history. They now refuse and say the history could not
  be read. A freshly provisioned host with no migrations yet still passes, with
  a note, and is reported as "nothing to compare" rather than a byte-match. A
  host with a backend installed but no migration history in `DB_NAME` is
  refused: either that is the wrong database or the backend has never started
  against it, and the message names both.
- **Self-hosting: a phone update is only reported shipped when the download
  host serves the signed bundle's exact bytes.** The three mobile update
  channels (`dual-ship.sh mobile`, `mobile-lite`, `mobile-notes`) accepted any
  HTTP 200 at the bundle's address, so a download host serving other bytes
  there read as a successful ship while every phone refused the update. They
  now compare the served file's SHA-256 with the bundle, as the installer and
  APK uploads already did — and the status too: the right bytes answered with
  a 404 or 500 (which the phone's downloader refuses) no longer pass.
- **Changing your password says what it does not do.** A new password signs
  you out of Púca everywhere else, but computers and phones enrolled in My
  Devices stay enrolled so that remote access keeps working. The password
  settings now say so, and point to *Sign out on all devices* for a lost or
  stolen machine; the security notes no longer claim the opposite.
- **Developers: the Devices phone walk fails when the This-device panel does
  not render.** `frontend/e2e/devices-mobile-walk.mjs` logged page errors
  without counting them and measured the This-device tab without checking it
  was there, so a crash that emptied the page passed. It now requires the
  panel, the selected tab and zero uncaught page errors.

### For developers
These change nothing in the app; they are about running the backend's own
tests.
- **A plain `cargo test` no longer touches your dev database.** Several
  database-backed backend tests loaded `.env` and fell back to
  `DATABASE_URL`, so in a checkout configured for a local dev database they
  migrated it and wrote test rows into it. Every one of them now reads
  `TEST_DATABASE_URL` and nothing else, and none loads `.env`: with only
  `DATABASE_URL` set they skip without opening a connection. If you kept
  `TEST_DATABASE_URL` in `.env`, export it in your shell instead.
- **A test database that is down now fails the tests instead of skipping
  them.** With `TEST_DATABASE_URL` set but the database stopped, misnamed or
  refusing the password, every database-backed test used to print "skipping"
  and pass, often after a 30-second wait each. They now fail at once and say
  why. Unset `TEST_DATABASE_URL` to skip them on purpose. The tests inside
  the server crate now also migrate the database first, so a full `cargo
  test` against a fresh throwaway database no longer fails at random with
  `relation "users" does not exist`. The separate test files in `tests/` do
  not migrate: run one of them on its own (`cargo test --test api_auth`)
  only against a database that the server or a full `cargo test` has
  already migrated.

## 0.9.818 — 2026-09-23

Púca Notes: swipe left and right between All notes and each label like Google Tasks' lists, and scroll each like Keep; "Stay signed in on this device" keeps the session alive for up to a year instead of a day; the Reminders tab reads properly on a phone.
### Added
- **Swipe between your lists.** The notes grid is now a row of pages: *All
  notes* first, then one page per label, with a tab strip above it. Swipe
  sideways on a phone, flick the trackpad or click a tab on a desktop, and
  scroll down inside a page as before, and each list keeps your place when
  you swipe away and back. The rail still works and the addresses
  are the same ones (`/` and `/label/<name>`), so a link to a label still
  lands on it. A tab or the rail adds a step to the back button; a swipe does
  not. A half-typed *Take a note…* survives a flick away and back, and
  dragging a note by its grip still reorders it rather than swiping. With no
  labels there is nothing to swipe between, so neither the strip nor the
  pager appears.
- **Stay signed in on this device.** Púca Notes' own sign-in now has a tick
  box — already ticked in the Notes phone app, clear in a browser until you
  tick it — that keeps this device signed in for up to a year rather than a
  day, as long as it is used at least once a month. On the Notes phone
  app the background reminder check counts as use, so a phone that is switched
  on can stay signed in for the year even if Notes is never opened. It is what
  stops the app asking for your password after a weekend with the phone off: until
  now a session lasted 24 hours and only stretched when you used it, so time
  away — not inactivity in the app — was what sent you back to the sign-in
  form. **In a browser it covers Púca too:** Notes and the web app share one
  sign-in there, so a ticked Notes sign-in keeps Púca in that browser signed
  in for as long, and the line under the box says so. That is why a browser
  starts with the box clear: tick it on your own computer, and a shared or
  borrowed one signs in exactly as before unless someone asks otherwise. Sign out ends the session immediately on this device. **To end it
  from anywhere else — a lost phone, a computer you left signed in — use Sign
  out of every device, or change your password.** Revoking the device under
  My Devices does not reach it: Notes never proves a device to the server, so
  its session belongs to none. The choice is remembered per device, including
  after you sign out, and an expired session suggests the box only when it is
  clear.

### Changed
- **Sessions can be long now, if you ask.** The server understands the new
  request: a session opened with the box ticked carries a 30-day pass that
  renews as it is used, up to a year from the day you signed in, after which
  it asks for your password again. Every session opened without it is
  unchanged — 24 hours, renewed as you go, one month at the outside. Púca's
  own sign-in does not offer the box yet: a sign-in there opens the ordinary
  session, and the option can be adopted later. (In a browser Púca uses
  whatever session Notes opened, long or not — they share one sign-in.)

### Fixed
- **Reminders: on a phone the item text no longer collapses to one character
  per line.** In the Reminders tab — Púca Notes' and the one in Púca's own
  Tasks view — a phone gave an item's own words only the few pixels the due
  time, the note's name and the buttons beside them left over, so the item
  read downwards, one letter at a time. Each row now gives its text the whole
  first line beside the tick box (or a note's bell), and puts the repeat and
  snooze marks, the note's name, the time and the buttons on a second line
  underneath; a long note name is shortened with "…" rather than pushing the
  buttons onto a third line. The snooze button keeps to the right edge even
  when it gets a line to itself — under an open time field, say — so its
  menu no longer opens off the left of the screen. Nothing moved on a
  desktop.

## 0.9.817 — 2026-09-22

Púca Notes grows up: share into it from any app, voice notes, a reminder on a note itself, text and pictures while offline, undo in the editor, a label manager, links, drag ordering, search that shows its matches, and its tools in Púca too; remote control no longer freezes on a screen that is not changing; Keep RNNoise keeps RNNoise; clip sound stays in step with the picture.
### Changed
- **Make a copy now copies the whole note.** A copy used to carry only a
  note's text and its unticked items, flattened. It now brings the pictures
  and drawings, every item including the ones already ticked, their nesting,
  and their dates and repeats — and it takes the note's colour and labels
  (never its pin, and never the archive). The pictures are encrypted again for
  the copy, so deleting one note forever never affects the other's; they count
  against your storage twice. Two things it no longer does quietly: a note
  holding something this device cannot read is refused with a message instead
  of copied with that part missing, and a note whose items are still loading
  is no longer copied to an empty note that says "Copied". A copy that fails
  — offline, or because the server said no — now says so, rather than
  leaving the screen unchanged with nothing to tell you it did not happen.

### Added
- **Share into Púca Notes.** On Android, Púca Notes now appears in the share
  sheet. Send it text, a text file or a picture from any app and its composer
  opens with that content already in it — a shared text file arrives as the
  note's words rather than as an attachment. You still choose the title, add
  whatever else you want, and press Done. Nothing is saved until you do, and
  what you shared is encrypted with your key like everything else in a note.
  It comes with the new Púca Notes app, not with the web update.
- **Faster ways into Púca Notes on Android.** Long-press the app icon for New
  note, New list or Reminders; add a Quick Settings tile that opens a new note
  from the notification shade; or put a home-screen widget on a home screen for
  a new list, a new note, a drawing or a photo. None of them shows anything
  about your notes — no titles, not even how many things are due — so the
  launcher, the shade and the home screen learn nothing, and the tile asks you
  to unlock first. These arrive with the new Púca Notes app.
- **A due reminder opens the item.** Tapping the reminder notification when a
  single item is due now opens that item's note with the item flagged, instead
  of the list of reminders; when more than one is due it opens Reminders, as
  before. A repeating item that comes due again opens its note again, however
  many times it fires while the app is open. The same tap works from the
  desktop app and the browser. Only the item's number travels in the
  notification — what the item says is still never in it, on the lock screen,
  or anywhere else.
- **Voice notes in Púca Notes.** Record a note instead of typing it, from the
  composer or from an open note. The recording is encrypted on your device
  and stored like a photo, and it plays back — only when you press play — in
  Púca Notes and in Púca's Tasks view. On Android 13 and newer, where the
  phone can do it without sending anything anywhere, Púca Notes also writes
  down what you said and puts the text in the note, so you can search for it
  later. Where the phone cannot write it down on its own it says so and keeps
  the recording, rather than sending it to anyone else. The microphone is used
  only while you are recording, with the app on screen, and Púca Notes asks
  before it uses it the first time. Needs the new Púca Notes app from the
  download page.
- **A reminder on a note.** A note can now remind you by itself, with no
  checklist item to hang the time on — write "call the vet" and give the note
  a time from the clock in its footer. *Date & repeat* is there too, so a note
  can be an all-day thing, repeat, carry a place or a few alerts. It appears
  in Reminders and on the calendar as the note it is, not as a to-do — in
  Púca Notes and in Púca's own Reminders and Calendar tabs, where the clock
  beside a list's name sets one and the reminder's own row clears it — and
  your phone tells you about it the same way it tells you about an item. It is
  encrypted like the rest of the note: as with items, the server sees only
  when, never what, and *Keep the time private from the server* hides even
  that. A note in the trash stays quiet, and gets its reminder back if you
  restore it.
- **Two devices, one note.** If a note's text, title or pictures were changed
  somewhere else while you were writing, Púca Notes now tells you and shows
  you both copies, with *Keep mine* and *Use theirs* — instead of quietly
  replacing one with the other. Your words stay in the field until you
  choose, nothing is saved while the question is on screen, and a title you
  are typing is no longer wiped by a rename arriving from another device.
  Ticking an item or reordering a note is never treated as a clash.
- **A note or item created on a flaky connection can no longer appear twice.**
  When Púca Notes sends a new note or item and the answer never arrives, it
  sends it again — and the server now recognises the repeat and gives back
  the note it already made, instead of making a second one. Duplicates used
  to turn up with no way to tell which copy held your later edits. Púca's own
  Tasks view and its calendar do the same when you press the button again
  after a create fails.
- **A note can hold any file, not just pictures.** Attach a PDF, a ticket, a
  spreadsheet — to a whole note or to a single item — and it is end-to-end
  encrypted like everything else. The note shows it by name and saves it back
  to your device when you tap it (on a phone, into Documents/Puca Notes). For
  safety a file is always a download and never opens inside Púca. Files are
  capped at 25 MB each and count towards your storage, and the old caution
  still applies: a note that expires from the Trash while no Púca Notes is
  open leaves its files on the server.
- **Notes written and photographed with no connection.** A note's text and
  its photos, drawings and files no longer need a signal. Type a note on a
  plane and it is kept on your device — the field says so — and sent as one
  change when you are back. Take a picture with no signal and it is encrypted
  straight away, shown on the note from your own device meanwhile, marked
  *Not sent yet*, and uploaded when the connection returns. A banner counts
  what is waiting, pictures and files included. There is a limit to how much can wait on
  the device, and Púca Notes tells you plainly when you reach it — and
  because the browser can clear a site's storage, pictures waiting are not a
  backup. Turning a note's text into a checklist still needs a connection.
- **Reset a checklist in one go.** A note's foot now has *List actions*:
  *Uncheck all* puts every ticked item back, and *Delete checked* removes them.
  Both offer Undo, and Undo brings deleted items back with their dates,
  repeats, pictures, their ticks and their place in the list — a ticked
  subtask goes back under the item it was under. If a repeating to-do whose
  series has already finished is among the ticked items, Púca Notes asks
  first — unticking it would reopen a repeat with no next time. Ticked items
  were always at the bottom in their own Completed section, so there is
  nothing to move.
- **Tappable links in notes.** A web address in a note's text, or in one of
  its items, is now a link you can tap — in Púca Notes and in Púca's Tasks
  view. Púca works out where the link goes from the text on your device: it
  never asks the internet anything to show you a link, so opening a note tells
  nobody that you are reading it, and you will never see a fetched page title
  or site icon. Only ordinary web addresses become links, and they open in
  your browser rather than inside the app. On the card grid a link is marked
  but not tappable, so tapping the card still opens the note.
- **Paste and drop into a note.** In Púca Notes, paste a screenshot straight
  into a note, or drop a picture onto it, instead of saving it to disk first.
  Pasted pictures are made smaller and encrypted on your device exactly like
  picked ones, and a paste with no connection says so rather than half-adding
  it. Paste several lines into a list and Púca Notes asks whether to make one
  item per line, showing you the lines first — items are removed one at a time,
  so it asks before it creates. Pasting text that happens to carry a picture
  alongside it — a table copied out of a spreadsheet, a paragraph out of a
  document — puts the text in the note, not a picture of it. (Púca's Tasks
  view shows the same notes and the same links, but pictures go in there
  through the picker, as before.)
- **Undo a deleted item.** Deleting an item inside a note now offers Undo for
  a few seconds, and brings the item and everything under it back with its
  date, repeat, snooze, pictures and tick state — a repeating to-do comes
  back on the date it was on, not the next one. A subtask deleted on its own
  comes back under the item it was under, and a branch that was only part
  done comes back part done. Its pictures are kept for as
  long as Undo is offered and deleted afterwards; before, they stayed on the
  server counting against your storage for good. An item brought back is a
  new item: in a shared note it is now yours, and it comes back at the end of
  its group.
- **Undo and redo a note's text.** While a note is open you can step back and
  forward through what you typed — with Ctrl+Z and Ctrl+Shift+Z, or the pair
  of buttons that appears under the text, so it works on a phone as well. A
  paste undoes in one step, even after the note has saved it. The history
  lives only on the page you are typing on: it is never written to the
  offline copy, it starts again when an edit arrives from another device, and
  it goes when you close the note.
- **Search shows you where it matched.** Púca Notes now highlights the words
  you searched for in a note's title, its text and its items, shows a piece
  of a long note around the match instead of its opening lines, and tells you
  when a note matched something the card does not show — a ticked item, an
  item further down the list, or a place on a date. Opening a result counts
  its matches and steps through them. Searching still happens only on your
  device, and a note that cannot be decrypted is never searched.
- **Drag a note into place, and *Move to bottom*.** In list view — and on a
  phone in either view — a note can be dragged by the grip beside its title
  to reorder it, with a line showing where it will land. Pinned notes
  reorder among the pinned ones. The card menu keeps *Move to top*, *Move
  up*, *Move down* and now *Move to bottom* as well, so ordering still works
  without a drag, on any screen. The order is the same one Púca's Tasks tab
  bar uses, and notes hidden by a filter, by the archive or sitting in the
  trash keep their places.
- **Rename, merge or delete a label everywhere.** *Edit labels*, beside
  Labels in Púca Notes' sidebar, lists your labels with how many notes
  carry each one — archived notes included — and lets you fix a typo,
  fold one label into another, or take one off every note at once, with
  an Undo that puts the list — and the label view you were reading — back. Until now a label could only be changed one note at a time,
  and a label left on an archived note could not be reached at all.
  Labels stay encrypted with your own key: the change is one write of
  the same sealed list, and the server still cannot read a single name.
- **Send a note into Púca.** From a note's menu — or the open note — *Send to
  Púca…* posts it as a message in one of your channels or to someone in a
  direct message: the shopping list, in the chat, without copying and pasting.
  Púca Notes always asks first and names where it is going, because a note
  sent to a channel can be read by everyone in it and cannot be unsent. It
  offers only channels you can actually post in. Anything this device cannot
  read is left out rather than guessed, and the app says how many things that
  was; pictures stay in the note and are listed by name. A note too long to go
  as one message says so before you send it, rather than failing afterwards.
- **Save a message to Notes.** Right-click a message in Púca (long press on a
  phone) and pick *Save to Notes* to keep it as a new note or as an item in one
  you already have — its pictures can come too. The copy is yours: it is
  encrypted again under your own key and uploaded as your own file, so it
  survives the message being deleted, and deleting the note does not touch the
  chat. Only your own notes are offered, never a shared one, and a note whose
  text or pictures this device cannot read yet is not offered either — saving
  into one would write over what you still have elsewhere. Messages you cannot
  read, and clips, are not offered. While it is saving, the window stays put —
  closing it would not stop the save — and if the pictures fail after the text
  has gone in, it says the text was kept, so you do not save the same message
  twice trying again.
- **Text notes, photo notes and drawings in Púca Notes.** A note can now hold
  free text as well as (or instead of) items, and its own photos and
  drawings: take a picture with the phone's camera or pick one, or draw with
  a pen and eraser; a drawing can be opened and changed again. Photos are
  made smaller on your device before they are encrypted and uploaded. The
  text and pictures are end-to-end encrypted like everything else in a note,
  and Púca's Tasks view shows and edits the same text, photos and drawings —
  a drawing made in one app opens in the other's editor — so both apps agree.
- **A Trash.** Deleting a note, in Púca Notes or in Púca's Tasks view, now
  moves it to the Trash (in Púca Notes, Undo brings it straight back). From
  the Trash you can restore a note or delete it forever. A note in the trash
  does not remind you and cannot be changed until you restore it; it keeps
  its colour, labels and place in the order. The server deletes trashed notes
  for good after 30 days (server owners: `NOTES_TRASH_RETENTION_DAYS`, 0 keeps
  them until the trash is emptied). Deleting forever also deletes the note's
  photos, drawings and attachments; Púca Notes does the same for notes about
  to expire when it is open in the last day, but a note that expires while no
  Púca Notes is open leaves its uploaded files behind on the server.
- **A calendar in Púca Notes, and the same calendar as a tab in Púca's Tasks
  view.** Month, week, day and agenda views. On a phone, the month shows dots
  and the chosen day's list. Drag an item to another day, or use *Move to
  date…* or the `[` and `]` keys. Tap a day to add something to it.
- **Reminders in Púca.** The Tasks view now has a Reminders tab: every item
  with a due time, across all your lists and checklist channels, grouped
  Overdue / Today / Upcoming, with tick and snooze in place. It is the same
  view Púca Notes has, and a due-item notification now opens it instead of
  the all-tasks board. An item in a shared checklist that someone else set
  says *Reminds whoever set it* — those go off for whoever set them, not you.
- **Dates that repeat.** An item can be an event or a to-do, all-day or at a
  time in its own time zone, with an end, a place and reminders, repeating
  daily, weekly, monthly or yearly. Ticking a repeating to-do moves it to the
  next time and reopens its subtasks. It does not end the series. The date,
  the repeat rule and the place are encrypted like the item itself. By default
  the server sees the next reminder time, so reminders reach your other
  devices. A per-item *Keep the time private from the server* switch hides that
  too, and then the item gets no reminders.
- **Snooze.** From Reminders, from the calendar, or from the item's own row
  in a note or a list: 10 minutes, an hour, or tomorrow morning. The reminder
  time the server holds moves with the snooze, so a phone reminding with Púca
  Notes closed goes off at the snoozed time. Snooze is only offered to people
  allowed to tick the item, and a snooze set by someone who may edit the item
  cannot be changed or undone by someone who may only tick it.
- **Change a reminder's time from the Reminders list.** Moving a reminder is
  the commonest thing to do with one, and it no longer means opening the note
  and finding the item: a clock on the row changes when it is due, and an item
  that repeats or is an event opens the same date-and-repeat editor as the
  calendar. It is offered only to people allowed to edit that item's time. A
  snooze on an item you move simply lapses.
- **Reminder times that are yours.** Give an item a time with one tap —
  *Morning*, *Afternoon* or *Evening* — instead of filling in a date and a
  time. What those three mean, and the time a new reminder starts at, is
  yours to set in the account menu, and it follows your account to your other
  devices, encrypted like everything else. If the time has already gone
  today, the tap means tomorrow. Snooze's *Tomorrow* now means your morning
  rather than 09:00. The server still only ever sees when an item is due,
  never what it is — and the per-item *Keep the time private from the server*
  switch is still there for the ones it should not see at all.
- **Edited.** Notes show when they were last changed, and can be sorted by it.
- **.ics export and import.** Export gives your dated items as a standard
  calendar file. The file is not encrypted, and the app says so first. Import
  brings a calendar file into a personal note. It first lists anything it
  cannot bring across, and it skips events it already has. Both are offered
  in Púca Notes' calendar and in Púca's own Calendar tab; an import always
  goes into one of your own notes, never a shared checklist, and a note the
  app is still reading cannot be picked until it has — otherwise importing
  the same file twice would bring everything in twice. In the Púca
  Notes Android app, *Add to phone calendar* copies one event to your phone's
  calendar.
- **Colours, labels and archive follow your account.** They used to live in one
  browser and vanish when you signed out. They are now sealed with your own key
  and synced, so every device you sign in on shows the same ones and a new
  sign-in brings them back. A sign-out still deletes this device's copy, so
  changes that have not reached your account yet are pushed first, and if any
  still have not, Notes (or Púca) asks before signing out. The server stores
  them encrypted and cannot read them. Grid or list view and the sort order
  still stay per device.
- **Colours, labels and archive in Púca's Tasks view.** The colours, labels and
  archive you organise your notes with in Púca Notes now show in Púca's own
  Tasks view — on the tabs and on the All tasks board — and you can set them
  from there: right-click a tab or a card for *Colour*, *Labels* and
  *Archive*. An archived note leaves the tab bar and the board, and the new
  filter beside *New list* narrows both to one label or opens the archive. It
  is the same organisation, sealed with your own key, so changing it in one
  place changes it in the other, and the server still cannot read any of it.
  Deleting a note for good from the Tasks view forgets its colour and labels
  too; moving it to the trash keeps them for a restore.
- **Notes update live.** A change made on one device or by someone sharing a
  checklist appears on your other open devices within a moment, with no
  refresh. The server says only which note changed, never what it says.
- **Notes work offline.** Your notes open with no connection, and changes you
  make offline are kept, marked *Not synced*, and sent when you are back online
  — ticks (a repeating item moves on when it syncs), dates, snoozes, items
  added from the calendar, and moving a note to the trash (and its Undo)
  included. If the server refuses one (for example a note deleted elsewhere,
  or a repeating item another device already moved on), you are told which.
  Turning a note's text into a checklist still needs a connection, and the
  app says so when there is none. Restoring from the Trash waits for a
  move to the trash that has not synced yet, so that move can never undo it.
  The copy on your device is encrypted with a key from your account.
- **Select several notes at once** and pin, colour, label, archive, move to
  the trash, copy or duplicate them together: Ctrl-click, Shift-click or
  Ctrl+A on a computer, a long press on a phone. Selection is only on the
  notes themselves — never in Reminders, the Trash or the Calendar. A copy
  keeps the note's text and its items' dates and repeats.
- **Púca Notes on Android reminds you even when it is closed.** A due item
  now raises a notification from the Notes app itself — open or closed,
  after a restart of the phone too — saying only "An item is due"; tapping it
  opens Reminders. A repeating item reminds you once at each time it comes
  round, and a snooze set on another device moves the phone's reminder with
  it. About once an hour the app also checks for due times set
  on your other devices, so they reach the phone without opening Notes (a
  time set less than about an hour ahead can arrive late, and a phone that
  has not opened Notes in days checks less often). If your session ends, one
  notice asks you to sign in again, and a reminder that was due at that
  moment still arrives. The Reminders view says plainly when
  notifications are off, when Android may delay them, and how to fix it.
- **Location reminders in Púca Notes.** The account menu can turn on
  reminders for when this phone arrives at a place you save, as in Púca.
  Places stay on the phone and are separate from the ones saved in Púca.
- **Save and share notes from the Android app.** Export now saves Markdown or
  JSON into Documents/Puca Notes, and Share sends every note or one note
  through Android's share sheet. Exports are plaintext, and the app says so.
- **Púca Notes on Android updates itself.** Like Púca, the Notes app now
  downloads each release's update when it starts, checks that it was signed
  for Notes (Notes has its own signing key, so it can never be handed Púca's
  update, or the other way round), and applies it. The account menu shows the
  version you are running and has a **Check for updates** button that does not
  close the note you have open. When a release needs a newer Notes app than
  the one installed, the app says so and links to the download page instead
  of applying an update it could not run. **One manual install is needed
  first:** a Notes app from 0.9.815 or earlier has no updater, so install the
  new one from the download page once; after that, updates arrive by
  themselves.

### Changed
- **One notification per due item when both apps are installed.** When
  Púca Notes on the phone is signed in to the same account on the same
  server, keeping up with your reminders, allowed to notify, and already
  holding the reminder that is due, Púca leaves it to Notes; in every other
  case (Notes signed out or its session about to run out, out of date,
  stopped, muted, an older version, or an item Notes has not fetched yet)
  Púca notifies as before, so an item is never left unannounced. The price of
  that rule is an occasional second alert: an item set on another device
  shortly before it falls due is announced by Púca on time, and by Notes
  again when it next checks.
  Ship the Púca Notes APK with or before the Púca APK; if you update Notes
  from an older version, allow its notifications once.
- **Signing out of Notes now removes this browser from your Devices list**, as
  signing out of Púca does, instead of leaving it enrolled. If the tab closes
  or the connection drops before the server answers, the next sign-in on that
  browser finishes it, instead of the browser being refused as a signed-out
  device.
- **Ticking an item with a repeating to-do under it** is refused with a
  reason instead of quietly ending the repeat.
- An older app can no longer tick off an item that has a date or repeats; it
  is told to update instead. It would otherwise have ended a repeating series
  without knowing.
- Apps older than this release keep working against the new server: they do
  not show trashed notes, renaming a note in them leaves its text and
  pictures alone, and their Delete still deletes at once. But they do not
  keep a trashed note whole: an older Púca Notes forgets a trashed note's
  colour, labels and archive flag, and a pin or reorder saved from any older
  app puts a restored note at the end instead of its old place. **Install
  the new Púca Notes APK on every phone before using the trash**; the camera
  button also needs the new APKs of both apps.
- **Your data export includes everything above**: a note's text, pictures and
  trash state, items' dates, repeats and snoozes (opened like the rest of
  your items), and the encrypted colour/label document as ciphertext.
- **The Windows installer no longer carries a copy of Púca Notes.** The
  desktop app never opened it; Notes on a computer is the browser page, as
  before.

### Fixed
- **Remote control no longer freezes on a screen that is not changing.**
  Switching from *All Displays* to one screen, or handing the pointer to the
  phone, could leave the stream with no picture to send while the desktop
  stayed still: the phone then saw a frozen image, so taps and clicks looked
  ignored (they were landing), zooming in never sharpened, and the picture
  only came back when something on that screen repainted by itself. The
  stream now wakes the screen if it has gone to sleep and nudges it to
  present a picture when it has none to send, keeps the last one across a
  pointer hand-over, and re-fits it when you zoom, so a still desktop
  sharpens as you zoom in like a moving one.
- **The installer no longer prints two ERROR lines on every update.** They
  came from stopping the helper programs before replacing them, which
  reports an error when a helper was simply not running; the log now says
  "not running" instead.
- **"Keep RNNoise" now keeps RNNoise.** When DeepFilter fell behind and the
  voice panel offered *Keep RNNoise*, the button only closed the notice: your
  sound was already on RNNoise, but the setting still said DeepFilter, so the
  panel kept naming it and the next microphone restart or device change
  brought DeepFilter, and the overload, straight back. The button now switches
  your microphone to RNNoise for the rest of the session and the picker says
  so; pick DeepFilter to try it again, and the next launch starts on your
  saved choice as before.
- **A direct message sent from outside the chat window now arrives straight
  away.** It reaches the other person immediately, wakes their phone and moves
  the conversation to the top of their list, exactly as one typed in Púca
  always did.
- **Sound in automatically recorded clips no longer runs 100 to 200 ms
  behind the picture, and no longer drifts.** The desktop-audio player the
  clip buffer records through schedules each packet a little ahead, and
  that lead grew over a session whenever the sound device's clock and the
  app's disagreed; the clip carried the sound where it was played, not
  where it happened. The buffer now records the lead with each packet and
  takes it back out when the clip is made; your microphone is held back
  by the same amount so it stays in step with the game audio. A rare
  clock-drift reset in that player now leaves a short gap in the clip
  instead of playing a stretch of sound twice. Measured silently in an
  emulated end-to-end run (`frontend/e2e/clip-av-emulation.mjs`).
- **Saving an attachment on Android saves it.** In both apps the Save button
  on a file reported success without writing anything. Files now land in
  Documents/Puca under a unique name, or you are told why they could not.
  On Android 10 and older, Púca can write there once its next app update
  (not an over-the-air update) is installed.

### For operators
- **Rolling back the server no longer needs a database restore — from this
  release on.** The server now starts on a database that a newer release has
  already updated, and the release script's safety check now lets such a
  rollback through (build the older release's backend and ship it with
  `dual-ship.sh backend` as usual; `deploy/ops/README.md`, "Rolling back the
  backend"). This holds as long as every update in between only added to the
  database, which is the rule for Púca's migrations. Going back to **0.9.815
  or earlier** still needs the database backup taken before the update: those
  releases refuse to start on a newer database, and the script refuses to
  ship them over one.
- Serve `/notes/sw.js` with `Cache-Control: no-cache` on every host before
  shipping this web app: add `@notesSw path /notes/sw.js` and
  `header @notesSw Cache-Control "no-cache"` inside the web app's Caddy block
  (`deploy/webapp/README.md`, step 3), reload Caddy, then purge that one URL
  from the CDN cache. `check-versions.sh` fails on `notes-sw-cache` until it
  is, and its FAIL line prints these steps.
- Run `deploy/ops/backup-keys.sh` and store both bundles off the machine
  BEFORE publishing the first Púca Notes APK that updates itself: it signs
  with its own key (`notes-updater-rsa.key`), and once phones embed that key,
  losing it stops Notes updates until everyone installs a new APK.
- New optional setting `TASK_EVENTS_MAX_PER_IP` (default 32): live Notes streams
  per address.

## 0.9.816 — 2026-09-21

Clips that cost a sixth of the CPU, no longer lose two seconds after a press, no longer put their sound late by the recorder's start-up time, and keep their pointer moving; DeepFilter rides out CPU spikes instead of giving up.

### Changed
- **DeepFilter rides out CPU spikes instead of giving up.** When a busy
  moment left DeepFilter about half a second behind, the app rebuilt your
  microphone on RNNoise and kept it there until you restarted Púca (the
  notice said "for this call", but later calls stayed on RNNoise too), and
  the rebuild itself was audible to the room. Now an RNNoise copy runs
  beside DeepFilter and covers any moment it falls behind, lined up to the
  sample, without rebuilding your microphone; DeepFilter takes over again
  as soon as it catches up. Before, those moments went out with no noise
  suppression at all. Only a device that stays behind (15 seconds, or four
  times in three minutes) is switched to RNNoise for the call, and the
  voice panel then offers **Try DeepFilter again**. The next call starts on
  DeepFilter as usual.

### Fixed
- **Clip recording uses about a sixth of the CPU it did.** With clips
  armed, the screen recorder ignored its own frame rate: on a high-refresh
  monitor showing anything that moves (a stream, a game) it captured and
  encoded every frame the screen drew, 63 to 78 a second when the preset
  asked for 30, at more than twice the bitrate. Measured on a 2560x1440
  165 Hz screen, it now records at the rate your preset sets: 30 frames a
  second at about 7 Mbit/s, and it takes proportionally less of the graphics
  card's video encoder. The same number of seconds now takes less than half
  the memory. Each frame is also cheaper: a still screen no longer converts
  the same picture again every frame, the colour conversion uses the CPU's
  vector instructions where it has them (AVX2), the recorder no longer spins
  while the video encoder
  works, and it reuses one screen buffer instead of allocating a new one per
  frame. Together: about 14% of one CPU core, down from 81-95%.
- **Saving a clip no longer leaves a gap in the clip buffer.** With the
  buffer armed automatically on joining a call, pressing Clip threw away
  up to 2 seconds of picture and sound from just after the press, so a
  later, longer clip covering that moment froze and went quiet there. A
  save that failed part-way did the same. Saving a clip while the buffer
  was full could also skip a couple of seconds and take in up to 2
  seconds recorded after the press, which the approval request never
  described, or fail.
- **Sound in automatically recorded clips no longer lags the picture by
  the screen recorder's start-up time.** It played late by however long
  the recorder took to start, plus 40 ms. The clip buffer now measures
  both clocks as it runs and lines them up when the clip is made.
- **The mouse pointer moves in automatically recorded clips of a still
  screen.** When nothing else on screen was changing (a page you were
  reading, a paused video), the pointer stayed where it was at the last
  screen update and then jumped. It now moves as you moved it.

## 0.9.815 — 2026-09-19

Remote control that survives unlocking the computer, a warning when the
sign-in screen can no longer be reached after a restart, and a sturdier phone
trackpad.

### Fixed
- **Remote control survives unlocking the computer.** A session started
  while the computer was locked (typing your PIN at its lock screen) ran on
  the lock-screen helper, which Púca's service stops the moment the computer
  is unlocked. The picture froze, nothing you did reached the computer, and about
  15 seconds later the session ended and needed a manual reconnect. The app
  now notices within a second that the helper under the session has gone and
  restarts the picture on its own helper, in the same session, keeping the
  screen, quality and privacy settings. The same recovery now covers a
  picture the helper ended by itself (a lost network path or an encoder
  fault), which restarts once instead of waiting out the timeout. A friend's
  shared session is not moved onto a locked computer's sign-in screen; it
  waits until the computer is unlocked.
- **"Reach this computer after it restarts" now says when the server is
  refusing it.** The box is ticked from files on the computer itself, so it
  stayed ticked while Púca's server turned down the computer's sign-in-screen
  connection on every attempt — the only trace was a line a minute in the
  service's own log. When that refusal persists (two refusals at least ten
  minutes apart), Devices → This device now shows a warning under the box with
  when it started and when it was last seen, how to check again (lock the
  computer for a minute), and what to do if it is still there: untick the box,
  tick it again, and set the sign-in-screen passphrase again. It does not claim
  the computer was removed, because a server fault looks the same from here. While the
  refusal persists, locking the computer during a remote session no longer
  hands the session to a sign-in screen that cannot come online; it freezes and
  resumes on unlock instead. The service now retries a refused computer every
  15 minutes rather than every minute (locking the computer retries at once),
  and a connection the server rejects for a signed-out session goes straight to
  the computer's own key instead of retrying the dead one. The service reaches
  existing installs through the usual "update the service" prompt.
- **The phone's trackpad can no longer go dead after a pinch.** If a finger's
  lift was lost mid-pinch (the app sent to the background, say), every later
  one-finger drag counted as a second finger and the pointer stopped moving,
  with the keyboard still working, until you switched Touch mode and back. The
  stuck finger is now forgotten on the next touch once the phone has let go of
  it, and whenever the app loses focus. Losing focus now also clears the
  picture's own count of fingers, so the first drag afterwards no longer
  zooms the picture, and taps in Touch mode no longer go missing. On a
  computer, a mouse button held down when the window loses focus is let go
  on the remote machine too: the same button that was pressed, right and
  middle included.
- **A click refused once is no longer swallowed from then on.** If Windows
  refused a remote mouse button or key press (the screen changed under it,
  such as the lock screen appearing), later presses of the same button or key
  were silently dropped until it was released. And letting go of everything
  at the end of a session now reaches the lock or sign-in screen too, rather
  than failing silently there.
- **The host's logs no longer count refused keystrokes.** When Windows
  refused remote input (at the lock or sign-in screen, say), the agent's log
  and the service's log, which anyone signed in to that machine can read,
  got one line per refused event, many of them naming whether it was a key
  press or a mouse move, so the number of refused keystrokes (a PIN's
  length) could be read off them. Those lines are now written at most once a
  second on each path, the first always, and none says whether it was a key
  or the mouse that was refused. Refusals are otherwise only counted, in the
  once-a-second summary described below, with refused typing as none, some
  or many.

### Added
- **Better evidence for "the mouse does nothing".** The phone's Copy
  diagnostics now says what kind of input it sent (moves, clicks, keys),
  which way it went, what the trackpad believes and whether the phone is
  drawing the pointer, how often the trackpad has recovered from a stuck
  finger, and whether a slow connection is holding mouse movement back while
  keys still get through. The host's log records what input arrived on each
  path, about once a second: mouse events counted exactly, but typing only
  as none, some or many, and any stretch with typing in it timed only to the
  second, so the log shows that typing happened then, and whether it was a
  little or a lot, but not how many keys it was or its rhythm. It also records which screen the mouse is aimed at in each
  session and, for the first few moves after the sign-in screen or a
  security prompt appears, whether the pointer followed them ("tracks", "did
  not move" or roughly how far off), never where on the screen it was.
  See the FAQ entry "The keyboard works but the mouse does nothing".

## 0.9.814 — 2026-09-17

Púca Notes: a notes app in the style of Google Keep, in the browser and as its
own Android app, over the lists and checklists you already have in Púca.

### Added
- **Púca Notes** — a notes app in the style of Google Keep, at `/notes/` on the
  web app (the Tasks view links to it). Your personal lists and every
  checklist channel from your servers appear as notes: a grid you can search,
  pin, colour, label and archive, a Reminders view of everything with a due
  time, and Púca's own task tree inside each note, so items, subtasks,
  drag-to-nest, due times and attachments work exactly as they do in Tasks.
  Archive and delete can be undone for a few seconds; notes export as Markdown
  or JSON. Colours, labels and the archive stay on the device (the server
  learns nothing new); pins and note order are the Tasks view's own, so they
  follow your account. It runs in the browser and as its own Android app; the
  Púca phone apps do not carry it and the desktop app never opens it. Notes
  never opens a live connection, so it neither counts as "online" nor
  interferes with file transfers in the chat app.

### Fixed
- **Two tabs, one account.** Signing out, or signing in as someone else, in
  one browser tab of the web app now takes effect in the other tabs on the
  same origin — before, the other tab kept the previous account's keys in
  memory until it was reloaded.
- **Someone else signing in on the same browser.** When a session expires, the
  account's keys stay in the browser on purpose, so the same person can sign
  back in without losing anything. If a different account signed in instead,
  there was a short window in which the app could still reach for the previous
  account's keys. Stored keys are now tied to the account they belong to and
  are never offered to another one.
- **Plaintext list titles are flagged.** Notes shows a "Not encrypted" mark on
  a note whose title the server holds in the clear, the way a checklist item
  is already flagged.

### Changed
- **Púca Notes ships with every release.** The Android app has no updater of
  its own, so it is now a release surface like the others: built from the same
  version, signed with the same key as Púca, and linked from the download page
  alongside the Púca and Púca Lite builds.

## 0.9.813 — 2026-09-16

Remote control sends only the pixels your screen can show, screen sharing uses
the hardware encoder it always had, and the Wake button no longer dies a month
after it is set up.

### Changed
- **Remote control sends only as many pixels as your screen can show.** The
  host used to encode its monitor at full size and your phone decoded every
  one of those pixels to display a fraction of them: a 1440x2560 monitor,
  viewed on a phone held sideways, was decoded in full (about 16 ms a frame,
  half the time budget at 30 fps) to be shown at 607x1080. Now the viewer
  tells the host how large it is showing the picture, and the host scales
  the picture down to fit before encoding. A quarter of the pixels to decode
  and to send, the same picture on screen; pinch to zoom and the detail
  comes back. Turn it off with the new Resolution control (**Fit to this
  screen** / **Full resolution**, and the matching switch in the phone's
  quality menu) if you would rather always have the native picture.

  The diagnostics you can copy from a session now also name the decoder the
  phone is using and whether it is hardware, so a slow decode can be told
  apart from a large picture.

### Fixed
- **The Wake button stopped working roughly a month after setting it up.** The
  LAN waker — the small helper that sends the magic packet to wake a sleeping
  PC — kept its access by renewing its credential, and renewing needs a
  credential that is still valid. The server stops renewing 30 days after the
  original sign-in, so on day 30 renewal quietly stopped, a day later the
  credential expired, and the waker was locked out for good. Nothing said so
  except a line in its log; the button simply did nothing.

  It now mints a fresh credential from the identity it was enrolled with,
  which is the same proof it already gives every time it connects. It recovers
  on its own within a minute, with no re-pairing, and the 30-day cliff is gone.
- **Sharing your screen was always encoded in software, even on a PC with a
  hardware H.264 encoder.** Every share this project has diagnostics from ran on
  the CPU encoder, on machines whose own clip recorder was using the NVIDIA
  encoder the same day. The cause was the H.264 *profile* the call settled on:
  the server offers two, Constrained Baseline and High, the browser lists
  Constrained Baseline first, and Constrained Baseline is the one profile the
  browser will not hand to a hardware encoder. The app now asks for High first.
  Measured on an RTX 4080 SUPER inside the same WebView2 the app ships with:
  the old order used OpenH264, the new order uses the NVIDIA H.264 Encoder MFT
  at 1920x1080. A machine with no hardware encoder is unchanged — it never
  offered High, so it still negotiates what it did before.

  The share health log now records the negotiated profile next to the
  encoder, and "Copy diagnostics" lists which H.264 profiles this machine can
  send and whether a hardware encoder is behind them, so this is visible in a
  report rather than a two-week investigation.
- **A full install with its capture helper missing now says so.** Clips record
  the screen through a small helper program installed beside Púca. If that
  helper is missing from a full install, the buffer used to fall back to
  recording inside the app itself and, when that failed, report only the raw
  graphics error. It still tries the built-in path — on most machines it works
  — but a failure now names the real cause and tells you to reinstall Púca.
  Púca Lite has no helper by design and is unchanged.
- **Pinning Púca to a GPU now covers the screen share.** Windows keys a GPU pin
  to one executable path, and the share is captured and encoded by the WebView2
  runtime, not by `Puca.exe` — a separate program whose path changes with every
  automatic runtime update. A pin on the runtime went stale each time and had
  to be re-created by hand, found only after a choppy share. Now, when
  `Puca.exe` is pinned, the app writes the same preference for the runtime it
  is about to start — on every start, before the runtime is up — and removes
  entries for runtime versions that are no longer installed. On a machine where
  Púca is not pinned nothing happens. See "I pinned Púca to my integrated GPU"
  in `docs/FAQ.md` for what the pin reaches.

### Security
- **Hardening of the Windows remote-control helpers, from an adversarial
  review of the native code.** None of these was reachable from the internet;
  all of them needed a foothold on the PC already, and each is closed with a
  test that failed against the shipped code. The helper that serves remote
  control now keeps its named pipe for its whole life instead of re-creating
  it between clients, so another local process can no longer take the name
  while it is briefly free. Every program that connects to a helper's pipe
  now checks that the process answering is the one it started before it says
  anything secret, and opens the system service's pipe with identification
  only, the way the other clients already did. The system service's control
  channel can no longer be held open indefinitely by a local account that
  connects and says nothing. Remote file access on an armed host now refuses
  the plaintext credential files that sit beside the directories it already
  refused (`.git-credentials`, `.netrc`, `.npmrc` and their kin). Both helpers
  are now linked so that the system libraries they load at startup are taken
  from Windows itself and never from a file placed beside them. And the
  mobile update check no longer treats "co.uk"-style suffixes as a trusted
  site.

## 0.9.812 — 2026-09-16

Remote control goes back to being direct when your phone and your PC are on the
same network, instead of routing every frame through a relay on the internet.

### Fixed
- **Controlling your own PC was laggy whenever a VPN was running on it.** The
  host picks the network address it advertises by asking Windows which address
  reaches the internet. With a VPN active that answer is the VPN's own tunnel
  address, which nothing else on your network can reach — so your phone, sitting
  a few feet away on the same Wi-Fi, had no direct route to offer and the
  session fell back to relaying every frame through the server. Measured on the
  affected machine: 99 ms round trip with 3% packet loss through the relay,
  against 2-7 ms straight across the network, plus the stall-and-recover cycle
  the loss caused.

  The host now also asks which address reaches *your phone*, and offers that. A
  session between two devices on the same network takes the direct path again.
  Nothing changes when you are genuinely away from home: the internet-facing
  address is still offered, and the relay is still there as the last resort.

  If it ever happens again, the host's log now names the addresses it offered
  rather than only counting them — which is what hid this for as long as it did.

### Security
- Updated a TLS library in the desktop app past a published advisory
  (RUSTSEC-2026-0285). No behaviour change.

## 0.9.811 — 2026-09-16

Security fixes from an outside review: a message that could crash everyone who
saw it, and four ways a moderator could reach past their rank.

### Fixed
- **A single malformed attachment link crashed the app for everyone who could
  see it.** A message containing a specially formed encrypted-attachment link —
  no file needed, no upload permission needed — made every viewer's app show
  the "Something went wrong" screen, on every platform, every time it opened,
  because Púca opens your first channel on launch. Deleting it was hard for the
  same reason. The link parser now never throws, and one message that fails to
  display shows a small placeholder in its own row instead of taking the app
  down, so it can still be deleted.
- **Changing your own roles through a disguised user id.** A moderator with
  Manage Roles could not give themselves a role directly, but could by writing
  their user id in a form the server did not recognise as their own. The server
  now checks the id it is actually going to use.
- **Role changes now respect the other person's rank.** Someone with Manage
  Roles could add or remove a role (below their own) on a member ranked above
  them, or on the owner. As with kicks and timeouts, you can only change the
  roles of members ranked below you; the owner and administrators are exempt.
- **Lifting a timeout now needs the same standing as imposing one.** Anyone
  with Kick Members could remove a timeout an administrator had set on a
  higher-ranked member — including their own, since a timeout only stops
  sending, not the rest of the app.
- **Silencing a member's custom join/leave sounds now respects rank** the same
  way, instead of only protecting the owner.
- **Encrypted channels no longer go back to an old key on a server's say-so.**
  A dishonest server could tell a client to encrypt under an earlier key — one
  a removed member might still hold — in three different ways. The client now
  rotates to a fresh key instead of ever going backwards, refuses to send under
  the old key when a rotation cannot be completed, and only adopts another
  member's key after confirming who published it. A server restored from an
  older backup still works; it just rotates a few times to catch up.
- **Mobile updates now compare against the version the app was actually built
  as,** not the number the update server put on it. Before, a mislabelled
  update — a mistyped version when publishing, or an old build served under a
  higher number — could leave a phone refusing every real update until the app
  was reinstalled. The publishing script now also refuses to publish a manifest
  whose version does not match the bundle it points at. This cannot undo the
  first mislabelled update on phones running older versions; see
  `deploy/mobile/README.md` for exactly what it does and does not cover.

### Changed
- Deleting your account now also clears your published direct-message keys,
  not only marks your sessions as revoked.
- The security model, FAQ and the Sessions settings text now say plainly that
  signing out a device stops it connecting but cannot take back what that
  device already held; a copied device is an account compromise, not a lost
  token.

## 0.9.809 — 2026-09-09

Arming a clip right after you open Púca works again.

### Fixed
- **The clip buffer failed to arm when the app had only just started.** Púca
  rejoins your voice channel about a second after launching, and the buffer
  arms a moment after that — while Windows is still bringing the app's window
  up. Recording a screen is not always possible that early, and when it was
  not, arming gave up and told you it could not record any of your monitors.
  The same monitors record perfectly a few seconds later.

  It now tries again, twice more, before saying anything. If your machine is
  ready straight away nothing changes; if it needs a moment, it gets one. When
  recording genuinely is not possible, you still get the same nudge on the Arm
  button as before.

  This is not new, but it was hidden: until 0.9.803 automatic arming was
  refusing to run for a different reason, so it rarely reached the point where
  the timing mattered.

### Changed
- **Screen recording now asks the graphics card that actually drives the
  monitor**, instead of whichever one Windows happened to hand the app, and no
  longer falls back to software rendering — which cannot record a screen at
  all, and only produced a confusing "not supported" message. If recording does
  fail, the message now names the graphics card, so the reason is in the report
  rather than in a guess.

## 0.9.808 — 2026-09-09

Clips now record your primary monitor, every time.

### Fixed
- **Arming the clip buffer could fail outright with a cryptic error.** It
  picked which screen to record by looking for an app running fullscreen, and
  a virtual display — a VR headset link, a phone used as a second screen, a
  remote-desktop adapter — looks exactly like an ordinary monitor until the
  moment it refuses to be recorded. A fullscreen app on one of those is
  precisely what that rule reached for, so arming stopped with
  `DuplicateOutput failed` while two perfectly recordable monitors sat beside
  the one it had chosen.

### Changed
- **Clips record the PRIMARY display now, rather than guessing.** It is the
  screen you can point at, and it is the same one every time. The old rule was
  also invisible — nothing told you which screen it had picked, so "it recorded
  the wrong monitor" was impossible to report. If your game runs fullscreen on
  a second monitor, that is the one change to be aware of: the clip records
  your primary screen instead.
- **And if the primary genuinely cannot be recorded, it tries the others**
  rather than giving up, checking each before committing to it. If none can be
  recorded, the message now names the monitors it tried and why each refused,
  instead of a bare error code.

## 0.9.807 — 2026-09-09

The same app as 0.9.806, rebuilt. Windows Defender objected to the 0.9.806
installer and this one it does not.

### Fixed
- **Windows Defender flagged the 0.9.806 update as a threat, and it was wrong.**
  If you took that update and saw `Trojan:Win32/Bearfoos.B!ml`, nothing had
  happened to you: the file you downloaded was exactly the file we built, and
  every program inside it scans clean on its own. The `!ml` on the end of that
  name means a machine-learning guess rather than a match against a known
  threat, and the guess it makes about an installer like ours — not carrying a
  paid-for signing certificate, and brand new every release, so with no
  reputation attached — sits close enough to the line that one build can land
  on the wrong side of it while the release before and after land on the right
  one. 0.9.803, 0.9.804 and 0.9.805 all pass the same check that 0.9.806 fails,
  with the same antivirus and the same definitions.

  There is no code change here. This release is 0.9.806 built again, and
  checked against Defender before it was published — which is now a step we do
  for every release rather than something we find out from you.

## 0.9.806 — 2026-09-09

Fixes for yesterday's screen-share work, including two that could leave your
camera on.

### Fixed
- **Turning your camera off could leave it on.** If the connection had dropped
  and recovered at any point during the call — a Wi-Fi blip is enough — the app
  was still holding a stale handle to the old camera, so switching the camera
  off quietly did nothing and the room kept seeing you. The same fault could
  leave a second, dead microphone published after a mic device change, and
  could leave a screen share running after you stopped it. The app now asks the
  call what is actually being published instead of trusting what it remembered.
- **"Lower it" did nothing on peer-to-peer calls.** The check that protects the
  multiple-sizes feature from being disturbed was applied to every call, not
  just the ones that use it, so on a direct call the button reported that it
  could not change your running share when there was nothing in the way.
- **One step down was the only help you got.** If lowering the quality once was
  not enough — and on a laptop screen the single available step is a small one
  — nothing offered again for the rest of that share. Taking a step now lets the
  app speak up once more if your machine is still struggling. Declining still
  means declining.
- **Lowering only the frame rate no longer changes your resolution.** Sharing a
  small window and taking a frame-rate step used to quietly rewrite your saved
  resolution down to 720p, so every later full-screen share started smaller than
  you had asked for.
- **The message after lowering says what actually changed**, and says the size
  as a limit rather than an exact number — the picture is capped to fit, so on
  anything but a 16:9 screen the real result is smaller than the figure.

## 0.9.805 — 2026-09-09

Sharing your screen now tells you when your machine cannot keep up with it, and
remembers the answer.

### Added
- **The app now says when your CPU cannot keep up with your own screen share.**
  The browser has always reported this — it is the difference between "the
  network is the limit" and "this machine is the limit" — and the app has only
  ever written it to a log file. So the way people found out was that their
  game got choppy while they were sharing, and nothing connected the two. Now,
  once a share has been struggling for long enough to be sure (and never
  nagging — it waits for you to take a step before it will say anything again),
  it offers to drop one: a single click, applied to the share already running
  so nobody watching is interrupted. If it cannot change the running share —
  which is the case when you have "send my screen at several sizes" turned on,
  because the smaller copies are fixed in proportion to the big one — it says
  so, and your next share starts at the lower setting instead.
- **The share dialog remembers the resolution and frame rate you chose.** It
  opened at 1080p and 30 fps every single time, so anyone who turned it down
  because their last share hurt was handed 1080p again on their very next
  share, and every share after that. The one control a slower machine has was
  the one control the app forgot.
- **"Copy diagnostics", from a right-click on the voice panel or from Settings,
  Advanced.** When a call is going badly the only useful evidence is what the
  app is measuring at that moment, and until now the only way to get it was to
  open a developer console and run a function nobody could be expected to know
  about. This copies the same numbers — frame rates, the video encoder in use,
  connection quality — as plain text to paste to whoever is helping. Press it
  while the problem is happening. It contains no messages, names or addresses.

### Fixed
- **A share's smallest size is now one the graphics card can actually encode** (and carries a
  little more bitrate to suit it).
  When "send my screen at several sizes" is on, the smallest of those sizes was
  270 lines tall — and browsers deliberately refuse to use the graphics card
  for anything under 360 lines, whatever hardware you have. That size was
  therefore encoded on the processor on every machine, forever, which is the
  opposite of what the setting is for. It is now 360 lines.
- **The diagnostics report was answering the hardware question wrongly.** The
  standard way to ask a browser "can this machine encode video in hardware"
  returns *no* on machines that are demonstrably doing exactly that — measured
  here on a computer whose report said no while its graphics card was encoding
  the very thing it was asked about. A report that is confidently wrong is
  worse than no report, because it ends the investigation. It now asks a
  question the browser answers truthfully, and includes what the encoder in
  your live call actually is.
- **Sharing your screen could encode far more pixels than you chose, which is
  CPU taken from the game you are sharing.** The picker's resolution was sent
  to the browser as a preference rather than a limit, and for screen capture
  the browser routinely ignores a preference and hands back the display at its
  full size. Choosing 1080p on a 1440p monitor encoded 1440p — nearly twice the
  pixels — and on a 4K monitor, four times. Since the share is encoded in
  software, and software encoding costs roughly in proportion to pixels, that
  was double or quadruple the work for a picture nobody asked for. The
  resolution is now a real limit, as it always was for the clip recorder. The
  same fix applies to remote-desktop hosting.
- **The diagnostic sampler stopped holding three seconds of measurement open
  out of every five.** A change on 7 September made the log record rates over a
  window rather than lifetime averages, which was right, but it chose a window
  of 60% of the sampling interval — so for most of every five-second tick the
  app was holding a full statistics snapshot of every stream open, on the same
  thread that encodes your screen share. A one-second window records a rate
  just as truthfully at a third of the cost. This is the only change whose date
  falls between the last clean recording in the field logs and the first
  degraded one; that is not proof it caused anything, but it is not worth
  paying for either.
- **The log now records why a share's frame rate is falling, not just that it
  is.** The app already measured encode time, the send queue and the gap
  between them for the stream you are sending, then printed only the frame
  rate. Those three numbers are what separate "this machine cannot encode fast
  enough" from "the network is backing up", and neither had ever reached a log
  file.

### Changed
- **"Send my screen at several sizes" is now off by default**, one day after it
  was turned on. It was cleared by a test rig running a hardware video encoder;
  the shipped app does not get one — every diagnostic line in the field shows
  the software encoder — so the measurement that justified three encodes was
  taken against hardware nobody has. On a machine already working hard to
  encode one copy, two more is what turns a smooth share into a stuttering
  game. The switch stays in Settings, Advanced for anyone with CPU to spare
  and a viewer who keeps freezing.

## 0.9.804 — 2026-09-08

A channel setting you change now reaches everybody, not just your own screen.

### Fixed
- **Changing a channel's settings only reached the person who changed them.**
  A rename, a category move, a slowmode change or a switch between
  peer-to-peer and server-routed calls updated the editor's own screen and
  nobody else's, and everyone else kept the old values until they restarted
  the app. For most settings that was cosmetic. For the call type it was not:
  a member whose app still believed the channel was server-routed could not
  rejoin it at all, because the server refuses the token for a channel that is
  no longer one. Everyone in the server is now told, and their channel list
  refreshes. Switching a voice channel's call type also ends the call in
  progress — the two types cannot be mixed in one room, so everybody is put
  out together and can rejoin on the new one, rather than half the room
  quietly losing the other half.

## 0.9.803 — 2026-09-08

Screen shares get smaller sizes for viewers who cannot carry the full picture,
and the person sharing can turn that off.

### Fixed
- **"Arm automatically" only reminded you to arm.** 0.9.8 added a second,
  undocumented condition: automatic arming happened only on a server you had
  already armed in by hand. The setting still said it applied to every server
  whose owner has clips on, the refusal was reported as "auto-arm did not
  start the buffer" — a failure message for a deliberate decision — and
  nothing told you that arming once by hand was what granted it. Automatic
  now means automatic, on every server that allows clips, which is what the
  setting has always said. The consequence is stated in full above the
  dropdown before you choose it: it records your whole screen continuously,
  with no popup, and nothing leaves your computer until you save a clip.
- **On a server-routed (SFU) voice channel, one viewer with a weak connection
  got a frozen slideshow while everyone else was fine.** Screen shares were
  published as a single 1080p encoding, so the server had nothing smaller to
  give a viewer who could not carry it: it sent them the same bytes as
  everyone else and their connection dropped what it could not fit. Measured
  on a real call: 1920x1080 arriving at 2 frames per second, 899 packets lost
  and 394 retransmit requests in five seconds, eight and a half seconds
  frozen, on a machine whose decoder was idle at 2.6 ms a frame. Shares now
  publish three sizes, so the server can hand a struggling viewer a smaller
  one instead of a broken large one. What each viewer receives does not go up
  and for a weak one it falls sharply; the person sharing spends about 1.6
  Mbps more upstream.

### Added
- **Settings, Advanced: "Send my screen at several sizes".** On by default,
  and the switch for the change above. The benefit goes to viewers on slow
  connections; the cost — two extra encodes and roughly 1.5 Mbps more upload —
  lands on whoever is sharing, so it is theirs to decline. Turn it off if
  sharing makes your machine struggle, for instance while playing the game
  you are sharing.

## 0.9.802 — 2026-09-08

Remote control of a machine you are signed in to stops sending every keystroke
through the server.


### Fixed
- **Controlling your own machine sent every keystroke and mouse move through
  the server, even when the two devices were in the same room.** The picture
  came straight across the LAN; the pointer went out to the server and back,
  so remote control felt a long way behind what the screen was showing. The
  direct controller-to-agent input channel had been open the whole time and
  never once used: it arms only when the helper on the host can prove it will
  serve, and it could only prove that for a session it had opened itself — the
  lock-screen path. An ordinary session, signed in with the app running, keeps
  its key in the app, so the helper stayed silent and input took the long way
  round for the whole of every session. Measured from one machine's own log:
  fifteen consecutive sessions over a fortnight, not one of them armed. The app
  now hands its helper an input-only key derived from the session key, so the
  channel arms and input takes the same short path the video already took. The
  helper can open input and nothing else — not signalling, not the clipboard —
  and it was already being handed every one of those events in plain text, so
  nothing new is trusted with anything. A machine at the lock screen is
  unchanged, and a controller or helper too old to know about this quietly
  keeps using the server, exactly as before.
- **Remote control now survives a dropped connection to the server.** With
  input on the direct channel, a controller whose WebSocket has gone (a phone
  that backgrounded, a flaky network) can still drive the machine: the two
  transports are independent, and refusing to send because one of them is down
  was right only while it was the only one.
- **A file-browsing session could reach the input channel.** Browsing a
  device's files opens no screen, and the documented rule is that a session
  with no screen cannot move a pointer on one. That was enforced on the path
  through the app and not on the direct channel. Now both.

## 0.9.801 — 2026-09-08

A security fix that was finished before 0.9.8 and held back from it, plus the
dependency housekeeping and one gate that would have caught the wake box being
offline for five days.

### Security
- **A file uploaded without a capability could be downloaded by any signed-in
  account that learned its id.** Message and DM attachments were never
  exposed (the apps ask for a capability and encrypt them), but avatars,
  custom join/leave sounds, server icons and emoji are uploaded without one,
  and `GET /files/:id` served any capability-less file to whoever held a
  valid session — including someone you had banned, for as long as they kept
  the id. Found by a live access-control probe on 2026-09-07. Such a file is
  now served only to its uploader, to the people its owner is visible to
  (friends, a shared server, a conversation they started) for avatars and
  sounds, to members of the server (or anyone, once it is public) for icons
  and emoji, and to viewers of the channel a clip was posted in for its
  parts. Uploads older than the capability migration keep working for every
  account, since nothing can scope them. An attachment a client forgot to
  protect is no longer readable by strangers: it is its uploader's alone.
  No change for ordinary use; `FILES_ENFORCE_CAP=0` lifts the scoping as it
  already did for capabilities.

### Fixed
- **A shared screen re-derives its capture when the monitor layout changes.**
  Plugging in, unplugging or rearranging a display used to leave the host
  streaming a surface that no longer existed.

### Changed
- Dependency updates: firebase, google-services, twenty frontend packages and
  the WebRTC library the device path uses. What was held back, and the failure
  proving why, is in `docs/DEPENDENCY_UPDATES.md`.

### Internal
- `check-versions.sh` now covers the LAN waker, which is the one shipped piece
  with no version surface and the one that does not ride a release. It had sat
  five days behind the server while every other check reported agreement.

## 0.9.8 — 2026-09-08

Two failures reported on the same evening — the always-on wake box offline
since the 2nd, and a PC that could not be reached at its Windows sign-in
screen — turned out to be one stale binary and one uninstalled service.
Investigating them turned up a set of defects worth more than either, most of
them things that were quietly costing performance or telling you something
untrue.

### Fixed
- **Sharing your screen no longer takes CPU priority away from your game.** A
  change in 0.9.6 raised the whole app to above-normal priority while a share
  was live, which swept up the clip replay buffer's screen capture along with
  it — the one thing that was never supposed to compete with a game. Only the
  capture and encode processes are raised now.
- **Webcams look far better.** A camera you were not focused on was pinned to
  the lowest quality rung — 320x180 at 15 fps — for the whole call, and
  because nothing ever subscribed to a better one, the sender stopped
  producing it. Cameras now follow the size they are actually displayed at.
- **Remote control stops going the long way round.** The direct
  computer-to-computer path for your mouse and keys never activated for the
  person doing the controlling, so every click travelled to the server and
  back. The handshake that enables it is now answered in both directions.
- **The clip buffer records at the quality you chose.** On a monitor larger
  than the preset assumed, "1080p 60 fps" was recording your whole screen at
  its native resolution and nearly double the bitrate, costing most of a CPU
  core. The frame rate now follows the monitor, so the cost matches the label.
- **The wake button explains itself honestly.** When a machine did not come
  back, it blamed your BIOS even when the reason was that its sign-in-screen
  service had been removed, and it told you to switch on a computer that was
  already on rather than naming the one that was offline.

### Added
- **Watch a webcam beside a screen share.** Cameras now appear in a rail under
  the streams instead of only on the voice screen, and any camera — there or
  on the voice screen — can be made fullscreen. Fullscreen also asks for the
  sharper picture while it fills the display.
- **Automatic clip arming is agreed per server.** Choosing "arm automatically"
  once no longer starts a continuous recording of your screen in every other
  server whose owner turns clips on; each server is agreed to the first time
  you arm there yourself. The setting also explains what it does before you
  pick it, rather than after.

### Diagnostics
- The wake box now reports a refused connection as a refusal rather than a
  network blip, keeps the server's explanation, and fails visibly instead of
  retrying in silence — it had been locked out for five days while looking
  healthy. The server's own refusal now names the cause, the health check
  notices a wake box that is running but being turned away, and the app warns
  when its helper program is not the one it shipped with.
- Latency numbers in the diagnostics log were lifetime averages rather than
  what was happening at the time. They are now measured over a window.
## 0.9.7 — 2026-09-06

A hotfix for the remote-control work in 0.9.6, found by reviewing that change
after it shipped.

### Fixed
- **Ending a control session while input was still queued could leave a key
  or mouse button held down on the shared machine.** The release that ends a
  session is now ordered behind every batch of input queued before it, and a
  batch that belonged to a session which has already ended is dropped instead
  of injected.
- **Refused injections no longer flood the diagnostics log.** When the shared
  machine refuses input (a lock screen, a security prompt, a window running as
  administrator), the log records the first refusal in full, then a short
  summary every ten-fold count or five seconds, then one line when injection
  works again.
- **The diagnostics log keeps about two hours of a control session** (three
  files of 2 MB) instead of truncating within minutes.

## 0.9.6 — 2026-09-06

Remote-controlling a friend's shared screen felt about a second behind. The
loop was measured end to end on one machine (a new rig, below) and the parts
of it the app owns were found and fixed; what a home network adds is now
readable from the app instead of guessed at.

### Fixed
- **Remote-control input now actually travels over the call's own
  peer-to-peer channel.** It never had: both ends created the channel and each
  closed the copy that arrived — which is the peer's own channel — so every
  mouse move and click went the long way round through the server (and the
  edge proxy in front of it) while the app believed it had a direct path,
  with nothing in any log to say so. The channel is now negotiated once per
  connection and survives the end of a control session, so the second session
  in a call is as direct as the first. On a distant server that is two
  internet legs per event less; on the test machine the lane opens on both
  ends within a second of the call connecting.
- **A stalled link no longer banks seconds of stale pointer motion.** The
  motion valve used to engage at 64 KiB of unsent input — five to ten seconds
  of movement replayed late once the link recovered — and, on the direct
  channel, to move frames onto the relay mid-session, where a press and its
  release could arrive out of order. On a direct peer-to-peer call (and on
  the relay) it engages at 4 KiB now (a few hundred milliseconds), holds
  motion in place until the pipe drains, and never changes pipe under a
  session. On an SFU call the valve cannot see the data path's queue yet, so
  it does not engage there.
- **Clicks cannot overtake the move that placed them.** The host used to hand
  the pointer position and the click to the desktop as two separate,
  un-awaited IPC calls with no ordering between them; a click and any motion
  still pending now go as one batch, successive batches are queued in order,
  and there is half the IPC traffic per click.
- **The host's input path keeps its CPU under a game.** The streaming priority
  boost skipped the app process itself — the one that services every IPC call
  and runs the injection worker, the two hops between the host page and the
  desktop — and the worker ran at normal priority. Both are raised while a
  share is watched. (What was measured: with the host page's main thread 60%
  busy, pointer-to-inject-call went from 1 ms to 25 ms typical / 65 ms at the
  90th percentile while the picture moved 5 ms — the input leg is the
  contention-sensitive one, which the batching addresses; the boost is for
  the hops the rig cannot reach.)

### Diagnostics
- `await __pucaMeshDiag(5000)` and `await __pucaVoiceDiag(5000)` measure the
  delay of a share over a five-second window of real use: jitter buffer (and
  the hint the app asked for, read back), processing, decode, encode, the
  sender's pacer, frames parked in the media-encryption transform, and the
  selected network path's protocol and round trip — enough to say which stage
  owns a slow share. An SFU viewer now gets numbers for the tracks it
  subscribes to; before it got none.
- The unattended log sampler runs on both ends of a remote-control session
  on desktop, every second, with the same fields and which pipe the input is
  on (`lane=mesh-dc|sfu-data|relay`); `[p2p-input] peer N: no P2P lane after
  2 s` is logged when a session stays on the relay. A browser or phone viewer
  writes no sampler line (there is no log file to write to): read
  `await __pucaMeshDiag(5000)` from DevTools there instead. The desktop log
  now rotates at 2 MB with two archives kept, so a session's samples survive;
  the default 40 KB file self-truncated within minutes of sampling. While the
  desktop refuses injected input (a lock screen, a UAC prompt, an admin
  window) the log gets the first refusal in full and a count after that, not
  one line per mouse move.
- `frontend/e2e/rc-latency-2peer.mjs` measures glass-to-glass and
  pointer-to-desktop latency of the in-call share on one machine (loopback,
  synthetic desktop): 1080p30 measures p50 ≈ 40–60 ms glass to glass and
  1 ms from the viewer's pointer to the host page's inject call — the floor
  the app's own pipeline sets (the IPC hop, the worker and the OS injection
  are outside the rig).

A readiness pass before the project is advertised looked at what a stranger
meets first — the user guide, the sign-up form at the end of an invite link,
the phone app's settings, the Android app's web view — and at what an operator
needs on the day strangers arrive. Nothing here changes the protocol or the
database.

### Changed
- **The user guide describes the app that ships.** `docs/USER_GUIDE.md` was
  rewritten against the current client: every control is named by the label
  or tooltip you will find in the app (Join a Server, Add Reaction, Edit
  Profile, Upload Avatar, Generate Invite Link, and so on), and the old
  layout drawing, the developer-server address, the emoji drawn as buttons
  and the "Create Text Channel" step that stood where "add a reaction" should
  have been are gone. A lint check now refuses a `localhost:` address or an
  emoji-as-button anywhere in that file, so it cannot drift that way again.
- **An invite link and a sign-up code are told apart on the sign-up form.**
  Some servers require a sign-up code from whoever runs them before an
  account can be created; that is not the code in an invite link, but the
  form called both "invite code". When you arrive by an invite link on such a
  server, the field is now labelled "Sign-up code for this server (not the
  invite link you clicked)" and a line under it explains that the link joins
  you to the server once your account exists. If you paste the link's own
  code there, the error says exactly that instead of telling you to check for
  typos. The invite dialog's share text tells the person sharing to send the
  sign-up code along with the link on such servers. Servers with open
  registration, and sign-ups that did not start from a link, read as before.
- **The phone app no longer offers settings that cannot do anything on a
  phone.** The Keybinds tab, and the Screen control group under Privacy &
  Safety (the remote-control kill-switch hotkey and "Stop when I touch my
  mouse or keyboard"), are hidden in the Android app: a phone has no host
  agent to inject input and no kill switch to bind. The Push-to-talk and
  Push-to-mute key rows under Voice & Video are still there when that input
  mode is selected. The desktop app and the browser are unchanged.
- The security model's "check this yourself" recipe and its threat table now
  say that encryption for calls is required by default (since 0.8.130),
  matching the setting's actual default.

### Security
- **The Android app's web view now carries a Content-Security-Policy.** The
  web origin and the desktop app already had one; the page bundled into the
  Android app had none. Every APK built through the Android build (full or
  Lite) now has a policy equivalent to the web origin's header written into
  its bundled page: scripts only from the app itself, connections only to the
  server the build was made for (and the call server it hands out per call),
  no embedded objects. A build without a usable server address fails at this
  step rather than shipping a policy naming the wrong server. The web app and
  the desktop app are untouched.

### For self-hosters
- **An abuse runbook for the day the instance gets a public audience.**
  `deploy/ops/README.md` now walks through, with every command real and every
  behaviour cited to the file that defines it: rotating the sign-up code and
  exactly what that does to codes already handed out (server invite links
  are unaffected); removing an account and its uploads with `psql`, since
  there is no instance-level admin API; watching storage against the
  per-user quotas, which have no global cap; what kick, timeout, ban, block
  and report each do and where they live; and proving that the rate limiter
  counts per visitor behind Cloudflare. Linked from the deployment guide.
- **The health check now catches a collapsed rate limiter.** On a box behind
  Cloudflare, `healthcheck.sh` asserts every five minutes that the Caddyfile
  carries the global `servers { trusted_proxies … client_ip_headers
  CF-Connecting-IP }` block from `deploy/cloudflare/caddy-behind-cloudflare.snippet`;
  without it every per-visitor limit is keyed on the edge address and the
  whole internet shares one bucket, so one visitor's burst rate-limits
  everyone. A missing block, an unreadable Caddyfile, or the nonexistent
  `{http.request.client_ip}` placeholder each write a FATAL line to
  `health.log` and syslog; the check never edits or reloads Caddy. Two knobs:
  `CADDYFILE` for a Caddyfile that lives elsewhere, and `OPS_BEHIND_CLOUDFLARE=1`
  (or `=0`) to override the Cloudflare detection.

## 0.9.5 — 2026-09-06

A second adversarial pass over the same boundary, this time against 0.9.4,
looked for what a member who has been removed, blocked, or hidden from a
channel could still do or learn. It found twenty-five smaller holes in that
family; all are closed here. The ones you will notice come first.

### Security
- **Invites expire after 7 days unless you choose otherwise, and stop working
  when the person who made them leaves.** Both invite dialogs now offer 1 hour
  to 30 days or Never and preselect 7 days; an invite created without choosing
  gets 7 days (a client older than this release that picks Never gets 7 days
  too, until it updates — never-expiring codes now have to be asked for
  explicitly). When the member who created an invite is kicked, banned, leaves
  the server, or deletes their account, every invite they created is revoked
  on the spot, and invites whose creator had already left are removed on
  upgrade. The invite list shows who created each code, and creating or
  deleting one is written to the server's audit log.
- **Blocking someone also unfriends them** and withdraws any pending friend
  request between you; unblocking does not put the friendship back. Someone
  you have blocked, or who has blocked you, no longer sees whether you are
  online anywhere: not in the live online/offline notices, and not in the
  member list of a server you share, its members-with-roles list, or user
  search, where you now always read as offline to them. A friend request
  across a block is a real request on the sender's side — sending it again
  says "already pending", it sits in their outgoing list — but the other
  person never sees it: it is missing from their incoming list, and accepting
  or rejecting it by id answers "not found"; unblocking discards it, which to
  the sender looks like a rejection. Blocking an id that does not exist, or a
  deleted account, answers the same empty success as blocking a real one and
  writes nothing. On upgrade, every friendship and every pending friend
  request still sitting beside a block made before this release is removed
  once (migration 063), so people you had blocked disappear from your friends
  list without any action from you; unblocking one of those older blocks
  clears anything that pass left behind.
- **A role with Manage Channels no longer sees channels hidden from it**
  unless it is Administrator (or the owner). Until now Manage Channels
  anywhere in your roles — `@everyone` included — quietly overrode every "hide
  this channel from that role" rule for you; on a server where `@everyone`
  carried it, hiding a channel did nothing at all. A channel manager who is
  hidden from a channel cannot open its settings in the app (that editor
  lives inside the channel); the overwrite API still accepts their
  server-level Manage Channels, and an administrator or the owner can undo
  the override for them.
- **Leaving a call now cuts your media off from the others immediately, and
  theirs from you**, whether you left or were removed: the remaining
  participants close the connection the moment the roster drops you, rather
  than waiting for a separate "stopped streaming" signal that a client could
  skip.
- **Your keys are handed out only to people who have a reason to hold
  them.** A user's identity and signing public keys could be read by any
  signed-in account for any id; now only that user, their friends, members of
  a server they share, and people they have written to get them, and a
  deleted account, a stranger and an impossible id all get the same "not
  found". A block does not withhold these keys: they are what a shared voice
  call's media encryption and its connection pin are built from, and what
  decrypts the direct messages you already have, so blocking someone changes
  nothing about call encryption or about reading an old conversation. The
  per-device DM key list, which exists only to send a new direct message, is
  refused across a block.
- **Revoking a device signs out every connection that device signed in**, not
  only the one that proved it was that device.
- Seeing who reacted to a message, and reacting or un-reacting yourself, now
  need "Read Message History" in the channel, like the message list does.
- "Mark server as read" no longer marks channels you cannot see, so getting
  access to one later no longer hides what was posted in the meantime.
- A chat message sent into a voice channel now needs Send Messages there and
  honours timeouts, exactly like a message into a text channel. The mute,
  deafen and clip-armed status pings of someone who is in the call are
  exempt: they need only the right to see and connect to the channel, so a
  member who can join but not send still shows their state to the room.
- Clip proposals are re-checked against what each person can see at the
  moment every frame is sent: a proposer or approver who has been removed
  from the voice channel stops receiving them, cannot vote, and cannot fetch
  the proposal, and a consent prompt that was waiting for their device to
  come online is dropped instead of ringing for a call they were removed
  from. An approver who cannot see the text channel the clip would be posted
  to is still asked and their vote still counts, but the proposal no longer
  tells them which channel that is. A server's pinned clips channel is not
  shown to members who cannot see it.
- File offers and direct messages waiting for a device to come online are
  re-checked at delivery: one that a block, or a change to "Allow DMs from
  server members", now forbids is not handed over.
- Sending a file to someone who hides their online status now looks the same
  to the sender whether that person is online or not; the file still reaches
  them when they are.
- Moving or disconnecting someone from voice requires being able to see the
  channel they are in; reporting a message requires being able to read its
  channel; a friend request to a deleted account answers "User not found",
  and deleted accounts never appear in friend or request lists; leaving a
  room you never joined no longer announces you leaving it to the people in
  it; and the operator-only migration password reset now signs the account
  out everywhere instead of leaving old sessions and devices valid.

## 0.9.4 — 2026-09-06

An adversarial audit of the boundary between members and non-members confirmed
that nobody outside a server can read its content, and found a set of smaller
leaks and stale grants around that line. All of them are closed here; most are
invisible in normal use, and the ones you may notice are listed first.

### Security
- **Members of the oldest servers may lose channel and role management they
  never should have had.** A very early database migration gave the
  `@everyone` role of every server that already existed when it ran a
  permission mask copied from another product's number layout; under ours it
  read as Manage Channels, Manage Roles, Kick and Ban for every member, and
  Manage Channels also made every "hide this channel from that role" rule
  inert (the same mask also handed everyone the voice moderation controls:
  mute, move, priority speaker). Servers created since were never affected.
  Those `@everyone` rows are now reset to the ordinary member defaults plus
  the anyone-can-manage-checklists behaviour those servers were deliberately
  left with, and the affected servers' channel keys rotate; if a control
  disappeared from your sidebar, that is why, and the owner can grant it back
  through a real role.
- **Revoking "Connect" on a voice channel now removes the person from the
  call**, in both mesh and SFU calls. Until now it only stopped them
  rejoining.
- **You cannot use Manage Roles on yourself** unless you are an administrator
  or the owner. A role's per-channel overrides are not permissions, so a
  moderator could give themselves a permission-less role whose override opened
  a hidden channel, or remove from themselves the role whose override hid it.
- **Losing access to a channel now stops its notifications too.** Message
  notifications that were waiting for you to come back online, and clip
  proposals still open for a vote, are re-checked against what you can see
  now: a kicked, banned or newly hidden-from member no longer receives them,
  cannot vote, and cannot fetch the proposal.
- **Direct messages between two people who share no server are refused**
  unless they are friends or the recipient wrote first. The Settings toggle
  "Allow DMs from server members" now means exactly that: with it on, people
  who share a server with you can write to you; with it off, only friends and
  people you have written to. A deleted account can no longer be messaged, and
  the per-device keys a sender needs are handed out under the same rule.
- **Pinned messages and edit histories respect "Read Message History".** A
  member denied that permission could read message bodies through both.
- **A private moderator queue can no longer be salted.** A report must name a
  message in this server, and a person who is a member of it (or the author of
  that message); the moderators' list no longer shows names or ids that were
  planted from elsewhere.
- **Attachment capabilities are enforced by default.** A file uploaded with a
  capability is served only to a client presenting it, so an account that has
  been kicked, or that merely learned a file id, no longer fetches the blob.
  Every official client has sent the capability since 0.8.134; self-hosters
  with older clients still in the field can set `FILES_ENFORCE_CAP=0` while
  they update.
- **Several routes gave away whether an id exists, or where someone else
  is.** Marking a channel read, deleting someone else's file, moving a member
  who is in a call on another server, reading a stranger's personal checklist,
  parenting a task to one in another list, and replying to a message from
  another channel all answered differently for "does not exist" and "not
  yours"; each now gives one answer that says nothing about what you cannot
  see. Listing who is in voice accepted a channel's *name* as a room id, so a
  channel named after another server's room showed its occupants; rooms are
  now matched by id only.
- **Safety checks no longer fail open on a database error.** Ban, timeout,
  block and accepts-DMs lookups refuse when the database cannot answer,
  rather than treating "no answer" as "allowed"; the same for whether a clip
  approver shows as online, which also now honours "Show online status".

## 0.9.3 — 2026-09-05

### Security
- **Direct messages are now sealed under keys your password cannot unlock.**
  Until now a DM was sealed under a key derived from both people's identity
  keys — and your identity key is what your password unwraps, so someone with
  a copy of the server's database who cracked your password could read every
  DM you ever exchanged. Each DM is now sealed under a fresh random key that is
  wrapped only to your devices' session keys and to your account's history key,
  whose private half is wrapped under your 12-word recovery code and nothing
  else. A cracked password reads none of them. On a new device, new messages
  arrive as usual; older ones show as locked until you enter the recovery code
  there — it stays until that device signs out. **Accounts from before this release turn it on by generating a
  new recovery code in Settings → My Account**; a conversation switches only
  when both people have, and every device either of you has used in the last
  two weeks can read the new format — nothing you have installed is sent a
  message it cannot open. Messages from before the switch stay as they were.
  This is not per-message forward secrecy; the security model says exactly
  what it is.
- **The server cannot add itself as a reader of those messages.** Every key a
  message is sealed to — each device's session key and the account's history
  key — is signed by the account, and a sender checks each signature before
  using it. The signing key itself is vouched for to each contact under the
  two identity keys already pinned between them (the ones the safety number
  covers), in a form the server cannot compute. A key the server lists on
  its own is ignored; a signing key it substitutes fails that check and the
  conversation stays as it was. Published keys are write-once, so a stolen
  session token cannot replace them.
- **Sign-in timing no longer depends on your password.** The secret exponents
  in the SRP exchange go through a fixed-width Montgomery ladder with exponent
  blinding.
- **A message that was never encrypted, in a conversation that is, is now
  labelled as such.** Every plaintext row already carried a "Not encrypted"
  tag. One that arrives *after* the conversation was carrying sealed messages
  — which no app of ours would write — is now badged "Not encrypted —
  unexpected" in red: the server, or someone with its database, put it there.
- **Your sign-in verifier is now derived with Argon2id.** The server never sees
  your password; what it stores is an SRP verifier, and until now that verifier
  was derived with two plain SHA-256 calls — so someone holding a copy of the
  database could test guesses against it about ten thousand times faster than
  against the Argon2id-wrapped identity key beside it. New accounts, password
  changes and every kind of reset now derive the verifier at the same Argon2id
  cost as that wrap. **Existing accounts move across automatically the next
  time you sign in** from a current client: the app proves your password the
  usual way and, in that same exchange, hands the server a replacement
  verifier, which it accepts only because the proof succeeded. There is no
  separate "upgrade" request that a stolen session could call. Until you sign
  in, your account keeps the old verifier; a database copy taken before then is
  as attackable as it always was.
- Older clients keep working: a client from before this release still signs in
  and can still register or reset a password, and the server records which
  derivation such a client used rather than assuming the new one — assuming it
  would have locked those accounts out of every current client. **One
  consequence:** once you have signed in from a current app, an app from before
  this release can no longer make a *fresh* sign-in to that account until it
  updates; already-signed-in ones are unaffected. Desktop updates itself and the
  mobile app updates over the air.
- **The Windows build can now sign its binaries.** Nothing changes until a
  certificate exists: with none configured the build is unsigned exactly as
  before. When one is (an environment variable; see `docs/CODE_SIGNING.md`),
  the app, the installer and the helper binaries are signed in the one order
  that keeps auto-update working.

### Added
- **Linux hosting transport (groundwork; the Linux desktop app is still
  unreleased).** The Linux helper that captures the screen and injects input
  (X11) has existed for a while; what it lacked was any way for the desktop app
  to reach it — on Windows that is a named pipe. It now has a Unix socket:
  owner-only (0700 directory, 0600 socket), one client at a time, and every
  connection's uid checked by the kernel before the token handshake. Exercised
  end to end against the built helper, headless. A full controller session
  through a Linux host has not yet been run; the FAQ says exactly where that
  stands.

### Changed
- The Lite build's description now says what it is: it cannot be remotely
  controlled (no host agent is installed), but it is not a build with the
  screen-capture code compiled out — no build that can share a screen could
  be. The README, the FAQ and the installer text were corrected.
- A new FAQ (`docs/FAQ.md`) says what works on each platform, and the security
  model now says that the client — not the server — is what marks a message
  that was never encrypted.
- **Opening a voice channel no longer drops you into a silent call.** On a
  browser that cannot end-to-end encrypt live media (Firefox, Safari, iOS) with
  “Require encryption for calls” on — the default — the app used to auto-join
  the channel anyway, muting you and everyone else by design, and only then
  show the notice explaining why. The notice now comes first and the auto-join
  does not fire; Join Voice is still there if you want it, and the notice says
  what to do instead: a Chromium-based browser, or the Windows or Android app.
- **Turning that setting off now says what you get.** With encryption not
  required, the same browsers used to join with no notice at all, which read as
  “encrypted anyway”. A warning now sits above Join: the call will be
  transport-encrypted only, and the server can access your voice and video.

### Fixed
- **Updating part of your profile no longer fails.** Changing, say, your bio
  without also changing your status hit a bad SQL placeholder and returned an
  error; the query is now built from the fields actually present.

### Upgrading
- **Update the server first, then the clients.** A current client refuses to
  create an account or change a password against a server older than this
  release: that server could not record which derivation produced the
  verifier, and the account would never sign in again. An older client keeps
  working against the new server — it signs in, reads and sends — as rehearsed
  with a real 0.9.2 client against this backend.
- If you have enrolled a computer as a remote-control host, its background
  service holds sessions of its own. Sessions it created before this update
  count as "recent" for up to two weeks, so forward-secret DMs to and from
  that account may start up to two weeks after the update rather than at once.

## 0.9.2 — 2026-09-03

A follow-up to 0.9.1 for one problem that could not fix itself, plus the
groundwork for publishing the source.

### Fixed
- **"Live connection failed" that never cleared.** If you updated from an older
  release, the pre-rename `app.exe` was left in your install folder, still
  launchable — and a taskbar pin aimed at it started a months-old client rather
  than failing. That client cannot open a live connection to a 0.9.1 or newer
  server: it signs in, then shows a connection error blaming your firewall,
  which nothing on that screen can fix. The installer now removes the
  superseded binary and stops the background helpers that were holding their
  own files open and preventing replacement. **If you have a pin that still
  misbehaves, unpin it and pin again from the Start Menu.**
- **That error screen told you two untrue things.** It said the problem
  "usually clears by itself" while nothing was retrying, and it blamed a
  firewall — the least likely cause. It now says what actually happened, and
  when your copy is out of date it says so and offers the update.
- **A backend restart no longer throws an error at everyone connected.** The
  app gave up reconnecting after about three seconds, which is shorter than a
  restart takes, so every server update produced an error dialog for a
  condition that resolves on its own. It now waits about fifteen.
- **The source link the licence requires is reachable.** Settings → App Info
  shows the licence and links the source of the version your server runs, which
  the AGPL entitles you to and which previously existed only as an endpoint
  nobody could find.

### Changed
- Documentation now states what the software does rather than what was once
  planned: that the installers are unsigned and warn on first run, that
  encrypted call media needs a Chromium-based browser, and that search runs on
  your own device over the conversation you have open.

## 0.9.1 — 2026-09-03 (the launch release)

Everything the launch-readiness pass found, in one update.

### Added
- **Download your data.** Settings → Privacy & Safety will produce a single
  JSON file holding your account's own rows — profile, memberships, friends,
  the messages you wrote, tasks, uploads, devices and preferences — decrypted
  on your own machine by your own keys, with anything this device cannot open
  left as ciphertext and counted in the summary. It asks for your password,
  and allows one export a minute. Other people's messages are not included:
  they are theirs.
- **A plain statement of what leaves your device and what your server can
  see**, in Settings → Privacy & Safety, next to the export. It names the
  metadata a server operator can read, what it cannot read, and the two
  places anything is fetched from a third party.

### Fixed
- **Voice hotkeys that worked about half the time.** Push-to-talk, mute and
  deafen from inside a game now come from two independent sources: the system
  hook, and a 20 ms check of the physical key state that catches a press or
  release the hook missed. Windows removes a hook without warning when the
  machine is loaded, and a key released on a security prompt was never seen
  at all; one lost release used to leave push-to-talk open and swallow the
  next press too, which is why it felt like every other press worked.
  Hotkeys could also vanish whenever the app wrongly believed it still had
  focus while a game was in front, and for a mouse button pressed with the
  pointer outside the window; the answer now comes from Windows itself. Keys
  sent by a gaming mouse's own software (G HUB, Synapse) or by AutoHotkey
  were being ignored as "injected"; only Púca's own remote-control input is
  now. A game going fullscreen mid-call used to restart the whole hotkey
  system, closing a held push-to-talk. A Ctrl or Shift pressed in the same
  instant as its key could go unseen by a toggle. A hotkey on a mouse button
  no longer stops working while the message box you type in has focus, and a
  quick settings change can no longer leave one keypress handled twice. If a
  game runs as administrator, Windows hides its keys from every program that
  does not, and Púca now says so in a banner instead of failing silently.
- **Taskbar pins and shortcuts left dead by the 0.9.0 rename.** 0.9.0 renamed
  the program file from `app.exe` to `Puca.exe` (`Puca-Lite.exe` for Lite), and
  a taskbar pin you made yourself kept pointing at the old name. This update's
  installer repairs every pin and shortcut of ours that no longer resolves. If
  a pin still shows an error afterwards, unpin it and pin Puca again from the
  Start Menu.
- Password-reset and email-verification tokens are stored hashed on the
  server; a database dump no longer contains a usable reset link.
- The obsolete `sessions` table (raw login session keys, written by nothing
  since 0.9.0) is dropped.
- **Updates could stop looking after one wrong answer.** The desktop and
  mobile update checks try more than one address; a reply from something that
  was not Púca used to end the search instead of moving on to the next one,
  leaving the app on an old version with no sign anything was wrong. The
  failure message now names what would help.
- Joining a call from Firefox, Safari or iOS now says up front that the
  browser cannot encrypt live media, and what your options are, instead of
  the call simply being silent in one direction.
- Sharing a folder that sits on a network drive is refused when you pick it,
  naming the reason, rather than being accepted and then failing on every
  browse.

### Security
- Keystrokes sent by someone controlling this machine through My Devices
  still cannot trigger its owner's hotkeys. The new key-state check added
  for reliability reads the same table Windows fills for injected input, so
  it is explicitly blinded to keys Púca itself is injecting.

### Changed
- **Deleting your account now also removes the files you uploaded** —
  attachments, your avatar, sounds — after a 30-day grace period (operators
  can set `DELETED_ACCOUNT_FILE_GRACE_DAYS`). Server icons and custom emoji
  you contributed stay with the server. The deletion screen says so.
- On the desktop, the "remember this device" seed for unattended remote
  control is sealed with Windows data protection (DPAPI) instead of being
  kept in the app's web storage.
- The WebSocket no longer accepts a session token in the URL; every app
  since 0.9.0 sends it in a header. A native background helper older than
  0.9.0 updates together with the desktop app.

### For self-hosters
- Relay (TURN) responses are verified for integrity end to end; the check has
  been proven against a production coturn.

## 0.9.0 — 2026-09-03

### Added
- Sign out on one device without touching the others, and revoking a device
  from the Devices tab now really ends its sessions.
- Invites are a permission (Create Invites); attaching files is honoured at
  the upload door; camera and screen share are permission-checked before a
  single frame is sent, and other people's video is shown only once the
  server has confirmed it.
- Messages show an "(edited)" marker.

### Fixed
- In-app password change was refused on 0.8.136; it works again.
- Invite links expired early on servers whose database runs in a non-UTC
  time zone.

### Security
- File transfers and mesh calls pin the other side's connection certificate
  through the identity-authenticated handshake; channel keys are bound to
  their channel and epoch; deleting an account scrubs device shares, wrapped
  keys and device names; the agent's file jail and relay handling were
  hardened; offsite backups refuse to ship unencrypted.

### Changed
- The Windows program file is now `Puca.exe` / `Puca-Lite.exe`.
- Existing remote-control file grants under system folders (AppData,
  Program Files) are refused from this version on.

Older releases: see the git history of `frontend/src-tauri/tauri.conf.json`.
