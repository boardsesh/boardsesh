import type { DownloadRequestLedger } from '@boardsesh/offline-sync';
import type { StoredClimbRowDisplay } from '../lib/climb-row-display';
import type { RestTimerMode } from '../lib/rest-timer';
import type { SectionLayoutRecord } from '../lib/section-layout';
import type { PlayerButtonsPosition } from '../lib/player-buttons';
import type { ClimbListLayoutPreference } from '../components/climb-list-thumbnail-metrics';
import type { SupportCardRecord } from '../lib/support-asks';
import type { FirstSticker } from '../lib/video-edit/first-sticker';
import type { UserBoard } from '@boardsesh/shared-schema';
import type { KeepLightingChoice } from '../lib/keep-lighting';
import type {
  OwnedSprayWallPinLedger,
  PlaylistPublishNudgeAccount,
  RememberedSprayWallArchive,
  StoredDiscoverScope,
  StoredListSort,
  StoredPlaylistSearchRecent,
} from './stored-values';

// Re-exported so `settings/types` stays the one import for a setting's value shape.
export type {
  OwnedSprayWallPinLedger,
  PlaylistPublishNudgeAccount,
  RememberedSprayWallArchive,
  StoredDiscoverScope,
  StoredListSort,
  StoredPlaylistSearchRecent,
} from './stored-values';

/** The tab an ordinary launch opens on (Settings › Home, #6289). */
export type StartupScreen = 'climbs' | 'home';

export type AppSettings = {
  defaultBoardUuid: string | null;
  syncEnabledBoards: string[];
  /**
   * Snapshots of the boards the user made available offline, so the picker can
   * still name and switch between them with no signal (`myBoards` is network-only
   * and a scope key can't identify a board — see `settings/offline-boards.ts`).
   * Versioned key: bump the `V1` suffix if `UserBoard` gains a required field, so
   * stale cards are ignored rather than misread.
   */
  offlineBoardsV1: UserBoard[];
  /**
   * Why each in-flight download was started, keyed by scope key (issue #4316).
   * Persisted rather than held in memory because the case that matters most is
   * exactly the one an in-memory map loses: a board enabled while offline, whose
   * download runs on a later launch. Consumed and pruned when the Started event
   * fires, and dropped with the scope on teardown, so it stays a handful of
   * short-lived entries.
   */
  offlineDownloadTriggers: Record<string, string>;
  /** Durable request attribution; no account IDs or mutation payloads (#7989). */
  offlineDownloadRequestsV1: DownloadRequestLedger;
  /**
   * A "download all my boards" tap waiting for My Boards to resolve (issue
   * #4316). Same reason as the map above: the enable it causes runs from a mount
   * effect, so a ref would lose the attribution whenever the screen unmounts or
   * the app restarts before the list lands, and the batch would be filed as
   * automatic. Cleared the moment it is consumed.
   */
  offlineDownloadAllTapPending: boolean;
  /**
   * Scope keys of the downloads a person started or retried and that have not
   * finished yet (issue #4310). Only these hold the screen awake. Persisted so
   * a download resumed after a relaunch still counts. An entry goes when its
   * download completes or its board leaves `syncEnabledBoards`.
   */
  offlineUserStartedDownloads: string[];
  /** Hide the floating progress card until the next explicit download or retry. */
  offlineDownloadIndicatorHidden: boolean;
  /**
   * When the server last said each archived spray wall was archived, keyed by
   * wall uuid (`rememberSprayWallArchive`). A downloaded wall opened with no
   * signal is drawn from SQLite, which has no column for it, so without this an
   * archived wall would offer "set a climb" again the moment the phone went
   * offline. Only archived walls are stored, and the account boundary clears it.
   */
  offlineSprayWallArchiveV1: Record<string, RememberedSprayWallArchive>;
  /**
   * The spray walls this phone has already made available offline because the
   * signed-in climber owns them (`planOwnedSprayWallPins`), with the account it
   * did it for. A wall is pinned once: an owner who later turns it off keeps it
   * off. `null` until the first pin; cleared at the account boundary.
   */
  offlineOwnedSprayWallsV1: OwnedSprayWallPinLedger | null;
  /** Verified opened-wall identities; entries also remember explicit offline opt-outs. */
  offlineOpenedSprayWallsV1: { userId: string; walls: Record<string, string | null> } | null;
  /** Keep every board the user follows/uses available offline by default. */
  autoOfflineBoards: boolean;
  /**
   * The climber's deliberate "use only what's on this phone" switch (issue
   * #4862). Distinct from having no signal: nothing is wrong, the climber asked
   * for it, and it survives a relaunch — which is why it is a persisted setting
   * rather than the in-memory flag PR-A shipped.
   *
   * What it gates: the backend GraphQL/WS traffic and the sync engine. What it
   * does NOT touch: analytics, Sentry, OTA updates, the board-snapshot CDN and
   * sign-in — those are either tiny, already batched, or the one thing a
   * climber cannot recover from being cut off.
   *
   * Native only (Expo web has no toggle and no native storage behind it), and
   * reset on sign-out: a signed-out phone that stayed in offline mode would
   * show a login screen whose own requests are gated.
   */
  offlineMode: boolean;
  autoConnectBle: boolean;
  /**
   * MoonBoard "V2" BLE feature: also light each active hold's firmware-defined
   * neighbour LED (typically the hold above), dimmer, alongside its role
   * colour. See `MOONBOARD_V2_ADDITIONAL_LED_PREFIX` in
   * `@boardsesh/ble-protocol/moonboard`. No-op on Aurora boards.
   */
  moonboardLightAdjacentHolds: boolean;
  /** Add the assigned upper LED, dimmer, on Spraywalls with LEDs below or between holds. */
  spraywallLightAdjacentHolds: boolean;
  /**
   * Draw the MoonBoard's A-K column letters and 1-18 row numbers (1-12 on the
   * Minis) on the large boards: play, create, search by holds, the wall kiosk,
   * the long-press climb menu, the board-look step and the enlarged preview
   * (issue #6234). Display only; no effect on other boards or on the LEDs.
   */
  moonboardGridLabels: boolean;
  /**
   * Draw lit holds with the phone's graphics chip (the native Aura GPU overlay).
   * On by default. Off sends every board surface to the PNG renderer, for a
   * phone where the board flickers or stutters. It can only turn the GPU off:
   * the remote `aura-gpu-enabled` switch and rollout still decide whether the
   * GPU is used when this is on (`auraGpuRolloutEnabled`,
   * docs/rendering/gpu-climb-overlay-experiment.md). Read synchronously, so a board
   * never mounts on the GPU and then drops to PNG.
   */
  gpuAcceleration: boolean;
  /**
   * Always drive the wall: this phone drives the wall whenever it holds the board. While this phone's own
   * Bluetooth link holds the board (never a relay, never a wall with no
   * lights), it drives with no end (`DriveModeWatcher`, `startedBy: 'always'`),
   * so every climb picked lights, as after a swipe on the wall button. In a
   * crew only with In a session too on, on every board, MoonBoards included.
   * A tap on You are driving the wall stops it until the link drops or the
   * next Put on board; the switch itself never flips. Stop driving after doesn't apply
   * while it is on. Replaced the two switches Light the board when I tap a
   * climb and Light the board as I swipe (`settings/migrations.ts`). Off by
   * default.
   */
  alwaysDrive: boolean;
  /**
   * Stop driving after (2.7): how long a drive Put on board starts keeps
   * lighting. Right away (`off`, one climb, no drive), a 30 s, 45 s, 1, 2 or
   * 5 minute drive that each lit climb restarts, or Until I stop (an
   * open-ended drive). Every board, MoonBoards included. The key keeps its
   * first name so stored choices carry over. Read through
   * `sanitiseKeepLighting`. Until 2026-11 a MoonBoard had its own choice
   * (`moonboardPutOnBoardKeepsLighting`, Until I stop by default); that key
   * stays on disk, read by nothing, so an older bundle still finds it.
   */
  putOnBoardKeepsLighting: KeepLightingChoice;
  /**
   * "In a session too": Put on board drives in a crew session as well, when
   * this phone has the crew's board. Off, picks in a session stay previews.
   * Every board, MoonBoards included.
   */
  putOnBoardDrivesInSession: boolean;
  /**
   * "Disconnect Bluetooth when driving ends": when a drive ends because the
   * climber stopped it (the button, Turn off all lights), its time ran out, or
   * a crewmate's put-up ended it, this phone lets go of the board without
   * forgetting it, so the next Put on board reconnects. Replaced
   * auto-disconnect in 2.7 (`settings/migrations.ts`). Off by default.
   */
  disconnectWhenDrivingEnds: boolean;
  /**
   * One-shot: auto-disconnect's choices (the retired `autoDisconnectBle` and
   * `autoDisconnectTimeoutSeconds` keys) were carried into Stop driving after
   * and `disconnectWhenDrivingEnds`. Written once by `migrateAutoDisconnect`;
   * nothing else reads the old keys.
   */
  autoDisconnectMigrated: boolean;
  /**
   * A row tap on a playlist, a For You list or a setter's page loads that list
   * into the queue in place of what was there (the behaviour before F4, #6667).
   * Off (the default), the tap plays from the list and leaves the queue alone,
   * as every other list does. Read at the tap, never subscribed to.
   */
  playlistTapLoadsQueue: boolean;
  /**
   * The climbs list shows its grade row under the filter chips. Off until the
   * climber opens the row with the Grade chip; it then stays open, across
   * launches too, until the chip hides it again.
   */
  gradeRowShown: boolean;
  /**
   * The Climbs tab is the iOS 26 search tab: it sits apart at the right of the
   * bottom bar and carries a climb-name search field, like Apple Music's Search.
   * Off, Climbs is an ordinary tab and the name search lives in Filters. Only
   * the iPhone's Liquid Glass bar reads it (`useClimbsTabBarSearch`), once per
   * launch: a flip applies from the next start. On by default.
   */
  climbsTabBarSearch: boolean;
  /**
   * Rest timer (#5378) — the shape of the timer, not whether it is armed.
   * Arming is deliberately in-memory (see `rest-timer-store.ts`): a flag set
   * three weeks ago must never silently start moving someone's wall on app open.
   */
  restTimerTargetSeconds: number | null;
  /** Advance the queue (and so light the next climb) when the target lands. */
  restTimerAutoAdvance: boolean;
  /** `afterTick` re-anchors on every tick; `onTheMinute` holds a fixed cadence. */
  restTimerMode: RestTimerMode;
  /** Count only this climber's rests, independently of the session clock. */
  restTimerPersonal: boolean;
  /**
   * Count the rest down on the Lock Screen, in the Dynamic Island and in the
   * Android session notification (#6513). On by default: arming the timer is
   * already the opt-in, and arming never survives a cold start.
   */
  restTimerShowOnLockScreen: boolean;
  theme: 'system' | 'light' | 'dark';
  /**
   * Which tab an ordinary launch opens on. Read synchronously by
   * `getAppEntryTab()` (`lib/app-entry-route.ts`), which the tab navigator
   * evaluates once at module load, so a change applies from the next start and
   * never navigates on its own. Links, notification taps, onboarding and a
   * post-login return still open where they point. Per device, and it survives
   * sign-out: nothing at the account boundary clears this store.
   */
  startupScreen: StartupScreen;
  hapticFeedbackEnabled: boolean;
  /**
   * The rest timer's cue sound (#5395), read on every cue by `playRestTimerCue`.
   * Only binaries that can play a sound offer it (`isRestTimerSoundAvailable`);
   * everywhere else the cue is the haptic alone, whatever this says.
   */
  restTimerSound: boolean;
  /**
   * A cue on each of the rest's last seconds (#5396). Off, the timer gives the
   * one heads-up before an auto-advance it always gave. The on-screen countdown
   * shows either way.
   */
  restTimerCountdownCues: boolean;
  notifySessionInvites: boolean;
  notifyClimbComments: boolean;
  /** One-shot: the "kiosk setup lives on the big screen" hint has been seen on My gyms. */
  kioskHintSeen: boolean;
  /**
   * One-shot: the play drawer has explained that navigation is view-only while
   * board lighting is off for swipes/taps. Persisted because the setting behind
   * it is — an in-memory claim would re-explain it on every cold start.
   */
  browseNoticeSeen: boolean;
  /**
   * The climber said Not now to the board picker's Bluetooth card. From then on
   * the In range slot asks in one line with Allow Bluetooth instead of the card,
   * and never stops asking: a board can't be lit without Bluetooth. Per device;
   * survives sign-out.
   */
  pickerBluetoothNotNow: boolean;
  /** Show the live bottom-chrome geometry overlay (dev / preview / pr-channel only). */
  bottomChromeDiagnostics: boolean;
  /**
   * Crowdsourced QA: automatically offer the PR picker or current preview's
   * brief on a cold start. Opt-in because the manual Previews entry stays
   * available without interrupting every launch.
   */
  qaPromptOnLaunch: boolean;
  /**
   * Crowdsourced QA: the `<branch>:<updateId>` whose test plan has already been
   * shown on launch. Keyed on the bundle, not the branch, so the author's next
   * push to the same PR shows the brief again — that is a different thing to
   * test. Null until a tester surfs onto a preview.
   */
  qaBriefSeenKey: string | null;
  /**
   * Crowdsourced QA: the `<branch>:<updateId>` a verdict has been filed for.
   * Load-bearing, not just tidy: leaving a preview usually answers
   * `nothing-to-load` (production is not newer than a fresh `pr-N` bundle), so
   * the tester keeps running the preview until production publishes again. Without
   * this the gate would re-prompt and the drawer would keep offering to finish
   * testing something already signed off.
   */
  qaVerdictSubmittedKey: string | null;
  /**
   * "Get updates early": what the climber asked for, and nothing more. Whether
   * the phone is actually on the early-updates OTA branch is `otaPinnedBranch`;
   * the two differ while a switch is waiting for a network or for the server to
   * have an early update for this binary. Per device, not per account: the
   * header override behind it is device-wide too.
   */
  earlyUpdates: boolean;
  /**
   * The OTA branch this app last pinned (`xprem-branch`), or null for the
   * build's own channel. A record, because expo-updates cannot read the
   * override back. `pr-beta` here also means an update downloaded under that
   * pin is on disk; `pr-<n>` / `pr-staging` mean a tester's preview owns the
   * header and early updates must leave it alone. Written only by `qa-surf.ts`.
   */
  otaPinnedBranch: string | null;
  /**
   * A no-reload branch switch is under way: the header override has been
   * written to `to` and the outcome is not known yet. Cleared when the switch
   * finishes either way, so finding it at launch means the app was killed in
   * between, with the override left on `to`.
   */
  otaPinSwitchInFlight: { to: string | null } | null;
  /**
   * The server switched branch surfing off and the unpin it asks for could not
   * be completed yet. The launch sync retries it, for a member's pin and a
   * tester's preview pin alike. Cleared by a completed leave or a deliberate surf.
   */
  otaLeaveOwed: boolean;
  /**
   * A leave was refused because the update the regular track serves is already
   * on disk under the pin's stamp and cannot be restamped. Holds that update's
   * id, so the attempt is not repeated until a different update is running.
   */
  otaLeaveBlockedUpdateId: string | null;
  /**
   * What a climb list row shows: the climber's switches, as overrides on the
   * shipped defaults, plus what the two older AsyncStorage keys were last known
   * to hold. `null` until the first change or the first read of those keys. In
   * this store, not AsyncStorage, because a switch changes the row's geometry and
   * that has to be known before first paint.
   *
   * Read and written ONLY by `lib/climb-row-display-preference.ts`, which keeps
   * its own snapshot. Rows must not `useSetting` this key: every settings write
   * hands an object-valued key a new identity, and every mounted row would
   * re-render. Bump the `V1` suffix on an incompatible shape change.
   */
  climbRowDisplayV1: StoredClimbRowDisplay | null;
  /**
   * One or two columns in the Climbs list where the list is wide enough for two
   * (a regular-width iPad). Read through `useClimbListLayout`, which sanitises it.
   * In this store, not AsyncStorage, so the choice is read synchronously on the
   * list's first render. The list's width is measured after that render, and a
   * first guess that turns out wrong changes the column count once.
   */
  climbListLayout: ClimbListLayoutPreference;
  /**
   * Legacy first/last-only player buttons (#7000), retained for OTA rollback.
   * Imported by the V3 preference store only while V3 is physically absent;
   * newer bundles do not overwrite this record. `boardControl` carries the
   * Lightbulb choice alongside the old order and switches.
   */
  playerButtonsV2: (SectionLayoutRecord & { readonly boardControl?: string }) | null;
  /**
   * Four customizable positions around Log, or two ends when Previous and next
   * is on. V2 is imported once and retained for rollback; an explicit V3 `null`
   * means today's defaults and must never import V2 again. Only the player
   * buttons preference store reads or writes this record.
   */
  playerButtonsV3: (SectionLayoutRecord & { readonly boardControl?: string }) | null;
  /** Player buttons including Play next. V3/V2 are imported once and retained for rollback. */
  playerButtonsV4: (SectionLayoutRecord & { readonly boardControl?: string }) | null;
  /**
   * Player buttons with the Climb later bookmark in the heart's place (#6002).
   * V4/V3/V2 are imported once and retained for rollback.
   */
  playerButtonsV5: (SectionLayoutRecord & { readonly boardControl?: string }) | null;
  /** The MiniPlayer's buttons while they had a heart. Imported once by V2 and retained for rollback. */
  miniPlayerButtonsV1: SectionLayoutRecord | null;
  /**
   * The MiniPlayer's buttons (#6940): their order and switches, `null` while they
   * match the defaults. Read and written ONLY through `miniPlayerButtonsStore`
   * (`lib/mini-player-buttons-preference.ts`); never `useSetting` this key. In
   * this store, not AsyncStorage, because the bar has to be right on its first frame.
   */
  miniPlayerButtonsV2: SectionLayoutRecord | null;
  /** The Logbook card's "Compare tries" row. Only offered in an app with the video player. */
  logbookCompareOfferShown: boolean;
  /** The video editor's tabs. `null` while they match the defaults. ONLY through `editorTabsStore`. */
  videoEditorTabsV1: SectionLayoutRecord | null;
  /** The buttons beside a video posted here. `null` while they match the defaults. ONLY through `videoRailStore`. */
  videoRailButtonsV1: SectionLayoutRecord | null;
  /** What is on a video before anything is added. Read through `sanitiseFirstSticker`. */
  videoFirstSticker: FirstSticker;
  /** The player's ⏮ and ⏭. Off frees their slots for other actions; swiping still moves. */
  playerPreviousNext: boolean;
  /** The mirror's best result at this angle, drawn on the player's Mirror button. On by default. */
  playerMirrorBadge: boolean;
  /** Where the player's controls block sits. Read through `sanitisePlayerButtonsPosition`. */
  playerButtonsPosition: PlayerButtonsPosition;
  /**
   * Which Home sections show, and in what order (#6289). `null` means the
   * defaults, today's Home, so a climber who never customised follows a later
   * release's defaults. In this store because Home must know it before its first
   * frame: a hidden section is never mounted, so its queries never start.
   *
   * Read and written ONLY by `homeSectionsStore` (`lib/home-sections.ts`), which
   * keeps its own snapshot. Per device; it survives sign-out.
   */
  homeSectionsV1: SectionLayoutRecord | null;
  /** The one-scroll Profile's sections (#8682), as `homeSectionsV1`. Only `profileSectionsStore` reads or writes it. */
  profileSectionsV1: SectionLayoutRecord | null;
  /** `userId:year` pairs whose year recap card was closed here, newest last, capped (`lib/profile-summary/year-recap-promo.ts`). */
  profileYearRecapCardDismissed: string[];
  /**
   * Customize Home's "Your logbook import" switch: the card while an import
   * copies and once it lands. Only offered with `logbook-import-onboarding` on.
   */
  homeLogbookImportCardShown: boolean;
  /**
   * Customize Home's "Your year recap" switch: Home's copy of the December and January year card
   * (`lib/home-notices.ts`). Only offered with `profile-summary` on. Closing the card itself is the
   * per-year record in `profileYearRecapCardDismissed`, shared with the Profile.
   */
  homeYearRecapCardShown: boolean;
  /**
   * Which Discover shelves show, and in what order (#6726). `null` means the
   * defaults. In this store for the same reason as Home's: a hidden shelf never
   * mounts, so its queries never start. Read and written ONLY by
   * `discoverSectionsStore` (`lib/discover/discover-sections.ts`).
   */
  discoverSectionsV1: SectionLayoutRecord | null;
  /**
   * How wide Discover looks on each board (#8387): an entry per board the
   * climber widened, newest first, capped. A board on its own layout (the
   * default) has no entry. Read and written ONLY by
   * `lib/discover/discover-scope.ts`.
   */
  discoverScopesV1: { entries: StoredDiscoverScope[] } | null;
  /**
   * What the climber last searched for or opened from Discover's playlist
   * search (#8387): queries, playlists and climbers, newest first, capped at a
   * handful. Per device and never synced or logged. A search can be someone's
   * name, so sign-out clears it (`auth-provider`). Values are validated on read
   * (a bare string from the first preview builds reads as a query). Read and
   * written ONLY by `lib/discover/playlist-search.ts`.
   */
  playlistSearchRecentsV1: StoredPlaylistSearchRecent[] | null;
  /**
   * The sort a climber last picked inside each playlist (#6651), newest first
   * and capped at 100 lists. A playlist on its own order has no entry, and
   * Random is kept without its seed so every visit is a new shuffle. Filters
   * are never remembered. `null` until the first non-default sort.
   *
   * Read once per screen mount with `getSetting`, written only by
   * `lib/playlists/playlist-sort-memory.ts`; never `useSetting` this key.
   */
  playlistSortsV1: { entries: StoredListSort[] } | null;
  /**
   * One-shot: the sort remembered for the old liked list was carried to Climb
   * later (`migrateLikedListSort`). Nothing else reads or writes it.
   */
  likedListSortMigrated: boolean;
  /**
   * "Show support asks" in Settings › General. Off hides the Support Boardsesh
   * row in Account and the monthly card on Home. Only offered where those can
   * show at all (`useDonationLinksAllowed`). Per device; survives sign-out.
   */
  supportAsksShown: boolean;
  /**
   * Whether a launch may hold a place for the Support Boardsesh row, dimmed,
   * while it asks if this phone can show it. The last answer, or `false` once
   * Account opened with no answer yet; `null` before either. It never makes a
   * link tappable. Read with `getSetting` and written only by
   * `lib/support-asks.ts`. Per device; survives sign-out.
   */
  supportRowExpected: boolean | null;
  /**
   * The calendar month (`YYYY-MM`) the Home support card was last closed or
   * tapped in; it stays hidden for the rest of that month. `null` until the
   * first close. Read with `getSetting` on Home's mount and written only by
   * `useSupportCard` (`lib/support-asks.ts`); never `useSetting` this key.
   */
  supportCardV1: SupportCardRecord | null;
  /**
   * When the "See gyms near you" card may ask for location again (epoch ms).
   * "Not now" on any surface sets it 14 days out, so a no in the picker also
   * quiets the gym map. `null` until the first "Not now". Read and written
   * only through `lib/location-ask.ts`. Per device; survives sign-out.
   */
  locationAskSnoozedUntil: number | null;
  /**
   * The accounts already shown the MoonBoard logbook import invite on
   * this install, newest last and capped (`lib/moonboard-import/moonboard-import-invite.ts`).
   * Written before the invite opens, so a dismissal, a link or a force-quit all
   * count as seen. Kept through sign-out, so signing back in does not ask again.
   */
  moonboardImportInviteSeenBy: string[];
  /**
   * The MoonBoard logbook import requests whose finished copy this install has
   * already refreshed the logbook, playlists and favorites for, newest last and
   * capped (`lib/moonboard-import/moonboard-import-completion.ts`). A request id
   * is random per request and belongs to one account, so the record needs no
   * account id and is kept through sign-out.
   */
  moonboardImportRefreshedRequestIds: string[];
  /**
   * The accounts whose MoonBoard logbook import was last seen under way on this
   * install, newest last and capped (`lib/moonboard-import/moonboard-import-under-way.ts`).
   * At launch or sign-in, only an account listed here reads the import status,
   * so a copy still running after a relaunch is followed to the end. Account ids
   * only; kept through sign-out.
   */
  moonboardImportUnderWayFor: string[];
  /**
   * The "Share it?" card on an owner's private playlist (#8387): which
   * playlists it has shown on and how many times the climber said Not now, per
   * account, newest last and capped. Written when the card shows, so a
   * force-quit still counts it as asked. Read and written only through
   * `lib/playlists/playlist-publish-nudge.ts`. Kept through sign-out.
   */
  playlistPublishNudgeV1: { accounts: PlaylistPublishNudgeAccount[] } | null;
  /** No logbook offer read for this account before `until` (epoch ms); see logbook-offer-snooze.ts. */
  logbookOfferNoneUntilV1: { userId: string; until: number } | null;
};

export type SettingsKey = keyof AppSettings;
