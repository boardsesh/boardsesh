import { describe, it, expect, vi } from 'vite-plus/test';
import { render } from '@testing-library/react';
import React from 'react';
import type { DiscoverablePlaylist } from '@boardsesh/graphql/operations';
import PlaylistGrid from '../playlist-grid';

const mockCardProps = vi.fn();
vi.mock('@/app/components/playlists/playlist-link-card', () => ({
  default: (props: Record<string, unknown>) => {
    mockCardProps(props);
    return <div />;
  },
}));

const row = (overrides: Partial<DiscoverablePlaylist>) =>
  ({
    uuid: 'uuid-1',
    name: 'Crimp ladder',
    boardType: 'kilter',
    layoutId: 1,
    climbCount: 12,
    creatorId: 'creator-1',
    creatorName: 'Alex Honnold',
    isGeneratedRecommendation: false,
    ...overrides,
  }) as DiscoverablePlaylist;

describe('PlaylistGrid', () => {
  it('credits a climber’s playlist to its creator, and a generated list to nobody', () => {
    render(<PlaylistGrid playlists={[row({}), row({ uuid: 'uuid-2', isGeneratedRecommendation: true })]} />);

    expect(mockCardProps.mock.calls.map(([props]) => props.creatorName)).toEqual(['Alex Honnold', null]);
  });
});
