import { expect, it } from 'vitest';
import { needsALook } from '../../video-post/needs-a-look';
import { playableAttempts } from '../playable-attempts';
import type { ReviewClip } from '../review';
import { acceptedReadings, readClips, reconcileEndings, reviewEnding } from '../review-groups';
import { suggestOutcomes } from '../suggest-outcome';
import { project } from './fixtures';
import { here, phone } from './linked-archive';
import { linked } from './linked-phone';

const tick = { ...project, tickUuid: 'logged' };
const start = 1_700_000_000_000;
const at = start + 60000;

async function pickTakes() {
  const { archive, catalog, reopen } = await phone();
  const videos = [linked('late', {}, start + 35000), linked('early', {}, start)];
  here(...videos);
  await archive.links.add(videos);
  const clips = await archive.reviewClips();
  const early = clips.find((clip) => clip.filmedMs === start)!;
  const late = clips.find((clip) => clip.filmedMs === start + 35000)!;
  return { archive, catalog, reopen, early, late };
}

it.each(['send', 'flash'] as const)(
  'keeps a finish check after saving one of two takes for a logged %s before its scan',
  async (status) => {
    const { archive, catalog, reopen, early, late } = await pickTakes();
    const clips = [late, early];
    const suggested = { project: tick, tickAt: at, wallAt: null };
    const matches = new Map(clips.map(({ id }) => [id, { suggested, candidates: [suggested] }]));
    const logs = new Map([['logged', { status, at }]]);
    const proposals = suggestOutcomes(clips, matches, logs);
    const high = reviewEnding({ anchorMs: 7000, rank: 0.93 }, early.durationMs)!;
    const partial = reconcileEndings(clips, proposals, {
      visited: new Set([early.id]),
      hints: new Map([[early.id, high]]),
    });
    const readings = readClips(clips, matches, partial.defaults, partial.hints);
    expect(readings[0]).toMatchObject({ hint: 'check', outcome: 'send', isReady: true });
    const saves = acceptedReadings(readings);
    expect(saves).toEqual(new Map([[late.id, { project: tick, outcome: 'send', checkFinishBeforePost: true }]]));
    await archive.finishReview([late.id], saves);
    await catalog.initialize('owner');
    const [saved] = await playableAttempts(reopen(), [late.id]);
    expect(needsALook(saved, { log: 'found', isChanged: false })).toEqual(['finish']);
  },
);

it('asks only about competing unanswered takes before the log, until the send has support', async () => {
  const { early, late } = await pickTakes();
  const logs = new Map([['logged', { status: 'send' as const, at }]]);
  const accepted = (clips: ReviewClip[], rank?: number) => {
    const takes = clips.map((clip) => ({ ...clip, project: tick }));
    const proposals = suggestOutcomes(takes, new Map(), logs);
    const checked =
      rank === undefined
        ? undefined
        : {
            visited: new Set([late.id]),
            hints: new Map([[late.id, reviewEnding({ rank, anchorMs: 9000 }, late.durationMs)!]]),
          };
    const result = reconcileEndings(takes, proposals, checked);
    return acceptedReadings(readClips(takes, new Map(), result.defaults, result.hints)).get(late.id);
  };
  const send = { outcome: 'send', project: tick };
  for (const both of [
    [late, early],
    [early, late],
  ]) {
    expect(accepted(both)).toEqual({ ...send, checkFinishBeforePost: true });
    expect(accepted(both, 0.6)).toEqual({ ...send, checkFinishBeforePost: true });
    expect(accepted(both, 0.91)).toEqual(send);
  }
  expect(accepted([early, { ...late, outcome: 'send' }])).toEqual(send);
  expect(accepted([{ ...early, outcome: 'try' }, late])).toEqual(send);
  expect(accepted([late, { ...early, filmedMs: at + 1 }])).toEqual(send);
  expect(accepted([late])).toEqual(send);
});
