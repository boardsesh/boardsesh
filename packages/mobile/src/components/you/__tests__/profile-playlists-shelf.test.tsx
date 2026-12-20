// @vitest-environment jsdom
import { fireEvent, render } from '@testing-library/react';
import { createElement } from 'react';
import { beforeEach, describe, expect, it, vi } from 'vitest';

const publicPlaylists = vi.hoisted(() => ({
  playlists: [] as Array<{ uuid: string; name: string }>,
  hasNextPage: false,
  fetchNextPage: vi.fn(),
  userIds: [] as Array<string | undefined>,
}));
const push = vi.hoisted(() => vi.fn());

vi.mock('react-i18next', () => ({ useTranslation: () => ({ t: (key: string) => key }) }));
vi.mock('../../../lib/routing/scoped-navigation', () => ({ scopedRouter: { push } }));
vi.mock('../../../lib/playlists/use-user-public-playlists', () => ({
  useUserPublicPlaylists: (userId: string | undefined) => {
    publicPlaylists.userIds.push(userId);
    return {
      playlists: publicPlaylists.playlists,
      query: {
        hasNextPage: publicPlaylists.hasNextPage,
        isFetchingNextPage: false,
        fetchNextPage: publicPlaylists.fetchNextPage,
      },
    };
  },
}));
vi.mock('../../playlist/PublicPlaylistsShelf', () => ({
  PublicPlaylistsShelf: ({
    title,
    playlists,
    actionLabel,
    onActionPress,
    onEndReached,
  }: {
    title: string;
    playlists: Array<{ uuid: string }>;
    actionLabel?: string;
    onActionPress?: () => void;
    onEndReached: () => void;
  }) =>
    createElement(
      'section',
      { 'data-title': title, 'data-count': String(playlists.length) },
      createElement('button', { 'data-see-all': actionLabel, onClick: onActionPress }),
      createElement('button', { 'data-end': 'true', onClick: onEndReached }),
    ),
}));

import { ProfilePlaylistsShelf } from '../ProfilePlaylistsShelf';

beforeEach(() => {
  publicPlaylists.playlists = [];
  publicPlaylists.hasNextPage = false;
  publicPlaylists.fetchNextPage.mockClear();
  publicPlaylists.userIds = [];
  push.mockClear();
});

describe('ProfilePlaylistsShelf (#8387)', () => {
  it('renders nothing for a climber with no public playlists', () => {
    const { container } = render(<ProfilePlaylistsShelf userId="sam" />);
    expect(container.innerHTML).toBe('');
    expect(publicPlaylists.userIds).toContain('sam');
  });

  it('shows their playlists with See all to the full list', () => {
    publicPlaylists.playlists = [
      { uuid: 'a', name: 'A' },
      { uuid: 'b', name: 'B' },
    ];
    const { container } = render(<ProfilePlaylistsShelf userId="sam" />);
    const shelf = container.querySelector('section');
    expect(shelf?.getAttribute('data-title')).toBe('save.profile.title');
    expect(shelf?.getAttribute('data-count')).toBe('2');
    fireEvent.click(container.querySelector('[data-see-all]') as HTMLButtonElement);
    expect(push).toHaveBeenCalledWith({ pathname: '/users/[userId]/playlists', params: { userId: 'sam' } });
  });

  it('asks for one more page per end-reach, and only while there is one', () => {
    publicPlaylists.playlists = [{ uuid: 'a', name: 'A' }];
    const first = render(<ProfilePlaylistsShelf userId="sam" />);
    fireEvent.click(first.container.querySelector('[data-end]') as HTMLButtonElement);
    expect(publicPlaylists.fetchNextPage).not.toHaveBeenCalled();
    first.unmount();
    publicPlaylists.hasNextPage = true;
    const second = render(<ProfilePlaylistsShelf userId="sam" />);
    fireEvent.click(second.container.querySelector('[data-end]') as HTMLButtonElement);
    expect(publicPlaylists.fetchNextPage).toHaveBeenCalledTimes(1);
  });
});
