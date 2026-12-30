import { describe, expect, it } from 'vitest';
import { files, phone } from './linked-archive';
import { planRemoval, removeConfirmed } from '../cleanup';
import { readFiledBy } from '../filed-by';
import { putBack, readReviewRecord } from '../put-back';
import { fileReview } from '../review';
import type { AttemptProject } from '../types';

const climb: AttemptProject = {
  boardName: 'kilter',
  climbUuid: 'climb',
  climbName: 'The ridge',
  layoutId: 1,
  angle: 40,
  isMirror: false,
  sessionId: null,
  tickUuid: 'log',
};
const by = readFiledBy({ climb: 'log', label: 'auto' }) ?? undefined;

/** A copy that was filed without a tap, and how it was before. */
async function filed(filmedMs: number | null = 1_600_000_000_000) {
  const { archive, catalog, db } = await phone();
  files.set('cache/one', 1000);
  const { id } = await archive.importForReview({
    uri: 'cache/one',
    width: 720,
    height: 1280,
    durationMs: 9000,
    ...(filmedMs !== null && { recordedAt: filmedMs }),
  });
  // A mark of the review that the library has no place for.
  db.prepare('INSERT INTO review_turns(id) VALUES (?)').run(id);
  const [clip] = await archive.reviewClips();
  const before = await readReviewRecord(catalog.db, id);
  await archive.change([id], () => fileReview(archive, id, { project: climb, outcome: 'send', filedBy: by }));
  const payload = (await catalog.find(id))?.payload ?? '';
  if (!before) {
    throw new Error('Not in review');
  }
  const back = () => archive.run(() => archive.transaction(() => putBack(archive, { before, payload })));
  return { archive, catalog, clip, id, back };
}

describe('putting a filed video back in review', () => {
  it.each(['known', 'unknown'])('is the inverse of filing it, with a filming time that is %s', async (time) => {
    const { archive, catalog, clip, id, back } = await filed(time === 'known' ? 1_600_000_000_000 : null);
    expect([await archive.reviewClips(), (await catalog.byIds([id])).length]).toEqual([[], 1]);
    expect(await back()).toBeNull();
    expect(await archive.reviewClips()).toEqual([{ ...clip, isPutBack: true }]);
    expect(clip.needsConfirmation).toBe(true);
    expect(await catalog.byIds([id])).toEqual([]);
    expect(archive.movie(id).exists).toBe(true);
    expect(await archive.filedOutcomes()).toEqual(new Map());
  });

  it('can be saved again from there, and forgets that it was put back', async () => {
    const { archive, catalog, id, back } = await filed();
    await back();
    await archive.finishReview([id], new Map([[id, { project: climb, outcome: 'try' }]]));
    const [saved] = await catalog.byIds([id]);
    expect(saved).toMatchObject({ outcome: 'try', climbUuid: 'climb' });
    expect(saved.filedBy).toBeUndefined();
    expect(await catalog.db.getAllAsync('SELECT * FROM review_put_back', [])).toEqual([]);
  });

  it('only counts as answered with a climb and a label, and not with one of them', async () => {
    const { archive, id, back } = await filed();
    await back();
    const isPutBack = async () => (await archive.reviewClips())[0].isPutBack;
    await archive.updateReview([id], { outcome: 'send' });
    expect(await isPutBack()).toBe(true);
    await archive.updateReview([id], { project: climb });
    expect(await isPutBack()).toBeUndefined();
  });

  it('changes nothing when it can not be undone', async () => {
    const { archive, catalog, id, back } = await filed();
    await archive.update(id, { outcome: 'try' });
    expect(await back()).toBe('edited');
    await removeConfirmed(archive, await planRemoval(archive, await catalog.byIds([id])));
    expect(await back()).toBe('deleted');
    expect(await catalog.db.getAllAsync('SELECT * FROM review', [])).toEqual([]);
  });
});

describe('who decided', () => {
  const sendOf = async ({ archive }: Awaited<ReturnType<typeof filed>>) => (await archive.filedOutcomes()).get('log');

  it('stays with the saved video, and a send on timing alone is not confirmed', async () => {
    const world = await filed();
    expect((await world.catalog.byIds([world.id]))[0].filedBy).toEqual({ climb: 'log', label: 'auto' });
    expect(await sendOf(world)).toMatchObject({ isSendUnconfirmed: true });
  });

  it('is the climber from when they say it is the send', async () => {
    const world = await filed();
    expect((await world.catalog.byIds([world.id]))[0].checkFinishBeforePost).toBe(true);
    await world.archive.update(world.id, { outcome: 'send' });
    expect((await world.catalog.byIds([world.id]))[0].filedBy).toEqual({ climb: 'log', label: 'user' });
    expect(await sendOf(world)).not.toHaveProperty('isSendUnconfirmed');
    expect((await world.catalog.byIds([world.id]))[0].checkFinishBeforePost).toBeUndefined();
  });

  it('is nobody yet when it only has a post', async () => {
    const world = await filed();
    await world.archive.update(world.id, { postId: 'post' });
    expect((await world.catalog.byIds([world.id]))[0].filedBy).toEqual({ climb: 'log', label: 'auto' });
  });

  it('asks for no look before a post once it is an attempt', async () => {
    const world = await filed();
    await world.archive.update(world.id, { outcome: 'try' });
    expect((await world.catalog.byIds([world.id]))[0].checkFinishBeforePost).toBeUndefined();
  });

  it('does not change with a trim', async () => {
    const world = await filed();
    await world.archive.update(world.id, { startMs: 500, coverMs: 500 });
    expect(await sendOf(world)).toMatchObject({ isSendUnconfirmed: true });
  });
});
