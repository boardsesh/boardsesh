import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { Climb } from '@boardsesh/shared-schema';

const { sticker } = vi.hoisted(() => ({ sticker: { highlight: { climbUuid: 'abc' } as unknown } }));
vi.mock('../../../lib/climb-share-target', () => ({
  climbShareTarget: (_climb: unknown, { boardName }: { boardName: string }) =>
    boardName === 'spray' ? null : { highlight: sticker.highlight },
}));
import { audienceOf } from '../audience';
import { grabAt } from '../strip-grab';
import { targetWithoutClimb, videoPostTarget } from '../video-post-target';

const climb = {
  uuid: 'abc',
  name: 'Floats Your Boat',
  difficulty: '6a/V3',
  setter_username: 'sam',
} as unknown as Climb;
const board = { boardName: 'kilter', layoutId: 1, sizeId: 10, setIds: '1,20', angle: 40 };

beforeEach(() => {
  sticker.highlight = { climbUuid: 'abc' };
});

describe('videoPostTarget', () => {
  it('takes along everything the screen says, and the way the climb was shown', () => {
    const target = videoPostTarget(climb, board, true);
    expect(target).toMatchObject({
      climb: { boardName: 'kilter', uuid: 'abc', name: 'Floats Your Boat', angle: 40, isMirror: true },
      difficulty: '6a/V3',
      board,
      sticker: { climbUuid: 'abc' },
    });
    expect(target.caption).toContain('Floats Your Boat');
  });

  it('has no sticker on a spray wall: that art is a photo of the wall', () => {
    expect(videoPostTarget(climb, { ...board, boardName: 'spray' }, false).sticker).toBeNull();
  });

  it('knows a climb that is not in the lists', () => {
    expect(videoPostTarget({ ...climb, is_draft: true } as Climb, board, false).isHidden).toBe(true);
    expect(videoPostTarget({ ...climb, is_hidden: true } as Climb, board, false).isHidden).toBe(true);
    expect(videoPostTarget({ ...climb, is_draft: false, is_hidden: false }, board, false).isHidden).toBe(false);
  });

  it('claims nothing about a climb that came without a word on it, as one from a log does', () => {
    expect(videoPostTarget(climb, board, false).isHidden).toBeNull();
    expect(targetWithoutClimb(videoPostTarget(climb, board, false).climb, 'V3').isHidden).toBeNull();
  });
});

describe('audienceOf', () => {
  const target = (changes = {}, boardName = 'kilter') => ({
    climb: videoPostTarget(climb, { ...board, boardName }, false).climb,
    isHidden: false,
    ...changes,
  });
  const open = { enabled: true, isPrivate: false };
  const isPrivate = { enabled: true, isPrivate: true };
  type Asked = Parameters<typeof audienceOf>;
  const who = (on: Asked[0], account: Asked[1], log: Asked[2] = 'public') => audienceOf(on, account, log);

  it('never says everyone before the account has answered', () => {
    expect(who(target(), undefined)).toBe('like-log');
    expect(who(target(), open)).toBe('everyone');
  });

  it('never says everyone about a climb that could still be a draft', () => {
    expect(who(target({ isHidden: null }), open)).toBe('unknown');
    // These two are true of it either way: a draft is seen by fewer people, never by more.
    expect(who(target({ isHidden: null }), open, 'followers')).toBe('followers');
    expect(who(target({ isHidden: null }, 'spray'), open)).toBe('wall');
  });

  it('goes by the smallest circle', () => {
    expect(who(target(), open, 'followers')).toBe('followers');
    expect(who(target({}, 'spray'), open)).toBe('wall');
    expect(who(target({}, 'spray'), open, 'followers')).toBe('followers');
    expect(who(target({ isHidden: true }), open)).toBe('owner');
  });

  it('says everyone for a log that is open to everyone, also on a private account', () => {
    expect(who(target(), isPrivate)).toBe('everyone');
    expect(who(target({}, 'spray'), isPrivate)).toBe('wall');
  });

  it.each([
    ['only_me', 'only-you'],
    ['followers', 'followers'],
    ['unknown', 'like-log'],
  ] as const)('never says more people than can see a log for %s', (log, words) => {
    for (const account of [open, isPrivate, undefined]) {
      for (const on of [target(), target({ isHidden: null }), target({}, 'spray')]) {
        const said = who(on, account, log);
        expect(['everyone', 'wall', 'unknown']).not.toContain(said);
        expect([words, 'like-log']).toContain(said);
      }
    }
    expect(who(target(), open, log)).toBe(words);
    // A draft is for its setter alone, whoever could see the log.
    expect(who(target({ isHidden: true }), open, log)).toBe('owner');
  });
});

describe('grabAt', () => {
  const trim = { startMs: 20_000, endMs: 60_000 };
  // 300 points for a minute and a half: the handles are at 67 and 200.
  const grab = (x: number, tool: 'trim' | 'cover' = 'trim') => grabAt(x, 300, 90_000, trim, tool);

  it('takes the handle under the thumb, and looks around anywhere else', () => {
    expect([grab(60), grab(98), grab(190), grab(231)]).toEqual(['start', 'start', 'end', 'end']);
    expect([grab(10), grab(130), grab(280)]).toEqual(['playhead', 'playhead', 'playhead']);
  });

  it('tells two handles on top of each other apart by the side of the thumb', () => {
    const short = { startMs: 30_000, endMs: 31_000 };
    expect(grabAt(98, 300, 90_000, short, 'trim')).toBe('start');
    expect(grabAt(106, 300, 90_000, short, 'trim')).toBe('end');
  });

  it('moves the cover from wherever the thumb lands', () => {
    expect([grab(10, 'cover'), grab(190, 'cover')]).toEqual(['cover', 'cover']);
  });
});
