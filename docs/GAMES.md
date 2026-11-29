# Games — Poker and Blackjack in a voice call

Hold'em and Blackjack played with the people in your current voice call, for
free chips that exist only at that table - **as Discord-style Activities**
(*Activities*, below): available on every server by default, started from a
launcher in the call's controls, and seen live by everyone in the call. **The
rules engine, the wire contract, the server half and the client half are built
and tested, and were integrated and walked live together.** The server plays
tables bound to calls (`src/games.rs`), reads the owner's `games_enabled`
switch and `PLAY_GAMES`, pushes the switch to every online member, runs the
clocks and the disconnect grace, and confirms `games` to clients that announce
it; the client draws both tables on desktop and on a 390x844 phone, the
launcher, the picker, the notice, the call-grid tile and the sidebar marks, and
carries the owner's toggle. This page is the design, the contract the engine,
the frames, the server and the client keep, and the record of what each half
decided as built.

| piece | state |
|---|---|
| Rules engine: `crates/puca-games` (Hold'em, Blackjack, evaluator, shuffle) | **built**, pure Rust, tested (below) |
| Wire contract: every frame, view, event, refusal and end reason; the `games` capability; fixtures both sides parse (*Frames*, below) | **built**, tested; the server confirms `games` (`GAMES_SERVED = true`) |
| `PLAY_GAMES` (1 << 28) and `servers.games_enabled` (migration 073, **default on** since 2026-10-03) | **built**; read by the server (the gate, `GET /servers`, the owner-only `PATCH /servers/:id/settings`, the invite join), written by the owner's toggle in Server Settings and pushed to every online member (`GamesEnabled`) |
| Activities: the launcher, the picker, the "<name> started Poker" notice, the call-grid tile, the sidebar marks, `opened_by`, the pushed switch | **built** (*Activities*, below), walked live by `e2e/games-live.mjs` and at 390x844 by `e2e/games-walk.mjs` |
| Server tables bound to a voice room, handlers, timers, grace, sweep branch, teardown | **built**: `src/games.rs`, tested in `src/games_tests.rs` (*As built*, below) |
| Client table view, desktop + 390x844 phone; the owner's toggle; `PLAY_GAMES` in the role and channel editors | **built** (*The table on screen*, below) |
| Both halves together, live | **walked**: `frontend/e2e/games-live.mjs` (four players and a spectator through the real UI and server, every frame scanned for leaked cards) and `frontend/e2e/games-walk.mjs` against the real server (*Integration*, below) |

## Owner decisions (fixed)

- **The server deals.** It shuffles with the OS CSPRNG, holds the hidden
  cards, and sends each player only their own. Clients send intents; the
  server's engine decides what is legal.
- **Free chips per table.** Everyone sits down with the same stack. Nothing
  persists when the table closes. Chips can never be bought, sold,
  transferred outside play, or exchanged for anything, and there are no
  prizes. **No real money, ever.**
- **One table per call.** A voice call holds at most one game table at a
  time, of either game. Opening a second one — another Poker table, or
  Blackjack beside Poker — is refused with a clear message ("a Poker table is
  already open in this call; it has to close before another game can start")
  until the first closes.

- **Games work like Discord's Activities** (2026-10-03, the owner: "I want
  it to work similarly to discord's games"). Available by default on every
  server, new and existing; the owner can switch them off. Started from an
  Activities launcher in the call's controls; everyone in the call sees an
  activity start, live, and can join or watch it; `PLAY_GAMES` is "Use
  Activities". The whole model is *Activities*, below.

**Defaults the lead chose with that direction (2026-10-03)** - each a
one-line change if the owner wants otherwise:

- **Blackjack deals 1.5 s after the last bet** (`LAST_BET_DELAY`), not at the
  instant everyone has bet, so the last bettor - and everyone watching - sees
  the bets on the table before the cards come.
- **An empty table still closes after 5 minutes** (`IDLE_LIMIT`, `idle`).
- **The first-sit disclosure stays once per server per device** (remembered
  per account on that device, `gamesDisclosure.ts`).
- **A moderator's "remove player" stands them up** (the engine's `leave`; they
  may sit again). To keep someone out of a game, deny them `PLAY_GAMES`.
- **On a phone the table view hides the message composer**, and "Back to
  call" brings it back.

The second point is also the legal line. Gambling is, almost everywhere,
consideration + chance + prize; with no money in and nothing of value out it
is a game. It is also why chip balances must not persist: poker moves chips
between players by design, so with lasting balances losing on purpose to a
friend (chip-dumping) *is* a transfer, and the "no transfer" rule would stop
being enforceable.

## Defaults (changeable)

The lead chose these; each is a field of `HoldemConfig` / `BlackjackConfig`
in the engine, so changing one is a one-line decision, not a rewrite.

| | default | field |
|---|---|---|
| Poker variant | No-Limit Texas Hold'em, cash table | — |
| Seats | 6 (fits a phone; engine allows 2–9) | `max_seats` |
| Starting stack | 1,000 | `starting_stack` |
| Blinds | 5 / 10 | `small_blind`, `big_blind` |
| Who sets stack/blinds | the opener, before the first hand; locked after | `configure()` returns `ConfigLocked` once a hand was dealt |
| Odd chip of a split pot | first winner left of the button | — |
| Turn clock | 30 s; on expiry check if free, else fold | `turn_clock_secs` |
| Clock expiries in a row before sitting out | 2 | `timeouts_before_sit_out` |
| Leaving | between hands any time; mid-hand = fold now, seat freed when the hand ends | — |
| Coming back | you get the stack you left with (leaving is never a refill) | — |
| Busted player | may take a fresh starting stack | `allow_rebuy` |
| Blackjack | against the house only | — |
| Shoe | 6 decks, reshuffle at the cut card (75%), never mid-round — except that if one round empties the shoe, the discard tray is shuffled back in | `decks`, `penetration_percent` |
| Dealer soft 17 | stands (S17) | `dealer_hits_soft_17` |
| Blackjack pays | 3:2, odd bets rounded down (15 pays 22) | `blackjack_pays` |
| Double | on any first two cards | — |
| Double after split | yes | `double_after_split` |
| Split | any two equal-value cards (10-J-Q-K equal), up to 4 hands | `max_hands` |
| Split aces | one card each, no resplit | `resplit_aces` |
| Insurance, surrender | none | — |
| Dealer peek | with an ace or ten-value up card | — |
| Blackjack bets | min 10, max 500 | `min_bet`, `max_bet` |
| Blackjack deal | 1.5 s after the last bet when everyone at the table has bet; else 15 s after the first bet | `LAST_BET_DELAY`, `BET_WINDOW` (`src/games.rs`) |
| Empty table | closes after 5 minutes with nobody seated | `IDLE_LIMIT` (`src/games.rs`) |

## Trust: what the server can see

**The server deals, so whoever runs it could technically see the cards.** A
modified client cannot cheat — it never receives another player's hidden
card, cannot act out of turn, and cannot invent chips — but the operator, or
anyone with root on the server or a patched backend, can read live hole
cards and the rest of the deck out of memory. On a friends' server the owner
is often also a player. That is said plainly, twice:

- in the table, the first time someone sits down: *"Chips are free and worth
  nothing. This server deals the cards and its operator could see them."*
- in `docs/SECURITY_MODEL.md` §2 (*What the server operator can see*), when
  the server half ships.

What the server learns that it did not already know: who sat at a table and
how chips moved — in memory only, gone when the table closes, consistent with
Clips' rule of no durable record of who was in which call.

**No commit-reveal in v1.** A "provably fair" scheme (the server commits to a
seed, players add nonces, the seed is revealed after the hand) was considered
and dropped for v1 because the obvious version is unsound here:

- *Grinding.* The server sees players' nonces before it must deal; a seated
  operator could choose their own nonce last. Every player would have to
  commit to `H(nonce)` before anyone reveals, and every client would have to
  check the full nonce set, including whose nonce was ruled missing and why.
- *It leaks mucked hands.* Revealing the seed and nonces lets every client
  recompute the whole deck, including folded and mucked cards — breaking the
  "a mucked hand is never shown" promise below. The alternative (salted
  per-card commitments, reveal only shown cards) proves no card was
  substituted, not that the shuffle was uniform.
- Neither stops the operator *peeking*, which is the realistic threat.

If it is ever added, it drives the SAME shuffle (`rng::shuffle` over a
committed stream instead of the OS), so the uniformity test still covers the
shipped code. Operator-proof dealing (cryptographic "mental poker") was
measured at ~93 ms per player per deck pass on this desktop *without* the
zero-knowledge shuffle proof that makes it safe; with the proof, on phones,
every hand would wait seconds on the slowest player. Not planned.

## The engine: `crates/puca-games`

Pure and deterministic: no I/O, no async, no clock, no randomness of its own.
The workspace's `crates/*` glob makes it a member; its only dependency is
`rand` 0.8, already in the lockfile for the backend.

- **RNG injected.** Every shuffle takes a `GameRng` (anything yielding uniform
  `u64`s). Production passes `rng::os_rng()` (getrandom); tests pass
  `rng::seeded(n)`, so every test hand replays from its seed. The shuffle is
  our own Fisher-Yates over `rng::below`, which rejection-samples instead of
  `x % n` (no modulo bias).
- **Fixed-width cards.** A card is one byte (`rank * 4 + suit`) and always
  two ASCII characters on the wire — `Ah`, `Td`, `2c`, never `10h` — so a
  frame's length never depends on which card it carries. A face-down card is
  `??`.
- **Typed actions and errors.** `Action::{Fold, Check, Call, BetOrRaiseTo(n),
  AllIn}` (amounts are street totals, so a retransmit cannot double-count);
  errors like `NotYourTurn`, `StaleTurn`, `CannotCheck { to_call }`,
  `BetBelowMinimum { min_to }`, `RaiseNotReopened`. An `Err` never changes
  the table.
- **`TurnRef { hand_no, turn_seq }`** names one decision. Client actions and
  turn-clock expiries both carry it; a stale one is refused, so a delayed
  "Call 10" cannot land on a later "Call 500" and a timer that fires after
  the player acted is a no-op.
- **Events are public; views are per seat.** Every method returns
  `Vec<Event>` that may go to everyone at the table — no event carries a
  hidden card except `Showdown`/`Shown`, which reveal exactly the shown
  hands. Hidden cards leave the engine only through
  `HoldemTable::view_for(Some(seat))`: that seat's own hole cards, plus hands
  that were shown. `view_for(None)` is the spectator view. A view is keyed on
  the player who was *dealt* the hand, so whoever sits in the seat next never
  sees the previous occupant's cards. Blackjack has one public view; the hole
  card is `None` until the dealer turns it.
- **Redacted `Debug`.** Formatting a table prints no card, so a stray log
  line cannot leak the deck.
- **One table per call, in the type.** `registry::RoomTables` is keyed by
  room, so a second table for a room has nowhere to go: `open` returns
  `OpenError::RoomHasTable { open, kind }` (whatever game is open) and changes
  nothing. It also holds the server-wide cap (`TooManyTables`) and gives each
  table a `TableId` that is never reused, so a frame or a moderator's close
  aimed at a table that has closed cannot land on the one that replaced it
  (`get_mut(room, id)`, `close(room, id)`); `close_room` and `close_where`
  are the teardown paths. Ids count up from a seed the server picks at
  random (below 2^53, so a JavaScript client holds them exactly), so an id
  a client kept from before a restart does not name a new table.

### Hold'em rules as implemented

Moving button (no dead button). Heads-up the button posts the small blind,
acts first preflop and last after the flop. A short blind is all-in for what
it has and the others still owe the full big blind. Minimum bet = big blind;
a raise must be at least the largest full raise of the street. An all-in for
less is an *incomplete* raise: it does not change the minimum and does not
reopen the betting to a player who already acted — unless several short
all-ins add up to a full raise since they acted. When everyone else still
in is all-in, nobody could answer a raise: the one player who can still act
gets a turn only if facing more than they have put in, and may then only
call or fold — and a player who already covers every all-in (a small blind
against a big blind all-in for less) gets no turn at all, so the turn clock
can never fold chips that already cover the pot. Uncalled chips go back
first; the rest splits into a main pot and side pots by contribution level;
folded players' chips stay in the level they reached. Showdown: the last
river aggressor shows first, else the first live seat left of the button;
each later player shows only a hand that beats or ties the best shown so far
and otherwise mucks — and a mucked hand is never revealed. With anyone
all-in, every live hand is tabled. After a hand, anyone dealt in may show
voluntarily. Odd chips go one at a time from the left of the button. No burn
cards (with a uniform shuffle they change nothing).

**Side pots while the hand is live.** Every view of a live hand carries
`pots`: the main pot and the side pots built, by the same level rule the
settlement uses, from what each seat put in on the streets that have CLOSED.
This street's bets are not in a pot yet (each seat's `street_commit`, drawn in
front of the player); the pots are rebuilt when the street closes, as a dealer
gathers the bets. A short all-in therefore shows its side pot from the next
street on, and `pots` plus every `street_commit` is always `pot_total`. A pot's
`eligible` never names a folded seat, and each side pot's contenders are a
subset of the pot before it. Between hands `pots` is empty; who won what is in
the `pot_awarded` events (pot 0 the main pot).

### What the tests prove

`cargo test -p puca-games` (about 10 s; the crate is built with `opt-level =
3` even in test builds — root Cargo.toml):

- **Evaluator known answers**, from published combinatorics: all 2,598,960
  five-card hands give straight flush 40 (4 royal), quads 624, full house
  3,744, flush 5,108, straight 10,200, trips 54,912, two pair 123,552, pair
  1,098,240, high card 1,302,540, and exactly 7,462 distinct values; a second,
  independent five-card evaluator agrees on every hand; all 20,358,520
  six-card hands match their published counts; 200,000 seeded seven-card
  hands equal the best of their 21 five-card subsets. The full 133,784,560
  seven-card enumeration is an ignored test
  (`cargo test -p puca-games --release -- --ignored`, ~35 s) and matches.
- **Shuffle**: a chi-square over the 52x52 card-by-position table, with
  Sattolo's off-by-one shuffle as the positive control it must reject; exact
  tests that the rejection sampler throws the biased tail away.
- **Hold'em on stacked decks**: heads-up and 3+ handed blind order and
  rotation, min-raise, incomplete all-ins that do and do not reopen, three
  all-ins of different sizes (main pot + two side pots + uncalled return),
  the live `pots` a short all-in builds (a bet on the next street staying
  out of them until it closes, a fold taking the folder out of every pot it
  reached), two short all-ins whose settlement pays exactly the pots the
  table showed, tied hands splitting a main and a side pot with the odd chip
  left of the button, odd chips, short big blind, a player who covers every all-in getting no
  turn (heads-up, after folds, and after a departure), call-or-fold only
  against a bigger all-in, showdown order and mucking, timeouts and stale
  timers, leaving mid-hand, rebuys, config lock.
- **Hold'em at random**: 3,000+ seeded hands with random legal actions,
  refused illegal ones, timeouts, departures and rebuys. After every
  operation: chips conserved; no view (and no event) holds a card other than
  the viewer's own, the board and shown hands; no card dealt twice; a turn
  is only ever given when there is something to decide (never to a player
  who covers every all-in, never with a raise nobody could answer); a refused
  action changed no view (the engine validates before it mutates); while a
  hand is live, its `pots` plus the bets in front of the players make
  `pot_total`, no pot is empty or offered to a folded seat, and each side pot's
  contenders are a subset of the pot before it. The run fails if it never
  exercised side pots (settled, and shown while the hand was live),
  split pots, incomplete raises, timeouts, departures or a call-or-fold
  turn against a bigger all-in.
- **One table per call**: a second table of either game is refused and the
  first is untouched; other calls are independent; a stale id cannot reach or
  close a newer table; the cap refuses without changing anything.
- **Blackjack**: 3:2 (and rounding), S17 vs H17 on soft 17, hard 16/17,
  peek with dealer blackjack, split aces, DAS on/off, four-hand split limit,
  double, bust-before-dealer, push, auto-stand on 21, limits, timeouts,
  leaving mid-round, the hole card staying hidden, the 6-deck shoe and its
  cut card. A random run of ~3,000 rounds checks chips and every card of the
  shoe after every operation, including mid-round refills from the discard
  tray.

## Server design (built: `src/games.rs`)

### Tables live in the voice room

A table is bound to the voice room `voice_<channel_id>` and lives in memory
in `AppState`, in the engine's `RoomTables` keyed by room — **one table per
call, of either game** (the owner's rule: `GameCreate` in a call that already
has a table is answered with the `RoomHasTable` message and nothing opens), a
global cap of 500 (the same pattern as `CLIP_MAX_LIVE_PROPOSALS`), and a
creation rate limit (5 per 5 minutes per user, the clip-rate pattern). The
engine is synchronous: the registry sits behind a plain mutex held only to
open, close or look up a table, and each table behind its own plain mutex
held only for an engine call — never across an `.await`, and never both at
once (look the table up, drop the registry lock, then lock the table). The
client's picker starts an activity only while the call has none, and
otherwise offers to join the one running (*Activities*).

**Lock order:** never take a `state.rooms` guard while holding a table lock,
and never lock a table while holding a `rooms` guard (`evict_sweep` already
warns that holding DashMap guards across awaits risks shard deadlocks).
Read what you need from the room, drop the guard, then lock the table.

**Restart ends every table.** That includes every backend deploy. A
`GameResync` (or any frame) for a table the server does not know is answered
with `GameEnded { reason: "gone" }`, never an error, and the client clears its
stale table with that message. (The first sketch called the reason
`server_restarted`; the server cannot tell a restart from a table that closed
while the client was not listening, so the code says only what it knows.)

### Who is in the room: `conns_of`, never `joined_rooms`

Every game frame — create, sit, act, resync, and above all a resync that
re-sends private cards — checks membership as
`state.rooms.get(room).conns_of(user)` containing this `conn_id`, **under
the room guard**. Not the socket's `joined_rooms`: that set is local to one
socket task, and `evict_user_from_voice_room` (kick, move, the permission
sweep, voice exclusivity on the user's other device, AFK) runs on another
task and cannot update it — a kicked connection keeps `joined_rooms` until it
sends `LeaveRoom` itself. Test: evict user A, then A's stale connection sends
`GameResync` and gets no hole cards and no seat.

An SFU participant whose WebSocket never rejoined `voice_<cid>` is not a
member and cannot play; the UI must not offer them a seat.

### Fan-out: per connection, over `Room.member_conns`

Public frames go to every connection in `Room.member_conns`; a player's
private view goes to **their** connections in that room only — both with
`send_to_conn`. Never `send_to_user` or `broadcast_to_room` (which calls
`send_to_user`): those reach every session the user has, including the
Android delivery socket and devices not in the call, so a busy table would
keep waking a phone in someone's pocket. Two devices of one user in the room
both get that seat's private view; actions are sequenced per seat by
`TurnRef`, so a double submit is a harmless `StaleTurn`.

### Frames

**This is the contract** both halves build against, and it is built and
tested: `src/games_wire.rs` (the pieces: views, events, refusals, the
conversions from the engine) and the `Game*` variants of `src/protocol.rs` on
the server; `frontend/src/api/games/protocol.ts` (types, `gameFrames.*`
builders, `parseGameFrame`, `versionStep`) on the client. Both are pinned to
ONE set of files, `frontend/src/tests/fixtures/games/*.json` — the server by
`protocol::games_frame_tests`, the client by `gamesProtocol.test.ts`:

| fixture | holds |
|---|---|
| `client-frames.json` | every client frame (every action once); the client's builders must produce exactly these values, the server must parse each as itself |
| `holdem-table-seated.json` | `GameTable` for the seat to act on the flop: its own two cards, everyone else `["??","??"]`, `legal`, a clock, one seat `away` |
| `holdem-table-spectator.json` | the same moment for a spectator: no card but the board |
| `holdem-events.json` | `GameEvents`: a sit, the deal, the flop, a showdown that shows two hands and mucks one, and the mucked hand shown voluntarily after |
| `blackjack-table.json` | `GameTable` mid-round: the hole card `"??"`, `legal` for the player to act |
| `blackjack-events.json` | `GameEvents`: a bet with the deal countdown, the deal (hole card dealt as `"??"`), a hit, the last bust with the reveal and the round's end |
| `refusals.json` | `GameRefused`: every code once, every op at least once |
| `ended.json` | `GameEnded`: every reason once |

The table fixtures are not hand-written: they are what real engine tables,
dealt from a fixed seed, serialise to. After a deliberate contract change,
`PUCA_WRITE_GAME_FIXTURES=1 cargo test games_frame_tests` rewrites them, and
the client's tests then say what the change broke.

#### Capability

The 0.9.832 handshake, unchanged in shape:

- The client puts `games` in its ONE caps list — `CLIENT_CAPS` in
  `frontend/src/api/websocket.ts`, sent as `/ws?caps=own_voice,presence,games,push_away,read_elsewhere`.
  Never a second `caps=` (it fails the upgrade); `check-docs-consistency.mjs`
  rule 14 pins every documented `caps=` to that list.
- The server reads it with the one tokeniser (`presence::ClientCaps`,
  `CAP_GAMES`), records it per connection (`Session.games`,
  `AppState::set_conn_games`, never for a delivery socket) and answers
  `AppState::conn_plays_games(user, conn)`. **Game frames go only to
  connections for which that is true** — and, of those, only to the ones in
  the call (`Room.member_conns`), each with `send_to_conn`.
- The server confirms `games` in `ServerFeatures` only when it plays games:
  `games_wire::GAMES_SERVED`, **false** in the contract commit and flipped by
  the commit that adds the handlers. The client sends a game frame only
  after `wsClient.hasServerFeature('games')` on THIS socket (a reconnect can
  reach an older host).
- That says the server build can play. Whether this server's owner allows
  games is `games_enabled` (on the `Server` object; ON by default since
  2026-10-03). The client offers the launcher only with the feature,
  `games_enabled`, `CONNECT` + `PLAY_GAMES` in that channel, and the person in
  the call.
- **The owner's switch is pushed** (`GamesEnabled`, below) on the SAME
  capability: `games` now means "reads the Game* frames and `GamesEnabled`".
  Nothing older than this build announces `games` (the cap is unreleased), so
  no client that predates the frame can be sent it.

#### Shared rules

- Envelope as every frame: `{"type": "<Variant>", "payload": {...}}`.
- `room_id` is the call, `voice_<channel_id>`, in every TABLE frame both
  ways (every `Game*` frame; `GamesEnabled`, the owner's switch, is about a
  server, not a call, and has none). The engine's registry is keyed
  `(room, id)`; a frame naming both is resolved with `get_mut(room, id)`, and
  membership is checked against that room.
- `table_id`: an integer in `1..2^53`, from a per-process random seed, never
  reused while the process lives (`registry::RoomTables`). A JavaScript
  number holds it exactly.
- Cards: always two characters, rank then suit (`Ah`, `Td`, `2c`; ten is `T`,
  never `10`). `"??"` is a face-down card and appears ONLY as a Hold'em
  seat's `cards` (`["??","??"]`: in the hand, not yours, not shown), as the
  Blackjack dealer's hole card in `view.dealer`, and as the card of a
  `card_dealt` to the dealer. Anywhere else it is junk.
- Seats are 0-based indexes. `user_id` is the server's user id
  (`games_wire::player_id` / `user_of` map it to the engine's `PlayerId`).
- Every number is a non-negative safe integer except `user_id` (the server's
  `i64`). Counters (`version`, `hand_no`, `round_no`, `turn_seq`) count one
  per action; stacks are capped at 10^9.
- No free text anywhere: card codes, enum names and numbers. The client
  words every code itself; nothing is rendered as HTML.
- Unknown fields are ignored both ways, so either side can grow.

#### Client → server

Sent only after the server confirmed `games` on this socket.

| frame | payload (besides `room_id`) | who | engine call |
|---|---|---|---|
| `GameCreate` | `kind` (`"holdem"`/`"blackjack"`), `config` (optional object) | in the call, `CONNECT` + `PLAY_GAMES` | `RoomTables::open` + `HoldemTable::new` / `BlackjackTable::new` |
| `GameSit` | `table_id`, `seat` | same | `sit(seat, player)` |
| `GameStand` | `table_id` | seated | `leave(seat)` — get up from the table (NOT the Blackjack action `stand`) |
| `GameAct` | `table_id`, `turn` `{hand_no, turn_seq}`, `action` | seated, their turn | `act(seat, turn, action)` |
| `GameBet` | `table_id`, `amount` | seated, Blackjack, between rounds | `place_bet(seat, amount)` |
| `GameClearBet` | `table_id` | same | `clear_bet(seat)` |
| `GameSitOut` | `table_id` | seated | `sit_out(seat)` |
| `GameSitIn` | `table_id` | seated | `sit_in(seat)` (also after the clock sat you out) |
| `GameRebuy` | `table_id` | seated, busted | `rebuy(seat)` |
| `GameShowCards` | `table_id` | seated, Hold'em, after the hand | `show_cards(seat)` |
| `GameResync` | `table_id` | in the call | none: answers `GameTable` (or `GameEnded gone`) |
| `GameClose` | `table_id` | in the call, `MOVE_MEMBERS` | `RoomTables::close(room, id)` |
| `GameRemovePlayer` | `table_id`, `seat`, `user_id` | in the call, `MOVE_MEMBERS` | `leave(seat)`, refused `seat_empty` if `user_id` (who the moderator was asked about) is no longer in that seat; a client older than this sends none |

`config` — every field optional, defaults are the owner's table
(`HoldemConfig::default()` / `BlackjackConfig::default()`); only the stack and
stakes are the opener's: `starting_stack` (both), `small_blind` and
`big_blind` (Hold'em), `min_bet` and `max_bet` (Blackjack). A field of the
other game is refused (`invalid_config`), not ignored; the engine's
`validate()` decides the rest (`GameConfigWire::holdem` / `::blackjack`).
There is no frame to change the settings after opening (the engine's
`configure()` is not exposed in v1): close and reopen.

`action` — `{"type":"fold"}`, `check`, `call`,
`{"type":"bet_or_raise_to","amount":60}` (the street TOTAL, never an
increment), `all_in` for Hold'em; `hit`, `stand`, `double`, `split` for
Blackjack. An action of the other game is `wrong_game`.

`turn` is the `view.turn` the client was shown; a delayed or double submit is
`stale_turn`, which the client drops silently.

The **disclosure** — *"Chips are free and worth nothing. This server deals
the cards and its operator could see them."* — is the client's to show before
a person's first `GameSit`; the server does not track it.

#### Server → client

All four go to one connection at a time with `send_to_conn`, only to
connections that announced `games` (*Capability*). Watching needs nothing but
being in the call: every such connection there gets the table (a spectator
view unless it is seated); `PLAY_GAMES` gates opening and sitting, not
watching. Leaving the call (`LeaveRoom`, a `RoomLeft`, a `VoiceMoved`) sends
no `GameEnded`: the client drops that call's table itself, because the server
stops sending to a connection the moment it is no longer in the room.

- **`GameTable { room_id, table_id, version, view, opened_by }`** — the whole
  table as THIS connection may see it. Sent: to everyone in the call when a
  table opens (version 1); to a connection right after its `RoomJoined` for a
  call that has a table (a newcomer learns of it without knowing its id); in
  answer to `GameResync`; and to everyone, with `version` + 1, when the table
  changed without an engine event (a seat's `away` flag, a deal countdown
  starting). `opened_by` (added 2026-10-03) is the user id of the
  `GameCreate` that opened it, for "<name> started Poker"; it is omitted only
  where nobody opened the table (the contract fixtures, which are therefore
  unchanged), and a client reads it absent as `null`.
- **`GameEvents { room_id, table_id, version, events, view }`** — one engine
  call that returned events: `events` is that call's public list, identical
  for everyone, and `view` is the table AFTER it for this connection.
  `version` is exactly one more than before the call. An engine call that
  returns no events (a no-op `sit_out`) sends nothing and keeps the version.
- **`GameEnded { room_id, table_id, reason }`** — the table is gone; drop it
  and say why. Also the answer to ANY frame naming a table that is not open
  in that room.
- **`GameRefused { room_id, table_id, op, code, ... }`** — a frame from this
  connection was refused, to this connection only. `room_id` and `table_id`
  echo the refused frame's (`room_id` may then be anything the client sent —
  `not_a_voice_room` is exactly that case; `table_id` is `null` for a
  refused `GameCreate`); `op` names the frame (`create`, `sit`, `stand`,
  `act`, `bet`, `clear_bet`, `sit_out`, `sit_in`, `rebuy`, `show_cards`,
  `resync`, `close`, `remove_player`); `code` and any numbers it carries are
  flattened into the payload. Expected refusals are ALWAYS this, never the
  generic `Error` the client shows as a notice; `Error` remains only for a
  frame that does not parse (a broken client).
- **`GamesEnabled { server_id, games_enabled }`** (added 2026-10-03) — the
  owner switched games on or off for that server. Not a table frame (no
  `room_id`): it goes to EVERY connection of every member of the server that
  announced `games` - in a call or not, never a delivery socket - right after
  the settings change committed, and for off only after every table of the
  server already ended (`GameEnded { disabled }`), so nobody sees the launcher
  go while their table is still up. The client writes it into its cached server
  row: the launcher appears or goes at once, no reload, no refetch.
  `games::settle_switch` runs it: it reads the STORED value back (so two quick
  toggles converge on what is in the row), ends the tables when that is off,
  then `games::push_enabled` (the member list) / `games::announce_enabled`
  (the send, tested without a database). The settings handler runs the commit
  and `settle_switch` as ONE detached task it waits for, so an owner's request
  dropped after the commit (axum drops the handler when the client goes away)
  still ends the tables and still reaches everyone.

**Views** (`view.game` tags them). Field by field in
`frontend/src/api/games/protocol.ts` (`HoldemView`, `BlackjackView`) and in
the fixtures. Hold'em: `viewer_seat` (`null` = spectator), `config`,
`hand_no`, `in_hand`, `street`, `button`, `small_blind_seat`,
`big_blind_seat`, `seats` (exactly `config.max_seats` entries, `null` =
empty; each `seat`, `user_id`, `stack`, `status`, `street_commit`,
`hand_commit`, `cards`, `sitting_out`, `leaving`, `away`), `board`,
`pot_total`, `pots` (the live main and side pots, each `amount` and
`eligible` seats; see *Side pots while the hand is live* - ADDED after 0.9.833:
an older client ignores the field, and a newer client reads its absence from
an older server as no breakdown and shows `pot_total`), `current_bet`,
`to_act`, `turn`, `legal` (only in the view of the seat to act), `clock_ms`,
`next_deal_in_ms`. A seat's `cards`: `null`
(not in the live hand, folded, or between hands with nothing shown),
`["??","??"]` (in the hand, face down), or real codes (the viewer's own
hand, or a shown one). Blackjack: `viewer_seat`, `config` (incl.
`blackjack_pays: [3,2]`), `round_no`, `in_round`, `seats` (each with
`pending_bet` and `hands`: `cards`, `bet`, `doubled`, `from_split`, `total`,
`soft`, `done`, `outcome`, `returned`), `dealer` (hole card `"??"`),
`dealer_total` (`null` until the reveal), `to_act` `{seat, hand}`, `turn`,
`shoe_remaining`, `shoe_size`, `reshuffle_due`, `legal` (only for the seat to
act), `clock_ms`, `next_deal_in_ms`. `clock_ms` / `next_deal_in_ms` are
RELATIVE milliseconds (like Clips' `*_in_ms`), so clock skew cannot shift
them; `away` marks a seat inside the disconnect grace.

**Events** (`type`-tagged, the engine's events one for one):
Hold'em `player_sat`, `player_left`, `sat_out` (`reason`: `requested`,
`timeouts`, `busted`), `sat_in`, `rebought`, `hand_started`,
`blind_posted`, `acted` (`kind`: `fold`/`check`/`call`/`bet`/`raise`;
`reason`: `player`/`timeout`/`left`), `board_dealt`, `uncalled_returned`,
`showdown` (`shown`: `{seat, cards, category}` in showdown order, `category`
one of `high_card` … `straight_flush`; `mucked`: seats, never their cards),
`pot_awarded`, `shown`, `hand_ended`. Blackjack `player_sat`,
`player_left`, `sat_out`, `sat_in`, `rebought`, `bet_placed`,
`bet_cleared`, `shoe_shuffled` (`cards_in_shoe`, `mid_round`),
`round_started`, `card_dealt` (`seat`/`hand` `null` = to the dealer; the
hole card is `"??"`), `dealer_peeked`, `acted` (`action`:
`hit`/`stand`/`double`/`split`), `dealer_revealed`, `hand_settled`
(`outcome`: `blackjack`/`win`/`push`/`lose`; `returned` includes the bet),
`round_ended`. A client skips an event type it does not know.

#### Versions

`version` is per table: 1 when it opens, + 1 for every change any view shows
(each engine call that returned events, and each server-side change like
`away`). Every frame carrying a view carries the version of the state it
shows, and every connection sees the same number for the same change.
`versionStep(held, incoming, frame)` in `protocol.ts` is the client's rule:
`GameEvents` at `held + 1` applies (animate its events); at or below `held`
is ignored; above `held + 1` (frames dropped under backpressure — `try_send`)
applies the view, which is complete, without animating events as if nothing
was missed. A `GameTable` at or above `held` replaces the table. So a dropped
frame heals at the next one; `GameResync` (throttled to one a second per
connection — refused `rate_limited` beyond) is for a client that cannot trust
what it holds: after `RoomJoined` for a call it still holds a table for (a
reconnect gets a NEW `conn_id`, so private cards sent to the old one are
gone), after it refused to parse a frame, or when a turn clock ran out long
ago with no frame since.

#### Refusal codes

| code | carries | meaning |
|---|---|---|
| `disabled` | | games are off on this server |
| `no_permission` | | missing `CONNECT`+`PLAY_GAMES` (open, sit) or `MOVE_MEMBERS` (close, remove) |
| `not_in_call` | | this connection is not in that call; says nothing about any table |
| `not_a_voice_room` | | `room_id` is not `voice_<id>` |
| `room_has_table` | `open_table_id`, `kind` | one table per call: the open one must close first |
| `too_many_tables` | | the server-wide cap (500) |
| `rate_limited` | | 5 opens per 5 minutes per user, or one resync a second per connection |
| `wrong_game` | | an action, bet or request of the other game |
| `not_seated` | | needs a seat |
| `invalid_config` | | the settings fail validation or mix the games |
| `config_locked` | | settings cannot change after the first hand |
| `seat_out_of_range`, `seat_taken`, `seat_empty`, `already_seated` | | seating |
| `not_your_turn` | | |
| `stale_turn` | | that decision passed; drop silently |
| `no_chips`, `not_busted`, `rebuy_not_allowed` | | stacks and rebuys |
| `bet_below_minimum` | `min` | Hold'em: the smallest legal `bet_or_raise_to` total; Blackjack: the minimum bet |
| `hand_in_progress`, `no_hand_in_progress`, `not_enough_players`, `nothing_to_call`, `raise_not_reopened`, `nobody_to_raise`, `not_showable` | | Hold'em engine |
| `cannot_check` | `to_call` | Hold'em |
| `bet_above_stack` | `max` | Hold'em: the largest street total the stack reaches |
| `round_in_progress`, `no_round_in_progress`, `no_bets`, `sitting_out`, `cannot_hit`, `cannot_double`, `cannot_split` | | Blackjack engine |
| `bet_above_maximum` | `max` | Blackjack |
| `insufficient_chips` | `stack` | Blackjack |

Every engine error maps to exactly one code (`From<HoldemError>`,
`From<BjError>`, `From<OpenError>` for `GameRefusal`, exhaustive matches: a
new engine error does not compile until it has one). A client reads an
unknown code as `other`.

#### End reasons

| reason | when |
|---|---|
| `closed` | someone with `MOVE_MEMBERS` closed it (`GameClose`) |
| `call_ended` | the call emptied and stayed empty for one rejoin grace |
| `idle` | nobody sat at it for the idle limit, so it stopped holding the call's one table slot |
| `disabled` | the owner switched games off |
| `channel_deleted` | the voice channel was deleted |
| `gone` | the answer to a frame naming a table that is not open in that room: it closed while this client was not listening, or the server restarted |

A client reads an unknown reason as `other` and still drops the table.

#### Order of checks (server half)

So a refusal never says more than the caller may know: (1) a frame that does
not parse is the generic `Error`, as for every frame; (2) `room_id` not a
voice room → `not_a_voice_room` (including a non-canonical spelling of one,
`voice_042`: only `voice_<id>` exactly is a room, since 2026-10-03); (3) this connection not in that room
(`conns_of` under the room guard, never `joined_rooms`) → `not_in_call` —
before anything about tables, so a non-member learns nothing; (4)
`games_enabled` off → `disabled`; (5) permissions → `no_permission`; (6)
rate limits → `rate_limited`; (7) the table, `get_mut(room, id)` — not open
→ `GameEnded gone`; (8) the op against the game → `wrong_game`, the seat →
`not_seated`; (9) the engine → its code.

#### Where this deviates from the first sketch, and why

- `room_id` in every frame (the sketch named only `table_id`): the registry
  is keyed `(room, id)` and membership is per room; the server never has to
  search for a table, and a frame for one call can never act in another.
- `GameEvents` carries the per-connection `view`: the client never
  recomputes pots, legal actions or turns (that would re-implement the
  engine in TypeScript), and a dropped frame heals at the next one instead of
  needing a resync.
- `gone` instead of `server_restarted` (see *Restart ends every table*).
- The server PUSHES `GameTable` after `RoomJoined` when the call has a
  table, because a newcomer has no id to resync with; the client still sends
  `GameResync` after `RoomJoined` when it already holds a table.
- Frames the sketch left implicit: `GameBet` / `GameClearBet` (Blackjack
  bets between rounds), `GameSitOut` / `GameSitIn` (the clock sits a player
  out after two expiries; without `GameSitIn` they could never come back),
  `GameRebuy`, `GameShowCards`, and the moderation pair `GameClose` /
  `GameRemovePlayer`; plus the typed `GameRefused`.
- The `idle` end reason (5 minutes, confirmed by the lead 2026-10-03):
  closing is `MOVE_MEMBERS` only, so without it a table nobody sits at would
  hold the call's one slot until a moderator noticed.
- Capability: the per-socket `games` handshake instead of a
  `gamesSupported` flag (*Gating and permissions*).

### As built: what the server decided beyond this design

Each of these is in `src/games.rs` (tests in `src/games_tests.rs`); the
reasons are the ones that decided it.

- **The database gate runs only where it decides something.** Steps (4)
  `disabled` and (5) `no_permission` are read from the database for
  `GameCreate` / `GameSit` (`CONNECT` + `PLAY_GAMES`) and `GameClose` /
  `GameRemovePlayer` (`MOVE_MEMBERS`). Every other frame names a table, and
  switching games off closes every table of the server, so a frame for one
  is answered `gone` - no database round trip per action.
- **Sitting is serialized against the permission sweep.** `GameSit` takes the
  server's permission lock (`AppState::lock_server_perms`, the one the sweep
  holds for its whole run) and re-checks under it, so a sit cannot land
  between a sweep's answer and its stand-up. `GameCreate` re-reads
  `games_enabled` after its table is in the registry and closes it
  (`disabled`) if the switch went off meanwhile: a switch-off closes only the
  tables it can see.
- **The sweep stands a player up in two places.** Kept in the call but
  without `CONNECT` + `PLAY_GAMES` there (`sweep_play`, from the same
  resolution as the speak flag): up at once, still in the call. Evicted from
  the call (kick, ban, leaving the server, VIEW or CONNECT gone): up at once
  too, with no grace - the grace is for a dropped connection, not for being
  removed.
- **Deals.** Hold'em deals `NEXT_HAND_DELAY` (3 s) after a hand ends - and
  after a second dealable player sits down - whenever two players can be
  dealt in; the countdown is `next_deal_in_ms`. Blackjack deals
  `LAST_BET_DELAY` (1.5 s) after the bet that completes the table (every
  player not sitting out or leaving has bet) - brought forward from the
  `BET_WINDOW` (15 s) the first bet started; until 2026-10-03 it dealt at that
  instant, and the last bettor never saw the bets. A countdown that ends with
  nobody to deal to clears itself with a `GameTable`.
- **Idle** is `IDLE_LIMIT`, 5 minutes with nobody seated (confirmed by the
  lead 2026-10-03).
  **Call ended**: the table ends one rejoin grace after the call's room was
  dropped, unless somebody is back by then (a rejoin clears the stamp).
- **Rate limit:** a refused open (`room_has_table`, the cap, a bad config)
  gives back its token - it is 5 tables opened per 5 minutes, not 5 attempts.
- **No frame at all** to a connection that did not announce `games` - not
  even a `GameRefused` for its own frame.
- **Frames leave in version order:** they are sent while the table's lock is
  held. That touches only `state.sessions` (`conn_plays_games`,
  `send_to_conn`), which nothing holds while taking a table lock; the
  recipients (`Room.member_conns`) are read before the lock, never under it.
- **Moderator removal is the engine's `leave`**, as if the player had stood:
  they keep the stack they left with and may sit again if their permissions
  allow. Keeping someone off a table is a role or channel deny of
  `PLAY_GAMES`.
- **The `server_restarted` reason** some notes still use is `gone`, as the
  contract says (*Restart ends every table*).

**Fixed after the server review (2026-10-03),** each reproduced by a test
first (`src/games_tests.rs`, `ws::room_id_gate_tests`):

- **`PLAY_GAMES` lost while away was never enforced.** The sweep stands up
  people IN the call, and own-seat frames skip the database gate, so a player
  denied while inside the disconnect grace - or off in another channel - came
  back and played on. JoinRoom's own permission resolution now goes to
  `on_join` (`may_play`); a returning seated player who may not play gets up.
  It is the POST-insert resolution (the second review, 2026-10-03): the first
  one is older than the insert, and a deny whose sweep ran in between - the
  player not yet in the call, so the sweep could not stand them up - left them
  seated and acting (reproduced through the real `handle_message` JoinRoom
  with a pause after the first resolution: `ws::games_join_db_tests`).
- **A non-canonical room id was a second call.** `voice_042` parsed to channel
  42, passed JoinRoom's check for it, and keyed a second table that
  `delete_channel` (by `voice_42`) never ended. `parse_voice_room` and
  `parse_channel_room` now accept only the canonical spelling, so the alias is
  refused at JoinRoom for every subsystem, not only games.
- **`GameCreate` re-checks the call after its database gate**: a connection
  that left (or was moved or kicked) while the gate awaited opens nothing; and
  if the call emptied right after the table went into the registry, the
  call-ended timer is started for it. **`GameClose` and `GameRemovePlayer`**
  re-check it after their `MOVE_MEMBERS` gate too (second review): a
  moderator moved or kicked out meanwhile closes and removes nothing.
- **The owner's switch survives a dropped request** (second review): the
  commit and its tail (end the tables, push `GamesEnabled`) run detached, and
  the push says what is stored (*Server → client*, `GamesEnabled`).

### Leaving, disconnects and the grace

**Membership removal on disconnect is immediate.** `unregister_session`
calls `remove_member_conn` for every room and then `drop_room_if_empty` at
once; the 8 s rejoin grace (`WS_REJOIN_GRACE_SECS`) only delays the
*announcements* (`src/ws.rs`, *REJOIN GRACE*). A game that folded a player on
membership removal would fold them on every network blip, lid close or
missed WebView heartbeat — and a blip by the only person left (a solo
Blackjack player, both heads-up players during a server hiccup) would empty
the room and destroy the table. So:

- each seat gets its own **disconnect grace**: on departure the seat is
  stamped `disconnected_since`; if the player is back in the room within
  `WS_REJOIN_GRACE_SECS` the seat, stack and hole cards are untouched (and
  resync re-sends the cards to the new connection). Only after the grace does
  the server call the engine's `leave(seat)` (fold now, seat freed at hand
  end; Blackjack: stand every hand);
- the **turn clock keeps running** during the grace: a disconnected player
  whose turn it is gets the clock's check-or-fold like anyone else;
- an **empty room destroys its tables only after one grace** and a re-check.

**Where the departure hook goes.** Not inside `Room::remove_member`: `Room`
is a plain struct stored inside the `rooms` DashMap, `remove_member` is
synchronous with no `AppState`, and it runs under a shard write lock
(`unregister_session` holds `rooms.iter_mut()` across its whole loop). It
cannot reach the tables without awaiting under a guard or inverting the lock
order. Instead `remove_member` records the departing user in a small
per-room list (`Room::game_departures`, beside `presence_log`), and every
caller drains it after dropping its guard and hands it to the games layer —
the same shape as `orphan_presence_logs`. As built, the drain is
`AppState::settle_room`, which is now the only way to reach
`drop_room_if_empty` (private): every mutator already had to drop an emptied
room, so every mutator settles, and no mutator can forget the hook. A test walks every mutator: `LeaveRoom`, disconnect
(`unregister_session`), `evict_user_from_voice_room` (kick, move, permission
sweep, exclusivity, AFK) and `drop_room_if_empty`.

**Timers.** One task per awaited decision, carrying `(table_id, TurnRef)`.
On firing it locks the table and calls `timeout(turn)`; a `StaleTurn` means
the player already acted and is a no-op, so timers never need exact
cancellation. A destroyed table is marked closed and its timers hold only a
weak reference, so they die with it. The next hand starts ~3 s after
`HandEnded` when two players can be dealt; Blackjack deals 1.5 s after the
last bet once every seated player has bet (`LAST_BET_DELAY`), or 15 s after
the first bet (`BET_WINDOW`), whichever comes first.

### Gating and permissions

- **`servers.games_enabled BOOLEAN NOT NULL DEFAULT TRUE`** — ON by default
  for every server, new and existing (the owner's decision of 2026-10-03; the
  first build defaulted it off like `clips_enabled`). **Added by migration
  `073_games.sql`** (LF bytes, additive, idempotent: 0.9.832 boots over it;
  unreleased when the default changed, so it was changed in place). `ADD
  COLUMN ... DEFAULT TRUE` fills every existing row, and `create_server`
  answers the row's value. **Built on both halves.** Server:
  the server-row SELECTs (`GET /servers`, the invite join, the new-server
  answer), `ServerResponse.games_enabled`, and the owner-only update handler
  (`PATCH /servers/:id/settings`, `games_enabled`; turning it off ends that
  server's tables). Client: the owner's toggle in Server Settings (next to
  Clips; owner-only like it; disabled with a note, and never sent, when the
  server did not return the field) and `games_enabled` on the client
  `Server` type. Both name the field `games_enabled`. A change is pushed to
  every online member (`GamesEnabled`).
- **`PLAY_GAMES = 1 << 28`** — **built**: `src/permissions.rs` (the next
  free bit; `1 << 28` is exact with JS `<<`, bit 31 would not be), in
  `DEFAULT_MEMBER` so new servers have it, and migration 073 ORs it onto
  every existing @everyone role (the pattern of migrations 051/056). It is
  Discord's "Use Activities": with games on by default it takes effect at once.
  **A rollback window leaves a gap:** once 073 has run, a server created by a
  rolled-back 0.9.832 binary gets `games_enabled` TRUE from the column default
  but an @everyone built from that binary's `DEFAULT_MEMBER`, which has no
  bit 28, and 073 never runs again - so after rolling forward only the owner
  (and admins) can start or join a game there; members can only Watch. The
  owner's fix is one switch: grant Play Games to @everyone (Server Settings ›
  Roles). Not migrated, because it needs a rollback to happen at all.
  `OVERWRITABLE` derives from `Self::all()`, so per-channel overwrites cover
  it automatically (pinned by a test). Client: BOTH maps in
  `frontend/src/api/permissionBits.ts` (`PERM` for gating, `PERMISSIONS` for
  the role editor), pinned to the Rust value by
  `permissions::play_games_bit_tests`. **Built (client)**: "Play Games" in
  the role editor's Voice Permissions and in `VOICE_CHANNEL_PERMS` in the
  channel editor (voice channels only — it is a voice-only bit).
- **Capability detection** — **built**, and NOT the `gamesSupported` flag
  the first sketch borrowed from `clipsSupported`: games ride the socket, and
  a reconnect can land on an older rollback host, so the answer must be per
  socket. It is the 0.9.832 capability handshake (*Frames → Capability*).
- **Who may open a table / sit**: anyone in the call holding `CONNECT` and
  `PLAY_GAMES`. **Moderators with `MOVE_MEMBERS`** may close a table or remove
  a player (the engine's `leave`).
- **The permission sweep** (`evict_sweep`) resolves `CONNECT` and `SPEAK` and
  evicts from rooms; standing a player up on losing `PLAY_GAMES` while they
  stay in the call is a NEW branch there, under its per-server lock and epoch
  ordering. On the sweep's "scope unknown" path (a database error), a
  game-only revocation can wait for the retry — the worst case is finishing a
  hand.
- **Teardown**: switching `games_enabled` off ends every table on that server
  (`GameEnded { reason: "disabled" }`); deleting a channel ends its table
  (`channel_deleted`, beside the clip-channel cleanup in `delete_channel`), and
  deleting a collection ends the table of every voice room the cascade takes -
  the one table each, since a room id is only its canonical spelling. The
  players leave the call with it: the delete also empties those rooms on the
  server (`RoomLeft {reason: "room_gone"}`), whether or not their client does.
- **Permission changes reach the launcher live**: a role or overwrite change
  already sends `ChannelPermsChanged` to every member, and the client refetches
  the channel list of THAT server - the viewed one, or (in a call on another
  server) the call's own server, which the client now keeps a query for - so
  the launcher appears or goes within the refetch, no reload.

## The table on screen

A new `viewMode: 'table'` rendered as content inside `.chat-main`, next to
VoiceStage, opened from the activity's tile, its notice or the Activities
picker (*Activities*). Like VoiceStage it is presentation only: opening it or
"Back to call" never touches the call. Cards and suits are SVG from
`frontend/src/components/Icons.tsx`; no emoji suits (`npm run lint` fails on
emoji in chrome). Spectators — people in the call who are not seated — see
the public table.

**The Poker table is a table** (since the owner's request of 2026-10-05): an
oval of green felt inside a wooden rail, the pots, the board and the street in
the middle, and the seats AROUND it - your own at the bottom, the others
clockwise in seat order (the player who acts after you sits on your left, as
at a real table; `api/games/tableLayout.ts`). Each seat tile shows the
avatar (or initial), name, chips, the dealer / SB / BB marks, the hole cards
(face down, or shown), folded and all-in states, the turn highlight with its
clock, and its bet as a chip on the felt side. The board always has five
slots: face-down backs for the cards not dealt yet - plain pictures of a
back with NO card in them - and each card the server deals turns face up in
place, one after another (`FlipCard`; prefers-reduced-motion and Settings >
Enable Animations just show it). A board already on the table when you open
it does not flip again. With two or more live pots the middle shows **Main
pot** and **Side pot** (numbered past one) with their amounts, a pot you did
not cover marked with a dashed edge, and the total when bets are still in
front of the players; between hands it says who won which pot. Blackjack
keeps its layout.

**Sounds** (`api/games/gameSynth.ts`, `gameTimeline.ts`, `gameSounds.ts`,
`components/games/useGameSounds.ts`): a card dealt, a card turned, chips (a
bet, call, raise, blind; a Blackjack bet, double or split), a check (and a
Blackjack stand) as two knocks, a fold, a win (only the winner hears it;
everyone else hears the chips move) and a chime when a NEW decision is yours.
All synthesized with Web Audio - no recordings, nothing to license. They play
only while the table is on screen, only for frames that arrive while it is
(opening the table replays nothing), on the Output Device chosen in Settings
(routed before anything is scheduled, as every app sound is), at a game level
of 0.16 peak times the master Output Volume (the join chime peaks at 0.3),
and never while you are deafened. **Settings > Notifications > Card Game
Sounds** switches them, and so does the speaker button in the table's header;
Enable Sounds off silences them too. A flip's sound and its animation read the
same timeline, so a card is heard as it turns. Proof: `gamesTableAndSounds`
(vitest, a fake AudioContext that records instead of sounding: the gates,
deafen, volume, device-first routing) and
`e2e/game-sounds-offline-real-browser.mjs` (every sound rendered in a real
browser's OfflineAudioContext - a buffer, never a speaker - for its peak and
length).

**Phone, 390x844** (`docs/DESIGN_PHILOSOPHY.md` is the contract): content in
`.chat-main` inherits the panel transforms, but the voice panel's reserved
space leaves roughly 500–560 px. So: at most 6 seats around a taller-than-wide
oval with narrower seat tiles, each clamped inside the table; board and pots
in the middle; your cards and a **two-row action bar** at the bottom — Fold /
Check-or-Call / Raise on one row, raise presets (min, ½ pot, pot, all-in)
and a stepper on the other. Every target at least 44 px, nothing hover-only.
The numeric raise field (≥16 px font, DESIGN_PHILOSOPHY §5) opens the
soft keyboard, which shrinks the viewport over the action bar: the raise
amount is edited in a sheet that rides above the keyboard (`visualViewport`),
and the walk must cover keyboard-open. A backgrounded phone gets no "your
turn" alert — the delivery socket ignores game frames — so v1 accepts the
clock's check-or-fold and says so at the table; a content-free doorbell like
`ClipPending` is the later option. The walk joins the existing family
(modelled on `frontend/e2e/clips-mobile-walk.mjs`): both tables at 390x844
with a coarse pointer, plus a 460 px overflow injection measured with
`clientWidth`, not `innerWidth`.

Surfaces: desktop, web and the Android app all run the same bundle, so the
client ships by signed OTA with no new APK; Lite gets it too (nothing depends
on remote control). Púca Notes has no calls and is unaffected.

### What is built (client)

| piece | where |
|---|---|
| The store: one table per call, fed only by the four server frames | `frontend/src/api/games/gamesStore.ts` (+ `useGames.ts`) |
| Who is offered what | `api/games/gamesGate.ts` |
| Action bar, raise presets, bet range — read off `view.legal`, never the rules | `api/games/holdemActions.ts`, `blackjackActions.ts` |
| Every code, reason and event in words | `api/games/gameWords.ts` |
| The opener's form, checked against the engine's limits | `api/games/openTableConfig.ts` |
| The disclosure, remembered per account and server | `api/games/gamesDisclosure.ts` |
| The view (`viewMode: 'table'`), both tables, card faces, the phone sheet | `components/games/*` (lazy-loaded from `Chat.tsx`) |
| Suits and the Games icon, SVG | `Icons.tsx`: `CardsIcon`, `Suit*Icon` (solid: docs/ICON_LANGUAGE.md §4) |
| Entry points (since 2026-10-03, *Activities*) | the launcher in the call's controls (`.vp-activities`, behind the phone's chevron) and its picker (`ActivityPicker.tsx`); the call-grid tile (`ActivityTile.tsx`, in VoiceStage); the notice (`ActivityNotice.tsx`) |
| Owner's switch, next to Clips | `ServerSettingsModal.tsx`, `games_enabled` (sent only when the server returned the field) |
| `PLAY_GAMES` rows | `RoleSettingsModal.tsx` (Voice Permissions), `EditChannelModal.tsx` (`VOICE_CHANNEL_PERMS`) |

**The store's rules** (pinned by `gamesStore.test.ts`, fed the contract
fixtures): `versionStep` decides; a `GameEvents` at exactly the next version
is applied AND its events are logged/animated; a gap applies the complete view
and logs nothing; a frame that does not parse, `RoomJoined` for the call it
holds a table for, and a turn clock that ran out more than 8 s ago with no
frame since each send `GameResync` — throttled to one a second (the server's
own limit) and held until this socket confirms `games`. `GameEnded` drops the
table and keeps its reason; `GameRefused` becomes a typed notice the table
shows inline (`stale_turn` silently dropped, a refused resync retried);
`RoomLeft`, `VoiceMoved` or another call drop the table with no notice; a
`ServerFeatures` without `games` (an older host after a reconnect) drops it
too. The store also tracks the voice room THIS SOCKET joined (`RoomJoined` /
`RoomLeft`), and a seat is offered only when that is the call on screen — the
SFU-participant-without-a-socket case above.

**Gating** (`gamesGate`): the entry points show with the socket's `games`
feature, the voice channel's server's `games_enabled`, and this socket in the
call; opening and sitting additionally need `CONNECT` + `PLAY_GAMES` in that
channel, with the bits PRESENT (never `hasPerm`'s fail-open on a missing
set — every server that plays games sends them). Without `PLAY_GAMES` a
person in the call can still WATCH an open table, as the server allows: the
tile and the notice offer Watch only, and there is no launcher
(`gamesGate().launcher` is `CONNECT` + `PLAY_GAMES` on top of the rest).
`MOVE_MEMBERS` shows Close table and a Remove for each player (a row under
the table).

**A host change is a refetch.** The rows above are cached; a reconnect that
lands on a host that now confirms `games` (an upgrade or a roll forward) or no
longer does (a rollback) refetches every server and channel row
(`onGamesServedChanged` in `gamesStore.ts`; Chat invalidates `keys.servers`,
the prefix of every server's channel list), so the launcher, and the owner's
toggle in Server Settings (disabled when the row lacks the field), follow the
host without a reload. The page's first answer and a reconnect to a host that
says the same thing refetch nothing.

**Proof:** vitest (`gamesStore`, `gamesLogic`, `gamesView`, `activities`,
`serverSettingsGames`, `roleEditorPlayGames`, `editChannelModalVoicePerms`),
and `frontend/e2e/games-walk.mjs` — two accounts in one call, desktop 1280x800
and a 390x844 coarse-pointer phone, both games, the keyboard-open sheet, the
460 px overflow control, eight themes with and without high contrast. Until
the server half was served the walk ran against a mock in front of a real
backend that answers `Game*` frames from the contract fixtures; the
integration step runs it against the real server.

### Client decisions and where they deviate from the sketch

- **A gap does NOT resync.** Every frame carries the complete per-connection
  view, so a `GameEvents` that skipped versions is applied as is (without
  animating events as if nothing was missed) — exactly the contract's
  `versionStep` rule. A resync after a gap would add a frame to a socket that
  is already dropping frames under backpressure, for nothing the view lacks.
  What DOES resync is the case where the client cannot trust what it holds: a
  games frame it could not parse, a reconnect (`RoomJoined` for its call), a
  clock that ran out long ago.
- **Your seat lives in the fixed footer** with the action bar (desktop and
  phone): the opponents, the board and the log scroll above it, so your cards
  and the buttons never scroll away.
- **The phone hides the chat composer while the table is up** (it returns with
  "Back to call"): with the collapsed voice bar and the bottom nav, the
  composer's ~75 px is what the two-row bar needs. The desktop keeps it.
- **The phone takes back `.messages-container`'s side padding** (40 px — a
  whole 44 px target) so the second row (four presets and the − amount +
  stepper) fits a 390 px screen.
- **Tapping the panel's Games control folds the phone's expanded voice
  controls** away for the same reason.
- **The raise amount on the phone is a button that opens the sheet**; the
  sheet has its own presets, stepper and a numeric field (16 px, `inputmode`
  numeric) and sits on the bottom of `window.visualViewport`. On the desktop
  the amount is an inline field.
- **The all-in total is sent as `all_in`**, not `bet_or_raise_to`: a stack
  short of a full raise has `max_raise_to` below the minimum, which only the
  all-in action may put in.
- **Presets are street totals:** min = `min_raise_to`; ½ pot =
  `current_bet + (pot_total + to_call) / 2` (rounded down); pot =
  `current_bet + pot_total + to_call` (call, then raise by the pot after the
  call — `pot_total` already includes this street); all-in = `max_raise_to`;
  each clamped to `[min_raise_to, max_raise_to]`. The stepper moves by one big
  blind.
- **The disclosure is remembered per account AND per server** on this device
  ("its operator" is a different operator on every server); storage that
  fails shows it again.
- **Opponents first in reading order**, open seats after them (the seat
  list's DOM order; where each seat is drawn is the oval's). A moderator's
  Remove buttons are a row under the table, not inside the seat tiles, so the
  tiles stay small enough to sit around a phone's oval.
- **Card faces are a fixed light surface with fixed ink, the felt a fixed
  green**, in every theme — a card must read the same everywhere; only the
  face-DOWN back follows the theme's brand colour. Primary buttons use
  `--brand-active` and Fold a fixed deep red: `--brand-primary` is under 4.5:1
  against white in the green and yellow themes and `--color-danger` is 3.8:1;
  the walk measures every button, the felt and the card ink in all eight
  themes with and without high contrast.
- **Watch**: GAMES.md lets anyone in the call watch; the tile and the notice
  offer Watch (and only Watch) to someone without `PLAY_GAMES`, instead of
  hiding the activity. The launcher is for those who may play.
- **`games_enabled` on the client `Server` type** is read from the voice
  channel's OWN server (not the viewed one), like the clip policy; absent
  means a server that predates games (the toggle is disabled and never sent).

## Integration: both halves together

The two halves were built in parallel against the contract and merged on
`work/w3-integration`. The only textual conflict was this page. Read side by
side, they agree on everything the contract pins: the `games` capability in
the one caps list, `PLAY_GAMES = 1 << 28`, the field name `games_enabled` on
`GET /servers` and `PATCH /servers/:id/settings` (owner-only on both sides),
every refusal code and end reason (one set of fixtures), and `gone` instead of
`server_restarted`.

**Walked live** against a backend built from the merge, a fresh database and
vite of the merged tree:

- `frontend/e2e/games-walk.mjs` (the layout walk) now runs against the real
  server: desktop 1280x800 and a 390x844 coarse-pointer phone, the
  keyboard-open raise sheet, 44 px targets, no horizontal overflow by
  `clientWidth` with the 460 px injection caught, and one screenshot per theme
  and contrast (all eight themes, normal and high).
- `frontend/e2e/games-live.mjs` (new) puts four players (one on the phone) and
  a spectator without Play Games in one mesh call, plus a raw socket that
  announces only `own_voice,presence` (a 0.9.832-era client). Through the real
  UI: ten or more Hold'em hands to the end, with showdowns, mucks, an all-in, a
  fold-out and a clock that runs out; a socket drop inside the grace (seat,
  stack and hole cards kept) and one kept away past it (folded, stood, sits
  again); the moderator's close; two people opening a table at once (one
  refused inline); five or more Blackjack rounds with a double or a split; and
  the owner switching games off (ended for everyone, worded). Every frame each
  page received is recorded and scanned: no player ever received another
  player's unshown hole card, the spectator never received one, no mucked hand
  was ever revealed, the Blackjack hole card was `??` until the dealer turned
  it, and the old client received no game frame at all. The oracle is built
  from each player's OWN frames, and a hole card planted in a spectator frame
  must be caught (the positive control).

**What the integration found and fixed** (each red first, in vitest and live):

- **A stale server row hid an open table.** Nothing pushes a changed server
  row, so someone online when the owner switched games on still held
  `games_enabled: false` and was offered nothing, not even "Watch the table",
  while a table was open in their call. `gamesGate` now lets a table the
  server sent for this call outrank the row: the server ends every table when
  games go off, so the table is the server's own word that they are on.
- **...and the reverse.** After the owner switched games OFF, members whose
  row still said on were offered "Open a table" under the "switched games off"
  notice. `gamesRowContradicted` (in `gamesGate.ts`) says when the server's
  frames contradict the row (a table in this call while the row says off; an
  ending or a refusal of `disabled` while it says on), and Chat refetches the
  server rows when it does.
- **The opener's button stuck on "Opening…".** The view waited for an answer
  to its FIRST `GameCreate` and kept waiting once that table had come and
  gone, so a moderator who closed their table could not open another without
  leaving the view. The store now stamps `lastTableAt` when a new table
  arrives, and "Opening…" ends on it.
- The live privacy oracle first counted a shown hand as a leak to someone who
  rejoined the call after the showdown and learned the shown cards from a
  `GameTable`. That was the oracle's mistake, not the server's: a shown hand is
  public. It now orders reveals by table version, which is the same on every
  connection.

The stale row is now pushed away at the source: since 2026-10-03 the server
sends `GamesEnabled` to every online member when the owner flips the switch,
and the client writes it into its cached row. `gamesRowContradicted` stays as
the fallback for a client the push missed (it was reconnecting through it).

**Fixed after the client review of the activities (2026-10-03),** each red
first in vitest (`activities.test.tsx`, `gamesView.test.tsx`) or the walk:

- **Chat re-rendered for every game frame**, for everyone in the call, with
  VoicePanel under it (measured: ~1.3 Chat commits per frame, 14 ms each in a
  dev build). Chat now subscribes to the call's SLICE (`useCallActivity`,
  `api/games/callActivity.ts`): who is seated, which game, the announcement,
  the socket's feature and call - never pots, turns or clocks. The table view
  alone follows every frame.
- **The light theme hid the activity surfaces** (dark ink on the root
  `--bg-floating`, which the light theme did not redefine then: 1.05:1). The
  picker is on `--bg-primary`, the notice on `--bg-secondary`; the tile, which
  always sits on the stage's dark tile, has fixed light ink. The sidebar's
  playing mark drops `.voice-status-icon`'s 0.7 opacity (it was under 3:1 in
  every theme). `games-walk.mjs` now measures the picker, the tile, the chip
  and the marks on the desktop and the notice on the phone in all eight themes
  with and without high contrast.
- **A tap while the socket was down locked that decision** until the clock
  acted (the bar waited for a new turn, and the resync answers the same one).
  Only an action that went out holds the bar, and it holds it for the view it
  answered: any new view (a resync of the same turn included) gives it back -
  a duplicate is a harmless `stale_turn`.
- **An amount sheet left open came back by itself** (and grabbed the phone's
  keyboard) at the next turn or betting window. A sheet now belongs to the
  decision it was opened for (`turnKey`; Blackjack's round).
- **The picker came back by itself** after games were switched off and on
  (its open flag outlived the launcher). It is open only while the launcher
  is there, and forgotten when it goes (`useOpenWhile`).
- **The picker said aria-modal but kept focus outside.** Focus moves to the
  first card it can act on, Tab and Shift+Tab stay inside, and focus returns
  to the launcher when it closes.
- **A client that loaded against an older host never offered games after the
  host was upgraded** (no launcher until a reload): see *A host change is a
  refetch*, above.

## Activities

The owner, 2026-10-03: *"I want it to work similarly to discord's games"* -
read as Discord's Activities. What that means here, and where it lives:

| Discord | Púca | where |
|---|---|---|
| Activities are just there | `games_enabled` ON by default for every server, new and existing; the owner can switch it off (Server Settings, next to Clips) and the switch reaches everyone at once (`GamesEnabled`) | migration 073, `server_handlers.rs`, `games::push_enabled`; client `applyGamesEnabled` |
| "Use Activities" permission | `PLAY_GAMES` (on @everyone by default, overwritable per channel); a change reaches the launcher live through `ChannelPermsChanged` | `permissions.rs`, `Chat.tsx` |
| The rocket in the call's controls | the Activities launcher (`RocketIcon`, an SVG in `Icons.tsx`) beside camera and screen share; on a phone with the camera behind the chevron (a sixth button in the collapsed bar pushed the mic under the "Encrypted" pill). Shown only with the socket's `games` feature, games on, this socket in the call, and `CONNECT` + `PLAY_GAMES` there (`gamesGate().launcher`) | `VoicePanel.tsx` |
| The activity shelf | the picker: Poker and Blackjack as cards with SVG art (two fanned `PlayingCard`s, drawn with the suit icons), a centred panel on a desktop and a bottom sheet on a phone; a card starts that game with the owner's table settings; while one runs, its card offers Join / Watch (Open if seated) and the other says "Poker is running in this call. One activity at a time." | `ActivityPicker.tsx`, `ActivityArt.tsx`, `Activities.css` |
| "X started an activity" | to everyone in the call who announced `games` and did not start it, and is not already seated: "<name> started Poker" with Join (with `PLAY_GAMES`) and Watch, a dismissable status line at the top of the main area - not a dialog, no focus taken, no sound; gone when dismissed, acted on, or when the table ends | `ActivityNotice.tsx`, `gamesStore` (`announce`) |
| The activity tile in the call grid | a tile in VoiceStage beside the people: the game, how many are playing ("3 playing", or "..., you included"), Join / Watch, or Open when seated; the tile itself opens the table | `ActivityTile.tsx` |
| Who is in the activity | in the sidebar's voice member list, a cards mark beside each seated player, and the channel row shows the game ("Poker" chip) - to the people in THAT call only (the frames go only there) | `Chat.tsx` |
| The activity view vs the grid | the table view, with "Back to call" back to the grid; neither touches the call | `GamesView.tsx` |

**The starter's table opens for them and seats them.** `startActivity` sends
`GameCreate` with the owner's table and remembers the start for
`START_ANSWER_MS` (15 s); the table that arrives in that time is the
starter's: no notice, the view opens (`openViewAt`) and seats them
(`joinRequest`) through the disclosure the first time. Join from the notice,
the tile or the picker is the same `joinRequest`: the view takes it once and
sits at the first open seat (a full table says so and the person watches).
`opened_by` on `GameTable` gives the notice its name; the client looks it up in
the member list, then in the call's own roster.

**What "live" was proved to mean** (`e2e/games-live.mjs`, no reload after
sign-in, every frame recorded): an activity started from the launcher showed
its notice, its tile and the sidebar mark on all four other pages within
LIVE_MS (2.5 s; measured well under one second); a role granting `PLAY_GAMES`
to people already in the call brought their launcher within the refetch;
switching games off ended the table on every page within one second of each
other and took the launcher, the tile, the marks and the notice away
everywhere; switching on brought the launcher back; and the old-client socket
received neither a game frame nor `GamesEnabled`.

## Not in v1

Persistent chip balances (see the chip-dumping point above); tournaments and
rising blinds; Omaha and limit games; insurance and surrender; a player as
the Blackjack bank; commit-reveal fairness; operator-proof dealing. And never
anything that turns chips into money.

## Size of the rest

Both halves are built: the server (registry, frames, seat grace, departure
drain, sweep branch, setting plumbing, teardown, docs) and the client (two
tables, desktop and phone, the owner's toggle, the role-editor and
channel-editor rows for `PLAY_GAMES`, the 390x844 walk). What v1 still leaves
out is listed above and under the client's *not built* notes: a "your turn"
doorbell for a backgrounded phone (the turn chime plays only while the table
is on screen), and a Blackjack table drawn as a table.
