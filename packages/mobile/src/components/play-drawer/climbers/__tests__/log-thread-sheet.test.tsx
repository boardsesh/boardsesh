// @vitest-environment jsdom
// One log's thread: the log on top, the app's comment sheet under it.
import type { ReactNode } from 'react';
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { Climb } from '@boardsesh/shared-schema';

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
const summaries = vi.hoisted(() => ({
  data: [] as Array<{ entityId: string; upvotes: number; userVote: number }>,
  calls: [] as Array<{ entityType: string; entityIds: string[]; enabled: boolean }>,
}));
vi.mock('../../../../lib/graphql/hooks/use-social', () => ({
  useBulkVoteSummaries: (entityType: string, entityIds: string[], enabled: boolean) => {
    summaries.calls.push({ entityType, entityIds, enabled });
    return { data: summaries.data };
  },
}));
vi.mock('../../../../hooks/use-current-user-id', () => ({
  useStoredUserId: (enabled: boolean) => ({ userId: enabled ? 'me' : undefined, isLoading: false }),
}));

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
type SheetProps = Partial<Parameters<typeof LogThreadSheet>[0]>;

function renderThread(overrides: SheetProps = {}) {
  const handlers = { onClose: vi.fn(), onOpenProfile: vi.fn(), onSignIn: vi.fn() };
  const element = (props: SheetProps) => (
    <LogThreadSheet target={targetFor()} isAuthenticated {...handlers} {...props} />
  );
  const view = render(element(overrides));
  return { ...view, ...handlers, update: (props: SheetProps) => view.rerender(element({ ...overrides, ...props })) };
}

beforeEach(() => {
  vote.mutate.mockReset();
  summaries.data = [];
  summaries.calls = [];
});
afterEach(cleanup);

describe('LogThreadSheet', () => {
  it('shows the log over its replies and names the climb', () => {
    renderThread();
    expect(comments.props).toMatchObject({ visible: true, entityType: 'tick', entityId: 'log-Mika', canComment: true });
    expect(screen.getByText('Replies: Guessing Games · 6b/V4')).not.toBeNull();
    expect(screen.getByText('Heel hook.')).not.toBeNull();
    expect(screen.getByText('No replies yet. Ask about their beta.')).not.toBeNull();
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

  it('shows the likes the server has now, not the ones the list last read', () => {
    summaries.data = [{ entityId: 'log-Mika', upvotes: 3, userVote: 1 }];
    renderThread();
    fireEvent.click(screen.getByRole('button', { name: 'Remove like, 3 likes' }));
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
    expect(screen.getByText('No replies yet.')).not.toBeNull();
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
