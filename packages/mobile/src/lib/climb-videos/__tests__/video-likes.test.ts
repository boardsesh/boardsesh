import { describe, expect, it, vi } from 'vitest';
import { createVideoLikes, type VideoLike } from '../video-likes';

const like = (liked: boolean, count: number): VideoLike => ({ liked, count });
const LISTED = like(false, 12);
const settled = () => new Promise((resolve) => setTimeout(resolve, 0));
const listed = (liked: boolean, count: number) => [{ id: 'one', viewerLiked: liked, likeCount: count }];

/** A server that answers when it is told to, and remembers what it was asked. */
function slowServer() {
  const sent: boolean[] = [];
  const waiting: { resolve: (like: VideoLike) => void; reject: (error: Error) => void }[] = [];
  return {
    sent,
    cast: (wish: boolean) => {
      sent.push(wish);
      return new Promise<VideoLike>((resolve, reject) => waiting.push({ resolve, reject }));
    },
    answers: async (liked: boolean, count: number) => {
      waiting.shift()?.resolve(like(liked, count));
      await settled();
    },
    fails: async () => {
      waiting.shift()?.reject(new Error('no signal'));
      await settled();
    },
  };
}

function setUp() {
  const likes = createVideoLikes();
  const server = slowServer();
  /** How every wish that failed on the way ended: true when it was lost. */
  const failed: boolean[] = [];
  const wish = (liked: boolean) =>
    void likes.wish('one', liked, LISTED, server.cast).then(({ hasFailed, isLost }) => {
      if (hasFailed) {
        failed.push(isLost);
      }
    });
  return { likes, server, failed, wish };
}

describe('a like', () => {
  it('shows at once, and then as the server counts it', async () => {
    const { likes, server, wish } = setUp();
    const heard = vi.fn();
    likes.subscribe(heard);
    expect(likes.get('one')).toBeUndefined();
    wish(true);
    expect([likes.get('one'), heard.mock.calls.length]).toEqual([like(true, 13), 1]);
    await server.answers(true, 15);
    expect([likes.get('one'), heard.mock.calls.length]).toEqual([like(true, 15), 2]);
  });

  it('goes back when it did not arrive, and whoever asked hears of it', async () => {
    const { likes, server, failed, wish } = setUp();
    wish(true);
    await server.fails();
    expect([likes.get('one'), failed]).toEqual([LISTED, [true]]);
    // And the next tap is a like again.
    wish(true);
    await server.answers(true, 13);
    expect([likes.get('one'), server.sent]).toEqual([like(true, 13), [true, true]]);
  });

  it('never goes below zero', () => {
    const likes = createVideoLikes();
    void likes.wish('one', false, like(true, 0), async () => like(false, 0));
    expect(likes.get('one')).toEqual(like(false, 0));
  });

  it('is nothing to send when it is there already', () => {
    const { server, wish } = setUp();
    wish(false);
    expect(server.sent).toEqual([]);
  });
});

describe('a change of mind while the last one is on its way', () => {
  it('sends nothing more for like, unlike, like', async () => {
    const { likes, server, wish } = setUp();
    [true, false, true].forEach(wish);
    expect([likes.get('one'), server.sent]).toEqual([like(true, 13), [true]]);
    await server.answers(true, 13);
    expect([likes.get('one'), server.sent]).toEqual([like(true, 13), [true]]);
  });

  it('sends the last wish once the first has its answer, and never two at a time', async () => {
    const { likes, server, wish } = setUp();
    [true, false].forEach(wish);
    expect([likes.get('one'), server.sent]).toEqual([LISTED, [true]]);
    await server.answers(true, 13);
    // Still what they wished last, not what came back.
    expect([likes.get('one'), server.sent]).toEqual([LISTED, [true, false]]);
    await server.answers(false, 12);
    expect([likes.get('one'), server.sent]).toEqual([LISTED, [true, false]]);
  });

  it('is sent after a request that failed, because that one can have arrived', async () => {
    const { likes, server, failed, wish } = setUp();
    [true, false].forEach(wish);
    await server.fails();
    expect([likes.get('one'), server.sent, failed]).toEqual([LISTED, [true, false], []]);
    await server.answers(false, 12);
    expect([likes.get('one'), server.sent, failed]).toEqual([LISTED, [true, false], [false]]);
  });

  it('is sent only once more', async () => {
    const { likes, server, failed, wish } = setUp();
    [true, false].forEach(wish);
    await server.fails();
    await server.fails();
    // Nothing they can see went back, so there is nothing to tell them.
    expect([likes.get('one'), server.sent, failed]).toEqual([LISTED, [true, false], [false]]);
    wish(true);
    await server.answers(true, 13);
    expect([likes.get('one'), server.sent]).toEqual([like(true, 13), [true, false, true]]);
  });

  it('takes the word of a server that keeps saying something else, instead of asking for ever', async () => {
    const { likes, server, wish } = setUp();
    wish(true);
    await server.answers(false, 12);
    expect([likes.get('one'), server.sent]).toEqual([LISTED, [true]]);
  });
});

describe('a list from the server', () => {
  it('that was asked for before the like changes nothing, whenever it lands', async () => {
    const { likes, server, wish } = setUp();
    const askedAt = likes.now();
    wish(true);
    likes.hear(listed(false, 12), askedAt);
    expect(likes.get('one')).toEqual(like(true, 13));
    await server.answers(true, 13);
    likes.hear(listed(false, 12), askedAt);
    expect(likes.get('one')).toEqual(like(true, 13));
  });

  it('that was asked for while the like was on its way changes nothing either', async () => {
    const { likes, server, wish } = setUp();
    wish(true);
    const askedAt = likes.now();
    await server.answers(true, 13);
    likes.hear(listed(false, 12), askedAt);
    expect(likes.get('one')).toEqual(like(true, 13));
  });

  it('that was asked for after it is the newer one, also about a like from another phone', async () => {
    const { likes, server, wish } = setUp();
    wish(true);
    await server.answers(true, 13);
    likes.hear(listed(true, 20), likes.now());
    expect(likes.get('one')).toEqual(like(true, 20));
    likes.hear(listed(false, 19), likes.now());
    expect(likes.get('one')).toEqual(like(false, 19));
  });

  it('keeps nothing about a video that nobody tapped', () => {
    const { likes } = setUp();
    likes.hear(listed(true, 20), likes.now());
    expect(likes.get('one')).toBeUndefined();
  });
});

it('forgets it all for the next account, also what was still on its way', async () => {
  const { likes, server, failed, wish } = setUp();
  [true, false].forEach(wish);
  likes.clear();
  expect(likes.get('one')).toBeUndefined();
  await server.answers(true, 13);
  expect([likes.get('one'), server.sent]).toEqual([undefined, [true]]);
  wish(true);
  likes.clear();
  await server.fails();
  expect([likes.get('one'), failed]).toEqual([undefined, []]);
});
