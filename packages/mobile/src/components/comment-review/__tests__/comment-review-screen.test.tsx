// @vitest-environment jsdom
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const app = vi.hoisted(() => ({
  isOffline: false,
  isSameAccount: true,
  told: [] as string[],
  asked: [] as string[],
  answer: true,
  pushed: [] as unknown[],
  opened: [] as unknown[],
  reported: [] as unknown[],
}));
/** The server, by the field that is asked for. */
const server = vi.hoisted(() => ({
  profile: vi.fn(),
  commentReports: vi.fn(),
  resolveCommentReports: vi.fn(),
  climbVideo: vi.fn(),
  setClimbVideoPosting: vi.fn(),
}));

vi.mock('react-native', async () => {
  const { reactNative } = await import('../../video-post/__tests__/fake-native');
  const RefreshControl = ({ onRefresh }: { onRefresh: () => void }) => <button onClick={onRefresh}>pull</button>;
  const Alert = { alert: (...words: (string | undefined)[]) => app.told.push(words.slice(0, 2).join(' ')) };
  return { ...reactNative, RefreshControl, Alert };
});
vi.mock('expo-router', () => ({ router: { push: (href: unknown) => app.pushed.push(href) } }));
vi.mock('posthog-react-native', () => ({
  PostHogMaskView: ({ children }: { children: string }) => <div data-testid="not in a replay">{children}</div>,
}));
vi.mock('@shopify/flash-list', async () => (await import('../../video-player/__tests__/fake-sheets')).sheets.FlashList);
vi.mock('react-i18next', async () => (await import('../../video-post/__tests__/english')).reactI18next);
vi.mock('../../../hooks/use-auth-generation', () => ({ useAuthGeneration: () => 1 }));
vi.mock('../../../hooks/use-offline-query-state', () => ({ useOfflineQueryState: () => ({ isBlocked: false }) }));
vi.mock('../../../lib/auth-store', () => ({
  captureAuthCredentialGeneration: () => 1,
  isAuthCredentialGenerationCurrent: () => app.isSameAccount,
}));
vi.mock('../../../lib/connectivity/use-connectivity', () => ({
  useConnectivity: () => ({ effectiveOffline: app.isOffline }),
}));
vi.mock('../../../lib/error-reporting', () => ({
  reportHandledError: ({ message }: Error, context: unknown) => app.reported.push(message, context),
}));
vi.mock('../../../lib/graphql/client', () => ({
  getHttpClient: () => ({
    request: async (document: string, variables: unknown) => {
      const field = Object.keys(server).find((name) => new RegExp(`\\b${name}\\(`).test(document)) ?? 'profile';
      return { [field]: await server[field as keyof typeof server](variables) };
    },
  }),
}));
vi.mock('../../../lib/haptics', () => ({ hapticLight: () => {} }));
vi.mock('../../../providers/dialog-provider', () => ({
  useConfirm:
    () =>
    async ({ title, message }: { title: string; message: string }) => {
      app.asked.push(title, message);
      return app.answer;
    },
  useChoose:
    () =>
    async ({ title, message }: { title: string; message?: string }) =>
      void app.told.push([title, message].filter(Boolean).join(' ')),
}));
vi.mock('../../../providers/theme-provider', () => ({ useTheme: () => ({ systemColors: {}, brandColors: {} }) }));
vi.mock('../../ActivityIndicator', () => ({ ActivityIndicator: () => <i role="progressbar" /> }));
vi.mock('../../AppMenu', async () => (await import('../../video-player/__tests__/fake-sheets')).sheets.AppMenu);
vi.mock('../../Avatar', () => ({ Avatar: () => null }));
vi.mock('../../Button', async () => (await import('../../video-player/__tests__/fake-sheets')).sheets.Button);
vi.mock('../../EmptyState', async () => (await import('../../video-player/__tests__/fake-sheets')).sheets.EmptyState);
vi.mock('../../Icon', () => ({ Icon: () => null }));
vi.mock('../../OfflineState', () => ({ OfflineState: () => null }));
vi.mock(
  '../../PressableSurface',
  async () => (await import('../../video-post/__tests__/fake-native')).controls.PressableSurface,
);
vi.mock('../../ReadableColumn', () => ({ readableColumnStyle: {} }));
vi.mock('../../SheetTopBar', () => ({ SheetTopBar: ({ subtitle }: { subtitle: string }) => <h2>{subtitle}</h2> }));
vi.mock('../../Text', async () => (await import('../../video-post/__tests__/fake-native')).controls.Text);
vi.mock('../../video-player/open-video', () => ({ openVideo: (toWatch: unknown) => app.opened.push(toWatch) }));
vi.mock('../../you/CommentSheet', () => ({
  CommentSheet: (sheet: {
    visible: boolean;
    entityType: string;
    entityId: string;
    header: string;
    onOpenProfile: (id: string) => void;
    onFullyDismissed: () => void;
    onClose: () => void;
  }) => (
    <>
      <button onClick={sheet.onFullyDismissed}>it is away</button>
      {sheet.visible ? (
        <div role="dialog">
          {sheet.header}
          {`${sheet.entityType} ${sheet.entityId}`}
          <button onClick={() => sheet.onOpenProfile('kim')}>Kim</button>
          <button onClick={sheet.onClose}>close</button>
        </div>
      ) : null}
    </>
  ),
}));

import { commentReport, commentReviewItem } from '../../../dev/fixtures/comment-reviews';
import {
  decideOn,
  onItsWay,
  pageOf,
  refused,
  settled,
  sheet,
  tap,
  text,
} from '../../moderation/__tests__/queue-on-screen';
import { CommentReviewScreen } from '../CommentReviewScreen';

let client = new QueryClient();
const choices = () =>
  within(screen.getByRole('group', { name: 'Decide' }))
    .getAllByRole<HTMLButtonElement>('button')
    .map(({ textContent }) => textContent);

async function open(...items: Parameters<typeof commentReviewItem>[0][]) {
  if (items.length > 0) {
    server.commentReports.mockResolvedValue(pageOf(items.map(commentReviewItem)));
  }
  render(
    <QueryClientProvider client={client}>
      <CommentReviewScreen />
    </QueryClientProvider>,
  );
  await settled();
}

beforeEach(() => {
  vi.resetAllMocks();
  Object.assign(app, {
    isOffline: false,
    isSameAccount: true,
    told: [],
    asked: [],
    answer: true,
    pushed: [],
    opened: [],
    reported: [],
  });
  server.profile.mockResolvedValue({ isAdmin: true });
  server.commentReports.mockResolvedValue(pageOf([commentReviewItem()]));
  server.resolveCommentReports.mockResolvedValue(true);
  server.setClimbVideoPosting.mockResolvedValue(true);
  client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
});
afterEach(cleanup);

describe('who sees the queue', () => {
  it('is only an admin, and nobody else asks the server for it', async () => {
    server.profile.mockResolvedValue({ isAdmin: false });
    await open();
    expect(text()).toBe('Only admins can see this.');
    expect(server.commentReports).not.toHaveBeenCalled();
  });

  it('is asked again when a page fails, for whoever is no admin any more', async () => {
    server.commentReports.mockRejectedValue(new Error('Admin role required'));
    server.profile.mockResolvedValueOnce({ isAdmin: true }).mockResolvedValue({ isAdmin: false });
    await open();
    await settled();
    expect(text()).toBe('Only admins can see this.');
  });

  it('is asked again when a decision fails', async () => {
    server.resolveCommentReports.mockRejectedValue(new Error('Admin role required'));
    server.profile.mockResolvedValueOnce({ isAdmin: true }).mockResolvedValue({ isAdmin: false });
    await open();
    await tap('Keep');
    await settled();
    expect(text()).toBe('Only admins can see this.');
  });

  it('stays an admin when it was only the signal', async () => {
    server.resolveCommentReports.mockRejectedValue(new Error('offline'));
    server.profile.mockResolvedValueOnce({ isAdmin: true }).mockRejectedValue(new Error('offline'));
    await open();
    await tap('Keep');
    expect(text()).toContain('That didn’t save. Try again.');
  });
});

describe('a comment in the queue', () => {
  it('has the words, whose they are, what they are on, and who says what', async () => {
    await open({
      repliesTo: 'Stuck it!',
      waitingReports: 3,
      reports: [
        commentReport({ note: 'Every time.' }),
        commentReport({ id: '2', reason: 'SPAM', reporter: null }),
        commentReport({ id: '3' }),
      ],
    });
    expect(text()).toContain('Morgan3 reports');
    expect(text()).toContain('On a videoReply to: Stuck it!You climb like a fridge.');
    expect(text()).toContain('Hate, threats or bullying · 2Spam · 1Hate, threats or bullyingEvery time.Kim · ');
    expect(text()).toContain('SpamDeleted account');
    expect(text()).not.toContain('In the first');
  });

  it('counts only what waits, and says when more waits than the card has', async () => {
    await open({
      waitingReports: 60,
      reports: [
        commentReport(),
        commentReport({ id: '2', reason: 'A_NEW_ONE' as 'OTHER' }),
        commentReport({ id: '0', reason: 'SPAM', outcome: 'KEEP' }),
      ],
    });
    expect(text()).toContain('Hate, threats or bullying · 1Something else · 1In the first 2 reports');
    expect(text()).not.toContain('Spam · ');
    expect(text()).toMatch(/SpamKim · [^·]+ · Kept/);
  });

  it('has what they read, when it is not what is there now', async () => {
    await open({ reports: [commentReport({ bodyThen: 'You are fat.' }), commentReport({ id: '2' })] });
    expect(text()).toContain('You climb like a fridge.');
    expect(text().match(/Said then: You are fat\./g)).toHaveLength(1);
  });

  it('is never in a session replay: not the words, the notes, nor who reported', async () => {
    await open({ reports: [commentReport({ note: 'Every time.' })] });
    const hidden = screen.getByTestId('not in a replay').textContent;
    expect(['You climb like a fridge.', 'Every time.', 'Kim'].map((words) => hidden?.includes(words))).toEqual([
      true,
      true,
      true,
    ]);
  });

  it('can’t be decided on without a connection', async () => {
    app.isOffline = true;
    await open();
    const buttons = within(screen.getByRole('group', { name: 'Decide' })).getAllByRole<HTMLButtonElement>('button');
    expect(buttons.map(({ disabled }) => disabled)).toEqual([true, true, true]);
  });
});

describe('a comment that is gone', () => {
  const gone = { body: null, commentedAt: null };

  it('has the words everybody read, and only its reports to close', async () => {
    const reports = [commentReport({ bodyThen: 'Fridge.' }), commentReport({ id: '2', bodyThen: 'Fridge.' })];
    await open({ ...gone, reports });
    expect(text()).toContain('Fridge.Not there any more');
    expect(text()).not.toContain('Said then');
    expect(choices()).toEqual(['Close the reports', 'Stop Morgan posting']);
    await tap('Close the reports');
    expect(server.resolveCommentReports).toHaveBeenCalledWith({ commentUuid: 'one', decision: 'KEEP', upTo: '2' });
  });

  it('has the words on each report when they read different ones', async () => {
    const reports = [commentReport({ bodyThen: 'Fridge.' }), commentReport({ id: '2', bodyThen: 'Freezer.' })];
    await open({ ...gone, reports });
    expect(text()).toContain('On a videoNot there any more');
    expect(text()).toContain('Said then: Fridge.');
    expect(text()).toContain('Said then: Freezer.');
  });
});

describe('keep', () => {
  it('answers the reports they saw at once, and the card goes', async () => {
    await open({ reports: [commentReport({ id: '3' }), commentReport({ id: '8' })] });
    await tap('Keep');
    expect(app.asked).toEqual([]);
    expect(server.resolveCommentReports).toHaveBeenCalledWith({ commentUuid: 'one', decision: 'KEEP', upTo: '8' });
    expect(text()).toContain('No comments waiting');
  });

  it('has them look again when new reports came in', async () => {
    server.resolveCommentReports.mockRejectedValueOnce(refused('COMMENT_REPORTS_CHANGED'));
    await open();
    server.commentReports.mockResolvedValue(
      pageOf([commentReviewItem({ reports: [commentReport({ id: '7', note: 'A new one.' })] })]),
    );
    await tap('Keep');
    expect(text()).toContain('A new one.');
    expect(text()).toContain('Something new came in. Look again, then decide.');
    expect(app.reported).toEqual([]);
    await tap('Keep');
    expect(server.resolveCommentReports).toHaveBeenLastCalledWith({ commentUuid: 'one', decision: 'KEEP', upTo: '7' });
    expect(text()).toContain('No comments waiting');
  });

  it('says so when another admin was first, or the account is gone', async () => {
    server.resolveCommentReports.mockRejectedValue(refused('COMMENT_REPORTS_CHANGED'));
    await open();
    server.commentReports.mockResolvedValue(pageOf([]));
    await tap('Keep');
    expect(app.told).toEqual(['These reports aren’t waiting any more. Nothing was saved.']);
    expect(text()).toContain('No comments waiting');
  });

  it('says so when it did not save, and can be tried again', async () => {
    server.resolveCommentReports.mockRejectedValueOnce(refused('INTERNAL_SERVER_ERROR'));
    await open();
    await tap('Keep');
    expect(text()).toContain('That didn’t save. Try again.');
    expect(app.reported).toEqual(['INTERNAL_SERVER_ERROR', { tags: { source: 'comment-report', op: 'review' } }]);
    await tap('Keep');
    expect(text()).toContain('No comments waiting');
  });
});

describe('remove', () => {
  it('asks first, and says what happens to the replies', async () => {
    app.answer = false;
    await open();
    await tap('Remove');
    expect(app.asked).toEqual([
      'Remove this comment?',
      'It goes for everyone, for good. Replies to it stay, and nobody is told.',
    ]);
    expect(server.resolveCommentReports).not.toHaveBeenCalled();
  });

  it('is for the account that was asked', async () => {
    app.isSameAccount = false;
    await open();
    await tap('Remove');
    expect(server.resolveCommentReports).not.toHaveBeenCalled();
  });

  it('settles every report on it, also what came in meanwhile, and the thread is asked for again', async () => {
    await open({ waitingReports: 60 }, { commentUuid: 'two', body: 'Another one.' });
    client.setQueryData(['comments', 'climb_video', 'video'], { comments: [] });
    fireEvent.click(screen.getAllByRole('button', { name: 'Remove' })[0]!);
    await settled();
    expect(server.resolveCommentReports).toHaveBeenCalledWith({ commentUuid: 'one', decision: 'REMOVE', upTo: '1' });
    expect([text().includes('You climb like'), text().includes('Another one.')]).toEqual([false, true]);
    // The rest of its reports went with it, so there is nothing to look at again.
    expect(server.commentReports).toHaveBeenCalledTimes(1);
    expect(client.getQueryState(['comments', 'climb_video', 'video'])?.isInvalidated).toBe(true);
  });
});

describe('what it is on', () => {
  it('opens the player for a video', async () => {
    const video = onItsWay<object>();
    server.climbVideo.mockReturnValue(video.answer);
    await open();
    await tap('On a video');
    expect(server.climbVideo).toHaveBeenCalledWith({ id: 'video' });
    expect(screen.getByRole('progressbar')).toBeDefined();
    await video.arrive({ id: 'video', state: 'READY' });
    // Not in the admin's own watch history.
    expect(app.opened).toMatchObject([{ video: { id: 'video', stage: { kind: 'live' } }, isForWork: true }]);
    expect(screen.queryByRole('progressbar')).toBeNull();
  });

  it('says when they can’t watch it, and when there was no answer', async () => {
    server.climbVideo.mockResolvedValueOnce(null).mockRejectedValueOnce(new Error('offline'));
    await open();
    await tap('On a video');
    await tap('On a video');
    expect(app.told).toEqual([
      'You can’t watch this video It can be hidden, deleted or blocked.',
      "That didn't open Check your signal and try again.",
    ]);
    expect(app.opened).toEqual([]);
  });

  it('drops the video when they tapped something else meanwhile', async () => {
    const video = onItsWay<object>();
    server.climbVideo.mockReturnValue(video.answer);
    await open({}, { commentUuid: 'two', entityType: 'climb', entityId: 'a-climb' });
    await tap('On a video');
    await tap('On a climb');
    expect(screen.queryByRole('progressbar')).toBeNull();
    await video.arrive({ id: 'video', state: 'READY' });
    expect([app.opened, sheet().getByText(/climb a-climb/) !== null]).toEqual([[], true]);
  });

  it.each([
    ['session', 'On a session', { pathname: '/moderation/session/[sessionId]', params: { sessionId: 'it' } }],
    ['gym', 'On a gym', { pathname: '/moderation/gym/[gym]', params: { gym: 'it' } }],
    ['board', 'On a board', { pathname: '/boards', params: { board: 'it', details: '1' } }],
  ] as const)('opens a %s as a page over the queue', async (entityType, label, href) => {
    await open({ entityType, entityId: 'it' });
    await tap(label);
    expect(app.pushed).toEqual([href]);
  });

  it.each([
    ['climb', 'On a climb'],
    ['tick', 'On a log'],
    ['playlist_climb', 'On a playlist'],
    ['proposal', 'On a proposal'],
    ['comment', 'On a comment'],
    ['something_new' as 'climb', 'On something else'],
  ] as const)('opens the comments on a %s', async (entityType, label) => {
    await open({ entityType, entityId: 'it' });
    await tap(label);
    expect(sheet().getByRole('heading').textContent).toBe(label);
    expect(sheet().getByText(new RegExp(`${entityType} it`))).toBeDefined();
    await tap('close', sheet());
    expect(screen.queryByRole('dialog')).toBeNull();
    expect(app.pushed).toEqual([]);
  });

  it('leads from there to a profile, once the comments are away', async () => {
    await open({ entityType: 'tick' });
    await tap('On a log');
    await tap('Kim', sheet());
    expect([app.pushed, screen.queryByRole('dialog')]).toEqual([[], null]);
    await tap('it is away');
    expect(app.pushed).toEqual([{ pathname: '/moderation/climber/[userId]', params: { userId: 'kim' } }]);
  });
});

describe('whoever wrote it', () => {
  it('has a profile over the queue', async () => {
    await open();
    await tap("View Morgan's profile");
    expect(app.pushed).toEqual([{ pathname: '/moderation/climber/[userId]', params: { userId: 'morgan' } }]);
  });

  it('can be stopped from posting, on every card of theirs', async () => {
    await open({}, { commentUuid: 'two' }, { commentUuid: 'three', author: { id: 'kai', displayName: 'Kai' } });
    fireEvent.click(screen.getAllByRole('button', { name: 'Stop Morgan posting' })[0]!);
    await settled();
    expect(server.setClimbVideoPosting).toHaveBeenCalledWith({ userId: 'morgan', allowed: false });
    expect(text().match(/Morgan can’t post videos or comment on them/g)).toHaveLength(2);
    expect(text()).not.toContain('Kai can’t post');
  });
});

describe('while something is being saved', () => {
  const kai = { commentUuid: 'two', author: { id: 'kai', displayName: 'Kai' } };
  /** For each card, whether its choices can be picked: Remove, Keep, and Stop posting. */
  const canPick = () =>
    screen
      .getAllByRole('group', { name: 'Decide' })
      .map((menu) => within(menu).getAllByRole<HTMLButtonElement>('button'))
      .map((buttons) => buttons.map(({ disabled }) => !disabled));

  it('nothing else can be decided on that comment, and all of it on another', async () => {
    const decision = onItsWay<boolean>();
    server.resolveCommentReports.mockReturnValue(decision.answer);
    await open({}, kai);
    await decideOn(0, 'Keep');
    expect(canPick()).toEqual([
      [false, false, false],
      [true, true, true],
    ]);
    await decision.arrive(true);
    expect(canPick()).toEqual([[true, true, true]]);
  });

  it('one climber at a time is stopped, and the other’s comment can be decided on meanwhile', async () => {
    const stop = onItsWay<boolean>();
    server.setClimbVideoPosting.mockReturnValue(stop.answer);
    await open({}, kai);
    await tap('Stop Morgan posting');
    expect(canPick()).toEqual([
      [false, false, false],
      [true, true, false],
    ]);
    expect(screen.getAllByRole('progressbar')).toHaveLength(1);
    await stop.arrive(true);
    expect(canPick()).toEqual([
      [true, true, true],
      [true, true, true],
    ]);
  });
});
