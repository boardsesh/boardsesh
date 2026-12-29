import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { aPhone, filmed, linking, minute, settle, tick } from './pipeline-phone';
import { drawer } from '../../check-questions/__tests__/random-import';
import { stopImport } from '../../import-job';
import { pushBridge } from '../bridge';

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
});

const statuses = ['send', 'flash', 'attempt'] as const;

// In parts, so that none of them comes near the time limit on a busy machine.
it.each([1, 26, 51, 76, 101, 126])(
  'never becomes sure of more by filing some of what is sure, from seed %i',
  async (from) => {
    let filings = 0;
    let sends = 0;
    let asked = 0;
    for (let seed = from; seed < from + 25; seed += 1) {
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
      await world.pipeline.start(
        linking(names, { filmedAt, onLinked: (ids) => ids.forEach((id) => world.app.beingRead.add(id)) }),
      );
      await settle();
      const sure = new Set(world.run()?.match?.sure);
      asked += world.run()?.match?.needLook.size ?? 0;
      expect(world.saved()).toHaveLength(known.size);
      while (world.app.beingRead.size) {
        // The check lets go of any of them, in any order.
        const free = [...world.app.beingRead].filter(() => draw(2));
        free.forEach((id) => world.app.beingRead.delete(id));
        await world.tell('scan');
        const saved = world.saved().filter(({ id }) => !known.has(id));
        expect(
          saved.filter(({ id }) => !sure.has(id)),
          'seed ' + seed,
        ).toEqual([]);
        expect(new Set(world.run()?.match?.sure), 'seed ' + seed).toEqual(sure);
      }
      const saved = world.saved().filter(({ id }) => !known.has(id));
      expect(new Set(saved.map(({ id }) => id)), 'seed ' + seed).toEqual(sure);
      filings += saved.length;
      sends += saved.filter(({ outcome }) => outcome === 'send').length;
    }
    expect(filings).toBeGreaterThan(8);
    expect(sends).toBeGreaterThan(0);
    expect(asked).toBeGreaterThan(20);
  },
);
