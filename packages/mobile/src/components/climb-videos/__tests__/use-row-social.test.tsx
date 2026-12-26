// @vitest-environment jsdom
import { act, cleanup, renderHook } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { LogbookGroupUnit } from '../../you/logbook-list-rows';

vi.mock('react-i18next', async () => (await import('../../video-post/__tests__/english')).reactI18next);

import { logExtras, type LogExtras } from '../../../lib/climb-videos/log-extras';
import { useRowSocial } from '../use-row-social';

const log = (uuid: string) => ({ uuid }) as LogbookGroupUnit;
const extras = (tickUuid: string, likeCount: number, commentCount: number): LogExtras => ({
  tickUuid,
  likeCount,
  viewerLiked: false,
  commentCount,
  videoCount: 0,
  videos: [],
  audience: null,
});
const hear = (...answers: LogExtras[]) =>
  act(() =>
    logExtras.hear(
      answers.map(({ tickUuid }) => tickUuid),
      answers,
      logExtras.now(),
    ),
  );

function draw(ascent: LogbookGroupUnit, isShown = true) {
  const drawn = vi.fn();
  const view = renderHook(
    (props: { ascent: LogbookGroupUnit; isShown: boolean }) => {
      drawn();
      return useRowSocial(props.ascent, props.isShown);
    },
    { initialProps: { ascent, isShown } },
  );
  return { ...view, drawn };
}

beforeEach(() => logExtras.clear());
afterEach(cleanup);

describe('the likes and comments on a logbook row', () => {
  it('reads as words, with nothing said about a zero', () => {
    const { result } = draw(log('one'));
    expect(result.current).toBeNull();
    hear(extras('one', 2, 1));
    expect(result.current).toBe('2 likes · 1 comment');
    act(() => logExtras.patch('one', { likeCount: 0 }));
    expect(result.current).toBe('1 comment');
    act(() => logExtras.patch('one', { commentCount: 0 }));
    expect(result.current).toBeNull();
  });

  it('counts every log behind a combined row', () => {
    hear(extras('one', 2, 0), extras('two', 1, 3));
    const { result } = draw({ ...log('one'), groupItems: [log('one'), log('two')] });
    expect(result.current).toBe('3 likes · 3 comments');
  });

  it('draws one row again for one like, and none for what a row does not say', () => {
    hear(extras('one', 1, 0), extras('two', 1, 0));
    const [one, two] = [draw(log('one')), draw(log('two'))];
    act(() => logExtras.patch('one', { likeCount: 2 }));
    expect([one.drawn.mock.calls.length, two.drawn.mock.calls.length]).toEqual([2, 1]);
    act(() => logExtras.patch('one', { viewerLiked: true }));
    expect(one.drawn).toHaveBeenCalledTimes(2);
  });

  it('says nothing while the option is off', () => {
    hear(extras('one', 2, 1));
    const { result, rerender, drawn } = draw(log('one'), false);
    expect(result.current).toBeNull();
    act(() => logExtras.patch('one', { likeCount: 3 }));
    expect(drawn).toHaveBeenCalledTimes(1);
    rerender({ ascent: log('one'), isShown: true });
    expect(result.current).toBe('3 likes · 1 comment');
  });

  it('leaves no number behind for a log that this climber may not read any more, or for the next account', () => {
    hear(extras('one', 2, 1), extras('two', 4, 0));
    const [one, two] = [draw(log('one')), draw(log('two'))];
    // The log was asked about again, and the answer leaves it out.
    act(() => logExtras.hear(['one'], [], logExtras.now()));
    expect([one.result.current, two.result.current]).toEqual([null, '4 likes']);
    act(() => logExtras.clear());
    expect(two.result.current).toBeNull();
  });
});
