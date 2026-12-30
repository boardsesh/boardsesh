// @vitest-environment jsdom
import type { ReactNode } from 'react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

type Action = { label?: string; disabled?: boolean; loading?: boolean; onPress: () => void };
const app = vi.hoisted(() => ({
  isOffline: false,
  isSignedIn: true,
  viewerId: 'me',
  isSure: true,
  asked: [] as string[],
  toasts: [] as string[],
  reported: [] as unknown[],
  went: [] as string[],
  bar: {} as { leading?: Action; trailing?: Action },
  /** The page doesn't let go of itself. */
  isHeld: false,
  onHeld: (_event: { repeat: () => void }): unknown => undefined,
}));
const server = vi.hoisted(() => ({ GymPageNotice: vi.fn(), PostGymNotice: vi.fn(), RemoveGymNotice: vi.fn() }));

/** What the stack does with a way out: asks the page first when it holds on. */
function goAway(how: string) {
  const go = () => void app.went.push(how);
  if (app.isHeld) {
    app.onHeld({ repeat: go });
  } else {
    go();
  }
}

vi.mock('react-native', async () => (await import('../../video-post/__tests__/fake-native')).reactNative);
vi.mock('expo-router', () => {
  const router = { canGoBack: () => true, back: () => goAway('back'), replace: () => goAway('home') };
  return {
    Stack: { Screen: ({ options }: { options: { title: string } }) => <h1>{options.title}</h1> },
    useRouter: () => router,
    usePreventRemove: (isHeld: boolean, onHeld: typeof app.onHeld) => {
      Object.assign(app, { isHeld, onHeld });
      return () => {
        app.isHeld = false;
      };
    },
  };
});
vi.mock('react-i18next', async () => (await import('../../video-post/__tests__/english')).reactI18next);
vi.mock('../../../hooks/use-header-actions', () => ({
  useHeaderActions: (bar: typeof app.bar) => {
    app.bar = bar;
  },
}));
vi.mock('../../../hooks/use-stack-screen-options', () => ({ useStackScreenOptions: () => ({}) }));
vi.mock('../../../hooks/use-is-offline', () => ({ useIsOffline: () => app.isOffline }));
vi.mock('../../../hooks/use-auth-generation', () => ({ useAuthGeneration: () => 1 }));
vi.mock('../../../hooks/use-viewer-user-id', () => ({ useViewerUserId: () => (app.isSignedIn ? app.viewerId : null) }));
vi.mock('../../../hooks/use-offline-query-state', () => ({
  useOfflineQueryState: ({ status }: { status: string }) => ({ isBlocked: status === 'error', reason: 'error' }),
}));
vi.mock('../../../lib/auth-store', () => ({
  captureAuthCredentialGeneration: () => 1,
  isAuthCredentialGenerationCurrent: () => true,
}));
vi.mock('../../../lib/error-reporting', () => ({
  reportHandledError: (_error: Error, context: unknown) => app.reported.push(context),
}));
vi.mock('../../../lib/graphql/client', () => ({
  getHttpClient: () => ({
    request: async (document: string, variables: unknown) => {
      const operation = /(?:query|mutation) (\w+)/.exec(document)?.[1] as keyof typeof server;
      return server[operation](variables);
    },
  }),
}));
vi.mock('../../../lib/user-reports/report-climber', () => ({ climberReportTrouble: () => 'failed' }));
vi.mock('../../../lib/user-blocks/blocked-users', () => ({ block: vi.fn() }));
vi.mock('../../../hooks/use-tell', () => ({ useTell: () => vi.fn() }));
vi.mock('../../../providers/auth-provider', () => ({
  useAuth: () => ({ isAuthenticated: app.isSignedIn, isLoading: false }),
}));
vi.mock('../../../providers/dialog-provider', () => ({
  useConfirm:
    () =>
    async ({ title }: { title: string }) => {
      app.asked.push(title);
      return app.isSure;
    },
}));
vi.mock('../../../providers/theme-provider', () => ({ useTheme: () => ({ systemColors: {} }) }));
vi.mock('../../../providers/toast-provider', () => ({
  useToast: () => ({ showToast: (words: string) => app.toasts.push(words) }),
}));
vi.mock('../../ActivityIndicator', () => ({ ActivityIndicator: () => <i role="progressbar" /> }));
vi.mock('../../AppMenu', async () => (await import('../../video-player/__tests__/fake-sheets')).sheets.AppMenu);
vi.mock('../../Card', () => ({ Card: ({ children }: { children: ReactNode }) => <article>{children}</article> }));
vi.mock('../../EmptyState', () => ({
  EmptyState: ({ title, body }: { title: string; body: string }) => <p>{`${title}. ${body}`}</p>,
}));
vi.mock('../../InlineSheetError', () => ({
  InlineSheetError: ({ message, visible }: { message: string | null; visible: boolean }) =>
    visible ? <p role="alert">{message}</p> : null,
}));
vi.mock('../../OfflineState', () => ({
  OfflineState: ({ reason, onRetry }: { reason: string; onRetry: () => void }) => (
    <button onClick={onRetry}>{`placard: ${reason}`}</button>
  ),
}));
vi.mock('../../Text', async () => (await import('../../video-post/__tests__/fake-native')).controls.Text);
vi.mock('../../comp-setup/CompFormParts', () => ({
  CompFormScroll: ({ children }: { children: ReactNode }) => <main>{children}</main>,
  CompTextField: (field: {
    label: string;
    value: string;
    editable: boolean;
    counter: { used: number; max: number; over: boolean };
    onChangeText: (text: string) => void;
  }) => (
    <>
      <textarea
        aria-label={field.label}
        value={field.value}
        disabled={!field.editable}
        onChange={({ target }) => field.onChangeText(target.value)}
      />
      <output>{`${field.counter.used}/${field.counter.max}${field.counter.over ? ' over' : ''}`}</output>
    </>
  ),
}));

import { buildStoryRegistry } from '../../../dev/stories/registry-core';
import { onItsWay, refused, settled, tap, text } from '../../moderation/__tests__/queue-on-screen';
import composerStories from '../GymNoticeComposer.stories';
import { GymNoticeComposerScreen } from '../GymNoticeComposerScreen';

const HOME_KEY = ['gymNotice', 'cellar', 'me'];
const UP = {
  uuid: 'old',
  gymUuid: 'cellar',
  body: 'The left side is still drying.',
  createdAt: new Date().toISOString(),
  expiresAt: new Date().toISOString(),
  postedByStaff: true,
  viewerCanRemove: true,
};
const page = (canPost: boolean, gymNotice: typeof UP | null = null) => ({
  gymNotice,
  gym: { uuid: 'cellar', name: 'Rock Cellar', viewerCanPostGymNotice: canPost },
});

let client = new QueryClient();
const composer = () => (
  <QueryClientProvider client={client}>
    <GymNoticeComposerScreen gymUuid="cellar" />
  </QueryClientProvider>
);
async function open() {
  const drawn = render(composer());
  await settled();
  return drawn;
}
const field = () => screen.getByRole<HTMLTextAreaElement>('textbox', { name: 'Your notice' });
const write = (words: string) => fireEvent.change(field(), { target: { value: words } });
async function press(side: 'leading' | 'trailing') {
  act(() => app.bar[side]?.onPress());
  await settled();
}
const alert = () => screen.queryByRole('alert')?.textContent;

beforeEach(() => {
  vi.resetAllMocks();
  Object.assign(app, {
    isOffline: false,
    isSignedIn: true,
    viewerId: 'me',
    isSure: true,
    asked: [],
    toasts: [],
    reported: [],
    went: [],
    bar: {},
    isHeld: false,
  });
  server.GymPageNotice.mockResolvedValue(page(true));
  server.PostGymNotice.mockResolvedValue({ postGymNotice: { ...UP, uuid: 'new' } });
  server.RemoveGymNotice.mockResolvedValue({ removeGymNotice: true });
  client = new QueryClient({ defaultOptions: { queries: { retryDelay: 0 } } });
});
afterEach(cleanup);

describe('who can write', () => {
  it('is whoever the server says, and nobody else gets the page', async () => {
    server.GymPageNotice.mockResolvedValue(page(false));
    await open();
    expect(text()).toContain('You can’t post a notice here');
    expect(screen.queryByRole('textbox')).toBeNull();
    expect(app.bar.trailing).toBeUndefined();
  });

  it('is nobody without an account, and the server isn’t asked', async () => {
    app.isSignedIn = false;
    await open();
    expect(text()).toContain('You can’t post a notice here');
    expect(server.GymPageNotice).not.toHaveBeenCalled();
  });

  it('can try again when the page didn’t load', async () => {
    server.GymPageNotice.mockRejectedValue(new Error('no'));
    await open();
    await settled();
    server.GymPageNotice.mockResolvedValue(page(true));
    await tap('placard: error');
    expect(field()).toBeDefined();
  });

  it('keeps what they wrote when they can’t post any more meanwhile', async () => {
    await open();
    write('New set on Friday.');
    server.GymPageNotice.mockResolvedValue(page(false));
    await act(() => client.invalidateQueries({ queryKey: ['gymNotice'] }));
    await settled();
    expect(field().value).toBe('New set on Friday.');
  });

  it('starts empty for another account', async () => {
    const { rerender } = await open();
    write('New set on Friday.');
    app.viewerId = 'someone-else';
    rerender(composer());
    await settled();
    expect(field().value).toBe('');
  });
});

describe('writing', () => {
  it('tells the rules', async () => {
    await open();
    for (const rule of ['A gym has one notice', 'after 14 days', '3 a day', 'No links or email addresses']) {
      expect(text()).toContain(rule);
    }
  });

  it('counts what the server counts, and holds Post back outside 1 to 280', async () => {
    await open();
    const count = () => [screen.getByRole('status').textContent, app.bar.trailing?.disabled];
    expect(count()).toEqual(['0/280', true]);
    write('   \n ');
    expect(count()).toEqual(['0/280', true]);
    write('\u{1F9D7}');
    expect(count()).toEqual(['2/280', false]);
    write(`${'a'.repeat(139)}\n\n\n\n${'b'.repeat(139)}  `);
    expect(count()).toEqual(['280/280', false]);
    write('a'.repeat(281));
    expect(count()).toEqual(['281/280 over', true]);
    await press('trailing');
    expect(server.PostGymNotice).not.toHaveBeenCalled();
  });

  it('can’t post without a connection, and says so', async () => {
    app.isOffline = true;
    await open();
    write('New set on Friday.');
    expect([alert(), app.bar.trailing?.disabled]).toEqual(['You’re offline. Post it when you have signal.', true]);
  });
});

describe('Post', () => {
  it('puts it up, has Home and the gym page ask again, and goes back without asking', async () => {
    await open();
    client.setQueryData(HOME_KEY, { notice: null });
    write('  New set on Friday. ');
    await press('trailing');
    expect(server.PostGymNotice).toHaveBeenCalledWith({ gymUuid: 'cellar', body: 'New set on Friday.' });
    expect(client.getQueryState(HOME_KEY)?.isInvalidated).toBe(true);
    expect([app.toasts, app.went, app.asked]).toEqual([['Your notice is up.'], ['back'], []]);
  });

  it('sends it once, and nobody leaves meanwhile', async () => {
    const post = onItsWay<object>();
    server.PostGymNotice.mockReturnValue(post.answer);
    await open();
    write('New set on Friday.');
    act(() => {
      app.bar.trailing?.onPress();
      app.bar.trailing?.onPress();
    });
    await settled();
    expect(server.PostGymNotice).toHaveBeenCalledTimes(1);
    expect([app.bar.trailing?.loading, app.bar.leading?.disabled, field().disabled]).toEqual([true, true, true]);
    act(() => goAway('swipe'));
    expect([app.went, app.asked]).toEqual([[], []]);
    await post.arrive({ postGymNotice: UP });
    expect(app.went).toEqual(['back']);
  });

  it.each([
    ['COMMENT_WORDS_REFUSED', 'This can’t be posted. Change the words and try again.'],
    ['GYM_NOTICE_LINK', 'Take out the link or email address, then post it again.'],
    ['GYM_NOTICE_LIMIT', 'Your gym posted 3 notices in the last day. Try again tomorrow.'],
    ['GYM_HAS_NO_STAFF', 'Only a gym that its own staff run on Boardsesh can post a notice.'],
    ['FORBIDDEN', 'Only the gym’s own staff can post its notice.'],
    ['FEATURE_DISABLED', 'Notices are switched off right now. Try again later.'],
  ])('says what %s is about, keeps the words, and is no error of ours', async (code, words) => {
    server.PostGymNotice.mockRejectedValue(refused(code));
    await open();
    write('New set on Friday.');
    await press('trailing');
    expect([alert(), field().value, app.went]).toEqual([words, 'New set on Friday.', []]);
    expect(app.reported).toEqual([]);
    write('New set on Saturday.');
    expect(alert()).toBeUndefined();
  });

  it.each(['NOT_FOUND', 'UNAUTHENTICATED', 'BAD_USER_INPUT', 'GRAPHQL_VALIDATION_FAILED'])(
    'says it is not up on a no without a line of its own (%s)',
    async (code) => {
      server.PostGymNotice.mockRejectedValue(refused(code));
      await open();
      write('New set on Friday.');
      await press('trailing');
      expect([alert(), field().value]).toEqual([
        'That didn’t go up. Go back to your gym’s page and try again.',
        'New set on Friday.',
      ]);
    },
  );

  it.each(['INTERNAL_SERVER_ERROR', 'SERVICE_UNAVAILABLE'])('does not know either on %s', async (code) => {
    server.PostGymNotice.mockRejectedValue(refused(code));
    await open();
    write('New set on Friday.');
    await press('trailing');
    expect(alert()).toContain('We couldn’t tell if that went up.');
  });

  it('still says nobody knows when the signal went while it was on its way', async () => {
    let lose: (error: Error) => void = () => {};
    server.PostGymNotice.mockReturnValue(
      new Promise((_resolve, reject) => {
        lose = reject;
      }),
    );
    const { rerender } = await open();
    write('New set on Friday.');
    await press('trailing');
    app.isOffline = true;
    rerender(composer());
    expect(alert()).toBeUndefined();
    await act(async () => lose(new Error('Network request failed')));
    await settled();
    expect(alert()).toContain('We couldn’t tell if that went up.');
    expect(app.bar.trailing?.disabled).toBe(true);
    write('New set on Saturday.');
    expect(alert()).toBe('You’re offline. Post it when you have signal.');
  });

  it('says when nobody knows whether it went up, and asks what is up now', async () => {
    server.PostGymNotice.mockRejectedValue(new Error('timeout'));
    await open();
    write('New set on Friday.');
    server.GymPageNotice.mockResolvedValue(page(true, { ...UP, body: 'New set on Friday.' }));
    await press('trailing');
    expect(alert()).toContain('We couldn’t tell if that went up.');
    expect(screen.getByTestId('gym-notice-body').textContent).toBe('New set on Friday.');
    expect(app.reported).toEqual([{ tags: { source: 'gym-notice', op: 'post' } }]);
  });
});

describe('the notice that is up', () => {
  it('can be removed from here, once they are sure', async () => {
    server.GymPageNotice.mockResolvedValue(page(true, UP));
    app.isSure = false;
    await open();
    expect(text()).toContain('Up now');
    await tap('Remove notice');
    expect([app.asked, server.RemoveGymNotice.mock.calls]).toEqual([['Remove this notice?'], []]);
    app.isSure = true;
    server.GymPageNotice.mockResolvedValue(page(true));
    await tap('Remove notice');
    expect(server.RemoveGymNotice).toHaveBeenCalledWith({ gymUuid: 'cellar' });
    expect(screen.queryByTestId('gym-notice-body')).toBeNull();
  });
});

describe('leaving', () => {
  it('goes at once while nothing is written', async () => {
    await open();
    await press('leading');
    expect([app.went, app.asked]).toEqual([['back'], []]);
  });

  it('asks first when something is, also on a swipe back', async () => {
    app.isSure = false;
    await open();
    write('New set on Friday.');
    await press('leading');
    expect([app.went, app.asked]).toEqual([[], ['Discard changes?']]);
    app.isSure = true;
    act(() => goAway('swipe'));
    await settled();
    expect(app.went).toEqual(['swipe']);
  });
});

describe('the stories', () => {
  const registry = buildStoryRegistry([{ path: 'gym-notice/GymNoticeComposer.stories.tsx', module: composerStories }]);
  it.each(registry.map(({ id, story }) => [id, story] as const))('%s draws', (_id, story) => {
    render(<>{story.render({ onReady: () => {}, onError: () => {} })}</>);
    expect(field()).toBeDefined();
  });
});
