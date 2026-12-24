// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import type { ReactNode } from 'react';
import type { Climb } from '@boardsesh/shared-schema';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

// The real card, fold, section and line. Only what they ask the phone and the server for is made up.
const { phone } = vi.hoisted(() => ({
  phone: {
    focused: true,
    posts: [] as unknown[],
    rows: [] as unknown[],
    links: { data: [] as { link: string }[] | undefined, isLoading: false, isError: false },
    /** What they picked is still on its way out of the phone's photos. */
    posting: null as { picking: boolean; takesLong: boolean } | null,
  },
}));
vi.mock('react-native', async () => (await import('../../video-post/__tests__/fake-native')).reactNative);
vi.mock('react-native-reanimated', async () => ({
  ...(await import('../../video-compare/__tests__/fake-reanimated')).reanimated,
  default: { View: (await import('../../video-post/__tests__/fake-native')).Box },
}));
vi.mock('react-native-gesture-handler', async () => ({
  ScrollView: (await import('../../video-post/__tests__/fake-native')).Box,
  FlatList: ({ data, renderItem }: { data: { key: string }[]; renderItem: (row: { item: unknown }) => ReactNode }) =>
    data.map((item) => <div key={item.key}>{renderItem({ item })}</div>),
}));
vi.mock('expo-router', () => ({ useIsFocused: () => phone.focused }));
vi.mock('react-i18next', async () => {
  const { reactI18next } = await import('../../video-post/__tests__/english');
  const session = {
    t: (key: string, values?: { count: number }) => (values ? `${values.count} videos` : key.split('.').at(-1)),
  };
  return {
    useTranslation: (name: string) => (name === 'session' ? session : reactI18next.useTranslation(name)),
  };
});
vi.mock('../../../hooks/use-is-offline', () => ({ useIsOffline: () => false }));
vi.mock('../../../lib/haptics', () => ({ hapticSelection: () => {} }));
vi.mock('../../../lib/graphql/hooks', () => ({
  useBetaLinks: () => ({ ...phone.links, isRefetching: false, refetch: () => {} }),
}));
vi.mock('../../../lib/video-post/use-video-posts', () => ({
  useVideoPosts: () => phone.posts,
  videoPostActions: {},
}));
vi.mock('../../../lib/section-expand-store', () => ({
  getSectionExpandedSync: () => undefined,
  setSectionExpanded: () => {},
  useSectionExpanded: () => ({ expanded: undefined, loaded: true }),
}));
vi.mock('../../../providers/theme-provider', () => ({
  useTheme: () => ({ systemColors: {}, brandColors: { primary: '#123456' } }),
}));
vi.mock('../../climb-videos/HostedVideoCard', () => ({ HostedVideoCard: () => <i>a card</i> }));
vi.mock('../../climb-videos/use-add-video', () => ({ useAddVideo: () => null }));
vi.mock('../../climb-videos/use-hosted-on-climb', () => ({
  useHostedOnClimb: () => ({ rows: phone.rows, canWatch: true, isWaiting: false, isKnown: true, isError: false }),
}));
vi.mock('../BetaVideoCard', () => ({ BETA_CARD_WIDTH: 108, BETA_CARD_HEIGHT: 192 }));
vi.mock('../../video-compare/ReelCard', () => ({ ReelCard: () => <i>a reel</i> }));
vi.mock('../../video-player/open-video', () => ({ openVideo: () => {} }));
vi.mock('../../video-post/video-posting', () => ({ useVideoPosting: () => phone.posting }));
vi.mock('../../video-post/PostingStoppedLine', () => ({ PostingStoppedLine: () => null }));
vi.mock('../../video-post/ReelLinkLine', () => ({ ReelLinkLine: () => null }));
vi.mock('../../Icon', () => ({ Icon: () => null }));
vi.mock(
  '../../PressableSurface',
  async () => (await import('../../video-post/__tests__/fake-native')).controls.PressableSurface,
);
vi.mock('../../Text', async () => (await import('../../video-post/__tests__/fake-native')).controls.Text);
vi.mock('../../TextAction', () => ({
  TextAction: ({ label }: { label: string; children?: ReactNode }) => <button>{label}</button>,
}));

import { myRow, post, UPLOADING } from '../../../lib/climb-videos/__tests__/fixture';
import type { PostStatus } from '../../../lib/video-post/post-queue';
import { native, resetNative } from '../../video-post/__tests__/fake-native';
import { BetaVideosCard } from '../BetaVideosCard';

const board = { boardName: 'kilter', layoutId: 1, sizeId: 10, setIds: '1,2', angle: 40 };
const card = (uuid = 'climb-1') => (
  <BetaVideosCard
    {...board}
    climb={{ uuid, name: 'Floats Your Boat' } as Climb}
    isMirrored={false}
    readyToRender
    mayAskForLine
    onAdd={undefined}
    onOpenClimberProfile={undefined}
  />
);
const header = () => screen.getAllByRole('button')[0];
const unfold = () => fireEvent.click(header());
const mineIs = (status: PostStatus) => {
  phone.posts = [post({ status })];
};
const heard = () => native.said.splice(0);
const reel = (name: string) => ({ link: `https://www.instagram.com/reel/${name}/` });

beforeEach(() => {
  resetNative();
  Object.assign(phone, {
    focused: true,
    posts: [],
    rows: [],
    posting: null,
    links: { data: [reel('aaa'), reel('bbb')], isLoading: false, isError: false },
  });
});
afterEach(cleanup);

describe('Beta Videos while it is folded', () => {
  it.each<[PostStatus, string, string]>([
    [UPLOADING, 'Posting, 43%', 'Posting yours.'],
    [{ kind: 'paused' }, 'Paused', 'Paused. It carries on by itself.'],
    [{ kind: 'almost-live' }, 'Almost live', 'Almost live. You can close Boardsesh.'],
    [{ kind: 'failed', reason: 'expired', canTryAgain: true }, 'Didn’t post', 'Yours didn’t post.'],
  ])('says in a word how theirs is doing, and all of it to a screen reader: %#', (status, short, spoken) => {
    mineIs(status);
    render(card());
    expect(header().textContent).toBe(`title${short}`);
    expect(header().getAttribute('aria-label')).toBe(`title. ${spoken}`);
  });

  it('says how many there are, also out loud', () => {
    render(card());
    expect(header().textContent).toBe('title2 videos');
    expect(header().getAttribute('aria-label')).toBe('title. 2 videos');
  });

  it.each([
    ['ios', 'Getting your video from Photos. A long video can take a minute. One in iCloud downloads first.'],
    ['android', 'Getting your video. A long video can take a minute.'],
  ] as const)('says that the video they just picked is on its way, before anything else: %s', (os, spoken) => {
    native.os = os;
    mineIs(UPLOADING);
    phone.posting = { picking: true, takesLong: true };
    render(card());
    expect(header().textContent).toBe('titleGetting your video');
    expect(header().getAttribute('aria-label')).toBe(`title. ${spoken}`);
  });

  it('says nothing when some did not load, which is not the same as none', () => {
    phone.links.isError = true;
    render(card());
    expect(header().textContent).toBe('title');
    expect(header().getAttribute('aria-label')).toBe('title');
  });
});

describe("what a screen reader hears about the climber's own video", () => {
  const news = ['Almost live. You can close Boardsesh.', 'Yours didn’t post.', 'Posting yours.', 'It’s on the climb.'];
  const goesOn = (rerender: (ui: ReactNode) => void) => {
    const stages: PostStatus[] = [
      { kind: 'almost-live' },
      { kind: 'failed', reason: 'expired', canTryAgain: true },
      UPLOADING,
      { kind: 'live' },
    ];
    for (const status of stages) {
      mineIs(status);
      rerender(card());
    }
  };

  it('is the news, while the videos are folded', () => {
    mineIs(UPLOADING);
    const { rerender } = render(card());
    expect(heard()).toEqual([]);
    goesOn(rerender);
    expect(heard()).toEqual(news);
  });

  it('is the same news once, while they are open', () => {
    mineIs(UPLOADING);
    const { rerender } = render(card());
    unfold();
    expect(screen.getAllByText('a card')).toHaveLength(1);
    goesOn(rerender);
    expect(heard()).toEqual(news);
  });

  it('is nothing for opening and folding them', () => {
    mineIs(UPLOADING);
    render(card());
    unfold();
    unfold();
    expect(heard()).toEqual([]);
  });

  it('is not what was there already, on this climb or on the next one', () => {
    phone.links = { data: undefined, isLoading: true, isError: false };
    const { rerender } = render(card());
    // The server knows one that another phone is sending.
    phone.rows = [myRow({ state: 'PROCESSING' })];
    rerender(card());
    phone.rows = [myRow({ state: 'FAILED', id: 'video-2', climbUuid: 'climb-2' })];
    rerender(card('climb-2'));
    expect(heard()).toEqual([]);
  });
});
