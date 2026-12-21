// @vitest-environment jsdom
import { describe, expect, it, vi, beforeEach } from 'vitest';
import { act, renderHook } from '@testing-library/react';
import type { ReactNode } from 'react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';

const runMock = vi.hoisted(() => vi.fn());
vi.mock('../comp-console-model', () => ({ runCompControl: runMock }));
vi.mock('../../graphql/client', () => ({ getHttpClient: () => ({ request: vi.fn() }) }));
vi.mock('../../haptics', () => ({ hapticSelection: vi.fn() }));
vi.mock('react-i18next', () => ({ useTranslation: () => ({ t: (key: string) => key }) }));

import { useCompControl } from '../use-comp-control';

const CATEGORY = { categoryUuid: 'open', revision: 4 };

function renderControl() {
  const queryClient = new QueryClient();
  const wrapper = ({ children }: { children: ReactNode }) => (
    <QueryClientProvider client={queryClient}>{children}</QueryClientProvider>
  );
  return renderHook(() => useCompControl('comp-1', vi.fn()), { wrapper });
}

beforeEach(() => {
  runMock.mockReset();
});

describe('useCompControl', () => {
  it('keeps the conflict line until a move goes through, and makes a repeat a new line', async () => {
    const { result } = renderControl();
    runMock.mockResolvedValue('conflict');
    await act(() => result.current.run('advanceCompRung', CATEGORY));
    const first = result.current.notice;
    expect(first).toMatchObject({ kind: 'conflict' });

    // A second conflict is a new line, so the screen reader reads it again.
    await act(() => result.current.run('advanceCompRung', CATEGORY));
    expect(result.current.notice).toMatchObject({ kind: 'conflict' });
    expect(result.current.notice?.id).not.toBe(first?.id);

    runMock.mockResolvedValue('applied');
    await act(() => result.current.run('advanceCompRung', CATEGORY));
    expect(result.current.notice).toBeNull();
  });

  it('keeps the line while the next move is in flight, and Dismiss clears it', async () => {
    const { result } = renderControl();
    runMock.mockResolvedValue('conflict');
    await act(() => result.current.run('pauseCompCategory', CATEGORY));

    let finish: (outcome: string) => void = () => {};
    runMock.mockReturnValue(new Promise((resolve) => (finish = resolve)));
    let pending: Promise<void> = Promise.resolve();
    act(() => {
      pending = result.current.run('pauseCompCategory', CATEGORY);
    });
    expect(result.current.pending).toEqual({ move: 'pauseCompCategory', categoryUuid: 'open' });
    expect(result.current.notice).toMatchObject({ kind: 'conflict' });
    await act(async () => {
      finish('conflict');
      await pending;
    });

    act(() => result.current.clearNotice());
    expect(result.current.notice).toBeNull();
  });

  it('turns a failed move into its reason', async () => {
    const { result } = renderControl();
    runMock.mockRejectedValue(new Error('boom'));
    await act(() => result.current.run('endCompCategory', CATEGORY));
    expect(result.current.notice).toMatchObject({ kind: 'error' });
  });
});
