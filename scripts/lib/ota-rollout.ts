/// <reference types="node" />

/**
 * Per-update rollouts on the xprem server: finding the live ones, raising,
 * finishing and reverting them, and judging the canary they carry.
 *
 * A rollout belongs to one branch, one runtime version and one platform. iOS and
 * Android resolve different fingerprints, so one release is normally two rollouts
 * on two runtime versions, and a release train merge-back can leave one behind on
 * a runtime version nobody is publishing to any more. That is why
 * {@link listActiveRollouts} walks every runtime version of the branch and never
 * a list the caller thinks is current.
 *
 * Every write names the update it expects to act on (`expectedUpdateId`), read
 * from the server immediately before, so a rollout that was replaced between the
 * read and the write is refused by the server and not silently finished.
 *
 * Dependency-free with `.ts` import extensions: run under bare
 * `node --experimental-strip-types` by jobs that hold the admin login.
 */

import type { OtaHealthPolicy } from '../../infra/ota/config.ts';
import { XpremApiError, mapWithConcurrency, sameId } from './xprem-admin.mts';
import type { XpremAdminClient, XpremId, XpremRolloutUpdate, XpremUpdateHealth } from './xprem-admin.mts';

/** Requests in flight while walking a branch's runtime versions. `production` has about 80. */
const ROLLOUT_READ_CONCURRENCY = 6;

export interface ActiveRollout {
  branch: string;
  runtimeVersion: string;
  platform: string;
  updateId: XpremId;
  controlUpdateId: XpremId | null;
  percentage: number;
  createdAt: string | null;
}

export type RolloutPlatform = 'ios' | 'android' | 'all';

function toActiveRollout(branch: string, runtimeVersion: string, update: XpremRolloutUpdate): ActiveRollout {
  return {
    branch,
    runtimeVersion,
    platform: update.platform,
    updateId: update.updateId,
    controlUpdateId: update.controlUpdateId,
    percentage: update.percentage,
    createdAt: update.createdAt,
  };
}

/** Live rollouts on one runtime version of a branch, one entry per platform. */
export async function readRollout(
  client: XpremAdminClient,
  branch: string,
  runtimeVersion: string,
): Promise<ActiveRollout[]> {
  const rollout = await client.getUpdateRollout(branch, runtimeVersion);
  return rollout.active ? rollout.updates.map((update) => toActiveRollout(branch, runtimeVersion, update)) : [];
}

/** Live rollouts across EVERY runtime version of a branch. */
export async function listActiveRollouts(client: XpremAdminClient, branch: string): Promise<ActiveRollout[]> {
  const runtimeVersions = await client.getRuntimeVersions(branch);
  const perRuntimeVersion = await mapWithConcurrency(runtimeVersions, ROLLOUT_READ_CONCURRENCY, (runtimeVersion) =>
    readRollout(client, branch, runtimeVersion),
  );
  return perRuntimeVersion.flat();
}

export interface RolloutTarget {
  branch: string;
  runtimeVersion: string;
  platform: RolloutPlatform;
  /** When given, the live rollout must be this update or nothing is written. */
  expectedUpdateId?: string;
}

function matchingTarget(live: ActiveRollout[], target: RolloutTarget): ActiveRollout[] {
  const matching = live.filter((rollout) => target.platform === 'all' || rollout.platform === target.platform);
  const expected = target.expectedUpdateId;
  if (expected !== undefined) {
    const unexpected = matching.filter((rollout) => !sameId(rollout.updateId, expected));
    if (unexpected.length > 0) {
      throw new Error(
        `The live rollout is update ${unexpected.map((rollout) => rollout.updateId).join(', ')}, not ${expected}. Nothing was changed.`,
      );
    }
  }
  return matching;
}

function noLiveRollout(target: RolloutTarget): Error {
  return new Error(
    `No live rollout on "${target.branch}" runtime ${target.runtimeVersion} for platform ${target.platform}.`,
  );
}

/** What a write does, in the words an error needs: the past tense, and the command to run again. */
interface WriteAction {
  /** "finished", "raised to 25%", "reverted". */
  done: string;
  /** The CLI subcommand and its own flags: "finish", "set --percentage 25", "revert". */
  command: string;
}

/**
 * Apply `write` to each targeted rollout, re-reading before every write.
 *
 * The server has one write endpoint per branch and runtime version, and the
 * dashboard calls it once with the first platform's update id. Whether that one
 * call acts on every platform of the runtime version is not something the bundle
 * shows. So a rollout that has vanished, or already shows the wanted state, is
 * skipped only AFTER this run has written something: then it is this run's own
 * effect. Vanishing before the first write is somebody else's change, and the
 * caller is told instead of being handed a success it did not earn.
 *
 * A write that fails after an earlier one succeeded leaves the platforms in
 * different states. That is reported as exactly that: which platform is done,
 * which is not, and the command that finishes the job. Running it converges,
 * because a platform that is already done is no longer a target.
 */
async function writeEach(
  client: XpremAdminClient,
  target: RolloutTarget,
  planned: ActiveRollout[],
  action: WriteAction,
  alreadyDone: (current: ActiveRollout) => boolean,
  write: (current: ActiveRollout) => Promise<void>,
  onConfirmed?: (current: ActiveRollout) => void,
): Promise<ActiveRollout[]> {
  const written: ActiveRollout[] = [];
  for (const rollout of planned) {
    const current = (await readRollout(client, target.branch, target.runtimeVersion)).find((candidate) =>
      sameId(candidate.updateId, rollout.updateId),
    );
    if (!current) {
      if (written.length > 0) {
        continue;
      }
      throw new Error(
        `Update ${rollout.updateId} stopped rolling out on "${target.branch}" before anything was written. Nothing was changed.`,
      );
    }
    if (alreadyDone(current)) {
      continue;
    }
    try {
      await write(current);
    } catch (error) {
      if (written.length === 0) {
        throw error;
      }
      // 404 after this run's own write: the earlier call ended this rollout too.
      if (error instanceof XpremApiError && error.status === 404) {
        continue;
      }
      const doneNames = written.map((entry) => `${entry.platform} (update ${entry.updateId})`).join(', ');
      throw new Error(
        `Split state on "${target.branch}" runtime ${target.runtimeVersion}: ${doneNames} was ${action.done}, ` +
          `and ${current.platform} (update ${current.updateId}) was NOT and is still at ${current.percentage}%. ` +
          `Cause: ${error instanceof Error ? error.message : String(error)}. To finish the job, run: ` +
          `node --experimental-strip-types scripts/mobile-ota-rollout.ts ${action.command} --branch ${target.branch} ` +
          `--runtime-version ${target.runtimeVersion} --platform ${current.platform}`,
      );
    }
    written.push(current);
    onConfirmed?.(current);
  }
  return written;
}

/** Raise a rollout to `percentage`, or finish it with 100. */
export async function setRolloutPercentage(
  client: XpremAdminClient,
  target: RolloutTarget,
  percentage: number,
  options: { onConfirmed?: (current: ActiveRollout) => void } = {},
): Promise<ActiveRollout[]> {
  if (!Number.isInteger(percentage) || percentage < 1 || percentage > 100) {
    throw new Error('A rollout percentage is a whole number from 1 to 100.');
  }
  const targeted = matchingTarget(await readRollout(client, target.branch, target.runtimeVersion), target);
  if (targeted.length === 0) {
    throw noLiveRollout(target);
  }
  const lowered = targeted.filter((rollout) => rollout.percentage > percentage);
  if (lowered.length > 0) {
    throw new Error(
      `A rollout cannot be decreased: ${lowered.map((rollout) => `${rollout.platform} is at ${rollout.percentage}%`).join(', ')}.`,
    );
  }
  const changed = await writeEach(
    client,
    target,
    targeted,
    percentage === 100
      ? { done: 'finished', command: 'finish' }
      : { done: `raised to ${percentage}%`, command: `set --percentage ${percentage}` },
    (current) => current.percentage === percentage,
    (current) => client.setUpdateRolloutPercentage(target.branch, target.runtimeVersion, percentage, current.updateId),
    (current) => options.onConfirmed?.({ ...current, percentage }),
  );
  return changed.map((rollout) => ({ ...rollout, percentage }));
}

/**
 * Revert a rollout: the server republishes the previous update as a new one.
 *
 * With `allowNone`, finding nothing live is an empty result and not an error.
 * There is one read behind that answer, so a rollout that ended between a
 * caller's own check and this call cannot turn a clean no-op into a failure.
 */
export async function revertRollout(
  client: XpremAdminClient,
  target: RolloutTarget,
  options: { allowNone?: boolean; onConfirmed?: (current: ActiveRollout) => void } = {},
): Promise<ActiveRollout[]> {
  const targeted = matchingTarget(await readRollout(client, target.branch, target.runtimeVersion), target);
  if (targeted.length === 0) {
    if (options.allowNone) {
      return [];
    }
    throw noLiveRollout(target);
  }
  try {
    return await writeEach(
      client,
      target,
      targeted,
      { done: 'reverted', command: 'revert' },
      () => false,
      (current) => client.revertUpdateRollout(target.branch, target.runtimeVersion, current.updateId),
      options.onConfirmed,
    );
  } catch (error) {
    // It ended between the read above and the write: with allowNone that is the
    // state the caller asked for. Confirm it with a fresh read before saying so.
    if (!options.allowNone || (error instanceof Error && error.message.startsWith('Split state'))) {
      throw error;
    }
    const stillLive = matchingTarget(await readRollout(client, target.branch, target.runtimeVersion), target);
    if (stillLive.length > 0) {
      throw error;
    }
    return [];
  }
}

export type CanaryVerdict = 'healthy' | 'unhealthy' | 'insufficient-evidence';

export interface CanaryJudgement {
  verdict: CanaryVerdict;
  reason: string;
}

interface JudgedCohort {
  devicesOnUpdate: number;
  /** Devices that reported an outcome: successful plus faulty. */
  judged: number;
  faulty: number;
  ratePercent: number;
}

const isCount = (value: unknown): value is number => typeof value === 'number' && Number.isFinite(value) && value >= 0;

/** A cohort's numbers, or null when a count is not a finite non-negative number. */
function judgedCohort(health: XpremUpdateHealth | null): JudgedCohort | null {
  if (!health) {
    return null;
  }
  if (![health.devicesOnUpdate, health.successfulDevices, health.faultyDevices].every(isCount)) {
    return null;
  }
  const judged = health.successfulDevices + health.faultyDevices;
  return {
    devicesOnUpdate: health.devicesOnUpdate,
    judged,
    faulty: health.faultyDevices,
    ratePercent: judged === 0 ? 0 : (100 * health.faultyDevices) / judged,
  };
}

/**
 * Judge one platform's canary against the update it is replacing.
 *
 * Three answers, and the middle one matters most: "not enough evidence" is never
 * read as healthy. A fleet of about 450 devices a day puts a few dozen on a
 * canary per platform, so "unsure" is the common case and finishing on it would
 * make the canary decorative.
 *
 * The rules, in order. Every reason names the rule that produced the verdict,
 * because it is read by someone deciding whether to revert.
 *   1. Counts that are not finite, non-negative numbers are not evidence.
 *   2. More faulty devices than devices on the update is the signature of the
 *      failure a canary exists to catch: an update that crashes at launch falls
 *      back to the embedded bundle, so its devices stop counting as "on the
 *      update" while their failures are still recorded. On enough faulty devices
 *      that is unhealthy; on fewer it is not yet evidence.
 *   3. The allowed faulty rate is the control's rate plus a margin, capped at an
 *      absolute maximum. A control with fewer reporting devices than the evidence
 *      floor counts as 0%: one faulty device out of one is a 100% baseline that
 *      would pass any canary, and so would a control that is itself broken.
 *   4. Below the evidence floor the only possible verdicts are "not enough" and,
 *      on enough faulty devices at a rate far above anything normal, "unhealthy".
 *   5. At or above the floor: over the allowed rate on enough faulty devices is
 *      unhealthy; over it on too few is "not enough"; otherwise healthy.
 */
export function judgeCanary(
  canary: XpremUpdateHealth | null,
  control: XpremUpdateHealth | null,
  policy: OtaHealthPolicy,
): CanaryJudgement {
  const thresholds = [
    policy.evidenceFloorDevicesPerPlatform,
    policy.minFaultyDevicesToFail,
    policy.maxFaultyRateOverControlPercent,
    policy.maxFaultyRatePercent,
    policy.smallSampleFaultyRatePercent,
  ];
  if (!thresholds.every(isCount)) {
    return {
      verdict: 'insufficient-evidence',
      reason: 'Not judged: the health policy holds a value that is not a finite, non-negative number.',
    };
  }
  if (!canary) {
    return {
      verdict: 'insufficient-evidence',
      reason: 'Not enough evidence: the server reports no health for the canary update.',
    };
  }
  const cohort = judgedCohort(canary);
  if (!cohort) {
    return {
      verdict: 'insufficient-evidence',
      reason: 'Not enough evidence: the canary health counts are not finite, non-negative numbers.',
    };
  }
  const floor = policy.evidenceFloorDevicesPerPlatform;
  const minFaulty = policy.minFaultyDevicesToFail;

  if (cohort.faulty > cohort.devicesOnUpdate) {
    // The rate is taken against the larger of the two counts, so it cannot read over 100%.
    const denominator = Math.max(cohort.devicesOnUpdate, cohort.faulty);
    const counts =
      `${cohort.faulty} faulty device(s) against ${cohort.devicesOnUpdate} on the update ` +
      `(${((100 * cohort.faulty) / denominator).toFixed(1)}% of ${denominator})`;
    const signature =
      'More faulty devices than devices on the update is what a crash loop that falls back to the embedded bundle produces';
    return cohort.faulty >= minFaulty
      ? {
          verdict: 'unhealthy',
          reason: `Unhealthy: ${counts}. ${signature}, and ${cohort.faulty} meets the minimum of ${minFaulty} faulty devices.`,
        }
      : {
          verdict: 'insufficient-evidence',
          reason: `Not enough evidence: ${counts}. ${signature}, but ${cohort.faulty} is below the minimum of ${minFaulty} faulty devices.`,
        };
  }

  const controlCohort = judgedCohort(control);
  const controlIsUsable = controlCohort !== null && controlCohort.judged >= floor;
  const controlRate = controlIsUsable ? controlCohort.ratePercent : 0;
  const relativeAllowance = controlRate + policy.maxFaultyRateOverControlPercent;
  const allowedRate = Math.min(relativeAllowance, policy.maxFaultyRatePercent);
  const baseline = controlIsUsable ? `control at ${controlRate.toFixed(1)}%` : 'no usable control, so 0%';
  const margin = `${baseline} plus ${policy.maxFaultyRateOverControlPercent} points`;
  // Name the rule that set the allowance: the margin over the control, or the cap.
  const allowance =
    relativeAllowance > policy.maxFaultyRatePercent
      ? `the ${policy.maxFaultyRatePercent.toFixed(1)}% cap (${margin} would allow ${relativeAllowance.toFixed(1)}%)`
      : `the allowed ${allowedRate.toFixed(1)}% (${margin})`;
  const observed = `${cohort.ratePercent.toFixed(1)}% faulty (${cohort.faulty} of ${cohort.judged} reporting devices)`;
  const enoughFaulty = cohort.faulty >= minFaulty;

  if (cohort.judged < floor) {
    if (enoughFaulty && cohort.ratePercent >= policy.smallSampleFaultyRatePercent) {
      return {
        verdict: 'unhealthy',
        reason:
          `Unhealthy on a small sample: ${observed} against the ${policy.smallSampleFaultyRatePercent}% small-sample ` +
          `threshold, on at least ${minFaulty} faulty devices. Only ${cohort.judged} of the ${floor} devices a normal verdict needs have reported.`,
      };
    }
    return {
      verdict: 'insufficient-evidence',
      reason: `Not enough evidence: ${cohort.judged} device(s) have reported on the canary and ${floor} are needed.`,
    };
  }
  if (cohort.ratePercent > allowedRate) {
    return enoughFaulty
      ? {
          verdict: 'unhealthy',
          reason: `Unhealthy: ${observed}, over ${allowance}, on at least ${minFaulty} faulty devices.`,
        }
      : {
          verdict: 'insufficient-evidence',
          reason: `Not enough evidence: ${observed} is over ${allowance}, but on fewer than ${minFaulty} faulty devices.`,
        };
  }
  return { verdict: 'healthy', reason: `Healthy: ${observed}, within ${allowance}.` };
}

/**
 * Why a changed platform has no fleet to judge, or null when it has one.
 *
 * Android 2.6.0 sat as a Play draft while iOS 2.6.0 was live, and its canary
 * stayed at zero devices for days (#6524). Holding for evidence that cannot
 * arrive protects nobody on that platform and freezes the other one.
 *
 * All of these must hold, or the platform is judged normally:
 *   1. The verdict is `insufficient-evidence` (never healthy, never unhealthy).
 *   2. Canary and control counts are valid.
 *   3. No canary device is faulty, and the canary's launch and JS issue
 *      counters come from the snapshot history (not the degraded `state`
 *      answer) and read zero.
 *   4. Canary and control together, counting each cohort as the larger of its
 *      devices-on-update and its reporting devices, are under
 *      `noFleetBelowDevicesPerPlatform`. That cap sits far below the evidence
 *      floor, so a runtime that has started to reach people waits for a verdict.
 */
export function fleetlessReason(
  entry: Pick<RolloutHealth, 'rollout' | 'canary' | 'control' | 'canaryIssues' | 'judgement'>,
  policy: OtaHealthPolicy,
): string | null {
  if (entry.judgement.verdict !== 'insufficient-evidence') {
    return null;
  }
  const cap = policy.noFleetBelowDevicesPerPlatform;
  const canary = judgedCohort(entry.canary);
  const control = judgedCohort(entry.control);
  if (!isCount(cap) || !canary || !control || canary.faulty !== 0) {
    return null;
  }
  const issues = entry.canaryIssues;
  // Only the snapshot history counts: the degraded `state` answer is not evidence of zero issues.
  if (!issues || issues.source !== 'snapshots' || issues.updateIssues !== 0 || issues.runtimeIssues !== 0) {
    return null;
  }
  const devices = Math.max(canary.devicesOnUpdate, canary.judged) + Math.max(control.devicesOnUpdate, control.judged);
  if (devices >= cap) {
    return null;
  }
  return (
    `${entry.rollout.platform} has no fleet to judge: ${devices} device(s) on its canary and control together, ` +
    `under the ${cap}-device no-fleet cap, with no faulty canary device and no canary issues`
  );
}

export interface RolloutHealth {
  rollout: ActiveRollout;
  canaryUpdateUUID: string | null;
  controlUpdateUUID: string | null;
  canary: XpremUpdateHealth | null;
  control: XpremUpdateHealth | null;
  /** Launch and JS issue counts from the newest history point. Reported, not judged. */
  /** `source` is the history's: `snapshots` is real; `state` is the degraded answer the dashboard discards. */
  canaryIssues: { updateIssues: number; runtimeIssues: number; source: string | null } | null;
  judgement: CanaryJudgement;
}

/** Health for explicit update UUIDs, judged the same way a live rollout is. */
export async function readUpdateHealth(
  client: XpremAdminClient,
  canaryUpdateUUID: string,
  controlUpdateUUID: string | null,
  policy: OtaHealthPolicy,
): Promise<Omit<RolloutHealth, 'rollout'>> {
  const updateUUIDs = controlUpdateUUID ? [canaryUpdateUUID, controlUpdateUUID] : [canaryUpdateUUID];
  const [health, history] = await Promise.all([
    client.getUpdateHealth(updateUUIDs),
    client.getUpdateHealthHistory([canaryUpdateUUID]),
  ]);
  const canary = health[canaryUpdateUUID] ?? null;
  const control = controlUpdateUUID ? (health[controlUpdateUUID] ?? null) : null;
  const issues = history.latest[canaryUpdateUUID];
  return {
    canaryUpdateUUID,
    controlUpdateUUID,
    canary,
    control,
    canaryIssues: issues
      ? { updateIssues: issues.updateIssues, runtimeIssues: issues.runtimeIssues, source: history.source }
      : null,
    judgement: judgeCanary(canary, control, policy),
  };
}

/**
 * Health for every platform of a live rollout. The rollout names numeric update
 * ids; health is keyed on update UUIDs, so each id is resolved through the
 * update's details first.
 */
export async function readRolloutHealth(
  client: XpremAdminClient,
  branch: string,
  runtimeVersion: string,
  policy: OtaHealthPolicy,
): Promise<RolloutHealth[]> {
  const rollouts = await readRollout(client, branch, runtimeVersion);
  const uuidOf = async (updateId: XpremId | null): Promise<string | null> =>
    updateId === null ? null : (await client.getUpdateDetails(branch, runtimeVersion, updateId)).updateUUID;
  // Every platform's canary and control at once: they are independent reads.
  const resolved = await Promise.all(
    rollouts.map(async (rollout) => {
      const [canaryUpdateUUID, controlUpdateUUID] = await Promise.all([
        uuidOf(rollout.updateId),
        uuidOf(rollout.controlUpdateId),
      ]);
      return { rollout, canaryUpdateUUID, controlUpdateUUID };
    }),
  );
  const results: RolloutHealth[] = [];
  for (const { rollout, canaryUpdateUUID, controlUpdateUUID } of resolved) {
    if (canaryUpdateUUID === null) {
      results.push({
        rollout,
        canaryUpdateUUID,
        controlUpdateUUID,
        canary: null,
        control: null,
        canaryIssues: null,
        judgement: {
          verdict: 'insufficient-evidence',
          reason: `Not enough evidence: update ${rollout.updateId} has no update UUID, so its health cannot be read.`,
        },
      });
      continue;
    }
    results.push({ rollout, ...(await readUpdateHealth(client, canaryUpdateUUID, controlUpdateUUID, policy)) });
  }
  return results;
}
