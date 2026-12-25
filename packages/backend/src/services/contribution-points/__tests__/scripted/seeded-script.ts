/**
 * The seeded script of the equivalence tests (#8409, plan 7.1): a long valid
 * script of every action kind, drawn by weight from a seed, so a failing run
 * can be replayed from its seed.
 */
import type { ContributionKind } from '@boardsesh/contribution-points';
import { EQ_ALIAS_CLIMBS, EQ_CATALOG_CLIMB, EQ_CLIMBS, EQ_SETTER_OF, EQ_USERS } from '../harness';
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

type ScriptTickState = { label: string; userId: string; climbUuid: string; betas: string[]; imported: boolean };

/** Sends and imports land on the Boardsesh climbs, the catalogue climb and the two alias climbs. */
const SEND_CLIMBS = [...EQ_CLIMBS, EQ_CATALOG_CLIMB, ...EQ_ALIAS_CLIMBS];
/** A moderator can hide any listed climb, Boardsesh-set or not. */
const HIDE_CLIMBS = [...EQ_CLIMBS, EQ_CATALOG_CLIMB];
const [ALIAS_A, ALIAS_X] = EQ_ALIAS_CLIMBS;
/** Where `eq-alias-x` can point: two hops up from `eq-alias-a`. Never back at `a`, so no cycle. */
const ALIAS_X_TARGETS = [EQ_CLIMBS[0], EQ_CLIMBS[1], EQ_CATALOG_CLIMB];
/** A veto per live kind family, including the kinds a later fact can move (beta and setting). */
const VETO_KINDS: readonly ContributionKind[] = [
  'climb_participation',
  'climb_first_send',
  'climb_strength',
  'help_rating_quality',
  'help_rating_grade_scarce',
  'help_beta_first',
  'help_beta_alternative',
  'setting_early',
  'setting_later',
];

/**
 * About `length` valid actions over the six climbers and seven climbs (four
 * Boardsesh-set, one catalogue, two that become aliases), ending with two
 * account deletions: a sender and a setter. Every kind of action is drawn by
 * weight; bursts (8 sends in 80 s) and offline drains (back-dated sends saved
 * together, some with a day only) come as runs. Imported sends and their
 * deletes and re-points, alias re-points two hops up, grade changes and
 * vetoes of every live kind move first sends, strength and setter ranks.
 */
export function seededScript(seed: number, length = 200): ScriptAction[] {
  const random = seededRandom(seed);
  const pick = <Item>(items: readonly Item[]): Item => items[Math.floor(random() * items.length)];
  const actions: ScriptAction[] = [];
  const liveTicks: ScriptTickState[] = [];
  const nativeTicks = () => liveTicks.filter((tick) => !tick.imported);
  const importedTicks = () => liveTicks.filter((tick) => tick.imported);
  const hidden = new Set<string>();
  const drafts = new Set<string>();
  const deletedUsers = new Set<string>();
  let labels = 0;
  let videos = 0;

  const climbers = () => EQ_USERS.filter((userId) => !deletedUsers.has(userId));
  const send = (userId: string, extra: Partial<Extract<ScriptAction, { kind: 'send' }>> = {}) => {
    const label = `t${++labels}`;
    const climbUuid = extra.climbUuid ?? pick(SEND_CLIMBS);
    const status = extra.status ?? pick<TickStatus>(['send', 'send', 'flash', 'attempt']);
    const quality = pick([null, 2, 3, 4, 5]);
    actions.push({ kind: 'send', label, userId, quality, ...extra, climbUuid, status });
    liveTicks.push({ label, userId, climbUuid, betas: [], imported: false });
  };
  const importSend = (userId: string) => {
    const label = `t${++labels}`;
    const climbUuid = pick(SEND_CLIMBS);
    actions.push({ kind: 'importedSend', label, userId, climbUuid, climbedAgoMs: pick([DAY_MS, 30 * DAY_MS]) });
    liveTicks.push({ label, userId, climbUuid, betas: [], imported: true });
  };
  const deleteTick = (tick: ScriptTickState) => {
    liveTicks.splice(liveTicks.indexOf(tick), 1);
    actions.push(tick.imported ? { kind: 'deleteImport', label: tick.label } : { kind: 'delete', label: tick.label });
  };
  const repointImport = (tick: ScriptTickState) => {
    tick.climbUuid = pick(SEND_CLIMBS.filter((climbUuid) => climbUuid !== tick.climbUuid));
    actions.push({ kind: 'repointImport', label: tick.label, climbUuid: tick.climbUuid });
  };
  const alias = () =>
    actions.push(
      random() < 0.4
        ? { kind: 'alias', aliasUuid: ALIAS_A, canonicalUuid: ALIAS_X }
        : { kind: 'alias', aliasUuid: ALIAS_X, canonicalUuid: pick(ALIAS_X_TARGETS) },
    );
  const vetoLive = () =>
    actions.push({ kind: 'vetoLive', contributionKind: pick(VETO_KINDS), pick: Math.floor(random() * 1000) });
  const deleteAccount = (userId: string) => {
    actions.push({ kind: 'deleteAccount', userId });
    deletedUsers.add(userId);
    liveTicks.splice(0, liveTicks.length, ...liveTicks.filter((tick) => tick.userId !== userId));
  };

  const draws: Array<[number, () => void]> = [
    [30, () => send(pick(climbers()))],
    [6, () => nativeTicks().length > 0 && actions.push({ kind: 'replay', label: pick(nativeTicks()).label })],
    [
      10,
      () => {
        if (nativeTicks().length === 0) {
          return;
        }
        const status = pick<TickStatus | undefined>([undefined, 'send', 'flash', 'attempt']);
        actions.push({ kind: 'update', label: pick(nativeTicks()).label, status, quality: pick([null, 1, 3, 4, 5]) });
      },
    ],
    [7, () => liveTicks.length > 0 && deleteTick(pick(liveTicks))],
    [2, () => importedTicks().length > 0 && repointImport(pick(importedTicks()))],
    [2, alias],
    [
      6,
      () =>
        nativeTicks().length > 0 &&
        actions.push({ kind: 'tickAudience', label: pick(nativeTicks()).label, audience: pick(['only_me', 'public']) }),
    ],
    [
      3,
      () => {
        const climbUuid = pick(HIDE_CLIMBS);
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
        const withoutBeta = nativeTicks().filter((tick) => tick.betas.length === 0);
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
        const withBeta = nativeTicks().filter((tick) => tick.betas.length > 0);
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
    [4, () => importSend(pick(climbers()))],
    [
      3,
      () =>
        actions.push({ kind: 'grade', climbUuid: pick(EQ_CLIMBS), localGrade: pick<number | null>([null, 90, 96]) }),
    ],
    [4, vetoLive],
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
  // Imports are deleted and re-pointed, aliases chained and rows vetoed in every script.
  if (!actions.some((action) => action.kind === 'alias')) {
    actions.push({ kind: 'alias', aliasUuid: ALIAS_A, canonicalUuid: ALIAS_X });
    actions.push({ kind: 'alias', aliasUuid: ALIAS_X, canonicalUuid: EQ_CLIMBS[0] });
  }
  if (
    !actions.some((action) => action.kind === 'repointImport') ||
    !actions.some((action) => action.kind === 'deleteImport')
  ) {
    importSend(climbers()[0]);
    const tick = importedTicks()[importedTicks().length - 1];
    repointImport(tick);
    deleteTick(tick);
  }
  if (!actions.some((action) => action.kind === 'vetoLive')) {
    vetoLive();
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
