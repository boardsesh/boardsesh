// The public board catalogue leaves out the links that an admin took off. What else it
// leaves out is in catalog-export.test.ts.
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { sql } from 'drizzle-orm';
import { beforeEach, expect, it } from 'vite-plus/test';
import { createPool } from '@boardsesh/db/client';
import { betaLinkRemovals, betaLinkReports, boardBetaLinks, boardClimbs } from '@boardsesh/db/schema';
import { db } from '../db/client';
import { buildCatalogArtifact } from '../scripts/export-board-catalog';

const HERE = 'catalog-here';
const THERE = 'catalog-there';

async function exportedLinks(): Promise<string[]> {
  const workDir = mkdtempSync(join(tmpdir(), 'catalog-beta-'));
  const filePath = join(workDir, 'catalog.db');
  try {
    await buildCatalogArtifact({ sqlClient: createPool(), filePath, builtAt: '2026-12-25T07:15:58.102Z' });
    const artifact = new DatabaseSync(filePath, { readOnly: true });
    try {
      const rows = artifact.prepare('SELECT climb_uuid, link FROM board_beta_links ORDER BY 1, 2').all();
      return rows.map((row) => `${String(row.climb_uuid)} ${String(row.link)}`);
    } finally {
      artifact.close();
    }
  } finally {
    rmSync(workDir, { recursive: true, force: true });
  }
}

beforeEach(async () => {
  await db.execute(sql`TRUNCATE board_climbs, board_beta_links, beta_link_removals, beta_link_reports CASCADE`);
  await db.insert(boardClimbs).values(
    [HERE, THERE].map((uuid) => ({
      uuid,
      boardType: 'kilter',
      layoutId: 1,
      name: uuid,
      isDraft: false,
      isListed: true,
    })),
  );
  await db.insert(boardBetaLinks).values(
    [
      [HERE, 'https://www.instagram.com/reel/everywhere/'],
      [THERE, 'https://instagram.com/p/everywhere/?igsh=abc'],
      [HERE, 'https://www.instagram.com/reel/one-climb/'],
      [THERE, 'https://instagram.com/p/one-climb/?igsh=abc'],
      [HERE, 'https://vm.tiktok.com/ZMabc123/'],
      [HERE, 'https://www.instagram.com/reel/reported/'],
    ].map(([climbUuid, link]) => ({ boardType: 'kilter', climbUuid: climbUuid!, link: link! })),
  );
});

it('leaves out what an admin took off, as far as it reaches', async () => {
  expect(await exportedLinks()).toHaveLength(6);
  const here = { boardType: 'kilter', climbUuid: HERE };
  await db.insert(betaLinkRemovals).values([
    { ...here, videoIdentity: 'instagram:everywhere', reason: 'SPAM' },
    { ...here, videoIdentity: 'instagram:one-climb', reason: 'NOT_THE_CLIMB' },
    // The same id on another board is another climb.
    { boardType: 'tension', climbUuid: THERE, videoIdentity: 'instagram:one-climb', reason: 'NOT_THE_CLIMB' },
    { ...here, videoIdentity: 'raw:https://vm.tiktok.com/ZMabc123/', reason: 'OTHER' },
  ]);
  const link = 'https://www.instagram.com/reel/reported/';
  await db.insert(betaLinkReports).values({ ...here, link, videoIdentity: 'instagram:reported', reason: 'ABUSE' });
  // A report alone takes nothing off.
  expect(await exportedLinks()).toEqual([`${HERE} ${link}`, `${THERE} https://instagram.com/p/one-climb/?igsh=abc`]);
});
