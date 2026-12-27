import { describe, expect, it } from 'vitest';
import type { BetaLink } from '@boardsesh/shared-schema';
import type { ClimbVideo } from '../../video-post/climb-video-requests';
import type { PostStatus } from '../../video-post/post-queue';
import type { PostView } from '../../video-post/post-views';
import type { LinkOnClimb } from '../fold-links';
import { mergeVideos, videoInTheLine } from '../merge-videos';
import { myRow, post, row, UPLOADING } from './fixture';

type Side = { posts?: PostView[]; rows?: ClimbVideo[]; gone?: string[]; links?: string[]; hasMoreRows?: boolean };
const merge = ({ posts = [], rows = [], gone = [], links = [], hasMoreRows }: Side) =>
  mergeVideos({
    posts,
    rows,
    gone: new Set(gone),
    links,
    linkKey: (link) => link,
    linkOf: (link) => ({ climb_uuid: 'climb-1', link, tick_uuid: null }),
    hasMoreRows,
  });
const keys = (side: Side) => merge(side).map(({ key }) => key);

describe('every video in one list', () => {
  it("has their own unfinished ones first, then the server's in its order, then the links", () => {
    const rows = [
      myRow({ id: 'on-the-other-phone', state: 'UPLOADING' }),
      row({ id: 'kims' }),
      myRow({ id: 'my-live-one' }),
      row({ id: 'sams' }),
    ];
    const posts = [post({ id: 'first' }), post({ id: 'second' })];
    // The queue goes up in order. The list has the newest on top.
    expect(keys({ posts, rows, links: ['reel-1', 'reel-2'] })).toEqual([
      'second',
      'first',
      'on-the-other-phone',
      'kims',
      'my-live-one',
      'sams',
      'reel-1',
      'reel-2',
    ]);
  });

  it('puts an unfinished one of their own on top wherever the server has it', () => {
    expect(keys({ rows: [row({ id: 'kims' }), myRow({ id: 'mine', state: 'PROCESSING' })] })).toEqual(['mine', 'kims']);
  });

  it('has one card for a video that is in the queue and in the list', () => {
    const items = merge({ posts: [post()], rows: [myRow({ state: 'UPLOADING' }), row({ id: 'kims' })] });
    expect(items.map(({ key }) => key)).toEqual(['video-1', 'kims']);
    // The queue knows the percentage and the server knows the grade.
    expect(items[0]).toMatchObject({ video: { post: { percent: 43 }, climb: { difficulty: '6a/V3' } } });
  });

  it('keeps every card where it is while a video goes from the picker to the climb', () => {
    const others = [row({ id: 'kims' }), row({ id: 'sams' })];
    const statuses: PostStatus[] = [
      { kind: 'queued' },
      { kind: 'waiting-for-signal' },
      UPLOADING,
      { kind: 'almost-live' },
      { kind: 'live' },
    ];
    const orders = statuses.flatMap((status) => {
      const posts = [post({ status })];
      return [
        keys({ posts, rows: others, links: ['reel'] }),
        keys({ posts, rows: [myRow({ state: 'PROCESSING' }), ...others], links: ['reel'] }),
      ];
    });
    // Live in the list as well, and at last forgotten by the queue: the newest one is on top there too.
    orders.push(keys({ posts: [post({ status: { kind: 'live' } })], rows: [myRow(), ...others], links: ['reel'] }));
    orders.push(keys({ rows: [myRow(), ...others], links: ['reel'] }));
    for (const order of orders) {
      expect(order).toEqual(['video-1', 'kims', 'sams', 'reel']);
    }
  });

  it('leaves out what was deleted here, although the server still lists it', () => {
    expect(keys({ posts: [post({ id: 'mine' })], rows: [row({ id: 'kims' }), myRow()], gone: ['video-1'] })).toEqual([
      'mine',
      'kims',
    ]);
    expect(keys({ posts: [post()], gone: ['video-1'] })).toEqual([]);
  });

  it('leaves out everything of a climber they blocked, by the id of that climber', () => {
    const rows = [row({ id: 'one' }), myRow({ id: 'mine' }), row({ id: 'two' })];
    expect(keys({ posts: [post({ id: 'in-the-queue' })], rows, gone: ['kim'] })).toEqual(['in-the-queue', 'mine']);
  });

  it("holds the links back while more of the server's are to come, so none of them moves", () => {
    expect(keys({ rows: [row()], links: ['reel'], hasMoreRows: true })).toEqual(['video-1']);
    expect(keys({ rows: [row(), row({ id: 'kims' })], links: ['reel'] })).toEqual(['video-1', 'kims', 'reel']);
  });

  it('counts a video once when two pages both have it', () => {
    expect(keys({ rows: [row(), row({ id: 'kims' }), row()] })).toEqual(['video-1', 'kims']);
  });
});

describe('one card for one send', () => {
  const REEL = 'https://www.instagram.com/reel/Mine/';
  const TIKTOK = 'https://www.tiktok.com/@kim/video/7312345678901234567';
  const link = (changes: Partial<BetaLink> = {}): LinkOnClimb & Pick<BetaLink, 'created_at'> => ({
    climb_uuid: 'climb-1',
    link: REEL,
    tick_uuid: null,
    created_at: '2026-12-21T10:00:00.000Z',
    ...changes,
  });
  type With = { posts?: PostView[]; rows?: ClimbVideo[]; gone?: string[]; links: LinkOnClimb[] };
  const cards = ({ posts = [], rows = [], gone = [], links }: With) =>
    mergeVideos({
      posts,
      rows,
      gone: new Set(gone),
      links,
      linkKey: ({ link: address }) => address,
      linkOf: (each) => each,
    }).map(({ key }) => key);

  it('is the video when the server says its climber added the link', () => {
    const rows = [row({ linksElsewhere: [REEL] })];
    expect(cards({ rows, links: [link()] })).toEqual(['video-1']);
    // However the address is written.
    expect(cards({ rows, links: [link({ link: 'https://instagram.com/p/Mine?igsh=abc' })] })).toEqual(['video-1']);
    // A link that was there first is folded all the same.
    expect(cards({ rows, links: [link({ created_at: '2024-01-01T00:00:00.000Z' })] })).toEqual(['video-1']);
  });

  it('is the video when both are on the same log, also from a server that names no links', () => {
    expect(cards({ rows: [row({ logUuid: 'log-1' })], links: [link({ tick_uuid: 'log-1' })] })).toEqual(['video-1']);
    const live = post({ status: { kind: 'live' }, logUuid: 'log-1' });
    expect(cards({ posts: [live], links: [link({ tick_uuid: 'log-1' })] })).toEqual(['video-1']);
  });

  it("leaves another climber's link its card, on a log or not", () => {
    const rows = [row({ logUuid: 'log-1', linksElsewhere: [REEL] })];
    const sams = [link({ link: TIKTOK }), link({ link: 'https://www.instagram.com/reel/Sams/', tick_uuid: 'log-2' })];
    expect(cards({ rows, links: sams })).toEqual(['video-1', TIKTOK, 'https://www.instagram.com/reel/Sams/']);
    // No log is not the same log.
    expect(cards({ rows: [row({ logUuid: null })], links: [link()] })).toEqual(['video-1', REEL]);
  });

  it('folds every link of that climber, and the same reel on another climb keeps its card', () => {
    const rows = [row({ linksElsewhere: [REEL, TIKTOK] })];
    const links = [link(), link({ link: TIKTOK }), link({ climb_uuid: 'climb-2' })];
    expect(cards({ rows, links })).toEqual(['video-1', REEL]);
  });

  it('gives the link its card back once the video is gone, whichever way', () => {
    const mine = { logUuid: 'log-1', linksElsewhere: [REEL] };
    const links = [link({ tick_uuid: 'log-1' })];
    expect(cards({ rows: [myRow(mine)], links })).toEqual(['video-1']);
    expect(cards({ rows: [], links })).toEqual([REEL]);
    // Deleted here, or its climber blocked, while the server's list is still the old one.
    expect(cards({ rows: [myRow(mine)], gone: ['video-1'], links })).toEqual([REEL]);
    expect(cards({ rows: [row(mine)], gone: ['kim'], links })).toEqual([REEL]);
    // Taken down, or not up yet: its climber sees both, because nobody else can watch the video.
    expect(cards({ rows: [myRow({ ...mine, removedReason: 'CHECKING' })], links })).toEqual(['video-1', REEL]);
    expect(cards({ rows: [myRow({ ...mine, state: 'PROCESSING' })], links })).toEqual(['video-1', REEL]);
    expect(cards({ posts: [post({ logUuid: 'log-1' })], links })).toEqual(['video-1', REEL]);
  });
});

describe('the one the line is about', () => {
  const lineFor = (side: Side) => videoInTheLine(merge(side))?.id ?? null;

  it("is nobody else's, and none once they are all live", () => {
    expect(lineFor({ rows: [row(), myRow({ id: 'mine' })], links: ['reel'] })).toBeNull();
  });

  it('asks before it reports, and reports what moves before what is stuck', () => {
    const question = post({ id: 'question', status: { kind: 'mobile-data-question' } });
    const moving = post({ id: 'moving' });
    const failed = post({ id: 'failed', status: { kind: 'failed', reason: 'expired', canTryAgain: true } });
    expect(lineFor({ posts: [failed, moving, question] })).toBe('question');
    expect(lineFor({ posts: [failed, moving] })).toBe('moving');
    expect(lineFor({ posts: [failed], rows: [myRow({ state: 'REMOVED' })] })).toBe('failed');
    expect(lineFor({ rows: [myRow({ state: 'REMOVED' })] })).toBe('video-1');
  });

  it('has one that is made ready after a question and before all others, whichever is newer', () => {
    const preparing = post({ id: 'preparing', status: { kind: 'preparing' } });
    const question = post({ id: 'question', status: { kind: 'mobile-data-question' } });
    const moving = post({ id: 'moving' });
    for (const [first, second] of [
      [question, preparing],
      [preparing, moving],
    ]) {
      expect(lineFor({ posts: [first, second] })).toBe(first.id);
      expect(lineFor({ posts: [second, first] })).toBe(first.id);
    }
  });

  it('is the first card when two are at the same point', () => {
    const waiting: PostStatus = { kind: 'queued' };
    expect(lineFor({ posts: [post({ id: 'one', status: waiting }), post({ id: 'two', status: waiting })] })).toBe(
      'two',
    );
  });
});
