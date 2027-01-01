// @vitest-environment jsdom
import { act, cleanup, renderHook } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import type { ReactNode } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const { request } = vi.hoisted(() => ({ request: vi.fn() }));
vi.mock('../../client', () => ({ getHttpClient: () => ({ request }) }));

import { climbVideosKey } from '../../../climb-videos/video-lists';
import { useAttachBetaLink } from '../use-beta-links';

beforeEach(() => {
  request.mockReset().mockResolvedValue({ attachBetaLink: true });
});
afterEach(cleanup);

it('asks for the videos of the climb again too, because one of them may stand in for the new link', async () => {
  const client = new QueryClient();
  const links = ['betaLinks', 'kilter', 'climb-1'];
  const videos = climbVideosKey(1, 'kilter', 'climb-1');
  client.setQueryData(links, { betaLinks: [] });
  client.setQueryData(videos, []);
  const wrapper = ({ children }: { children: ReactNode }) => (
    <QueryClientProvider client={client}>{children}</QueryClientProvider>
  );
  const { result } = renderHook(() => useAttachBetaLink(), { wrapper });
  const link = 'https://www.instagram.com/reel/Mine/';
  await act(() => result.current.mutateAsync({ boardType: 'kilter', climbUuid: 'climb-1', link }));
  expect([links, videos].map((queryKey) => client.getQueryState(queryKey)?.isInvalidated)).toEqual([true, true]);
  client.clear();
});

describe('a link that was added from a log', () => {
  const link = 'https://www.instagram.com/reel/Mine/';
  const onClimb = { boardType: 'kilter', climbUuid: 'climb-1', link, isOwnVideo: true };
  const refuse = (code: string) => request.mockRejectedValueOnce({ response: { errors: [{ extensions: { code } }] } });
  const sent = () =>
    request.mock.calls.map(([, { input }]) => {
      const { confirmPublicBeta, ...linkInput } = input;
      expect(confirmPublicBeta).toBe(true);
      return linkInput;
    });
  function attach(options?: Parameters<typeof useAttachBetaLink>[0]) {
    const client = new QueryClient();
    const wrapper = ({ children }: { children: ReactNode }) => (
      <QueryClientProvider client={client}>{children}</QueryClientProvider>
    );
    const { result } = renderHook(() => useAttachBetaLink(options), { wrapper });
    return act(() =>
      result.current.mutateAsync({ ...onClimb, angle: 40, tickUuid: 'log-1' }).then(
        () => 'added',
        () => 'refused',
      ),
    );
  }

  it('goes on that log, at the angle of the log', async () => {
    await expect(attach({ isLogOptional: true })).resolves.toBe('added');
    expect(sent()).toEqual([{ ...onClimb, tickUuid: 'log-1' }]);
  });

  it.each(['BETA_LINK_TICK_NOT_ASCENT', 'BETA_LINK_TICK_ALREADY_LINKED', 'BETA_LINK_TICK_MISMATCH', 'TICK_NOT_FOUND'])(
    'still goes on the climb after %s',
    async (code) => {
      refuse(code);
      await expect(attach({ isLogOptional: true })).resolves.toBe('added');
      expect(sent()).toEqual([
        { ...onClimb, tickUuid: 'log-1' },
        { ...onClimb, angle: 40 },
      ]);
    },
  );

  it('is not sent twice when the link itself is the trouble', async () => {
    refuse('BETA_LINK_TAKEN_OFF');
    await expect(attach({ isLogOptional: true })).resolves.toBe('refused');
    expect(request).toHaveBeenCalledTimes(1);
  });

  it('says why where the log is what they chose', async () => {
    refuse('BETA_LINK_TICK_ALREADY_LINKED');
    await expect(attach()).resolves.toBe('refused');
    expect(sent()).toEqual([{ ...onClimb, angle: 40, tickUuid: 'log-1' }]);
  });
});
