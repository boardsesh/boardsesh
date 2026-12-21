/**
 * The seeded script of the equivalence tests (#8409, plan 7.1): a long valid
 * script of every action kind, drawn by weight from a seed, so a failing run
 * can be replayed from its seed.
 */
import { climbSourceId } from '@boardsesh/contribution-points';
import { EQ_BOARD, EQ_CLIMBS, EQ_SETTER_OF, EQ_USERS } from '../harness';
import type { ScriptAction, TickStatus } from './actions';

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
 * drawn by weight; bursts (8 sends in 80 s) and offline drains (back-dated
 * sends saved together, some with a day only) come as runs. Imported sends,
 * grade changes and vetoes move first sends, strength and setter ranks.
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
    [
      3,
      () =>
        actions.push({
          kind: 'importedSend',
          label: `t${++labels}`,
          userId: pick(climbers()),
          climbUuid: pick(EQ_CLIMBS),
          climbedAgoMs: pick([DAY_MS, 30 * DAY_MS]),
        }),
    ],
    [
      3,
      () =>
        actions.push({ kind: 'grade', climbUuid: pick(EQ_CLIMBS), localGrade: pick<number | null>([null, 90, 96]) }),
    ],
    [
      2,
      () =>
        actions.push({
          kind: 'veto',
          earnerId: pick(climbers()),
          contributionKind: 'climb_first_send',
          sourceId: climbSourceId(EQ_BOARD, pick(EQ_CLIMBS)),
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
