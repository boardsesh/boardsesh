import { describe, expect, it } from 'vitest';
import { joinLogVideos, whatOpens, type LogVideos } from '../log-videos';
import { myRow, post, row } from './fixture';
import { saved } from './saved';

type Input = Parameters<typeof joinLogVideos>[0];
const join = (input: Partial<Input>) =>
  joinLogVideos({ rows: [], isAnswered: true, gone: new Set(), isOwn: true, ...input });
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

  it('never call a posted attempt private while the server has not answered', () => {
    const clips = [saved('clip', { postId: 'send' })];
    expect(join({ clips, isAnswered: false })).toMatchObject({ total: 1, privateCount: 0 });
    // It was deleted from Boardsesh since: only this phone has it.
    expect(join({ clips, isAnswered: true })).toMatchObject({ total: 1, privateCount: 1 });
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
});
