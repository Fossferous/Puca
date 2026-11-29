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
