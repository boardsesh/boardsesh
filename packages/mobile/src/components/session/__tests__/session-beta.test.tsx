// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { useEffect, type ReactNode } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { BetaLinksGqlRow, SessionDetailTick, SessionFeedParticipant } from '@boardsesh/shared-schema';

const { phone } = vi.hoisted(() => ({
  phone: {
    breaks: new Map<string, () => void>(),
    opened: [] as { video: { id: string }; list: unknown; source: string }[],
    links: [] as string[],
    linkOpens: true,
    told: [] as string[],
    renewed: [] as unknown[],
  },
}));
vi.mock('react-native', async () => ({
  ...(await import('../../video-post/__tests__/fake-native')).reactNative,
  FlatList: ({ data, renderItem }: { data: { key: string }[]; renderItem: (row: { item: unknown }) => ReactNode }) =>
    data.map((item) => <div key={item.key}>{renderItem({ item })}</div>),
}));
vi.mock('expo-router', () => ({ useFocusEffect: (effect: () => void) => useEffect(effect, [effect]) }));
vi.mock('expo-image', () => ({
  Image: ({ source, onError }: { source: { uri: string }; onError: () => void }) => {
    phone.breaks.set(source.uri, onError);
    return <img alt="" data-testid="picture" data-uri={source.uri} />;
  },
}));
vi.mock('posthog-react-native', () => ({
  PostHogMaskView: ({ children }: { children?: ReactNode }) => <div data-testid="masked">{children}</div>,
}));
vi.mock('react-i18next', async () => (await import('../../video-post/__tests__/english')).reactI18next);
vi.mock('../../../lib/haptics', () => ({ hapticLight: () => {}, hapticSelection: () => {} }));
vi.mock('../../../hooks/use-auth-generation', () => ({ useAuthGeneration: () => 1 }));
vi.mock('../../../hooks/use-grade-format', () => ({
  useGradeFormat: () => ({ formatGrade: (difficulty: string | null) => difficulty && 'V3' }),
}));
vi.mock('../../../providers/theme-provider', () => ({ useTheme: () => ({ systemColors: {}, brandColors: {} }) }));
vi.mock('../../../providers/toast-provider', () => ({
  useToast: () => ({ showToast: (message: string) => phone.told.push(message) }),
}));
vi.mock('../../../lib/graphql/hooks/use-session-page', () => ({
  renewSessionStills: (_client: unknown, ...of: unknown[]) => phone.renewed.push(of),
}));
vi.mock('../../play-drawer/open-beta-link', () => ({
  openBetaLink: async ({ link }: { link: string }) => {
    phone.links.push(link);
    return phone.linkOpens;
  },
}));
vi.mock('../../video-player/open-video', () => ({
  openVideo: (toWatch: (typeof phone.opened)[number]) => phone.opened.push(toWatch),
}));
vi.mock('../../profile/ProfileGradePill', () => import('../../../../test/profile-grade-pill-stub'));
vi.mock('../../Icon', () => ({ Icon: ({ name }: { name: string }) => <i data-testid={`icon-${name}`} /> }));
vi.mock('../../Avatar', () => ({ Avatar: ({ name }: { name?: string | null }) => <i data-testid={`face-${name}`} /> }));
vi.mock(
  '../../PressableSurface',
  async () => (await import('../../video-post/__tests__/fake-native')).controls.PressableSurface,
);
vi.mock('../../Text', async () => (await import('../../video-post/__tests__/fake-native')).controls.Text);
vi.mock('../../TextAction', () => ({
  TextAction: ({ label, accessibilityLabel, onPress }: Record<string, never>) => (
    <button aria-label={accessibilityLabel} onClick={onPress}>
      {label}
    </button>
  ),
}));
vi.mock('../../ShelfHeader', () => ({
  ShelfSection: ({ title, trailing, children }: Record<string, ReactNode>) => (
    <section data-testid="beta">
      <h2>{title}</h2>
      {trailing}
      {children}
    </section>
  ),
}));
vi.mock('../../playlist/GradeGround', () => ({ GradeGround: () => null }));
vi.mock('../SessionCoverBoard', () => ({ SessionCoverBoard: () => <i data-testid="board" /> }));
vi.mock('../CoverGrade', () => ({ CoverGrade: ({ grade }: { grade: string }) => <b>{grade}</b> }));

import { row } from '../../../lib/climb-videos/__tests__/fixture';
import {
  betaOfSession,
  type SessionBetaItem,
  type SessionVideoItem,
} from '../../../lib/climb-videos/session-page-videos';
import { goneVideos } from '../../../lib/climb-videos/gone-videos';
import { videoLikes } from '../../../lib/climb-videos/video-likes';
import { resetNative } from '../../video-post/__tests__/fake-native';
import { SessionBeta } from '../beta/SessionBeta';
import { SessionVideoStill } from '../beta/SessionStill';
import { stillsByTick, useSessionBeta, useSessionVideoActions } from '../beta/use-session-beta';

const REEL = 'https://www.instagram.com/reel/aaa/';
const TIKTOK = 'https://www.tiktok.com/@user/video/12345';
const betaLink = (link: string): BetaLinksGqlRow => ({
  climbUuid: 'climb-1',
  link,
  foreignUsername: 'setter',
  angle: 40,
  thumbnail: null,
  isListed: true,
  createdAt: '2026-06-12T00:00:00.000Z',
  tickUuid: null,
  boardId: null,
});
const tick = (uuid: string, changes: Partial<SessionDetailTick> = {}) =>
  ({
    uuid,
    userId: 'kim',
    climbUuid: `climb-${uuid}`,
    climbName: `Climb ${uuid}`,
    boardType: 'kilter',
    status: 'send',
    attemptCount: 3,
    difficultyName: '6a/V3',
    comment: null,
    betaLinks: [],
    ...changes,
  }) as unknown as SessionDetailTick;
const video = (id: string, changes = {}) =>
  row({ id, logUuid: id, climbName: `Climb ${id}`, posterUrl: `https://videos/${id}?1`, ...changes });
const person = (userId: string, displayName: string): SessionFeedParticipant => ({
  userId,
  displayName,
  avatarUrl: null,
  sends: 1,
  flashes: 0,
  attempts: 0,
});
const CREW = new Map([person('kim', 'Kim'), person('sam', 'Sam')].map((each) => [each.userId, each]));
const openClimb = vi.fn();
const client = new QueryClient();

type Shown = { videos: ReturnType<typeof video>[]; ticks: SessionDetailTick[]; isMultiUser: boolean };
function Beta({ isMultiUser, ...session }: Shown) {
  const items = useSessionBeta(session as never);
  const actions = useSessionVideoActions('session-1', items);
  return (
    <SessionBeta {...actions} items={items} participantById={CREW} isMultiUser={isMultiUser} onOpenClimb={openClimb} />
  );
}
const show = (videos: Shown['videos'], ticks: SessionDetailTick[], isMultiUser = false) =>
  render(
    <QueryClientProvider client={client}>
      <Beta videos={videos} ticks={ticks} isMultiUser={isMultiUser} />
    </QueryClientProvider>,
  );
const labels = () =>
  [...screen.getAllByRole('button'), ...screen.queryAllByRole('link')].map((each) => each.getAttribute('aria-label'));
const press = (name: RegExp, role = 'button') => fireEvent.click(screen.getByRole(role, { name }));
const openedWith = () =>
  phone.opened.map(({ video: { id }, list, source }) => {
    const { videos, from } = list as { videos: { id: string }[]; from: unknown };
    return { id, all: videos.map((each) => each.id), from, source };
  });
const FROM = { from: { kind: 'session', sessionId: 'session-1' }, source: 'session' };

beforeEach(() => {
  Object.assign(phone, { opened: [], links: [], linkOpens: true, told: [], renewed: [] });
  phone.breaks.clear();
  openClimb.mockClear();
});
afterEach(() => {
  cleanup();
  resetNative();
  goneVideos.clear();
  videoLikes.clear();
});

describe('the videos on the page of a session', () => {
  it('are nothing without any', () => {
    show([], [tick('a')]);
    expect(screen.queryByTestId('beta')).toBeNull();
  });

  it('are a shelf that plays all of them, from the one they tap', () => {
    show([video('a'), video('b')], [tick('a'), tick('b')]);
    press(/Play every video/);
    press(/^Play.*Climb b/);
    expect(openedWith()).toEqual([
      { id: 'a', all: ['a', 'b'], ...FROM },
      { id: 'b', all: ['a', 'b'], ...FROM },
    ]);
  });

  it('do not start with one that only its climber can see', () => {
    show([video('b'), video('a', { isMine: true, removedReason: 'REPORTS' })], [tick('a'), tick('b')]);
    press(/Play every video/);
    expect(openedWith()).toEqual([{ id: 'b', all: ['a', 'b'], ...FROM }]);
  });

  it('say which climb they are of, and a tap on those words opens it', () => {
    const ticks = [tick('a'), tick('b')];
    show([video('a'), video('b')], ticks);
    press(/^Open Climb b, V3, Kim/);
    expect(openClimb).toHaveBeenCalledExactlyOnceWith(ticks[1]);
  });

  it('keep the links, which open where they are and never in the player', async () => {
    const ticks = [tick('a'), tick('b', { userId: 'sam', betaLinks: [betaLink(REEL)] })];
    show([video('a')], ticks, true);
    // One video is no "all".
    expect(labels().some((label) => label?.startsWith('Play every'))).toBe(false);
    expect(screen.getByTestId('face-Sam')).toBeTruthy();
    press(/Sam.*Climb b.*Instagram/, 'link');
    press(/^Play/);
    await act(async () => {});
    expect([phone.links, phone.told]).toEqual([[REEL], []]);
    expect(openedWith()).toEqual([{ id: 'a', all: ['a'], ...FROM }]);
  });

  it('say so when a link does not open', async () => {
    phone.linkOpens = false;
    show([], [tick('a', { betaLinks: [betaLink(TIKTOK)] })]);
    press(/TikTok/, 'link');
    await act(async () => {});
    expect(phone.told).toHaveLength(1);
  });

  it("name a link's account where there is only one climber", () => {
    show([], [tick('a', { betaLinks: [betaLink(REEL)] })]);
    expect(screen.getByTestId('beta').textContent).toContain('@setter');
    expect(screen.queryByTestId('face-Kim')).toBeNull();
  });

  it('lose one that is gone at once', () => {
    show([video('a'), video('b')], [tick('a'), tick('b')]);
    act(() => goneVideos.hide(['a']));
    expect(screen.getByTestId('beta').textContent).not.toContain('Climb a');
  });
});

describe('the only video of a session', () => {
  it('shares one wide cover with its climb', () => {
    const only = tick('a', { comment: 'Toe hook at last' });
    show([video('a')], [only, tick('b')]);
    expect(screen.getByTestId('board')).toBeTruthy();
    expect(screen.getByTestId('beta').textContent).toContain('Toe hook at last');
    press(/^Play/);
    expect(openedWith()).toEqual([{ id: 'a', all: ['a'], ...FROM }]);
    press(/^Open Climb a, V3, .*Toe hook at last/);
    expect(openClimb).toHaveBeenCalledExactlyOnceWith(only);
  });

  it('says who climbed it in a crew only', () => {
    show([video('a')], [tick('a')]);
    expect(screen.getByTestId('beta').textContent).not.toContain('Kim');
    cleanup();
    show([video('a')], [tick('a')], true);
    expect(screen.getByTestId('beta').textContent).toContain('Kim');
  });

  it('is on the shelf when the page does not have its log', () => {
    show([video('a')], [tick('b')]);
    expect(screen.queryByTestId('board')).toBeNull();
    expect(labels().some((label) => label?.startsWith('Play'))).toBe(true);
  });
});

it('go to the log they are on, for the row of its climb', () => {
  const item = (key: string, uuid: string | null) => ({ key, tick: uuid && tick(uuid) }) as unknown as SessionBetaItem;
  const byTick = stillsByTick([item('one', 'a'), item('two', 'b'), item('three', 'a'), item('no log here', null)]);
  expect([...byTick].map(([uuid, items]) => [uuid, ...items.map(({ key }) => key)])).toEqual([
    ['a', 'one', 'three'],
    ['b', 'two'],
  ]);
});

describe('the stills', () => {
  const pictures = () => screen.getAllByTestId('picture').map((picture) => picture.getAttribute('data-uri'));

  it('are the large ones where there are, and kept out of replays', () => {
    show([video('a', { largePosterUrl: 'https://videos/a-large' }), video('b')], [tick('a'), tick('b')]);
    expect(pictures()).toEqual(['https://videos/a-large', 'https://videos/b?1']);
    expect(screen.getAllByTestId('masked')).toHaveLength(2);
  });

  it('beside a climb are the small one, and say aloud how many more there are', () => {
    const [item] = betaOfSession(
      [video('a', { largePosterUrl: 'https://videos/a-large' })],
      [tick('a')],
      new Set(),
    ) as SessionVideoItem[];
    const still = (more: number) => (
      <SessionVideoStill isSmall more={more} item={item} onOpen={() => {}} onPosterError={() => {}} style={{}} />
    );
    const { rerender } = render(still(2));
    expect(pictures()).toEqual(['https://videos/a?1']);
    expect(screen.getByText('+2')).toBeTruthy();
    expect(labels().at(-1)).toMatch(/^Play .*, \+2 more videos$/);
    rerender(still(0));
    expect(screen.getByTestId('icon-play.fill')).toBeTruthy();
    expect(labels().at(-1)).not.toContain('more');
  });

  it('ask for new links when one breaks, and whenever they come back to the page', () => {
    show([video('a'), video('b')], [tick('a'), tick('b')]);
    expect(phone.renewed).toEqual([[1, 'session-1']]);
    act(() => phone.breaks.get('https://videos/a?1')?.());
    expect(phone.renewed).toHaveLength(2);
  });
});
