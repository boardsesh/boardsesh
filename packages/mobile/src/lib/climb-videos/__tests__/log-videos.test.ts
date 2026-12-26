import { describe, expect, it } from 'vitest';
import { joinLogVideos, whatOpens, type LogVideos } from '../log-videos';
import type { PostFate } from '../post-fates';
import { myRow, post, row } from './fixture';
import { saved } from './saved';

type Input = Parameters<typeof joinLogVideos>[0];
const join = (input: Partial<Input>) =>
  joinLogVideos({ rows: [], logs: ['log-1'], isAnswered: true, gone: new Set(), isOwn: true, ...input });
const idOf = (video: LogVideos['front']) => (video.kind === 'posted' ? video.video.id : video.attempt.id);
const drawn = (videos: LogVideos | null) => videos && [videos.front, ...videos.behind].map(idOf);
const TAKEN_DOWN = { state: 'READY', removedReason: 'CHECKING' } as const;

describe('the videos of one log', () => {
  it('are nothing for a log without any, so its row keeps no room', () => {
    expect(join({})).toBeNull();
    expect(join({ isAnswered: false })).toBeNull();
  });

  it('count a saved attempt that was posted once, as the posted one', () => {
    const videos = join({ rows: [myRow({ id: 'send' })], clips: [saved('clip', { postId: 'send' }), saved('try')] });
    expect(drawn(videos)).toEqual(['send', 'try']);
    expect(videos).toMatchObject({ total: 2, privateCount: 1 });
  });

  it('count an attempt once for a row that stands for several logs', () => {
    const twice = myRow({ id: 'send' });
    expect(join({ rows: [twice, twice, myRow({ id: 'other' })] })).toMatchObject({ total: 2 });
  });

  it('have the newest live one in front, then one on its way, then the newest attempt', () => {
    const live = myRow({ id: 'live', postedAt: '2026-12-01T10:00:00.000Z' });
    const newer = myRow({ id: 'newer', postedAt: '2026-12-02T10:00:00.000Z' });
    const busy = myRow({ id: 'busy', state: 'PROCESSING', postedAt: '2026-12-03T10:00:00.000Z' });
    const clips = [saved('old', { recordedAt: 1 }), saved('new', { recordedAt: 2 })];
    expect(drawn(join({ rows: [live, busy, newer], clips }))).toEqual(['newer', 'live', 'busy']);
    expect(drawn(join({ rows: [busy], clips }))).toEqual(['busy', 'new', 'old']);
    expect(drawn(join({ clips }))).toEqual(['new', 'old']);
  });

  it('draw three and count the rest, also the ones the server did not send', () => {
    const rows = ['1', '2', '3', '4'].map((id) => myRow({ id }));
    const videos = join({ rows, notSent: 6 });
    expect([drawn(videos)?.length, videos?.total]).toEqual([3, 10]);
  });

  it('take the state of one on its way from this phone, which knows more', () => {
    const videos = join({ rows: [myRow({ id: 'video-1', state: 'UPLOADING' })], posts: [post()] });
    expect(videos?.front).toMatchObject({
      kind: 'posted',
      video: { stage: { kind: 'uploading' }, post: { percent: 43 } },
    });
    // Before the server knows about it at all.
    expect(drawn(join({ posts: [post({ id: 'fresh' })], clips: [saved('clip', { postId: 'fresh' })] }))).toEqual([
      'fresh',
    ]);
  });

  it('say who can watch the posted ones, and only to their own climber', () => {
    const rows = [myRow({ id: 'send' })];
    expect(join({ rows, audience: 'followers' })?.audience).toBe('followers');
    expect(join({ clips: [saved('try')], audience: 'followers' })?.audience).toBeNull();
    expect(join({ rows: [row()], isOwn: false, audience: 'followers' })?.audience).toBeNull();
  });

  it('leave out what was deleted, here or on another phone', () => {
    expect(join({ rows: [myRow({ id: 'send' })], gone: new Set(['send']) })).toBeNull();
    expect(join({ rows: [myRow({ id: 'send', state: 'REMOVED' })] })).toBeNull();
  });

  it('show their own that is under way, failed or taken down', () => {
    for (const changes of [{ state: 'PROCESSING' }, { state: 'FAILED', failure: 'TOO_LONG' }, TAKEN_DOWN] as const) {
      expect(join({ rows: [myRow({ id: 'send', ...changes })] })?.total).toBe(1);
    }
  });
});

describe('a saved attempt that was posted, while its post is not in the list of this log', () => {
  const clips = [saved('clip', { postId: 'send' })];
  const there = (changes: Parameters<typeof myRow>[0]): PostFate => ({
    id: 'send',
    kind: 'there',
    row: myRow({ id: 'send', ...changes }),
  });

  it('stands for its post until the server has answered, and nobody says that it is private', () => {
    const videos = join({ clips, isAnswered: false });
    expect(videos).toMatchObject({ total: 1, privateCount: 0, hasUncounted: false, front: { isPrivate: false } });
  });

  it('is not counted, and not called private, while nobody knows where its post is', () => {
    expect(join({ clips })).toBeNull();
    const videos = join({ clips: [...clips, saved('try')] });
    expect(drawn(videos)).toEqual(['try']);
    expect(videos).toMatchObject({ total: 1, privateCount: 1, hasUncounted: true });
  });

  it('is private once its post is gone, whoever says so', () => {
    const alone = { total: 1, privateCount: 1, hasUncounted: false, front: { kind: 'saved', isPrivate: true } };
    expect(join({ clips, fates: [{ id: 'send', kind: 'gone' }] })).toMatchObject(alone);
    expect(join({ clips, gone: new Set(['send']) })).toMatchObject(alone);
    expect(join({ clips, rows: [myRow({ id: 'send', state: 'REMOVED' })] })).toMatchObject(alone);
    // Offline too: what the phone knows, it knows.
    expect(join({ clips, gone: new Set(['send']), isAnswered: false })).toMatchObject(alone);
  });

  it('is not on this row when its post is on another log', () => {
    const rows = [myRow({ id: 'other' })];
    const videos = join({ rows, clips, fates: [there({ logUuid: 'log-2' })] });
    expect(drawn(videos)).toEqual(['other']);
    expect(videos).toMatchObject({ total: 1, privateCount: 0, hasUncounted: true });
    // The queue of this phone has it too, and does not put it here either.
    const live = post({ id: 'send', status: { kind: 'live' } });
    expect(drawn(join({ rows, clips, posts: [live], fates: [there({ logUuid: 'log-2' })] }))).toEqual(['other']);
  });

  it('is not private either when that post went up again, though its first id is gone', () => {
    const fates = [there({ logUuid: 'log-2' })];
    const again = { clips: [saved('clip', { postId: 'before' })], names: new Map([['before', 'send']]), fates };
    const videos = join({ rows: [myRow({ id: 'other' })], gone: new Set(['before']), ...again });
    expect(drawn(videos)).toEqual(['other']);
    expect(videos).toMatchObject({ total: 1, privateCount: 0, hasUncounted: true });
  });

  it('is the posted video when that is on this log after all, past the end of the list', () => {
    const rows = [myRow({ id: 'other' })];
    const videos = join({ rows, notSent: 1, clips, fates: [there({ logUuid: 'log-1' })] });
    expect(videos).toMatchObject({ total: 2, privateCount: 0, hasUncounted: false });
    expect(videos?.posted.map(({ id }) => id)).toContain('send');
  });

  it('is the posted video when that is on no log, so it still stands with its attempt', () => {
    expect(join({ clips, fates: [there({ logUuid: null })] })).toMatchObject({
      total: 1,
      privateCount: 0,
      front: { kind: 'posted' },
    });
  });

  it('is what this phone is sending again, whatever was said about it before', () => {
    const videos = join({ clips, posts: [post({ id: 'send' })], fates: [{ id: 'send', kind: 'gone' }] });
    expect(videos).toMatchObject({ total: 1, privateCount: 0, front: { kind: 'posted' } });
  });
});

describe('the videos on the log of another climber', () => {
  it('are only the ones that anybody can watch', () => {
    const rows = [row({ id: 'live' }), row({ id: 'busy', state: 'PROCESSING' }), row({ id: 'hidden', ...TAKEN_DOWN })];
    expect(drawn(join({ isOwn: false, rows }))).toEqual(['live']);
    expect(join({ isOwn: false, rows: rows.slice(1) })).toBeNull();
  });

  it('never have a saved attempt among them, even when one is handed over', () => {
    expect(join({ isOwn: false, clips: [saved('clip')] })).toBeNull();
    expect(join({ isOwn: false, rows: [row()], clips: [saved('clip')] })).toMatchObject({ total: 1, privateCount: 0 });
  });
});

describe('a tap on the picture', () => {
  const opens = (input: Partial<Input>) => {
    const videos = join(input);
    return videos && whatOpens(videos);
  };
  it('opens posted videos in the player, and anything with a private one in My attempts', () => {
    expect(opens({ rows: [myRow({ id: 'one' }), myRow({ id: 'two' })] })).toBe('player');
    expect(opens({ rows: [myRow({ id: 'one' })], clips: [saved('try')] })).toBe('attempts');
    expect(opens({ clips: [saved('try'), saved('again')] })).toBe('attempts');
  });
  it('plays a single private one at once', () => {
    expect(opens({ clips: [saved('try')] })).toBe('attempt');
  });
  it('opens My attempts when it has one that is not counted on the row', () => {
    const clips = [saved('clip', { postId: 'elsewhere' })];
    expect(opens({ rows: [myRow({ id: 'one' })], clips })).toBe('attempts');
    expect(opens({ clips: [...clips, saved('try')] })).toBe('attempts');
  });
});
