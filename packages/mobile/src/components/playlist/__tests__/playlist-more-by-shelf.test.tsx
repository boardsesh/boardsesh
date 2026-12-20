// @vitest-environment jsdom
//
// The foot of someone else's playlist. A climber's playlist lists their other
// public playlists; a Boardsesh-made list lists one list of each other kind for
// the climber's board (one New benchmarks list, not one per angle), then the
// smart lists Boardsesh picks for a signed-in climber.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, render } from '@testing-library/react';
import { createElement } from 'react';

type CardProps = { name: string; mutedDetail?: string | null };
type ShelfItem = unknown;

const state = vi.hoisted(() => ({
  communityInput: null as unknown,
  boardseshLists: [] as unknown[],
  smartCounts: [] as { type: string; count: number }[],
  isAuthenticated: true,
  userPlaylists: [] as { uuid: string; name: string; boardType: string }[],
  userPublicCalls: [] as (string | undefined)[],
}));

vi.mock('react-i18next', () => ({
  useTranslation: () => ({
    t: (key: string, options?: { name?: string }) => (options?.name ? `${key}:${options.name}` : key),
  }),
}));
vi.mock('expo-router', () => ({ router: { push: () => {} } }));
vi.mock('@boardsesh/playlists-react', () => ({
  useCommunityPlaylists: ({ input }: { input: unknown }) => {
    state.communityInput = input;
    return { playlists: state.boardseshLists };
  },
  useSmartPlaylistCounts: () => ({ data: state.smartCounts }),
}));
vi.mock('../../../hooks/use-playlist-grade-band', () => ({ usePlaylistGradeBand: () => () => null }));
vi.mock('../../../lib/graphql/use-active-board', () => ({
  useActiveBoard: () => ({ data: { boardType: 'kilter', layoutId: 1, sizeId: 10, angle: 45 } }),
}));
vi.mock('../../../lib/graphql/use-auth-token', () => ({ useAuthToken: () => ({ data: 'token', isLoading: false }) }));
vi.mock('../../../providers/auth-provider', () => ({ useAuth: () => ({ isAuthenticated: state.isAuthenticated }) }));
vi.mock('../../../lib/playlists/use-user-public-playlists', () => ({
  useUserPublicPlaylists: (userId: string | undefined) => {
    state.userPublicCalls.push(userId);
    return {
      query: { hasNextPage: false, isFetchingNextPage: false, fetchNextPage: () => {} },
      playlists: state.userPlaylists,
    };
  },
}));
vi.mock('../DiscoverPlaylistCard', () => ({
  DiscoverPlaylistCard: ({ name, mutedDetail }: CardProps) =>
    createElement('div', { 'data-card': name, 'data-detail': mutedDetail ?? '' }),
  DiscoverSmartPlaylistCard: ({ name, mutedDetail }: CardProps) =>
    createElement('div', { 'data-smart': name, 'data-detail': mutedDetail ?? '' }),
}));
vi.mock('../PlaylistShelf', () => ({
  PlaylistShelf: ({
    title,
    items,
    renderItem,
  }: {
    title: string;
    items: ShelfItem[];
    renderItem: (info: { item: ShelfItem; index: number }) => unknown;
  }) =>
    createElement(
      'section',
      { 'data-title': title },
      items.map((item, index) => createElement('div', { key: index }, renderItem({ item, index }) as never)),
    ),
}));
vi.mock('../PublicPlaylistsShelf', () => ({
  PublicPlaylistsShelf: ({ title, playlists }: { title: string; playlists: { uuid: string }[] }) =>
    createElement(
      'section',
      { 'data-public-title': title },
      playlists.map((playlist) => createElement('div', { key: playlist.uuid, 'data-public': playlist.uuid })),
    ),
}));

import { PlaylistMoreByShelf } from '../PlaylistMoreByShelf';

const ORIGINAL = 'Kilter Board Original';
const ANGLES = [20, 25, 30, 35, 40, 45, 50, 55, 60];
const mix = (uuid: string, name: string, icon: string) => ({
  uuid,
  name,
  icon,
  boardType: 'kilter',
  layoutId: 1,
  isGeneratedRecommendation: true,
  creatorId: 'system-recommendations',
});

function renderBoardseshFooter() {
  return render(
    <PlaylistMoreByShelf
      creatorId="system-recommendations"
      creatorName="Boardsesh"
      playlistUuid="crowd-40"
      playlistName={`Crowd Favorites · ${ORIGINAL} @ 40°`}
      boardType="kilter"
      layoutId={1}
    />,
  );
}

beforeEach(() => {
  state.communityInput = null;
  state.boardseshLists = [
    mix('crowd-40', `Crowd Favorites · ${ORIGINAL} @ 40°`, 'LocalFireDepartmentOutlined'),
    mix('gems-45', `Hidden Gems · ${ORIGINAL} @ 45°`, 'DiamondOutlined'),
    ...ANGLES.map((angle) => mix(`new-${angle}`, `New benchmarks · ${ORIGINAL} @ ${angle}°`, 'StarOutlined')),
    mix('fresh-45', `Fresh · ${ORIGINAL} @ 45°`, 'EnergySavingsLeafOutlined'),
  ];
  state.smartCounts = [
    { type: 'RECOMMENDED_AT_LEVEL', count: 12 },
    { type: 'RECOMMENDED_FRESH', count: 0 },
  ];
  state.isAuthenticated = true;
  state.userPlaylists = [];
  state.userPublicCalls = [];
});
afterEach(cleanup);

describe('PlaylistMoreByShelf on a Boardsesh-made list', () => {
  it('shows one New benchmarks list at the climber’s angle, then the other kinds', () => {
    const { container } = renderBoardseshFooter();
    const cards = Array.from(container.querySelectorAll('[data-card]'), (card) => [
      card.getAttribute('data-card'),
      card.getAttribute('data-detail'),
    ]);
    expect(cards).toEqual([
      ['New benchmarks', '45°'],
      ['Hidden Gems', '45°'],
      ['Fresh', '45°'],
    ]);
    expect(container.querySelector('[data-title]')?.getAttribute('data-title')).toBe('save.moreBy:Boardsesh');
  });

  it("asks for every Boardsesh list on the playlist's layout and never the account's whole list", () => {
    renderBoardseshFooter();
    expect(state.communityInput).toEqual({
      generatedRecommendation: true,
      sortBy: 'popular',
      boardType: 'kilter',
      layoutId: 1,
    });
    expect(state.userPublicCalls).toEqual([]);
  });

  it('adds the smart lists Boardsesh picks for a signed-in climber, only ones with climbs', () => {
    const { container } = renderBoardseshFooter();
    const smart = Array.from(container.querySelectorAll('[data-smart]'), (card) => card.getAttribute('data-detail'));
    expect(smart).toEqual(['library.moreFromBoardsesh.forYou']);
  });

  it('leaves the smart lists out when signed out', () => {
    state.isAuthenticated = false;
    const { container } = renderBoardseshFooter();
    expect(container.querySelectorAll('[data-smart]')).toHaveLength(0);
    expect(container.querySelectorAll('[data-card]')).toHaveLength(3);
  });

  it('shows nothing while there is nothing to show', () => {
    state.boardseshLists = [];
    state.smartCounts = [];
    const { container } = renderBoardseshFooter();
    expect(container.querySelector('section')).toBeNull();
  });
});

describe("PlaylistMoreByShelf on a climber's playlist", () => {
  it('lists their other public playlists', () => {
    state.userPlaylists = [{ uuid: 'p-2', name: 'Kids', boardType: 'kilter' }];
    const { container } = render(
      <PlaylistMoreByShelf
        creatorId="sam"
        creatorName="Sam"
        playlistUuid="p-1"
        playlistName="Projects"
        boardType="kilter"
        layoutId={1}
      />,
    );
    expect(state.userPublicCalls).toContain('sam');
    expect(container.querySelector('[data-public-title]')?.getAttribute('data-public-title')).toBe('save.moreBy:Sam');
    expect(container.querySelector('[data-public="p-2"]')).not.toBeNull();
    expect(state.communityInput).toBeNull();
  });
});
