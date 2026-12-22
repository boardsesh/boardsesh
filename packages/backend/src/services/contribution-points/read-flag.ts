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
 * the per-person answers of `contribution-points` still apply.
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
 * The distinct id a signed-out viewer is asked under. No tester condition
 * lists it, so it is on only once `contribution-points` is a plain 100%
 * condition: until launch a signed-out visitor sees no rung
 * (profile-integration.md 3, "Backend change" rule 3).
 */
export const SIGNED_OUT_VIEWER_DISTINCT_ID = 'anonymous:contribution-points';

/**
 * Whether a viewer may be shown public standings at all: both whole-service
 * answers, then the viewer's own `contribution-points` answer. A signed-out
 * viewer (null) is asked under `SIGNED_OUT_VIEWER_DISTINCT_ID`, so during QA
 * signed-out visitors get nothing, as signed-in non-testers do. While either
 * whole-service answer is off PostHog is asked about nobody. Awaits PostHog
 * (at most 1.5 s per question). Never throws.
 */
export async function isContributionStandingPublicTo(viewerUserId: string | null): Promise<boolean> {
  if (!(await isPublicStandingServiceOn())) {
    return false;
  }
  return contributionPointsPersonFlag.isEnabledFor(viewerUserId ?? SIGNED_OUT_VIEWER_DISTINCT_ID);
}

/**
 * The owner's side of a public standing, without waiting: their
 * `contribution-points` answer from the cache, so during QA only testers'
 * rungs show. A list of 50 profiles would otherwise wait on 50 PostHog
 * requests. A cold cache reads as off and starts a refresh in the background,
 * so a tester's rung shows from the next read on. Call it only after
 * `isContributionStandingPublicTo` passed for the viewer. Never throws.
 */
export function isContributionStandingOwnerShownNow(ownerUserId: string): boolean {
  return contributionPointsPersonFlag.answerNow(ownerUserId) === true;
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
 * Read the first answer (at most 1.5 s) and keep it fresh, so
 * `isContributionPointsReadEnabledNow()` rarely reads a stale one. Boot awaits
 * it before the server and the referral sweep start: a cold cache reads as
 * off, so Codex's referral writes would move no Community builder stage until
 * the next worker run.
 */
export function startContributionPointsFlagRefresh(): Promise<() => void> {
  return contributionPointsFlag.startRefresh();
}

export function __resetContributionPointsFlagForTests(): void {
  contributionPointsFlag.resetForTests();
  contributionPointsPublicFlag.resetForTests();
  contributionPointsPersonFlag.resetForTests();
}
