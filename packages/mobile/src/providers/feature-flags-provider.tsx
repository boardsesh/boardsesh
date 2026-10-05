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
import { isBoardGpuDriverBlocked } from '../lib/board-render/gpu-driver';
import { useSetting } from '../settings';
import { earlyUpdatesFlagState, type EarlyUpdatesFlagState } from './early-updates-flag-state';
export { earlyUpdatesFlagState, type EarlyUpdatesFlagState } from './early-updates-flag-state';
import {
  AURA_GPU_FLAG,
  DEFAULT_AURA_GPU_ROLLOUT,
  parseAuraGpuRollout,
  auraGpuRolloutEnabled,
  type AuraGpuRollout,
} from '../lib/board-render/gpu-rollout';

import { DEFAULT_FEATURE_FLAGS, FeatureFlagsContext, useFeatureFlag, type FeatureFlags } from './feature-flag-context';
export { useFeatureFlag, useFeatureFlags, type FeatureFlags } from './feature-flag-context';
export type { FeatureFlagDefinition } from './feature-flag-definition';
export {
  useOfflineDownloadsEnabled,
  useSnapshotBootstrapEnabled,
  useOfflineDownloadProgressEnabled,
} from './offline-download-flags';
export { useBackendOutageDetectionEnabled, useInteractiveRequestDeadlineEnabled } from './connectivity-flags';
export { useQueueNowSlotEnabled, useStaleCurrentHoldEnabled } from './queue-flags';
export {
  useWallFrostMotionEnabled,
  useWallSwipeToDriveEnabled,
  wallFrostMotionOffered,
  wallSwipeToDriveOffered,
} from './wall-button-flags';

// The flag catalog lives in its own file; re-exported here for every caller.
export { FEATURE_FLAG_DEFINITIONS, type FeatureFlagKey } from './feature-flag-catalog';
import { FEATURE_FLAG_DEFINITIONS } from './feature-flag-catalog';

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

export function useNoBoardPreviewEnabled(): boolean {
  return useFeatureFlag('no-board-preview-kill') !== true;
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
 * Check the driver and the saved setting synchronously so even the first
 * render uses PNG when required. Rollout overrides cannot bypass either.
 */
export function useGpuClimbOverlayEnabled(boardName?: string, layoutId?: number): boolean {
  const [userEnabled] = useSetting('gpuAcceleration');
  const flag = useFeatureFlag(AURA_GPU_FLAG);
  const policy = useContext(AuraGpuRolloutContext);
  return !isBoardGpuDriverBlocked() && auraGpuRolloutEnabled({ flag, policy, userEnabled, boardName, layoutId });
}

/** Offer the setting only when the binary, driver and remote switch allow it. */
export function useGpuAccelerationSettingOffered(): boolean {
  const flag = useFeatureFlag(AURA_GPU_FLAG);
  return climbOverlayGpuApiVersion > 0 && !isBoardGpuDriverBlocked() && flag !== false;
}

/** The "Get updates early" switch; the three-answer rule is in early-updates-flag-state.ts. */
export function useEarlyUpdatesFlagState(): EarlyUpdatesFlagState {
  return earlyUpdatesFlagState(useFeatureFlag('early-updates'));
}

/**
 * The one-scroll Profile tab (#8682). A POSITIVE rollout flag read `=== true`:
 * unresolved or off keeps today's five sub-tabs exactly as they are.
 */
export function useProfileSummaryEnabled(): boolean {
  return useFeatureFlag('profile-summary') === true;
}

function featureFlagsEqual(leftFlags: FeatureFlags, rightFlags: FeatureFlags): boolean {
  const leftKeys = Object.keys(leftFlags);
  const rightKeys = Object.keys(rightFlags);
  if (leftKeys.length !== rightKeys.length) {
    return false;
  }
  return leftKeys.every((key) => leftFlags[key] === rightFlags[key]);
}
