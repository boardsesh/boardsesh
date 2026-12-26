import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { NoLinkReason } from '../../../../modules/video-intake/src/library-contract';
import { linkPicked } from '../link-picked';

const take = vi.fn();
const ask = vi.fn();
const giveAccess = vi.fn();
const landed = (index: number, isRepeat = false) => ({ index, saved: { id: `video-${index}`, isRepeat } });
const refused = (index: number, reason: NoLinkReason) => ({ index, reason });
const link = (count: number, canGiveAccess = true) =>
  linkPicked({
    links: { take },
    job: 'job',
    indexes: Array.from({ length: count }, (_, index) => index),
    ask,
    giveAccess: canGiveAccess ? giveAccess : null,
  });

beforeEach(() => {
  vi.resetAllMocks();
  giveAccess.mockResolvedValue(undefined);
});

describe('a pick that becomes links', () => {
  it('keeps the order of the pick and tells new ones from known ones', async () => {
    take.mockResolvedValue([landed(2), landed(0, true), landed(1)]);
    expect(await link(3)).toEqual({ landed: ['video-2', 'video-1'], repeats: ['video-0'], toCopy: [] });
    expect(ask).not.toHaveBeenCalled();
  });

  it('counts a video that came in before they gave access as new, not as a repeat', async () => {
    take
      .mockResolvedValueOnce([landed(0), refused(1, 'access'), refused(2, 'access')])
      .mockResolvedValueOnce([landed(0, true), landed(1), refused(2, 'access')]);
    ask.mockResolvedValueOnce('access').mockResolvedValueOnce('copy');
    expect(await link(3)).toEqual({ landed: ['video-0', 'video-1'], repeats: [], toCopy: [2] });
    expect(ask.mock.calls.map(([{ count }]) => count)).toEqual([2, 1]);
  });

  it('asks the same again when that screen did not open', async () => {
    take.mockResolvedValue([refused(0, 'access')]);
    giveAccess.mockRejectedValue(new Error('No screen'));
    ask.mockResolvedValueOnce('access').mockResolvedValueOnce('leave');
    expect(await link(1)).toEqual({ landed: [], repeats: [], toCopy: [] });
    expect(ask).toHaveBeenCalledTimes(2);
  });

  it.each(['copy', 'leave'])(
    'copies nothing without a yes when the phone has no room for links: %s',
    async (answer) => {
      take.mockResolvedValue([landed(0), refused(1, 'room')]);
      ask.mockResolvedValue(answer);
      expect((await link(2)).toCopy).toEqual(answer === 'copy' ? [1] : []);
      expect(ask).toHaveBeenCalledExactlyOnceWith({ about: 'room', count: 1, canGiveAccess: false });
    },
  );

  it('copies a few that have no link at once, and says why', async () => {
    take.mockResolvedValue([refused(1, 'cloud'), landed(0)]);
    expect(await link(2)).toMatchObject({ toCopy: [1], copyReason: 'cloud' });
    take.mockResolvedValue([refused(1, 'cloud'), refused(0, 'unsupported')]);
    expect(await link(2)).toMatchObject({ toCopy: [0, 1], copyReason: 'unsupported' });
    expect(ask).not.toHaveBeenCalled();
  });

  it('asks before it copies more than fifty', async () => {
    take.mockResolvedValue(Array.from({ length: 51 }, (_, index) => refused(index, 'cloud')));
    ask.mockResolvedValueOnce('leave').mockResolvedValueOnce('copy');
    expect((await link(51)).toCopy).toEqual([]);
    const { toCopy, copyReason } = await link(51);
    expect(toCopy).toHaveLength(51);
    // They said so themselves.
    expect(copyReason).toBeUndefined();
    expect(ask).toHaveBeenCalledWith({ about: 'many', count: 51, canGiveAccess: false });
  });

  it('copies what the phone could not measure, or could not answer about', async () => {
    take.mockResolvedValueOnce([{ index: 0, saved: null }]);
    expect(await link(1)).toMatchObject({ toCopy: [0], copyReason: 'unsupported' });
    take.mockRejectedValueOnce(new Error('unavailable'));
    expect(await link(2)).toMatchObject({ toCopy: [0, 1] });
  });
});
