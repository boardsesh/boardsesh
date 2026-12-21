/**
 * What opening the finder costs on the device: decoding a 3,000-gym snapshot.
 *
 * Measured with this fixture (520 KB) in Node 22 on an Apple M-series Mac,
 * December 2026: decode about 6 ms median and 11 ms on the first run, of which
 * `JSON.parse` is about 2.5 ms. The name index, built later on the first
 * search focus, takes about 5 ms. With the index built during decode, the
 * #8966 review measured 33–42 ms on its fixture. Hermes has no JIT, so expect
 * several times these numbers on a phone; spike 4 measures the iPhone 13 Pro
 * against the 50 ms budget (verdict §2.2).
 *
 * The ceilings below are loose on purpose, so a slow CI runner does not fail
 * the build. They catch a change that makes decode an order of magnitude
 * slower, such as normalising names on the decode path again.
 */
import { describe, it, expect } from 'vitest';
import { decodeGymSnapshot, snapshotNameIndex } from '../snapshot';
import type { GymSnapshotV1 } from '../snapshot-types';

const GYM_COUNT = 3000;

function syntheticSnapshot(): string {
  const words = ['Boulder', 'Climbing', 'Centre', 'Wall', 'Depot', 'Works', 'Café', 'Straße', 'Høyde', 'Escalade'];
  const gyms = Array.from({ length: GYM_COUNT }, (_, index) => ({
    slug: `gym-${index}`,
    name: `${words[index % words.length]} ${words[(index * 7) % words.length]} ${index}`,
    lat: -40 + ((index * 37) % 9000) / 100,
    lng: -170 + ((index * 61) % 34000) / 100,
    cc: ['GB', 'US', 'DE', 'FR', 'AU'][index % 5],
    locality: `District ${index % 97}, Town ${index % 211}`,
    flags: index % 9,
    boards:
      index % 3 === 0
        ? [
            [0, 1, 10, 'k', 0, 0],
            [1, 10, 6, 'a', 2, 45],
          ]
        : [[index % 3, 1, 10, 'd', 0, 40]],
  }));
  const snapshot: GymSnapshotV1 = {
    v: 1,
    generatedAt: '2026-12-22T00:00:00.000Z',
    boardTypes: ['kilter', 'tension', 'moonboard'],
    gyms: gyms as unknown as GymSnapshotV1['gyms'],
  };
  return JSON.stringify(snapshot);
}

function millis(run: () => void): number {
  const started = performance.now();
  run();
  return performance.now() - started;
}

function median(values: number[]): number {
  const sorted = [...values].sort((left, right) => left - right);
  return sorted[Math.floor(sorted.length / 2)];
}

describe('decode cost at 3,000 gyms', () => {
  const text = syntheticSnapshot();

  it('decodes well inside the ceiling, without building the name index', () => {
    const first = millis(() => decodeGymSnapshot(text));
    const repeats = Array.from({ length: 7 }, () => millis(() => decodeGymSnapshot(text)));
    const result = decodeGymSnapshot(text);
    expect(result.ok && result.snapshot.gyms.length).toBe(GYM_COUNT);
    expect(first).toBeLessThan(400);
    expect(median(repeats)).toBeLessThan(200);
  });

  it('builds the name index on the first search, once', () => {
    const result = decodeGymSnapshot(text);
    if (!result.ok) {
      throw new Error(result.reason);
    }
    const build = millis(() => snapshotNameIndex(result.snapshot));
    const reuse = millis(() => snapshotNameIndex(result.snapshot));
    expect(snapshotNameIndex(result.snapshot).entries).toHaveLength(GYM_COUNT);
    expect(build).toBeLessThan(200);
    expect(reuse).toBeLessThan(5);
  });
});
