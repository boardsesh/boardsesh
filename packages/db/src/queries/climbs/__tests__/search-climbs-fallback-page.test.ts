import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { drizzle } from 'drizzle-orm/pg-proxy';
import type { DbInstance } from '../../../client/postgres';
import { searchClimbs } from '../search-climbs';
import type { BoardRouteParams, ClimbSearchParams } from '../types';

const board: BoardRouteParams = {
  board_name: 'moonboard',
  layout_id: 2,
  size_id: 1,
  set_ids: [2, 3, 4],
  angle: 0,
};

// No stats rows at this angle. Inspect the SQL that fetches climbs with and
// without stats after the indexed page came back empty.
async function fallbackQuery(search: ClimbSearchParams) {
  const queries: { text: string; params: unknown[] }[] = [];
  const transaction = drizzle(async (text, params, method) => {
    if (method === 'all') {
      queries.push({ text, params });
    }
    return { rows: [] };
  });
  const db = {
    transaction: (work: (tx: typeof transaction) => Promise<unknown>) => work(transaction),
  } as unknown as DbInstance;
  await searchClimbs(db, board, { page: 2, pageSize: 50, ...search }, 'climber');
  assert.equal(queries.length, 2);
  return queries[1];
}

void describe('stats-driven fallback at a sparsely climbed angle', () => {
  for (const sortBy of ['ascents', 'quality'] as const) {
    void it(`ranks the ${sortBy} page before looking up grades and preserves its full order`, async () => {
      const { text, params } = await fallbackQuery({ sortBy });
      const ranking = text.indexOf(' order by ');
      const grades = text.indexOf('left join "board_climb_grades"');
      assert.ok(grades > ranking, 'the grades join must follow the page cut');
      const page = text.slice(ranking, grades);
      const sort = sortBy === 'ascents' ? 'ascensionist_count' : 'quality_average';
      assert.match(page, /case when "board_climb_stats"."climb_uuid" is null then 1 else 0 end asc/i);
      assert.ok(page.includes(`"board_climb_stats"."${sort}" DESC NULLS LAST`));
      assert.match(page, /"board_climbs"."uuid" desc/i);
      const bounds = / limit \$(\d+) offset \$(\d+)/.exec(page);
      assert.ok(bounds);
      assert.equal(params[Number(bounds[1]) - 1], 51);
      assert.equal(params[Number(bounds[2]) - 1], 100);
      assert.equal(text.slice(text.lastIndexOf(' order by ')), page.slice(0, page.indexOf(' limit ')));
    });
  }

  for (const [source, options] of [
    ['upstream', {}],
    ['Boardsesh', { gradeSource: 'boardsesh' }],
    ['personal', { useMyGrades: true }],
  ] as const) {
    void it(`keeps the join before the cut when filtering by ${source} grade`, async () => {
      const { text } = await fallbackQuery({ minGrade: 15, maxGrade: 17, ...options });
      const grades = text.indexOf('left join "board_climb_grades"');
      assert.ok(grades >= 0 && grades < text.lastIndexOf(' order by '));
      assert.ok(!text.includes('"fallback_page"'));
    });
  }
});
