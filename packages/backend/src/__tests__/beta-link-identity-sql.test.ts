// `betaLinkIdentity` exists in TypeScript, which writes the reports and the removals,
// and in SQL, which looks them up while it reads links. A link on which they disagree is
// one that an admin takes off and that stays on, so both answer the same table here.
import { sql } from 'drizzle-orm';
import { beforeEach, describe, expect, it } from 'vite-plus/test';
import { betaLinkIdentitySql, betaLinkIdentityText, linkNotTakenOff } from '@boardsesh/db/queries';
import { betaLinkRemovals } from '@boardsesh/db/schema';
import { betaLinkIdentity } from '@boardsesh/shared-schema';
import { db } from '../db/client';

const VIDEO = '7234567890123456789';

/** By what we expect of them. Every group is one video, and no two groups are the same one. */
const SAME_VIDEO: Record<string, string[]> = {
  'instagram:DAbc_12-xyZ': [
    'https://www.instagram.com/reel/DAbc_12-xyZ/',
    'https://www.instagram.com/reel/DAbc_12-xyZ',
    'https://instagram.com/reel/DAbc_12-xyZ/',
    'https://www.instagram.com/p/DAbc_12-xyZ/',
    'https://www.instagram.com/tv/DAbc_12-xyZ/',
    'https://instagr.am/p/DAbc_12-xyZ/',
    'https://www.instagr.am/reel/DAbc_12-xyZ',
    'HTTPS://WWW.INSTAGRAM.COM/REEL/DAbc_12-xyZ/',
    'https://www.instagram.com/reel/DAbc_12-xyZ/?igsh=MzRlODBiNWFlZA==',
    'https://www.instagram.com/reel/DAbc_12-xyZ?igsh=MzRlODBiNWFlZA%3D%3D&utm_source=qr',
    'https://www.instagram.com/reel/DAbc_12-xyZ/#comments',
    'https://www.instagram.com/reel/DAbc_12-xyZ#a?b',
    'https://www.instagram.com/reel/DAbc_12-xyZ/?next=https://www.instagram.com/p/Other/',
    'https://www.instagram.com/reel/DAbc_12-xyZ/?',
  ],
  // Case matters in the id, and only there.
  'instagram:dabc_12-xyz': ['https://www.instagram.com/reel/dabc_12-xyz/'],
  // Links to private posts have a much longer one.
  'instagram:DAbc_12-xyZMzRlODBiNWFlZAMzRlODBiNWFlZA': [
    'https://www.instagram.com/p/DAbc_12-xyZMzRlODBiNWFlZAMzRlODBiNWFlZA/',
  ],
  'instagram:-': ['https://www.instagram.com/p/-/'],
  [`tiktok:${VIDEO}`]: [
    `https://www.tiktok.com/@some.climber_1/video/${VIDEO}`,
    `https://tiktok.com/@some.climber_1/video/${VIDEO}/`,
    `https://m.tiktok.com/@other-name/video/${VIDEO}?is_from_webapp=1&sender_device=pc`,
    `https://a.b.tiktok.com/@some.climber_1/video/${VIDEO}#x`,
    `HTTPS://WWW.TIKTOK.COM/@Some.Climber_1/VIDEO/${VIDEO}`,
    `https://www.tiktok.com/@some.climber_1/video/${VIDEO}abc`,
    `https://www.tiktok.com/@some.climber_1/video/${VIDEO}\nand a second line`,
  ],
  'tiktok:72345': ['https://www.tiktok.com/@some.climber_1/video/72345'],
};

/** Links that neither side can take apart. Each is a video of its own. */
const AS_THEY_ARE = [
  // A line break: `.` stops there in JavaScript. It doesn't in Postgres.
  'https://www.instagram.com/reel/DAbc_12-xyZ/?a\nb',
  'https://www.instagram.com/reel/DAbc_12-xyZ/?a\r\nb',
  'https://www.instagram.com/reel/DAbc_12-xyZ/#a\u2028b',
  'https://www.instagram.com/reel/DAbc_12-xyZ/#a\u2029b',
  'https://www.instagram.com/reel/DAbc_12-xyZ/\n',
  'https://www.instagram.com/reel/DAbc_12-xyZ\n',
  '\nhttps://www.instagram.com/reel/DAbc_12-xyZ/',
  ' https://www.instagram.com/reel/DAbc_12-xyZ/',
  'https://www.instagram.com/reel/DAbc_12-xyZ/ ',
  // Not the pages we know.
  'http://www.instagram.com/reel/DAbc_12-xyZ/',
  'https://www.instagram.com/share/reel/DAbc_12-xyZ/',
  'https://www.instagram.com/share/DAbc_12-xyZ',
  'https://www.instagram.com/some.climber/reel/DAbc_12-xyZ/',
  'https://www.instagram.com/reels/DAbc_12-xyZ/',
  'https://www.instagram.com/reel/DAbc_12-xyZ/embed/',
  'https://www.instagram.com/reel/DAbc_12-xyZ//',
  'https://www.instagram.com/reel//',
  'https://www.instagram.com/reel/',
  'https://www.instagram.com/some.climber/',
  'https://m.instagram.com/reel/DAbc_12-xyZ/',
  'https://www.instagram.com.example.test/reel/DAbc_12-xyZ/',
  'https://wwwXinstagram.com/reel/DAbc_12-xyZ/',
  'https://example.test/https://www.instagram.com/reel/DAbc_12-xyZ/',
  // Letters that look like ours. Neither side folds them.
  'https://www.instagram.com/reel/DAbc_12-xyZ\u0435/',
  'https://www.in\u017ftagram.com/reel/DAbc_12-xyZ/',
  'https://www.ti\u212atok.com/@some.climber_1/video/72345',
  'https://www.tiktok.com/@some.climber_1/video/\u0667\u0662',
  'https://vm.tiktok.com/ZMabc123/',
  'https://vm.tiktok.com/ZMabc124/',
  'https://www.tiktok.com/t/ZTabc123/',
  `https://www.tiktok.com/@caf\u00e9/video/${VIDEO}`,
  `https://www.tiktok.com/@some.climber_1/photo/${VIDEO}`,
  `https://www.tiktok.com/video/${VIDEO}`,
  'https://www.tiktok.com/@some.climber_1/video/abc',
  `https://nottiktok.com/@some.climber_1/video/${VIDEO}`,
  `https://tiktok.com.example.test/@some.climber_1/video/${VIDEO}`,
  'https://kayaclimb.com/post/123',
  'https://www.youtube.com/watch?v=dQw4w9WgXcQ',
  "https://example.test/it's%20a\\backslash/$1",
  'instagram:DAbc_12-xyZ',
  '///////',
  'plain words',
  '',
];

const GROUPS: [string, string[]][] = [
  ...Object.entries(SAME_VIDEO),
  ...AS_THEY_ARE.map((link): [string, string[]] => [`raw:${link}`, [link]]),
];
const LINKS = GROUPS.flatMap(([identity, links]) => links.map((link) => ({ identity, link })));
// The link travels as JSON, because Postgres would take a parameter as it is and this way
// the table is one query. `ord` keeps the order.
const links = sql`jsonb_array_elements_text(${JSON.stringify(LINKS.map(({ link }) => link))}::jsonb) WITH ORDINALITY AS odd(link, ord)`;

async function answers<Value>(column: ReturnType<typeof sql>): Promise<Value[]> {
  const rows = await db.execute(sql`SELECT ${column} AS answer FROM ${links} ORDER BY odd.ord`);
  return Array.from(rows as Iterable<{ answer: Value }>, ({ answer }) => answer);
}

describe('which video a link is of', () => {
  const expected = LINKS.map(({ identity }) => identity);

  it('is the same in TypeScript, in SQL and in SQL as text', async () => {
    expect(LINKS.map(({ link }) => betaLinkIdentity(link))).toEqual(expected);
    expect(await answers(betaLinkIdentitySql(sql`odd.link`))).toEqual(expected);
    expect(await answers(sql.raw(betaLinkIdentityText('odd.link')))).toEqual(expected);
  });
});

// The rule has a quick look in front of the exact answer. If it ever missed a link, that
// link would stay on, so every video of the table is taken off once, alone.
describe('a video that is taken off', () => {
  beforeEach(async () => {
    await db.delete(betaLinkRemovals);
  });
  const shown = () =>
    answers<boolean>(linkNotTakenOff({ boardType: sql`'kilter'`, climbUuid: sql`'this-climb'`, link: sql`odd.link` }));

  it('takes every spelling of itself with it, and no other link', async () => {
    expect(await shown()).toEqual(LINKS.map(() => true));
    for (const [videoIdentity] of GROUPS) {
      await db.delete(betaLinkRemovals);
      await db.insert(betaLinkRemovals).values({
        videoIdentity,
        boardType: 'kilter',
        climbUuid: 'another-climb',
        reason: 'SPAM',
      });
      expect(await shown(), videoIdentity).toEqual(LINKS.map(({ identity }) => identity !== videoIdentity));
    }
  });

  it('stays on every other climb when it only was not the climb', async () => {
    const values = GROUPS.map(([videoIdentity]) => ({
      videoIdentity,
      boardType: 'kilter',
      climbUuid: 'another-climb',
      reason: 'NOT_THE_CLIMB' as const,
    }));
    await db.insert(betaLinkRemovals).values(values);
    await db
      .insert(betaLinkRemovals)
      .values(values.map((row) => ({ ...row, boardType: 'tension', climbUuid: 'this-climb' })));
    expect(await shown()).toEqual(LINKS.map(() => true));
    await db.insert(betaLinkRemovals).values(values.map((row) => ({ ...row, climbUuid: 'this-climb' })));
    expect(await shown()).toEqual(LINKS.map(() => false));
  });
});
