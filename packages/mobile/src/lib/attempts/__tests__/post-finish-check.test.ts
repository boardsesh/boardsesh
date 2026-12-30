import { describe, expect, it } from 'vitest';
import { needsALook } from '../../video-post/needs-a-look';
import { readFiledBy } from '../filed-by';
import { markPublished } from '../published-attempt';
import { fileReview } from '../review';
import { planRemoval, removeConfirmed } from '../cleanup';
import { playableAttempts } from '../playable-attempts';
import { acceptedReadings, readClips, reconcileEndings, reviewEnding } from '../review-groups';
import type { OutcomeSuggestion } from '../suggest-outcome';
import { project } from './fixtures';
import { here, phone } from './linked-archive';
import { linked } from './linked-phone';

const tick = { ...project, tickUuid: 'logged' };
const logged: OutcomeSuggestion = { source: 'log', outcome: 'send' };
const facts = { log: 'found', isChanged: false } as const;

async function picked() {
  const context = await phone();
  const video = linked('one');
  here(video);
  await context.archive.links.add([video]);
  const [clip] = await context.archive.reviewClips();
  const suggested = { project: tick, tickAt: clip.filmedMs, wallAt: null };
  const matches = new Map([[clip.id, { suggested, candidates: [suggested] }]]);
  return { ...context, clip, matches };
}

describe('a logged send whose finish needs a look before posting', () => {
  it.each([{}, { framedSupport: 1 as const }])(
    'keeps the private label, trim and reminder after reopening %j',
    async (support) => {
      const { archive, clip, matches, catalog, reopen } = await picked();
      const { id } = clip;
      const hint = reviewEnding({ anchorMs: 6000, rank: 0.62, ...support }, clip.durationMs)!;
      expect(hint.priority).toBe('framedSupport' in support ? 'possible' : 'check');
      const scan = reconcileEndings([clip], new Map([[id, logged]]), {
        visited: new Set([id]),
        hints: new Map([[id, hint]]),
      });
      const rows = readClips([clip], matches, scan.defaults, scan.hints);
      expect(rows[0].hint).toBe('check');
      const trim = { startMs: 1000, endMs: 9000 };
      const saves = acceptedReadings(rows, new Map([[id, trim]]));
      await archive.finishReview([id], saves);
      expect(await archive.reviewClips()).toEqual([]);
      await catalog.initialize('owner');
      const again = reopen();
      const [saved] = await playableAttempts(again, [id]);
      expect(saved).toMatchObject({ outcome: 'send', tickUuid: 'logged', ...trim });
      expect(needsALook(saved, facts)).toEqual(['finish']);
      // The payload is also used by personal storage and the linked-video list.
      expect((await catalog.find(id))?.payload).not.toMatch(/checkFinishBeforePost|rank|anchorMs|framedSupport/);
      await again.update(id, { coverMs: 3000 });
      expect((await again.list(tick))[0].checkFinishBeforePost).toBe(true);
      await again.update(id, { outcome: 'send' });
      expect(needsALook((await playableAttempts(again, [id]))[0], facts)).toEqual([]);
    },
  );

  it('asks about every send that was filed on timing alone, until they posted it from the page that asks', async () => {
    const { archive, catalog, clip } = await picked();
    const { id } = clip;
    const byClock = { climb: 'log', label: 'auto' } as const;
    await archive.change([id], () =>
      fileReview(archive, id, { project: tick, outcome: 'send', filedBy: readFiledBy(byClock) ?? undefined }),
    );
    // What "Post" on one video and on several both go by.
    const saved = async () => (await playableAttempts(archive, [id]))[0];
    const listed = async () => (await archive.list(tick))[0];
    expect([needsALook(await saved(), facts), needsALook(await listed(), facts)]).toEqual([['finish'], ['finish']]);
    await markPublished(archive, await saved(), 'post', null);
    expect(await catalog.byIds([id])).toMatchObject([{ postId: 'post', filedBy: { climb: 'log', label: 'user' } }]);
    expect(needsALook(await saved(), facts)).toEqual([]);
  });

  it('rolls back a failed save and forgets the reminder with the clip', async () => {
    const { archive, db, clip, matches } = await picked();
    const { id } = clip;
    const disputed = new Map([[id, { ...logged, isDisputed: true as const }]]);
    const saves = acceptedReadings(readClips([clip], matches, disputed));
    const checks = () => db.prepare('SELECT id FROM post_finish_checks').all();
    await expect(archive.finishReview([id, 'missing'], saves)).rejects.toThrow('rolled back');
    expect(checks()).toEqual([]);
    expect(await archive.reviewClips()).toMatchObject([{ id, outcome: null }]);
    await archive.finishReview([id], saves);
    expect(checks()).toEqual([{ id }]);
    const videos = await archive.list(tick);
    await removeConfirmed(archive, await planRemoval(archive, videos));
    expect(checks()).toEqual([]);
  });

  it('keeps the reminder for a missing release, never for an explicit choice or an ordinary send', async () => {
    const { clip, matches } = await picked();
    const { id } = clip;
    const proposals = new Map([[id, logged]]);
    const scan = reconcileEndings([clip], proposals, { visited: new Set([id]), hints: new Map() });
    const answer = (outcome: 'send' | 'try' | null) =>
      acceptedReadings(readClips([{ ...clip, outcome }], matches, scan.defaults, scan.hints)).get(id);
    expect(answer(null)).toEqual({ project: tick, outcome: 'send', checkFinishBeforePost: true });
    expect(answer('send')).toEqual({ project: tick, outcome: 'send' });
    expect(answer('try')).toEqual({ project: tick, outcome: 'try' });
    expect(acceptedReadings(readClips([clip], matches, proposals)).get(id)).toEqual({ project: tick, outcome: 'send' });
    const confirmed = reviewEnding({ anchorMs: 6000, rank: 0.9 }, clip.durationMs)!;
    const agreed = reconcileEndings([clip], proposals, { visited: new Set([id]), hints: new Map([[id, confirmed]]) });
    const agreedRows = readClips([clip], matches, agreed.defaults, agreed.hints);
    expect(acceptedReadings(agreedRows).get(id)).toEqual({ project: tick, outcome: 'send' });
  });
});
