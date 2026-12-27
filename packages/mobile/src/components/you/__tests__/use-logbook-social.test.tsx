// @vitest-environment jsdom
import type { AscentFeedItem } from '@boardsesh/graphql/operations';
import { act, cleanup, render, screen } from '@testing-library/react';
import { useState } from 'react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';

type SheetProps = {
  target: { log: Record<string, unknown>; climb: { difficulty?: string } } | null;
  isAuthenticated: boolean;
  onOpenProfile: (id: string) => void;
  onSignIn: () => void;
  onClose: () => void;
  leaveClimb?: unknown;
  playOwn?: (log: string, videos: unknown) => void;
};
const phone = vi.hoisted(() => ({
  account: 1,
  sheet: null as SheetProps | null,
  held: undefined as unknown,
  opened: vi.fn(),
  pushed: vi.fn(),
  signIn: vi.fn(),
  asked: [] as [string | undefined, boolean][],
}));
vi.mock('../../../hooks/use-auth-generation', () => ({ useAuthGeneration: () => phone.account }));
vi.mock('../../../lib/auth-store', () => ({
  captureAuthCredentialGeneration: () => phone.account,
  isAuthCredentialGenerationCurrent: (generation: number) => generation === phone.account,
  getAuthCredentialGenerationSnapshot: () => phone.account,
  subscribeAuthCredentialGenerationChanges: () => () => {},
}));
vi.mock('../../../hooks/use-privacy-scoped-state', async () => {
  const { useState } = await import('react');
  return {
    usePrivacyCredentialScope: () => `account-${phone.account}`,
    // As the real one: what was set for one account is nothing for the next.
    usePrivacyScopedState: <Kept,>(initial: Kept) => {
      const [held, setHeld] = useState({ account: phone.account, kept: initial });
      const [set] = useState(() => (kept: Kept) => setHeld({ account: phone.account, kept }));
      return [held.account === phone.account ? held.kept : initial, set];
    },
  };
});
vi.mock('../../../lib/graphql/hooks/use-social', () => ({
  usePublicProfile: (userId: string | undefined, enabled: boolean) => {
    phone.asked.push([userId, enabled]);
    return { data: enabled ? { displayName: 'Robin', avatarUrl: 'https://faces/robin.jpg' } : undefined };
  },
}));
vi.mock('../../../lib/routing/open-sign-in', () => ({ openSignIn: phone.signIn }));
vi.mock('../../../lib/routing/scoped-navigation', () => {
  const router = { push: phone.pushed };
  return { useScopedRouter: () => router };
});
vi.mock('../../../lib/tick-to-climb', () => ({
  tickToClimb: ({ layoutId, difficultyName }: AscentFeedItem) =>
    layoutId === null ? null : { uuid: 'c1', difficulty: difficultyName },
}));
vi.mock('../../../providers/auth-provider', () => ({ useAuth: () => ({ isAuthenticated: true }) }));
vi.mock('../../play-drawer/climbers/LogThreadSheet', () => ({
  LogThreadSheet: (props: SheetProps) => {
    phone.sheet = props;
    // It keeps the last log to draw while it slides away, and so does this one.
    const [firstLog] = useState(props.target?.log.uuid);
    phone.held = firstLog;
    return <div data-testid="thread" />;
  },
}));
vi.mock('../../play-drawer/climbers/use-climbers-sheets', () => ({ trackThreadOpened: phone.opened }));

import { logExtras } from '../../../lib/climb-videos/log-extras';
import type { PlayLogbookRow } from '../../climb-videos/use-play-logbook';
import { useLogbookSocial } from '../use-logbook-social';

const ascent = {
  uuid: 'log',
  climbUuid: 'c1',
  boardType: 'kilter',
  layoutId: 1,
  angle: 40,
  status: 'send',
  attemptCount: 2,
  comment: 'Crimpy',
  difficultyName: '6b/V4',
  consensusDifficultyName: '6a/V3',
} as AscentFeedItem;
let openSocial: (ascent: AscentFeedItem) => void = () => {};
function Logbook({ onPlayVideos }: { onPlayVideos?: PlayLogbookRow }) {
  const social = useLogbookSocial('robin', onPlayVideos);
  openSocial = social.openSocial;
  return social.overlay;
}

beforeEach(() => {
  vi.clearAllMocks();
  Object.assign(phone, { account: 1, sheet: null, asked: [] });
  logExtras.clear();
});
afterEach(cleanup);

it('is nothing until a row asks for it, and then the thread of that log', () => {
  const extras = { likeCount: 2, viewerLiked: true, commentCount: 1, videoCount: 0, videos: [], audience: null };
  logExtras.hear(['log'], [{ tickUuid: 'log', ...extras }], logExtras.now());
  render(<Logbook />);
  expect([screen.queryByTestId('thread'), phone.asked]).toEqual([null, [['robin', false]]]);
  act(() => openSocial(ascent));
  expect(phone.sheet?.target?.log).toMatchObject({
    uuid: 'log',
    userId: 'robin',
    userDisplayName: 'Robin',
    comment: 'Crimpy',
    upvotes: 2,
    userVote: 1,
    commentCount: 1,
  });
  // What the crowd says, so the thread can say where this climber graded it otherwise.
  expect(phone.sheet?.target?.climb.difficulty).toBe('6a/V3');
  expect(phone.sheet?.leaveClimb).toBeUndefined();
  expect(phone.opened).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({ uuid: 'log' }), 'logbook');
});

it('closes, and leads to a climber and to signing in', () => {
  render(<Logbook />);
  act(() => openSocial(ascent));
  phone.sheet?.onOpenProfile('kim');
  phone.sheet?.onSignIn();
  expect(phone.pushed).toHaveBeenCalledWith({ pathname: '/users/[userId]', params: { userId: 'kim' } });
  expect(phone.signIn).toHaveBeenCalledWith(expect.anything(), 'root');
  act(() => phone.sheet?.onClose());
  expect(phone.sheet?.target).toBeNull();
});

it('shows the next account on this phone nothing of the log that was open', () => {
  const { rerender } = render(<Logbook />);
  act(() => openSocial(ascent));
  expect(phone.held).toBe('log');
  phone.account = 2;
  rerender(<Logbook />);
  expect([phone.sheet?.target, phone.held]).toEqual([null, undefined]);
});

it('opens nothing for a climb it can not draw', () => {
  render(<Logbook />);
  act(() => openSocial({ ...ascent, layoutId: null }));
  expect([screen.queryByTestId('thread'), phone.opened.mock.calls]).toEqual([null, []]);
});

it('plays the videos of their own log as its row does, and leaves the log of another climber to the sheet', () => {
  const onPlayVideos = vi.fn();
  const { rerender } = render(<Logbook onPlayVideos={onPlayVideos} />);
  act(() => openSocial(ascent));
  const videos = { posted: [] };
  phone.sheet?.playOwn?.('log', videos);
  expect(onPlayVideos).toHaveBeenCalledExactlyOnceWith(ascent, videos);
  rerender(<Logbook />);
  expect(phone.sheet?.playOwn).toBeUndefined();
});
