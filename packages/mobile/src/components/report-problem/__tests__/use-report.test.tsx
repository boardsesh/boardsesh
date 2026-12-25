// @vitest-environment jsdom
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { act, renderHook } from '@testing-library/react';
import { GraphQLClient } from 'graphql-request';
import type { ReactNode } from 'react';
import { beforeEach, describe, expect, it, vi } from 'vitest';

// What the player's own tests (video-trust.test.tsx) can't show, because a video is always hidden and
// always closes the player: a report that hides nothing, and what the page under the sheet gets to know.
const app = vi.hoisted(() => ({
  account: 1,
  happened: [] as string[],
  asked: [] as string[],
  told: [] as string[],
  sentry: [] as unknown[],
  errors: [] as unknown[],
  server: null as GraphQLClient | null,
  blockTrouble: null as string | null,
  blockTakes: null as Promise<void> | null,
}));

vi.mock('react-i18next', async () => (await import('../../video-post/__tests__/english')).reactI18next);
vi.mock('../../../hooks/use-tell', () => ({ useTell: () => async (title: string) => void app.told.push(title) }));
vi.mock('../../../lib/auth-store', () => ({
  isAuthCredentialGenerationCurrent: (generation: number) => generation === app.account,
}));
// Not `error-reporting`: what Sentry gets of a report is up to that one, so it is the real one here.
vi.mock('../../../lib/sentry', () => ({
  captureToSentry: (error: unknown, about: unknown) => {
    app.sentry.push(about);
    app.errors.push(error);
  },
}));
vi.mock('../../../lib/graphql/client', () => ({ getHttpClient: () => app.server }));
vi.mock('../../../lib/user-blocks/blocked-users', () => ({
  block: async (_client: unknown, { id }: { id: string }) => {
    app.happened.push(`block ${id}`);
    await app.blockTakes;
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

import { resetObserveRuntimeForTests, setObserveRuntime } from '../../../lib/observe-runtime';
import { reportClimber } from '../../../lib/user-reports/climber-report-requests';
import { useReport } from '../use-report';

type Options = Parameters<typeof useReport<'BULLYING'>>[0];
const SAM = { id: 'sam', displayName: 'Sam', avatarUrl: null };
const report = { reason: 'BULLYING', note: 'In every comment.', alsoBlock: false } as const;
const onSent = vi.fn();
const wrapper = ({ children }: { children: ReactNode }) => (
  <QueryClientProvider client={new QueryClient()}>{children}</QueryClientProvider>
);

function openPage(changes: Partial<Options> = {}) {
  const page = renderHook(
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
  act(() => page.result.current.open());
  return page;
}
const open = (changes?: Partial<Options>) => openPage(changes).result;
const settled = (run: () => void) => act(async () => run());
const failing = async () => {
  throw new Error('offline');
};
/** A report that is on its way until the test lets it end. */
function held() {
  let end = () => {};
  const send = async () => {
    app.happened.push('send');
    await new Promise<void>((resolve) => (end = resolve));
  };
  return { send, end: () => settled(() => end()) };
}

beforeEach(() => {
  Object.assign(app, { account: 1, happened: [], asked: [], told: [], sentry: [], errors: [] });
  Object.assign(app, { blockTrouble: null, blockTakes: null });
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
    expect(app.sentry).toEqual([{ level: 'error', tags: { source: 'climber', op: 'report' } }]);
    expect([app.asked, onSent.mock.calls]).toEqual([[], []]);
  });

  it('tells Sentry and Observe nothing of what they wrote, or about whom', async () => {
    const answer = { errors: [{ message: 'No to sam', extensions: { code: 'INTERNAL_SERVER_ERROR' } }] };
    const headers = { 'content-type': 'application/json' };
    app.server = new GraphQLClient('https://app.test/graphql', {
      fetch: async () => new Response(JSON.stringify(answer), { headers }),
    });
    const seenByObserve = vi.fn();
    setObserveRuntime({ configure: vi.fn(), dispatchEvents: vi.fn(async () => {}), reportError: seenByObserve });
    const result = open({ send: (reason, note) => reportClimber('sam', reason, note) });
    await settled(() => result.current.send(report));
    resetObserveRuntimeForTests();
    const [error] = app.errors as Error[];
    expect(error.message).toBe('GraphQL ReportClimber failed: INTERNAL_SERVER_ERROR');
    expect(seenByObserve).toHaveBeenCalledWith(error);
    expect(JSON.stringify([error, error.stack, app.sentry])).not.toMatch(/sam|BULLYING|comment\./);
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

  it('can be followed by another one, which starts empty', async () => {
    const result = open();
    await settled(() => result.current.send(report));
    act(() => result.current.close());
    act(() => result.current.open());
    expect(result.current).toMatchObject({ isOpen: true, state: { kind: 'writing', trouble: null } });
    await settled(() => result.current.send(report));
    expect([app.happened.length, result.current.state.kind]).toEqual([2, 'sent']);
  });

  it('says nothing any more about one that failed when they come back', async () => {
    const result = open({ send: failing });
    await settled(() => result.current.send(report));
    act(() => result.current.close());
    act(() => result.current.open());
    expect(result.current.state).toEqual({ kind: 'writing', trouble: null });
  });

  it('starts empty after a sheet that went with its account, and that nobody closed', async () => {
    const result = open({ send: failing });
    await settled(() => result.current.send(report));
    act(() => result.current.open());
    expect(result.current.state).toEqual({ kind: 'writing', trouble: null });
  });

  it('is sent once, and is still on its way when they come back to it', async () => {
    const { send, end } = held();
    const result = open({ send });
    await settled(() => {
      result.current.send(report);
      result.current.send(report);
    });
    act(() => result.current.close());
    act(() => result.current.open());
    expect([app.happened, result.current.state]).toEqual([['send'], { kind: 'sending' }]);
    await end();
    expect(result.current.state).toMatchObject({ kind: 'sent' });
    expect(onSent).not.toHaveBeenCalled();
  });

  it.each([
    ['arrived', () => {}],
    [
      'failed',
      () => {
        throw new Error('offline');
      },
    ],
  ])('is not in the sheet of the next account, also when it %s after they sent one', async (_how, result) => {
    const ends: (() => void)[] = [];
    const send = async (_reason: string, note: string | null) => {
      app.happened.push(`send ${note}`);
      await new Promise<void>((resolve) => ends.push(resolve));
      if (note === report.note) {
        result();
      }
    };
    const { result: hook, rerender } = renderHook(
      ({ generation }) =>
        useReport<'BULLYING'>({ generation, source: 'climber', send, troubleOf: () => 'failed', climber: SAM, onSent }),
      { wrapper, initialProps: { generation: 1 } },
    );
    act(() => hook.current.open());
    await settled(() => hook.current.send(report));
    app.account = 2;
    rerender({ generation: 2 });
    act(() => hook.current.open());
    expect(hook.current.state).toEqual({ kind: 'writing', trouble: null });
    await settled(() => hook.current.send({ ...report, note: 'Theirs.' }));
    expect(app.happened).toEqual(['send In every comment.', 'send Theirs.']);
    await settled(() => ends[0]());
    expect(hook.current.state).toEqual({ kind: 'sending' });
    await settled(() => ends[1]());
    expect(hook.current.state).toEqual({ kind: 'sent', wasGone: false, block: 'not-asked' });
    expect([app.asked, app.told, onSent.mock.calls]).toEqual([[], [], []]);
  });

  it('asks about too many at once in other words than about one that failed', async () => {
    const result = open({ send: failing, troubleOf: () => 'busy' });
    await settled(() => {
      result.current.send(report);
      result.current.close();
    });
    expect([app.asked, app.sentry]).toEqual([['That’s a lot of reports at once. Try again later.'], []]);
  });
});

describe('the block that goes with it', () => {
  it('is not made for whoever signed in meanwhile', async () => {
    const { send, end } = held();
    const result = open({ send });
    await settled(() => result.current.send({ ...report, alsoBlock: true }));
    app.account = 2;
    await end();
    expect(app.happened).toEqual(['send']);
    expect(result.current.state).toEqual({ kind: 'sent', wasGone: false, block: 'not-asked' });
  });

  it.each([
    ['tells the one who asked for it, wherever they are now', 1, ['The block didn’t go through.']],
    ['tells nobody else, when the account signed out', 2, []],
  ])('failing after the page is gone %s', async (_who, account, told) => {
    let end = () => {};
    Object.assign(app, { blockTrouble: 'failed', blockTakes: new Promise<void>((resolve) => (end = resolve)) });
    const { result, unmount } = openPage();
    await settled(() => result.current.send({ ...report, alsoBlock: true }));
    expect(app.happened.at(-1)).toBe('block sam');
    app.account = account;
    unmount();
    await settled(() => end());
    expect(app.told).toEqual(told);
  });

  it('can be tried until it works, once at a time, without a second report', async () => {
    app.blockTrouble = 'failed';
    const result = open({ send: failing, troubleOf: () => 'gone' });
    await settled(() => result.current.send({ ...report, alsoBlock: true }));
    await settled(() => {
      result.current.blockAgain();
      result.current.blockAgain();
    });
    expect(app.happened).toEqual(['block sam', 'block sam']);
    expect(result.current.state).toEqual({ kind: 'sent', wasGone: true, block: 'failed' });
    act(() => result.current.blockAgain());
    expect(result.current.state).toEqual({ kind: 'blocking', wasGone: true });
    await settled(() => {});
    app.blockTrouble = null;
    await settled(() => result.current.blockAgain());
    expect(result.current.state).toEqual({ kind: 'sent', wasGone: true, block: 'blocked' });
  });
});

describe('a report that hides something', () => {
  const steps = {
    hide: (reason: string) => app.happened.push(`hide ${reason}`),
    show: (reason: string) => app.happened.push(`show ${reason}`),
    refresh: () => app.happened.push('refresh'),
  };

  it('hides it first and marks its lists as old before the block', async () => {
    const result = open(steps);
    await settled(() => result.current.send({ ...report, alsoBlock: true }));
    expect(app.happened).toEqual(['hide BULLYING', 'send BULLYING: In every comment.', 'refresh', 'block sam']);
  });

  it('brings it back when it did not arrive, and leaves the lists as they are', async () => {
    const result = open({ ...steps, send: failing });
    await settled(() => result.current.send({ ...report, alsoBlock: true }));
    expect(app.happened).toEqual(['hide BULLYING', 'show BULLYING']);
  });

  it('leaves alone what the next account has hidden by then', async () => {
    const { send, end } = held();
    const result = open({ ...steps, send: () => send().then(failing) });
    await settled(() => result.current.send(report));
    app.account = 2;
    await end();
    expect(app.happened).toEqual(['hide BULLYING', 'send']);
  });

  it('keeps it away when it was gone already', async () => {
    const result = open({ ...steps, send: failing, troubleOf: () => 'gone' });
    await settled(() => result.current.send(report));
    expect(app.happened).toEqual(['hide BULLYING', 'refresh']);
    expect(result.current.state).toEqual({ kind: 'sent', wasGone: true, block: 'not-asked' });
  });
});

it('blocks nobody when it is not known who it is about', async () => {
  const result = open({ climber: null });
  await settled(() => result.current.send({ ...report, alsoBlock: true }));
  expect(app.happened).toEqual(['send BULLYING: In every comment.']);
  expect(result.current.state).toMatchObject({ kind: 'sent', block: 'not-asked' });
});
