import { createPersonServerFlag } from '../person-server-flag';
import { createSystemServerFlag, type FlagEnvironment } from '../system-server-flag';

/**
 * The `contribution-points` server flag (#8409;
 * docs/operations/feature-flags.md): the switch for reading the ledger. While
 * it is off, `myContributionStanding` and `myContributionHistory` answer null,
 * as if the feature did not exist. It gates reads only: the worker keeps
 * filling the ledger (shadow writes), and `CONTRIBUTION_POINTS_WRITES=off`
 * (flag.ts) is the separate switch for that.
 *
 * One switch for the whole service, evaluated for the fixed id
 * `system:contribution-points`. PostHog holds one flag for this key: during
 * QA its condition lists that id plus the testers' user ids; at launch it
 * becomes a plain 100% condition. The points reads, and so the app's
 * drawer row, ask it per person too (`isContributionPointsShownTo`), so a
 * 100% condition before launch would open them to every climber. `FEATURE_FLAG_OVERRIDES`
 * decides it on or off in every environment. It fails closed, and only a
 * boolean `true` opens it.
 */

export const CONTRIBUTION_POINTS_FLAG = 'contribution-points';

const contributionPointsFlag = createSystemServerFlag({
  flagKey: CONTRIBUTION_POINTS_FLAG,
  logLabel: 'ContributionPoints',
  outageConsequence: 'contribution points read as off (null) until it answers',
  booleanOnly: true,
});

/** Whether the ledger may be read. Awaits PostHog (at most 1.5 s) when stale. Never throws. */
export function isContributionPointsReadEnabled(environment: FlagEnvironment = process.env): Promise<boolean> {
  return contributionPointsFlag.isEnabled(environment);
}

/** The same flag asked for one climber's `users.id`, as the app's drawer row asks it. */
const contributionPointsPersonFlag = createPersonServerFlag(CONTRIBUTION_POINTS_FLAG);

/**
 * A fixed id on no tester list whose answer for `contribution-points` says
 * whether that flag is a plain 100% condition: the claim that lets public
 * standings stop asking each viewer and owner (`readPublicStandingServiceState`).
 * The QA tester list, a rollback to a list and an outage all answer off. So
 * does a percentage rollout below 100%: PostHog puts an id in a rollout when
 * `sha1("contribution-points." + id)`, read as a fraction, is at most the
 * percentage, and this id's fraction is 0.99999996, so it is in only at 100%.
 * A condition on a person property or a cohort never matches it.
 */
export const CONTRIBUTION_POINTS_LAUNCH_PROBE_ID = 'system:contribution-points-launch-probe-535352';

const contributionPointsLaunchProbe = createSystemServerFlag({
  flagKey: CONTRIBUTION_POINTS_FLAG,
  distinctId: CONTRIBUTION_POINTS_LAUNCH_PROBE_ID,
  logLabel: 'ContributionPointsLaunchProbe',
  outageConsequence: 'public rungs ask each viewer and owner until it answers',
  booleanOnly: true,
});

/**
 * Whether this climber is shown what the ledger says about them: the points
 * reads behind Your points, the Community builder bar on the referral
 * dashboard and its pushes. The service-wide answer AND the climber's own answer. During QA the
 * condition lists `system:contribution-points` plus the testers' ids, so the
 * service-wide answer is on for everyone; only the per-person answer keeps
 * Community builder to testers. Awaits PostHog (at most 1.5 s each, in
 * parallel), so never call it while a row lock is held. Never throws.
 */
export async function isContributionPointsShownTo(userId: string): Promise<boolean> {
  const [service, person] = await Promise.all([
    contributionPointsFlag.isEnabled(),
    contributionPointsPersonFlag.isEnabledFor(userId),
  ]);
  return service && person;
}

/**
 * The `contribution-points-public` server flag (#8409;
 * docs/operations/feature-flags.md): the switch for showing a climber's rung
 * and lifetime points to other climbers (`PublicUserProfile.contributionStanding`).
 * It holds public rungs back until the ladder is calibrated, so a rung nobody
 * else has seen can still move. A system flag like `contribution-points`: one
 * answer for the whole service (`system:contribution-points-public`), decided
 * by `FEATURE_FLAG_OVERRIDES` when it names it, failing closed, and only a
 * boolean `true` opens it. It opens nothing by itself: the service answer and
 * the per-person answers of `contribution-points` still apply, and
 * `contribution-points-public-signed-out` for a signed-out viewer.
 */
export const CONTRIBUTION_POINTS_PUBLIC_FLAG = 'contribution-points-public';

const contributionPointsPublicFlag = createSystemServerFlag({
  flagKey: CONTRIBUTION_POINTS_PUBLIC_FLAG,
  logLabel: 'ContributionPointsPublic',
  outageConsequence: 'other climbers see no rung on a profile until it answers',
  booleanOnly: true,
});

/**
 * Both whole-service answers public standings need: `contribution-points` and
 * `contribution-points-public`. Asks PostHog about no person. Never throws.
 */
export async function isPublicStandingServiceOn(): Promise<boolean> {
  const [service, publicStandings] = await Promise.all([
    contributionPointsFlag.isEnabled(),
    contributionPointsPublicFlag.isEnabled(),
  ]);
  return service && publicStandings;
}

/**
 * The `contribution-points-public-signed-out` server flag (#8409;
 * docs/operations/feature-flags.md): whether a signed-out visitor sees public
 * rungs. Rule 3 of profile-integration.md keeps them from signed-out visitors
 * until launch. A signed-out visitor has no person answer, and asking
 * `contribution-points` under one fixed anonymous id would not wait for
 * launch: PostHog buckets that one id by hash, so a percentage rollout of
 * about 24% or more would open every public rung to every signed-out visitor
 * while most signed-in climbers still saw none. So signed-out access is its
 * own whole-service switch (`system:contribution-points-public-signed-out`),
 * turned on on purpose at launch with a plain 100% condition, once
 * `contribution-points` is a plain 100% condition. It lets signed-out
 * visitors in and nothing more: owners' answers still decide which rungs show
 * until the launch probe answers on too (`readPublicStandingServiceState`).
 * Decided by `FEATURE_FLAG_OVERRIDES` when it names it, failing closed, and
 * only a boolean `true` opens it.
 */
export const CONTRIBUTION_POINTS_PUBLIC_SIGNED_OUT_FLAG = 'contribution-points-public-signed-out';

const contributionPointsPublicSignedOutFlag = createSystemServerFlag({
  flagKey: CONTRIBUTION_POINTS_PUBLIC_SIGNED_OUT_FLAG,
  logLabel: 'ContributionPointsPublicSignedOut',
  outageConsequence: 'signed-out visitors see no rung on a profile until it answers',
  booleanOnly: true,
});

/**
 * Whether a viewer may be shown public standings at all: both whole-service
 * answers, then the viewer's own `contribution-points` answer. A signed-out
 * viewer (null) has no person answer: `contribution-points-public-signed-out`
 * decides for them, so no percentage rollout opens it. While either
 * whole-service answer is off PostHog is asked about nobody. `launched` asks
 * about no person either: it holds only while the launch probe says
 * `contribution-points` is a plain 100% condition, so a signed-in viewer's
 * own answer is on, as every owner's is (`readPublicStandingServiceState`).
 * Otherwise awaits PostHog (at most 1.5 s per question). Never throws.
 */
async function isContributionStandingPublicTo(
  viewerUserId: string | null,
  serviceState: Exclude<PublicStandingServiceState, 'off'>,
): Promise<boolean> {
  if (!(await isPublicStandingServiceOn())) {
    return false;
  }
  if (viewerUserId === null) {
    return contributionPointsPublicSignedOutFlag.isEnabled();
  }
  return serviceState === 'launched' || contributionPointsPersonFlag.isEnabledFor(viewerUserId);
}

/**
 * Where public standings are, from the whole-service answers alone: `off`
 * while `contribution-points` or `contribution-points-public` is off;
 * `launched` once `contribution-points-public-signed-out` is on and the
 * launch probe (`CONTRIBUTION_POINTS_LAUNCH_PROBE_ID`) says
 * `contribution-points` is a plain 100% condition, so every climber's own
 * answer is on and no viewer's or owner's is asked; otherwise `per-person`,
 * where each viewer's and owner's answer decides and a signed-out viewer sees
 * a rung only while `contribution-points-public-signed-out` is on. The probe
 * is checked, not assumed from the order feature-flags.md asks for: with the
 * tester list, a rollback to a list or a PostHog outage it answers off, and
 * the state falls back to `per-person`. The four answers are asked in
 * parallel, about no person, and refresh in the background from boot. Never
 * throws.
 */
export type PublicStandingServiceState = 'off' | 'per-person' | 'launched';

export async function readPublicStandingServiceState(): Promise<PublicStandingServiceState> {
  const [serviceOn, signedOutOn, launchProbeOn] = await Promise.all([
    isPublicStandingServiceOn(),
    contributionPointsPublicSignedOutFlag.isEnabled(),
    contributionPointsLaunchProbe.isEnabled(),
  ]);
  if (!serviceOn) {
    return 'off';
  }
  return signedOutOn && launchProbeOn ? 'launched' : 'per-person';
}

/**
 * A batch of at most this many owners (a profile) waits for its owners'
 * answers, so a cold cache does not hide the rung on first open; a follower
 * list of 50 reads the cache instead of waiting on 50 requests.
 */
const OWNER_ANSWERS_AWAITED_UP_TO = 5;

/** The flag answers one batch of public standings needs, started together. */
export interface PublicStandingAnswers {
  /** `isContributionStandingPublicTo` for the batch's viewer. */
  viewerShown: Promise<boolean>;
  /**
   * The owners, of those given (the batch's owners on a rung), whose own
   * `contribution-points` answer is on, so during QA only testers' rungs show.
   * Await it only after `viewerShown` answered true. Never rejects.
   */
  ownersShown: (ownersOnRung: readonly string[]) => Promise<ReadonlySet<string>>;
}

/**
 * Whether this batch's viewer is known not to be shown public standings,
 * without waiting, so the batch answers empty before its rate-limit token,
 * its queries and any owner ask. Only in `per-person`: a signed-out viewer
 * while `contribution-points-public-signed-out` is off (cached:
 * `readPublicStandingServiceState` has just read it), and a signed-in viewer
 * PostHog last answered off for, from the cache (every non-tester, after
 * their first read). Never for `launched`, where every viewer is shown. Never
 * throws.
 */
export function isPublicStandingViewerKnownHidden(
  viewerUserId: string | null,
  serviceState: Exclude<PublicStandingServiceState, 'off'>,
): boolean {
  if (serviceState === 'launched') {
    return false;
  }
  return viewerUserId === null
    ? !contributionPointsPublicSignedOutFlag.enabledNow()
    : contributionPointsPersonFlag.answerNow(viewerUserId) === false;
}

/**
 * Start the flag answers for one batch of public standings, so no person
 * answer waits behind another or behind the batch's queries. Call it only
 * once `readPublicStandingServiceState` answered `per-person` or `launched`
 * and `isPublicStandingViewerKnownHidden` answered false.
 *
 * The viewer's answer is started at once. `launched` asks about no person:
 * every viewer and every owner on a rung is shown. `per-person` asks, in parallel with
 * the viewer, every owner's answer for a batch of up to
 * `OWNER_ANSWERS_AWAITED_UP_TO` owners (at most 1.5 s, deduplicated), on a
 * rung or not. A longer list asks nothing up front: `ownersShown` reads the
 * cache for the owners on a rung, where a cold answer reads as off and starts
 * a refresh in the background, so that rung shows from the next read on.
 * Never throws.
 */
export function startPublicStandingAnswers(
  viewerUserId: string | null,
  ownerUserIds: readonly string[],
  serviceState: Exclude<PublicStandingServiceState, 'off'>,
): PublicStandingAnswers {
  const viewerShown = isContributionStandingPublicTo(viewerUserId, serviceState);
  if (serviceState === 'launched') {
    return { viewerShown, ownersShown: async (ownersOnRung) => new Set(ownersOnRung) };
  }
  if (ownerUserIds.length > OWNER_ANSWERS_AWAITED_UP_TO) {
    return {
      viewerShown,
      ownersShown: async (ownersOnRung) =>
        new Set(ownersOnRung.filter((ownerUserId) => contributionPointsPersonFlag.answerNow(ownerUserId) === true)),
    };
  }
  const awaitedOwnersShown = Promise.all(
    ownerUserIds.map((ownerUserId) => contributionPointsPersonFlag.isEnabledFor(ownerUserId)),
  ).then((answers) => new Set(ownerUserIds.filter((_ownerUserId, index) => answers[index])));
  return {
    viewerShown,
    ownersShown: async (ownersOnRung) => {
      const shown = await awaitedOwnersShown;
      return new Set(ownersOnRung.filter((ownerUserId) => shown.has(ownerUserId)));
    },
  };
}

/**
 * Whether the ledger may be read, from the override or the cached answer,
 * without waiting (`referral-integration.md` 6.2). For code inside a
 * transaction that holds row locks: Codex's `reconcile` in `claimReferral`,
 * `refreshClaim` and `setExclusion`. The referral pushes ask
 * `isContributionPointsShownTo` instead, before any lock. A stale cache starts a refresh in the background and answers with what it
 * has; a cold cache reads as off, so `contributors` is null for that call, no
 * Community builder stage moves, and the next worker run catches up.
 */
export function isContributionPointsReadEnabledNow(environment: FlagEnvironment = process.env): boolean {
  return contributionPointsFlag.enabledNow(environment);
}

/**
 * Whether this climber is known not to be shown contribution points, without
 * waiting: the service-wide answer is on (cached) but the per-person answer
 * PostHog last gave for them is off. During QA that is a non-tester. For code
 * inside a transaction that holds row locks, where `isContributionPointsShownTo`
 * can't be awaited. An unknown person answer reads as not hidden (the
 * service-wide answer decides, as before) and starts a refresh, so the next
 * call usually knows; delivery still asks `isContributionPointsShownTo`.
 *
 * Community builder recording uses it so a non-tester's goals stay
 * unadvanced instead of raising an alert that delivery then drops: their
 * stage would be spent with no push. Once they are shown, the next loud
 * record celebrates it (docs/product/contribution-points.md, "QA period").
 */
export function isContributionPointsHiddenNow(userId: string, environment: FlagEnvironment = process.env): boolean {
  return contributionPointsFlag.enabledNow(environment) && contributionPointsPersonFlag.answerNow(userId) === false;
}

/**
 * The `contributors` option for Codex's `reconcile` (`claimReferral`,
 * `refreshClaim`, `setExclusion`): the cached service-wide answer, and not
 * known hidden from this inviter. Never waits.
 */
export function contributorsRecordableNow(userId: string): boolean {
  return isContributionPointsReadEnabledNow() && !isContributionPointsHiddenNow(userId);
}

/**
 * Read the first answers of the three whole-service flags and the launch
 * probe (at most 1.5 s, in parallel), then re-read each every 30 s, so their
 * cached answers never go stale: `isContributionPointsReadEnabledNow()` reads
 * a current answer and `readPublicStandingServiceState` never waits on
 * PostHog after boot. Boot awaits it before the server and the referral sweep
 * start: a cold cache reads as off, so Codex's referral writes would move no
 * Community builder stage until the next worker run. Resolves to one stop for
 * all four.
 */
export async function startContributionPointsFlagRefresh(): Promise<() => void> {
  const stops = await Promise.all([
    contributionPointsFlag.startRefresh(),
    contributionPointsPublicFlag.startRefresh(),
    contributionPointsPublicSignedOutFlag.startRefresh(),
    contributionPointsLaunchProbe.startRefresh(),
  ]);
  return () => stops.forEach((stop) => stop());
}

export function __resetContributionPointsFlagForTests(): void {
  contributionPointsFlag.resetForTests();
  contributionPointsPublicFlag.resetForTests();
  contributionPointsPublicSignedOutFlag.resetForTests();
  contributionPointsLaunchProbe.resetForTests();
  contributionPointsPersonFlag.resetForTests();
}
