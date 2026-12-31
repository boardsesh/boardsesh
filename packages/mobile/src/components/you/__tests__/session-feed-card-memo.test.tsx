// @vitest-environment jsdom
// Its videos have a suite of their own: `session-videos.test.tsx`.
vi.mock('../SessionVideos', () => ({ SessionVideos: () => null }));
vi.mock('../../../lib/video-compare/can-compare', () => ({ canCompareVideos: true }));
vi.mock('../../climb-actions/ClimbActionsPressable', () => import('../../../../test/climb-menu-stub'));
vi.mock('../../climb-later/ClimbLaterBookmark', () => import('../../../../test/climb-later-bookmark-stub'));
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { act, fireEvent, render } from '@testing-library/react';
import { createElement, type ReactNode } from 'react';
import type { Climb, SessionFeedItem } from '@boardsesh/shared-schema';
import type { BoardConfig } from '../../../providers/drawer-host-provider';
import { bookmarkProps } from '../../../../test/climb-later-bookmark-stub';
import { climbMenuTestState } from '../../../../test/climb-menu-stub';

// Count how many times SessionFeedCard's body actually runs. The body renders a
// `Card` exactly once, so a counter in the Card mock is a faithful proxy: if
// React.memo bails an identical-props re-render, this must NOT bump.
const renderCounter = vi.hoisted(() => ({ count: 0 }));
const heroMocks = vi.hoisted(() => ({
  getClimbActions: vi.fn((climb: Climb, boardConfig: BoardConfig) => ({ climb, boardConfig })),
  tickToClimb: vi.fn(() => null as unknown),
  mapBetaLink: vi.fn(() => null as unknown),
}));

vi.mock('react-native', () => {
  const passthrough =
    (tag: string) =>
    ({ children }: { children?: ReactNode }) =>
      createElement(tag, null, children);
  return {
    Platform: { OS: 'ios' },
    DynamicColorIOS: (appearances: { light: string }) => appearances.light,
    PlatformColor: (name: string) => name,
    View: passthrough('div'),
    StyleSheet: { create: (styles: Record<string, unknown>) => styles, hairlineWidth: 1 },
  };
});

vi.mock('expo-image', () => ({
  Image: ({ children }: { children?: ReactNode }) => createElement('div', null, children),
}));

vi.mock('react-i18next', () => ({
  useTranslation: () => ({ t: (key: string) => key }),
}));

// SessionFeedCard calls the mobile wrapper (`lib/format-relative-time.ts`),
// which itself imports these from @boardsesh/profile-stats — tickTimeMs only
// gates the empty-string guard, so any finite return keeps it a no-op.
vi.mock('@boardsesh/profile-stats', () => ({
  formatTickRelativeTime: () => '2h ago',
  tickTimeMs: () => 0,
}));

vi.mock('../../../providers/theme-provider', () => ({
  useTheme: () => ({
    systemColors: { secondaryLabel: '#666', tertiaryLabel: '#999', separator: '#ccc', fill: '#eee' },
    brandColors: { primary: '#6D28D9' },
  }),
}));

vi.mock('../../../hooks/use-grade-format', () => ({
  useGradeFormat: () => ({ formatGrade: (grade: string) => grade }),
}));

vi.mock('../../../providers/toast-provider', () => ({
  useToast: () => ({ showToast: vi.fn() }),
}));

vi.mock('../../../providers/drawer-host-provider', () => ({
  useDrawerHost: () => ({ getClimbActions: heroMocks.getClimbActions }),
}));

vi.mock('../../../lib/haptics', () => ({ hapticLight: vi.fn(), hapticMedium: vi.fn() }));

vi.mock('../../../lib/beta-video-url', () => ({ mapBetaLink: heroMocks.mapBetaLink }));
vi.mock('../../../lib/open-external-link', () => ({ openValidatedUrl: vi.fn() }));
// The real `renderBoardToPlaylistConfig`, so the test cannot drift from it
// (a server-resolved renderBoard wins; Woods with none draws a plain tile).
vi.mock('../../../lib/playlists/board-details-for-playlist', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../../../lib/playlists/board-details-for-playlist')>()),
  getBoardConfigForPlaylist: () => null,
}));
vi.mock('../../../lib/tick-to-climb', () => ({ tickToClimb: heroMocks.tickToClimb }));

vi.mock('../../profile/ProfileGradePill', () => import('../../../../test/profile-grade-pill-stub'));
vi.mock('../../Text', () => ({
  Text: ({ children }: { children?: ReactNode }) => createElement('span', null, children),
}));
vi.mock('../../Icon', () => ({ Icon: () => createElement('span', { 'data-icon': 'true' }) }));
vi.mock('../../Card', () => ({
  Card: ({ children }: { children?: ReactNode }) => {
    renderCounter.count += 1;
    return createElement('div', { 'data-card': 'true' }, children);
  },
}));
vi.mock('../../PressableSurface', () => ({
  PressableSurface: ({ children, onLongPress }: { children?: ReactNode; onLongPress?: () => void }) =>
    createElement('div', { 'data-pressable': 'true', onContextMenu: onLongPress }, children),
}));
vi.mock('../../ClimbListThumbnail', () => ({
  ClimbListThumbnail: ({ sizeId }: { sizeId: number }) => createElement('div', { 'data-thumb': String(sizeId) }),
}));
vi.mock('../AvatarGroup', () => ({ AvatarGroup: () => createElement('div', { 'data-avatars': 'true' }) }));
vi.mock('../FeedSocialRow', () => ({
  FeedSocialRow: ({ entityId, onOpenComments }: { entityId: string; onOpenComments: (id: string) => void }) =>
    createElement('div', { 'data-social': 'true', onClick: () => onOpenComments(entityId) }),
}));
vi.mock('../SessionGradeStrip', () => ({ SessionGradeStrip: () => null }));
vi.mock('../profile-chart-colors', () => ({ gradeBadgeColor: () => '#000' }));

import { goneVideos, linkId } from '../../../lib/climb-videos/gone-videos';
import { SessionFeedCard } from '../SessionFeedCard';

function makeSession(overrides: Partial<SessionFeedItem> = {}): SessionFeedItem {
  return {
    sessionId: 's1',
    sessionType: 'party',
    participants: [{ userId: 'u1', displayName: 'Alex', avatarUrl: null }],
    totalSends: 4,
    totalFlashes: 1,
    totalAttempts: 6,
    tickCount: 5,
    gradeDistribution: [],
    boardTypes: ['Kilter'],
    hardestGrade: null,
    hardestSend: null,
    featuredBeta: null,
    socialEntityType: 'session',
    socialEntityId: 'entity-1',
    firstTickAt: '2026-01-01T10:00:00',
    lastTickAt: '2026-01-01T12:00:00',
    durationMinutes: 90,
    goal: null,
    upvotes: 3,
    downvotes: 0,
    voteScore: 3,
    commentCount: 2,
    ...overrides,
  } as SessionFeedItem;
}

// Stable handlers — the home screen passes useCallback-stable ones.
const onOpenComments = vi.fn();
const onPress = vi.fn();
const onOpenClimb = vi.fn();

beforeEach(() => {
  heroMocks.getClimbActions.mockClear();
  climbMenuTestState.commands = [];
  climbMenuTestState.openedRows = null;
});

describe('SessionFeedCard React.memo', () => {
  beforeEach(() => {
    renderCounter.count = 0;
    vi.clearAllMocks();
  });

  it('skips re-render when props (incl. the same voteSummary object) are referentially equal', () => {
    const session = makeSession();
    const voteSummary = { upvotes: 3, userVote: 1 };
    const element = (
      <SessionFeedCard
        session={session}
        voteSummary={voteSummary}
        onOpenComments={onOpenComments}
        onPress={onPress}
        onOpenClimb={onOpenClimb}
      />
    );

    const { rerender } = render(element);
    expect(renderCounter.count).toBe(1);

    // Same element identity → identical props. A working memo skips the body.
    rerender(element);
    expect(renderCounter.count).toBe(1);
  });

  it('bails when a fresh render passes the SAME voteSummary object (identity-preserving map case)', () => {
    const session = makeSession();
    // This is exactly what buildVoteSummaryMap yields for an unchanged entity:
    // a brand-new SessionFeedCard element, but the same voteSummary reference.
    const voteSummary = { upvotes: 3, userVote: 1 };
    const props = { session, onOpenComments, onPress, onOpenClimb };

    const { rerender } = render(<SessionFeedCard {...props} voteSummary={voteSummary} />);
    expect(renderCounter.count).toBe(1);

    rerender(<SessionFeedCard {...props} voteSummary={voteSummary} />);
    expect(renderCounter.count).toBe(1);
  });

  it('re-renders when the voteSummary object changes (a vote landed for this row)', () => {
    const session = makeSession();
    const props = { session, onOpenComments, onPress, onOpenClimb };

    const { rerender } = render(<SessionFeedCard {...props} voteSummary={{ upvotes: 3, userVote: 1 }} />);
    expect(renderCounter.count).toBe(1);

    // A new object (buildVoteSummaryMap mints one only when the vote actually moved).
    rerender(<SessionFeedCard {...props} voteSummary={{ upvotes: 4, userVote: 1 }} />);
    expect(renderCounter.count).toBe(2);
  });
});

it('writes the board as its maker does', () => {
  const hardestSend = { boardType: 'kilter', climbName: 'Jolly Roger', status: 'send', attemptCount: 3 };
  const { container } = render(
    <SessionFeedCard
      session={makeSession({ boardTypes: ['kilter'], hardestSend: hardestSend as SessionFeedItem['hardestSend'] })}
      onOpenComments={onOpenComments}
      onPress={onPress}
      onOpenClimb={onOpenClimb}
    />,
  );
  expect(container.textContent).toContain('Kilter');
  expect(container.textContent).not.toContain('kilter');
});

it('opens the comments with whose day it is', () => {
  const session = makeSession({ socialEntityType: 'tick', ownerUserId: 'u1' });
  const { container } = render(
    <SessionFeedCard session={session} onOpenComments={onOpenComments} onPress={onPress} onOpenClimb={onOpenClimb} />,
  );
  fireEvent.click(container.querySelector('[data-social]')!);
  expect(onOpenComments).toHaveBeenCalledExactlyOnceWith('entity-1', 'tick', 'u1');
});

describe('SessionFeedCard hero board art', () => {
  it('draws the hardest send on the server-resolved renderBoard, not the layout default', () => {
    const hardestSend = {
      boardType: 'woods',
      layoutId: 1,
      frames: 'p1r1',
      renderBoard: { layoutId: 1, sizeId: 1, setIds: [1] },
      status: 'send',
      attemptCount: 1,
    } as unknown as SessionFeedItem['hardestSend'];
    const { container } = render(
      <SessionFeedCard
        session={makeSession({ hardestSend, boardTypes: ['woods'] })}
        onOpenComments={onOpenComments}
        onPress={onPress}
        onOpenClimb={onOpenClimb}
      />,
    );
    // An 8x10 climb (sizeId 1) must not be drawn on the 12x12 (sizeId 2).
    expect(container.querySelector('[data-thumb]')?.getAttribute('data-thumb')).toBe('1');
  });

  it('pins the hero native menu and direct commands to the server-resolved renderBoard', () => {
    const climb = { uuid: 'c1' };
    heroMocks.tickToClimb.mockReturnValue(climb);
    heroMocks.getClimbActions.mockClear();
    const hardestSend = {
      boardType: 'woods',
      layoutId: 1,
      angle: 40,
      frames: 'p1r1',
      renderBoard: { layoutId: 1, sizeId: 1, setIds: [1] },
      status: 'send',
      attemptCount: 1,
    } as unknown as SessionFeedItem['hardestSend'];
    const { container } = render(
      <SessionFeedCard
        session={makeSession({ hardestSend, boardTypes: ['woods'] })}
        onOpenComments={onOpenComments}
        onPress={onPress}
        onOpenClimb={onOpenClimb}
      />,
    );
    expect(heroMocks.getClimbActions).toHaveBeenCalledExactlyOnceWith(
      climb,
      expect.objectContaining({ boardName: 'woods', sizeId: 1, setIds: '1', angle: 40 }),
    );
    const row = container.querySelector('[data-climb-actions-body]')!;
    fireEvent.contextMenu(row);
    expect(climbMenuTestState.openedRows?.map((action) => action.id)).toEqual(['share']);
    expect(climbMenuTestState.commands).toEqual([]);
    fireEvent.doubleClick(row);
    expect(climbMenuTestState.commands).toEqual([
      {
        id: 'share',
        target: {
          climb,
          boardConfig: { boardName: 'woods', layoutId: 1, sizeId: 1, setIds: '1', angle: 40 },
        },
      },
    ]);
    expect(onOpenClimb).not.toHaveBeenCalled();
    heroMocks.tickToClimb.mockReturnValue(null);
  });

  it('draws no board art and opens no actions for a Woods send with no renderBoard', () => {
    heroMocks.tickToClimb.mockReturnValue({ uuid: 'c1' });
    heroMocks.getClimbActions.mockClear();
    const hardestSend = {
      boardType: 'woods',
      layoutId: 1,
      angle: 40,
      frames: 'p1r1',
      renderBoard: null,
      status: 'send',
      attemptCount: 1,
    } as unknown as SessionFeedItem['hardestSend'];
    const { container } = render(
      <SessionFeedCard
        session={makeSession({ hardestSend, boardTypes: ['woods'] })}
        onOpenComments={onOpenComments}
        onPress={onPress}
        onOpenClimb={onOpenClimb}
      />,
    );
    // No size known, so no 12x12 guess: the card still renders, without the art.
    expect(container.querySelector('[data-card]')).not.toBeNull();
    expect(container.querySelector('[data-thumb]')).toBeNull();
    expect(container.querySelector('[data-native-climb-menu]')).toBeNull();
    expect(heroMocks.getClimbActions).not.toHaveBeenCalled();
    heroMocks.tickToClimb.mockReturnValue(null);
  });

  it('shows the board art in place of a crew video that was reported on this phone', () => {
    const reel = { climb_uuid: 'c1', link: 'https://www.instagram.com/reel/aaa/', foreign_username: null };
    heroMocks.mapBetaLink.mockReturnValue(reel);
    const hardestSend = {
      boardType: 'woods',
      layoutId: 1,
      frames: 'p1r1',
      renderBoard: { layoutId: 1, sizeId: 1, setIds: [1] },
      status: 'send',
      attemptCount: 1,
    } as unknown as SessionFeedItem['hardestSend'];
    const featuredBeta = { betaLink: {}, tick: { userId: 'u1' } } as unknown as SessionFeedItem['featuredBeta'];
    const { container } = render(
      <SessionFeedCard
        session={makeSession({ hardestSend, featuredBeta, boardTypes: ['woods'] })}
        onOpenComments={onOpenComments}
        onPress={onPress}
        onOpenClimb={onOpenClimb}
      />,
    );
    const isArt = () => container.querySelector('[data-thumb]') !== null;
    const isVideo = () => container.textContent?.includes('SESSIONFEEDCARD.BETAEYEBROW');
    expect([isArt(), isVideo()]).toEqual([false, true]);
    act(() => goneVideos.hide([linkId(reel)]));
    expect([isArt(), isVideo()]).toEqual([true, false]);
    act(() => goneVideos.show(linkId(reel)));
    expect([isArt(), isVideo()]).toEqual([false, true]);
    heroMocks.mapBetaLink.mockReturnValue(null);
  });
});

describe('SessionFeedCard Climb later', () => {
  const tick = (climbUuid: string, userId: string) => ({
    boardType: 'woods',
    layoutId: 1,
    angle: 35,
    isMirror: true,
    climbUuid,
    climbName: `Climb ${climbUuid}`,
    userId,
    frames: 'p1r1',
    renderBoard: { layoutId: 1, sizeId: 1, setIds: [1] },
    status: 'send',
    attemptCount: 1,
  });
  const card = (overrides: Record<string, unknown>) => (
    <SessionFeedCard
      session={makeSession(overrides as Partial<SessionFeedItem>)}
      onOpenComments={onOpenComments}
      onPress={onPress}
      onOpenClimb={onOpenClimb}
    />
  );

  it('saves the hardest send it shows, and a tap on the bookmark opens nothing', () => {
    vi.clearAllMocks();
    const { container, getByTestId } = render(card({ hardestSend: tick('c1', 'u1') }));
    const bookmark = getByTestId('bookmark');
    expect(bookmarkProps(bookmark)).toEqual({
      target: { boardType: 'woods', climbUuid: 'c1', angle: 35, isMirror: true },
      source: 'feed',
      climberId: 'u1',
      climbName: 'Climb c1',
    });
    expect(container.querySelector('[data-climb-actions-body]')?.contains(bookmark)).toBe(false);
    fireEvent.click(bookmark);
    expect(onOpenClimb).not.toHaveBeenCalled();
    expect(onPress).not.toHaveBeenCalled();
  });

  it('saves the climb of the video while the card shows one, and the hardest send once it is reported', () => {
    const reel = { climb_uuid: 'c2', link: 'https://www.instagram.com/reel/bbb/', foreign_username: null };
    heroMocks.mapBetaLink.mockReturnValue(reel);
    const { getByTestId } = render(
      card({ hardestSend: tick('c1', 'u1'), featuredBeta: { betaLink: {}, tick: tick('c2', 'u2') } }),
    );
    expect(bookmarkProps(getByTestId('bookmark'))).toMatchObject({ target: { climbUuid: 'c2' }, climberId: 'u2' });
    act(() => goneVideos.hide([linkId(reel)]));
    expect(bookmarkProps(getByTestId('bookmark'))).toMatchObject({ target: { climbUuid: 'c1' }, climberId: 'u1' });
    act(() => goneVideos.show(linkId(reel)));
    heroMocks.mapBetaLink.mockReturnValue(null);
  });

  it('has none on a session with nothing sent', () => {
    expect(render(card({ hardestSend: null })).queryByTestId('bookmark')).toBeNull();
  });

  it.each([{ climbName: null }, { climbName: 'Unknown Climb', frames: null }])(
    'has none on a climb nobody has a name for: %o',
    (nameless) => {
      const { container, queryByTestId } = render(card({ hardestSend: { ...tick('c1', 'u1'), ...nameless } }));
      expect(container.querySelector('[data-climb-actions-body]')).not.toBeNull();
      expect(queryByTestId('bookmark')).toBeNull();
    },
  );
});
