/**
 * The scripted actions of the equivalence tests (#8409, plan 7.1), each made
 * through the real write path a climber, a setter, a moderator or the Aurora
 * sync uses. `createScriptRunner` performs them on the test clock and runs the
 * worker after every one; `seededScript` (seeded-script.ts) writes a long valid
 * script from a seed.
 *
 * Ticks are named by labels, so a script can save, rate, replay and delete
 * the same tick without knowing its uuid. The uuids are fixed by the label's
 * order, the way an offline client names a tick before it is sent.
 */
import type { ConnectionContext } from '@boardsesh/shared-schema';
import type { climbProposals } from '@boardsesh/db/schema';
import {
  boardClimbAliases,
  boardClimbGrades,
  boardClimbs,
  boardseshTicks,
  contributionPoints,
} from '@boardsesh/db/schema';
import { upsertBetaLinks } from '@boardsesh/aurora-sync/sync';
import type { ContributionKind } from '@boardsesh/contribution-points';
import { and, asc, eq, isNull } from 'drizzle-orm';
import { db, type Database } from '../../../../db/client';
import { climbMutations } from '../../../../graphql/resolvers/climbs/mutations';
import { applyProposalEffect, revertProposalEffect } from '../../../../graphql/resolvers/social/proposals/effects';
import { tickMutations } from '../../../../graphql/resolvers/ticks/mutations';
import { betaPrivacyEntityId, setContentPrivacy } from '../../../privacy';
import { revokeContribution } from '../../revoke';
import { deleteAccountOf, postUserBeta } from '../fixtures';
import { advanceClock, EQ_ADMIN, EQ_BOARD, EQ_SETTER_OF, EQ_USERS, runWorker, type DeletedSources } from '../harness';
import { performReferralStep, type ReferralStep } from './referral-actions';

export const EQ_ANGLE = 40;
/** Every action happens this long after the one before, so server times never tie. */
const STEP_MS = 1_000;

export type TickStatus = 'flash' | 'send' | 'attempt';
export type Audience = 'public' | 'followers' | 'only_me';

export type ScriptAction =
  | {
      kind: 'send';
      label: string;
      userId: string;
      climbUuid: string;
      status?: TickStatus;
      quality?: number | null;
      angle?: number;
      /** An offline tick: climbed this long before the server saw it. */
      climbedAgoMs?: number;
      /** Logged with a calendar day only, as the date picker does. */
      dayPrecision?: boolean;
    }
  /** The offline outbox sending the same tick again. */
  | { kind: 'replay'; label: string }
  | { kind: 'update'; label: string; status?: TickStatus; quality?: number | null }
  | { kind: 'delete'; label: string }
  | { kind: 'tickAudience'; label: string; audience: Audience }
  /** A moderator's approved hide proposal, or its revert. */
  | { kind: 'hide'; climbUuid: string; hidden: boolean }
  /** The setter's "Hide it again" and republish. */
  | { kind: 'draft'; climbUuid: string; isDraft: boolean }
  /** A video attached to the tick; verified videos carry a thumbnail. */
  | { kind: 'beta'; label: string; link: string; verified: boolean }
  | { kind: 'betaAudience'; label: string; link: string; audience: Audience }
  | { kind: 'auroraBeta'; climbUuid: string; link: string; createdAt: string }
  /** A send the Aurora sync imported, climbed this long before it arrived. It only blocks first sends. */
  | { kind: 'importedSend'; label: string; userId: string; climbUuid: string; climbedAgoMs: number }
  /** The Aurora sync deleting an imported send. */
  | { kind: 'deleteImport'; label: string }
  /** The Aurora sync moving an imported send to another climb, as a re-matched upstream climb does. */
  | { kind: 'repointImport'; label: string; climbUuid: string }
  /** An alias row written or re-pointed (`board_climb_aliases`), as the catalogue sync does. */
  | { kind: 'alias'; aliasUuid: string; canonicalUuid: string }
  /** The nightly crowd grade at a climb-angle, or its removal (`null`). */
  | { kind: 'grade'; climbUuid: string; angle?: number; localGrade: number | null }
  /** An admin veto of one ledger row identity. */
  | { kind: 'veto'; earnerId: string; contributionKind: ContributionKind; sourceId: string }
  /**
   * An admin veto of a row live when the step runs: the `pick`-th (modulo) of
   * that kind's live rows in (earner, source) order. Nothing when none is live.
   */
  | { kind: 'vetoLive'; contributionKind: ContributionKind; pick: number }
  | { kind: 'deleteAccount'; userId: string }
  /** An invite step (scripted/referral-actions.ts). */
  | { kind: 'referral'; step: ReferralStep }
  | { kind: 'wait'; ms: number };

type ScriptTick = { uuid: string; userId: string; climbUuid: string; input: Record<string, unknown> };

const context = (userId: string): ConnectionContext =>
  ({ connectionId: `eq-${userId}`, isAuthenticated: true, userId }) as ConnectionContext;

function hideProposal(climbUuid: string): typeof climbProposals.$inferSelect {
  return {
    id: -1,
    uuid: `eq-hide-${climbUuid}`,
    climbUuid,
    boardType: EQ_BOARD,
    angle: null,
    proposerId: EQ_USERS[4],
    type: 'hide',
    proposedValue: 'true',
    currentValue: 'false',
    status: 'approved',
    reason: null,
    resolvedAt: new Date(),
    resolvedBy: null,
    createdAt: new Date(),
  };
}

function tickUuidFor(ordinal: number): string {
  return `e9000000-0000-4000-8000-${ordinal.toString(16).padStart(12, '0')}`;
}

function sendInput(action: Extract<ScriptAction, { kind: 'send' }>, uuid: string): Record<string, unknown> {
  const status = action.status ?? 'send';
  const climbedAt = new Date(Date.now() - (action.climbedAgoMs ?? 0));
  return {
    uuid,
    boardType: EQ_BOARD,
    climbUuid: action.climbUuid,
    angle: action.angle ?? EQ_ANGLE,
    isMirror: false,
    status,
    attemptCount: status === 'attempt' ? 3 : 1,
    quality: status === 'attempt' ? null : (action.quality ?? null),
    difficulty: 17,
    isBenchmark: false,
    comment: '',
    climbedAt: climbedAt.toISOString(),
    ...(action.dayPrecision
      ? { reportingTime: { precision: 'day', date: climbedAt.toISOString().slice(0, 10), timeZone: 'UTC' } }
      : {}),
  };
}

export type ScriptRunner = {
  run(action: ScriptAction): Promise<void>;
  runAll(actions: readonly ScriptAction[]): Promise<void>;
  tickUuid(label: string): string;
  deleted(): DeletedSources;
};

/**
 * Perform actions one at a time, each `STEP_MS` after the last, and run the
 * worker after each through `database` (a session TimeZone, say).
 */
export function createScriptRunner(database: Database = db): ScriptRunner {
  const ticks = new Map<string, ScriptTick>();
  const deletedUserIds = new Set<string>();
  const accountTickUuids = new Set<string>();
  const deletedTickUuids = new Set<string>();

  const tickOf = (label: string): ScriptTick => {
    const tick = ticks.get(label);
    if (!tick) {
      throw new Error(`No tick labelled ${label}`);
    }
    return tick;
  };

  async function perform(action: ScriptAction): Promise<void> {
    switch (action.kind) {
      case 'send': {
        const uuid = tickUuidFor(ticks.size + 1);
        const input = sendInput(action, uuid);
        ticks.set(action.label, { uuid, userId: action.userId, climbUuid: action.climbUuid, input });
        await tickMutations.saveTick(undefined, { input }, context(action.userId));
        return;
      }
      case 'replay': {
        const tick = tickOf(action.label);
        await tickMutations.saveTick(undefined, { input: tick.input }, context(tick.userId));
        return;
      }
      case 'update': {
        const tick = tickOf(action.label);
        const input = {
          ...(action.status ? { status: action.status, attemptCount: action.status === 'attempt' ? 3 : 1 } : {}),
          ...(action.quality !== undefined ? { quality: action.quality } : {}),
        };
        await tickMutations.updateTick(undefined, { uuid: tick.uuid, input }, context(tick.userId));
        return;
      }
      case 'delete': {
        const tick = tickOf(action.label);
        await tickMutations.deleteTick(undefined, { uuid: tick.uuid }, context(tick.userId));
        deletedTickUuids.add(tick.uuid);
        return;
      }
      case 'tickAudience': {
        const tick = tickOf(action.label);
        await db.transaction((tx) => setContentPrivacy(tx, tick.userId, 'tick', tick.uuid, action.audience, 0));
        return;
      }
      case 'hide': {
        const proposal = hideProposal(action.climbUuid);
        await db.transaction((tx) =>
          action.hidden ? applyProposalEffect(proposal, tx) : revertProposalEffect(proposal, tx),
        );
        return;
      }
      case 'draft': {
        // A published climb is editable for 24 hours, and the script runs over weeks:
        // reopen the window. Nothing the planners read changes with `published_at`.
        await db
          .update(boardClimbs)
          .set({ publishedAt: new Date().toISOString() })
          .where(and(eq(boardClimbs.boardType, EQ_BOARD), eq(boardClimbs.uuid, action.climbUuid)));
        const input = { uuid: action.climbUuid, boardType: EQ_BOARD, isDraft: action.isDraft };
        await climbMutations.updateClimb(undefined, { input }, context(EQ_SETTER_OF[action.climbUuid]));
        return;
      }
      case 'beta': {
        const tick = tickOf(action.label);
        const inserted = await postUserBeta({
          boardType: EQ_BOARD,
          climbUuid: tick.climbUuid,
          link: action.link,
          tickUuid: tick.uuid,
          boardId: null,
          angle: EQ_ANGLE,
          thumbnail: action.verified ? `https://example.com/${tick.uuid}.jpg` : null,
          foreignUsername: null,
          createdAt: new Date().toISOString(),
          createdByUserId: tick.userId,
        });
        // A tick holds one video, and a link is one row: a script that repeats either is wrong.
        if (!inserted) {
          throw new Error(`Beta ${action.link} was not inserted`);
        }
        return;
      }
      case 'betaAudience': {
        const tick = tickOf(action.label);
        const entityId = betaPrivacyEntityId(EQ_BOARD, tick.climbUuid, action.link);
        await db.transaction((tx) => setContentPrivacy(tx, tick.userId, 'beta', entityId, action.audience, 0));
        return;
      }
      case 'auroraBeta': {
        const row = {
          climb_uuid: action.climbUuid,
          link: action.link,
          foreign_username: 'upstream',
          angle: EQ_ANGLE,
          thumbnail: null,
          is_listed: true,
          created_at: action.createdAt,
        };
        await db.transaction((tx) => upsertBetaLinks(tx, EQ_BOARD, [row]));
        return;
      }
      case 'importedSend': {
        const uuid = tickUuidFor(ticks.size + 1);
        const now = new Date();
        ticks.set(action.label, { uuid, userId: action.userId, climbUuid: action.climbUuid, input: {} });
        await db.insert(boardseshTicks).values({
          uuid,
          userId: action.userId,
          boardType: EQ_BOARD,
          climbUuid: action.climbUuid,
          angle: EQ_ANGLE,
          status: 'send',
          origin: 'aurora_pull',
          attemptCount: 1,
          climbedAt: new Date(now.getTime() - action.climbedAgoMs).toISOString(),
          createdAt: now.toISOString(),
          updatedAt: now.toISOString(),
        });
        return;
      }
      case 'deleteImport': {
        const tick = tickOf(action.label);
        await db.delete(boardseshTicks).where(eq(boardseshTicks.uuid, tick.uuid));
        deletedTickUuids.add(tick.uuid);
        return;
      }
      case 'repointImport': {
        const tick = tickOf(action.label);
        await db
          .update(boardseshTicks)
          .set({ climbUuid: action.climbUuid, updatedAt: new Date().toISOString() })
          .where(eq(boardseshTicks.uuid, tick.uuid));
        ticks.set(action.label, { ...tick, climbUuid: action.climbUuid });
        return;
      }
      case 'alias': {
        await db
          .insert(boardClimbAliases)
          .values({
            boardType: EQ_BOARD,
            aliasUuid: action.aliasUuid,
            canonicalUuid: action.canonicalUuid,
            source: 'eq',
          })
          .onConflictDoUpdate({
            target: [boardClimbAliases.boardType, boardClimbAliases.aliasUuid],
            set: { canonicalUuid: action.canonicalUuid, lastSeenAt: new Date() },
          });
        return;
      }
      case 'grade': {
        const angle = action.angle ?? EQ_ANGLE;
        if (action.localGrade === null) {
          await db
            .delete(boardClimbGrades)
            .where(
              and(
                eq(boardClimbGrades.boardType, EQ_BOARD),
                eq(boardClimbGrades.climbUuid, action.climbUuid),
                eq(boardClimbGrades.angle, angle),
              ),
            );
          return;
        }
        await db
          .insert(boardClimbGrades)
          .values({
            boardType: EQ_BOARD,
            climbUuid: action.climbUuid,
            angle,
            localGrade: action.localGrade,
            confidence: 'confirmed',
            modelVersion: 'eq',
            coeffVersion: 'eq',
          })
          .onConflictDoUpdate({
            target: [boardClimbGrades.boardType, boardClimbGrades.climbUuid, boardClimbGrades.angle],
            set: { localGrade: action.localGrade },
          });
        return;
      }
      case 'veto': {
        const revocation = {
          userId: action.earnerId,
          kind: action.contributionKind,
          sourceId: action.sourceId,
          reason: 'equivalence script',
          adminId: EQ_ADMIN,
        };
        await db.transaction((tx) => revokeContribution(tx, revocation));
        return;
      }
      case 'vetoLive': {
        const live = await db
          .select({ userId: contributionPoints.userId, sourceId: contributionPoints.sourceId })
          .from(contributionPoints)
          .where(and(eq(contributionPoints.kind, action.contributionKind), isNull(contributionPoints.revokedAt)))
          .orderBy(asc(contributionPoints.userId), asc(contributionPoints.sourceId));
        const target = live[action.pick % Math.max(1, live.length)];
        if (target) {
          const revocation = {
            userId: target.userId,
            kind: action.contributionKind,
            sourceId: target.sourceId,
            reason: 'equivalence script',
            adminId: EQ_ADMIN,
          };
          await db.transaction((tx) => revokeContribution(tx, revocation));
        }
        return;
      }
      case 'deleteAccount': {
        await deleteAccountOf(action.userId);
        deletedUserIds.add(action.userId);
        for (const tick of ticks.values()) {
          if (tick.userId === action.userId) {
            accountTickUuids.add(tick.uuid);
          }
        }
        return;
      }
      case 'referral':
        await performReferralStep(action.step);
        return;
      case 'wait':
        advanceClock(action.ms);
        return;
    }
  }

  const runner: ScriptRunner = {
    async run(action) {
      advanceClock(STEP_MS);
      try {
        await perform(action);
      } catch (error) {
        throw new Error(`Action failed: ${JSON.stringify(action)}`, { cause: error });
      }
      await runWorker(database);
    },
    async runAll(actions) {
      for (const action of actions) {
        await runner.run(action);
      }
    },
    tickUuid: (label) => tickOf(label).uuid,
    deleted: () => ({
      userIds: [...deletedUserIds],
      accountTickUuids: [...accountTickUuids],
      tickUuids: [...deletedTickUuids],
    }),
  };
  return runner;
}
