import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { sql } from 'drizzle-orm';
import { blendedQualityAverageSql } from '../quality-blend';
import { sqlText } from '../../../test-utils/sql-text';

void describe('blendedQualityAverageSql', () => {
  const fragment = blendedQualityAverageSql({
    upstreamQualityAverage: sql`manufacturer`,
    boardseshQualitySum: sql`native_sum`,
    boardseshQualityCount: sql`native_count`,
  });
  const text = sqlText(fragment).replace(/\s+/g, ' ').trim();
  const nativeAverage = '((native_sum)::double precision / NULLIF(native_count, 0))';

  void it('weights the two averages 70/30 independent of ascents or vote volume', () => {
    assert.ok(text.includes(`(7 * ${nativeAverage} + 3 * NULLIF(manufacturer, 0)) / 10`));
  });

  void it('falls back to either available average and leaves unrated climbs null', () => {
    assert.ok(text.startsWith('COALESCE('));
    assert.ok(text.endsWith(`, ${nativeAverage}, NULLIF(manufacturer, 0) )`));
  });
});
