/**
 * Rebuild equals incremental for the catalogue paths (#8409,
 * `science-alignment.md` 6.3, 6.4 and 7.1): an imported send that blocked a
 * first send is deleted, then one is moved to another climb; an alias two
 * hops up is re-pointed so an import leaves a climb; and a moderator hides a
 * catalogue climb, which has no Boardsesh author. Real write paths, the
 * worker after every step, then `assertRebuildEquivalence`.
 */
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vite-plus/test';

vi.mock('../../analytics/posthog', () => ({ captureBackendEvent: vi.fn(() => true) }));
vi.mock('../../../events', () => ({ publishSocialEvent: vi.fn(async () => undefined) }));
vi.mock('../../../lib/web-revalidate', () => ({ notifyClimbRevalidated: vi.fn(async () => undefined) }));
vi.mock('../../../graphql/resolvers/ticks/debounced-climb-stats-publisher', () => ({
  queueClimbStatsRecompute: vi.fn(),
  recomputeClimbStatsNow: vi.fn(async () => {}),
}));
vi.mock('../../../graphql/resolvers/sessions/debounced-stats-publisher', () => ({
  publishDebouncedSessionStats: vi.fn(),
}));
vi.mock('../../../graphql/resolvers/board-presence/stats', () => ({ queueBoardStatsPublish: vi.fn() }));

import { setupWorkerDatabase } from '../../../__tests__/worker-db';
import { createScriptRunner } from './scripted/actions';
import {
  assertRebuildEquivalence,
  EQ_ALIAS_CLIMBS,
  EQ_CATALOG_CLIMB,
  EQ_CLIMBS,
  EQ_USERS,
  resetEquivalenceWorld,
  snapshotLedger,
  useScriptClock,
} from './harness';

const [SETTER_ONE, SETTER_TWO, , , SENDER, OTHER_SENDER] = EQ_USERS;
const [CLIMB_ONE, CLIMB_TWO] = EQ_CLIMBS;
const [ALIAS_A, ALIAS_X] = EQ_ALIAS_CLIMBS;
const DAY_MS = 24 * 60 * 60 * 1000;
const TIMEOUT_MS = 480_000;

/** Live rows of a kind as `earner climb`, in code-unit order. */
async function rowsOf(kind: string): Promise<string[]> {
  return (await snapshotLedger()).live
    .filter((row) => row.kind === kind)
    .map((row) => `${row.userId} ${row.climbUuid}`)
    .sort();
}

beforeAll(async () => {
  await setupWorkerDatabase();
});

beforeEach(async () => {
  useScriptClock();
  await resetEquivalenceWorld();
});

afterEach(() => {
  vi.useRealTimers();
});

describe('contribution points rebuild equals incremental: imports, aliases and catalogue climbs', () => {
  it(
    'pays a first send again once the import before it is deleted, and moves the block with a re-pointed import',
    async () => {
      const runner = createScriptRunner();
      await runner.runAll([
        { kind: 'send', label: 'native-one', userId: SENDER, climbUuid: CLIMB_ONE },
        { kind: 'importedSend', label: 'import', userId: SENDER, climbUuid: CLIMB_ONE, climbedAgoMs: 30 * DAY_MS },
      ]);
      expect(await rowsOf('climb_first_send')).toEqual([]);
      expect(await rowsOf('setting_early')).toEqual([]);

      await runner.run({ kind: 'deleteImport', label: 'import' });
      expect(await rowsOf('climb_first_send')).toEqual([`${SENDER} ${CLIMB_ONE}`]);
      expect(await rowsOf('setting_early')).toEqual([`${SETTER_ONE} ${CLIMB_ONE}`]);

      // An import blocks the second climb, then the sync re-matches it to the first.
      await runner.runAll([
        { kind: 'send', label: 'native-two', userId: SENDER, climbUuid: CLIMB_TWO },
        { kind: 'importedSend', label: 'moved', userId: SENDER, climbUuid: CLIMB_TWO, climbedAgoMs: 30 * DAY_MS },
      ]);
      expect(await rowsOf('climb_first_send')).toEqual([`${SENDER} ${CLIMB_ONE}`]);
      await runner.run({ kind: 'repointImport', label: 'moved', climbUuid: CLIMB_ONE });
      expect(await rowsOf('climb_first_send')).toEqual([`${SENDER} ${CLIMB_TWO}`]);
      expect(await rowsOf('setting_early')).toEqual([`${SETTER_TWO} ${CLIMB_TWO}`]);
      await assertRebuildEquivalence(runner.deleted());
    },
    TIMEOUT_MS,
  );

  it(
    'follows an alias re-pointed two hops up, moving an import and a native send to the new climb',
    async () => {
      const runner = createScriptRunner();
      // a → x → the first climb.
      await runner.runAll([
        { kind: 'alias', aliasUuid: ALIAS_A, canonicalUuid: ALIAS_X },
        { kind: 'alias', aliasUuid: ALIAS_X, canonicalUuid: CLIMB_ONE },
        { kind: 'send', label: 'sender-one', userId: SENDER, climbUuid: CLIMB_ONE, quality: 4 },
        // An import on `a` resolves to the first climb and blocks the sender's first send there.
        { kind: 'importedSend', label: 'import-a', userId: SENDER, climbUuid: ALIAS_A, climbedAgoMs: 30 * DAY_MS },
        // Another climber's native send on `a` counts on the first climb.
        { kind: 'send', label: 'other-a', userId: OTHER_SENDER, climbUuid: ALIAS_A },
      ]);
      expect(await rowsOf('climb_first_send')).toEqual([`${OTHER_SENDER} ${CLIMB_ONE}`]);
      expect(await rowsOf('setting_early')).toEqual([`${SETTER_ONE} ${CLIMB_ONE}`]);

      // x now points at the second climb: everything on `a` moves there, two hops from the change.
      await runner.run({ kind: 'alias', aliasUuid: ALIAS_X, canonicalUuid: CLIMB_TWO });
      expect(await rowsOf('climb_first_send')).toEqual([`${SENDER} ${CLIMB_ONE}`, `${OTHER_SENDER} ${CLIMB_TWO}`]);
      expect(await rowsOf('setting_early')).toEqual([`${SETTER_ONE} ${CLIMB_ONE}`, `${SETTER_TWO} ${CLIMB_TWO}`]);
      await assertRebuildEquivalence(runner.deleted());
    },
    TIMEOUT_MS,
  );

  it(
    'takes back and restores the rows on a catalogue climb a moderator hides and shows again',
    async () => {
      const runner = createScriptRunner();
      await runner.runAll([
        { kind: 'send', label: 'catalogue-one', userId: SENDER, climbUuid: EQ_CATALOG_CLIMB, quality: 4 },
        { kind: 'send', label: 'catalogue-two', userId: OTHER_SENDER, climbUuid: EQ_CATALOG_CLIMB, status: 'attempt' },
      ]);
      const shown = await snapshotLedger();
      expect(await rowsOf('climb_first_send')).toEqual([`${SENDER} ${EQ_CATALOG_CLIMB}`]);
      expect(await rowsOf('climb_participation')).toHaveLength(2);
      // No Boardsesh author: nobody is paid for setting it.
      expect(shown.live.some((row) => String(row.kind).startsWith('setting_'))).toBe(false);

      await runner.run({ kind: 'hide', climbUuid: EQ_CATALOG_CLIMB, hidden: true });
      expect((await snapshotLedger()).live).toEqual([]);

      await runner.run({ kind: 'hide', climbUuid: EQ_CATALOG_CLIMB, hidden: false });
      expect((await snapshotLedger()).live).toEqual(shown.live);
      await assertRebuildEquivalence(runner.deleted());
    },
    TIMEOUT_MS,
  );
});
