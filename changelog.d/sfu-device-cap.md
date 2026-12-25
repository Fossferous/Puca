### Fixed

- **Joining an SFU channel's call again no longer says it is "already open on your maximum number of devices".**
  An account may be in an SFU channel's call on two devices at once, but Púca counted each
  connection to the call rather than each device, and a device makes a new connection every time
  it joins. So a phone that dropped out and joined again while the desktop was still in the call
  was refused as if it were a third device, until the server noticed the old connection had gone,
  and a single device was refused after two tries that did not connect. It now counts devices,
  and a device's own earlier connections no longer count against it; a third device is still
  refused. This is a server change: no app update is needed.
