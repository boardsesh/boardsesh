import { describe, expect, it } from 'vitest';
import { defaultEdit } from '@boardsesh/video-edit';
import type { ClimbVideoFailure } from '../../video-post/climb-video-requests';
import type { PostStatus } from '../../video-post/post-queue';
import { isOnServer, isUnfinished, shownPost, shownRow } from '../shown-video';
import { myRow, post, row, UPLOADING } from './fixture';

describe('a video as a card shows it', () => {
  it("is what the server says about someone else's", () => {
    expect(shownRow(row({ likeCount: 12, viewerLiked: true, commentCount: 3, layoutId: 8 }))).toEqual({
      id: 'video-1',
      board: null,
      wallSize: null,
      namesLostBoard: false,
      linksElsewhere: [],
      climb: {
        boardName: 'kilter',
        uuid: 'climb-1',
        layoutId: 8,
        name: 'Floats Your Boat',
        difficulty: '6a/V3',
        angle: 40,
        isMirror: false,
      },
      logUuid: null,
      stage: { kind: 'live' },
      isMine: false,
      climber: { id: 'kim', displayName: 'Kim', avatarUrl: null },
      seconds: 12.3,
      size: { width: 720, height: 1280 },
      hasAudio: true,
      posterUrl: 'https://videos/video-1.jpg?signed',
      like: { liked: true, count: 12 },
      commentCount: 3,
      post: null,
    });
  });

  it('names its log, in the queue and on the server', () => {
    expect(shownRow(row({ logUuid: 'log-1' })).logUuid).toBe('log-1');
    expect(shownPost(post({ logUuid: 'log-1' })).logUuid).toBe('log-1');
    // The server knows best: it can have found another.
    expect(shownPost(post({ logUuid: 'log-1' }), myRow({ logUuid: 'log-2' })).logUuid).toBe('log-2');
  });

  it('is what the queue says about one the server has not answered about yet', () => {
    const queued = post({ edit: { ...defaultEdit(20_000), trim: { startMs: 2_000, endMs: 9_500 } } });
    expect(shownPost(queued)).toMatchObject({
      climb: { name: 'Floats Your Boat', layoutId: null, difficulty: null, angle: 40 },
      stage: UPLOADING,
      isMine: true,
      climber: null,
      // The part they kept, not the whole clip.
      seconds: 7.5,
      posterUrl: null,
      like: { liked: false, count: 0 },
      post: queued,
    });
  });

  it('has room for a wall its climber lost, and for one from before there were MP4s', () => {
    const lost = myRow({ climbName: null, difficulty: null, posterUrl: null, durationMs: null, width: null });
    expect(shownRow(lost)).toMatchObject({ climb: { name: null }, seconds: null, size: null, posterUrl: null });
  });

  it('stays the same object while neither side changes, so its card does not draw again', () => {
    const queued = post();
    const listed = myRow({ state: 'UPLOADING' });
    expect(shownPost(queued, listed)).toBe(shownPost(queued, listed));
    expect(shownRow(listed)).toBe(shownRow(listed));
    expect(shownPost(queued, myRow({ state: 'PROCESSING' }))).not.toBe(shownPost(queued, listed));
    expect(shownPost(post(), listed)).not.toBe(shownPost(queued, listed));
  });
});

describe('where a video is', () => {
  const failed: PostStatus = { kind: 'failed', reason: 'expired', canTryAgain: true };
  const deleted: PostStatus = { kind: 'failed', reason: 'removed', canTryAgain: false };
  it.each([
    [
      'still going up says how far, whatever a list from minutes ago says',
      post(),
      myRow({ state: 'UPLOADING' }),
      UPLOADING,
    ],
    ['is live as soon as either of the two knows', post(), myRow(), { kind: 'live' }],
    [
      'is live while the list has not caught up',
      post({ status: { kind: 'live' } }),
      myRow({ state: 'PROCESSING' }),
      { kind: 'live' },
    ],
    [
      'can be sent again from the phone that has the file',
      post({ status: failed }),
      myRow({ state: 'FAILED', failure: 'EXPIRED' }),
      failed,
    ],
    // Not taken down by us: that one stays READY, and its climber has not deleted it.
    ['is deleted when the server says so', post(), myRow({ state: 'REMOVED' }), deleted],
    ['is deleted when the queue heard it', post({ status: deleted }), undefined, deleted],
    ['is deleted while an older list still has it as live', post({ status: deleted }), myRow(), deleted],
  ])('%s', (_name, queued, listed, stage) => {
    expect(shownPost(queued, listed).stage).toEqual(stage);
  });

  it('is only known roughly when another phone is sending it', () => {
    expect(shownRow(myRow({ state: 'UPLOADING' })).stage).toEqual({ kind: 'elsewhere' });
    expect(shownRow(myRow({ state: 'PROCESSING' })).stage).toEqual({ kind: 'almost-live' });
    expect(shownRow(myRow({ state: 'REMOVED' })).stage).toEqual(deleted);
    // The file is on the other phone, so there is nothing to try again with here.
    expect(shownRow(myRow({ state: 'FAILED', failure: 'TOO_LONG' })).stage).toEqual({
      kind: 'failed',
      reason: 'too-long',
      canTryAgain: false,
    });
    expect(shownRow(myRow({ state: 'FAILED', failure: null })).stage).toMatchObject({ reason: 'internal' });
    const later = 'A_NEW_REASON' as unknown as ClimbVideoFailure;
    expect(shownRow(myRow({ state: 'FAILED', failure: later })).stage).toMatchObject({ reason: 'internal' });
  });

  it('is taken down when the server says why, whatever this phone still has of it', () => {
    const until = '2027-01-19T10:00:00.000Z';
    const listed = myRow({ removedReason: 'ABUSE', removedUntil: until, appeal: 'AVAILABLE' });
    const stage = { kind: 'taken-down', because: 'ABUSE', until, appeal: 'AVAILABLE' };
    expect(shownRow(listed).stage).toEqual(stage);
    expect(shownPost(post({ status: { kind: 'live' } }), listed).stage).toEqual(stage);
    // The server still has it, and nobody else sees it.
    expect([isOnServer(shownRow(listed)), isUnfinished(shownRow(listed))]).toEqual([true, true]);
  });

  it('is unfinished until it is live', () => {
    expect(isUnfinished(shownRow(row()))).toBe(false);
    expect(isUnfinished(shownPost(post()))).toBe(true);
    expect(isUnfinished(shownRow(myRow({ state: 'REMOVED' })))).toBe(true);
  });
});
