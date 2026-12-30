import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { aPhone, filmed, linking, minute, settle, tick } from './pipeline-phone';
import { drawer } from '../../check-questions/__tests__/random-import';
import { stopImport } from '../../import-job';
import { pushBridge } from '../bridge';
import { RunRecord } from '../run-record';

vi.mock('react-native', () => ({
  AppState: { currentState: 'active', addEventListener: () => ({ remove: () => {} }) },
}));

beforeEach(() => {
  vi.useFakeTimers({ now: filmed + 180 * minute });
});
afterEach(() => {
  stopImport();
  pushBridge(null);
  vi.useRealTimers();
  vi.restoreAllMocks();
});

const statuses = ['send', 'flash', 'attempt'] as const;

// In parts, so that none of them comes near the time limit on a busy machine.
const all = { filings: 0, sends: 0, asked: 0 };
it.each(Array.from({ length: 15 }, (_, part) => 1 + part * 10))(
  'never becomes sure of more by filing some of what is sure, from seed %i',
  async (from) => {
    /** The check of the endings still has to read these. */
    const held = new Set<string>();
    const canFile = RunRecord.prototype.canFile;
    vi.spyOn(RunRecord.prototype, 'canFile').mockImplementation(function (this: RunRecord, id) {
      return !held.has(id) && canFile.call(this, id);
    });
    for (let seed = from; seed < from + 10; seed += 1) {
      const draw = drawer(seed);
      const world = await aPhone();
      const logs = Array.from({ length: 1 + draw(4) }, (_, index) => {
        const climbedAt = new Date(filmed + draw(40) * minute).toISOString();
        return tick({ uuid: `log-${index}`, climbUuid: `climb-${index}`, climbedAt, status: statuses[draw(3)] });
      });
      world.app.ticks = logs;
      const some = (name: string, count: number) =>
        [
          Array.from({ length: count }, (_, index) => `${name}-${index}`),
          Array.from({ length: count }, () => draw(40)),
        ] as const;
      // An import from before, so that some of the logs have videos already.
      const [before, beforeAt] = some('before', draw(3));
      if (before.length) {
        await world.pipeline.start(linking(before, { filmedAt: beforeAt }));
        await settle();
      }
      const known = new Set(world.saved().map(({ id }) => id));
      const [names, filmedAt] = some('now', 2 + draw(6));
      await world.pipeline.start(linking(names, { filmedAt, onLinked: (ids) => ids.forEach((id) => held.add(id)) }));
      await settle();
      const sure = new Set(world.run()?.match?.sure);
      all.asked += world.run()?.match?.needLook.size ?? 0;
      expect(world.saved()).toHaveLength(known.size);
      while (held.size) {
        // The check lets go of any of them, in any order.
        const free = [...held].filter(() => draw(2));
        free.forEach((id) => held.delete(id));
        await world.tell('library');
        const saved = world.saved().filter(({ id }) => !known.has(id));
        expect(
          saved.filter(({ id }) => !sure.has(id)),
          'seed ' + seed,
        ).toEqual([]);
        expect(new Set(world.run()?.match?.sure), 'seed ' + seed).toEqual(sure);
      }
      const saved = world.saved().filter(({ id }) => !known.has(id));
      expect(new Set(saved.map(({ id }) => id)), 'seed ' + seed).toEqual(sure);
      all.filings += saved.length;
      all.sends += saved.filter(({ outcome }) => outcome === 'send').length;
    }
  },
  30_000,
);

it('had something to file and something to ask about', () => {
  expect(all.filings).toBeGreaterThan(50);
  expect(all.sends).toBeGreaterThan(5);
  expect(all.asked).toBeGreaterThan(120);
});
