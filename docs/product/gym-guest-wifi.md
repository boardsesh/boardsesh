# Gym guest Wi-Fi

A gym's staff can save the name and password of the gym's guest Wi-Fi. Any signed-in climber reads the name, and a climber
at the gym can have the password, so that the app can join. Gyms with many boards are often basements without signal.

The password is the only secret of a gym we hold, so most of this page is about who never gets it. What climbers and staff see
is under [In the app](#in-the-app).

## The rules

- **One network a gym.** Saving replaces the one before.
- **The name is 1 to 32 bytes** of UTF-8, which is what the Wi-Fi standard allows: `é` is two bytes, most emoji four. Control
  characters, half an emoji and a name with nothing visible in it are refused.
- **The password is 8 to 63 characters of printable ASCII**, as WPA has it. Networks that ask for a user name can't be saved.
- **Nothing is trimmed.** A space at the end belongs to a name or a password. What can't be used is refused, never fixed.
- **Staff choose what climbers get** (`passwordAccess`):

| | What climbers see | What we store |
| --- | --- | --- |
| `OPEN` | The network has no password | The name |
| `SHARED` | They can read the password at the gym | The name and the encrypted password |
| `ASK_STAFF` | It has one, ask at the desk | The name |

Changing from `SHARED` to either of the others erases the stored password. A password sent with either of them is refused
(`GYM_WIFI_PASSWORD`), so staff never think we dropped it while we had it, or the other way round.

## Who can save it

A phone joins the network that this says is the gym's. Whoever can write it could send climbers to a network of their own, so
fewer people can than can edit the gym:

- **The gym's own staff**: its owner, admins and editors. `FORBIDDEN` for everybody else, also for our global admins and
  community leaders. They aren't at the gym.
- **At a gym its staff run** (`listingState` `RUN_BY_GYM`). `GYM_HAS_NO_STAFF` at an unclaimed gym, and at one that a climber
  listed.
- **Not in the 14 days after a claim that approved itself** ([probation](gym-claims.md#probation)). `GYM_CLAIM_PROBATION`
  with `endsAt`. Unlike [a notice](gym-notices.md), a wrong network can't be taken back from the phones that joined it.

The last rule follows the people, not only the gym (`standing.ts`). The gym can move to somebody else within those 14 days,
because our team hands it over or approves another claim, and whoever claimed it first stays on as an admin. So until the 14
days are over:

- The claimant waits, whoever owns the gym now.
- So do all its admins and editors. A claim only approves itself at a gym that has none, so they were let in after it, maybe by
  the claimant. We don't store by whom. After two listings of a gym are merged, staff who were there before wait as well.
- An owner who got the gym from our team, or through a claim that we approved or that they proved by email, can save at once.
  Their own editors wait with the rest.

Whoever has to wait is no staff for the password either: they have to be at the gym and spend their allowance.

It is read again under the gym's lock (`lockGymSettings`), so nobody saves at a gym that stopped being theirs a moment ago.

`Gym.viewerCanShareGuestWifi` tells an app whether to show the form. It has its own resolver, outside `GYM_FIELDS` and
`enrichGym`, and is false while the flag is off.

**Removing it** is for whoever can edit the gym, our admins included. It also works while the flag is off and during probation:
whoever wants a password gone never has to wait for us.

## Who reads the name

`gymGuestWifi` answers any signed-in climber who can see the gym, wherever they are. It never has the password, only whether
there is one. It is null for somebody signed out, at a gym that isn't public for anybody outside it, at a gym its staff no
longer run, and for somebody in a [block](blocking.md) with whoever saved it. Whoever can edit the gym sees it in the last
case too. Otherwise they would save over a network they never knew was there.

## Who gets the password

`revealGymGuestWifiPassword`, for a climber who can read the name and whose phone says one of these:

- **It hears a board of the gym.** One of the serials it sends, with the same board type, belongs to a live board that is
  linked to this gym now. Makers reuse serials, so the same serial at another gym or on another type says nothing.
- **It is within 150 m of the gym's pin** (`PROXIMITY_MATCH_RADIUS_METERS`).

The phone can send at most 10 serials, so an app with more around it sends the nearest. The gym's own staff need neither, unless
they still have to wait to save one. Our admins do.

It is a mutation although it changes nothing at the gym: every read is counted, and no cache, URL or access log keeps one.

**Every no that has to do with the gym is the same null**: the flag, a gym they can't see, no password, a block, not at the gym,
and a password we can't decrypt. The answer never says which, so it is no help in trying again.

Errors are for what has nothing to do with it: a malformed request, somebody signed out, the limit per minute, and a used-up
allowance (`RATE_LIMITED` with `retryAfterSeconds`) or one that can't be counted (`SERVICE_UNAVAILABLE`). The allowance is
decided before anything looks at the password or at what the phone said, so both are the same with and without one.

Staff hear more, because they can do something about it: `GYM_WIFI_PASSWORD_UNREADABLE` when theirs has to be saved again, and
`SERVICE_UNAVAILABLE` while we have no usable key.

### A speed bump, not a lock

**The phone says where it is, and the server can't check it.** Anybody with an account can send a position they typed in, or
a serial they saw at another visit. A climber who can link their own board to a gym can make a serial count there. So:

- The password is kept from whoever only browses, from search engines and from signed-out visitors, no more than that.
- The allowance below keeps one account from collecting every gym's password. Somebody with many accounts isn't stopped.
- Tell staff what they share: a guest password, as on the sign at the desk. Never the password of the gym's own network.

The form says so: "Guest network only. Never your staff Wi-Fi" above the name, and "Shown to climbers at your gym. Treat it like
a password on the wall." under the password. Never tell staff that only climbers at the gym can see it.

### The allowance

Per climber, in Redis (`packages/backend/src/utils/guest-wifi-reveal-budget.ts`), in one script so two servers can't both
spend the last one:

| | |
| --- | --- |
| Different gyms | 3 an hour, 5 a UTC day, 20 in any 30 days |
| Tries, whatever the gym | 30 an hour |

- An ask counts before it is judged, so asking at the wrong gym costs as much as at the right one. More guesses at one gym
  cost only tries. With 10 serials an ask that is 300 serials an hour, which is why the number of serials is low.
- A gym that was counted costs nothing more in that window, so a climber can ask again where they are.
- An ask that says nothing about where the phone is can't get a password, and costs nothing.
- Staff spend nothing at their own gym.
- Used up, it says when the climber can ask at that gym. The caps are public and the count is their own.
- **It fails closed.** Without Redis nobody but staff gets a password.

These are on top of the limits per minute: 60 reads of the name, 10 asks for the password, 10 saves and 10 removals.

Redis holds the uuids of the gyms a climber asked at, for 30 days after the last ask. That is the only trace of it: no log, table
or event says who read a password, because that would be a list of where climbers were. Sentry traces every Redis command, and
keeps only its name (`packages/backend/src/lib/redact-redis-spans.ts`).

## In the app

`src/components/gym-wifi/` draws it and `src/lib/guest-wifi/` does the asking and the joining. What a join can answer is in
[gym arrival](gym-arrival.md#joining-it). With the flag off, or on a server without it, nothing shows, for staff either.

| | Where | When |
| --- | --- | --- |
| A row, "Gym Wi-Fi · Sharma_Guest", with **Join** and ✕ | Home, under Climb and Session | The app found the climber at that gym, 4 hours ago at most, and the network can be joined |
| "Gym Wi-Fi", with the name, Join and the password | The gym's page, above Boards | The gym has saved a network |
| The form | Gym page, **Run your gym**, "Guest Wi-Fi", or ⋯ in the section | `viewerCanShareGuestWifi` |

**The row on Home** (`HomeWifiRow`) waits until the "You're at" card has been answered, so the board goes first. Closing "Which board?" is an answer too, a pick or not. It comes and goes
with no finger on the screen, and its buttons do nothing for its first 500 ms, as the card's. It stays away once the climber
joined or tapped ✕, until staff save the network again. The phone keeps the last 50 of those
(`answered-wifi-rows.ts`): which gym, and when staff had saved its network. With the password at the desk there is no row,
because there is nothing to join. "At that gym" is a running [visit](gym-arrival.md#visits), which can outlast the climber's
stay, so nothing happens without a tap.

**On the gym's page** Join is there at the gym, anywhere for staff who can share it, and once the password is shown. The password is dots, or "Shown at the
gym" elsewhere, until a tap on **Show**. What came of a tap is said under the card and not in a toast: the page also opens in
the board picker, where iOS draws toasts behind it. Whoever can edit the gym has **Remove Wi-Fi** behind ⋯, and staff
**Change Wi-Fi** too.

**Joining** says "You're on the gym's Wi-Fi" only when the phone was seen on it. Otherwise it says saved, which is all Android
tells. After `unsupported` and `failed`, and on Android `declined`, a dialog offers to copy the password and open the phone's
settings. An iPhone's `declined` is the climber's own No and says nothing. Once the climber has left the screen, a join that
waits for the password isn't started and no dialog comes. One that the phone already had is still counted and remembered.

**The form** (`app/gyms/wifi.tsx`, and a copy in the board picker's and the gym map's stack) has Cancel and Save in the bar. It
checks the name and the password by the server's rules while staff type (`guest-wifi-network.ts`). A saved password isn't
filled in by itself: with one saved, a change needs it typed again or **Show the saved password**. The preview is the row as
climbers get it, or the gym page's card when the password stays at the desk. Switching sharing off says that saving deletes the
saved password.

**What other staff saved meanwhile** always gets into the form (`wifi-form-state.ts`). It opens from the last read and reads the
network again every time, and Save waits for that answer. What they haven't touched follows the newer network, the switches
too. What they have is kept, and the form says the network was changed. The saved password comes with its name, so the two
are never mixed: here the newer name goes in unless they typed one, and the gym's page shows the pair and reads again.

**A known limit:** two staff with the form open at the same moment. Whoever saves last wins, and nobody is told. The same goes
when the form can't read the network again although there is a connection. The server would have to refuse a save over a
network that the phone hasn't seen.

**What the app says about where it is** (`ask-wifi-password.ts`), only on a tap:

1. The board it is connected to and those it heard in the last scan on opening, under this sign-in and up to 4 hours old, nearest first, 10 at most.
2. Its position, when the boards weren't enough and location is allowed already. It never asks for location.
3. With neither, it asks without anything, which costs the climber nothing and still answers staff.

On the gym's page and in the form, staff who can share the network send the gym and nothing else. The row on Home doesn't know
who is staff, so there they send what every climber sends.

**What never leaves the screen.** The password is in the component's state and goes with it. The reveal and the save are plain
requests, no query or mutation of TanStack's, whose caches would keep them. The name and the password are drawn in a
`PostHogMaskView`, and never in a toast, a dialog, a screen reader announcement, a route's params, an event or an error report.

| Event | When |
| --- | --- |
| `Gym Wi-Fi Row Shown` | The row stood on Home for half a second. Once an app opening |
| `Gym Wi-Fi Row Dismissed` | ✕ |
| `Gym Wi-Fi Join Finished { surface, outcome }` | `outcome` is `joined`, `saved`, `declined`, `failed`, `unsupported`, or `no_password` when the server gave none |
| `Gym Wi-Fi Password Copied { surface, from }` | `from` is `button` on the gym's page, or `offer` in the dialog after a join that didn't work |
| `Gym Wi-Fi Saved { access }` | Staff saved it: `open`, `shared` or `ask_staff` |
| `Gym Wi-Fi Removed` | |

`surface` is `home` or `gym_page`. No event says which gym.

The stories are `dev/stories/gym-wifi-row--*`, `gym-wifi-section--*` and `guest-wifi-form--*`.

## When it is deleted

The row goes, with the password. It is never hidden, because a hidden row would leave a password for whoever gets the gym
next. Each of these deletes it in its own transaction, under the gym's lock:

| | Where |
| --- | --- |
| A claim gives the gym to somebody else | `clearStaffContent` in `gym-claims.ts` |
| A claim is reverted | `clearStaffContent` in `gym-claim-revert.ts` |
| Our team hands the gym over | `clearStaffContent` in `gym-owner-reassign.ts` |
| The gym is deleted | `onGymRemoved` in `gym-removed.ts` |
| The gym is merged into another | `merge-gyms.ts` in `packages/db`. The gym that stays keeps only its own network |
| The owner deletes their account | The gym goes, and the foreign key takes the network with it |

**A new way to move or remove a gym has to do the same.** Staff whose account is deleted take nothing with them: the network
stays, without their name.

A database backup from before still has the encrypted password until the backup expires.

## Keeping the password in

- **A table of its own**, `gym_guest_wifi`. Never add a column to `gyms`: whole-row reads, the gym MCP and the map would
  carry it. Never add it to `GYM_FIELDS`, `enrichGym` or `UpdateGymInput` either.
- **Encrypted** with AES-256-GCM under a key of its own ([below](#the-key)). Only the reveal decrypts it. The gym's uuid is
  part of what is authenticated, so a ciphertext copied to another gym's row can't be read there. A gym's uuid never changes.
- **No error repeats it.** GraphQL echoes what it can't parse or coerce, and an error keeps the whole document. So
  `packages/backend/src/graphql/guest-wifi-privacy.ts` replaces every such error of the save and the reveal with "Wi-Fi
  request could not be processed", on HTTP and on the socket, in the answer, the logs and Sentry. It keeps the code. That
  covers the phone's position and the serials too. `private-documents.ts` is the one list of modules like it.
- **Logs have the gym's uuid only**, also when the database refuses the write (`withoutQueryValues`).
- **Nowhere else**: not the [map snapshot](../data/gym-map-snapshot.md), the gym's public web page, the partner API, the
  gym MCP, the [data export](user-data-exports.md) or analytics. In the app, never put the save or the reveal in a saved
  cache, the outbox or an event.

`gym-guest-wifi.test.ts` checks that only one GraphQL type has the password and that no gym has a field for the network.

## The key

`GYM_WIFI_SECRET`, on the backend only. The worker doesn't need it. `packages/crypto` never falls back to another key, and
refuses one that:

- is missing, or starts or ends with whitespace,
- is the same as `AURORA_CREDENTIALS_SECRET`, `MOONBOARD_CREDENTIALS_SECRET` or `STRAVA_CREDENTIALS_SECRET`, or as one of
  their development values,
- is the public development value from `packages/backend/.env.development`, unless `NODE_ENV` is `development`.

Without a usable key the backend still starts. Saving a password answers `SERVICE_UNAVAILABLE`, and the log names the variable.
`OPEN` and `ASK_STAFF` can still be saved, because they store no secret.

**Set it before turning the flag on.** `openssl rand -base64 32` makes a good one. Keep a copy with the other credential
keys: nobody can read the stored passwords without it.

**Changing it** makes every stored password unreadable. Climbers get null, the log says `could not be decrypted` with the gym's
uuid, and staff who ask for theirs get `GYM_WIFI_PASSWORD_UNREADABLE` and have to save it again. There is no second key to move over with.

## The flag

`gym-guest-wifi` is one switch for the whole service (`packages/backend/src/services/gym-guest-wifi-flag.ts`), evaluated for
the fixed id `system:gym-guest-wifi`: turn it on with a plain 100% condition. `FEATURE_FLAG_OVERRIDES` decides it on or off, and
it fails closed. Off, the name and the password answer null, `viewerCanShareGuestWifi` is false and saving is refused with
`FEATURE_DISABLED`. Removing stays open. Turning it back on brings back what was saved.

The reads (`gymGuestWifi`, `viewerCanShareGuestWifi`) never wait for PostHog: they use the last answer, which boot reads and
keeps fresh.

## Errors

| Code | When |
| --- | --- |
| `GYM_WIFI_NAME` | The name is empty, over 32 bytes or can't be used |
| `GYM_WIFI_PASSWORD` | The password isn't 8 to 63 printable ASCII characters, is missing with `SHARED`, or came with another choice |
| `GYM_HAS_NO_STAFF` | The gym is unclaimed, or listed by a climber |
| `GYM_CLAIM_PROBATION` | The 14 days after a claim that approved itself. `endsAt` says until when |
| `FORBIDDEN` | They aren't staff of the gym. For removing: they can't edit the gym |
| `GYM_WIFI_PASSWORD_UNREADABLE` | For staff: the stored password can't be decrypted any more. Save it again |
| `RATE_LIMITED` | The climber's allowance is used up, or the limit per minute. `retryAfterSeconds` says until when |
| `SERVICE_UNAVAILABLE` | For saving and for staff: there is no usable key. For climbers: Redis can't count the ask. Try again later |
| `FEATURE_DISABLED` | The flag is off |

## Where it is

| | |
| --- | --- |
| Table | `packages/db/src/schema/app/gym-guest-wifi.ts` |
| GraphQL | `packages/shared-schema/src/schema/gym-guest-wifi.ts` |
| Resolvers | `packages/backend/src/graphql/resolvers/social/gym-guest-wifi/` |
| Errors without secrets | `packages/backend/src/graphql/guest-wifi-privacy.ts` |
| Operations | `packages/shared/graphql/src/operations/gym-guest-wifi.ts` |
| App | `packages/mobile/src/components/gym-wifi/`, `packages/mobile/src/lib/guest-wifi/`, `packages/mobile/src/components/gym-page/GymPageWifi.tsx` |
| Events | `packages/shared/analytics/src/gym-wifi-events.ts` |
| Key | `getGymWifiSecret` in `packages/crypto/src/env.ts` |
| Tests | `packages/backend/src/__tests__/gym-guest-wifi*.test.ts`, `packages/crypto/src/__tests__/gym-wifi-password.test.ts` |
