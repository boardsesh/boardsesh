import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { NoLinkReason } from '../../../../modules/video-intake/src/library-contract';
import { linkPicked } from '../link-picked';

const take = vi.fn();
const ask = vi.fn();
const giveAccess = vi.fn();
let isOn = true;
const landed = (index: number, isRepeat = false) => ({ index, saved: { id: `video-${index}`, isRepeat } });
const refused = (index: number, reason: NoLinkReason) => ({ index, reason });
const link = (count: number, canGiveAccess = true, sizeOf: (index: number) => number | undefined = () => undefined) =>
  linkPicked({
    links: { take },
    job: 'job',
    indexes: Array.from({ length: count }, (_, index) => index),
    sizeOf,
    ask,
    wanted: () => isOn,
    giveAccess: canGiveAccess ? giveAccess : null,
  });

beforeEach(() => {
  vi.resetAllMocks();
  isOn = true;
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
    expect(await link(3)).toEqual({
      landed: ['video-0', 'video-1'],
      repeats: [],
      toCopy: [2],
      causes: ['access'],
    });
    expect(ask.mock.calls.map(([{ count }]) => count)).toEqual([2, 1]);
  });

  it('asks the same again when that screen did not open', async () => {
    take.mockResolvedValue([refused(0, 'access')]);
    giveAccess.mockRejectedValue(new Error('No screen'));
    ask.mockResolvedValueOnce('access').mockResolvedValueOnce('leave');
    expect(await link(1)).toEqual({ landed: [], repeats: [], toCopy: [] });
    expect(ask).toHaveBeenCalledTimes(2);
  });

  it('looks again after Settings, without opening the screen for a few videos', async () => {
    take.mockResolvedValueOnce([refused(0, 'access')]).mockResolvedValueOnce([landed(0)]);
    ask.mockResolvedValueOnce('again');
    expect(await link(1)).toEqual({ landed: ['video-0'], repeats: [], toCopy: [] });
    expect(giveAccess).not.toHaveBeenCalled();
    expect(ask).toHaveBeenCalledOnce();
  });

  it('says what the copies take, and only when it is known for all of them', async () => {
    take.mockResolvedValue([landed(0), refused(1, 'room'), refused(2, 'room')]);
    ask.mockResolvedValue('leave');
    await link(3, false, (index) => index * 1000);
    expect(ask).toHaveBeenLastCalledWith({ about: 'room', count: 2, bytes: 3000 });
    await link(3, false, (index) => (index === 1 ? 1000 : undefined));
    expect(ask).toHaveBeenLastCalledWith({ about: 'room', count: 2, bytes: null });
  });

  it.each(['copy', 'leave'])(
    'copies nothing without a yes when the phone has no room for links: %s',
    async (answer) => {
      take.mockResolvedValue([landed(0), refused(1, 'room')]);
      ask.mockResolvedValue(answer);
      expect((await link(2)).toCopy).toEqual(answer === 'copy' ? [1] : []);
      expect(ask).toHaveBeenCalledExactlyOnceWith({ about: 'room', count: 1, bytes: null });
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
    expect(ask).toHaveBeenCalledWith({ about: 'many', count: 51, bytes: null });
  });

  it('copies what the phone could not measure, or could not answer about', async () => {
    take.mockResolvedValueOnce([{ index: 0, saved: null }]);
    expect(await link(1)).toMatchObject({ toCopy: [0], copyReason: 'unsupported' });
    take.mockRejectedValueOnce(new Error('unavailable'));
    expect(await link(2)).toMatchObject({ toCopy: [0, 1] });
  });

  it('has nothing to ask about access when they gave all of it', async () => {
    take.mockResolvedValue([refused(0, 'access')]);
    expect(await link(1, false)).toMatchObject({ toCopy: [0], copyReason: 'unsupported' });
    expect(ask).not.toHaveBeenCalled();
  });

  it('gives the general reason when copies they asked for come along', async () => {
    take.mockResolvedValue([refused(0, 'room'), refused(1, 'cloud')]);
    ask.mockResolvedValue('copy');
    expect(await link(2)).toMatchObject({ toCopy: [0, 1], copyReason: 'unsupported' });
  });

  it('never copies one that is linked already, also when they untick it or the phone gives up', async () => {
    const before = [landed(0), landed(1, true), refused(2, 'access')];
    take.mockResolvedValueOnce(before).mockResolvedValueOnce([refused(0, 'access'), landed(1, true), landed(2)]);
    ask.mockResolvedValue('access');
    expect(await link(3)).toEqual({ landed: ['video-0', 'video-2'], repeats: ['video-1'], toCopy: [] });
    expect(ask).toHaveBeenCalledOnce();
    take.mockResolvedValueOnce(before).mockRejectedValueOnce(new Error('unavailable'));
    expect(await link(3)).toMatchObject({ landed: ['video-0'], repeats: ['video-1'], toCopy: [2] });
  });

  it('asks and copies nothing more after Stop, or for another account', async () => {
    take.mockImplementationOnce(async () => {
      isOn = false;
      return [landed(0), refused(1, 'room'), refused(2, 'cloud')];
    });
    expect(await link(3)).toMatchObject({ landed: ['video-0'], toCopy: [] });
    isOn = true;
    take.mockImplementationOnce(async () => {
      isOn = false;
      throw new Error('Archive closed');
    });
    expect(await link(60)).toMatchObject({ landed: [], toCopy: [] });
    expect(ask).not.toHaveBeenCalled();
    isOn = true;
    take.mockResolvedValue([refused(0, 'room')]);
    ask.mockImplementationOnce(async () => {
      isOn = false;
      return 'copy';
    });
    expect((await link(1)).toCopy).toEqual([]);
  });
});
