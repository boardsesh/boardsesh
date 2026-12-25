import { beforeEach, describe, expect, it, vi } from 'vitest';

const server = vi.hoisted(() => ({ climbVideoReports: vi.fn() }));
vi.mock('../../video-post/climb-video-report-requests', () => server);

import { reviewItem, videoReport } from '../../../dev/fixtures/video-reviews';
import {
  askForReviewLinks,
  choiceFor,
  forgetReviewLinks,
  loadReviewPage,
  reasonToTell,
  reviewTrouble,
} from '../review-queue';

const NOW = Date.parse('2026-12-25T10:00:00.000Z');
const links = (minutes: number, url = 'https://videos/one.m3u8') => ({
  hlsUrl: url,
  mp4Url: '',
  posterUrl: '',
  expiresAt: new Date(NOW + minutes * 60_000).toISOString(),
});
const page = (playback: object | null, id = 'video-1', nextCursor: string | null = null) => ({
  items: [{ ...reviewItem({ video: { id } }), playback }],
  nextCursor,
  totalCount: 1,
});

beforeEach(() => {
  vi.useFakeTimers({ now: NOW });
  server.climbVideoReports.mockReset();
  forgetReviewLinks();
});

describe('the links of a video in the queue', () => {
  it('never go into the query cache, where they would be keys anybody could find', async () => {
    server.climbVideoReports.mockResolvedValue(page(links(90), 'video-1', 'next'));
    const loaded = await loadReviewPage(null);
    expect(loaded).toMatchObject({ nextCursor: 'next', totalCount: 1 });
    expect(JSON.stringify(loaded)).not.toContain('m3u8');
    expect(loaded.items[0]).not.toHaveProperty('playback');
  });

  it('are the ones that came with the page while those are good', async () => {
    server.climbVideoReports.mockResolvedValue(page(links(90)));
    await loadReviewPage(null);
    expect(await askForReviewLinks('video-1')).toMatchObject({ hlsUrl: 'https://videos/one.m3u8' });
    expect(server.climbVideoReports).toHaveBeenCalledTimes(1);
  });

  it('are handed out once: a video that was hidden since needs new ones, and the old ones look fine', async () => {
    server.climbVideoReports.mockResolvedValueOnce(page(links(90, 'https://videos/play/dead.m3u8'), 'video-1', 'next'));
    server.climbVideoReports.mockResolvedValue(page(links(90, 'https://videos/review/good.m3u8')));
    await loadReviewPage('second-page');
    const asked = [];
    for (let times = 0; times < 3; times += 1) {
      asked.push((await askForReviewLinks('video-1')).hlsUrl);
    }
    expect(asked).toEqual([
      'https://videos/play/dead.m3u8',
      'https://videos/review/good.m3u8',
      'https://videos/review/good.m3u8',
    ]);
    expect(server.climbVideoReports.mock.calls).toEqual([
      [20, 'second-page'],
      [20, 'second-page'],
      [20, 'second-page'],
    ]);
  });

  it('are asked for again with the page the video was on, once they run out', async () => {
    server.climbVideoReports.mockResolvedValueOnce(page(links(1)));
    server.climbVideoReports.mockResolvedValueOnce(page(links(90, 'https://videos/new.m3u8')));
    await loadReviewPage('second-page');
    expect(await askForReviewLinks('video-1')).toMatchObject({ hlsUrl: 'https://videos/new.m3u8' });
    expect(server.climbVideoReports).toHaveBeenLastCalledWith(20, 'second-page');
  });

  it('are not there for one that was decided meanwhile, or that the server can’t sign', async () => {
    server.climbVideoReports.mockResolvedValueOnce(page(null)).mockResolvedValueOnce(page(null));
    await loadReviewPage(null);
    await expect(askForReviewLinks('video-1')).rejects.toThrow();
    server.climbVideoReports.mockResolvedValue({ items: [], nextCursor: null, totalCount: 0 });
    await expect(askForReviewLinks('video-2')).rejects.toThrow();
  });
});

describe('what the climber is told', () => {
  const waiting = (reason: Parameters<typeof videoReport>[0]) => videoReport(reason);

  it('starts at the gravest report that waits', () => {
    const reports = [waiting({ reason: 'NOT_THE_CLIMB' }), waiting({ reason: 'ABUSE' }), waiting({ reason: 'OTHER' })];
    expect(reasonToTell(reviewItem({ reports }))).toBe('ABUSE');
    const answered = waiting({ reason: 'DID_NOT_AGREE', outcome: 'LEAVE_UP' });
    expect(reasonToTell(reviewItem({ reports: [answered, waiting({ reason: 'OTHER' })] }))).toBe('OTHER');
  });

  it('stays what it was for an appeal alone', () => {
    const reports = [waiting({ reason: 'ABUSE', outcome: 'TAKE_DOWN' })];
    const video = { removedReason: 'NOT_THEIRS', appeal: 'WAITING' } as const;
    expect(reasonToTell(reviewItem({ video, reports }))).toBe('NOT_THEIRS');
  });
});

describe('what can be decided', () => {
  it.each([
    ['a video that is up', { removedReason: null }, 'usual'],
    ['one that is hidden while we check', { removedReason: 'CHECKING' }, 'usual'],
    ['one with an appeal', { removedReason: 'ABUSE', appeal: 'WAITING' }, 'appeal'],
    ['one the owner of its Spraywall took off', { removedReason: 'WALL_OWNER' }, 'close-only'],
  ] as const)('about %s', (_name, video, choice) => expect(choiceFor(reviewItem({ video }))).toBe(choice));

  it.each([
    ['CLIMB_VIDEO_REVIEW_CHANGED', 'changed'],
    ['CLIMB_VIDEO_UNAVAILABLE', 'gone'],
    ['INTERNAL_SERVER_ERROR', 'failed'],
  ])('is not saved after %s', (code, trouble) => {
    const errors = [{ message: code, extensions: { code } }];
    expect(reviewTrouble(Object.assign(new Error(code), { response: { status: 200, errors } }))).toBe(trouble);
  });
});
