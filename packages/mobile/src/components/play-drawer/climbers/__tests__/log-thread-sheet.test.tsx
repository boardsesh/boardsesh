// @vitest-environment jsdom
// One log's thread: the log on top, the app's comment sheet under it.
import type { ReactNode } from 'react';
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { Climb } from '@boardsesh/shared-schema';

type PictureProps = { logUuid: string; climberId: string; playOwn?: unknown; style?: object };
const pictures = vi.hoisted(() => ({ last: null as unknown }));
vi.mock('../../../climb-videos/ClimbLogVideos', () => ({
  ClimbLogVideos: (props: PictureProps) => {
    pictures.last = props;
    return <i data-testid="videos" />;
  },
}));
const playing = vi.hoisted(() => ({ asked: [] as boolean[], climb: vi.fn() }));
vi.mock('../../../climb-videos/use-climb-logs', () => ({
  useClimbLogs: (_climb: unknown, enabled: boolean) => {
    playing.asked.push(enabled);
    return { logs: [] };
  },
}));
vi.mock('../../../climb-videos/use-play-climb-logs', () => ({ usePlayClimbLogs: () => playing.climb }));
vi.mock('../use-climber-videos', () => import('../../../../../test/log-videos-stub'));
vi.mock('react-native', async () => (await import('./helpers/native-stubs')).reactNative);
vi.mock('react-i18next', () => import('./helpers/english'));
vi.mock('../../../Text', async () => (await import('./helpers/native-stubs')).text);
vi.mock('../../../Icon', async () => (await import('./helpers/native-stubs')).icon);
vi.mock('../../../Avatar', async () => (await import('./helpers/native-stubs')).avatar);
vi.mock('../../../PressableSurface', async () => (await import('./helpers/native-stubs')).pressable);
vi.mock('../../../../providers/theme-provider', async () => (await import('./helpers/native-stubs')).theme);
vi.mock('../../../../hooks/use-grade-format', async () => (await import('./helpers/native-stubs')).gradeFormat);
vi.mock('../../../../lib/haptics', () => ({ hapticLight: vi.fn() }));
vi.mock('../../../../lib/format-relative-time', () => ({ formatRelativeTime: () => '1 day ago' }));
vi.mock('../../../../lib/analytics', () => ({ track: vi.fn() }));
vi.mock('../../../SheetTopBar', () => ({
  SheetTopBar: ({ title, subtitle }: { title: string; subtitle?: string }) => (
    <header>
      {title}: {subtitle}
    </header>
  ),
}));

type CommentSheetProps = {
  visible: boolean;
  entityId: string | null;
  entityType: string;
  canComment: boolean;
  isOwnLog: boolean;
  presenterGroup?: string;
  parentSheetId?: string;
  header: ReactNode;
  lead: ReactNode;
  emptyText: string;
  onSignIn: () => void;
  onOpenProfile: (userId: string) => void;
  onFullyDismissed: () => void;
};
const comments = vi.hoisted(() => ({ props: null as unknown as CommentSheetProps }));
vi.mock('../../../you/CommentSheet', () => ({
  CommentSheet: (props: CommentSheetProps) => {
    comments.props = props;
    return (
      <section>
        {props.header}
        {props.lead}
        <p>{props.emptyText}</p>
      </section>
    );
  },
}));
const vote = vi.hoisted(() => ({ mutate: vi.fn() }));
vi.mock('../../../../lib/graphql/hooks', () => ({ useVote: () => ({ mutate: vote.mutate, isPending: false }) }));
// The likes are read by the real hook, from this server.
const request = vi.hoisted(() => vi.fn());
vi.mock('../../../../lib/graphql/client', () => ({ getHttpClient: () => ({ request }) }));
vi.mock('../../../../lib/graphql/hooks/use-followed-authors', () => ({ useToggleAuthorFollow: () => ({}) }));
vi.mock('../../../../hooks/use-current-user-id', () => ({
  useStoredUserId: (enabled: boolean) => ({ userId: enabled ? 'me' : undefined, isLoading: false }),
}));

import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { LogThreadSheet } from '../LogThreadSheet';
import type { LogThreadTarget } from '../use-climbers-sheets';
import { serverLog } from './helpers/climb-logs-server';

const climb = { uuid: 'climb-1', name: 'Guessing Games', difficulty: '6b/V4' } as Climb;
const targetFor = (log = serverLog('Mika', { comment: 'Heel hook.', upvotes: 2 })): LogThreadTarget => ({
  log,
  climb,
  boardName: 'kilter',
  angle: 40,
});
let client: QueryClient;
type SheetProps = Partial<Parameters<typeof LogThreadSheet>[0]>;

function renderThread(overrides: SheetProps = {}) {
  const handlers = { onClose: vi.fn(), onOpenProfile: vi.fn(), onSignIn: vi.fn(), leaveClimb: vi.fn() };
  const element = (props: SheetProps) => (
    <QueryClientProvider client={client}>
      <LogThreadSheet target={targetFor()} isAuthenticated {...handlers} {...props} />
    </QueryClientProvider>
  );
  const view = render(element(overrides));
  return { ...view, ...handlers, update: (props: SheetProps) => view.rerender(element({ ...overrides, ...props })) };
}

beforeEach(() => {
  playing.asked = [];
  vote.mutate.mockReset();
  request.mockReset();
  // No answer about the likes unless a test gives one: the tapped row's stand.
  request.mockReturnValue(new Promise(() => {}));
  client = new QueryClient({ defaultOptions: { queries: { retry: false, staleTime: 5 * 60_000 } } });
});
afterEach(() => {
  cleanup();
  client.clear();
});

describe('LogThreadSheet', () => {
  it('shows the log over its replies and names the climb', () => {
    renderThread();
    expect(comments.props).toMatchObject({ visible: true, entityType: 'tick', entityId: 'log-Mika', canComment: true });
    expect(screen.getByText('Comments: 6b/V4 · Guessing Games')).not.toBeNull();
    expect(screen.getByText('Heel hook.')).not.toBeNull();
    expect(screen.getByText('No comments yet. Ask about their beta.')).not.toBeNull();
  });

  it('works for a log with no note: it can still be liked', () => {
    renderThread({ target: targetFor(serverLog('Sofia', { upvotes: 0 })) });
    fireEvent.click(screen.getByRole('button', { name: 'Like, 0 likes' }));
    expect(vote.mutate).toHaveBeenCalledWith(
      expect.objectContaining({ entityType: 'tick', entityId: 'log-Sofia', wantVoted: true }),
      expect.anything(),
    );
    // The replies are on screen already, so there is no button that opens them.
    expect(screen.queryByRole('button', { name: /Open comments/ })).toBeNull();
  });

  it('shows the likes the server has now, not the ones an earlier visit left behind', async () => {
    const summary = { entityType: 'tick', entityId: 'log-Mika', downvotes: 0, voteScore: 0 };
    let answer: (response: unknown) => void = () => {};
    request.mockReturnValue(new Promise((resolve) => (answer = resolve)));
    // Read a minute ago, when the log had one like. The row that was tapped says two.
    client.setQueryData(['bulkVoteSummaries', 'tick', ['log-Mika']], [{ ...summary, upvotes: 1, userVote: 0 }], {
      updatedAt: Date.now() - 60_000,
    });
    renderThread();
    expect(screen.getByRole('button', { name: 'Like, 2 likes' })).not.toBeNull();
    expect(request).toHaveBeenCalledTimes(1);

    await act(async () => answer({ bulkVoteSummaries: [{ ...summary, upvotes: 3, userVote: 1 }] }));
    fireEvent.click(await screen.findByRole('button', { name: 'Remove like, 3 likes' }));
    // A list that did not know about the like would have sent one more.
    expect(vote.mutate).toHaveBeenCalledWith(expect.objectContaining({ wantVoted: false }), expect.anything());
  });

  it("opens the climber's profile once it has closed", () => {
    const { onClose, onOpenProfile } = renderThread();
    fireEvent.click(screen.getByRole('button', { name: /Opens their profile/ }));
    expect(onClose).toHaveBeenCalledOnce();
    expect(onOpenProfile).not.toHaveBeenCalled();
    act(() => comments.props.onFullyDismissed());
    expect(onOpenProfile).toHaveBeenCalledExactlyOnceWith('Mika');
  });

  it('does not open anything when it is closed by hand', () => {
    const { onOpenProfile, onSignIn } = renderThread();
    act(() => comments.props.onFullyDismissed());
    expect(onOpenProfile).not.toHaveBeenCalled();
    expect(onSignIn).not.toHaveBeenCalled();
  });

  it('hands the parent the leaving when it is mounted inside another sheet', () => {
    const { onClose, onOpenProfile } = renderThread({ parentSheetId: 'everyone-sheet' });
    expect(comments.props).toMatchObject({
      parentSheetId: 'everyone-sheet',
      presenterGroup: 'log-thread:everyone-sheet',
    });
    act(() => comments.props.onOpenProfile('Ada'));
    expect(onOpenProfile).toHaveBeenCalledExactlyOnceWith('Ada');
    expect(onClose).not.toHaveBeenCalled();
  });

  it("reads as the climber's own on their own log: no profile link, no call to ask themselves", () => {
    renderThread({ target: targetFor(serverLog('me', { upvotes: 3 })) });
    expect(screen.queryByRole('button', { name: /Opens their profile/ })).toBeNull();
    expect(screen.getByText('No comments yet.')).not.toBeNull();
  });

  it('lets a climber take comments off their own log, and off nobody else’s', () => {
    const { update } = renderThread({ target: targetFor(serverLog('me')) });
    expect(comments.props.isOwnLog).toBe(true);
    update({ target: targetFor(serverLog('Mika')) });
    expect(comments.props.isOwnLog).toBe(false);
    update({ target: targetFor(serverLog('me')), isAuthenticated: false });
    expect(comments.props.isOwnLog).toBe(false);
  });

  describe('the videos on the log', () => {
    const onWall = (log: ReturnType<typeof serverLog>) => ({ ...targetFor(log), boardName: 'spray' });
    const unnamed = (userId: string) => serverLog(userId, { userDisplayName: null });

    it('are offered as those of their climber, and never as the viewer’s own', () => {
      renderThread();
      expect(pictures.last).toMatchObject({ logUuid: 'log-Mika', climberId: 'Mika', playOwn: undefined });
      expect(playing.asked).not.toContain(true);
    });

    it('go on with the climb on the climber’s own log, or with the list that opened the thread', () => {
      renderThread({ target: targetFor(serverLog('me')) });
      expect(pictures.last).toMatchObject({ climberId: 'me', playOwn: playing.climb });
      expect(playing.asked).toContain(true);
      cleanup();
      playing.asked = [];
      const playOwn = vi.fn();
      renderThread({ target: targetFor(serverLog('me')), playOwn });
      expect(pictures.last).toMatchObject({ playOwn });
      expect(playing.asked).not.toContain(true);
    });

    it('stay away from a climber who goes unnamed on a wall, but not from themselves', () => {
      renderThread({ target: onWall(unnamed('Mika')) });
      expect(screen.queryByTestId('videos')).toBeNull();
      cleanup();
      renderThread({ target: onWall(serverLog('Mika')) });
      expect(screen.queryByTestId('videos')).not.toBeNull();
      cleanup();
      renderThread({ target: onWall(unnamed('me')) });
      expect(screen.queryByTestId('videos')).not.toBeNull();
    });
  });

  it('is readable signed out, and both the heart and the composer line lead to sign-in', () => {
    const { onSignIn } = renderThread({ isAuthenticated: false });
    expect(comments.props.canComment).toBe(false);
    fireEvent.click(screen.getByRole('button', { name: 'Like, 2 likes' }));
    act(() => comments.props.onFullyDismissed());
    act(() => comments.props.onSignIn());
    act(() => comments.props.onFullyDismissed());
    expect(onSignIn).toHaveBeenCalledTimes(2);
    expect(vote.mutate).not.toHaveBeenCalled();
  });

  it('keeps the log on screen while it closes, then lets go of it', () => {
    const { update } = renderThread();
    update({ target: null });
    expect(comments.props.visible).toBe(false);
    expect(screen.getByText('Heel hook.')).not.toBeNull();
    act(() => comments.props.onFullyDismissed());
    expect(screen.queryByText('Heel hook.')).toBeNull();
    expect(comments.props.entityId).toBeNull();
  });
});
