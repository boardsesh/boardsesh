// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, renderHook } from '@testing-library/react';
import type { ReactNode } from 'react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { compSetupQueryKey } from '../comp-query-keys';

// The claim code staff show a walk-in (epic #8916): made as the sheet opens,
// counted down on this phone's clock, renewed once it runs out, and never made
// for an entry that already has an account.

const requestMock = vi.hoisted(() => vi.fn());
vi.mock('../../graphql/client', () => ({ getHttpClient: () => ({ request: requestMock }) }));

import { useCompClaimCode, type UseCompClaimCodeInput } from '../use-comp-claim-code';

const MINUTE = 60_000;
const NOW = new Date('2026-12-22T09:00:00.000Z').getTime();
const INPUT: UseCompClaimCodeInput = { entrantUuid: 'entrant-1', compUuid: 'comp-1', hasAccount: false };

function token(serial: number): string {
  const payload = { entrantUuid: 'entrant-1', nonce: `n${serial}`, iat: 1_000, exp: 1_900 };
  return `${Buffer.from(JSON.stringify(payload)).toString('base64url')}.sig`;
}

function minted(serial: number) {
  return { createCompEntryClaimToken: { token: token(serial), expiresAt: new Date(NOW + 15 * MINUTE).toISOString() } };
}

function graphqlError(code: string) {
  return Object.assign(new Error(code), { response: { errors: [{ message: code, extensions: { code } }] } });
}

function setup(input: UseCompClaimCodeInput = INPUT) {
  const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false }, mutations: { retry: false } } });
  const invalidate = vi.spyOn(queryClient, 'invalidateQueries');
  const wrapper = ({ children }: { children: ReactNode }) => (
    <QueryClientProvider client={queryClient}>{children}</QueryClientProvider>
  );
  const hook = renderHook((props: UseCompClaimCodeInput) => useCompClaimCode(props), { wrapper, initialProps: input });
  return { ...hook, invalidate };
}

/** Lets the request's promise and React Query's notifications settle. */
async function settle() {
  await act(async () => {
    await vi.advanceTimersByTimeAsync(0);
  });
}

async function advance(ms: number) {
  await act(async () => {
    await vi.advanceTimersByTimeAsync(ms);
  });
}

beforeEach(() => {
  vi.useFakeTimers();
  vi.setSystemTime(NOW);
  requestMock.mockReset();
});

afterEach(() => {
  vi.useRealTimers();
});

describe('useCompClaimCode', () => {
  it('makes a code as the sheet opens and shows its link', async () => {
    requestMock.mockResolvedValueOnce(minted(1));
    const { result } = setup();
    expect(result.current.state).toEqual({ kind: 'making' });
    await settle();
    expect(requestMock).toHaveBeenCalledTimes(1);
    expect(requestMock.mock.calls[0]?.[1]).toEqual({ entrantUuid: 'entrant-1' });
    expect(result.current.state).toMatchObject({ kind: 'ready', minutesLeft: 15 });
    expect(result.current.state.kind === 'ready' && result.current.state.link).toContain('&comp=comp-1');
  });

  it('counts the minutes down, runs out at 15, and makes a new code on renew', async () => {
    requestMock.mockResolvedValueOnce(minted(1)).mockResolvedValueOnce(minted(2));
    const { result } = setup();
    await settle();
    // Each tick lands just past its minute and schedules the next one.
    await advance(MINUTE + 100);
    expect(result.current.state).toMatchObject({ kind: 'ready', minutesLeft: 14 });
    for (let minute = 13; minute >= 1; minute -= 1) {
      await advance(MINUTE);
      expect(result.current.state).toMatchObject({ kind: 'ready', minutesLeft: minute });
    }
    await advance(MINUTE);
    expect(result.current.state).toEqual({ kind: 'expired' });

    act(() => result.current.renew());
    await settle();
    expect(requestMock).toHaveBeenCalledTimes(2);
    expect(result.current.state).toMatchObject({ kind: 'ready', minutesLeft: 15 });
    expect(result.current.state.kind === 'ready' && result.current.state.link).toContain(encodeURIComponent(token(2)));
  });

  it('makes no code for an entry that already has an account', async () => {
    const { result } = setup({ ...INPUT, hasAccount: true });
    await settle();
    expect(requestMock).not.toHaveBeenCalled();
    expect(result.current.state).toEqual({ kind: 'linked' });
  });

  it('says linked when the roster catches up with a claim while the code shows', async () => {
    requestMock.mockResolvedValueOnce(minted(1));
    const { result, rerender } = setup();
    await settle();
    rerender({ ...INPUT, hasAccount: true });
    expect(result.current.state).toEqual({ kind: 'linked' });
  });

  it('reads a CONFLICT as linked and refreshes the roster', async () => {
    requestMock.mockRejectedValueOnce(graphqlError('CONFLICT'));
    const { result, invalidate } = setup();
    await settle();
    expect(result.current.state).toEqual({ kind: 'linked' });
    expect(invalidate).toHaveBeenCalledWith({ queryKey: compSetupQueryKey('comp-1') });
  });

  it('says it failed on any other refusal, and renew tries again', async () => {
    requestMock.mockRejectedValueOnce(new Error('Network request failed')).mockResolvedValueOnce(minted(1));
    const { result } = setup();
    await settle();
    expect(result.current.state).toEqual({ kind: 'failed' });
    act(() => result.current.renew());
    await settle();
    expect(result.current.state).toMatchObject({ kind: 'ready', minutesLeft: 15 });
  });

  it('refreshes the roster as the sheet closes', async () => {
    requestMock.mockResolvedValueOnce(minted(1));
    const { unmount, invalidate } = setup();
    await settle();
    invalidate.mockClear();
    unmount();
    expect(invalidate).toHaveBeenCalledWith({ queryKey: compSetupQueryKey('comp-1') });
  });
});
