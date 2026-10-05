// Cross-platform event names fired by BOTH web and mobile. Defining them once
// here is the whole point of the package: it stops the two platforms drifting on
// a name (`"Tick Logged"` vs `"Tick logged"`) which would silently split one
// funnel into two in PostHog.
//
// `track()` deliberately still accepts a plain `string`, so this catalog is
// opt-in — reference `SHARED_EVENTS.TickLogged` at shared call sites to get the
// guarantee, while platform-only events (web's `$web_vitals`, etc.) stay free
// strings with zero churn to existing sites.
export const SHARED_EVENTS = {
  // Auth
  LoginAttempted: 'Login Attempted',
  // Every login event (Attempted, Succeeded, Failed, Cancelled, and Signup
  // Completed) carries `auth_method` ('credentials' | 'google' | 'apple') and,
  // from mobile, `provider` ('email' | 'google' | 'apple'): the same fact with
  // the email value spelled the way an analyst looks for it. Both come from
  // `loginProviderProperties` (login-provider.ts) so they cannot disagree.
  //
  // Mobile also stamps four props on Login Succeeded (#5654, #6027):
  // - `screen`: 'login' | 'register', the auth screen it fired from.
  // - `is_new_account`: the account is at most 24 h old, compared in ms.
  // - `account_age_hours`: whole hours since the account was created, rounded
  //   down. This is the one definition of the prop for every event that
  //   carries it (packages/mobile/src/lib/account-age.ts).
  // - `account_age_read`: 'ok' | 'timeout' | 'empty' | 'error', how the wait
  //   for the creation time went.
  // The two age props come from the profile's `createdAt`, because the native
  // token responses carry no creation time, and are null when it is not known
  // in time. The read happens after the tokens land, so the event waits for it
  // (up to 5 s) and is backdated to the moment sign-in succeeded. Backdating
  // moves only the timestamp: session props such as `$screen_name` are read at
  // capture, after the wait, so they usually name the first signed-in screen.
  // Split by `screen`, not `$screen_name`. See
  // packages/mobile/src/lib/login-analytics.ts.
  // A null there is not the end: see Login Account Age Resolved below. Count a
  // sign-up as `is_new_account = true` on EITHER event.
  // Two paths skip the wait and send the event without the age props: the Expo
  // web Apple/Google cookie return (AuthProvider, `flow: 'web'`) carries only
  // `screen`, and www's own Login Succeeded carries none of them. So a missing
  // prop means one of those paths; a creation time not known in time sends null.
  LoginSucceeded: 'Login Succeeded',
  // Mobile only (#6027). Fired after a Login Succeeded that went out with
  // `is_new_account: null`, when the account's creation time arrives within two
  // minutes of sign-in. Carries that login's own props (`auth_method`,
  // `provider`, `flow`, `screen`, `is_registration`), the two age props, now
  // filled, and `resolved_after_ms` (sign-in to answer). Backdated to the same
  // instant as its Login Succeeded, so the pair lands in the same day and week.
  // It never fires alone and never twice for one sign-in. On store version
  // 2.5.0 the null it repairs was 42% of logins (week of 2026-09-28).
  LoginAccountAgeResolved: 'Login Account Age Resolved',
  LoginFailed: 'Login Failed',
  // A user dismissing the provider sheet or the browser is intent, not a failure.
  // Kept distinct from LoginFailed so the failure metric isn't inflated by cancels.
  LoginCancelled: 'Login Cancelled',
  Logout: 'Logout',
  // Fired once for a genuine account creation. Native email, Apple and Google
  // use the backend's verified creation receipt, user UUID and original creation
  // timestamp. A returning provider login or email-account link is not a signup.
  // Legacy browser email signup retains its original conversion. Kept distinct from
  // LoginSucceeded so "created an account" and "successfully authenticated"
  // stay separately measurable — web's signup can require email verification
  // and never reach a LoginSucceeded in that same session.
  SignupCompleted: 'Signup Completed',
  // Mobile-only: a tap on one of the ways in on the sign-in wall, fired before
  // anything else happens, so a tap that goes nowhere still counts. Props:
  // { option: 'apple' | 'google' | 'email_sign_in' | 'create_account' |
  // 'forgot_password', screen: 'login' | 'register' }. `email_sign_in` fires
  // when a filled-in form is submitted (button or keyboard). `register` only
  // carries the Apple and Google taps; its email path is already covered by
  // Login Attempted with `is_registration: true`. Built for the #5654 wall
  // question: of the newcomers who never sign in, how many tapped anything.
  AuthOptionTapped: 'Auth Option Tapped',
  // Queue / session
  ClimbAddedToQueue: 'Climb Added to Queue',
  // A climb from a DIFFERENT board than the queue is on was tapped, so the
  // cross-board prompt was raised. Props: { outcome: 'add' | 'switch' | 'cancel',
  // activeBoardName?, climbBoardName, climbLayoutId }. The outcome split is the
  // signal: mostly `switch` means people keep landing on the wrong board first;
  // mostly `cancel` means the prompt is firing where it isn't wanted.
  CrossBoardQueueAddPrompted: 'Cross Board Queue Add Prompted',
  // A whole playlist (or smart playlist) was queued via the playlist-detail
  // Play next / Play last rows, or via the Play last branch of the replace
  // prompt. Props: { sourceKind: 'playlist' | 'smart', entryPoint:
  // 'listHeader' | 'replacePrompt', placement: 'next' | 'end' (top or bottom of
  // Up next; absent before #6772, when every list went to the end), outcome:
  // 'added' | 'addedPartial' |
  // 'queueFull' | 'nothingToAdd' | 'failed', fetchedCount, appendedCount,
  // boardName, layoutId, angle }.
  //
  // Fired on EVERY outcome, including the two that return before an append is
  // attempted — `queueFull` (the queue was already at the 500-item wire cap, so
  // nothing was even fetched) and `nothingToAdd` (the board-scoped fetch came
  // back empty). Read `outcome` rather than inferring from the counts: those two
  // both report 0/0. `addedPartial` is the clamp actually biting mid-batch.
  //
  // The entryPoint split answers whether people find the additive path on its own
  // or only once the destructive prompt offers it. Mobile-only by design — www
  // has no queue (the climbing UI moved to the Expo app in W-16 / #4435).
  PlaylistQueued: 'Playlist Queued',
  ClimbRemovedFromQueue: 'Climb Removed from Queue',
  QueueReordered: 'Queue Reordered',
  // Mobile queue sheet. Props: { layoutId, totalCount, source: 'edit' | 'menu' }.
  // `source` says which control cleared it: the edit mode's Clear or the header's
  // ⋯ menu. Events from before the ⋯ menu carry no `source`; all of those came
  // from the edit mode.
  QueueCleared: 'Queue Cleared',
  // Fired on every queue advance, including the broadcast advances that used to
  // ALSO fire a separate `Wall Advance`. That pair fired back-to-back from the
  // same handler at all four web call sites with overlapping props, so it was
  // folded in here: `sessionMode: 'party' | 'solo'` carries what `Wall Advance`
  // added, and `method` already encoded what its `source` re-encoded. Round-trip
  // success stays a separate question — see `Wall Confirmed` / `Wall Confirm Timeout`.
  //
  // www stopped firing it with W-16 (#4435). Mobile fires it since #6940, once
  // per deliberate Next or Previous: the player's ⏮ ⏭ and board swipe, and the
  // MiniPlayer's ⏮ ⏭. Props (built by `queueNavigation`,
  // queue-navigation-events.ts): { direction: 'next' | 'previous', method:
  // 'button' | 'swipe', surface: 'player' | 'mini_player', outcome: 'moved' |
  // 'preview', sessionMode: 'party' | 'solo', alwaysDrive (2026-11, Light
  // automatically; lightOnSwipe before it), driving, boardType, layoutId
  // (null on a spray wall) }. `preview` is a step that only looked: outside a
  // drive the wall stays put. `driving` (#7113, false before
  // it) says the climber was driving the wall, so the step lit it in a crew too.
  // `heldArtState` ('ready' | 'loading' | 'failed') and `heldMs` (November 2026) ride
  // only on a swipe that went before the next climb's board had painted, or
  // whose release waited past 700 ms; every other step sends neither. The rest timer's auto-advance
  // and the workout runner do not fire it. www's `method` values differ, so read
  // mobile on `surface`, which www never sent.
  QueueNavigation: 'Queue Navigation',
  // Mobile-only (#7113): driving the wall ended. Props (built by
  // `driveModeEnded`, queue-navigation-events.ts): { reason: 'stopped' |
  // 'link_dropped' | 'connect_failed' | 'commit_failed' | 'arming_timed_out' | 'session_changed' |
  // 'board_changed' | 'signed_out' | 'window_ended' (2.7: Put on board's
  // keep-lighting window ran out, or its setting was turned off) |
  // 'always_off' (2026-11: Always drive the wall went off, or a crew formed where
  // it doesn't drive; the link stays), durationSec,
  // climbsLit (the swipe's own climb included), inSession, windowRenewals (2.7:
  // lit climbs that renewed the keep-lighting window; 0 with no window, and
  // absent before 2.7), windowSec (2.7: the timed drive's length, 30 | 45 | 60 | 120 | 300, or
  // null for an open-ended drive), boardType (2.7: 'kilter', 'moonboard', ...,
  // or null when unknown, for the MoonBoard field test), startedBy: 'swipe' (the wall button's swipe) | 'tap'
  // (a press on Put on board that keeps lighting: from 2.7 the keep-lighting
  // window, or an open-ended drive where the setting says Until I stop; before
  // 2.7 a solo press that put a climb up, #7113 QA) | 'action' (the
  // screen-reader action or the board sheet's row) | 'solo_carry' (until
  // 2026-11: a solo climber driving by Light the board as I swipe when a crew
  // formed) | 'always' (2026-11: Always drive the wall drives the wall while this
  // phone's own link holds it: the link came up, the switch turned on, or a
  // Put on board resumed it after a stop) |
  // 'lock_screen' (2.7: a Lock Screen, Dynamic Island or Android notification
  // Next / Previous opened the window, or a drive. iOS opens it natively once
  // the press lit the wall and the app adopts it when it next runs: durationSec
  // counts from that press, climbsLit only the climbs the app itself saw
  // light. Android arms it in the app at the press, like Put on board, and an
  // unlit press ends 'arming_timed_out'. A press after a window ran out ends
  // that one 'window_ended' at its own end and starts its own) | 'comp' (#8916: a comp's lighting phone) }. A
  // window that a swipe or Light every climb turned open-ended keeps
  // startedBy 'tap'. Fired once per drive by the drive-mode store.
  DriveModeEnded: 'Drive Mode Ended',
  // Mobile-only (2.7): a drive started, before it reached the wall (arming).
  // Props (built by `driveModeStarted`): { startedBy (as Drive Mode Ended),
  // inSession, boardType (as Drive Mode Ended) }. Low volume: once per drive, never per climb. Every Drive Mode
  // Started has one Drive Mode Ended.
  DriveModeStarted: 'Drive Mode Started',
  // Mobile-only (#6940): the climber asked for the queue. Props (built by
  // `queueSheetOpened`): { surface: 'player' | 'player_menu' | 'mini_player' |
  // 'mini_player_menu' | 'snackbar', boardType, from, upNextBucket }. On a side-by-side iPad player the queue button
  // shows Up next in the side panel instead of a sheet; it still fires, as
  // `player`, because the climber asked for the same thing. Since
  // Then-signposts (2026-11-02): `from` is 'preview' when the player (or the
  // MiniPlayer's last pick) showed a climb that isn't the queue's current one,
  // else 'current'; `upNextBucket` is Up next's size as '0' | '1-3' | '4-10' |
  // '11+' (`upNextBucket`, the buckets `Queue Navigation` sends too).
  // `from: 'preview'` with Up next filled is a climber looking for their
  // queue; that share should fall.
  QueueSheetOpened: 'Queue Sheet Opened',
  // A held swipe track stopped steering next/prev, so swipes fall back to the
  // queue. The climber still HAS a track; it just no longer anchors the climb
  // they are on, or they walked onto another board. Since #5403 this is
  // reversible — swiping back onto the list revives it — so the event is
  // edge-triggered on the source and COUNTS EPISODES, NOT CLIMBERS. Any query on
  // it needs a uniq(person_id) or a session grouping, never a raw count.
  //
  // Deliberately NOT a per-swipe event. Swipes are the primary navigation
  // gesture and instrumenting every one would add six figures of events a month
  // to a project already past its included tier. This fires only on the anomaly,
  // which is rare by construction, and it is the signal that was missing when
  // #5402 came in with nothing to mine.
  //
  // Props: { reason, boardName, trackLength, msSinceSelection }. `reason` is one
  // of 'board_switched' | 'current_climb_left_track' | 'nothing_drawable_on_board',
  // kept apart rather than pooled — see #4737 for what pooling distinct causes
  // into one bucket costs. Counts and a reason string, never climb identity;
  // whether a tick preceded it is a session + timestamp join against `Tick Logged`.
  QueueSwipeTrackDormant: 'Queue Swipe Track Dormant',
  // Props: { climbUuid, layoutId, boardType, trigger, source, sessionId,
  // participantCount }. `boardType` (#6027) is one of the nine board types or
  // null (`boardTypeProperty`, board-type-property.ts); it is what tells a
  // spray wall from a Kilter, because a spray layout id is minted per wall. It
  // is the board of the CLIMB made current, as on `Tick Logged`, and falls back
  // to the active board when the climb carries none; `layoutId` is still the
  // active board's. `trigger` (#6027) is 'climb_saved' when the create screen
  // queued a climb it had just saved, 'put_on_wall' when a climber committed a
  // pinned preview on purpose (Put on the wall / Set active, or the bulb relay;
  // #4281), null for any other pick, and 'next' / 'previous' / 'rest_timer'
  // when a Next / Previous step moved the wall. A step also carries `navSource`,
  // `listIndex`, `fromQueueItemUuid` and `toQueueItemUuid`. A count of picks
  // keeps only null and 'put_on_wall'. Before the #6027 OTA a save fired this
  // event with nothing to tell it apart. F3 (#6666) adds `nowSlotMode`, and in
  // that mode `rewrite` (the `placeOnWall` row the local open took: `insert`,
  // `dedupe-up-next`, ...) and `placement` (`NOW` / `STEP`); both null in legacy
  // mode. Solo opens never reach the server, so this is the only signal for the
  // no-copy fix there.
  SetActiveClimb: 'Set Active Climb',
  SessionStarted: 'Session Started',
  SessionEnded: 'Session Ended',
  // A climber dropped out of a session WITHOUT ending it for everyone else —
  // the non-destructive exit added in #3502. Props: { startedOnThisDevice,
  // couldHaveEnded } so the split between "left my own party from a second
  // phone" and "left someone else's party" is measurable. Ending still fires
  // Session Ended; the two are mutually exclusive per exit.
  SessionLeft: 'Session Left',
  SessionCommentAdded: 'Session Comment Added',
  // A session's title was edited (both platforms). Props: { source:
  // 'record_chrome' | 'session_detail', nameLength } — counts only, never the
  // title text.
  SessionRenamed: 'Session Renamed',
  AngleChanged: 'Angle Changed',
  // A party peer broadcast a playback frame count that disagrees with ours, so
  // the two clients read the same climb's frames differently and we stopped
  // following them instead of clamping onto a wrong frame (issue #3989).
  // Props: { peerFrameCount, localFrameCount, boardName } — counts only. Fires
  // once per stretch of disagreement, not per broadcast. Expected to stay
  // silent until the frames reader next changes shape; any volume at all means
  // a mixed-fleet rollout is skewing playback in the field.
  PlaybackPeerFrameMismatch: 'Playback Peer Frame Mismatch',
  // Queue sync-gate telemetry (createQueueSyncGate in @boardsesh/queue-runtime)
  // — observability for the sequence-gap / stale-event / hash-drift guards so
  // a resync loop or a dropped duplicate shows up in the field instead of only
  // in dev logs. Mirrors the signal web's Sentry-based watchdog captures
  // today (use-session-subscriptions.ts); mobile fires these via track()
  // since it has no equivalent Sentry breadcrumb for this path yet.
  QueueSyncStaleEventIgnored: 'Queue Sync Stale Event Ignored',
  QueueSyncGapResync: 'Queue Sync Gap Resync',
  QueueSyncHashDrift: 'Queue Sync Hash Drift',
  // Fired when a SessionRosterSnapshot (seeded first on every sessionUpdates
  // subscribe) actually CHANGES the local crew list — i.e. a roster delta had
  // been dropped and the snapshot reconciled it. The roster deltas carry no
  // sequence, so this is the only signal that presence drift happened in the
  // field (#2860). Its volume gates the deferred periodic-resnapshot healer:
  // if this rarely fires, seed-on-subscribe alone is enough.
  SessionRosterReconciled: 'Session Roster Reconciled',
  // Fired when a brand-new session's empty-room FullSync is skipped because the
  // local-queue seed failed (createSessionWithConfig) — the guard that stops a
  // failed seed from wiping the live queue, plus the re-seed it kicks off. Lets
  // us measure how often the seed lifecycle degrades in the field (#3878).
  QueueSeedFullSyncGuarded: 'Queue Seed FullSync Guarded',
  // F3 (#6666): the per-connect probe that decides whether a phone in a session
  // sends the `_NOW_SLOT` documents. Props: { nowSlotServer: boolean,
  // fallback: 'probe' | 'validation-error' }. Fired at most once per launch
  // while the answer is true, and on every false: any false after the F3
  // backend is live, outside a deploy window, means a rollback or a probe that
  // broke. See docs/product/current-climb-outside-queue.md, section 8 (telemetry).
  QueueServerProbe: 'Queue Server Probe',
  // F3 (#6666): the solo queue snapshot a cold start restored, once per launch.
  // Props: { historyCount, upNextCount, upNextDuplicates (climbs appearing more
  // than once in Up next), hasCurrent, lastCurrentChangeAgeHours,
  // lastCurrentChangeSource: 'snapshot' | 'savedAt' }. `upNextDuplicates`
  // should fall on new builds as old solo snapshots age out.
  QueueSnapshotRestored: 'Queue Snapshot Restored',
  // #4979 (F3 section 6): the auto-sender kept the board dark on connect because
  // the current climb had not changed for 4 h or more. Props: { ageHours,
  // scope: 'solo' | 'session' }. Fired once per held queue item per connection.
  BoardStaleCurrentHeld: 'Board Stale Current Held',
  // The end of that hold. Props: { reason: 'new-current' | 'relight' |
  // 'reopen' | 'disconnect' | 'kill-switch', scope, heldMinutes }. `reopen` is
  // the climber opening the held climb again; a FullSync never releases a hold
  // (for the same climb it keeps the older time). Holds with no release at all
  // mean a stuck gate.
  BoardStaleCurrentReleased: 'Board Stale Current Released',
  // A climber widened or narrowed what Discover shows with the capsule under its
  // title. Props: { from, to, boardType } where from/to are 'layout' (their
  // board's layout, the default), 'brand' (every layout of the board type) or
  // 'all' (every board). boardType is the active board's, null without one.
  // The capsule never changes the active board.
  DiscoverScopeChanged: 'Discover Scope Changed',
  // A climber searched Discover's playlists: pressed Search on the keyboard,
  // tapped a recent search, or opened a result. Once per query.
  // Props: { queryLength, scope, resultCount, creatorCount, mixCount, topResult }
  // where scope is 'all' (search covers every board since the Browse redesign;
  // early preview builds also sent 'layout' | 'brand'), resultCount the
  // climber-made playlists found, creatorCount the climbers listed, mixCount
  // the Boardsesh-made lists found and topResult 'board' | 'playlist' |
  // 'climber' | 'mix' | 'none'. The query text is never sent: it can be
  // someone's name.
  PlaylistSearchSubmitted: 'Playlist Search Submitted',
  // A climber narrowed playlist search without typing: tapped a Browse tile
  // before typing, or a result chip after. Props: { via: 'tile' | 'chip', value }
  // where a tile's value is 'board' | 'v0-v2' | 'v3-v5' | 'v6-v8' | 'v9-plus' |
  // 'crowd-favorites' | 'hidden-gems' | 'fresh' | 'short' and a chip's is
  // 'all' | 'playlists' | 'climbers' | 'mixes'. Never a board or climber name.
  PlaylistSearchRefined: 'Playlist Search Refined',
  // Props: { kind: 'field' | 'preset', field?, value?, preset? }. Controller interactions only.
  ClimbRowDisplayChanged: 'Climb Row Display Changed',
  // A climber changed a toggle, select or segmented control on a Settings page.
  // Props: { page, key, value } — `value` is the boolean or the option key, never
  // free text. Fired by `withSettingTracking` (mobile settings-analytics.ts) so
  // every settings row reports the same way; it is what ranks the Settings root.
  // From 2.7 the lightbulb's board sheet reports its switches too, under page
  // 'boardControls' (keys as on the Board page: alwaysDrive (2026-11, Light
  // automatically; lightOnClimbTap and lightOnSwipe before it),
  // putOnBoardKeepsLighting, moonboardPutOnBoardKeepsLighting (2.7 until
  // 2026-11, when a MoonBoard took the one Stop driving after choice),
  // disconnectWhenDrivingEnds (2.7, replacing autoDisconnectBle, which builds
  // before it sent), moonboardLightAdjacentHolds). Leave that page out when
  // ranking the Settings root.
  SettingChanged: 'Setting Changed',
  FavoriteToggle: 'Favorite Toggle',
  MirrorClimb: 'Mirror Climb',
  ClimbShared: 'Climb Shared',
  // Tapped Share on a playlist or setter page. Web sends the same two names with
  // `method` native/clipboard; mobile sends `method: 'share'`, an intent. Props:
  // { playlistUuid, method } and { username, method }. Mobile's playlist share
  // also sends `madePublic: boolean` (#8387): true when the owner shared a
  // private playlist through "Make public and share", so the share sheet opened
  // right after it went public.
  PlaylistShared: 'Playlist Shared',
  // A climber's playlist became public (epic #8387). Props: { source: 'create' |
  // 'edit' | 'share' | 'nudge', boardType }. `create` fires when the server
  // returns a new playlist as public; `edit` when the owner moves an existing one
  // from another audience to Public; `share` when Share on a private playlist
  // made it public before the share sheet opened; `nudge` from the one-time
  // "Share it?" card on the owner's private playlist. Mobile only for now.
  // `Create Playlist` fires only from Add to playlist → New playlist, not from
  // the Discover create sheet, so do not divide one by the other.
  PlaylistMadePublic: 'Playlist Made Public',
  // The one-time "Share it?" card on the owner's own private playlist with 8 or
  // more climbs (#8387). Shown once per playlist; after two Not now across
  // playlists it stops for that account. Mobile only. Props: { boardType,
  // climbCount }. `Playlist Made Public` with source 'nudge' is its yes.
  PlaylistPublishNudgeShown: 'Playlist Publish Nudge Shown',
  // Not now on that card. Props: { boardType, notNowCount } (the count after
  // this tap: 2 means the card will not show again for this account).
  PlaylistPublishNudgeDismissed: 'Playlist Publish Nudge Dismissed',
  SetterShared: 'Setter Shared',
  // A climber sent a community report on a climb. Props: { kind: 'hide' |
  // 'grade', boardType, status: 'created' | 'added' | 'already_reported' }.
  // The status split is the signal: mostly `added` means one bad climb is
  // gathering reports, mostly `already_reported` means the UI isn't telling
  // people their report already landed.
  ClimbReported: 'Climb Reported',
  // A climber sent "Report a problem" on a board or gym listing from the app
  // (docs/product/directory-reports.md). Props: { targetKind: 'board' | 'gym',
  // reason, status: 'created' | 'added' | 'already_reported', platform,
  // hadSuggestion, setupOutcome }. `hadSuggestion` is true when a "Set up wrong"
  // report carried a suggested setup; `setupOutcome` is the server's answer to
  // it ('APPLIED' | 'SENT_FOR_REVIEW'), null without one.
  // Deliberately not the backend's `Board Report Submitted`: that one counts
  // every filed report anonymously after its transaction commits and feeds the
  // launch metric. This one is the climber's side, tied to their person, so a
  // funnel from the menu row to a sent report can be read. Two names keep an
  // insight on either from counting every report twice.
  ReportProblemSent: 'Report Problem Sent',
  // A climber's suggested setup changed the board for everyone, and they
  // tapped "Climb it now" on the report sheet's done step. Props: { boardType,
  // gymListingState }. Read it against `Report Problem Sent` with
  // `setupOutcome: 'APPLIED'` for how many go straight to the wall.
  BoardSetupClimbedNow: 'Board Setup Climbed Now',
  OpenInAuroraApp: 'Open in Aurora App',
  CreatePlaylist: 'Create Playlist',
  // A climber saved or unsaved someone's playlist (epic #8387; Save replaces
  // Follow + Pin and writes a pin). Props: { saved: boolean, boardType }. Fired
  // when the write is taken (sent, or queued offline), not when it fails. An
  // owner pinning their own playlist is not a save and does not fire it.
  PlaylistSaved: 'Playlist Saved',
  AddToPlaylist: 'Add to Playlist',
  RemoveFromPlaylist: 'Remove from Playlist',
  // Create climb
  // Props: { boardLayout, boardType, isDraft, holdCount }. `boardLayout` is the
  // layout's catalogue name and is the EMPTY STRING for a spray wall, whose
  // layout is not in the static table. Do not classify on that: `boardType`
  // (#6027, one of the nine board types or null) is the classifier.
  ClimbCreated: 'Climb Created',
  // Props: { boardLayout, isDraft, holdCount, publishedFromDraft, draftAgeHours }.
  // `publishedFromDraft` is true when this save took a draft public;
  // `draftAgeHours` is whole hours since the draft was created (null when the
  // row carries no creation time). Server autosaves of a draft do not fire it.
  ClimbUpdated: 'Climb Updated',
  ClimbCreateFailed: 'Climb Create Failed',
  // The create-climb editor opened (mobile). Props: { source, boardType,
  // ownDraftCount }. `source` is the entry point ('climbs_menu', 'remix',
  // 'edit', 'draft', 'deep_link'); `ownDraftCount` is the climber's own drafts
  // on this board when the editor opened, null signed out or offline.
  CreateClimbOpened: 'Create Climb Opened',
  // The create-climb editor closed (mobile). Props: { outcome, boardType,
  // holdCount }. `outcome`: 'published' (public), 'draft' (on the server),
  // 'local_only' (kept only on this phone), 'empty' (nothing painted).
  CreateClimbClosed: 'Create Climb Closed',
  // Workout / session-queue generator
  WorkoutGeneratorOpened: 'Workout Generator Opened',
  // Props: { workoutType, workoutTypes, boardName, angle, savedCount, failedCount, stageCount, phase }.
  // `stageCount` (#5379) is how many blocks got at least one climb, warm-ups
  // included: 2 for a warm-up plus a workout, 0 when nothing was queued.
  // `workoutType` is the first workout block's type (never `warmUp`), so
  // single-workout funnels keep their meaning. `workoutTypes` is every block the
  // climber built, warm-ups included, in run order, comma-joined
  // (`warmUp,pyramid,volume`): a string because web `track()` types arrays out
  // (docs/analytics/gym-funnel-analytics.md), and not sorted because the order is the workout.
  // `phase` is 'pre_session' for the workout queued at Start and 'in_session'
  // for a block added to a running session (one workout block, never a warm-up);
  // events from before it existed are all Start. Same values as
  // SessionVisibilityChanged. `substitutedCount` (#6232) is how many preview
  // rows came from a nearby grade because their own grade ran short; absent
  // on events from before borrowing.
  SessionQueueGenerated: 'Session Queue Generated',
  // Partner workout handoff; split every metric by board_name.
  AppWorkoutOpened: 'App Workout Opened',
  AppWorkoutStarted: 'App Workout Started',
  AppWorkoutCompleted: 'App Workout Completed',
  // Deep-link session join
  SessionJoined: 'Session Joined',
  // Live sessions ("Climbing now" rail on Home, "Climbing here now" block in
  // the board sheet). `surface` is 'home_rail' | 'board_sheet' on all four
  // surface events. Funnel: Shelf Viewed { surface, count, state } → Card
  // Tapped { surface, reason, viewerIsMember, participantCount } → Live Session
  // Joined { source } (fired by the join screen, so it only counts joins that
  // started on a live-session card). Start Session Prompt Tapped { surface,
  // variant } is the empty-state invitation; Home's Session card (#6289) sends
  // it with surface and variant 'home_session_card'.
  LiveSessionsShelfViewed: 'Live Sessions Shelf Viewed',
  LiveSessionCardTapped: 'Live Session Card Tapped',
  LiveSessionJoined: 'Live Session Joined',
  StartSessionPromptTapped: 'Start Session Prompt Tapped',
  // A tap inside one of Home's sections (#7689). { section: 'week' | 'session'
  // | 'projects' | 'newBenchmarks' | 'playlists' | 'yearRecap', target }: `target` names what
  // was tapped ('record', 'start', 'open', 'climb', 'all', or a smart
  // playlist's type). Projects 'climb' over shelf views is #7691's open rate;
  // newBenchmarks sends 'climb', 'all' and 'seen' (Mark as seen) (docs/data/new-benchmarks.md). Divide by Home
  // screen views for the share of Home visits that act on a section. yearRecap is the
  // December/January notice: 'play' (then Recap Played) or 'close'. Retired 'Add to Queue'.
  HomeSectionTapped: 'Home Section Tapped',
  // The creator's "show this session live" switch. { isPublic, phase:
  // 'pre_session' | 'in_session' }.
  SessionVisibilityChanged: 'Session Visibility Changed',
  // Canonical board URLs — the two halves of one funnel: www hands a reader
  // off at `Climb Handoff Clicked`, the app receives them at
  // `Board Route Handoff`. Both carry `environment: 'production-web'` for the
  // app.boardsesh.com / www side, so one filter spans the whole hop. Divide the
  // second by the first for the hand-off completion rate; the gap is installs,
  // store bounces and blocked deep links.
  //
  // Fired by the native fleet and app.boardsesh.com. Props: { kind: 'list' |
  // 'climb' | 'slug-list' | 'slug-climb' | 'unparsed', status: 'resolved' |
  // 'not_found' | 'auth_required' | 'anonymous', source: 'deep-link' |
  // 'in-app' }.
  // `not_found` is held back for a parsed URL that failed while the device was
  // offline — that one heals on reconnect and would otherwise double-count as a
  // failure and a success.
  // `anonymous` is a signed-out reader who got the read-only climb view instead
  // of the login wall — web export only, and a climb URL only. It is a status
  // VALUE rather than a second event name precisely so the Clicked ÷ Handoff
  // ratio keeps counting the whole hop; split anonymous from signed-in arrivals
  // with a breakdown, not a new funnel.
  BoardRouteHandoff: 'Board Route Handoff',
  // Fired by www's SSR front doors when a reader taps "Climb this". Props:
  // { environment: 'production-web', surface: 'climb_front_door' |
  // 'list_front_door', tree: 'config-tuple' | 'slug', boardName, layoutId,
  // angle, climbUuid?, locale, campaign: 'front_door' }. `environment` is a
  // per-event property rather than a super property on purpose: PostHog
  // resolves per-event over super, so the tag reaches this funnel without
  // reclassifying $pageview, $web_vitals and every other www event that has
  // never carried it. The CTA href itself stays UTM-free — attribution is
  // these properties, because the app route has to match the bare pathname.
  ClimbHandoffClicked: 'Climb Handoff Clicked',
  // The playlist page's sibling of `Climb Handoff Clicked`: a reader on
  // www's /playlists/{uuid} taps "Open in your browser" (on a phone, the text
  // link under the store button). Props: {
  // environment: 'production-web', surface: 'playlist_front_door', boardName
  // (the playlist's board type), layoutId (null for a synced circuit),
  // isPublic, playlistUuid (public playlists only), locale, campaign:
  // 'front_door' }. A separate name, not a third `surface` on the climb event:
  // the hand-off lands on the app's /discover/{uuid}, which fires no
  // `Board Route Handoff`, so folding it in would drag down the climb
  // hand-off's completion rate with clicks that can never complete.
  PlaylistHandoffClicked: 'Playlist Handoff Clicked',
  // Logbook screen and session opens, search and filter usage — privacy-safe (never the typed text, a
  // grade, date, setter, session or user id). Props, `own`, `source` and the builders: logbook-events.ts.
  LogbookOpened: 'Logbook Opened',
  LogbookSearched: 'Logbook Searched',
  LogbookFilterChanged: 'Logbook Filter Changed',
  LogbookSortChanged: 'Logbook Sort Changed',
  LogbookSessionOpened: 'Logbook Session Opened',
  // Logbook entry mutations — the redesign's edit/delete UX previously had zero baseline telemetry.
  // Props: { method } for how the mutation was initiated; never the entry's content. Deleted:
  // 'swipe' | 'sheet' | 'a11y' (three distinct commit paths). Edited: always 'sheet' today — swipe
  // and the a11y action only OPEN the edit sheet, and the save is committed there, so the
  // initiation isn't tracked separately.
  LogbookEntryEdited: 'Logbook Entry Edited',
  LogbookEntryDeleted: 'Logbook Entry Deleted',
  // Ticks / logbook
  //
  // The funnel is deliberately TWO events per platform: open, then outcome. It
  // used to be four (Opened + TickButtonClicked + QuickTickSaved + TickLogged on
  // mobile), where TickButtonClicked fired on save-intent immediately before the
  // mutation and QuickTickSaved fired in the same onSuccess callback as
  // TickLogged. Web fired the same TickButtonClicked name for a DIFFERENT moment
  // — the sheet opening — so one name covered two meanings across platforms.
  //
  // Fired at every explicit tick-sheet open, with a `source` prop: mobile
  // 'play_fab' | 'climb_actions' | 'queue_bar', web 'climb_actions' |
  // 'logbook_tick_button'. The tab-bar accessory platter's tick also sends
  // `placement` ('regular' | 'inline') beside 'queue_bar'. Gives the invariant Dismissed + Logged <= Opened; a
  // violation means the sheet presented without user intent (the phantom-reopen
  // bug this event was added to watchdog).
  QuickTickOpened: 'Quick Tick Opened',
  // A mobile save that failed. Props: { climbUuid, layoutId, surface }, with the
  // same `surface` as Tick Logged below, so a failed one-tap Fell / Sent
  // ('mobile_workout_runner', no Quick Tick Opened before it) can be left out of
  // a failure rate or abandonment count built on the sheet's Quick Tick Opened.
  QuickTickFailed: 'Quick Tick Failed',
  // Mobile-only for now: fired when the tick sheet is closed (X button,
  // pan-down, backdrop tap) without a save completing. Props include a
  // field-completeness snapshot so abandonment can be measured directly
  // instead of inferred from QuickTickOpened - TickLogged - QuickTickFailed.
  QuickTickDismissed: 'Quick Tick Dismissed',
  // Canonical "a climb was logged" join event and the single commit event on both
  // platforms — it absorbed QuickTickSaved's payload. Required props: { climbUuid,
  // status, platform: 'web' | 'mobile', surface: 'web_full_form' |
  // 'web_quick_modal' | 'mobile_quick_tick' | 'mobile_workout_runner' }, plus the
  // tick detail (attemptCount, hasQuality, hasDifficulty, difficulty, grade,
  // hasComment). 'mobile_workout_runner' is the player's one-tap Fell / Sent in a
  // timed workout block (#6231): no sheet opens, so those ticks have no Quick Tick
  // Opened and sit outside the Dismissed + Logged <= Opened invariant above.
  // Mobile adds `boardType` (#6027): one of the nine board types or null, from
  // `boardTypeProperty`. `layoutId` alone cannot say "spray wall".
  // The mobile tick sheet also adds `angleChanged` and `dateChanged` (issue
  // #7343); both are absent on one-tap workout logs.
  TickLogged: 'Tick Logged',
  // Bluetooth / hardware
  // Mobile lifecycle and scan events may carry bleEvidenceVersion, bleScanId
  // and bounded bleEvidence JSON. Raw platform handles and advertisement bytes
  // are diagnostic observations, not verified manufacturer controller IDs.
  // Evidence spans every supported board family; older clients omit it.
  BluetoothConnectionSuccess: 'Bluetooth Connection Success',
  BluetoothConnectionFailed: 'Bluetooth Connection Failed',
  // A climber dismissing the device picker is intent, not a failure. Kept
  // distinct from BluetoothConnectionFailed so the failure metric isn't inflated
  // by cancels: over 30 days 2,478 of 3,467 'Bluetooth Connection Failed' events
  // carried failureReason 'user_cancelled' (#3088), which read as a 15.5%
  // connect-failure rate where the real one is 5.0%. Same split as
  // LoginCancelled / LoginFailed above. Props: { boardName, layoutId, sizeId }.
  BluetoothConnectionCancelled: 'Bluetooth Connection Cancelled',
  BluetoothDisconnected: 'Bluetooth Disconnected',
  // A climber took / gave back the wall with no Bluetooth link — the turn-taking
  // signal for a wall with no light kit. Props: { boardName, layoutId, sizeId,
  // ledless, wallDevice, inSession, boardId }, plus `reason` on Wall Released
  // ('user' | 'ble_connected' | 'board_changed' | 'taken_by_peer' | 'unmount').
  // `ledless` is false when the take came from the device picker's "this wall has
  // no lights" offer on a board still flagged as having them, which is how often
  // the server flag is wrong (or unset) shows up in the data. `wallDevice` is
  // true on a board the owner marked "Lit by a wall device": its climbers take
  // the wall although `ledless` is false.
  WallTaken: 'Wall Taken',
  WallReleased: 'Wall Released',
  // BLE lifecycle telemetry — added so a session recording (and PostHog) shows
  // what the radio actually did. BluetoothConnectionStolen is the tug-of-war
  // signal: a write failed with a disconnect error while we believed we were
  // connected (another device grabbed the last-connection-wins board).
  BluetoothScanStarted: 'Bluetooth Scan Started',
  BluetoothConnectionStolen: 'Bluetooth Connection Stolen',
  // Mobile-only: the runtime BLE permission request came back denied, so the
  // flow bailed before any radio work. Previously this path only raised an
  // Alert (connect) or flipped the sheet to 'unavailable' (quickstart scan) and
  // emitted nothing at all, leaving a whole class of "Bluetooth doesn't work"
  // invisible in telemetry. Props: { surface: 'connect' | 'quickstart_scan',
  // platform, androidApiLevel, androidLocationPermissionGranted }, plus
  // `boardName` on the 'connect' surface only (the quickstart scan runs before
  // any board is chosen, so it has none to report). The 'connect' surface also
  // sends `attempt` and `permission_status` (#6003):
  //  - `permission_status`: 'denied' (Android will show its dialog again; the
  //    climber sees an alert with Try again) or 'blocked' (it won't; they see
  //    Open Settings).
  //  - `attempt`: 1 for a connect the climber started, 2 or more for one started
  //    from Try again. It counts within one chain of retries, so cancelling the
  //    alert and tapping the bulb again is attempt 1.
  // Both are absent on 'quickstart_scan' and on bundles from before the retry.
  BluetoothPermissionDenied: 'Bluetooth Permission Denied',
  // Mobile-only (#5654): a connect or the /boards quickstart scan stopped because
  // Bluetooth can't be used, and the climber was told why. Fires with the alert or
  // the sheet state, once per stop. Props: { reason, surface: 'connect' |
  // 'quickstart_scan', platform }, plus `boardName` on 'connect'. `reason`:
  //  - 'unauthorized': iOS Bluetooth permission is off for Boardsesh, or Android
  //    has stopped showing its dialog ("never ask again"). The climber sees
  //    "Bluetooth is blocked for Boardsesh" with Open Settings. An Android "Don't
  //    allow" answered in the dialog is Bluetooth Permission Denied only, because
  //    the next tap asks again. Android's never_ask_again counts only when it
  //    came back inside 500 ms, i.e. with no dialog drawn: React Native also
  //    reports it for a first dialog closed with back, which Android shows again.
  //    A slow phone can miss that window, so this undercounts rather than
  //    overcounts.
  //  - 'powered_off': the radio is off.
  //  - 'unsupported': the device has no Bluetooth LE, or (Expo web) the browser
  //    has no Web Bluetooth.
  //  - 'unknown': the connect or scan said Bluetooth is unavailable but the radio
  //    state doesn't say why (still Unknown/Resetting, or it reads PoweredOn).
  // The 'unauthorized' share of newcomer connect taps is the #5654 guardrail for
  // moving the iOS Bluetooth prompt off app launch.
  BluetoothUnavailable: 'Bluetooth Unavailable',
  // Mobile-only (#5654): a climber tapped something that starts a Bluetooth
  // connect. Fired on the tap, before permissions or scanning, so it also counts
  // attempts that never reach Bluetooth Scan Started (denied, blocked, radio
  // off). Props: { surface, boardName, reconnect }. `surface`: 'play_drawer' |
  // 'toolbar' | 'app_bar' | 'board_control_indicator' | 'wall_empty_state' |
  // 'wall_kiosk' | 'create_climb' | 'picker_scan_again' | 'notification' (the
  // Android session notification's bulb) | 'first_connect_card' (the
  // connect-step test's card, #5654 PR 7; its play-view pill sent
  // 'first_connect_pill' until #7000) | 'put_on_wall' (the play view's Put on
  // the wall on a preview with no board connected: sets the climb, then
  // connects). 'play_drawer' is the player's Connect board since #7000. `reconnect` is true when a remembered board is targeted (silent
  // auto-select), false when the tap opens the device picker. `placement`
  // ('regular' | 'inline') is set only by the iOS 26 tab-bar accessory platter's
  // bulb (open or collapsed), which shares 'board_control_indicator' with the
  // floating JS capsule's bulb. 2.7: `boardUuid` (the board the connect is for:
  // the selected gym or saved board, or the one a move to another gym board
  // goes to; absent with no board identity) and `phoneNeverConnected` (true
  // until this phone's first connect; absent while its history isn't loaded),
  // to read a newcomer's first connect apart from a regular's.
  BoardConnectTapped: 'Board Connect Tapped',
  // The Bluetooth controls sheet (Re-light / Turn off all lights / Disconnect)
  // opened. Props: { surface: 'board_control_indicator' | 'toolbar' | 'app_bar' |
  // 'header_pill' | 'play_drawer', placement?, source? }. A lightbulb's
  // long-press, or the Climbs header's "You have the board" pill. Same
  // `placement` rule as Board Connect Tapped. Since #7000 the play drawer's own
  // sheet fires it too, with `surface: 'play_drawer'` and `source`: the view
  // of the board control that was held, 'button' (the wall button, full width
  // or in a workout's top row) | 'bulb' (the first row's bulb) | 'mini_bar'
  // (the MiniPlayer's bulb standing in for a tablet or open-Duo player's), or
  // 'player_menu' (⋯ › Board controls). A tap never opens it. QA builds before
  // the one-model refactor sent 'wall_control' and 'bulb_long_press' for the
  // holds; no store build did. Before #7000 the player's sheet sent nothing, so
  // play_drawer has no history.
  BoardControlsOpened: 'Board Controls Opened',
  // Mobile-only: actual drawer rows in the viewport, once per visible climb/layout
  // transition. Primitives-only context serializes ordered slots/actions with commas.
  PlayDrawerActionsShown: 'Play Drawer Actions Shown',
  // Mobile-only (#7000): the player's wall button asked the climber to act on
  // the climb on screen, only for the states that ask: 'connect' (no board
  // linked; "Connect board", or the bulb while it is back in the first row),
  // once per player open, 'put_on_wall' (a preview or crew browse), once per
  // climb per open, and from #8510 'switch_board' (Switch to {board}, a climb
  // drawn on a board the climber isn't at), once per climb per open. Before
  // #8510 such a climb sat behind a lock card and sent nothing. Props: { state, climbUuid }; `climbUuid` is the climb on
  // screen when it was first shown. Read with Wall Control Tapped for "lit from
  // a preview per time it was offered". Roughly 10-20k per 28 days at today's
  // ~10.6k player sessions. Events from the QA builds of PR #7017 also carry a
  // `variant` ('current' | 'bulb' | 'button'); store builds never sent one.
  // From 2.7, `previewReason` ('default' | 'session' | 'other_board', see
  // wall-control-events.ts) says why the climb on screen is a preview, and is
  // absent while it is the committed climb. 'default' is a solo tap now that
  // taps preview by default; read it to see how often a preview gets lit.
  WallControlShown: 'Wall Control Shown',
  // Mobile-only (#7000): a tap on any view of the player's board control (one
  // handler, so one event per tap). Props: { state, action, control }. `state`:
  // 'connect' | 'on_wall_unlinked' | 'put_on_wall' | 'lit' | 'dark' | 'crew' |
  // 'take_wall' | 'release_wall' | 'move_to_board' | 'switch_board' | 'none', what the control
  // showed when tapped ('move_to_board': Put on {board}, a climb on another
  // board at this gym, #7076; 'switch_board': Switch to {board}, a climb drawn
  // on a board the climber isn't at, #8510, with `via` 'gym' | 'owned' |
  // 'picker' saying where the tap went and its action 'switch_board'; 'on_wall_unlinked': On the wall per presence, lit under an hour ago, with
  // no live link; its tap connects and lights it again, 'relight' for the
  // climber's own climb, 'put_on_wall' for a preview). `action`:
  // 'disconnect' | 'stop_driving' | 'connect' | 'put_on_wall' | 'relight' | 'relay' |
  // 'take_wall' | 'release_wall' | 'move_to_board' | 'switch_board' | 'noop', what the tap did ('disconnect' is a
  // tap on Disconnect board, state 'lit', called You have the board before
  // #7113; QA builds before Marco's phone test sent 'open_sheet' there instead;
  // 'stop_driving' (#7113) is a tap on You are driving the wall, state 'lit':
  // driving stops and the link stays; 'stop_window' (2.7) is the same tap during
  // Put on board's timed drive, state 'lit', which QA builds labelled Each pick
  // lights: the drive stops and the link stays). `control`: 'button' (the wall
  // button, full width or in a workout's top row) | 'bulb' (the first row's
  // bulb, back for the busy-wall question or chosen in View options) |
  // 'mini_bar' (the MiniPlayer's bulb standing in for a tablet or open-Duo player's;
  // from 2026-11-03 also a phone's bar bulb or last-pick bulb, but only for a
  // tap that stopped a drive, state 'lit', 'stop_driving' or 'stop_window': the
  // phone bar's other taps log Board Connect Tapped or nothing) | 'toolbar' (the
  // Climbs and Discover toolbar's bulb, glass or the rail's native item) |
  // 'app_bar' (the Android app bar's bulb) | 'header_pill' (the Climbs header's
  // You have the board pill) | 'create_climb' (the create-climb editor's bulb):
  // from 2026-11-03 every bulb stops a drive on a tap, and these four log only
  // that stop, with the same state and actions as a phone's bar bulb. From then
  // 'bulb' logs 'stop_driving' / 'stop_window' too (before, its tap during a
  // drive logged 'disconnect').
  // QA builds before the one-model refactor sent 'wall_control' for the
  // button. A tap while the busy-wall question is up is a 'noop'. Roughly 15-25k per 28 days.
  // From 2.7 it carries `previewReason` too, as Wall Control Shown does: only
  // while the climb on screen is a preview.
  WallControlTapped: 'Wall Control Tapped',
  // Mobile-only (#7113): a swipe left on the player's wall button, once per
  // gesture that got going (a drag past 10 pt; a tap never fires it). Props: {
  // state: the board control's state when the swipe began (as Wall Control
  // Tapped), outcome: 'drive' (let go past the commit point, 55% of the width
  // or a fling, and driving the wall started) | 'cancelled' (let go short of
  // it) | 'refused' (let go past it, but nothing could start: presence says
  // another account holds the board), control: 'button' (full width or in a
  // workout's top row) }. Behind the `wall-swipe-to-drive` flag. Whether the
  // drive then went live is Drive Mode Ended's `reason` (`connect_failed`).
  WallControlSwiped: 'Wall Control Swiped',
  // Mobile-only: a climber tapped a link to boardsesh.com/support. Only US
  // iPhones and the Expo browser app can see one (see
  // packages/mobile/src/lib/donation-links.ts), so this counts the in-app half
  // of the donation funnel. Props: { surface, cadence? }.
  // `surface`: 'acknowledgements' | 'account' | 'home-card'.
  // `cadence`: 'monthly' | 'once', sent only by the Home card, which offers both.
  SupportLinkTapped: 'Support Link Tapped',
  // Mobile-only (#5654): the /boards Bluetooth quickstart scan ended. Before this
  // the quickstart scanned without any event, so a climber who found their board
  // through it never counted as having scanned. Fires once per scan that started
  // the radio. Props: { outcome, found_count, serialless_count, moonboard_count,
  // trigger }.
  // `outcome`: 'completed' (the 15 s window ran out), 'stopped' (the sheet
  // closed, the picker left the screen or went to the background, or a board was
  // picked first), 'error' (the scan errored), 'preempted' (2026-11, picker
  // scans only: another Bluetooth scan, such as the rest timer's connect, took
  // the radio).
  // `found_count` is the number of distinct board serials heard, before GraphQL
  // resolves them to boards. It stays serials-only so its series doesn't break.
  // `serialless_count` (2026-10) counts boards heard with no serial, one per BLE
  // device: MoonBoards and Kilter-built boxes advertising a bare `Kilter Board`.
  // `moonboard_count` is the MoonBoard part of it. Both count devices heard, so
  // a controller rotating its private address mid-scan can count twice. A scan
  // that heard nothing has all three at zero; older events have no
  // `serialless_count`.
  // `trigger` (2026-11) says who started the scan: 'picker_auto' (the board
  // picker's In range slot scanning by itself on open) or 'picker_tap' (that
  // slot's Continue, Scan and Scan again). 'sheet' was the Bluetooth quickstart
  // sheet, until the picker layout OTA retired it; older events have no
  // `trigger` and are all the sheet's. The picker scans on most opens, so
  // filter on `trigger` to keep the sheet's series apart.
  BoardQuickstartScanFinished: 'Board Quickstart Scan Finished',
  // Fired once per device-picker session (on close) with tallies of how each
  // listed device's board preview resolved: saved board, recorded serial
  // config, current-board fallback, or no preview at all. Measures how often
  // the serial→board resolution actually pays off in the picker UI.
  // Also carries `androidLocationPermissionGranted` (null off Android): on
  // Android 12+ binaries without the `neverForLocation` manifest flag, a
  // devicesTotal=0 session with location denied is the OS suppressing results,
  // not an absent board. Analyse it by USERS, not events — see
  // posthog-empty-picker-oracle-is-weak.
  // 2.7 release watch (built by `blePickerSessionProps`, ble-picker-events.ts):
  // `targetFiltered` and `searchedAnyBoard` (legacy, now false), `listedCount`
  // (boards the list showed at close), `targetNotListedSeen` ("your board isn't
  // in the list" showed), `tipsSeen` (the troubleshooting tips showed; from
  // 2026-11 they show 5 s into the scan, and for a known board while nothing
  // listed may be the climber's, so the rate is not comparable with earlier
  // events), `secondsOpen` (list shown to close), `phoneNeverConnected` (null while the
  // phone's history isn't loaded) and `entrySurface` (the last Board Connect
  // Tapped surface within 2 minutes before the list, or null). Older events have
  // none of them.
  // `targetMatchedDevices` / `targetUnknownDevices` / `targetOtherDevices`
  // (2026-11): for a picker opened for a known gym or saved board, how many
  // devices resolved to it, could not be identified (no serial, or an
  // unrecorded one), and were positively another board (hidden until "Search
  // for any board"). All three are null when the picker had no board identity;
  // older events have none of them.
  // `tipsShownAtMs` (2026-11): milliseconds from the list showing to the tips
  // first showing, null when they never did. The tips now come in 5 s into the
  // scan instead of at its end. `browsedForNow` (2026-11): the climber closed the
  // picker with "Browse for now". Older events have neither.
  BlePickerDevicesResolved: 'BLE Picker Devices Resolved',
  // Consent-driven scan recon: fired once per discovered board when a user
  // submits a bug report with the "Bluetooth trouble" toggle on. Carries the raw
  // advertisement payload (manufacturerData/serviceData hex, service UUIDs, name)
  // so we can find where newer bare-name boxes stash their serial / LED
  // generation. Batched by reconCorrelationId. Not fired on normal connects.
  // Also carries the versioned bounded evidence used by normal scan/lifecycle
  // events; the existing opt-in cohort and per-board emission count are retained.
  BleAdvertisementRecon: 'BLE Advertisement Recon',
  ClimbSentToBoardSuccess: 'Climb Sent to Board Success',
  ClimbSentToBoardFailure: 'Climb Sent to Board Failure',
  // A climb reached the BLE send path but NO packet was written to the wall.
  // Distinct from Failure (a write was attempted and errored): here nothing is
  // sent, so the wall is never dark-fired. `skipReason`:
  //  - 'unresolved_climb' — the current climb has no frames yet (a partially-
  //    synced peer broadcast, or a FullSync / snapshot restore that landed before
  //    the climb hydrated). Empty frames is the board's "clear all LEDs" command,
  //    so the auto-sender holds the write until resolution patches the frames in.
  //    Fired once per queue-item uuid. Extra props: hasName, hasBoardType,
  //    hasLayout, inSession.
  //  - 'no_adapter' / 'no_board_config' — sendFramesToBoard was called while the
  //    adapter or active board config was missing (a connected-but-not-ready
  //    window); the send bailed before touching the transport.
  //  - 'adapter_lost' — the queued send reached the transport after the adapter
  //    was torn down (reconnect/disconnect) WITHOUT the abort signal firing.
  //    Routine aborted sends stay silent; this is the surprising "dropped mid-
  //    queue" variant.
  // Props: board config (boardName/layoutId/sizeId when known), climbUuid,
  // sendSource (when known), skipReason.
  ClimbSentToBoardSkipped: 'Climb Sent to Board Skipped',
  // Stage timings for a crewmate's climb reaching the wall through this phone
  // (#7014). Fired by the mobile BLE auto-sender after a successful write whose
  // climb arrived as a server `CurrentClimbChanged` / `FullSync` that changed
  // the current climb; never for this phone's own moves. Companion to
  // `Climb Sent to Board Success` (same `climbUuid` / `targetQueueItemUuid`),
  // kept separate because that event is tracked inside the BLE writer.
  // Props: relayToWriteStartMs (event receipt → write call, covers the React
  // render and the drain), writeDurationMs (write call → resolve, includes any
  // wait behind an earlier write in the chain), appState ('active' |
  // 'background' | 'inactive' at write start), eventType, correlationId,
  // climbUuid, targetQueueItemUuid, climbBoardType. Instrumentation, not a KPI.
  ClimbRelayWriteTimed: 'Climb Relay Write Timed',
  // Fired on a successful USER-INITIATED clear-all write (sendSource 'clear';
  // both Aurora and MoonBoard, the latter via its `l##` empty frame — #3420).
  // Internal clears (spill skip, auto-sent empty frames) are untagged and do
  // not fire this. Props: mobile sends its full board analytics set (boardName,
  // layoutId, sizeId, mirrored, boardId?, connectedViaMismatchOverride,
  // sendSource); web sends boardName, layoutId, sizeId.
  BoardLightsCleared: 'Board Lights Cleared',
  // A queued climb set for a DIFFERENT board/layout than the connected board was
  // skipped instead of dark-firing the wall. Props: skippedClimbUuid,
  // skippedCount, advancedToClimbUuid (null when no compatible climb remained),
  // clearedBoard (true when the wall was cleared rather than advanced — a party
  // session, or no compatible climb left), active board config, and the skipped
  // climb's board config.
  BleQueueClimbSkipped: 'BLE Queue Climb Skipped',
  // Queued climbs the ACTIVE board can't draw were passed over — typically the
  // tail of the queue the climber left behind when they switched boards (issue
  // #5099). Independent of Bluetooth: this fires whether or not a wall is
  // connected, because the on-screen render is blank either way.
  //
  // `trigger` says which half fired it. 'swipe' is a forward navigation that
  // walked past them; 'queue_dead_end' is the state notice for when NOTHING
  // remaining is drawable — there the Next control is disabled, so no swipe can
  // report it and the app tells the climber unprompted. Props: skippedCount,
  // skippedClimbUuid + its board config (the first climb passed over),
  // advancedToClimbUuid (null when nothing compatible remained),
  // advancedToSuggestion (the swipe landed on the continuation feed rather than
  // a queued climb), trigger, active board config, and inSession.
  QueueClimbSkippedOnBoardSwitch: 'Queue Climb Skipped on Board Switch',
  // The "this controller belongs to another board setup" dialog was shown when a
  // scanned serial resolved to a different board config than the active one, and
  // how the user resolved it. Resolved `action`: 'cancel' | 'connect_anyway' |
  // 'switch_setup' | 'switch_failed'.
  BleBoardConfigMismatchShown: 'BLE Board Config Mismatch Shown',
  BleBoardConfigMismatchResolved: 'BLE Board Config Mismatch Resolved',
  // The implicit "re-light the wall from the persisted queue" write was refused
  // because nobody in this process asked for the connection, or the request that
  // produced it was too old to still mean anything (#4499). Two surfaces report:
  //  - 'native_connect' — the iOS connect gate's verdict, read off
  //    getConnectedDevice when JS adopts the link. Carries connectOrigin
  //    ('userConnect' | 'liveActivityIntent' | 'writeStallRecovery' | 'restored').
  //  - 'js_auto_send' — the auto-sender's first drain after adopting a link while
  //    the app was off screen and native had not authorised a re-light.
  // This is the field signal for tuning the native gate's freshness bound: the
  // ble_relight_suppressed Sentry tag only ever rides a captured error, so it
  // covers the sessions that also crashed rather than the ones that fired.
  // Props: surface, boardName, layoutId, sizeId, plus connectOrigin on
  // 'native_connect' and climbUuid (the climb that was not written) on
  // 'js_auto_send'.
  BleImplicitRelightSuppressed: 'BLE Implicit Relight Suppressed',
  // Search
  // Fired once per resolved search/filter result set, keyed on the search text +
  // filter signature (not per keystroke, not per page). Carries hasQuery,
  // queryLengthBucket, activeFilterCount and the result count, so search coverage
  // and zero-result rate stay measurable without a per-tap companion event.
  // Mobile also sends `gradeFormat` ('v-grade' | 'font' | 'both'), the format
  // the climber reads grades in: under V grades the grade row groups grades
  // that read the same, so a "V0" pick is minGrade 10, maxGrade 12 there.
  ClimbSearchPerformed: 'Climb Search Performed',
  // Mobile-only: the climber changed the grade filter on the climbs list's
  // grade row. Not fired from the filter sheets, which edit a draft until
  // Apply. Props: fromMin, fromMax, toMin, toMax (difficulty ids; 0 = unset, the
  // sentinel Climb Search Performed uses), gesture ('tap' | 'hold' | 'clear': a
  // tap on a grade, a touch and hold, the Any chip) and msSincePrevious (ms
  // since the previous change on this screen in this app session; left out on
  // the first one).
  // `withinRangeWindow` (boolean) is set only on a tap made while one OTHER
  // grade was selected, the one case the 3 s range window decides: true = the
  // tap landed inside the window and built a range, false = it landed after
  // and switched grade. A true followed within seconds by a tap back to a
  // single grade is a misfire; msSincePrevious on that tap is the real gap.
  // No free text, no identifiers.
  GradeFilterChanged: 'Grade Filter Changed',
  // Mobile-only: the Grade chip showed or hid the climbs list's grade row.
  // Props: shown (boolean, the state after the tap). The row is hidden until
  // the chip opens it, and the choice is kept across launches.
  GradeRowToggled: 'Grade Row Toggled',
  // Mobile-only: the climbs list's Filters sheet opened. The list has no search
  // field; the climb-name search is the sheet's first row, so this is also how
  // name search starts. Props: source ('tab_reselect' = a second tap on the
  // Climbs tab with the list showing | 'filters_chip' = the Filters chip or
  // button | 'empty_recovery' = the "Open filters" button on an empty search),
  // activeFilterCount and hasName (a name search was already set). Only fired
  // when the sheet actually opens.
  ClimbFiltersOpened: 'Climb Filters Opened',
  // Mobile-only: the climber closed that sheet (close button or swipe down).
  // Props: source (as on Climb Filters Opened), activeFilterCount and hasName,
  // both as left on close. Not fired when the app cancels the sheet itself
  // (switching board or account). No free text.
  ClimbFiltersClosed: 'Climb Filters Closed',
  SearchHoldFilterChanged: 'Search Hold Filter Changed',
  SearchHoldFilterCleared: 'Search Hold Filter Cleared',
  SearchZoneEnabled: 'Search Zone Enabled',
  SearchZoneUpdated: 'Search Zone Updated',
  SearchZoneCleared: 'Search Zone Cleared',
  SearchZoneModeChanged: 'Search Zone Mode Changed',
  // Beta videos
  BetaVideoLinkClicked: 'Beta Video Link Clicked',
  BetaVideoClimbClicked: 'Beta Video Climb Clicked',
  // "Share your beta" outbound flow: caption copied to clipboard, and Instagram
  // launched to post the reel. Web fires the matching raw-string names today, so
  // both platforms land in one funnel.
  BetaCaptionCopied: 'Beta Caption Copied',
  BetaInstagramOpened: 'Beta Instagram Opened',
  // The inbound half of that flow: a reel shared INTO the app got pinned to an
  // ascent from the share-beta picker. That screen shipped with no analytics at
  // all, so nothing could say whether the caption auto-match actually picks the
  // climb or whether people scroll for it — which is exactly the question that
  // had to be guessed at when #3357 asked how much the picker's board art is
  // worth. Props: { source: 'suggested' | 'other', boardType, viaSearch,
  // hasCaption }. `hasCaption` is a boolean on purpose — the caption is the
  // user's post content and never leaves the device.
  BetaAttached: 'Beta Attached',
  // Onboarding tour (first-run walkthrough). Web fires the same names from its
  // step-based guided tour; the mobile welcome carousel reuses them so both
  // platforms land in one PostHog funnel.
  OnboardingTourStarted: 'Onboarding Tour Started',
  OnboardingTourStepViewed: 'Onboarding Tour Step Viewed',
  OnboardingTourStepAdvanced: 'Onboarding Tour Step Advanced',
  OnboardingTourCompleted: 'Onboarding Tour Completed',
  OnboardingTourSkipped: 'Onboarding Tour Skipped',
  // Mobile-only: the first-run prompt was dismissed without choosing a button
  // (Android hardware-back / programmatic nav-away). Distinct from Skipped (the
  // intentional "look around" tap) so every Started resolves to exactly one
  // outcome — Completed, Skipped, or Dismissed — instead of silently vanishing.
  OnboardingTourDismissed: 'Onboarding Tour Dismissed',
  // Activation: the user bound a board straight from the first-run handoff — the
  // real activation metric (board history turns on here), distinct from tapping
  // through the framing screen. Props: { boardType, source: 'onboarding' }.
  OnboardingBoardActivated: 'Onboarding Board Activated',
  // Mobile-only: what the launch-time first-run gate decided, and why (#5654).
  // It exists because the gate went silent for 10 weeks with nothing to show
  // for it. From 2.2.0 its `ready` input was frozen at false behind the database
  // provider, and "never decided" looked exactly like "decided not to".
  //
  // One event per decision, plus `outcome: 'stalled'` from a 15 s watchdog that
  // counts foreground time only and fires when the gate has not decided at all.
  // The watchdog is the part that matters: it does not depend on the inputs
  // that froze, so a repeat of that bug shows up as a `stalled` spike in a day.
  //
  // Props: { outcome: 'presented' | 'would_present' | 'skipped' | 'stalled',
  // reason: 'new_account' | 'no_board' | 'has_board' | 'deep_link_segment' |
  // 'launched_by_url' | 'launched_by_notification' | 'replayed_board_link' |
  // 'segment_after_reads' |
  // 'not_ready' | 'board_unresolved' | 'reads_pending', step: 'first_board' |
  // 'intro' | 'board' | null, had_board and seen_flag (boolean, or null when not read
  // yet), account_age_hours (whole hours since the account was created; the
  // gate waits up to 5 s for the profile, so null means that read failed or ran
  // out of time), ota_is_embedded, trigger: 'cold_start' | 'remount' |
  // 'account_switch', top_segment, ms_since_mount (from the mount, or from the
  // switch on an `account_switch` decision), after_stall (true on a decision
  // that landed after this mount already reported `stalled`, so one mount can
  // send two events), picker_verdict: 'presented' | 'profile_unavailable' |
  // 'not_new_account' | 'kill_switch' | 'offline' | 'shown_twice' |
  // 'storage_error' | null (set on every decision for a climber with no
  // board), picker_times_shown (how many times the picker had already opened
  // for this account on this device, or null when not read) }.
  //
  // Native builds only. The Expo browser build sends nothing: its launch URL is
  // always the page itself, so every launch would read as `launched_by_url`.
  // The same goes for `Board Look Step Evaluated` below.
  //
  // `presented` (reason `new_account`, step `first_board`) is the one outcome
  // that opens something: the board picker in first-board mode, for an account
  // at most 7 days old with no board, at most twice per account. Everyone else
  // without a board gets the log-only `would_present`, and `picker_verdict`
  // says why the picker stayed shut. A returning climber's steady state (a
  // board bound, seen flag not known to be false) is NOT sent, and neither is a
  // signed-out launch on the login screen, so the decisions are newcomers,
  // climbers without a board and anomalies. Stalls are sent for everyone, so
  // read a stall rate against launches (`OTA Update Status`), not against this
  // event's own count.
  OnboardingGateEvaluated: 'Onboarding Gate Evaluated',
  // Mobile-only: the board picker in first-board mode, the one the launch gate
  // opens for a new account with no board (#5654), and that `Onboarding Gate
  // Evaluated` logs as `presented`. It also fires `Board Picker Opened` with
  // source 'onboarding' like any picker. These two answer what the newcomer did
  // with it. The same "Where do you climb?" block also shows when a climber
  // with no boards taps "Find my board" on Climbs; both events carry `entry`
  // ('launch_gate' | 'no_board') to tell the two apart. Read the launch gate's
  // skip rate on `entry = 'launch_gate'` only.
  //
  // FirstBoardPathChosen: a tap on one of its choices. Props: { path: 'gym' |
  // 'own' | 'scan' | 'gym_map' | 'spray_wall', entry }. 'gym_map' is "Find your
  // gym on the map", offered under At a gym. 'spray_wall' is "My Spraywall",
  // offered on both entries since 2026-11 (before that, 'no_board' only).
  // 'scan' was the "Scan for the board in front of me" link until 2026-11; it
  // now means a tap in the In range slot above the choices (Continue, Scan, a
  // board, or a way forward for a board it can't name). A climber can try
  // several; each tap fires.
  //
  // FirstBoardPickerSkipped: the picker closed with no board bound, which is
  // the skip rate the launch reads against. Props: { method: 'close_button' |
  // 'dismissed' ('close_button' is the header X, "Not now" from the launch
  // gate and Close from Climbs; 'dismissed' is a swipe down or Android back),
  // secondsOpen, lastPath (the last choice tapped, or null), entry,
  // nearbyResultCount (from 2026-11: boards "At a gym" had found when the picker
  // closed, null when it had not searched or answered) }. A bind
  // from ANY path the picker leads to (the list, the builder, the gym map, the
  // Bluetooth scan) counts as not skipped.
  FirstBoardPathChosen: 'First Board Path Chosen',
  FirstBoardPickerSkipped: 'First Board Picker Skipped',
  // Mobile-only: the connect-step test (#5654, PR 7). The treatment puts a
  // "Light climbs on {{board}}" card at the top of Climbs and turns the play
  // view's bare bulb into a labelled "Light it on the board" pill; control
  // keeps today's UI. Both arms get a one-time "Connected to {{board}}"
  // confirmation after this phone's first successful connect.
  //
  // FirstRunExposed: the account joined the test. Fired ONCE per account per
  // phone, in both arms, at the launch gate's post-login decision and before
  // either arm shows anything different. Eligible: the native app (not the
  // Expo browser build) on a production build (not dev, an EAS preview or a
  // pr-* OTA preview) whose installed binary is 2.7.0 or later, signed in,
  // account at most 7 days old, `first-connect-cta-kill` off, and a phone that
  // has never connected to a board (nor remembers one). Props: {
  // arm_connect_step: 'treatment' | 'control', arm_forced (true when the QA
  // override in More → Feature Flags chose the arm; leave these out of the
  // analysis), assignment_salt, user_id, account_age_hours, ota_is_embedded,
  // native_version (the installed binary's version), ui_variant: 'liquidGlass'
  // | 'material' | null, had_board }. The arm is
  // murmurHash3_32(user_id + ':' + assignment_salt) % 2, 1 = treatment, so it
  // can be recomputed in HogQL. `arm_connect_step` is also a super property
  // from exposure on.
  //
  // FirstRunCardAction: a tap on the treatment's Climbs card. Props: { action:
  // 'connect' | 'no_lights' | 'dismiss' | 'retry' }. 'dismiss' is the X ("Not
  // now"), which hides the card for that launch only; the card shows on at most
  // two launches. 'retry' is "Try again" after a connect that failed or was
  // cancelled.
  //
  // BoardLightsDeclined: an enrolled climber (either arm) said the wall has no
  // lights. It measures how many newcomers had no LED board to connect to, which
  // bounds what any connect step can win. Props: { surface: 'climbs_card' |
  // 'device_picker' }. 'device_picker' is the tap on the Bluetooth picker's own
  // "This wall has no lights", on a phone that has never connected. Never
  // writes the board's `hasLeds`.
  FirstRunExposed: 'First Run Exposed',
  FirstRunCardAction: 'First Run Card Action',
  BoardLightsDeclined: 'Board Lights Declined',
  // Mobile-only (#6002). `Favorite Toggle` gained `connected` (this phone's
  // Bluetooth link at the tap) on both live mobile sites (`mobile_play_drawer`,
  // `mobile_climb_actions`); always filter it on `action = 'added'`.
  //
  // SmartPlaylistOpened: a smart-playlist detail screen mounted for a known
  // type. `$screen` keeps `/discover/smart/[type]` verbatim, so this is the
  // only event that names the list. Props: { type: the SmartPlaylistType
  // ('LIKED_CLIMBS', 'FIVE_STARS', ...), source: 'discover' | 'home' | 'other'
  // ('home' = Home's Playlists card, #6289; 'other' = a deep link or a caller
  // that passed no source; 'climbs_menu' = the Climbs list's ⋯ "My drafts") }.
  // Once per mount.
  SmartPlaylistOpened: 'Smart Playlist Opened',
  // ClimbDraftOpened: a climber tapped one of their drafts to keep editing it,
  // and the creator is opening on the draft's board. Climbers kept losing
  // their drafts (Discord, Dec 2026), so this counts how often one is picked
  // back up and from where. Props: { source: 'my_climbs' | 'climbs_menu' |
  // 'creator_my_climbs' (My climbs › Drafts from Discover or a link; that list
  // from the Climbs list's ⋯ "My drafts"; the creator's "My climbs" shelf),
  // boardType, draftAgeDays (whole days since the draft's last edit, null if
  // unknown), crossBoard (true when the draft is on a different board type or
  // layout than the active board) }.
  ClimbDraftOpened: 'Climb Draft Opened',
  // Mobile-only: Climbs with no board bound. Until now that state fired nothing,
  // so nobody could say how many climbers saw "Pick your board" and left.
  //
  // ClimbsNoBoardStateViewed: what that state showed, for everyone, with
  // `no-board-preview-kill` on or off. Fired only while Climbs is the focused
  // screen: the state also mounts underneath the launch gate's first-board
  // picker, and a climber who binds from there never saw it. It waits for the
  // board list, the flags and the profile to settle (or for the phone to read
  // as offline), and for a preview it waits for the first page of climbs, so
  // `variant` is what the climber actually got. A climber who leaves before
  // that fires nothing. Once per variant per mount: usually one event, two
  // (placard, then preview) when a placard shown for a passing reason
  // (`offline`, `boards_unknown`, `no_config`, `search_error`) gives way to the
  // preview once the read works. Count preview exposures by `variant =
  // 'preview'`, not by the first event. Props:
  // { variant: 'placard' | 'preview', owned_board_count (null when the list
  // could not be read), account_age_hours (null when the profile could not),
  // preview_board_type (the board type listed first, null on a placard),
  // fallback_reason: null on a preview, else 'kill_switch' | 'signed_out' |
  // 'offline' | 'boards_unknown' | 'has_boards' (their active board was only
  // cleared) | 'no_config' (no previewable setup) | 'search_error' |
  // 'no_climbs' }. The preview is for `owned_board_count = 0` only, so read the
  // bind rate on that slice.
  //
  // NoBoardPreviewClimbTapped: a tap on a climb in the read-only preview. It
  // opens the board picker, not the climb. Props: { board_type, row_index
  // (0-based place among the climbs shown; 0 is the lit board at the top, rows
  // start at 1 under it) }. The demand signal for a guest play view (#5654).
  ClimbsNoBoardStateViewed: 'Climbs No Board State Viewed',
  NoBoardPreviewClimbTapped: 'No Board Preview Climb Tapped',
  BetaVideoAdded: 'Beta Video Added',
  // Board ENTITY creation — adding a wall to your boards (distinct from the
  // board-presence events below, which are about being on one). Added with
  // #4166: this flow had zero telemetry, so a bug that created no rows at all
  // for weeks was invisible in both PostHog and error tracking.
  // Props: { boardType, layoutId, sizeId, setCount, angle, isOwned, isPublic,
  //          hasLocationName, hasCoords, hasGym, gymUuid, source,
  //          allowedDuplicate, preset, presetKept }.
  // `preset` and `presetKept` are mobile builder only (#5654). `preset` is true
  // when "My own board" opened the builder, asking for the board type's most
  // used setup to be preselected. `presetKept` is true when the saved layout,
  // size and sets are exactly that preselection, so nobody changed a chip below
  // the board type: the watch on boards saved with a preselected setup nobody
  // checked. A type the popular list does not carry (every MoonBoard today)
  // gets no preselection, so its `presetKept` is always false.
  // `gymUuid` is the gym being ATTACHED, and is deliberately NOT the same thing
  // as the `gym_uuid` super property (mobile, packages/mobile/src/lib/analytics-gym.ts)
  // — that one carries the ACTIVE board's gym, and a board being created has not
  // become active yet. Read them together to see a climber adding a second wall
  // at a venue they already use.
  //
  // Spray walls add `resumed` (SW-09) and are the only board type that sets it.
  // A wall can be built across two sittings, and a resumed run rejoins the flow
  // past its meta step, so `hasLocationName` and `hasCoords` are ABSENT on those
  // events rather than defaulted to false — the wall's board payload does not
  // select the location fields, so the flow genuinely cannot answer. Split on
  // `resumed` before reading either one, or the denominator silently drops the
  // resumed population instead of being wrong about it. Every other property is
  // read off the `user_boards` row and is correct on both paths.
  //
  // Spray walls also carry `isReset`: true when the wall is the replacement a
  // reset built (`Spray Wall Reset Started`). Its publish archives the wall it
  // replaced, so it is not a new wall for anyone; leave it out of activation
  // and board-creation counts.
  // `isPublic` is absent on a reset's replacement: the clone is private until
  // its publish gives it the old wall's audience, which the client cannot see.
  //
  // From 2026-11 (#8151) the mobile builder adds `kind` (home | gym | null: the
  // flow the builder was opened from, null when it was opened bare or the
  // create-board-gym-first flag is off), `candidateCount` (existing walls the
  // climber was shown on the builder's "already has" sheet, against their
  // setup, and said were different; 0 when none) and
  // `confirmedDistinct` (the create went out as CONFIRMED_SEPARATE).
  // With the add-board-wizard flag the mobile builder also sends `wizardPath`
  // (gym | home, null when not opened from the wizard) and `wizardEntry` (as
  // on Add Board Wizard Step Viewed, null when not opened from the wizard), so
  // builder completion splits by entry with the flag on or off.
  BoardCreated: 'Board Created',
  // Props: { boardType, source, error_reason: 'duplicate_config' | 'rate_limited'
  //          | 'auth' | 'board_limit' | 'exception' }. 'board_limit' is the
  //          per-account board cap: a refusal no retry can clear, so it is worth
  //          keeping out of the 'exception' bucket.
  // From 2026-11 (#8151) the mobile builder also sends 'unknown_config': the
  // setup isn't in the catalogue, found by the app's own check of the bundled
  // catalogue before Save goes out, or by the server's UNKNOWN_BOARD_CONFIG.
  BoardCreateFailed: 'Board Create Failed',
  // The user already owned this board, so nothing was created and we activated
  // the existing one instead. Props: { boardType, source, preset, presetKept }
  // (the last two mobile builder only, as on Board Created).
  BoardCreateReusedExisting: 'Board Create Reused Existing',
  // The duplicate choice prompt was shown. The watchdog for #4166 is that
  // Prompted >= ReusedExisting + Created{allowedDuplicate}: if prompts stop
  // converting, creation is silently dead-ending again.
  // Props: { boardType, source, hasLocation }. `source` names the surface AND the
  // flow: 'popular_seed' (a Popular setups card, retired 2026-11) / 'scratch' /
  // 'web_drawer' are creates; 'mobile_edit' / 'web_edit_drawer' /
  // 'web_report_review' (Manage gym's Use this setup) are edits, where the
  // choice is save-anyway vs keep-editing
  // (there is no existing board to switch to), so they never convert to
  // ReusedExisting — split on `source` before reading that ratio.
  BoardDuplicatePrompted: 'Board Duplicate Prompted',
  // Mobile-only (#5654): the board builder closed without a board. Of the
  // newcomers who reached Climbs and never opened a climb, 41% opened it and
  // 10% created a board, and nothing said where the rest stopped. Fired on the
  // create screen's unmount unless a board was created, reused or followed on
  // the way out.
  // Props: { boardType, hadLayout, hadSize (what was selected when they left),
  //          source: 'scratch' ('popular_seed' until the Popular setups
  //          cards went in 2026-11; as on Board Created),
  //          preset (opened from "My own board", which preselects the board
  //          type's most used setup when the popular list carries the type, so
  //          hadLayout/hadSize usually start true: split on it and boardType),
  //          openedFrom: 'onboarding' | 'no_board' | 'board_picker' (the
  //          picker path that opened it), submitAttempted (Save was tapped at
  //          least once, so a server refusal or a duplicate prompt came first),
  //          secondsOpen }.
  // From 2026-11 (#8151) it also carries `kind` (home | gym | null, as on Board
  // Created) and `step`: form (the builder), or, with the
  // create-board-gym-first flag, choice ("Where's this board?") or find (the
  // gym search and wall list). The gym-first screens send only kind, step,
  // openedFrom and secondsOpen. One event per flow: the step the climber left
  // from reports it and the screens under it stay quiet.
  // With the add-board-wizard flag the wizard's screens report as step choice
  // (Where's the board?), find (Which gym? and Boards at {gym}) or board
  // (Which board?), and the builder adds wizardPath and wizardEntry as on Board
  // Created.
  BoardBuilderAbandoned: 'Board Builder Abandoned',
  // Spray walls — the add-a-wall funnel (epic #5346, SW-09). Four steps, each
  // fired once per wall, so the drop-off between them is readable without a
  // per-gesture event: picking the photo, the upload landing, detection
  // settling, and the holds being saved. `Board Created` with
  // `boardType: 'spray'` closes the funnel and is the SAME event every other
  // board type fires — a wall is a board, and a spray-only variant would hide
  // walls from every board-creation number we already watch.
  //
  // Nothing here carries the photo, its URI or the wall's name: a wall photo is
  // the inside of somebody's home.
  // Props: { source: 'library' | 'camera' }.
  SprayWallPhotoPicked: 'Spray Wall Photo Picked',
  // Props: { outcome: 'ok' | 'failed', durationMs, determinate, attempt }.
  // `determinate` says whether the upload could report bytes or fell back to an
  // indeterminate bar — the two feel different to a climber on a slow link, and
  // only one of them is fixable.
  SprayWallUploadFinished: 'Spray Wall Upload Finished',
  // Props: { outcome: 'ok' | 'unavailable' | 'failed', candidateCount, durationMs }.
  // `unavailable` is the no-model branch (no inference runtime in this binary,
  // or the weights would not download) and it is a SUCCESS for the flow: it
  // lands in the editor in manual mode. Read it against `ok` to see what
  // fraction of the fleet is placing every hold by hand.
  SprayWallDetectionFinished: 'Spray Wall Detection Finished',
  // Props: { holdCount, hadCandidates }. What the review step actually saved —
  // the number the detector, and later the retrain flywheel (SW-20), is judged on.
  SprayHoldsReviewed: 'Spray Holds Reviewed',
  // Props: { stage: 'visibility' | 'fetch_board' | 'bind' | 'navigate', elapsedMs }.
  // The wall published but the bind that follows did not finish: a stage ran
  // past its 30 s deadline, or (`navigate`) the dismiss was dispatched and the
  // wizard was still on screen afterwards. Not part of the funnel — a climber
  // who sees it can still finish — but the count of walls that published and
  // then sat on "Setting your wall up…", by where they sat.
  SprayWallBindStalled: 'Spray Wall Bind Stalled',
  // Spray walls — a reset (docs/product/spray-walls.md, "Archive and reset"). A reset
  // clones the wall's settings into a new wall the owner photographs and marks
  // in the add-a-wall wizard; its first publish archives the old wall.
  //
  // Props: { source: 'board_sheet' | 'board_edit' } (where the owner
  // confirmed "Reset this wall?"). Fired once per confirm tap, from the board
  // sheet or the edit screen's photo reset, never from the wizard: reopening an
  // unfinished reset or starting it over fires nothing. The replacement's publish is the ordinary
  // `Board Created` with `isReset: true`, so the ratio between the two is
  // confirms per completed reset.
  SprayWallResetStarted: 'Spray Wall Reset Started',
  // Props: { holdCount, publishedClimbCount, usageKnown }. The owner confirmed
  // "Remove a hold that climbs use?" in the hold editor: the save removes or
  // moves holds that published climbs use, and those climbs will be marked as
  // missing a hold. `holdCount` is how many holds the confirm was about,
  // `publishedClimbCount` how many published climbs use them (0 when the usage
  // read failed and `usageKnown` is false). Fires on "Remove anyway", never on
  // "Keep holds".
  SprayWallHoldsRemovedInUse: 'Spray Wall Holds Removed In Use',
  // Props: { lostHoldCount, source: 'play_drawer' }. A climber took the Remix
  // on the play drawer's "This climb lost a hold" banner: the one number that
  // says whether a climb that lost a hold is a dead end or a starting point.
  // Fires on the tap, not on the save.
  ClimbRemixedFromBroken: 'Climb Remixed From Broken',
  // A printed board QR was scanned and its landing loaded (#4415). The code
  // encodes `/b/{slug}?src=qr&medium=<poster|kiosk|board>`; the landing reads
  // the pair, fires this once, and drops it from the address bar. Props:
  // { medium: 'kiosk' | 'board', surface: 'web' | 'app', boardType }
  // (`boardType` from `boardTypeProperty`). Built by `boardQrScanned`
  // (board-qr-events.ts). Nothing names the board: no slug, no name, no uuid,
  // no gym, because a Spraywall's slug is derived from its name. Only www fires
  // it today (`surface: 'web'`, the `/b/{slug}/{angle}/list` page); `app` is
  // the value for the app's own landing, which is not built yet. The gym
  // poster's scan is the separate `Gym QR Scanned` on `/gym/{slug}`.
  BoardQrScanned: 'Board QR Scanned',
  // A climb page's QR code was scanned and the climb page loaded on the phone.
  // The code sits beside "Open in your browser" on a laptop and encodes the
  // climb page itself with `?src=qr&medium=desktop`; the landing reads the
  // pair, fires this once, and drops it from the address bar. Props:
  // { medium: 'desktop', surface: 'web' | 'app', boardType } (`boardType` from
  // `boardTypeProperty`). Built by `climbQrScanned` (climb-qr-events.ts).
  // Nothing names the climb. Only www fires it today (`surface: 'web'`): a
  // phone with the app opens climb links in the app, so this counts phones
  // without it.
  ClimbQrScanned: 'Climb QR Scanned',
  // A board list's QR code was scanned and the list loaded on the phone. The
  // same desktop code as a climb page's, beside "Open in your browser" on a
  // board's climb list (`/…/{angle}/list?src=qr&medium=desktop`). Props and
  // parser are the climb event's: { medium: 'desktop', surface: 'web' | 'app',
  // boardType }. Built by `listQrScanned` (climb-qr-events.ts). A separate name
  // so `Climb QR Scanned` stays a count of climb pages. Only www fires it
  // (`surface: 'web'`).
  ListQrScanned: 'List QR Scanned',
  // A setter page's QR code was scanned and the page loaded on the phone. The
  // same desktop code, shown from md on `/setter/{name}` in place of the
  // phone's store buttons (`/setter/{name}?src=qr&medium=desktop`). Props and
  // parser are the climb event's: { medium: 'desktop', surface: 'web' | 'app',
  // boardType } (the board most of the page's climbs sit on). Built by
  // `setterQrScanned` (climb-qr-events.ts). Only www fires it.
  SetterQrScanned: 'Setter QR Scanned',
  // A public playlist's QR code was scanned and the playlist loaded on the
  // phone. The same desktop code, under the playlist's "Open in your browser"
  // from md (`/playlists/{uuid}?src=qr&medium=desktop`). Props and parser are
  // the climb event's, `boardType` the playlist's board. Built by
  // `playlistQrScanned` (climb-qr-events.ts). Only www fires it.
  PlaylistQrScanned: 'Playlist QR Scanned',
  // The home page's QR code was scanned and the home page loaded on the phone.
  // The same desktop code, shown in the hero from md in place of the phone's
  // store badge (`/?src=qr&medium=desktop`). Props and parser are the climb
  // event's; the home page has no board, so `boardType` is always null. Built
  // by `homeQrScanned` (climb-qr-events.ts). Only www fires it.
  HomeQrScanned: 'Home QR Scanned',
  // Board presence — "now on the wall" (board-level collaboration, keyed on the
  // shared board_id resolved from the BLE serial). `boardId` is attached as an
  // event PROPERTY at the call sites — never the raw serial. Keep these to user
  // intent and explicit history actions; per-climb send/receive echoes are too
  // noisy for PostHog's event budget.
  BoardSheetOpened: 'Board Sheet Opened',
  // The full board picker, once per presentation after the saved-board read.
  // source: onboarding | no_board (Climbs' "Pick your board" empty state,
  // #5654) | session | board_picker (other/unknown entry) | gym_finder (the
  // gym map opened on its own, from Home or My gyms; the map pushed from the
  // picker's "Find gym" reports no opening, the picker did) | add_wizard (the
  // add-a-board wizard's Whose board? reached from Manage boards or an old
  // link; reached from the picker it reports no opening, the picker did).
  // hadActiveBoard is null when storage could not be read, not false.
  // locationStatus (from 2026-11): idle | loading | granted | denied |
  // unavailable, as known at the opening. Until the location re-ask OTA it was
  // sent before the "already allowed?" read came back, so it always read idle;
  // since then the opening waits for that read (outside "Where do you climb?",
  // which reads nothing on open), so an allowed climber reads loading or
  // granted and everyone else idle. locationPermission (from the same OTA):
  // unknown | ask | blocked | granted, the read itself; unknown under "Where
  // do you climb?" or when the read failed. The gym finder's own opening
  // carries neither.
  // trigger (mobile, source no_board only): 'cta' = "Find my board",
  // 'preview_hero' = the big lit board at the top of the no-board preview,
  // 'preview_row' = a climb in the list under it; null for every other source
  // and for builds that predate it.
  BoardPickerOpened: 'Board Picker Opened',
  // Existing-board selection in that picker, only after a successful write.
  // sameBoard compares UUIDs; sameConfig compares board type/layout/size/sets.
  // source matches the opening that led here: a pick on the gym map pushed from
  // the picker carries the picker's source, a pick on a map opened on its own
  // carries gym_finder, and Whose board? does the same (add_wizard on its own). pickSource: your_boards | nearby | offline | bluetooth
  // (a board the picker's scan put at the top; the Bluetooth sheet before
  // 2026-11) | gym_walls (a wall At {gym} because of the board you're on; the
  // "Also at {gym}" rows before that) | gym_finder | friends (a board someone
  // the viewer follows owns, from 2026-11) | null (the list the board
  // was tapped in). section (from 2026-11): at_gym | hero | your_boards |
  // near_you | offline | map | friends_boards (the picker's Friends' boards) |
  // friend_step (the add-a-board wizard's Whose board?) | null (where it was drawn), with position, its
  // 0-based place there (null when it has none). nearbyResultCount (from
  // 2026-11): boards the Near you search had returned by the pick, 0 for
  // nothing within 20 km, null when it did not search, was still searching or
  // failed; absent on the gym finder. followed: the pick
  // added the board to Your boards (#5654); false when it was already theirs,
  // was someone else's private board, the viewer was signed out, or it came
  // from the on-device rows shown with no connection.
  // New-board creation/onboarding activation have their own existing events.
  BoardPickerSelectionCompleted: 'Board Picker Selection Completed',
  // Mobile only. The "See gyms near you" card asked for location. Props: {
  // surface: board_picker (the picker, where Near you would be) | gym_finder
  // (the gym map with no place to show yet), permission: ask (Allow shows the
  // system prompt) | blocked (Allow opens Settings) }. Once per card per
  // screen visit. Never shown while location is allowed, and never for 14
  // days after a "Not now" on any surface. Nothing on open ever shows the
  // system prompt; only the card's Allow does.
  LocationAskShown: 'Location Ask Shown',
  // Mobile only. The climber answered that card. Props: { surface (as above),
  // answer: allow (tapped Allow, the system prompt ran) | open_settings
  // (tapped Allow while blocked; sent when the app comes back to the
  // foreground, so a climber who never comes back sends nothing) | not_now
  // (snoozed every surface for 14 days), permission: unknown | ask | blocked
  // | granted, the permission after the answer (for allow, what the prompt
  // left, sent as it closes, before the fix; for open_settings, what Settings
  // left; for not_now, unchanged) }. The gym map's quiet "Use my location"
  // under its search line (shown after a Not now) sends neither event.
  LocationAskAnswered: 'Location Ask Answered',
  // Mobile only. A row picked from a board card's menu in the picker. Props:
  // { action: climb_here | pin | unpin | download | details | edit | unfollow
  // | delete, via: menu_button (the ⋯ beside the title) | long_press (a hold
  // on the card or row) | accessibility (a VoiceOver or TalkBack action),
  // section: your_boards | nearby | at_gym (from 2026-11: the climber's own and
  // followed walls in the At {gym} list) }. Fires when the row is picked, before any confirm,
  // so a delete counts even when the climber backs out of the dialog. A
  // climb_here pick still sends its own Board Picker Selection Completed.
  // Expected under 200 a week.
  BoardCardAction: 'Board Card Action',
  // Mobile only. A way to add a board picked in the board picker. Props:
  // { kind: board (the builder) | spraywall (the add-a-wall wizard) | gym_map
  // (the gym finder), surface: picker (the + in the picker's top bar) | manage
  // (the + on Manage boards) | empty_state (the buttons under "No boards yet")
  // | first_run ("Where do you climb?": My own board, My Spraywall, Find your
  // gym on the map) | gym_page (a gym page's "Set up a board", from 2026-11),
  // boardKind?: home | gym (from 2026-11, #8151, only with the
  // create-board-gym-first flag: which of the + menu's two board rows, or the
  // entry that already said; absent when the choice is still to come on
  // "Where's this board?" or the flag is off) }. Fires on the tap, before the
  // route opens; what the route makes has its own events (Board Created, the
  // spray funnel, Board Picker Selection Completed with gym_finder). Expected
  // about 1 per 10 picker opens.
  BoardPickerAddSelected: 'Board Picker Add Selected',
  // The gym-first create-board flow (#8151, flag create-board-gym-first). None
  // of these carry coordinates or anything typed. Funnel: Board Kind Chosen
  // (gym) -> Board Wall Search Started -> Board Wall Candidates Shown -> Board
  // Wall Candidate Used (followed an existing wall: no board created) or Board
  // Wall Not Listed Confirmed -> Board Created.
  //
  // Home or gym answered. Props: { kind: home | gym, surface: picker | manage
  // | where ("Where's this board?") | first_run | in_range | gym_page,
  // preAnswered (the entry already said which: first run's My own board, In
  // range's It's my own board, a gym page) }.
  // From the add-board-wizard flag (which replaced create-board-gym-first) the
  // wizard's step 1 sends it with surface where, and kind can also be spray (A
  // spray wall, handed off to the add-a-wall wizard) or friend (A friend's
  // board, from 2026-11: Whose board?, a board someone they follow owns). First run's inline At
  // home, In range's It's my own board and a gym page still send it with
  // preAnswered true.
  BoardKindChosen: 'Board Kind Chosen',
  // Mobile only, flag add-board-wizard. A screen of the add-a-board wizard
  // opened. Props: { step: where (Where's the board?) | gym (Which gym?, the
  // map) | gym_boards (Boards at {gym}) | new_gym (Add your gym, from 2026-11:
  // the gym isn't listed) | board (Which board?, the type tiles)
  // | setup (the builder) | spray (handed off to the add-a-wall wizard, whose
  // own Spray Wall events take over) | friend (Whose board?, from 2026-11: a
  // friend's board, step 2 of 2), path: gym | home | spray | friend (null on step
  // 1, before it is answered), entry: picker | manage (the + on either) |
  // empty_state | first_run | gym_page | in_range | link (an old
  // /boards/where, /boards/find-wall or bare /boards/create link redirected
  // in) }. Once per screen mount, so Back then forward counts twice. Funnel:
  // where -> gym -> gym_boards -> setup, where -> gym -> new_gym -> (board ->)
  // setup, or where -> board -> setup; then Board
  // Created, which carries the same entry and path.
  AddBoardWizardStepViewed: 'Add Board Wizard Step Viewed',
  // The climber began looking for their gym's wall. Props: { method: location
  // (a fix came back) | text (the first search typed; length only) | place (a
  // town picked from the search's suggestions) | gym_page (opened straight on
  // a gym's walls), boardType (the type chosen, or null), queryLength }. Once
  // per method per screen.
  BoardWallSearchStarted: 'Board Wall Search Started',
  // A gym's existing walls came back. Props: { boardType, exactCount,
  // nearMissCount (SETS_DIFFER + LAYOUT_OR_SIZE_DIFFERS), nearbyCount (walls on
  // public listings within 150 m), otherTypeCount (the gym's walls of other
  // types, collapsed under Other boards here), atGymCount (walls at the gym
  // with no draft to compare against: the find step has none), lookup: ok |
  // failed, trigger: find_step (the gym's wall list) | pre_submit (Save was
  // refused with BOARD_EXISTING_WALLS) }. Once per gym and type per screen.
  // From PR 3 of #8151, pre_submit also carries mismatchCount (walls on another
  // layout or size, from the follow-up lookup with the climber's setup; they
  // never block, so the refusal doesn't name them) and mismatchLookup: ok |
  // failed | none (no gym to look in). It fires once that lookup has settled.
  BoardWallCandidatesShown: 'Board Wall Candidates Shown',
  // The climber took an existing wall instead of adding one: followed (when it
  // wasn't theirs yet) and made active. Props: { match: exact | near_miss |
  // nearby | at_gym (no draft to compare) | other_type, position (0-based, as
  // drawn in its shelf),
  // alreadyFollowed, fixSetupStarted (true when the climber picked "Use it and
  // fix its setup" on the builder's near-miss "Is this your wall?" step, which
  // opens Report a problem on "Set up wrong" after the bind; whether a report
  // was then sent is Report Problem Sent), trigger: find_step | pre_submit }.
  // On pre_submit, near_miss covers both Set up differently and the Possible
  // setup mismatch shelf (another layout or size).
  BoardWallCandidateUsed: 'Board Wall Candidate Used',
  // The climber said theirs is a different wall and went on to the builder.
  // Props: { candidateCount (walls listed when they confirmed; nothing is
  // acknowledged here, the builder's Save is still checked), lookup: ok
  // | failed ("Add it anyway": the check could not run) }. Not sent when the
  // gym had no walls: there was nothing to confirm.
  BoardWallNotListedConfirmed: 'Board Wall Not Listed Confirmed',
  // A lookup on the gym-first screens failed (shown as Try again, never as "no
  // boards"). Props: { stage: gyms | gym_boards, error_reason:
  // offline | rate_limited | exception }.
  BoardWallLookupFailed: 'Board Wall Lookup Failed',
  // The gym finders (mobile only, from 2026-11): the add-a-board wizard's
  // "Which gym?" step, the gym map and the builders' gym row. Each carries
  // `surface`: wizard_gym_step | gyms_map (the root map and the board
  // picker's copy) | builder_gym_picker (Edit board, Set up or a spray wall's
  // details choosing the board's gym; there "Add my gym" is "My gym isn't
  // listed"). Built by gym-finder-events.ts; none of them carries a gym,
  // coordinates or anything typed.
  //
  // A gym was chosen. Props: { surface, section: list (a row tapped without
  // its pin) | map_pin (the row a pin tap had selected, or on the gym map the
  // pin itself) }. On the wizard it fires on the row tap that opens Boards at
  // {gym}; on the gym map when a gym is opened to show its boards (a board
  // picked there is still Board Picker Selection Completed).
  GymFinderGymPicked: 'Gym Finder Gym Picked',
  // "Add my gym" tapped (the gym isn't listed). Props: { surface }. Fires
  // signed out too, before sign-in is asked for.
  GymFinderAddMyGymTapped: 'Gym Finder Add My Gym Tapped',
  // The search field was used. Props: { surface, kind: town (a town picked
  // from the suggestions, or on the gym map a typed place that geocoded) |
  // name (a gym-name search ran) }. Once per kind per screen visit.
  GymFinderSearchUsed: 'Gym Finder Search Used',
  // The map card's locate button was tapped (fly back to the climber, or ask
  // for location when there is no fix). Props: { surface }.
  GymFinderLocateTapped: 'Gym Finder Locate Tapped',
  // A climber added a gym (mobile, from 2026-11: the add-a-board wizard's "Add
  // your gym", after "Add my gym" on Which gym?). Built by gymCreated in
  // gym-finder-events.ts. Props: { surface: wizard, similarShown (how many
  // different listed gyms were shown as already listed nearby, from the
  // lookup as the name and pin settled or from a GYM_SIMILAR_EXISTS refusal),
  // confirmedSeparate (the save said some of them were not this gym),
  // hasAddress, locationSource: device (the device fix, the map not moved
  // since) | map (the map moved under the dot) | address (a typed address
  // geocoded and the map not moved since, on native or where the map can't
  // draw) }. town is in the type but never sent: a picked town only moves the
  // map, and Save waits until the climber moves it under the dot (map). Once
  // per created gym; a refusal is not sent. Names no gym, place or text typed.
  GymCreated: 'Gym Created',
  // A gym's page opened, once per gym per visit, after the gym loaded and the
  // viewer's identity resolved. Props: { surface: app (the app's gym page,
  // from 2026-11) | web (reserved for www's /gym/{slug}), listingState:
  // UNCLAIMED | CLIMBER_LISTED | RUN_BY_GYM, viewerRole: signed_out | climber
  // | member | moderator (edits the gym without being its staff: a community
  // leader or our team) | editor | admin | owner }. No gym id: the question is
  // how often staff and climbers open the page, not which gym. Expected a few
  // hundred a week.
  GymPageViewed: 'Gym Page Viewed',
  // The launch follow heal (#5654): fired when the app follows the board it
  // launched on because the server says it is neither the climber's nor
  // followed. Repairs picks made before picks followed boards, and keeps
  // covering boards bound without a pick (session joins, deep links, the
  // Bluetooth and drawer switches). At most once per user and board; off when
  // the `active-board-follow-heal-kill` mobile flag is set. Props: { boardType, hasGym }.
  ActiveBoardFollowHealed: 'Active Board Follow Healed',
  BoardHistoryViewed: 'Board History Viewed',
  // Fired from the switch-board control's own `onPress`, before any other work.
  // Deliberately redundant with BoardSwapInvokedFromSheet (which fires one call
  // deeper, in the drawer host): the PAIR is the diagnostic. A session with
  // BoardSheetOpened but neither of these means the control was never reachable
  // — occluded, laid out past the sheet's detent, or swallowed by a wedged
  // presentation. This one alone means the handler chain broke in between.
  // Without the pair, a "switching boards did nothing" report is unfalsifiable.
  // Props: { boardId?, historyCount }. The landscape iPad player's side panel
  // sends { boardId?, surface: 'player_side_panel' } instead: it has no history.
  BoardSwapTapped: 'Board Swap Tapped',
  BoardSwapInvokedFromSheet: 'Board Swap Invoked From Sheet',
  // Closes the pair above: the swap actually landed (or didn't). Nine different
  // code paths write the active board and, until these existed, none of them
  // emitted anything — so "my board changed on its own" and "switching did
  // nothing" were equally unfalsifiable. `source` is what drove the write, so a
  // spike from one surface is attributable. `fromBoardUuid` is the board being
  // left (absent with none bound), so a swap says where it came from too. Props:
  // { source, fromBoardUuid?, toBoardUuid?, sameGym, sameConfig, hadBleLink, inSession }.
  BoardSwapCompleted: 'Board Swap Completed',
  // Props: { source, fromBoardUuid?, toBoardUuid?, reason }.
  BoardSwapFailed: 'Board Swap Failed',
  // Fired each time "load older" resolves a page of durable history (past the
  // live feed's in-memory HISTORY_CAP window). Props:
  // { boardId?, pageSize: number, returnedCount: number }. `returnedCount <
  // pageSize` means that page was the last one.
  BoardHistoryPageLoaded: 'Board History Page Loaded',
  // First-run prompt outcomes: { boardType, outcome: 'linked' | 'declined' | 'abandoned' }.
  OnboardingLinkPromptShown: 'Onboarding Link Prompt Shown',
  OnboardingLinkPromptResolved: 'Onboarding Link Prompt Resolved',
  // Board credentials stay separate from external Integration* events/person counts.
  // Props: { boardType, source: 'integrations' | 'onboarding' | 'progress_empty' | 'logbook_empty' | 'import_logbook' }.
  // Failed adds { reason: BoardAccountErrorCode }; settled submissions emit one terminal event.
  BoardAccountLinkStarted: 'Board Account Link Started',
  BoardAccountLinked: 'Board Account Linked',
  BoardAccountLinkFailed: 'Board Account Link Failed',
  // External platform integrations (Apple Health, Strava). Props:
  // { integration: 'apple_health' | 'strava', trigger?: 'auto' | 'manual',
  //   enabled?: boolean, source?: 'settings' | 'session_summary' }
  IntegrationConnected: 'Integration Connected',
  // A Strava connect that did not land: { integration: 'strava',
  //   source: 'settings' | 'session_summary', reason: 'cancelled' | 'error' | 'full' }.
  IntegrationConnectFailed: 'Integration Connect Failed',
  // The Strava offer on the session summary. Shown: { surface: 'session_summary',
  //   remainingSlots: number | null, shownCount: number | null (null when the
  //   count could not be stored) }. Resolved: { surface,
  //   outcome: 'connected' | 'not_now' | 'never' | 'full' }.
  StravaPromptShown: 'Strava Prompt Shown',
  StravaPromptResolved: 'Strava Prompt Resolved',
  // The session card PNG reached the OS share sheet: { format: 'SQUARE' | 'STORY',
  //   source: 'just_connected' | 'card_sheet' }. expo-sharing cannot tell a
  //   share from a cancel, so this counts opens, not shares.
  SessionCardShareOpened: 'Session Card Share Opened',
  IntegrationDisconnected: 'Integration Disconnected',
  IntegrationAutoSyncToggled: 'Integration Auto Sync Toggled',
  SessionExportedToIntegration: 'Session Exported to Integration',
  // Offline sync — the board-download funnel (issue #4316). Started and
  // Completed are each fired ONCE EVER per board scope, guarded by durable
  // `scope-started:` / `scope-complete:` markers in sync_meta, so
  // Started → Completed is a real completion ratio rather than a count of
  // retries. Both markers survive sign-out (matching the board rows, which stay
  // as a shared cache) and are cleared by scope teardown, so removing and
  // re-adding a board starts a fresh funnel.
  //
  // THE INVARIANT: every Started has exactly one terminal event — Completed when
  // the scope finishes, Failed for everything else, teardowns included. It is
  // enforced structurally rather than site by site: the snapshot bootstrap phase
  // arms a guard at the Started emission and closes it from a `finally`
  // (`offline-sync/src/sync/download-funnel-guard.ts`), so an exit nobody
  // registered — a new `break`, a SQLite lock thrown outside the import's own
  // catch — still reports, as `reason: 'unknown-exit'`. A Started followed by
  // silence is therefore a bug in the guard, not a shape to design queries
  // around. The paged crawl is the one carve-out: it spans cycles by design, so
  // its Started stays open until Completed and abandonment there is measured as
  // "no Completed after N days".
  //
  // Fired the first time any cycle starts pulling a scope. Props: { scopeKey,
  // pathIntent: 'snapshot' | 'paged', artifactBytes: number | null, trigger,
  // offlineEngineEnabled }.
  //
  // `pathIntent` is an INTENT read from cheap local facts at that moment, not an
  // outcome — a snapshot-eligible scope can still fall back to the paged crawl
  // after the manifest resolves. Split funnels by Completed's `method` for the
  // resolved path.
  //
  // `trigger` distinguishes DELIBERATE taps from AUTOMATIC re-enables, which is
  // the whole point for discovery work: 'toggle' | 'download-all' (the My Boards
  // / More tap) vs 'auto-download-all' | 'adopt-auto' (a setting acting on its
  // own), plus 'adopt-confirmed' | 'retry' | 'onboarding' | 'similar_climbs' | 'hold_heatmap' |
  // 'owned-wall' (a spray wall pinned because the climber owns it, also automatic) | 'unknown'.
  // 'unknown' is an explicit, expected value — the trigger is persisted per scope, but a scope enabled by
  // a build that predates this event has none.
  OfflineBoardDownloadStarted: 'Offline Board Download Started',
  // Request generation and actual work attempts, including requests held before
  // SQLite/network readiness. Bootstrap failures remain nonterminal while paging
  // can recover. Published only through the existing product-consent gate.
  // Props: { scopeKey, requestId, attemptId?, state, requestedAt, origin, trigger,
  // reason?, stage?, completionSource? }. Recovered origins have unknown request time.
  OfflineBoardDownloadLifecycle: 'Offline Board Download Lifecycle',
  // One requested scope, before schema/connectivity can prevent Started (#7989).
  // Props: requestId, batchId, scopeKey, requestedAt, requestedScopeCount, trigger,
  // source. Retries reuse IDs; the mobile settings ledger survives relaunch.
  OfflineBoardDownloadRequested: 'Offline Board Download Requested',
  // Once per durable request when the engine first touches its pending scope,
  // including resumed work whose legacy once-ever Started marker survived.
  OfflineBoardDownloadRequestStarted: 'Offline Board Download Request Started',
  // Persisted completion/availability/cancellation observation. Props above plus
  // outcome: completed | already_available | cancelled, resolvedAt. A recovered
  // completion is dated when observed, never backdated to an unknown marker write.
  OfflineBoardDownloadRequestResolved: 'Offline Board Download Request Resolved',
  // Lifecycle filesystem samples include DB/WAL/SHM, artifacts and wall photos.
  // Never a complete peak measurement: peakCoverage is always incomplete.
  OfflineDownloadStorageSampled: 'Offline Download Storage Sampled',
  // Fired once per board scope when its INITIAL download completes (every board
  // table reached the tail), so the snapshot-bootstrap warm-up can be compared
  // against the plain paged crawl in the field. Props: { scopeKey,
  // method: 'snapshot' | 'paged', durationMs, bytes?, rowCount?, downloadMs?,
  // importMs?, bootstrapHealed?, manifestMs, artifactReused, climbsPullMs,
  // statsPullMs, gradesPullMs, gradesRows?, gradesArtifactRows?,
  // importVerifyMs?, importReconcileMs?, importRowsMs?, importLockMaxMs?,
  // importBatches?, gradesDownloadMs?, gradesWaitMs?, gradesVerifyMs?, gradesLockMs?,
  // keepAwake, suspendedMs? (iOS only), offlineEngineEnabled }.
  // Every optional prop is ABSENT rather than faked when this cycle cannot vouch
  // for it — most often because the completing delta pull landed in a later cycle
  // than the import. That biases those props toward the healthy population;
  // durationMs and the funnel ratio are unaffected. Read a missing value as
  // UNKNOWN, never as 0.
  // Grade rows a completion landed this cycle = (gradesArtifactRows ?? 0) +
  // (gradesRows ?? 0), meaningful only when at least one key is present.
  // `gradesRows` counts the paged crawl and is present only when that crawl
  // started from a cursor no earlier cycle advanced; `gradesArtifactRows` counts
  // the grades artifact's own import and is what makes a truthful `gradesRows: 0`
  // (the artifact left the crawl nothing to fetch) readable next to a board that
  // genuinely has no grades. Events from before issue #4393 shipped carry a
  // fabricated `gradesRows: 0`, so window those series from that merge date.
  // Filter on `bootstrapHealed != true` before comparing snapshot-vs-paged
  // durationMs percentiles: a healed scope (#4313) reports method 'snapshot' but
  // a duration that excludes the paged work earlier cycles did.
  // Deliberately NOT emitted: the breakdown's own `downloadMs`, `importMs` and
  // `artifactBytes` — the per-scope timings above carry the honest,
  // absent-when-unknown versions of the same numbers, so re-adding the phase
  // copies would put a cycle-scoped 0 next to them.
  //
  // THE IMPORT SPLIT (issue #4310), all nine absent-when-unknown for exactly
  // that reason — a cycle that ran no import did not spend the time, and most
  // completions are import-free because the artifact landed in an earlier cycle.
  // TWO DIFFERENT FILTERS, and mixing them up drops the population you want:
  //  - The six `import*` props: filter on `importMs IS NOT NULL`. Unfiltered,
  //    the p90 reads near zero whatever the import is doing.
  //  - The four `grades*` props: filter each on ITS OWN `IS NOT NULL`, never on
  //    `importMs`. The grades retrofit path imports grades for a scope that is
  //    ALREADY bootstrapped, in a cycle with no whole-layout import — which is
  //    precisely the still-crawling population #4719 is about, so an `importMs`
  //    filter would exclude the cycles these three exist to measure.
  //  - `importLockMaxMs` is THE number: the longest SINGLE exclusive-transaction
  //    hold of the import (reconcile, any row batch, or the checkpoint
  //    transaction), i.e. the worst case a concurrent user write has to survive
  //    (#4314). Before the batching change it was the whole import and had never
  //    been measured — `importMs` is ATTACH + quick_check over a 271 MB file +
  //    two full COUNT(*) scans + watermarks + the write work, and all but the
  //    last of those hold nothing. It is stamped from after BEGIN EXCLUSIVE
  //    succeeds, so it is a hold; its tail includes the WAL autocheckpoint some
  //    batch commits pay (the engine leaves the 1000-page default in place).
  //  - `importVerifyMs` / `importReconcileMs` / `importRowsMs` split `importMs`,
  //    with the lock-acquisition wait subtracted out of the last two and
  //    reported on its own as `importLockWaitMs`; `importBatches` counts the
  //    exclusive transactions the rows took.
  //  - `gradesDownloadMs` covers the grades transfer overlapping layout import;
  //    `gradesWaitMs` is the remaining wait after layout import. `gradesVerifyMs`
  //    covers verification and watermark selection. `gradesLockMs` is the
  //    longest bounded primary-key batch hold, COMMIT included.
  //
  // KEEP-AWAKE AND SUSPENSION (issue #4310), also on `Offline Board Download
  // Failed` for every reason except the three 'abandoned-*' ones:
  //  - `keepAwake`: the app held the screen on for this download at some point
  //    since it was started or since the app last launched. Only a download a
  //    person started (a tap or a retry, not a setting acting on its own) can
  //    be true. DO NOT compare `true` against `false` to measure the effect:
  //    `false` is not a control group. Once this ships it is mostly the
  //    automatic downloads (`trigger` 'auto-download-all' | 'adopt-auto' |
  //    'owned-wall'), which differ in board and size. The honest comparison is
  //    before and after this change, on the tapped triggers.
  //  - `suspendedMs`: iOS ONLY, absent on every other platform. The sum of the
  //    gaps over 3 s in a 1 s JS timer while this board was the one
  //    downloading. On iOS a gap that long means the process was suspended.
  //    On Android React Native stops JS timers when the activity pauses while
  //    JS keeps running, so the same gap there is ordinary work and is not
  //    sent. It covers THIS CYCLE only, the same as the phase timings: a
  //    transfer the phone locked on reports the lock inside `downloadMs`, and
  //    `suspendedMs` is how much of it that was. Filter on `suspendedMs = 0`
  //    for clean-run phase percentiles. Subtracting it gives a LOWER bound,
  //    not the real phase time: iOS keeps a transfer going while the app is
  //    suspended, so some of the gap was work. It does not cover `durationMs`,
  //    which also counts the time between cycles and across app launches.
  //    Each event reports the suspension since the board's previous event in
  //    the cycle, so summing it over one cycle's events never counts a gap
  //    twice. Expect 0 on a paged crawl even when the phone was locked:
  //    backgrounding interrupts that cycle within a second, before the process
  //    is suspended (on a simulator, 17.9 s and 38.8 s in the background both
  //    reported 0). It can only be non-zero for work that keeps its cycle
  //    alive through a suspension, such as the snapshot import.
  // Mobile-only today (the engine is shared, so a future web offline consumer
  // would fire this too).
  OfflineBoardDownloadCompleted: 'Offline Board Download Completed',
  // A bootstrap stage failed, or was cut short. Props: { scopeKey, stage:
  // 'manifest' | 'download' | 'import' | 'grades-download' | 'grades-import' |
  // 'board-removed' | 'abandoned', attempt, expected, reason, aborted,
  // errorMessage, transferCompleted?, keepAwake?, suspendedMs? (iOS only), offlineEngineEnabled }.
  // `keepAwake` and `suspendedMs` are defined on the Completed event above.
  // Neither is sent on the three 'abandoned-*' reasons, where no attempt ran.
  // On a `reason: 'aborted-background'` report, `suspendedMs` is how long the
  // phone was away before the transfer was found dead.
  // `expected: true` is a transport/reachability failure — a phone in a tunnel,
  // not a defect — and is the normal case, not an alarm. These previously went
  // only to Sentry, where they could not be joined to the funnel.
  //
  // READ `aborted` BEFORE COMPUTING A FAILURE RATE (issue #4314). `aborted: true`
  // means the cycle was TORN DOWN — the app backgrounded, or a sign-out/board
  // removal bumped the wipe epoch — not that anything broke; the same scope
  // resumes next cycle and can still emit Completed. Those teardowns are reported
  // so every Started has a terminal event (they used to emit nothing at all,
  // which made an interrupted 100 MB download structurally invisible), and they
  // are deliberately kept out of Sentry. A failure rate is
  // `Failed where aborted = false` over Started.
  //
  // `reason` is a closed, low-cardinality bucket — 'aborted-wipe' |
  // 'aborted-background' | 'abandoned-removed' | 'abandoned-signed-out' |
  // 'abandoned-disabled' | 'database-locked' | 'schema-stale' |
  // 'watermark-regression' | 'permanent-miss' | 'artifact-invalid' |
  // 'artifact-truncated' | 'network' | 'unknown' | 'unknown-exit' — for
  // grouping. The verbatim text stays on `errorMessage`. Dashboards that
  // ENUMERATE reasons need 'artifact-truncated' (issue #4394's exact
  // decoded-size gate), 'abandoned-removed' (#4406) and the two 'abandoned-*'
  // de-list reasons (#4452) added; failure-rate queries (`aborted = false`) pick
  // them up on their own.
  //
  // The three 'abandoned-*' reasons are the ones that COUNT abandonments rather
  // than interruptions: each fires at most once per Started, from the last code
  // that can still see the durable start marker. Every other abort-shaped reason
  // can repeat many times over one download (a pocketed phone, a sibling board's
  // removal), which is why "downloads given up on" was previously only derivable
  // as Started-minus-Completed. They differ only in what ended the download:
  //   'abandoned-removed'    — the board was removed and its rows deleted
  //                            (#4406), always with `stage: 'board-removed'`.
  //   'abandoned-signed-out' — sign-out ended it (#4452). Either the explicit
  //                            wipe deleted the markers, or a forced-401 /
  //                            expiry / identity-change sign-out emptied
  //                            `syncEnabledBoards`, which orphans the Started
  //                            just as thoroughly: the pull client's board loop
  //                            only ever visits enabled scopes.
  //   'abandoned-disabled'   — the climber turned the board off from My Boards,
  //                            or a launch sweep found a start marker for a
  //                            board nobody has enabled any more (#4452).
  //                            Nothing was deleted; a re-enable opens a FRESH
  //                            Started rather than resuming this one.
  // Both #4452 reasons carry `stage: 'abandoned'` — deliberately not
  // 'board-removed', which already ships in dashboards meaning "the rows were
  // deleted".
  //
  // What is still NOT reportable, and per production is the dominant
  // unterminated bucket: a Started followed by literally nothing — process
  // death, an uninstall, a climber who never opened the app again. No code
  // change can emit an event for those, so Started → Completed will not reach
  // 100% and is not meant to.
  //
  // One pairing changed with #4390: `aborted: true` can now arrive alongside an
  // `Offline Snapshot Retry Scheduled` with `failureKind: 'transport'` — the
  // 4th-and-beyond charged background pause. Every prior pairing had
  // `aborted: false`.
  //
  // 'unknown-exit' should sit at ZERO: it means the bootstrap phase ended an
  // attempt in a way it cannot explain — no teardown, no error anyone caught —
  // and the guard's `finally` closed the funnel on its behalf. Alone among the
  // abort-shaped outcomes it goes to Sentry, because it says the code has a hole
  // rather than the phone went in a pocket. `attempt: 0` on any guard-emitted
  // report: it never spends the scope's retry budget.
  OfflineBoardDownloadFailed: 'Offline Board Download Failed',
  // Extra progress detail when the climber turns a board OFF mid-download.
  // Props: { scopeKey, source: 'manage', stage, fraction, bytesDone,
  // offlineEngineEnabled }.
  //
  // NOT the funnel's terminal, despite what this comment used to claim. It needs
  // a live SNAPSHOT progress frame naming the exact scope, which a paged crawl
  // never publishes — and it has fired ZERO times in 180 days of production as a
  // result. The terminal that always fires is
  // `Offline Board Download Failed { reason: 'abandoned-disabled' }` (#4452);
  // this one only adds `fraction` / `bytesDone` on the runs where we happen to
  // have them. Kept for that detail, not as a count of anything.
  OfflineBoardDownloadCancelled: 'Offline Board Download Cancelled',
  // The root download pill opened My Boards. Props: { scopeKey, phase }.
  OfflineDownloadIndicatorTapped: 'Offline Download Indicator Tapped',
  // One artifact transfer attempt (#4394). Failed or cancelled attempts may
  // have moved no bytes. Reusing a retained file emits nothing. Scope completion
  // can land in a later cycle without the original transfer's downloadMs.
  //
  // Named for the transfer, not for the strategy experiment: event names are
  // permanent and the experiment is not. The props carry the dimensions.
  //
  // Props, all absent-when-unknown and never 0-when-unknown:
  //   strategy: 'download-file-async' | 'task-foreground' | 'task-background' —
  //     latched at transfer start, so a flag resolving mid-transfer cannot
  //     mislabel it.
  //   artifact: 'layout' | 'grades'.
  //   boardType, layoutId — layout artifacts only (bounded cardinality); absent
  //     for grades, whose manifest block carries neither.
  //   outcome: 'completed' | 'failed' | 'aborted' ('aborted' = we cancelled it).
  //   wireBytes — the stored object size, the same scale the confirm dialog and
  //     the progress bar quote.
  //   expectedDecodedBytes — the manifest's `uncompressedBytes`; absent on
  //     pre-#4311 layout entries and on grades artifacts published in artifact
  //     shape 1 (a shape-2 grades block carries it).
  //   bytesOnDisk — the finished file's size; absent when there is no file.
  //   wallMs — whole operation including disk preparation and verification.
  //   firstByteMs — operation start to the first positive progress callback,
  //     absent when none fired.
  //   wireKbps — wireBytes * 8 / wallMs, completed transfers only. Includes
  //     suspension time when backgroundedDuringTransfer is true.
  //   taskMs — downloadAsync invocation to settlement as observed by JS.
  //   taskFirstProgressMs — invocation to first positive progress callback,
  //     absent when none fired. JS scheduling can delay both measurements.
  //   taskKbps — wireBytes * 8 / taskMs for completed transfers with positive
  //     duration and no observed backgrounding (#4394).
  //   backgroundedDuringTransfer: boolean.
  //   resumed: boolean — always false today; reserved so the resume follow-up
  //     needs no new prop.
  //   sizeMismatch: boolean — only present when expectedDecodedBytes was known
  //     and could be compared.
  //   metered: boolean — the adapter's cached NetInfo verdict; absent before
  //     NetInfo has reported.
  //   offlineEngineEnabled: boolean.
  OfflineArtifactTransfer: 'Offline Artifact Transfer',
  // A board's offline switch was flipped, either way. Props: { scopeKey,
  // enabled: boolean, source: 'manage' | 'storage' | 'more' | 'adopt' | 'onboarding' | 'play_drawer'
  // | 'hold_filter' | 'owned_wall' (an owned spray wall pinned automatically),
  // offlineEngineEnabled }. The enable half is the entry point #4318's discovery
  // nudges are measured against.
  OfflineBoardToggled: 'Offline Board Toggled',
  // The "Download all my boards" switch was TAPPED (once per tap, not once per
  // board). Props: { boardCount, offlineEngineEnabled }. Deliberately not fired
  // by the mount effect that re-enables boards from the persisted setting — that
  // is an automatic re-enable and shows up as `trigger: 'auto-download-all'` on
  // Started instead.
  OfflineDownloadAllTapped: 'Offline Download All Tapped',
  // Offline sync — the device went longer than the tombstone retention window
  // without completing a deletions pull, so its local USER data was rebuilt
  // from scratch (issue #3474). Expected behaviour rather than an error: the
  // rate across the fleet is the signal. Props: { markerAgeDays, rowsCleared,
  // pendingMutations }. Downloaded board catalogs are deliberately untouched,
  // so this never implies a surprise re-download.
  OfflineSyncCoverageResetForced: 'Offline Sync Coverage Reset Forced',
  // Offline sync — a queued write was given up on permanently. A dead letter is
  // never a connectivity problem (a network error leaves the row pending
  // without burning retry_count), so each one is a user action that will never
  // reach the server. Props: { tableName, operation, reason:
  // 'retries_exhausted' | 'non_retryable', retryCount, status, queuedForMs,
  // error }. The idempotency key is deliberately NOT a prop — it is a raw uuid
  // or a per-climb key, i.e. unbounded cardinality; it rides the Sentry event.
  OfflineMutationDeadLettered: 'Offline Mutation Dead Lettered',
  // Offline sync — the one-time #5335 recovery put dead-lettered sends back on
  // the queue and the climber was told. Fires when the notice is shown, once per
  // device ever, and only for a device that actually had something to recover —
  // so the total across the fleet IS how many climbers the recovery reached, and
  // summing `recoveredCount` is how many sends it pulled out of the bin. Without
  // it the recovery is unmeasurable: the rows it moves stop being dead letters,
  // so no other event can ever count them. Props: { recoveredCount }.
  OfflineSendRecoveryShown: 'Offline Send Recovery Shown',
  // Offline sync — how much unsynced work was already sitting in the outbox at
  // launch. Per-mutation events only count from ship day, so without this every
  // backlog that accumulated earlier is invisible. Fires at most once per app
  // launch, and only when something is queued. Props: { pendingCount,
  // deadLetterCount, oldestPendingAgeDays, oldestDeadLetterAgeDays,
  // deadLettersRevived }. The counts are what the launch INHERITED, read before
  // the same pass revives lock-caused dead letters (#4331); `deadLettersRevived`
  // is how many of that `deadLetterCount` it put back in the queue.
  OfflineOutboxBacklogDetected: 'Offline Outbox Backlog Detected',
  // Offline sync — sign-out deletes the whole outbox, dead letters included, so
  // this is the size of what the user just lost. Emitted before the analytics
  // reset so it lands on the signed-in identity. Props: { pendingCount,
  // deadLetterCount, oldestPendingAgeDays, oldestDeadLetterAgeDays }.
  OfflineOutboxDiscardedOnSignOut: 'Offline Outbox Discarded On Sign Out',
  // Offline sync — an enqueue was swallowed by INSERT OR IGNORE because a
  // dead-lettered row already owns that deterministic idempotency key
  // (favorites, follows). The user's repeat action is dropped at enqueue time,
  // so neither a drain nor a dead-letter event can ever report it. Props:
  // { tableName, operation, existingStatus }. Should now be unreachable from
  // the favorite/follow call sites, which revive the dead letter instead
  // (#4331) — a non-zero count there means a revive UPDATE didn't take.
  OfflineMutationEnqueueSuppressed: 'Offline Mutation Enqueue Suppressed',
  // Offline sync — a repeat favorite/follow reclaimed the deterministic
  // idempotency key its dead-lettered predecessor was holding: the row is back
  // to pending, carrying the CURRENT intent, and drains normally. A recovery
  // rather than a defect, so it carries no Sentry event. Props: { tableName,
  // operation }. Its rate should roughly track how often those writes used to
  // dead-letter.
  OfflineMutationRevived: 'Offline Mutation Revived',
  // Offline sync — a local write failed on its first attempt or a toggle timed
  // out waiting for an earlier tap. Clean first attempts stay silent.
  // `attempts: 0` means the toggle expired before the retry loop started.
  // Then `elapsedMs` measures the wait since the tap. Otherwise it measures
  // time from the first attempt until the loop finished. 'recovered' means
  // a retry succeeded. 'exhausted' means the caller received an error and
  // may still have a fallback, as for ticks.
  // Props: { tableName, operation, attempts, outcome: 'recovered' | 'exhausted',
  // isLockError, lockSource, outboxOnly, wasOffline, elapsedMs, jsRestartCount }.
  // 'writer_timeout' includes queue and connection setup. 'sqlite' indicates
  // a native lock error. Other errors have null lockSource. A JS restart in
  // this process is useful context for #6689, never proof of a leaked lock.
  OfflineLocalWriteAttemptFailed: 'Offline Local Write Attempt Failed',
  // Offline sync — the FIRST attempt of one of the sync engine's own SQLite
  // writes lost the write lock, so its retry ladder ran (#5851). Covers every
  // `runPullWrite`: sync pages, sync markers, the holds index, bootstrap retry
  // states, and the one the climber waits on — the Download confirm's budget
  // restore, reported with `sizing: 'foreground'`. Silent on a clean write, so
  // its raw count is the contention rate. `site` names the write, never the
  // board: 'deletions-coverage', 'scope-complete', 'pull-page',
  // 'bootstrap-settle', …. `outcome`: 'committed' (a later attempt wrote),
  // 'refused' (a later attempt's teardown guard said no — a board removal or
  // sign-out landed while it waited; nothing was written, by design), 'aborted'
  // (a later attempt's own abort sentinel threw, for the same reason), or
  // 'exhausted' (every attempt lost the lock; the cycle failed, and its `Offline
  // Sync Cycle Failed` carries the same `sqliteWriteSite`). Every attempt waits
  // the lock out with the busy handler honoured, so `elapsedMs` is how long
  // another connection really held it. Props: { site, sizing: 'background' |
  // 'foreground', attempts, outcome, elapsedMs, jsRestartCount }. `jsRestartCount`
  // is the same field as on `Offline Local Write Attempt Failed` (#6689).
  OfflineSyncWriteRetried: 'Offline Sync Write Retried',
  // Offline sync — the local SQLite write behind an offline tick threw. `outcome`
  // says what happened next: 'queued' means the outbox-only fallback still saved
  // the tick. 'fell_through' routes to a direct network save. Neither outcome
  // proves delivery. The main write and its fallback can each emit a separate
  // `Offline Local Write Attempt Failed` event, distinguished by outboxOnly.
  // A retry that recovers the main write never emits this event.
  // Props: { isLockError, lockSource, wasOffline, error,
  // outcome: 'queued' | 'fell_through' }.
  OfflineTickLocalWriteFailed: 'Offline Tick Local Write Failed',
  // Offline sync — the deletions-coverage verdict for one sync cycle, reported
  // whatever it is. The reset event above only fires on the rare wipe, and a
  // device that has never completed a deletions pull stays `unknown` forever
  // and emits nothing — so the reset-only view samples exactly the devices that
  // are not at risk. Props: { verdict: 'unknown' | 'future' | 'fresh' |
  // 'stale', markerAgeDays (null for unknown/future), outcome: 'evaluated' |
  // 'reset' | 'probe_failed' }. Deduped once-per-launch-per-verdict in the
  // mobile binding, because the engine evaluates on every foreground.
  OfflineSyncCoverageEvaluated: 'Offline Sync Coverage Evaluated',
  // Offline sync — a whole drain+pull cycle threw before reaching its idle
  // frame. The scheduler retries these after a bounded delay, but without this
  // event a device could show several downloaded artifacts followed by silence
  // and production telemetry could not distinguish a transport timeout from a
  // SQLite/import defect. Props: { phase, currentTable, documentsProcessed,
  // expected, status, errorKind, offlineEngineEnabled }. `currentTable` is null
  // during global deletion work; `expected` is true for transport-shaped
  // failures. Raw exception text stays in Sentry rather than analytics; an
  // unchanged signature is emitted at most once per five minutes.
  // `sqliteWriteSite` (#5851) names the sync write that lost the SQLite lock when
  // that is what failed the cycle, and is absent otherwise. `jsRestartCount`
  // (#6689) is the same field as on `Offline Local Write Attempt Failed`.
  // `errorKind` is 'aborted' | 'server_unavailable' | 'network' | 'server' |
  // 'exception' | 'non-error', in that precedence. 'server_unavailable' (#4862)
  // is a 502/503/504, or any failure raised while the connectivity store had
  // already confirmed the backend was down — split out because those cycles used
  // to land in 'server'/'exception' next to real defects, and an outage read as
  // a spike of sync bugs. Series from before #4862 have no such bucket.
  OfflineSyncCycleFailed: 'Offline Sync Cycle Failed',
  // Offline sync — the local SQLite setup lost the write lock at launch and a
  // later retry won, so offline storage came up after all. Fired at most once
  // per process, only when attempt 1 failed (a clean launch stays silent).
  // Props: { attempts, phase: 'wal' | 'queue-table' | 'migrations', elapsedMs,
  // sqliteCode }. Until this existed the lane was write-only: Sentry heard about
  // a launch that ran out of retries and nothing at all about one that recovered,
  // so "we fixed it" and "it still contends, it just retries its way out" looked
  // identical. `elapsedMs` is the contention-duration measurement — its
  // distribution is what sizes the retry window, which today is a guess.
  OfflineSqliteInitRecovered: 'Offline SQLite Init Recovered',
  // Offline sync — the native SQLite handle was destroyed under us (#5410) and a
  // replacement connection came up, so the session was saved instead of staying
  // dead until the climber force-quit. Props: { shape: 'dead-native-handle' |
  // 'closed', origin, recoveries, elapsedMs, recovered }.
  //
  // Deliberately NOT folded into OfflineSqliteInitRecovered: that one measures
  // launch-time LOCK contention and its `elapsedMs` distribution is what sizes the
  // retry window. A dead handle is not contention, happens mid-session, and mixing
  // the two would corrupt the measurement this repo already depends on. This is the
  // "how many sessions did we save" number; the `phase: 'failed'` Sentry reports are
  // the ones we did not.
  OfflineSqliteHandleRecovered: 'Offline SQLite Handle Recovered',
  // Offline sync — someone read climb data from the on-device database. THE
  // north-star signal for offline mode (issue #4317): weekly unique users firing
  // this with `lane in ('offline_local', 'network_error_local')`.
  //
  // ROLLED UP, NOT PER-READ. Search fires on every keystroke, so a per-read
  // event would be thousands per session and would evict other events from
  // PostHog's 1000-slot offline queue. The gate (createOfflineUsageSignal in
  // @boardsesh/offline-sync) counts reads per (UTC day, lane, board) and emits
  // only when the count crosses 1, 10 or 100. So `readCount` is the RUNG that
  // was crossed — 1 / 10 / 100 — never a raw per-read counter, and the absence
  // of a follow-up event means "fewer than the next rung", not "no more reads".
  //
  // Props: { lane: 'offline_local' | 'backend_unreachable_local' |
  //   'offline_mode_local' | 'network_error_local' | 'online_local',
  //   surface: 'search' | 'climb_detail' | 'grade' | 'setter_stats' | 'similar_climbs' | 'hold_heatmap',
  //   boardName, readCount }.
  // `lane` is the source: served while offline, served after the network threw
  // (a lying connection — real offline value), or the online flag-on latency
  // short-circuit (NOT offline usage; excluded from the north-star).
  //
  // #4862 SPLIT THE OFFLINE LANE IN THREE, so any series that filters on
  // `lane = 'offline_local'` alone now under-counts. `backend_unreachable_local`
  // is a read the downloaded board served while OUR server was confirmed down
  // and the phone was fine — the value that was invisible while a dead backend
  // read as "online". `offline_mode_local` is a climber who CHOSE offline mode,
  // so it belongs in the north-star but never in "how often is anyone
  // stranded?". `offline_local` is now the residual: offline for a reason the
  // store had not resolved yet, typically a cold start. The north-star is the
  // union of the four non-`online_local` lanes. `surface`
  // is the read that crossed the rung, not an exhaustive list of what was used.
  //
  // A read that found NOTHING locally is not served, in any lane: climb detail
  // and the single-grade read can come back null from a downloaded board (the
  // row hasn't synced), and offline there's no network to retry against, so the
  // caller gets the same nothing the empty fallback gives. Counting it would put
  // "offline staring at an empty screen" into the north-star.
  OfflineReadServed: 'Offline Read Served',
  // Offline sync — the counterpart: the device was offline and there was nothing
  // local to serve, so the surface got an empty result. The conversion pool that
  // #4318 (discovery nudges) and #4002 (unsupported filters) exist to shrink.
  // Same rollup contract and same readCount semantics as Offline Read Served.
  // Props: { reason: 'board_not_downloaded' | 'filter_unsupported' |
  //   'local_db_unavailable', surface: 'search' | 'climb_detail' | 'grade' | 'setter_stats' |
  //   'similar_climbs' | 'hold_heatmap',
  //   boardName, readCount }. `local_db_unavailable` means there was no database
  // handle to ask at all (init still retrying, or wedged — #4313 / #4314). The
  // board may well BE downloaded in that case, so it is deliberately NOT part of
  // #4318's nudge audience. `filter_unsupported` means the board IS downloaded
  // and only the filter blocked the read — when both are missing the reason is
  // `board_not_downloaded`, since fixing filters would still serve that read
  // nothing.
  // Plus `connectivityReason: 'offline_mode' | 'device_offline' |
  // 'backend_unreachable' | null` (#4862): WHY the app was offline, next to
  // `reason`'s WHAT was missing. `backend_unreachable` here is a gap OUR outage
  // created, not one the climber walked into — do not aim #4318's "download a
  // board" nudge at it, and do not count it as evidence that a nudge was
  // needed. `null` is a build or a moment with no resolved reason.
  OfflineReadUnavailable: 'Offline Read Unavailable',
  // Offline sync — an explicit, confirmed sign-out (or an account deletion) wiped
  // the device's local data, downloaded board catalogs included (issue #3621).
  // Fired only on the paths the user chose: a forced 401, a token expiry or a
  // confirmed identity change keep their catalogs and never emit this. Props:
  // { pendingDiscarded, deadLettersDiscarded, hadDownloads, vacuumed, bytesBefore?,
  // bytesAfter? }. Both counts are read inside the wipe's own transaction, so their
  // SUM is the exact post-drain outbox depth — the honest "offline writes lost at
  // sign-out" counter. They stay split because the two losses differ: the pending
  // ones were still trying and the sign-out drain got a shot at them, while the dead
  // letters had already spent their retries and were sitting under a Retry button on
  // the More tab. Not a duplicate of OfflineOutboxDiscardedOnSignOut: that one is the
  // pre-drain gauge every signed-out path emits, this one is what the full wipe
  // actually deleted, so the two differ by whatever the drain flushed in between.
  OfflineDataWipedOnSignOut: 'Offline Data Wiped On Sign Out',
  // Offline sync — a snapshot-bootstrap failure scheduled the scope's next
  // attempt (issue #4313). Operational, not an error: the failure itself still
  // goes to Sentry at its own severity. Props: { scopeKey, boardType, stage,
  // failureKind, retryAfterMs, transportFailures, lockFailures,
  // structuralFailures, terminal }. `terminal` means the budget the last failure
  // spent is exhausted, so the board is on the slow crawl until the climber
  // retries it or removes it.
  // `failureKind: 'database-locked'` with `lockFailures > 0` is the import losing
  // the SQLite write lock (issue #4310) — its own budget precisely because the
  // other two mis-handle it: transport is cleared by a retained artifact's
  // zero-byte "download", and structural strands the board after two strikes for
  // a fault the artifact did not cause. Query this series before changing
  // SNAPSHOT_IMPORT_BATCH_ROWS: non-zero volume means the batched import is a
  // real contender for the lock in the field, not just in theory.
  OfflineSnapshotRetryScheduled: 'Offline Snapshot Retry Scheduled',
  // Offline sync — a board that had previously failed the fast download got
  // back onto it. Props: { scopeKey, boardType, trigger, hadBoardCheckpoint }.
  // `trigger` says what revived it (a cooldown elapsing, a newly built
  // artifact, the post-#4313 marker migration, or the climber tapping retry);
  // `hadBoardCheckpoint` distinguishes a heal over a partly-crawled catalog
  // from a fresh board's first attempt.
  OfflineSnapshotPathRecovered: 'Offline Snapshot Path Recovered',
  // Offline sync — a JS sweep of the rendered board-art cache freed disk space
  // (issue #3647). Fired only when it actually freed something, so the rate is
  // the signal for "does the 200 MB cap ever bite in the field", and
  // `beforeBytes` is what the write-odometer trigger constant gets tuned from.
  // Props: { trigger: 'launch' | 'background' | 'write-threshold' |
  // 'board-removed' | 'manual' | 'disk-pressure', beforeBytes, freedBytes,
  // filesDeleted }. Mobile-only: web's overlay store is the Cache API, already
  // bounded by entry count.
  CachedImagesSwept: 'Cached Images Swept',
  // Offline discovery nudges (issue #4318) — the app suggesting a board download
  // rather than waiting to be found. One event trio across every nudge surface,
  // separated by `surface`, so the funnel reads shown → accepted → (#4316's
  // download started / OfflineBoardDownloadCompleted above). Props on all three:
  // { surface: 'post_session' | 'no_catalog' | 'whats_new' | 'board_card' | 'onboarding'
  //   | 'similar_climbs' | 'hold_heatmap',
  //   boardType, layoutId, scopeKey, downloadedBoardCount, nudgeExposureId, primaryAction, offersAllBoards }.
  OfflineNudgeShown: 'Offline Nudge Shown',
  // Plus action (single_board, all_boards, armed, handoff) and armedOnly. When armed, the pull
  // waits for the scheduler's reconnect trigger. Reported by the surface from what
  // it actually did, never from a connectivity probe — `useIsOffline()` reads
  // ONLINE on captive-portal wifi, where the arm-only CTA still downloads nothing.
  // Without it the funnel reads as accepts that never download.
  OfflineNudgeAccepted: 'Offline Nudge Accepted',
  // Plus { dismissKind: 'once' | 'forever' }.
  OfflineNudgeDismissed: 'Offline Nudge Dismissed',
  // Board render (issue #2202) — the board-look settings surface and the
  // render-failure signal. The `Climb View Opened` / `Board Pinch` /
  // `Climb First Action` trio that once measured the classic-vs-Aura A/B was
  // retired once the flags went away and nothing read the events. Full
  // contract, property tables and the stratification rule (never pool across
  // boardName or glowFalloffSource): docs/analytics/board-render-analytics.md. Builders
  // live in board-render-events.ts, re-exported from @boardsesh/analytics.
  //
  // The climber changed a Boardsesh render setting from the settings screen
  // (issue #2202, settings-screen PR). `field` names the setting; `value` is
  // its new value stringified.
  BoardRenderSettingsChanged: 'Board Render Settings Changed',
  // A board overlay failed to draw (issue: the Aura 12x12 blank-overlay
  // investigation). Fired for BOTH halves of the render path — the native
  // renderer rejecting, and expo-image failing to load the PNG it produced —
  // with `stage` separating them. Capped at 25 per JS lifetime in the mobile
  // hook, so a device stuck in a failure loop reports the shape of the problem
  // without minting thousands of events; `failures_this_session` still counts
  // past the cap, so a truncated stream is legible as truncated.
  BoardRenderFailed: 'Board Render Failed',
  AuraGpuFallback: 'Aura GPU Fallback',
  AuraGpuPrepared: 'Aura GPU Prepared',
  // How a cold live-GPU request first put holds on the board (GPU frame, an
  // already-cached PNG, or the PNG hedge after the grace period) and how long it
  // took. Sampled like the two above; docs/analytics/board-render-analytics.md.
  AuraGpuFirstHolds: 'Aura GPU First Holds',
  // A saved render preset or CVD palette preset was applied (issue #2202,
  // settings-screen PR). No extra props beyond the common ones — the event IS
  // "the common props now carry a preset_id/palette_id".
  BoardRenderPresetApplied: 'Board Render Preset Applied',
  // The one-time "pick your board look" step (2.4, the Boardsesh-default flip).
  // Shown fires once per presentation; Resolved fires exactly once per Shown —
  // saved, customized, or skipped, including an unmount with neither. Paired so
  // the funnel can never read a climber who backed out as one who never arrived.
  BoardLookStepShown: 'Board Look Step Shown',
  BoardLookStepResolved: 'Board Look Step Resolved',
  // What the launch-time board-look gate would have done, while it evaluates
  // without presenting (#5654). It answers one question, how many devices would
  // get the step, so it fires ONCE PER DEVICE and not per launch: while the step
  // is never shown, nearly every climber qualifies again on every launch.
  // Props: { outcome: 'would_present' | 'skipped', reason: 'never_asked' |
  // 'look_chosen' | 'step_seen' }. Only those three settled verdicts report: a
  // launch the step would sit out for the moment (a deep link, a blocked route)
  // says nothing about the climber, so it waits for the next launch instead.
  // Log-only mode skips the example-climb query and the renderer probe, so
  // `would_present` is an upper bound on the audience the real step would reach.
  // Native builds only, like `Onboarding Gate Evaluated`: in the Expo browser
  // build every launch reads as a deep link, so only `look_chosen` could settle.
  BoardLookStepEvaluated: 'Board Look Step Evaluated',
  // Connectivity (issue #4862) — a backend outage used to look like a broken
  // app: the ONLY connectivity signal was NetInfo's `isConnected`, so a dead
  // server read "online" and every screen answered with a spinner that never
  // settled. The six events below are the whole story of one outage episode.
  //
  // ONE EVENT PER EDGE, NOT PER FAILED REQUEST. The connectivity store confirms
  // the backend once (a `/health/db` probe on a 5/10/20/30s jittered ladder) and
  // fires this when its verdict CHANGES, so a ten-minute outage that ate two
  // hundred queries is two events, not two hundred. Props: { from, to:
  // 'reachable' | 'unreachable' | 'unknown', verdict: 'healthy' | 'db_down' |
  // 'edge' | 'transport' | 'captive_portal' | 'answered_non_health' | null,
  // reason: 'offline_mode' | 'device_offline' | 'backend_unreachable' | null,
  // deviceState, deviceReachability, unreachableForMs (recoveries only, null
  // otherwise), trigger }.
  //
  // READ `verdict` BEFORE BLAMING THE BACKEND. `db_down` is our handler saying
  // Postgres will not answer; `edge` is a 502/504/52x from something in front of
  // us; `captive_portal` and most `transport` verdicts are the PHONE (hotel
  // wifi, a dead gym upstream), which is why `reason` can say `device_offline`
  // on a `to: 'unreachable'` event. An outage rate built on `to` alone counts
  // every captive portal in the world as Boardsesh downtime.
  //
  // `trigger` names the CHANNEL that moved the machine, not its polarity:
  // 'failure' is the request-outcome channel, so a recovery confirmed by a
  // request that finally succeeded also arrives as 'failure'. The rest are
  // 'timer' (the backoff ladder), 'foreground', 'netinfo', 'retry' (the
  // climber's tap), 'offline_mode_off', 'dev_override' and 'seed'.
  BackendReachabilityChanged: 'Backend Reachability Changed',
  // The degraded-state banner appeared. Fired once per presentation, so
  // Shown → Recovered is the episode a climber actually sat through — the
  // reachability events above include outages nobody was looking at.
  // Props: { reason: 'offline_mode' | 'device_offline' | 'backend_unreachable',
  // pendingCount (queued offline mutations at that moment), signedIn }.
  ConnectivityBannerShown: 'Connectivity Banner Shown',
  // The climber dismissed the banner rather than waiting it out. Props:
  // { reason, episodeMs (since the banner appeared), pendingCount }. A high
  // dismissal rate at a low `episodeMs` says the banner is in the way, not that
  // the outage ended.
  ConnectivityBannerDismissed: 'Connectivity Banner Dismissed',
  // The climber tapped "Try again". Props: { outcome: 'reachable' |
  // 'unreachable' | 'unknown', episodeMs, tapIndex }. `outcome` is the PROBE's
  // verdict, so it carries the store's third answer too: 'unknown' is a probe
  // that could not decide (or threw), and the banner treats it as "still down"
  // rather than as recovery. `tapIndex` is 1-based and CAPPED AT 10: past ten
  // taps the number stops measuring the outage and starts being unbounded
  // cardinality, and "gave up after ten" is the same finding as "gave up after
  // forty".
  ConnectivityRetryTapped: 'Connectivity Retry Tapped',
  // The episode ended. THE event to measure this work by: everything above
  // describes the outage, this one says what the climber got back and whether
  // their queued work survived. Props: { reasonBefore, episodeMs,
  // pendingAtRecovery, drainMs, deadLettered, outcome: 'synced' |
  // 'nothing_pending' | 'needs_retry' | 'timeout' | 'dismissed' |
  // 'interrupted' }.
  // `outcome` is about the OUTBOX, not the network: 'synced' means the queued
  // writes landed and 'nothing_pending' means there were none. The other four
  // are the ways a drain that started did not finish, and only ONE of them is a
  // failure: 'needs_retry' (rows we gave up on) and 'timeout' (the drain
  // deadline) are real, while 'dismissed' (the climber hid the banner) and
  // 'interrupted' (a second outage landed mid-drain) just mean we stopped
  // watching — the queue is intact and the next reconnection drains it. Pooling
  // those last two into 'timeout' would make the timeout rate read far worse
  // than it is.
  ConnectivityRecovered: 'Connectivity Recovered',
  // The offline-mode switch was flipped, either way. Props: { enabled, source:
  // 'more' | 'banner' | 'sign_out', reasonBefore }. `source` separates the
  // deliberate More-tab choice from the one-tap escape the banner offers during
  // an outage — different intents, and only the second is evidence the degraded
  // state needed an escape hatch at all. `reasonBefore` is the connectivity
  // reason from BEFORE the flip, for the same cut: after it, every "on" event
  // would read `offline_mode`.
  //
  // No pending-write count: the outbox lives in SQLite, and the connectivity
  // store that fires this owns no database handle, so filling it in would mean
  // a query on the toggle tap. The queue depth is already on the drain and
  // offline-read events.
  OfflineModeToggled: 'Offline Mode Toggled',
  ProfileTabSwitched: 'Profile Tab Switched',
  ProfileChartInteracted: 'Profile Chart Interacted',
} as const;

export type SharedEventKey = keyof typeof SHARED_EVENTS;
export type SharedEventName = (typeof SHARED_EVENTS)[SharedEventKey];
