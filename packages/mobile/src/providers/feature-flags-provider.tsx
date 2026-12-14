import { QUANTUM_BOARD_FLAG } from '@boardsesh/board-config/capabilities';
// FeatureFlagsProvider — mirrors `packages/web/app/components/providers/feature-flags-provider.tsx`.
// Mobile reads live PostHog flags when the SDK is available, accepts an
// optional `flags` prop as a local/dev/emergency override, and falls back to an
// empty bag.
//
// Typed as `Record<string, boolean | string | undefined>` (vs web's old
// `Record<string, never>` which made `useFeatureFlag` resolve to `never` and
// was therefore unusable). Consumers can call
// `useFeatureFlag('foo')` and get a `boolean | string` back; the live value is
// undefined when PostHog has no value.
//
// A definition may still declare `variants` — the tester-only Feature Flags
// screen renders those as a select instead of On/Off, and `readPosthogFeatureFlags`
// keeps a declared variant string verbatim. `observe-sample-rate` is the one
// the app reads today (see use-observe-runtime-config.ts); the two before it
// (`board-render-mode-default`, `board-glow-falloff`) were retired for 2.4, when
// the board drawing and its glow falloff became plain user settings rather than
// rollout controls — which is when the `variants` property itself was dropped
// from the definition type and had to be restored here.

import { createContext, useContext, useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import {
  readPosthogFeatureFlagSnapshot,
  readPosthogFeatureFlagsRequestId,
  subscribePosthogFeatureFlags,
} from '../lib/analytics';
import { useFeatureFlagOverrides, type FeatureFlagOverrides } from '../lib/feature-flag-overrides';
import { isDevBuild } from '../lib/is-dev-build';
import { climbOverlayGpuApiVersion } from '../lib/board-render/gpu-native-capability';
import { useSetting } from '../settings';
import { isOfflineDownloadsEnabled } from './offline-downloads-enabled';
import {
  AURA_GPU_FLAG,
  DEFAULT_AURA_GPU_ROLLOUT,
  parseAuraGpuRollout,
  auraGpuRolloutEnabled,
  type AuraGpuRollout,
} from '../lib/board-render/gpu-rollout';

export type FeatureFlags = Record<string, boolean | string | undefined>;

const DEFAULT_FEATURE_FLAGS: FeatureFlags = {};
// The catalog of flags the app knows about. It drives the live PostHog read and
// the tester-only Feature Flags settings screen (which lists every entry here).
// Add a flag once, here, and it shows up in both. Labels/descriptions are
// tester-facing English only — this never reaches a non-tester surface.
export type FeatureFlagDefinition = {
  key: string;
  label: string;
  description: string;
  /** Shipped boolean default, also displayed by the tester override screen. */
  defaultEnabled?: boolean;
  /**
   * Declares this a multivariate flag: PostHog resolves it to one of these
   * strings (or nothing, when unresolved) instead of a boolean. Omit for a
   * plain on/off flag.
   */
  variants?: readonly string[];
  /**
   * This flag decides something whose LEGALITY depends on where the device is,
   * not just whether a feature looks finished — so a tester must not be able to
   * force it on in a production build.
   *
   * The on-device override normally wins over PostHog, which is the whole point
   * of the tester screen. For a policy-controlled flag that is a hole: testers
   * ship on the same store binaries as everyone else, so an override travels to
   * a region where the behaviour it unlocks violates store policy, and PostHog
   * — the layer that actually knows the region — is overruled. Marking the flag
   * here makes the override apply in `__DEV__` builds only (QA still exercises
   * the path in a dev client) and be ignored in production, where PostHog stays
   * authoritative. See `donation-links-v2` and docs/operations/feature-flags.md.
   */
  policyControlled?: boolean;
};

export const FEATURE_FLAG_DEFINITIONS = [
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
  { key: 'logbook-import-onboarding', label: 'Logbook import', description: "Bring your logbook. Off: today's app." },
  {
    key: 'logbook-import-onboarding',
    label: 'Bring your logbook',
    description:
      'The "Bring your logbook" onboarding: the import list, the launch invite, the Home progress card, the arrival replay and the "Sent on {Brand} before Boardsesh?" card on Progress. The grade dot strip under 12 sends ships without it. A POSITIVE rollout flag: unresolved or off is today\'s app.',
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
    key: 'wall-frost-motion',
    label: 'Moving frost on the driving wall button',
    description:
      "While you drive the wall, the wall button's frost is drawn by a native GPU shader: its lights breathe slowly and slide to the next climb's holds on Next. iOS and Android 13+ builds with the native module; older Android versions, the web and older binaries keep the still frost. Reduce Motion keeps it still too. A POSITIVE rollout flag: unresolved or off is today's still frost. Dev builds read it as on unless it is set to off here.",
  },
] as const satisfies readonly FeatureFlagDefinition[];

// The literal key union (e.g. `'garmin-watch'`), preserved via the
// `as const` above so a typo in a catalog key is a compile error instead of
// silently widening to `string`.
export type FeatureFlagKey = (typeof FEATURE_FLAG_DEFINITIONS)[number]['key'];

/** Flags whose on-device override must not survive into a production build. */
export const POLICY_CONTROLLED_FLAG_KEYS: ReadonlySet<string> = new Set(
  FEATURE_FLAG_DEFINITIONS.filter(
    (definition): definition is (typeof FEATURE_FLAG_DEFINITIONS)[number] & { policyControlled: true } =>
      'policyControlled' in definition && definition.policyControlled,
  ).map((definition) => definition.key),
);

/**
 * Drop the overrides a production build is not allowed to honour.
 *
 * Returns the SAME object when nothing is stripped — the common case, and the
 * provider's `useMemo` depends on that reference staying stable.
 */
export function applyOverridePolicy(overrides: FeatureFlagOverrides): FeatureFlagOverrides {
  // A dev client is the one place a tester is supposed to be able to force these
  // on: the binary never reaches a store, so there is no policy to violate.
  if (isDevBuild()) {
    return overrides;
  }
  let allowed: FeatureFlagOverrides | null = null;
  for (const key of Object.keys(overrides)) {
    if (!POLICY_CONTROLLED_FLAG_KEYS.has(key)) {
      continue;
    }
    allowed ??= { ...overrides };
    delete allowed[key];
  }
  return allowed ?? overrides;
}

const FeatureFlagsContext = createContext<FeatureFlags>(DEFAULT_FEATURE_FLAGS);

/**
 * Whether the live flag values have had their chance to arrive.
 *
 * Separate from the values themselves, because "off" and "not known yet" are the
 * same bag to a consumer and are very different things to a gate. A screen that
 * REDIRECTS on a flag — rather than just hiding a tile — cannot act on the empty
 * first frame: an enabled climber opening a deep link would be bounced to the
 * picker before PostHog answered, and resolving the flag a moment later cannot
 * bring the discarded route back.
 *
 * A second context rather than a field on the first, so nothing that reads flag
 * VALUES re-renders when this flips.
 */
const FeatureFlagsResolvedContext = createContext<boolean>(false);

/**
 * Whether PostHog has answered with a NEW response since the app opened.
 *
 * Stricter than "resolved", which is also reached by the timeout and by PostHog
 * re-emitting its cached bag after a failed request. Read this before doing
 * something to a climber on a flag being OFF that a stale bag should not be
 * able to trigger: the cached bag may predate a rollout, or belong to a state
 * the flag has since left.
 */
const FeatureFlagsFreshContext = createContext<boolean>(false);

/**
 * How long a consumer waits for PostHog before treating the bag as final.
 *
 * There has to be a ceiling. PostHog may be unreachable, disabled in this build,
 * or never initialised at all, and none of those ever fires `onFeatureFlags` —
 * so without a timeout a gated route would spin forever on exactly the fleets
 * where the flag is off anyway. Two seconds is longer than a warm flag read and
 * short enough that a cold, offline deep link is not left staring at nothing.
 */
export const FEATURE_FLAG_RESOLUTION_TIMEOUT_MS = 2000;

const AuraGpuRolloutContext = createContext<AuraGpuRollout>(DEFAULT_AURA_GPU_ROLLOUT);

export function FeatureFlagsProvider({
  flags = DEFAULT_FEATURE_FLAGS,
  staticFlagsAreFinal = true,
  payloads,
  children,
}: {
  flags?: FeatureFlags;
  /**
   * Whether a supplied `flags` bag is the whole answer. True for a test, which
   * hands over every value it cares about. False for a partial bag that pins one
   * or two keys while PostHog still answers for every other flag, kill switches
   * included: reading that bag as final would let a gate act before a switch
   * flipped in PostHog could reach it.
   */
  staticFlagsAreFinal?: boolean;
  /** Explicit local/test policy; remote policy otherwise shares flag authority. */
  payloads?: Readonly<Record<string, unknown>>;
  children: ReactNode;
}) {
  const [posthogFlags, setPosthogFlags] = useState<FeatureFlags>(DEFAULT_FEATURE_FLAGS);
  const [posthogGpuRollout, setPosthogGpuRollout] = useState(DEFAULT_AURA_GPU_ROLLOUT);
  const [resolved, setResolved] = useState(false);
  const [fresh, setFresh] = useState(false);
  // The response the cached bag came from. Read during the first render, before
  // the subscription below asks PostHog to reload.
  const cachedRequestIdRef = useRef(readPosthogFeatureFlagsRequestId());
  const { overrides } = useFeatureFlagOverrides();
  useEffect(() => {
    let mounted = true;
    const refreshFlags = () => {
      const nextSnapshot = readPosthogFeatureFlagSnapshot(FEATURE_FLAG_DEFINITIONS, [AURA_GPU_FLAG]);
      const nextFlags = nextSnapshot.flags;
      if (!mounted) {
        return;
      }
      setPosthogFlags((previousFlags) => (featureFlagsEqual(previousFlags, nextFlags) ? previousFlags : nextFlags));
      const nextPolicy = parseAuraGpuRollout(nextSnapshot.payloads[AURA_GPU_FLAG]);
      setPosthogGpuRollout((previousPolicy) =>
        previousPolicy.enabledFamilies.join(',') === nextPolicy.enabledFamilies.join(',') &&
        previousPolicy.disabledFamilies.join(',') === nextPolicy.disabledFamilies.join(',')
          ? previousPolicy
          : nextPolicy,
      );
      const requestId = readPosthogFeatureFlagsRequestId();
      setFresh(requestId !== undefined && requestId !== cachedRequestIdRef.current);
    };

    refreshFlags();
    const unsubscribe = subscribePosthogFeatureFlags(() => {
      refreshFlags();
      // PostHog has answered. Whatever it said, the bag is now the real one.
      if (mounted) {
        setResolved(true);
      }
    });
    // And the backstop, for every fleet where it never answers at all.
    const timer = setTimeout(() => {
      if (mounted) {
        setResolved(true);
      }
    }, FEATURE_FLAG_RESOLUTION_TIMEOUT_MS);
    return () => {
      mounted = false;
      clearTimeout(timer);
      unsubscribe();
    };
  }, []);

  // A statically supplied bag that is the whole answer (every test) is already
  // final: there is nothing on its way that could change it. A partial one
  // still waits for PostHog like an empty bag does.
  const hasStaticFlags = flags !== DEFAULT_FEATURE_FLAGS && staticFlagsAreFinal;

  const value = useMemo<FeatureFlags>(() => {
    // Policy-controlled flags lose their override outside a dev build, so this
    // has to happen BEFORE the empty check: on a store binary a lone
    // donation-links-v2 override leaves nothing to merge at all.
    const honouredOverrides = applyOverridePolicy(overrides);
    const hasOverrides = Object.keys(honouredOverrides).length > 0;
    if (posthogFlags === DEFAULT_FEATURE_FLAGS && flags === DEFAULT_FEATURE_FLAGS && !hasOverrides) {
      return DEFAULT_FEATURE_FLAGS;
    }
    // Local tester overrides win over a statically supplied bag, which wins over
    // the live PostHog value.
    const mergedFlags = { ...posthogFlags, ...flags, ...honouredOverrides };
    // A tester may turn GPU rendering off locally, but cannot bypass a fleet
    // emergency disable with an old forced-on preference.
    if (posthogFlags[AURA_GPU_FLAG] === false) {
      mergedFlags[AURA_GPU_FLAG] = false;
    }
    return mergedFlags;
  }, [posthogFlags, flags, overrides]);

  const gpuRollout = useMemo(() => {
    if (!payloads || !Object.prototype.hasOwnProperty.call(payloads, AURA_GPU_FLAG)) {
      return posthogGpuRollout;
    }
    const explicitPolicy = parseAuraGpuRollout(payloads[AURA_GPU_FLAG]);
    return {
      ...explicitPolicy,
      disabledFamilies: [...new Set([...posthogGpuRollout.disabledFamilies, ...explicitPolicy.disabledFamilies])],
    };
  }, [payloads, posthogGpuRollout]);

  return (
    <FeatureFlagsContext.Provider value={value}>
      <FeatureFlagsResolvedContext.Provider value={resolved || hasStaticFlags}>
        <FeatureFlagsFreshContext.Provider value={fresh || hasStaticFlags}>
          <AuraGpuRolloutContext.Provider value={gpuRollout}>{children}</AuraGpuRolloutContext.Provider>
        </FeatureFlagsFreshContext.Provider>
      </FeatureFlagsResolvedContext.Provider>
    </FeatureFlagsContext.Provider>
  );
}

/**
 * Whether the flag bag is final.
 *
 * Read this before acting IRREVERSIBLY on a flag — a redirect, a navigation
 * reset. A surface that merely shows or hides something does not need it: the
 * value re-renders when it lands.
 */
export function useFeatureFlagsResolved(): boolean {
  return useContext(FeatureFlagsResolvedContext);
}

/** Whether the flag bag comes from a response received since the app opened. */
export function useFeatureFlagsFresh(): boolean {
  return useContext(FeatureFlagsFreshContext);
}

export function useFeatureFlags(): FeatureFlags {
  return useContext(FeatureFlagsContext);
}

export function useFeatureFlag<K extends keyof FeatureFlags>(key: K): FeatureFlags[K] {
  return useFeatureFlags()[key];
}
/**
 * Mobile offline mode is a shipped capability, not a remotely gated rollout.
 * The platform split remains in `isOfflineDownloadsEnabled`: native is always
 * on, while the Expo web fork stays off because it lacks the native SQLite and
 * filesystem stack.
 */
export function useOfflineDownloadsEnabled(): boolean {
  return isOfflineDownloadsEnabled(undefined);
}

/** Snapshot bootstrap is the permanent native download path; kept while call sites migrate. */
export function useSnapshotBootstrapEnabled(): boolean {
  return true;
}

/** Real byte/percent progress is part of the permanent snapshot path; a compatibility seam. */
export function useOfflineDownloadProgressEnabled(): boolean {
  return true;
}

/**
 * Kill switch for the signed-out read-only climb view on app.boardsesh.com.
 *
 * A KILL switch rather than a positive rollout flag, and the direction matters:
 * PostHog flags resolve asynchronously, so a positive flag reads as OFF for the
 * first frames of a cold open — which on this surface means an anonymous visitor
 * watching a login redirect flash before the flag lands. Missing/undefined
 * therefore reads as "not killed", i.e. the feature is on, and flipping the flag
 * ON in PostHog restores the old login-wall behaviour.
 */
export function useAnonymousClimbViewEnabled(): boolean {
  return useFeatureFlag('anonymous-climb-view-kill') !== true;
}

/**
 * Kill switch for community climb moderation: the "Report climb" action, the
 * More-tab Moderation row, and the community moderation status on a climb.
 *
 * A KILL switch, not a positive rollout flag, for the same reason as
 * `useAnonymousClimbViewEnabled`: PostHog resolves asynchronously, so a positive
 * flag reads as OFF for the first frames of a cold open — which here would mean
 * the Report row appearing a beat after the menu opens, under the climber's
 * thumb. Missing/undefined reads as "not killed", i.e. reporting is on, and
 * flipping the flag ON in PostHog takes the whole feature down.
 */
export function useClimbModerationEnabled(): boolean {
  return useFeatureFlag('climb-moderation-kill') !== true;
}

/**
 * Report a problem on boards and gyms (#8043). Positive and fail-closed: off,
 * missing or unresolved hides every entry point, because the backend refuses
 * a report while its own copy of the same flag is off.
 */
export function useDirectoryReportsEnabled(): boolean {
  return useFeatureFlag('directory-reports') === true;
}

/**
 * Suggest the right setup on a "Set up wrong" report (docs/product/directory-reports.md,
 * "Suggested setup"). Positive and fail-closed like `directory-reports`, which it
 * sits on: off, missing or unresolved keeps the report's plain note field, hides
 * "Use this setup" on the review sheet and Undo on the climber-change notice.
 */
export function useDirectorySetupSuggestionsEnabled(): boolean {
  return useFeatureFlag('directory-setup-suggestions') === true;
}

/**
 * Bring a MoonBoard logbook over (docs/backend/moonboard-migration.md, "The app").
 * Positive and fail-closed: off, missing or unresolved shows no invite and keeps
 * the MoonBoard card's "Request your data" email, because the backend refuses a
 * link or an import request while its own copy of the same flag is off.
 */
export function useMoonBoardLogbookImportEnabled(): boolean {
  return useFeatureFlag('moonboard-logbook-import') === true;
}

/**
 * The add-a-board wizard (docs/product/existing-wall-check.md, "The app"): the
 * + opens `/boards/add`, and the builder is restyled. Positive and fail-closed:
 * off, missing or unresolved keeps the + menu and the old builder. Only the
 * screens hang on it; the builder's existing-wall check is sent either way.
 */
export function useAddBoardWizardEnabled(): boolean {
  return useFeatureFlag('add-board-wizard') === true;
}

/** Kill switch for the Android lock screen card (#7327). Missing or unresolved reads as enabled. */
export function useAndroidNotificationCardEnabled(): boolean {
  return useFeatureFlag('android-notification-bokeh-kill') !== true;
}

/**
 * Kill switch for the active-board follow heal (#5654): the silent `followBoard`
 * the app sends at launch for a board that is bound on this phone but missing
 * from Your boards.
 *
 * A KILL switch because the heal is a silent server write that reaches the whole
 * store fleet by OTA, and this is the only way to stop it without shipping
 * another one. Missing/undefined reads as "not killed". The heal itself waits for
 * `useFeatureFlagsResolved()` before it acts, so an unresolved first frame never
 * slips a follow past a flag that is set.
 */
export function useActiveBoardFollowHealEnabled(): boolean {
  return useFeatureFlag('active-board-follow-heal-kill') !== true;
}

/**
 * Kill switches for the three launch surfaces #5654 woke up. All three sat
 * behind a `ready` prop frozen at false from 2.2.0 on, so the OTA that fixed the
 * wiring turned on features the fleet had never run. Each gets its own switch so
 * one misbehaving surface can go without the others.
 *
 * KILL switches, for the usual reason (see `useAnonymousClimbViewEnabled`):
 * missing/undefined reads as "not killed". All three surfaces also wait for
 * `useFeatureFlagsResolved()` before they act, so a switch flipped in PostHog
 * lands before the push (`QaTesterGate`, `SendRecoveryGate`) or the first paint
 * (`ConnectivityBanner`) it is meant to stop, not after.
 */
export function useConnectivityBannerEnabled(): boolean {
  return useFeatureFlag('connectivity-banner-kill') !== true;
}

/**
 * Kill switch for the Android phone nav bar's hide-on-scroll (and its overlay bar over tab roots).
 * Unresolved reads as enabled; switched on, the bar goes back to sitting in flow below every screen.
 */
export function useTabBarHideOnScrollEnabled(): boolean {
  return useFeatureFlag('tab-bar-hide-on-scroll-kill') !== true;
}

/**
 * Kill switch for the player board's swap look (`play-drawer/player-swap-look.ts`).
 * Unresolved reads as enabled; switched on, the board runs the shipped wall
 * swap, live on an open board. Also the QA switch for comparing the two.
 */
export function usePlayerSwapLookEnabled(): boolean {
  return useFeatureFlag('player-swap-look-kill') !== true;
}

/**
 * Kill switch for the PNG player board's still wall (`play-drawer/png-swap-layers.ts`).
 * Unresolved reads as enabled; switched on, the board slides whole from climb
 * to climb again, live on an open board. Also the QA switch for comparing the two.
 */
export function usePngWallFadeEnabled(): boolean {
  return useFeatureFlag('png-wall-fade-kill') !== true;
}

export function useQaTesterGateEnabled(): boolean {
  return useFeatureFlag('qa-tester-gate-kill') !== true;
}

export function useSendRecoveryGateEnabled(): boolean {
  return useFeatureFlag('send-recovery-gate-kill') !== true;
}

/**
 * Kill switch for the picker `OnboardingGate` opens by itself for a new account
 * with no board (#5654). It ships to every new account with no experiment, so
 * this is the only way to take it back without a release. Unresolved reads as
 * "not killed", and the gate waits for `useFeatureFlagsResolved()` before it
 * pushes, so a switch flipped in PostHog lands before the push.
 */
export function useFirstBoardPickerEnabled(): boolean {
  return useFeatureFlag('first-board-picker-kill') !== true;
}

/**
 * Kill switch for the board picker's In range slot scanning by itself on open.
 * With it on the slot shows its Scan button and scans on a tap only. Unresolved
 * reads as "not killed": the scan never prompts on open whatever this says
 * (picker-scan-phase.ts), so the first frames can scan safely.
 */
export function usePickerAutoScanEnabled(): boolean {
  return useFeatureFlag('picker-auto-scan-kill') !== true;
}

/**
 * Kill switch for the connect-step test (#5654, PR 7): the Climbs card and the
 * first-connect confirmation, plus new enrolments.
 * Unresolved reads as "not killed". The gate waits for
 * `useFeatureFlagsResolved()` before it enrols, and the surfaces re-render when
 * the value lands, so flipping it in PostHog takes the whole test down.
 */
export function useFirstConnectCtaEnabled(): boolean {
  return useFeatureFlag('first-connect-cta-kill') !== true;
}

/**
 * Gate for the play drawer's "Boardsesh grade" section. Missing/undefined (flags
 * not loaded yet) reads as OFF — the section stays hidden until PostHog resolves.
 */
export function useBoardseshGradeEnabled(): boolean {
  return useFeatureFlag('boardsesh-grade') === true;
}

/**
 * Kill switch for backend outage detection (issue #4862). A KILL switch, and the
 * direction is the whole point: PostHog flags resolve asynchronously, so a
 * positive flag reads as OFF for the first frames of a cold open — which here
 * would mean the app spends the start of every launch unable to tell an outage
 * from a working server. Missing/undefined therefore reads as ON, and setting
 * the flag to `false` in PostHog turns the probe and the fail-fast path off
 * fleet-wide without a store release.
 *
 * Turning it off does NOT strand queued work: the drainer is never gated on
 * this, and the store keeps its device-level offline signal either way. It only
 * stops the app CONCLUDING that our server is down.
 */
export function useBackendOutageDetectionEnabled(): boolean {
  return useFeatureFlag('backend-outage-detection') !== false;
}

/**
 * The 20 s interactive GraphQL deadline (#4862). Same kill-switch shape as the
 * outage detection above — shipped on, and only an explicit `false` turns it
 * off — but a separate flag, because a device on a marginal link (3G, a gym
 * basement) can legitimately see >20 s responses while the server is healthy,
 * and the escape hatch for that must not also disable outage detection.
 */
export function useInteractiveRequestDeadlineEnabled(): boolean {
  return useFeatureFlag('interactive-request-deadline') !== false;
}

/**
 * DEFAULT for the personal-grades setting (#4796, #4828) — not a gate.
 *
 * The behaviour itself is user config (`lib/personal-grades-preference.ts`);
 * this flag only decides what climbers who have never touched that setting get.
 * An explicit choice always wins over it, in either direction.
 *
 * Read strictly, like `useBoardseshGradeEnabled` above: missing/undefined
 * (flags not loaded, or PostHog unreachable) reads as OFF. So the default
 * arrives by a deliberate rollout rather than by an outage being
 * indistinguishable from one, and nobody's list silently re-sorts because flag
 * resolution was slow.
 */
export function usePersonalGradesDefault(): boolean {
  return useFeatureFlag('personal-grades') === true;
}

/**
 * Gate for preview-first browsing in a shared session (#4281 / #4683).
 *
 * A POSITIVE rollout flag, not a `*-kill` one, and the direction is the whole
 * point: unresolved must mean the behaviour this feature replaced. The off-state
 * here is "your swipe lights the board", which is what the app has always done
 * and what a climber standing at a wall expects — so the first frames of a cold
 * open, a PostHog outage, and a missing key all land on the safe side. Reading
 * it as a kill switch would do the opposite: it would default a whole fleet into
 * a mode where gestures stop driving the wall, which is exactly the regression
 * that took #4683 back out.
 */
export function useSharedSessionBrowseEnabled(): boolean {
  return useFeatureFlag('shared-session-browse') === true;
}

export function useAppWorkoutsFlag(): boolean {
  const enabled = useFeatureFlag('app-workouts');
  return process.env.EXPO_PUBLIC_APP_WORKOUTS === 'true' || enabled === true;
}

/**
 * Swipe the wall button left to drive the wall (#7113): the gesture, its
 * chevrons and peek, the "Light every climb" screen-reader action and the board
 * sheet's row. A POSITIVE rollout flag read strictly: unresolved or off is
 * today's button, so the first frames of a cold open never offer a swipe a
 * flag then takes back. Dev builds read it as on unless a tester turns it off
 * on the Feature Flags screen.
 */
export function useWallSwipeToDriveEnabled(): boolean {
  return wallSwipeToDriveOffered(useFeatureFlag('wall-swipe-to-drive'));
}

/**
 * The driving wall button's moving frost: the GPU-drawn lights that breathe
 * and change climbs with the board's swap. A POSITIVE rollout flag read strictly, like
 * `wall-swipe-to-drive`: unresolved or off is today's still frost. Dev builds
 * read it as on unless a tester turns it off.
 */
export function useWallFrostMotionEnabled(): boolean {
  return wallFrostMotionOffered(useFeatureFlag('wall-frost-motion'));
}

/**
 * The ONE place every GPU surface asks. Remote kill switch, then the climber's
 * GPU acceleration setting (synchronous MMKV, so first render is already right
 * and a flip reaches mounted boards at once), then the rollout.
 */
export function useGpuClimbOverlayEnabled(boardName?: string, layoutId?: number): boolean {
  const [userEnabled] = useSetting('gpuAcceleration');
  return auraGpuRolloutEnabled({
    flag: useFeatureFlag(AURA_GPU_FLAG),
    policy: useContext(AuraGpuRolloutContext),
    userEnabled,
    boardName,
    layoutId,
  });
}

/**
 * Whether the GPU acceleration switch in Settings has anything to do: this
 * binary carries the native overlay module and the remote kill switch is not off.
 */
export function useGpuAccelerationSettingOffered(): boolean {
  return climbOverlayGpuApiVersion > 0 && useFeatureFlag(AURA_GPU_FLAG) !== false;
}

/** The rule behind `useWallFrostMotionEnabled`, for tests. */
export function wallFrostMotionOffered(flag: boolean | string | undefined): boolean {
  return __DEV__ ? flag !== false : flag === true;
}

/** The rule behind `useWallSwipeToDriveEnabled`, for tests. */
export function wallSwipeToDriveOffered(flag: boolean | string | undefined): boolean {
  return __DEV__ ? flag !== false : flag === true;
}

/**
 * F3 now-slot mode (#6666, docs/product/current-climb-outside-queue.md section 8). A
 * POSITIVE flag read `=== true`: unresolved or off is legacy mode, with today's
 * GraphQL documents and today's reducer, so it is a kill switch for every
 * failure the Now slot can cause. In a session it is not enough on its own: the
 * per-connect server probe must also say the backend serves the fields.
 */
export function useQueueNowSlotEnabled(): boolean {
  return useFeatureFlag('queue-now-slot') === true;
}

/**
 * The #4979 hold (docs/product/current-climb-outside-queue.md, section 6): after 4 h
 * with the same climb on the wall, connecting a board does not light it. A KILL
 * switch read `!== true`, so unresolved means the hold is on: a positive flag
 * would read off for the first frames of a cold open, which is exactly when the
 * auto-sender lights the restored climb.
 */
export function useStaleCurrentHoldEnabled(): boolean {
  return useFeatureFlag('stale-current-hold-kill') !== true;
}

/**
 * The "Get updates early" switch (the `pr-beta` OTA branch).
 *
 * Three answers on purpose. A POSITIVE flag, because the feature ships hidden
 * and a `*-kill` switch reads unresolved as on. But "off" here does more than
 * hide a row: it moves a member back to the regular track. That must only
 * follow a flag bag that says off, never an empty one.
 *
 * What each answer actually is: `on` is exactly `true`. `off` is exactly
 * `false`, which PostHog gives for any key missing from a NON-EMPTY bag, fresh
 * or cached, so a flag that does not exist yet reads off. `unknown` is no value
 * at all: PostHog has never loaded flags on this install (first launch with no
 * network, analytics unavailable). A failed request does not produce it on an
 * install that has loaded flags before; that re-emits the cached bag.
 */
export type EarlyUpdatesFlagState = 'on' | 'off' | 'unknown';

export function earlyUpdatesFlagState(flagValue: boolean | string | undefined): EarlyUpdatesFlagState {
  if (flagValue === true) {
    return 'on';
  }
  return flagValue === false ? 'off' : 'unknown';
}

export function useEarlyUpdatesFlagState(): EarlyUpdatesFlagState {
  return earlyUpdatesFlagState(useFeatureFlag('early-updates'));
}

function featureFlagsEqual(leftFlags: FeatureFlags, rightFlags: FeatureFlags): boolean {
  const leftKeys = Object.keys(leftFlags);
  const rightKeys = Object.keys(rightFlags);
  if (leftKeys.length !== rightKeys.length) {
    return false;
  }
  return leftKeys.every((key) => leftFlags[key] === rightFlags[key]);
}
