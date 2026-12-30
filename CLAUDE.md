# CLAUDE.md

This file provides guidance to Claude Code (claude.ai/code) when working with code in this repository.

## Commands

### Development
- **Run the application locally**: `npm start` (runs on http://localhost:3000)
- **Install dependencies**: `npm install`
- **Run unit tests**: `npm test` (Jest; includes the server route tests under `tests/server/`)
- **Run database tests**: `npm run test:db` (Jest against a real PostgreSQL; skipped without `TEST_DATABASE_URL`)
- **Run e2e tests**: `npm run test:e2e` (Playwright; starts the server itself)
- **Run all tests**: `npm run test:all`
- **Rebuild generated assets**: `npm run build:assets` (icon sprite + PWA icons)
- **Apply pending migrations**: `npm run migrate` (needs `DATABASE_URL`)
- **Start a new migration**: `npm run migrate:create -- <name>`

### Database migrations

`migrations/` holds SQL migrations run by node-pg-migrate, which records what
it has applied in a `pgmigrations` table. Railway runs `npm run migrate` as its
`preDeployCommand`, so a schema change ships with the code that needs it rather
than waiting for someone to remember.

`npm run migrate:create -- add_something` writes a timestamped stub with `-- Up
Migration` and `-- Down Migration` sections. Write the change, not the whole
schema — each migration runs exactly once, so guards like `IF NOT EXISTS` are
only needed in the baseline.

Rename the stub to the 14-digit `YYYYMMDDHHMMSS_name.sql` the existing
migrations use. The generator emits a 17-digit prefix, and node-pg-migrate
reads 17 digits as a date but 14 as a plain number — so a generated file sorts
*before* every migration already in here, and the next `npm run migrate` aborts
with "Not run migration ... is preceding already run migration". No filename
format the generator offers matches, so this is done by hand.

The baseline, `20260822000000_baseline.sql`, is the schema as it stood when
migrations were introduced. Every statement in it is guarded, because it had to
be a no-op against a production database that already had all of it. It is
deliberately not reversible: reverting would drop every table.

The integration suite runs the same migrations rather than a schema dump, so a
migration that only works on a fresh database fails in CI rather than on deploy.

The tests under `tests/server/` mock the connection pool, which proves the
routes build the right SQL but not that PostgreSQL accepts it. The suite under
`tests/integration/` executes the statements for real, and is what catches a
column the migrations never added, a constraint violation surfacing as a 500,
or a transaction that half-applies. It is opt-in:

```
createdb soccer_test
TEST_DATABASE_URL=postgres://localhost/soccer_test npm run test:db
```

Without `TEST_DATABASE_URL` every test in it reports as skipped, so `npm test`
and `npm run test:all` still work with no database installed. CI runs it
against a `postgres:18` service container. The database is truncated between
tests, so the harness refuses any `TEST_DATABASE_URL` whose database name does
not contain "test".

Truncating between tests also means two runs against one database wreck each
other — a team deleted under a test that just created it, a seeded user that
collides with the other run's. That happened with two checkouts of this repo
running `test:db` against `soccer_test` at once, and it read as eight failing
invite tests in a route with nothing wrong. `tests/integration/helpers/run-lock.js`
holds a PostgreSQL advisory lock for the whole run, so a second run waits for
the first and says so. A checkout on an older commit does not take the lock, so
give a worktree its own database if it might run alongside another.

Housekeeping is in-process rather than a separate job. connect-pg-simple
prunes expired sessions every fifteen minutes and autovacuum handles dead
tuples; `server/maintenance.js` deletes invites whose link expired unspent, at
startup and every six hours, since nothing else ever removed them. Its DELETE
requires `user_id IS NULL` as well as `joined_at IS NULL`, so a row that names a
person is never touched — `tests/integration/maintenance.test.js` fails
without that guard. It runs only when `DATABASE_URL` is set.

If `postgres://localhost/...` asks for a password, the local server accepts
peer authentication over its socket instead:
`TEST_DATABASE_URL="postgres:///soccer_test?host=/var/run/postgresql"`.

`npm run test:e2e` downloads the Chromium build Playwright needs on first run,
via the `pretest:e2e` hook — roughly 300MB once, then a ~0.5s no-op. Keep
Playwright reasonably current: older versions resolve distro-pinned browser
builds and fail on newer Linux releases with "does not support chromium on
<distro>".

The e2e server listens on `PORT`, 3000 by default, and Playwright will not reuse
one already there. When another checkout is serving on 3000 the run fails
wholesale with "http://localhost:3000 is already used" — or, if that server
starts partway through, as dozens of unrelated failures. `PORT=3917 npm run
test:e2e` sidesteps it.

## Architecture

This is an AYSO Soccer Lineup Generator web application with a Node.js/Express
backend and a React frontend built by Vite. `npm run build` emits `dist/`, which
the server serves ahead of `public/`; `public/` now holds only static files that
are copied into the build as-is.

### Project Structure
```
├── server.js           # Express server with API endpoints
├── server/             # Backend modules
│   ├── db.js               # PostgreSQL connection pool
│   ├── auth.js             # Passport/Google OAuth configuration
│   ├── live.js             # Server-sent events: "something changed"
│   ├── push.js             # Web push to a team's devices
│   ├── reminders.js        # Reminders before events, and news of changes
│   ├── event-time.js       # A date and wall-clock time as a moment
│   └── routes/             # Express route modules
│       ├── auth.js             # Auth endpoints (/auth/*, /api/auth/me)
│       ├── teams.js            # Team CRUD (/api/teams/*)
│       ├── players.js          # Player CRUD (/api/players/*)
│       ├── games.js            # Game CRUD (/api/games/*)
│       ├── settings.js         # User settings (/api/settings/*)
│       ├── invites.js          # Team invitations (/api/invites/*)
│       ├── fixtures.js         # Matches, practices and snack sign-ups
│       ├── hub.js              # Chat, notifications, the family link
│       ├── guests.js           # Joining by name, and codes for another device
│       └── calendar.js         # The calendar each member can subscribe to
├── index.html          # Vite entry point
├── src/                # React frontend
│   ├── main.jsx        # Mounts App
│   ├── App.jsx         # Application state: roster, settings, lineup, sync
│   ├── constants.js    # App constants and configuration
│   ├── index.css       # Tailwind layers and the theme tokens
│   ├── components/     # UI, including the shadcn primitives in components/ui
│   └── modules/        # Framework-free logic, shared with the unit tests
│       ├── api-client.js   # Fetch wrapper with CSRF token handling
│       ├── storage.js      # LocalStorage utilities
│       ├── utils.js        # General utilities (shuffle, escape, etc.)
│       ├── season-stats.js # Season statistics calculations
│       ├── formations.js   # Formation definitions and positions
│       ├── lineup-engine.js# The AYSO rotation rules
│       ├── sync.js         # Offline queue and cloud sync
│       ├── roster-merge.js # Three-way merge for a rejected roster save
│       └── team-settings.js# Division, field size, formation: shape and defaults
├── public/             # Copied into dist/ verbatim by the build
│   ├── sw.js           # Service worker (precache list, offline strategies)
│   ├── manifest.json   # PWA manifest
│   ├── privacy.html    # Static privacy page (uses styles.css)
│   ├── styles.css      # Stylesheet for privacy.html
│   ├── favicon.svg     # Site favicon
│   └── assets/         # Fonts, PDFs, images, icon sprite
├── tests/              # Jest unit tests
│   ├── server/             # Route tests with a mocked pool
│   ├── integration/        # Route and schema tests against a real PostgreSQL
│   └── e2e/                # Playwright browser tests
├── migrations/         # SQL migrations (node-pg-migrate), applied on deploy
├── docs/               # Documentation (security, privacy)
├── test-data/          # Sample player roster files
├── package.json        # Dependencies and scripts
└── .railway/railway.ts # Railway deployment config (Infrastructure as Code)
```

### Backend (server.js)
- Express server serving `dist/` when it exists, then `public/`
- Health check endpoint for Railway deployment
- PDF analysis API endpoint
- Security middleware stack (in order):
  1. Security headers (CSP, X-Frame-Options, etc.)
  2. Rate limiting (global + stricter for /api and /auth)
  3. express.json body parser
  4. express-session (PostgreSQL-backed via connect-pg-simple)
  5. Passport (Google OAuth)
  6. CSRF token endpoint (`GET /api/csrf-token`)
  7. CSRF protection (`csrf-sync` on all `/api` state-changing routes)
  8. Route modules
  9. CSRF error handler

### Frontend (src/)
- **App.jsx**: holds the state the whole app reads — roster, captains, settings,
  the generated lineup, game history and sync — and passes it to the tab
  components. It also exposes `window.lineupGenerator`, which is how the e2e
  tests put the app in a signed-in state without real Google credentials.
- **components/**: one component per tab (roster, season, schedule, evaluation)
  plus the dialogs, on shadcn/ui primitives and Tailwind.
- **modules/**: the logic that is not React — the lineup engine, season stats,
  formations, sync, the PDF builders — imported by both the app and the unit
  tests.

The pre-React app (`public/app.js`, `public/index.html`, `public/modules/`) was
deleted once nothing loaded it. It had been shipping alongside the bundle and
being precached by the service worker, and six of its modules had quietly
diverged from their `src/` twins. Two sources of truth is what broke four
exports and several tests before it was noticed, so keep logic in `src/modules/`
and let `public/` hold static files only.

### The evaluation PDF

`src/modules/evaluation-pdf.js` fills the AYSO template with the roster.
Text is drawn with an embedded Liberation Sans rather than one of pdf-lib's
standard fonts: those are WinAnsi-encoded and `drawText` throws on anything
outside it, so a single player named Łukasz aborted the whole document and
nobody on the team got a form. Liberation Sans is metric-compatible with the
Helvetica it replaced, so the layout did not move, and it covers Latin Extended,
Greek, Cyrillic and Hebrew.

It does not cover CJK, Arabic or Devanagari, and a missing glyph draws as an
empty box rather than raising. So the module checks and returns
`undrawableNames`, and the caller tells the coach which names to write in by
hand — the form is still produced, since one such name should not cost the rest
of the team theirs.

The font is fetched at generation time from `/assets/`, which the service worker
caches as immutable, so it costs nothing on first load and is downloaded once.
Its licence sits beside it: SIL OFL 1.1 requires that.

### Team roles

`team_members.role` is one of `family`, `viewer`, `coach`, `owner`, lowest to
highest, and `roleSatisfies` treats an unrecognised value as below everything so
an odd row denies rather than grants. Families get the team hub and nothing else;
viewers read; coaches write players and games; owners rename, invite, remove
members and delete the team.

`family` sits below `viewer` because a viewer reads the ratings and evaluation
comments, which are a coach's words about other people's children. A route opened
to `family` must return nothing about an individual player, and no e-mail
addresses, which is why the member list is not one of them.

An owner changes a member's role, up to making another owner, with
`PUT .../members/:memberId/role`. Somebody who joined by name stays `family`. A
coach invite opened by someone already on the team as family raises them, since
an assistant coach often taps the family link first; an invite never lowers a role.

Leaving or being removed opens again whatever that person had still to bring
(`releaseDuties`), and leaves games already played as they were.

A team must always keep one owner. Only an owner grants the role, so a team with none
cannot be renamed, invited to, administered or even deleted — it would sit in
every member's list with the roster and season history inside. Every route that
could remove the last one refuses: the role change, `DELETE .../members/:memberId` and
`DELETE .../membership`, the latter being how any member leaves a team on their
own.

### The team hub

Chat, snack sign-up, and the games and practices families need: the Team tab for
a coach, and the whole app for a family (`isFamily` in App renders none of the
coach's panels). `src/components/hub/` is the screens, `useTeamHub` the state.

The hub is not offline-first and does not use the sync engine. A chat or a
sign-up only means something once the server has agreed to it, so a failure is
shown, not queued. A message keeps its `clientId` across retries, and
`UNIQUE (team_id, user_id, client_id)` is what stops one posting twice.

Removing a message erases its words and leaves a "Message removed" line, so the
team can see something was taken down. Only an owner can clear that line
(`DELETE .../messages/:messageId/line`), and only once the message is removed.

`sync()` finds a family's team by the roster answering 403 while the schedule
does not. It leaves local storage alone and does not report `pulled`, so a coach
who is also a parent does not have one team's roster read as the other's.

`server/live.js` streams only the name of what changed, `messages` or
`schedule`. The app then asks through the ordinary routes, which check
membership each time. It is held in memory, which is right for the one replica
in `.railway/railway.ts`; a second would need LISTEN/NOTIFY.

A sign-up is one UPDATE with "nobody has it yet" in its WHERE, so two families
tapping together get one yes and one name. `snack_parent` stays the text every
other screen reads and `snack_user_id` says whose it is; a coach writing a
different name clears the second. A match edit therefore sends only
`changedFields`: the whole form would put back the empty snack it opened with
over a sign-up made since.

Practices are rows in `fixtures` with `event_type = 'practice'`, which gives them
the queue and the pull for nothing. App splits the list into `matches` and
`practices`; anything about matches (volunteer stats, the import, the CSV) is
given `matches`, and replacing a schedule by import leaves practices alone.

Practices added together share a `series_id`. Changing one and the later ones is
`PUT /api/teams/:teamId/fixtures` with the ids and the changed fields: one
request, one queue entry (`bulk_update`) and one notification, where a PUT each
would ring every phone once per practice. It takes no date, since each has its
own.

The family link is one per team and reusable, unlike a coach invite, which the
first person to open it spends. Opening it again as a member changes nothing, so
a coach who taps it stays a coach.

### Going or not going

A reply is one row per member per event in `event_replies`, sent and read apart
from the fixtures: `GET .../replies` gives a coach everyone and anybody else
only their own, because who is missing a game is a fact about a child. Never put
it in the fixture list, which every family reads.

A reply carries the date and time it was given for and counts only while the
event still has them (`REPLY_STANDS`), so moving an event asks everyone again
and moving it back restores the answers. The client sends the date and time it
was showing, and a mismatch answers 409. Counts are of members, not players: two
parents of one child who both answer are two. Coaches may answer but only
`family` members are listed as not having.

### Guests

A parent can join by the family link with a name and no Google account. They are
a `profiles` row with `is_guest` and no e-mail, so membership checks need know
nothing about them. The session is all they have, so it lasts 400 days, set in
`signInGuest` after `req.login`, which replaces the session.

An iPhone's installed app does not share Safari's cookies, and notifications
only work there. That is what the one-time code is for: Settings shows it, "I
have a code" on the Team tab takes it, and an installed iPhone app with nothing
in it opens on that tab. Google accounts get no code; it would be a weaker way
into a coach's account.

Guests are held to `family`. Accepting a coach or viewer invite and creating a
team both answer 403. Names are checked against the team's, since nothing else
stops somebody posting as the coach. `pruneTeamlessGuests` deletes a guest once
they are on no team.

### Reminders and notifications

`server/reminders.js` runs every minute in-process, like the housekeeping: one
reminder a day ahead and one two hours ahead. They are windows, not moments, so
one missed during a restart still goes. The insert into `event_reminders` is the
claim that keeps it to one, and `starts_at` is in its key so a moved event is
reminded about again.

A fixture is a date and a wall-clock time with no zone, so `teams.timezone` is
what makes it a moment. A coach's device fills it in when it is empty and never
otherwise (`onlyIfUnset`), or a coach on holiday would move the team. Without one
no reminders go out.

A family backing out of a snack or fruit within a week of the game notifies the
coaches (`notifyBackedOut`), so it is not first heard of from the reminder.

Canceling an event or moving its time or place notifies the team from the
fixture PUT. Deleting one tells nobody, since a delete is also how a schedule is
replaced; the dialogs say so.

The push keys are generated on first use and kept in `push_keys`, so there is no
variable to set. Replacing them silently invalidates every subscription. A
subscription is an address the server will POST to and comes from the client, so
`isPushEndpoint` allows only the browsers' own push services. On an iPhone, push
needs the app on the Home Screen, and `NotificationsCard` says so.

### The calendar feed

"Add to calendar" subscribes to `GET /api/calendar/:token.ics`, built by
`server/calendar.js`, so a moved game moves on the phone. An event's UID is its
fixture id and nothing else; the downloaded `.ics` puts the time in the UID and
would show a moved game twice.

A calendar app cannot sign in, so the address is the key. It is one member's own,
in `team_members.calendar_token`, and goes when they leave. The feed is copied to
Google or Apple, so it says what its owner is bringing and names nobody else.

A canceled event stays, titled CANCELED: `STATUS:CANCELLED` makes some calendars
drop it without a word. An error answers 500 and never an empty calendar, which
would clear the phone. How often to look is the calendar app's choice, so this
does not stand in for the notifications.

### Installing the app

`src/modules/install.js` holds the browser's `beforeinstallprompt` event, which
fires once and often before React has mounted, so `watchInstall` runs in
`main.jsx`. `InstallCard` is the offer: a nudge on phones until it is dismissed,
and always in Team → Settings; the account menu has it too. Safari has no such
event, so there it gives the steps instead.

An iPhone gives the installed app its own storage and its own sign-in. That is
why the nudge on the Lineup tab waits for an account: a signed-out roster would
seem to have vanished in the app.

### Creating a team before there is an account

The Create Team button on the Lineup tab is shown signed out as well: a coach
with no account is precisely the one with no team, and hiding it left the
feature reachable only from the account menu, which is itself only there once
signed in.

Signing in is a whole-page redirect to Google, so the intent has to outlive the
component. `handleCreateTeam` writes `shinguard_pending_create_team` to
sessionStorage and starts the sign-in; the effect watching `currentUser` reads
that flag once, removes it, and opens the dialog on the create form. Removing
it on read is the point — otherwise every later sign-in in that tab would
reopen the dialog.

### Signing in must not cost the team its roster

`PUT .../players` replaces a team's whole roster, so an empty list deletes
every player for every coach. Two separate things had to be true for the app
to survive a sign-in, and neither was.

`sync()` writes the pulled roster to localStorage but cannot touch React
state, and startup adopted only the schedule and the settings from it. So
`players` stayed `[]`, and the effect that persists players wrote that `[]`
back over the roster the pull had just stored. `adoptRoster` in App is what
takes up the roster, the captains and the history now — after `refreshTeams`,
which is what settles which team is open, and again on every pull.

The push itself is an effect whose dependencies include `currentUser` and
`currentTeam`, and those change for reasons that are not edits: a sign-in, a
team switch, and the pull that follows either. `rosterPushDecision` in
`src/modules/roster-push-guard.js` records the roster per team — the first
sight of a team is never pushed, and after that only a roster differing from
the last one recorded counts as an edit. Clearing a roster deliberately still
pushes, since it differs from what was recorded.

Together they cost a real roster. Moving to `shinguard.app` gave the app a new
origin, so localStorage was empty; the roster was deleted server-side before
the pull could fill it in, and the only surviving copy was the
`player_snapshot` inside a saved game.

The lesson worth keeping is about the effect, not the domain: an effect that
writes to the server has to be able to tell "the user changed this" from "the
app just finished loading", and a dependency array cannot. The settings push
avoids the whole hazard by not being an effect at all.

`tests/e2e/roster-not-wiped-on-signin.spec.js` covers both, including the
slow-pull case that is the incident's real shape. Both were verified by
removing each fix and watching the tests fail.

### Roster concurrency

A team can have several coaches, and a roster save replaces the whole list, so
two of them editing at once would otherwise mean the second save silently
discards the first.

`teams.roster_version` is bumped by every roster write and by nothing else (a
team rename must not invalidate an in-flight roster edit). `GET .../players`
returns it; `PUT .../players` takes it as `expectedVersion` and answers 409 with
the winning roster when it no longer matches. The client then merges its version
against that one — `src/modules/roster-merge.js` — and retries once. Players
both coaches edited differently come back in `conflicts` and are reported to the
coach rather than settled silently.

Writes sent without `expectedVersion` apply unconditionally. That is what an
offline queue entry recorded by an older build does; new entries carry the
version and base roster they were made against, and replay through the same
merge.

### The two shapes of a saved game

The client holds a game flat — `quarters` for the per-quarter lineup, with the
division, formation and field size beside it. The `games` table has a `lineup`
column and a `settings` JSONB, and the route persists exactly those.

`toWireGame` / `fromWireGame` in `src/modules/cloud-storage.js` map between the
two, and are the only place that should. Before they existed nothing did, so
`game.lineup` was undefined on every save and the column stored `[]`. It was
easy to miss because season stats read `player_snapshot`, which survived; what
broke was reopening a synced game, which found no quarters and fell back to a
default formation. Games saved before the fix stored those columns empty and
cannot be recovered — they reopen empty.

### What a saved game records about the squad

A game's `players` snapshot is the only record of who was there. The lineup
engine is handed the available players and nothing else, so saving its
`playerStats` verbatim recorded a full turnout every time: `calculatePlayerStats`
counts a game towards a player only when the game names them, so nobody was
ever absent, every attendance in the Season tab read 100%, the Squad Attendance
Rate could not read anything else, and "Returning from Absence" could never
fire.

Captains went the same way for the same reason. They live in their own state
rather than on the roster rows, so no snapshot carried `isCaptain`,
`captainGames` stayed 0 for the whole squad, and the balancing in
`handleGenerateLineup` that picks next week's captains from whoever has worn
the armband least was reading that zero.

`gameRosterSnapshot` in App is what the save records now: every player on the
roster, with the engine's per-quarter stats merged in for the ones who took the
field, their status, and the armband. The saved game also carries `captains`,
which the column and the route had always been there to hold.

Old games cannot be repaired — who was on the roster the day they were played
is not recoverable — so they still report a full turnout.

The armband lives in `captains` and nowhere else. A roster row carries an
`isCaptain` only as of the last time the roster was persisted, and the engine
hands its copies of those rows through to the lineup as `playerStats` — so the
Player Summary, which read that field, went on naming the pair from before the
generation while the quarter cards beside it, which read `captains`, named the
one it had just picked. Anything showing the armband reads `captains`; a
lineup does not get a copy of its own, because a second place for a name to
live is a second answer to who is wearing it.

The armband is a season stat like the quarters and the gloves, so the Season
tab's Player Statistics table has a Captain column and the CSV a "Captain
Matches" one. What the column marks is the balancing: the available players
tied at the squad's lowest count are the ones `handleGenerateLineup` draws
next week's captains from, and they are badged — all of them, not the first
three the recommendations banner has room to name. Nobody is badged until
somebody has worn it, since a minimum everybody is tied at says nothing.
`tests/e2e/attendance-tracking.spec.js` saves four games and asserts the eight
armbands land on eight different players.

A tie in the Season tab's recommendations used to be settled by roster order.
Two even games leave a squad tied almost everywhere, so the same three names
were recommended for everything, week after week, and rest priority named
players who had already sat the most: the filter admitted anyone within half a
quarter of the minimum, then took the first three. Only players actually at the
minimum are behind now, and ties break on who has been on the field most, then
on name — the same input gives the same answer whatever order the roster is in.

A player who has missed every game so far is the exception, and was hidden
twice over. The gloves and the armband are owed to whoever has had fewest
turns, so a `gamesPlayed > 0` filter took out the player owed most: he had
nought of each because he had never been there, and the only line naming him
was "Returning from Absence". That filter is gone from both lists, and such a
player leads a tie rather than trailing it — ordering on quarters played sorts
someone with no quarters last. It stays on rest priority alone: a player who
has sat nothing because he has played nothing must not be told to sit.

Absences count once attendance is real. The engine hands the spare rest
quarters (squad minus field, times four, rarely divides evenly) to whoever has
spent least of the season off the field, and it measured that per game
*attended*: a player who sat one quarter in two games and missed the third read
as better rested than one who sat once in three, so he drew the extra quarter
off after already losing a whole game. `restShare` in `lineup-engine.js` counts
a missed game (absent or injured) as four quarters off.

### Correcting a game after it was played

What was planned and what happened are rarely the same match: someone does not
turn up, the armband changes hands, a keeper swaps out at half time. So a saved
game's squad, captains and per-quarter lineup are editable, not only its name,
date and notes.

Everything a game records about a player is *derived*. The engine writes
`quartersPlayed`, `quartersSitting`, `positionsPlayed`, `offensiveQuarters`,
`defensiveQuarters` and `goalieQuarter` onto the snapshot, and
`calculatePlayerStats` reads those and never the quarters. An edited lineup
saved without recomputing them would show the coach a corrected game and go on
counting the planned one. `recalculateGamePlayers` in
`src/modules/game-edit.js` is what derives them again, and its bookkeeping
mirrors `generateQuarterLineup` field for field — Keeper counts as a defensive
quarter and records the quarter it fell in — so a hand-edited game and a
generated one are the same shape and count the same way.

An absence records nothing rather than four sat quarters: `calculatePlayerStats`
counts a game towards a player only when the game names them, and a player who
was not there did not sit either. Marking someone absent therefore also empties
the slots they were penciled into and takes the armband off them, since a
snapshot still carrying `isCaptain` credits a captain game for a match they
missed. Nobody may hold two positions in one quarter — `assignToSlot` clears
the other one — or that quarter is counted twice against one afternoon.

A swap on the Lineup tab and a sub in the live match change the lineup too, and
both recount through `recalculateGamePlayers` over the players who are present.
The swap had a loop of its own that took the whole roster, so an absent player
sat all four quarters; the live match saved the lineup it was opened with, so
every sub was missing from the game that went into history. Finishing a match
hands `handleSaveGame` the quarters as played.

The rotation warnings are shown and never enforced. A match that broke the
"everyone plays" rules is still what happened, and the record has to be able to
say so.

Reading a game and correcting one are the same screen, and it opens over the
Season tab. Opening a game used to move the coach to the Lineup tab and set the
division, field size and formation to that game's — a lot to do to someone who
wanted to look something up. Putting the lineup back on the field is still
there, as `handleOpenGameOnField` behind a button that says so.

On the wire, `toWireGameUpdates` in `cloud-storage.js` maps a *partial* edit:
`quarters` to the `lineup` column, and `settings` only when the edit actually
carries a division, formation or field size. Running an edit through the whole
of `toWireGame` would build a settings object out of undefined fields, so
changing the notes alone would blank the formation the game was played at. Both
the live edit and the offline queue's replay go through `updateGame`, so the
mapping happens once for both.

### Today is a calendar date, not a moment

`new Date().toISOString()` is the UTC day, and every timezone this app is used
in is behind it. A game ended on a Saturday afternoon was dated Sunday, so it
landed in Game History under the wrong date and in the wrong place in the
season. `todayLocalDate` in `src/modules/schedule.js` is what dates a game, in
the save dialog and at the end of a match. It goes with `toDateOnly` and
`parseLocalDate`: these are plain calendar dates the whole way through.

### The domain

The app is `shinguard.app`. It was `aysoroster.com`, which is gone: the
registration was not renewed, and both it and its `www` were removed from the
Railway service. A domain nobody here controls must not stay attached to the
service — whoever registers it next could point it at this app and serve the
whole thing, branding included, under a name they own.

`server/canonical-host.js` sends `www.shinguard.app` to the apex, so there is
one origin. That matters beyond tidiness — a session cookie belongs to an
origin, and a coach signed in on `www` would look signed out on the apex.

The list there is an allowlist, not "anything that is not canonical". Railway's
health check and its generated `*.up.railway.app` name reach the server under
their own `Host`, as does localhost; a blanket redirect bounces all three and
fails the deploy. Only GET and HEAD are redirected, because a 301 may be
replayed as a GET and would drop the body of an API write.

Nothing else hardcodes the domain. `APP_URL` is what the OAuth callback and the
invite links are built from, so moving again means that variable, the Google
console's redirect URI, and this list — not a search across the source.

### The printed sheet

Print used to hand the browser the whole app, which came out as several pages
of dark-themed navigation. `src/components/PrintSheet.jsx` is what goes on
paper instead: half a page, the four quarter cards, each row a position, a jersey
number and a name. It sits in the DOM at all times and is hidden until the
`@media print` block in `index.css` reveals it, so Ctrl-P and the Print button
produce the same sheet.

It fits the top half of the page, because a coach folds it in two to carry
it. That is why it has no header — no team name, division or date — a 0.25in
top margin and 9pt type: at 11v11 with eighteen on the roster the cards alone
take about 4.8in, and the fold is 5.5in down. The top margin is not zero
because most printers cannot print to the paper's edge. `print-lineup.spec.js`
measures that case at the paper's printable width.

The numbers come from the roster, not the lineup: the engine records
`positions[position] = player.name` and nothing else, so `printableQuarters` in
`src/modules/print-lineup.js` looks each one up by name — and works out who is
resting the same way, since a generated quarter lists only who took the field.

The sheet is `aria-hidden` and uses no headings. It is a second copy of what is
already on screen, and an `h1` in it broke the one-h1-per-page rule that
`tests/e2e/site-header.spec.js` guards.

### Dates on the wire

`games.game_date` and `fixtures.game_date` are DATE columns, and pg parses those
into a JS Date at local midnight, which `res.json` then writes out as a UTC
timestamp. The client stores and formats plain calendar dates, so that string
reached Game History as a date it could not read and rendered as "Invalid
Date" — and on a server east of UTC it was the day before, midnight having
crossed back over. `toDateOnly` in `server/date.js` narrows both to
'YYYY-MM-DD', and `parseLocalDate` reads only the calendar date at the front of
whatever it is given, so saves already in local storage still render.

### Editing a saved game

`sync()` replaces local history with the server's list outright, so anything a
game edit does not send to the cloud is destroyed at the next pull rather than
merely left behind. Notes were written to state and localStorage only, and the
delete quoted the team's id where the game's belongs — the server answered 404
into an empty catch, the row survived, and the next pull brought the game back.

`pushGameUpdate` and `pushGameDelete` in `src/modules/sync.js` are the way to
change a saved game: local first, then the server, then the queue if there is
no signal. Both cases the queue has to reason about are handled there rather
than at the call site — an edit to a game whose creation is still queued is
folded into that entry, since there is no row to PUT to yet, and deleting such
a game drops the creation instead of queueing a delete for an id the server
never issued.

A replay that comes back 404 counts as done for both: the game has been deleted
elsewhere, and there is nothing left to edit or remove. `api-client.js`
therefore puts the HTTP status on a failed response, so the queue can tell that
apart from a 500 it must keep.

Clearing the season history and replacing the schedule on import are deletes
too, and neither sent one: the screen emptied and the next pull put every game,
or the old schedule beside the new, straight back. `pushGamesDelete` and
`pushFixturesDelete` queue one delete per record and then drain, so a season
half deleted when the signal goes is finished later. They go by the ids on
screen, never "everything the team has", since a game another coach has just
saved was not among what this one agreed to delete. A replace uploads the new
schedule before deleting the old, and keeps the old if the upload is refused.

A push that failed says `queued: true` when it will be retried, and leaves it
off when the server's refusal is final. `syncMessage` in
`src/modules/sync-message.js` is the one place that turns that into words;
handlers call `reportSync` in App rather than wording their own, because each
of them used to say "saved locally only" about a change that was on its way.

### The match schedule

The schedule is the most collaborative thing in the app — several coaches and a
snack rota — and it was the last entity still half offline-first. Creating a
match was queued; editing and deleting went straight to the API inside a catch
that only logged, so on the touchline they applied to the device and to nobody
else. `pushFixtureUpdate` and `pushFixtureDelete` in `src/modules/sync.js` are
the way to change one now, mirroring the game pair down to folding an edit into
a creation that is still queued, dropping the creation when the match is
deleted before it ever replayed, and counting a 404 as done.

`sync()` pulls the schedule with the roster and the history, and the server's
list replaces the local one outright. It used to be fetched only on a team
switch, and adopted only when the server had at least one match — so a
cancellation made on another device could never arrive: the match came back
every time, and a team whose last match was deleted kept showing it forever.

Three things follow from the pull being authoritative. `migrateLocalDataToCloud`
uploads the schedule, or a season planned before signing in would be pulled out
from under the coach on their first sync; matches the bulk route would reject
are left behind rather than failing the batch and costing them the rest.
And a queued creation adopts the id the server issues when it replays
(`adoptFixtureId`) — without that the local copy keeps the id this device made
up, every later edit or delete 404s against it, and the pull hands the match
back.

The third is that `pushFixturesBulk` has to queue a batch the server refused,
not only one it had no signal to send. It read `navigator.onLine` alone, the
way `pushSettings` did: a phone on the drive to the field has a bar of LTE and
believes it is online, the request dies, and nothing was kept — so the next
pull deleted the whole imported season. The coach saw a toast about matches
that could not be synced, which reads like a retry, and then a schedule that
looked right for the rest of the afternoon. 400 and 403 are the exceptions,
because the route refuses an oversized batch, an invalid fixture and a viewer
every time; the drain drops those for the same reason, which it had not been
doing — `refusalIsFinal` is where both now decide it.

That rule holds for every push now, not only the batch. `pushGame`,
`pushFixture` and `pushPlayers` had the same `navigator.onLine`-only test, so a
game saved after the final whistle on a bar of LTE was toasted as saved, sat in
Game History until the next pull, and was then replaced out of existence by the
server's list. Each queues a failed or thrown write and says `queued: true`;
`pushPlayers` leaves out a lost conflict, whose server roster has already been
adopted and reported. A queued roster write carries its renames, so App holds
them for retry only when the write was not queued.

Every entry records the team that was open when it was made, and the drain
sends it there rather than to whichever team is open when it runs. A create is
the case that needed it: a game queued for one side and replayed after a team
switch was created in the other. A roster replayed for a team that is not open
reaches its team but is not adopted locally, since this device is showing
another team's roster. Entries from a build that stamped no team still go to the
open one.

`setCurrentTeam` drains before it pulls, as `initSync` and the `online` handler
do; it used to pull straight away, so a game still queued for the team being
opened was missing from the device until some later drain. App awaits it
rather than calling `sync()` beside it, which would race the pull ahead of the
drain. `processQueue` runs one drain at a time, and when it finishes it writes
back the queue as it is *then*, less what it sent — a push that queued, folded
into or dropped an entry while the drain was sending used to be overwritten by
the copy the drain read at the start. A creation the drain is already sending
is the one entry folding cannot reach: an edit folded into it went nowhere, and
a delete that dropped it left the server's new row for the next pull to bring
back. `landedCreationChanges` turns either into an update or delete addressed
to the id the server just issued, and the drain sends it before returning, so
the pull that follows already has it.

A fixtures pull that fails is not fatal: the roster and the season history are
what the app is for, and refusing to sync them because the schedule 500'd is
the worse trade. The local schedule stands until the next try.

Sync listeners are told `pulled: true` when local storage has just been
replaced by the server's copy, which is App's cue to read the schedule back.
A push reports `synced` too, and re-reading on one of those would race the
state being pushed.

### Importing a calendar

`src/modules/schedule-importer.js` reads a season out of a `.ics` export.
TeamSnap is what it is written against, and a TeamSnap export gets three things
wrong if it is read literally.

`DTSTART` is stamped in UTC. A 2pm Saturday kickoff in Hawaii is
`20260830T000000Z` — midnight, the following day — so reading the digits as
written filed every match in the season a day late at 12:00 AM.
`parseIcsDateTime` converts: `Z` is an instant and is rendered in the coach's
own zone, a `TZID=` parameter names the zone its wall time belongs to, and a
floating time with neither means the same clock reading everywhere and is taken
as it stands. It takes the zone to render into as an argument, defaulting to
the device's, because a test that asserts a converted date otherwise passes or
fails on where the machine running it happens to be.

The export is the whole calendar, not the match list. The season this was
written against holds ten games and forty practices, and importing all fifty
filled the schedule with matches against "Practice at Kaha Park".
`classifyIcsEvent` reads the label TeamSnap puts in front of every summary, and
a calendar that names any of its events a game is taken at its word — nothing
else in it is imported, and the preview says how many were left. A calendar
that labels nothing is still imported whole, so a hand-made one of ten untitled
fixtures works.

`SUMMARY`, `LOCATION` and `DESCRIPTION` each carry more than the field they
fill. The label comes off the front of the opponent ("Game: A vs B"), and the
coach's own team is recognised on either side of the separator, since "A vs us"
is our away game. A multi-line `LOCATION` is a venue and its street address and
is flattened onto one line. Most of a `DESCRIPTION` is the summary and the
location again, a duration and a deep link a hundred characters long, so
`parseIcsDescription` lifts out the volunteer duties and drops the rest rather
than putting all of it in the notes of a match the coach is already looking at.

Home and away is the one thing an export like this cannot say. TeamSnap names
your team first whether or not you are hosting, so every match imports as home
and the coach fixes the away ones. Nothing here guesses from the venue.

### How the team plays

The division, how many take the field, the formation and the number of quarters
lived in this device's `ayso_settings` and nowhere else. A coach who set a team
up as 12U on the laptop opened the app on their phone at the field and was
handed 10U and a 7v7 formation, and the assistant coach never saw either.
`user_settings.default_settings` looked like the fix but was not: the migration
wrote it once at first sign-in and nothing ever read it back.

They belong to the team, not the coach — two coaches sharing a side want the
same answer, and a coach running two sides wants a different one for each — so
they live in `teams.settings`, a JSONB, behind `GET`/`PUT
/api/teams/:teamId/settings`. Reading takes `viewer`; writing takes `coach`,
who already writes the roster and the games these settings shape. The division
stays in the `age_division` column it already had, because the team list and
team creation read it there and a second copy in the JSONB would be a second
answer to the same question; `mapTeamSettings` is what puts the two back
together. A write merges (`settings || $2::jsonb`) rather than replacing, so a
build that knows about fewer fields does not drop the rest, and it deliberately
leaves `roster_version` alone — changing a formation must not reject a roster
edit another coach is in the middle of.

`pushSettings` in `src/modules/sync.js` is the way to change them: local first,
then the server, then the queue, like a game or a match. There is no merge and
no version — four fields the whole team shares, last write wins.

"Then the queue" was read as `navigator.onLine` alone, and this was the one
push here that queued on nothing else. The commoner case at a field is a phone
that has a bar of LTE, believes it is online, and watches the request die: the
change was written to the device and nowhere else, and since `sync()` replaces
local settings with the server's copy outright, the next pull handed the
formation back the way it was — to a coach who had been looking at the new one
since they tapped it. A failed response and a thrown request now queue too. The
exceptions are 403 and 404, which the drain already counts as done for the same
reason it does: a viewer's write and a deleted team's will not start working. What the queue does differently is fold: one entry per team, replaced
rather than appended, since five taps at the field are one write and nothing
would merge them anyway. Like every queue entry, it carries its `teamId`: every
team always has settings, so a replay addressed to whichever team happened to
be open would not fail — it would quietly hand one side the other's formation.
A replay refused 403 (a viewer) or
404 (a deleted team) counts as done, since neither improves by being retried at
every drain.

`sync()` pulls them with the roster and the schedule, and the server's copy
replaces the local one, so `migrateLocalDataToCloud` uploads settings a coach
moved off the defaults before signing in — `sameSettings` is what decides
whether there is anything worth sending.

Everything reads them through `normalizeSettings` in
`src/modules/team-settings.js`, because they now arrive from other devices and
older builds: a formation for the wrong field size, or a field size nothing can
be fielded with, degrades to something playable rather than reaching the lineup
engine or a `<select>` with no such option. Custom formations are the case
worth knowing about — they live in the device that made them and do not travel,
so a team set to one reads back elsewhere as the default for its field size.

In App this is `updateSettings`, and it is deliberately not an effect on
`settings`: an effect fires on a pull and on a team switch too, which would
push the team its own settings back, or hand the team being switched *to* the
settings of the one being left. Reopening a saved game passes `push: false` —
that sets the screen up the way that game was played, which is nobody else's
business.

`keeperPlaysThree` is the one setting that is a rule rather than a shape: when
it is on, only a player the sitting schedule has down for three quarters or
more may keep. The schedule is settled before any keeper is picked, so this is
a filter on the pick, and a lineup that cannot honour it is reported by
`validateLineup` like any other broken rule rather than refused. It is tight at
12 on a 7v7 field, where exactly four players play three quarters and must
take a quarter in goal each, leaving every back slot to the eight who play two
— which is why the position scorer steers a player in their last quarter
towards whichever side of the ball they have not yet played.

`lineupStrategy` — `balanced`, `defense` or `offense` — decides where the
player ratings send the stronger players. Once a game is laid out,
`applyLineupStrategy` in `lineup-engine.js` trades outfield players between
positions while that improves the strategy's score, keeping only trades that
leave nobody with more rotation problems than before. It works on the whole
game, not quarter by quarter: filled one quarter at a time, defense focus
spent the strong players' defensive turns in Q1 and left Q3's back line
weaker than Balanced's. A focus also penalises any quarter below the game's
average, and one of the moves trades two players in two quarters at once so
that only *when* each defends changes. The pass runs only on an attempt that
is the best so far, since a roster that can never pass would otherwise pay
for it on all 500 retries.

A focus cannot stack the back line. Everyone Plays fixes each player's split between
defense and offense (in 2-3-1 the slot counts leave no choice at all), so a
focus moves strength along the field instead: the strong players'
defensive turns go to the back and their attacking ones to midfield, or
everything goes up front. An unrated roster scores the same however it is
arranged, so it is never rearranged.

What a strength is — the line's rating, then the overall, then a neutral 3 —
lives in `src/modules/line-strength.js`, which the engine imports. The quarter
cards read the same module for the "Back ★4.0 · Mid ★3.5 · Front ★2.8"
footer, so what the coach is shown is what the generator steered by. Without
it a Defense focus that mostly strengthened midfield looked like a setting
that did nothing. The footer is left off when nobody on the field is rated,
since an average of neutral threes says nothing.

The keeper is deliberately outside the strategy. Defense focus once put the
strongest of the players whose turn it was in goal, judged by defense rating
when no keeper rating was set. That is a straight trade: Everyone Plays fixes
how many defensive quarters the strong players get, so each one in goal was
one taken from the back line, which fell from 3.0 to 2.0 in simulation. Keeper
ratings already decide among the players whose turn it is, under every
strategy, so a coach who wants a strong keeper rates keeping.

The evaluation form's header — coach, assistant coach, division, gender —
rides in the same `teams.settings` as `evaluation`, so it is filled in once a
season rather than on every device. Its division is the form's own list (U6
and U8 included, which the lineup has no division for); left empty it follows
the team's age division, 10U reading as U10. The names save on blur rather
than per keystroke, which would be a push per letter.

The coach's theme is the one thing here that stays per-user. It is adopted from
`user_settings.theme` only on a device with no preference of its own — a phone
being signed into for the first time — and pushed whenever it changes after
that. A device set to light for the sun at the touchline should not be dragged
into dark because the laptop is. `PUT /api/settings` used to substitute
defaults for whatever the body left out, so recording which team was last
opened — which happens on every team switch — put a coach who works in light
back into dark; every column keeps its stored value now.

### One roster editor, two places

The first tab is called Lineup — generating one is what the app is for — and
the roster it edits is also editable from the Season tab, which is where a
misspelt name or a player who has left is actually noticed. Both render
`src/components/RosterEditor.jsx`: the add form, the player rows and the
ratings dialog, writing through the same handlers in App. A second copy of a
row that sets jersey numbers, the armband and availability would be a second
answer to what a roster row does.

Both tab panels are in the DOM at once, so the editor takes an `idPrefix`. The
Lineup tab keeps the bare ids (`playerName`, `playerList`, …) that the e2e
suite selects on and the Season dialog prefixes them, since a duplicate id
matches whichever the browser reaches first.

The Season dialog has no Save. Every control writes through as it is touched,
exactly as on the Lineup tab, so there is nothing to commit — only a Done that
closes it.

### Renaming a player

Nothing carries a player id. `players` is keyed `UNIQUE(team_id, name)`, the
roster replace matches rows by name, and a saved game records names inside
`player_snapshot`, `lineup` and `captains`. Season stats key on name too. So a
rename has to move the name everywhere at once, or it splits one player into a
renamed entry with no history and an orphan holding all of it.

`PUT .../players` therefore takes an optional `renames: [{from, to}]`, applied
*before* the delete-and-upsert in the same transaction. Order matters: renaming
first means the upsert matches the row by its new name and updates it, where
renaming afterwards would have the DELETE see a name no longer on the roster
and remove the player, minting a new id. Chains and swaps (A→B with B→C) are
refused rather than ordered, and a target name already on the roster answers
409 rather than reaching the unique constraint as a 500.

The rewriting itself is pure and lives in `server/player-rename.js`, mirrored
client-side by `src/modules/player-rename.js` — the app is offline-first, so
the local roster and game history move immediately whether or not the write
lands. A rename that loses the three-way merge is dropped rather than saved
alongside the name it lost to; `surviveMerge` decides that, and the abandoned
name is reported to the coach with the merge conflicts.

Renames are not undoable. The undo stack holds players, captains and settings
but not the game history, so undoing a rename would restore the old name to the
roster while the games kept the new one. Renaming back is the exact inverse.

### Evaluation comments and the save status

A player's evaluation comment is part of the roster now — `players.comments`,
sent with every roster write. It used to live on the device only, and since a
pull replaces the local roster with the server's, a signed-in coach lost every
comment at the next sync. The upsert keeps the stored comment when a write
sends `null`, which is what a build that predates the column sends; `''` is a
comment deliberately cleared.

Comments never leave the team. `gameRosterSnapshot` drops them, after the
merge with the engine's `playerStats`, which are roster copies too, and
`toWireGame`/`toWireGameUpdates` drop them again for games saved locally
before that. A game is history nothing rewrites, so a copy there would outlive
the coach clearing the comment.

A comment is a draft while it is typed and is committed on blur or Enter. Each
roster edit is a whole-roster PUT that bumps `roster_version`, so committing
per keystroke sent the roster once per letter and gave another coach's edit a
collision to lose at every one.

The status line at the top of the Evaluation tab is `evaluationSaveStatus` in
`src/modules/evaluation-save-status.js`. It must never say "saved" about
something that is only on this device: signed out, a viewer, offline and a
failed write each say so in their own words, and a field still being typed in
reads as editing whatever the sync engine is doing.

### What a share link carries

A share link carries `sharePayload` in `src/modules/share-link.js` — name,
number and status per player, no ratings, no comments. It goes into the team
chat, encoded rather than encrypted, and cannot be recalled. The same
narrowing is applied to a link when it is opened, since links sent before it
carried whole roster rows.

Opening a share link shows the lineup and changes nothing. It used to load
the link's roster, captains and formation as the device's own, and the effects
that persist them saved the lot — so a coach who opened another team's link
lost their roster, and signed out there was no other copy. `sharedView` in App
holds it apart and is persisted nowhere; `LineupSection` takes `readOnly`,
which drops the actions, swapping, the rotation toggles and the compliance
verdict (the link carries no warnings, so "compliant" would be unchecked).
Closing it takes `?lineup=` out of the address so a reload does not reopen it.

### The Live Match clock and a match in progress

The quarter clock is the moment the quarter ends, not a count of ticks —
`src/modules/match-clock.js`. It used to take a second off per `setInterval`
tick, and a phone throttles timers when its screen locks and iOS suspends the
page, so a quarter left in a pocket came back paused and its whistle never
went. What is left is worked out from `Date.now()` whenever the dialog looks,
on a 250ms tick and on `visibilitychange`. The whistle fires from an effect
that sees the clock run out, not from inside a state update React may run
twice. A screen wake lock is held while the clock runs, and asked for again
on return, since the browser drops it whenever the page is hidden.

The match itself — lineup as subbed, quarter, clock, score, goals, opponent,
fixture — is kept in `shinguard_live_match` by `src/modules/live-match.js`,
because it lived in the dialog's state alone and a reload, which iOS does to
a backgrounded tab unprompted, ended it. It is written only once the match has
started, so opening the dialog to look leaves nothing; it is stamped with the
team and lapses after four hours; finishing clears it, and discarding takes a
second tap. Reopening the dialog resumes it rather than starting again from
the lineup on screen — closing mid-match used to undo every sub. After a
reload the Live Match button reads Resume Match and a toast offers it.

The e2e spec drives this with Playwright's clock, whose `setSystemTime` moves
the time on without firing a timer — what a locked phone does to the page.

### Key Features & Constraints
The lineup generator enforces AYSO "Everyone Plays" rules:
- No player sits more than 1 quarter consecutively
- No player sits more than 2 quarters total
- Maximum 1 quarter as goalkeeper per player
- Players rotate between offensive and defensive positions
- Supports multiple formations (5v5, 7v7, 9v9, 11v11)

### Deployment
Configured for Railway deployment via **`.railway/railway.ts`** with automatic
builds using Nixpacks.

That file is the whole desired state, not a patch: anything it does not declare
is deleted on apply. The first draft of it planned to remove all five service
variables and disconnect the GitHub repo, simply by not mentioning them. So the
source is declared explicitly and the variables are held with `preserve()`,
which keeps Railway's existing value without writing a secret into this repo.

It replaced `railway.json`, which Railway deprecated with a 2026-12-01 cutoff.
Do not migrate it with `railway config migrate`: that drops `preDeployCommand`,
the builder and the restart policy to comments rather than translating them,
and losing the first of those would silently stop migrations running on deploy.

Preview with `railway config plan` before every `railway config apply`, and read
the destroy count. Note that an apply triggers a deployment of its own.

## Guidelines

- Keep the codebase organized