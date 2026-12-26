// The catalog of flags the app knows about, split out of
// feature-flags-provider.tsx (which re-exports it) so the provider stays under
// the file-length cap. See FeatureFlagDefinition for the fields.
import { QUANTUM_BOARD_FLAG } from '@boardsesh/board-config/capabilities';
import { AURA_GPU_FLAG } from '../lib/board-render/gpu-rollout';
import type { FeatureFlagDefinition } from './feature-flag-definition';

// The catalog of flags the app knows about. It drives the live PostHog read and
// the tester-only Feature Flags settings screen (which lists every entry here).
// Add a flag once, here, and it shows up in both. Labels/descriptions are
// tester-facing English only — this never reaches a non-tester surface.
export const FEATURE_FLAG_DEFINITIONS = [
  {
    key: 'short-share-links',
    label: 'Short public links',
    description: 'Share public links on bse.sh. Off or unresolved keeps the full link. Existing links always open.',
    defaultEnabled: false,
  },
  {
    key: 'attempt-personal-storage',
    label: 'Personal video storage',
    description: 'Offer opt-in iCloud Drive or a user-selected Android folder for My attempts.',
    defaultEnabled: false,
  },
  {
    key: 'attempt-publish',
    label: 'Review a private send for beta',
    description: 'Offer the hosted editor only on a selected send. Requires posting access and the local cutter.',
    defaultEnabled: false,
  },
  {
    key: 'hosted-beta',
    label: 'Videos on climbs',
    description:
      'Watch the videos climbers posted here on climbs and profiles, and post one from + on Beta Videos (#9083). Needs a build with the video player. The server decides who may watch and who may post.',
    defaultEnabled: false,
  },
  {
    key: 'compare-tries',
    label: 'Compare tries',
    description:
      'Two videos from the phone side by side or as a ghost, lined up on the same moves (#9043). Adds "Compare tries" to the Logbook card for a week after a log and Settings › Videos. Nothing is uploaded. Needs a build with the video player; older builds and the web never show it. A POSITIVE rollout flag: unresolved or off hides every way in.',
    defaultEnabled: false,
  },
  {
    key: QUANTUM_BOARD_FLAG,
    label: 'Quantum Board',
    description: 'Show Quantum Board in board discovery and setup. Off or unresolved keeps it hidden.',
    defaultEnabled: false,
  },
  {
    key: 'app-workouts',
    label: 'Partner workouts',
    description: 'Open a planned session from a connected app and read back the results.',
    defaultEnabled: false,
  },
  {
    key: AURA_GPU_FLAG,
    label: 'Aura GPU rendering',
    description:
      'Emergency switch: false uses PNG everywhere. Unresolved preserves Homewall. The versioned payload enables catalogue families individually; disabledFamilies overrides enabledFamilies.',
    defaultEnabled: true,
  },
  {
    key: 'privacy-consent-step-kill',
    label: 'Privacy step kill switch',
    description: 'Suppresses the privacy step and disables product analytics.',
    defaultEnabled: false,
  },
  {
    key: 'personal-grades',
    label: 'Personal grades',
    description:
      "Default for 'Use my grades' (More -> Display options): show the grade you gave a climb instead of the crowd's, and filter/sort by it. Only the default — an explicit choice in that setting always wins.",
  },
  {
    key: 'board-link-onboarding-step',
    label: 'Onboarding board-account link step',
    description:
      'Offer to link a supported board account after the first-run board pick. Off or unresolved skips the extra step.',
  },
  {
    key: 'kilter-oauth-linking',
    label: 'Kilter account linking',
    description: 'Show the Kilter username/password sign-in card in Integrations.',
  },
  {
    key: 'logbook-grouping-kill',
    label: 'Disable logbook grouping',
    description: 'Emergency kill switch: fall back to flat logbook entries if day-scoped repeat grouping misbehaves.',
  },
  {
    key: 'logbook-sessions',
    label: 'Logbook sessions',
    description:
      'Group the Logbook under the session each climb was logged in: a pinned header per session, a summary card, then its climbs. Off or unresolved keeps the day dividers.',
    defaultEnabled: false,
  },
  {
    key: 'cross-angle-stats',
    label: 'Cross-angle climb stats',
    description:
      "Show climbs whose grade and sends live at a different angle, ranked on that angle's real send count and marked with it, instead of burying them under every climb set at the angle you are browsing. Not read on Woods, which has its own Other angles switch in the climb filters, off by default. Does nothing unless the backend's CROSS_ANGLE_STATS_BOARDS env var names the board, and production leaves it unset: on a large catalogue the query loses its index-ordered early exit and costs ~0.9 s on MoonBoard and ~5.6 s on Kilter, measured on production (#5412). It is here to test the behaviour against a dev backend, not to roll out.",
  },
  {
    key: 'garmin-watch',
    label: 'Garmin watch',
    description: 'Show the "Pair a Garmin watch" row in More. Off until the Connect IQ watch app ships.',
  },
  {
    key: 'boardsesh-grade',
    label: 'Boardsesh grade',
    description:
      'Show the data-science "Boardsesh grade" section in the play drawer (cross-board grade, confidence tier, send counts). Off hides the section.',
  },
  {
    key: 'anonymous-climb-view-kill',
    label: 'Disable the anonymous climb view',
    description:
      'Emergency kill switch: send signed-out visitors on app.boardsesh.com climb URLs back to the login wall instead of rendering the read-only climb. Web export only — native never serves those routes signed-out.',
  },
  {
    key: 'observe-dispatch-enabled',
    label: 'Observe telemetry dispatch',
    description:
      'Emergency kill switch for first-party Observe diagnostics. Off disables SDK dispatch of metrics, logs and error reports to updates.boardsesh.com. The Analytics choice does not control diagnostics. Manifest polling and OTA updates are unaffected.',
  },
  {
    key: 'observe-sample-rate',
    label: 'Observe sample rate',
    description:
      'Fraction of installations that dispatch Observe telemetry. Deterministic per install, so the sampled cohort is stable across launches. Ships at 1 (everyone); lower it here if ClickHouse volume needs cutting without a store release.',
    variants: ['1', '0.5', '0.25', '0.1', '0'],
  },
  {
    key: 'shared-session-browse',
    label: 'Preview-first shared sessions',
    description:
      'In a session with 2+ climbers, swipes and climb-list taps browse instead of writing the shared queue and lighting the wall; "Put on board" becomes the one commit. Off = every gesture lights the wall as it always did.',
  },
  {
    key: 'queue-now-slot',
    label: 'Current climb outside the queue',
    description:
      "F3 (#6666). Opening a climb puts it on the wall without copying it into Up next; History, Now and Up next stay apart, and a History row's long-press offers Replay from here. In a session it also needs the backend to serve the Now slot fields (a probe on every connect); otherwise the phone stays on today's documents and reducer. A POSITIVE flag: off or unresolved is today's behaviour. Takes effect on the next session join or reconnect.",
  },
  {
    key: 'stale-current-hold-kill',
    label: 'Disable the stale-climb hold',
    description:
      'Emergency kill switch for the #4979 hold (F3, docs/product/current-climb-outside-queue.md section 6): when the climb on the wall has not changed for 4 hours, connecting a board keeps it dark and the wall button reads Put on board. With it on, connecting lights that climb as before. Unresolved reads as enabled.',
  },
  {
    key: 'android-notification-bokeh-kill',
    label: 'Disable the Android bokeh session card',
    description:
      'Emergency kill switch for the Android lock screen card (#7327). With it on, the app stops sending the card payload and the notification goes back to the classic layout on its next update. Unresolved reads as enabled.',
  },
  {
    key: 'moonboard-wide-angles',
    label: 'MoonBoard wide angles',
    description:
      'Offer the full 0-70° MoonBoard angle range (matching Kilter/Tension) in angle pickers instead of just the 25°/40° Moon Climbing grades. Nothing server-side enforces the narrow range, so this is purely a UI rollout control.',
  },
  {
    key: 'backend-outage-detection',
    label: 'Backend outage detection',
    description:
      'Probe /health/db when requests fail and fail fast while the server is unreachable. Kill switch: set to false.',
  },
  {
    key: 'interactive-request-deadline',
    label: 'Interactive request deadline',
    description:
      'Abort interactive GraphQL requests after 20 s so a hung server cannot pin a screen. Kill switch for marginal networks: set to false (sync keeps its own 30 s).',
  },
  {
    key: 'donation-links-v2',
    label: 'Donation links',
    policyControlled: true,
    description:
      'POLICY-CONTROLLED: an on-device override is ignored in production builds, so this row does nothing on a store binary — PostHog decides. Turn the Acknowledgements support text into a tappable link to boardsesh.com/support. A POSITIVE rollout flag — unresolved reads as off, which renders the compliant unlinked text. On a phone the app only ever shows the link on an iPhone whose App Store storefront is USA (read natively); Android always gets the unlinked text whatever this flag says. The Expo browser app ignores this flag and has its own, donation-links-web-kill. Rolled out to everyone with no conditions. The -v2 suffix keeps older Android bundles, which read the old donation-links key and still carried an Android branch, off: never create that old key.',
  },
  {
    key: 'donation-links-web-kill',
    label: 'Donation links kill switch (browser app)',
    description:
      'Emergency kill switch for support asks in the Expo browser app at /app, which no store rule covers and so ignores donation-links-v2. On hides the Support Boardsesh row in Account and turns the Acknowledgements link back into unlinked text, without a deploy. Native builds never read it. Unresolved reads as enabled.',
  },
  {
    key: 'directory-reports',
    label: 'Report a problem on boards and gyms',
    description:
      'Report a problem on a board or gym listing, the report review sheet for creators and gym staff, "About this board" in the Climbs menu, and the explainers on the board and gym edit screens. The same PostHog flag gates the backend (docs/product/directory-reports.md): turn it on with a plain 100% release once this build is out. A POSITIVE rollout flag: unresolved or off shows none of it.',
    defaultEnabled: false,
  },
  {
    key: 'directory-setup-suggestions',
    label: 'Suggest the right setup on "Set up wrong"',
    description:
      'Layout, size, holds and angle menus on a "Set up wrong" report, the "Climb it now" step when the change applied, "Use this setup" on the report review sheet, and Undo on the climber-change notice. Sits on top of directory-reports. The same PostHog flag gates the backend (docs/product/directory-reports.md, "The directory-setup-suggestions flag"): turn it on with a plain 100% release once this build is out. A POSITIVE rollout flag: unresolved or off shows the plain note field.',
    defaultEnabled: false,
  },
  {
    key: 'moonboard-logbook-import',
    label: 'MoonBoard logbook import',
    description:
      'The once-only "Bring your MoonBoard logbook, favorites and lists over" invite for a signed-in climber whose active board is a MoonBoard, the connect-and-copy screen it opens, and the MoonBoard card\'s "Bring it all over" button in Connected apps, which replaces "Request your data" (the email to Moon Climbing). The same PostHog flag gates the backend (docs/backend/moonboard-migration.md): turn it on with a plain 100% release once the import runs. A POSITIVE rollout flag: unresolved or off keeps today\'s card and shows no invite.',
    defaultEnabled: false,
  },
  {
    key: 'logbook-import-onboarding',
    label: 'Bring your logbook',
    description:
      'The "Bring your logbook" onboarding: the once-only offer, the import list it opens, the Home card while an import copies and after it lands, the four-page replay of the logbook that arrived, and the "Sent on {Brand} before Boardsesh?" card on Progress and the one-scroll Profile. The same PostHog flag gates the backend. The grade dot strip under 12 sends ships without it. A POSITIVE rollout flag: unresolved or off is today\'s app.',
    defaultEnabled: false,
  },
  {
    key: 'add-board-wizard',
    label: 'Add a board wizard',
    description:
      "The + opens one \"Add a board\" wizard: Where's the board? (at a gym, at home, a spray wall), then the gym map and the gym's boards, or the board type tiles, then the restyled Set up screen. A gym page's Set up a board opens on the gym's boards, and first run's At home opens the board type tiles. Replaces create-board-gym-first. The builder sends the server's existing-wall check whatever this flag says. A POSITIVE rollout flag, rolled out by percentage: unresolved or off keeps the + menu (Set up a board, Add a Spraywall, Find a gym) and the old builder.",
    defaultEnabled: false,
  },
  {
    key: 'climb-moderation-kill',
    label: 'Disable climb reporting + moderation',
    description:
      'Emergency kill switch: hides climb and spray-wall reporting, the Moderation entry and review surfaces, and community moderation status. Unresolved reads as enabled; spray reporting and review wait for resolution.',
  },
  {
    key: 'active-board-follow-heal-kill',
    label: 'Disable the active-board follow heal',
    description:
      'Emergency kill switch: stops the app silently following the board it launched on when that board is neither yours nor followed (#5654). The heal waits for flags to resolve before it runs, so turning this on takes effect on the next launch without an OTA. Unresolved reads as enabled.',
  },
  {
    key: 'connectivity-banner-kill',
    label: 'Disable the connectivity banner',
    description:
      'Emergency kill switch for the bottom "No signal / server trouble / Back online" banner, which never painted from 2.2.0 until #5654 woke it up. Hides the banner only: outage detection and the fail-fast path keep running (that is backend-outage-detection). Unresolved reads as enabled.',
  },
  {
    key: 'qa-tester-gate-kill',
    label: 'Disable the QA launch prompt',
    description:
      'Emergency kill switch for the tester-only launch prompt that offers a PR preview or shows the brief for the running one. Dormant from 2.2.0 until #5654. The More-tab QA rows stay. Unresolved reads as enabled, but the gate waits for flags to resolve before it pushes.',
  },
  {
    key: 'send-recovery-gate-kill',
    label: 'Disable the recovered-sends notice',
    description:
      'Emergency kill switch for the one-time "sends we lost are on their way" notice (#5335), dormant from 2.2.0 until #5654. The sends themselves are requeued by the schema migration either way, and the notice stays owed in the database while this is on. Unresolved reads as enabled, but the gate waits for flags to resolve before it pushes.',
  },
  {
    key: 'first-board-picker-kill',
    label: 'Disable the first-board picker',
    description:
      'Emergency kill switch for the board picker the launch gate opens by itself for a new account (at most 7 days old) with no board (#5654). With it on, the gate logs would_present and opens nothing; Find my board and every other way into the picker keep working. Unresolved reads as enabled, but the gate waits for flags to resolve before it pushes.',
  },
  {
    key: 'picker-auto-scan-kill',
    label: 'Stop the board picker scanning by itself',
    description:
      "Emergency kill switch for the board picker's In range slot scanning over Bluetooth on open. With it on, the slot waits for a tap on its Scan button instead; nothing else changes, and the Bluetooth question is still only asked from a tap. Unresolved reads as enabled.",
  },
  {
    key: 'no-board-preview-kill',
    label: 'Disable the no-board climbs preview',
    description:
      'Emergency kill switch for the read-only climbs preview Climbs shows an account with no boards. With it on, everyone with no board bound gets the "Pick your board" placard again; Find my board and the picker keep working, and the exposure event keeps firing. Unresolved reads as enabled, but Climbs waits for flags to resolve before it swaps the placard for the preview.',
  },
  {
    key: 'first-connect-cta-kill',
    label: 'Disable the connect step',
    description:
      'Emergency kill switch for the connect-step test (#5654): the "Light climbs on" card on Climbs and the one-time "Connected to" confirmation (the play view pill went in #7000: its Connect board button does that job for everyone). With it on, no new account is enrolled and everyone already enrolled stops seeing the card. Unresolved reads as enabled; the gate waits for flags to resolve before it enrols anyone.',
  },
  {
    key: 'first-connect-cta-arm',
    label: 'Force the connect-step arm (QA)',
    description:
      'QA only. Puts the signed-in account in the treatment (the Climbs card) or control arm of the connect-step test, whatever its age, build or app version, and starts this phone from a clean slate as if it had never connected. Takes effect right away. Only the on-device choice here counts; a PostHog value for this key is ignored. Forced exposures are tagged arm_forced and left out of the analysis. Default lets the account hash decide.',
    variants: ['treatment', 'control'],
  },
  {
    key: 'tab-bar-hide-on-scroll-kill',
    label: 'Keep the Android tab bar in place',
    description:
      'Kill switch for hide-on-scroll on Android phones: scrolling down a tab slides the tab bar away and drops the MiniPlayer card to the bottom; scrolling up brings it back. With it on, the bar sits below the screen, opaque, and never moves, exactly as before. Also the QA switch for comparing the two. Unresolved reads as enabled.',
  },
  {
    key: 'player-swap-look-kill',
    label: 'Plain climb swap on the player board',
    description:
      "Kill switch for the player board's swap look: dragging dims the old holds into standby rings from the edge the next climb comes from and shows the next climb as faint halos behind that front; letting go fills them in along the same sweep. With it on, the board swaps climbs exactly as before, a plain fade. Also the QA switch for comparing the two; it takes effect on the open board. Older builds, Reduce Motion and Differentiate Without Color always get the plain fade. Unresolved reads as enabled.",
  },
  {
    key: 'png-wall-fade-kill',
    label: 'Slide the player board without the GPU',
    description:
      "Kill switch for the player board's still wall when it draws pictures instead of the GPU board (older builds, no GPU, playback, or the GPU board switched off in Settings › Board): the wall stays put, dragging dims the climb to 40%, and letting go brings the next climb up from 40% to full. Reduce Motion gets a quick dissolve. With it on, the whole board slides from climb to climb as before. Also the QA switch for comparing the two; it takes effect on the open board. Unresolved reads as enabled.",
  },
  {
    key: 'early-updates',
    label: 'Early updates',
    description:
      'The "Get updates early" switch in More: a phone that turns it on gets every merge to main ahead of the daily stable release. A POSITIVE rollout flag, not a kill switch, because it has to ship hidden: with no value at all the row is hidden and nobody is moved. Turning it off in PostHog after climbers joined hides the row, moves them back to the regular track at their next online launch and keeps their choice, so they rejoin when it is turned on again.',
  },
  {
    key: 'sheet-keyboard-calibration',
    label: 'Sheet keyboard calibration (QA)',
    description:
      'QA only, iPhone and iPad. Draws a black box of numbers at the top of every sheet with a pinned bar or header, such as Log a tick, to show where the keyboard really sits under a sheet (#5964). Open the sheet and screenshot the box, tap a text field and screenshot it again. It only measures: buttons and padding stay exactly as they are. Off by default.',
    defaultEnabled: false,
  },
  {
    key: 'wall-swipe-to-drive',
    label: 'Swipe the wall button to drive',
    description:
      "Swipe the player's wall button left to drive the wall (#7113): connect, light the climb, and light every climb picked after it, in a crew too. With it on the button shows ‹‹ chevrons, the frost peeks in once (in up to 3 sessions), the screen-reader action \"Light every climb\" appears, and the board sheet gets a Light every climb row. It also gates Put on board's timed drive (2.7) and Always drive the wall's always-on drive: off, Put on board lights one climb, nothing drives the wall, and every pick is a preview. A POSITIVE rollout flag: unresolved or off is the button with no swipe. Dev builds read it as on unless it is set to off here.",
  },
  {
    key: 'profile-summary',
    label: 'One-scroll Profile',
    description:
      "Replaces the Profile tab's five sub-tabs with one scroll (#8682): a hero with this month's days and sends, top sends, grades, months, climbing days, and the latest logbook entries and sessions. One scope pop-up drives every number. Sections can be hidden and reordered. A Logbook button in the bar opens the full logbook, old sub-tab links open where that content lives now, and other climbers' profiles use the same page. Off or unresolved keeps the sub-tabs exactly as they are. A launch draws the Profile it drew last until this launch's flags answer.",
    defaultEnabled: false,
  },
  {
    key: 'gym-picks-kill',
    label: 'Disable gym picks',
    description:
      'Kill switch for the "New here?" lists a gym\'s staff pick (#8915): on, the gym page shelf, its + card and Edit, and the restore row in the gym page menu all disappear, and the picks are not fetched. Off or unresolved shows them.',
  },
  {
    key: 'gym-picks',
    label: 'Gym picks editing',
    description:
      'Lets gym staff pick lists for "New here?" (#8915): the + card and Edit on the gym page. Mirrors the backend flag of the same name, which refuses the list options and the save while off. Off or unresolved: staff still see their gym\'s picks, with no + card and no Edit.',
    defaultEnabled: false,
  },
  {
    key: 'wall-frost-motion',
    label: 'Moving frost on the driving wall button',
    description:
      "While you drive the wall, the wall button's frost is drawn by a native GPU shader: its lights breathe slowly and slide to the next climb's holds on Next. iOS and Android 13+ builds with the native module; older Android versions, the web and older binaries keep the still frost. Reduce Motion keeps it still too. A POSITIVE rollout flag: unresolved or off is today's still frost. Dev builds read it as on unless it is set to off here.",
  },
  {
    key: 'gym-comps',
    label: 'Gym comps',
    description:
      'Comps on the gym page (#8916): the Comps section, and for gym staff the setup screens (comp, categories, climbs from a playlist, roster, judges). The backend has its own gym-comps flag; with that off the section stays empty and setup writes are refused. A POSITIVE rollout flag: unresolved or off hides everything comp-related.',
    defaultEnabled: false,
  },
  {
    key: 'gym-finder-v2',
    label: 'Full-screen gym map',
    description:
      "The new gym map (#8961): Home's Find a gym and Gyms you run open a full-screen map of every listed gym, with board-letter pins, a panel you drag or tap between three heights, and a place card per gym with where each board's setup came from. iOS only for now: Android's map markers can't take the pin colours yet, so Android and the web keep today's gym map. Off or unresolved keeps today's gym map.",
    defaultEnabled: false,
  },
  {
    key: 'video-links',
    label: 'Imported videos stay in Photos',
    description:
      "Import videos in a session review and in My attempts saves a link and a small picture instead of a copy. Needs a build with the new video module; older builds keep copying. Off only stops new links: videos that are linked already keep playing, and copies are never changed. A POSITIVE rollout flag: unresolved or off is today's copying.",
    defaultEnabled: false,
  },
] as const satisfies readonly FeatureFlagDefinition[];

// The literal key union (e.g. `'garmin-watch'`), preserved via the
// `as const` above so a typo in a catalog key is a compile error instead of
// silently widening to `string`.
export type FeatureFlagKey = (typeof FEATURE_FLAG_DEFINITIONS)[number]['key'];
