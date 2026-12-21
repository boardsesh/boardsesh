/**
 * The scripted actions of the equivalence tests (#8409, plan 7.1), each made
 * through the real write path a climber, a setter, a moderator or the Aurora
 * sync uses. `createScriptRunner` performs them on the test clock and runs the
 * worker after every one; `seededScript` writes a long valid script from a seed.
 *
 * Ticks are named by labels, so a script can save, rate, replay and delete
 * the same tick without knowing its uuid. The uuids are fixed by the label's
 * order, the way an offline client names a tick before it is sent.
 */
import type { ConnectionContext } from '@boardsesh/shared-schema';
import type { climbProposals } from '@boardsesh/db/schema';
import { boardClimbs } from '@boardsesh/db/schema';
import { upsertBetaLinks } from '@boardsesh/aurora-sync/sync';
import { and, eq } from 'drizzle-orm';
import { db, type Database } from '../../../../db/client';
import { climbMutations } from '../../../../graphql/resolvers/climbs/mutations';
import { applyProposalEffect, revertProposalEffect } from '../../../../graphql/resolvers/social/proposals/effects';
import { insertUserBetaLink } from '../../../../graphql/resolvers/ticks/insert-beta-link';
import { tickMutations } from '../../../../graphql/resolvers/ticks/mutations';
import { betaPrivacyEntityId, setContentPrivacy } from '../../../privacy';
import { deleteAccountOf } from '../fixtures';
import { advanceClock, EQ_BOARD, EQ_CLIMBS, EQ_SETTER_OF, EQ_USERS, runWorker, type DeletedSources } from '../harness';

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
  | { kind: 'deleteAccount'; userId: string }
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
        const inserted = await db.transaction((tx) =>
          insertUserBetaLink(tx, {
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
          }),
        );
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

// ── The seeded script ────────────────────────────────────────────────────────

const MINUTE_MS = 60_000;
const DAY_MS = 24 * 60 * MINUTE_MS;
const WAITS_MS = [MINUTE_MS, 60 * MINUTE_MS, 9 * 60 * MINUTE_MS, DAY_MS, 3 * DAY_MS, 11 * DAY_MS];

/** mulberry32: a small seeded generator, so a failing script can be replayed from its seed. */
function seededRandom(seed: number): () => number {
  let state = seed >>> 0;
  return () => {
    state = (state + 0x6d2b79f5) >>> 0;
    let mixed = state;
    mixed = Math.imul(mixed ^ (mixed >>> 15), mixed | 1);
    mixed ^= mixed + Math.imul(mixed ^ (mixed >>> 7), mixed | 61);
    return ((mixed ^ (mixed >>> 14)) >>> 0) / 4294967296;
  };
}

type ScriptTickState = { label: string; userId: string; climbUuid: string; betas: string[] };

/**
 * About `length` valid actions over the six climbers and four climbs, ending
 * with two account deletions: a sender and a setter. Every kind of action is
 * drawn by weight; bursts (8 sends in 80 s, a catch-up batch) and offline
 * drains (back-dated sends saved together, some with a day only) come as runs.
 */
export function seededScript(seed: number, length = 200): ScriptAction[] {
  const random = seededRandom(seed);
  const pick = <Item>(items: readonly Item[]): Item => items[Math.floor(random() * items.length)];
  const actions: ScriptAction[] = [];
  const liveTicks: ScriptTickState[] = [];
  const hidden = new Set<string>();
  const drafts = new Set<string>();
  const deletedUsers = new Set<string>();
  let labels = 0;
  let videos = 0;

  const climbers = () => EQ_USERS.filter((userId) => !deletedUsers.has(userId));
  const send = (userId: string, extra: Partial<Extract<ScriptAction, { kind: 'send' }>> = {}) => {
    const label = `t${++labels}`;
    const climbUuid = extra.climbUuid ?? pick(EQ_CLIMBS);
    const status = extra.status ?? pick<TickStatus>(['send', 'send', 'flash', 'attempt']);
    const quality = pick([null, 2, 3, 4, 5]);
    actions.push({ kind: 'send', label, userId, quality, ...extra, climbUuid, status });
    liveTicks.push({ label, userId, climbUuid, betas: [] });
  };
  const deleteAccount = (userId: string) => {
    actions.push({ kind: 'deleteAccount', userId });
    deletedUsers.add(userId);
    liveTicks.splice(0, liveTicks.length, ...liveTicks.filter((tick) => tick.userId !== userId));
  };

  const draws: Array<[number, () => void]> = [
    [30, () => send(pick(climbers()))],
    [6, () => liveTicks.length > 0 && actions.push({ kind: 'replay', label: pick(liveTicks).label })],
    [
      10,
      () => {
        if (liveTicks.length === 0) {
          return;
        }
        const status = pick<TickStatus | undefined>([undefined, 'send', 'flash', 'attempt']);
        actions.push({ kind: 'update', label: pick(liveTicks).label, status, quality: pick([null, 1, 3, 4, 5]) });
      },
    ],
    [
      7,
      () => {
        if (liveTicks.length === 0) {
          return;
        }
        const tick = liveTicks.splice(Math.floor(random() * liveTicks.length), 1)[0];
        actions.push({ kind: 'delete', label: tick.label });
      },
    ],
    [
      6,
      () =>
        liveTicks.length > 0 &&
        actions.push({ kind: 'tickAudience', label: pick(liveTicks).label, audience: pick(['only_me', 'public']) }),
    ],
    [
      3,
      () => {
        const climbUuid = pick(EQ_CLIMBS);
        actions.push({ kind: 'hide', climbUuid, hidden: !hidden.has(climbUuid) });
        if (hidden.has(climbUuid)) {
          hidden.delete(climbUuid);
        } else {
          hidden.add(climbUuid);
        }
      },
    ],
    [
      3,
      () => {
        const climbUuid = pick(EQ_CLIMBS);
        if (deletedUsers.has(EQ_SETTER_OF[climbUuid])) {
          return;
        }
        actions.push({ kind: 'draft', climbUuid, isDraft: !drafts.has(climbUuid) });
        if (drafts.has(climbUuid)) {
          drafts.delete(climbUuid);
        } else {
          drafts.add(climbUuid);
        }
      },
    ],
    [
      7,
      () => {
        const withoutBeta = liveTicks.filter((tick) => tick.betas.length === 0);
        if (withoutBeta.length === 0) {
          return;
        }
        const tick = pick(withoutBeta);
        const link = `https://www.instagram.com/reel/EqSeed${seed}V${++videos}/`;
        tick.betas.push(link);
        actions.push({ kind: 'beta', label: tick.label, link, verified: random() < 0.75 });
      },
    ],
    [
      3,
      () => {
        const withBeta = liveTicks.filter((tick) => tick.betas.length > 0);
        if (withBeta.length === 0) {
          return;
        }
        const tick = pick(withBeta);
        actions.push({
          kind: 'betaAudience',
          label: tick.label,
          link: pick(tick.betas),
          audience: pick(['only_me', 'public']),
        });
      },
    ],
    [
      1,
      () =>
        actions.push({
          kind: 'auroraBeta',
          climbUuid: pick(EQ_CLIMBS),
          link: `https://www.instagram.com/p/EqAurora${seed}V${++videos}/`,
          createdAt: pick(['2020-01-01 00:00:00.000000', '2026-12-01 00:00:00.000000']),
        }),
    ],
    [10, () => actions.push({ kind: 'wait', ms: pick(WAITS_MS) })],
    [
      2,
      () => {
        const userId = pick(climbers());
        for (let index = 0; index < 8; index++) {
          send(userId, { status: 'send' });
          actions.push({ kind: 'wait', ms: 10_000 });
        }
      },
    ],
    [
      3,
      () => {
        const userId = pick(climbers());
        for (let index = 0; index < 4; index++) {
          send(userId, { status: 'send', climbedAgoMs: (index + 1) * 5 * DAY_MS, dayPrecision: random() < 0.5 });
        }
      },
    ],
  ];
  const totalWeight = draws.reduce((sum, [weight]) => sum + weight, 0);

  while (actions.length < length - 2) {
    let roll = random() * totalWeight;
    const draw = draws.find(([weight]) => (roll -= weight) < 0) ?? draws[0];
    draw[1]();
    // A sender's account goes three quarters in, so later actions run without them.
    if (actions.length >= Math.floor(length * 0.75) && !deletedUsers.has(EQ_USERS[4])) {
      deleteAccount(EQ_USERS[4]);
    }
  }
  // Every kind appears in every script, however the draws fell.
  if (!actions.some((action) => action.kind === 'auroraBeta')) {
    actions.push({
      kind: 'auroraBeta',
      climbUuid: pick(EQ_CLIMBS),
      link: `https://www.instagram.com/p/EqAurora${seed}V${++videos}/`,
      createdAt: '2020-01-01 00:00:00.000000',
    });
  }
  // Climbs come back before the end, so the final ledger has rows on all four.
  for (const climbUuid of hidden) {
    actions.push({ kind: 'hide', climbUuid, hidden: false });
  }
  for (const climbUuid of drafts) {
    if (!deletedUsers.has(EQ_SETTER_OF[climbUuid])) {
      actions.push({ kind: 'draft', climbUuid, isDraft: false });
    }
  }
  deleteAccount(EQ_USERS[2]);
  return actions;
}
