### Security

- **The URL library is updated.** The library Púca's server and desktop app
  use to read web addresses, url, had a flaw where an address with many
  nested `blob:` parts could crash whatever asked for its origin
  (RUSTSEC-2026-0592). Púca's own code asks only of push-service addresses it
  has already checked, which cannot take that shape; the libraries it builds
  on may ask too, so it is now on the fixed version, 2.5.9. This comes with
  the server update and the desktop app update.
