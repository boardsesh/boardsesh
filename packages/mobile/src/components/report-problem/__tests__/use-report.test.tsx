// @vitest-environment jsdom
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { act, renderHook } from '@testing-library/react';
import type { ReactNode } from 'react';
import { beforeEach, describe, expect, it, vi } from 'vitest';

// What the player's own tests (video-trust.test.tsx) can't show, because a video is always hidden and
// always closes the player: a report that hides nothing, and what the page under the sheet gets to know.
const app = vi.hoisted(() => ({
  happened: [] as string[],
  asked: [] as string[],
  told: [] as string[],
  sentry: [] as unknown[],
  blockTrouble: null as string | null,
}));

vi.mock('react-i18next', async () => (await import('../../video-post/__tests__/english')).reactI18next);
vi.mock('../../../hooks/use-tell', () => ({ useTell: () => async (title: string) => void app.told.push(title) }));
vi.mock('../../../lib/auth-store', () => ({ isAuthCredentialGenerationCurrent: () => true }));
vi.mock('../../../lib/error-reporting', () => ({
  reportHandledError: (_error: unknown, about: unknown) => app.sentry.push(about),
}));
vi.mock('../../../lib/user-blocks/blocked-users', () => ({
  block: async (_client: unknown, { id }: { id: string }) => {
    app.happened.push(`block ${id}`);
    return app.blockTrouble;
  },
}));
vi.mock('../../../providers/dialog-provider', () => ({
  useConfirm:
    () =>
    async ({ title }: { title: string }) => {
      app.asked.push(title);
      return false;
    },
}));

import { useReport } from '../use-report';

type Options = Parameters<typeof useReport<'BULLYING'>>[0];
const SAM = { id: 'sam', displayName: 'Sam', avatarUrl: null };
const report = { reason: 'BULLYING', note: 'In every comment.', alsoBlock: false } as const;
const onSent = vi.fn();
const wrapper = ({ children }: { children: ReactNode }) => (
  <QueryClientProvider client={new QueryClient()}>{children}</QueryClientProvider>
);

function open(changes: Partial<Options> = {}) {
  const { result } = renderHook(
    () =>
      useReport<'BULLYING'>({
        generation: 1,
        source: 'climber',
        send: async (reason, note) => app.happened.push(`send ${reason}: ${note}`),
        troubleOf: () => 'failed',
        climber: SAM,
        onSent,
        ...changes,
      }),
    { wrapper },
  );
  act(() => result.current.open());
  return result;
}
const settled = (run: () => void) => act(async () => run());
const failing = async () => {
  throw new Error('offline');
};

beforeEach(() => {
  Object.assign(app, { happened: [], asked: [], told: [], sentry: [], blockTrouble: null });
  onSent.mockClear();
});

describe('a report that hides nothing', () => {
  it('is sent, and says so until they close the sheet', async () => {
    const result = open();
    await settled(() => result.current.send(report));
    expect(app.happened).toEqual(['send BULLYING: In every comment.']);
    expect(result.current).toMatchObject({ isOpen: true, state: { kind: 'sent' } });
    expect(onSent).not.toHaveBeenCalled();
    act(() => result.current.close());
    expect(result.current.isOpen).toBe(false);
    expect(onSent.mock.calls).toEqual([[{ kind: 'sent', wasGone: false, block: 'not-asked' }]]);
  });

  it('can be sent again from the sheet, and Sentry hears where it was from', async () => {
    const result = open({ send: failing });
    await settled(() => result.current.send(report));
    expect(result.current.state).toEqual({ kind: 'writing', trouble: 'failed' });
    expect(app.sentry).toEqual([{ tags: { source: 'climber', op: 'report' } }]);
    expect([app.asked, onSent.mock.calls]).toEqual([[], []]);
  });

  it('tells the page whether they are blocked now, also when the sheet is gone', async () => {
    const result = open();
    await settled(() => {
      result.current.send({ ...report, alsoBlock: true });
      result.current.close();
    });
    expect(onSent.mock.calls).toEqual([[{ kind: 'sent', wasGone: false, block: 'blocked' }]]);
    expect(app.told).toEqual([]);
  });

  it('is there when only the block failed', async () => {
    app.blockTrouble = 'busy';
    const result = open();
    await settled(() => result.current.send({ ...report, alsoBlock: true }));
    act(() => result.current.close());
    expect(onSent.mock.calls).toEqual([[{ kind: 'sent', wasGone: false, block: 'busy' }]]);
  });
});

describe('a report that hides something', () => {
  const steps = {
    hide: () => app.happened.push('hide'),
    show: () => app.happened.push('show'),
    refresh: () => app.happened.push('refresh'),
  };

  it('hides it first and marks its lists as old before the block', async () => {
    const result = open(steps);
    await settled(() => result.current.send({ ...report, alsoBlock: true }));
    expect(app.happened).toEqual(['hide', 'send BULLYING: In every comment.', 'refresh', 'block sam']);
  });

  it('brings it back when it did not arrive, and leaves the lists as they are', async () => {
    const result = open({ ...steps, send: failing });
    await settled(() => result.current.send({ ...report, alsoBlock: true }));
    expect(app.happened).toEqual(['hide', 'show']);
  });

  it('keeps it away when it was gone already', async () => {
    const result = open({ ...steps, send: failing, troubleOf: () => 'gone' });
    await settled(() => result.current.send(report));
    expect(app.happened).toEqual(['hide', 'refresh']);
    expect(result.current.state).toEqual({ kind: 'sent', wasGone: true, block: 'not-asked' });
  });
});

it('blocks nobody when it is not known who it is about', async () => {
  const result = open({ climber: null });
  await settled(() => result.current.send({ ...report, alsoBlock: true }));
  expect(app.happened).toEqual(['send BULLYING: In every comment.']);
  expect(result.current.state).toMatchObject({ kind: 'sent', block: 'not-asked' });
});
