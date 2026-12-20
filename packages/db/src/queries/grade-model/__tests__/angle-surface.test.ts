import assert from 'node:assert/strict';
import { describe, test } from 'node:test';
import { estimateAdjustedAngleSurface, type AdjustedAngleSampleRow } from '../angle-surface';
import type { GradeBandKey } from '../constants';

function pairedClimbs(
  prefix: string,
  count: number,
  shallow: number,
  steep: number,
  difference: number,
  gradeBand: GradeBandKey = 'v3-5',
): AdjustedAngleSampleRow[] {
  return Array.from({ length: count }, (_, climbIndex) =>
    [shallow, steep].map((angle, angleIndex) => ({
      board_type: 'kilter',
      climb_uuid: `${prefix}-${climbIndex}`,
      grade_band: gradeBand,
      angle,
      offset_from_climb_mean: (angleIndex === 0 ? -difference : difference) / 2,
    })),
  ).flat();
}

function closeTo(actual: number | undefined, expected: number): void {
  assert.ok(actual !== undefined && Math.abs(actual - expected) < 1e-5, `expected ${expected}, received ${actual}`);
}

void describe('estimateAdjustedAngleSurface', () => {
  void test('recovers angle differences when climbs have unevenly sampled angles', () => {
    const rows = [...pairedClimbs('shallow', 30, 20, 40, 2), ...pairedClimbs('steep', 90, 40, 60, 2)];
    const surface = estimateAdjustedAngleSurface(rows).kilter;
    // One-pass centering yields -1, -0.5, +1, understating the true four-point span.
    closeTo(surface['v3-5']?.[20], -2);
    closeTo(surface['v3-5']?.[40], 0);
    closeTo(surface['v3-5']?.[60], 2);
    closeTo(surface.all?.[20], -2);
    closeTo(surface.all?.[60], 2);
  });

  void test('all bands and the fallback share the same reference despite different angle coverage', () => {
    const surface = estimateAdjustedAngleSurface([
      ...pairedClimbs('easy', 30, 20, 40, 2, 'v0-2'),
      ...pairedClimbs('hard', 30, 40, 60, 4, 'v9+'),
    ]).kilter;
    closeTo(surface['v0-2']?.[40], 0);
    closeTo(surface['v9+']?.[40], 0);
    closeTo(surface.all?.[20], -2);
    closeTo(surface.all?.[40], 0);
    closeTo(surface.all?.[60], 4);
  });

  void test('does not transport into a disconnected angle component', () => {
    const surface = estimateAdjustedAngleSurface([
      ...pairedClimbs('reference', 30, 20, 40, 2),
      ...pairedClimbs('disconnected', 30, 60, 70, 5),
    ]).kilter;
    closeTo(surface.all?.[20], -2);
    assert.equal(surface.all?.[60], undefined);
    assert.equal(surface['v3-5']?.[70], undefined);
  });

  void test('recomputes support after thin angles leave singleton climbs', () => {
    const surface = estimateAdjustedAngleSurface([
      ...pairedClimbs('thin-shallow', 29, 20, 40, 2),
      ...pairedClimbs('thin-bridge', 1, 40, 50, 1),
      ...pairedClimbs('unanchored', 30, 50, 60, 1),
    ]);
    assert.deepEqual(surface, {});
  });

  void test('leaves the legacy board fit available when the reference or support is missing', () => {
    assert.deepEqual(estimateAdjustedAngleSurface(pairedClimbs('no-reference', 30, 20, 60, 4)), {});
    assert.deepEqual(estimateAdjustedAngleSurface(pairedClimbs('too-few', 29, 20, 40, 2)), {});
    assert.deepEqual(
      estimateAdjustedAngleSurface(
        pairedClimbs('small-board', 30, 20, 40, 2).map((row) => ({ ...row, board_type: 'decoy' })),
      ),
      {},
    );
  });

  void test('normalizes database numeric strings and does not count duplicate rows as independent climbs', () => {
    const numeric = pairedClimbs('numeric', 30, 20, 40, 2);
    const strings = numeric.map((row) => ({
      ...row,
      angle: String(row.angle),
      offset_from_climb_mean: String(row.offset_from_climb_mean),
    }));
    assert.deepEqual(estimateAdjustedAngleSurface(strings), estimateAdjustedAngleSurface(numeric));
    const repeatedSingleClimb = Array.from({ length: 30 }, () => pairedClimbs('duplicate', 1, 20, 40, 2)).flat();
    assert.deepEqual(estimateAdjustedAngleSurface(repeatedSingleClimb), {});
  });

  void test('excludes an entire climb with a nonfinite or conflicting observation', () => {
    const rows = pairedClimbs('invalid', 30, 20, 40, 2);
    assert.deepEqual(
      estimateAdjustedAngleSurface([...rows, { ...rows[0], angle: 50, offset_from_climb_mean: Number.NaN }]),
      {},
    );
    assert.deepEqual(estimateAdjustedAngleSurface([...rows, { ...rows[0], offset_from_climb_mean: 99 }]), {});
  });

  void test('rejects a fit that has not converged within its iteration budget', () => {
    const rows = Array.from({ length: 12 }, (_, edgeIndex) =>
      pairedClimbs(`chain-${edgeIndex}`, 30, 20 + 5 * edgeIndex, 25 + 5 * edgeIndex, 1),
    ).flat();
    assert.deepEqual(estimateAdjustedAngleSurface(rows), {});
  });
});
