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
