### Added

- **Reading a conversation on one device takes its notification off your
  others.** Opening a channel or a DM on your phone used to leave its
  notification sitting on the PC, and the other way round, until you opened it
  there too. Now, while Púca is running on the other device (the desktop app in
  the tray counts), its notification for that conversation goes within a
  moment, and its unread counts catch up; **Mark as Read** on a server does the
  same for every channel of it. In the web app with **Notifications while Púca
  is closed**, a notification read elsewhere goes the next time that device is
  notified of anything, or when you open that conversation there. Only ids
  travel, over your own devices' connections to your server: nothing new
  reaches Google's, Apple's or any other push service. It comes with the update,
  and needs your server updated too. Not yet in the Android app while it is in
  the background (that needs a new APK; opening the app clears its
  notifications, as before), and since Android keeps one notification per
  server, a channel's notification there goes only when the whole server is
  marked read.
