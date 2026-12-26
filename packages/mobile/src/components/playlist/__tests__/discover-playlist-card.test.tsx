// @vitest-environment jsdom
import { createElement } from 'react';
import { render, fireEvent } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { PlaylistCardProps } from '../PlaylistCard';
import type { PlaylistQuickTileProps } from '../DiscoverQuickGrid';

const cardRender = vi.hoisted(() => vi.fn());
const tileRender = vi.hoisted(() => vi.fn());
vi.mock('../PlaylistCard', () => ({
  PlaylistCard: (props: PlaylistCardProps) => {
    cardRender(props);
    return createElement('button', { onClick: props.onPress }, props.name);
  },
}));
vi.mock('../DiscoverQuickGrid', () => ({
  PlaylistQuickTile: (props: PlaylistQuickTileProps) => {
    tileRender(props);
    return createElement('button', { onClick: props.onPress }, props.title);
  },
}));
import {
  DiscoverPlaylistCard,
  DiscoverPlaylistQuickTile,
  DiscoverSmartPlaylistCard,
  DiscoverSmartQuickTile,
} from '../DiscoverPlaylistCard';

beforeEach(() => {
  cardRender.mockClear();
  tileRender.mockClear();
});

describe('Discover card callback adapters', () => {
  it('does not render an unchanged card when a parent refreshes its objects', () => {
    const onOpen = vi.fn();
    const props = {
      uuid: 'first',
      name: 'First',
      size: 'large' as const,
      mutedGrade: 'V4–V6',
      mutedDetail: 'DynoKing',
      onOpen,
    };
    const view = render(<DiscoverPlaylistCard {...props} />);
    const initialCalls = cardRender.mock.calls.length;
    view.rerender(<DiscoverPlaylistCard {...{ ...props }} />);
    expect(cardRender).toHaveBeenCalledTimes(initialCalls);
  });

  it('hands the card one muted line built from its scalars, kept while they hold', () => {
    const onOpen = vi.fn();
    const view = render(
      <DiscoverPlaylistCard
        uuid="first"
        name="First"
        size="small"
        mutedGrade="V4–V6"
        mutedDetail="DynoKing"
        onOpen={onOpen}
      />,
    );
    const first = cardRender.mock.lastCall?.[0] as PlaylistCardProps;
    expect(first.muted).toEqual({ grade: 'V4–V6', detail: 'DynoKing' });
    view.rerender(
      <DiscoverPlaylistCard
        uuid="first"
        name="Renamed"
        size="small"
        mutedGrade="V4–V6"
        mutedDetail="DynoKing"
        onOpen={onOpen}
      />,
    );
    const renamed = cardRender.mock.lastCall?.[0] as PlaylistCardProps;
    expect(renamed.muted).toBe(first.muted);
    expect(renamed.onPress).toBe(first.onPress);
  });

  it('recycled cards open the new playlist', () => {
    const onOpen = vi.fn();
    const view = render(<DiscoverPlaylistCard uuid="first" name="First" size="large" onOpen={onOpen} />);
    view.rerender(<DiscoverPlaylistCard uuid="second" name="Second" size="large" onOpen={onOpen} />);
    fireEvent.click(view.getByText('Second'));
    expect(onOpen).toHaveBeenCalledWith('second');
  });

  it('smart cards and tiles open their current smart type', () => {
    const onOpen = vi.fn();
    const card = render(
      <DiscoverSmartPlaylistCard smartType="FIVE_STARS" name="Liked Climbs" size="large" onOpen={onOpen} />,
    );
    card.rerender(<DiscoverSmartPlaylistCard smartType="PROJECTS" name="Projects" size="large" onOpen={onOpen} />);
    fireEvent.click(card.getByText('Projects'));
    expect(onOpen).toHaveBeenCalledWith('PROJECTS');

    const tile = render(<DiscoverSmartQuickTile smartType="FIVE_STARS" title="Liked Climbs" onOpen={onOpen} />);
    fireEvent.click(tile.getByText('Liked Climbs'));
    expect(onOpen).toHaveBeenCalledWith('FIVE_STARS');
  });

  it('keys every cover on what it opens, so a grey list keeps its colour', () => {
    const onOpen = vi.fn();
    render(<DiscoverPlaylistCard uuid="kids" name="Kids" size="large" color="#808080" onOpen={onOpen} />);
    expect((cardRender.mock.lastCall?.[0] as PlaylistCardProps | undefined)?.coverId).toBe('kids');
    render(<DiscoverSmartPlaylistCard smartType="FIVE_STARS" name="Liked Climbs" size="large" onOpen={onOpen} />);
    expect((cardRender.mock.lastCall?.[0] as PlaylistCardProps | undefined)?.coverId).toBe('smart:FIVE_STARS');
    render(<DiscoverPlaylistQuickTile uuid="mine" title="Crimps" onOpen={onOpen} />);
    expect((tileRender.mock.lastCall?.[0] as PlaylistQuickTileProps | undefined)?.coverId).toBe('mine');
    render(<DiscoverSmartQuickTile smartType="PROJECTS" title="Projects" onOpen={onOpen} />);
    expect((tileRender.mock.lastCall?.[0] as PlaylistQuickTileProps | undefined)?.coverId).toBe('smart:PROJECTS');
  });

  it('playlist tiles open by uuid and keep their press handler across a relabel', () => {
    const onOpen = vi.fn();
    const view = render(<DiscoverPlaylistQuickTile uuid="mine" title="Crimps" color="#0000FF" onOpen={onOpen} />);
    const first = tileRender.mock.lastCall?.[0] as PlaylistQuickTileProps;
    view.rerender(<DiscoverPlaylistQuickTile uuid="mine" title="Crimps" color="#FF0000" onOpen={onOpen} />);
    const second = tileRender.mock.lastCall?.[0] as PlaylistQuickTileProps;
    expect(second.onPress).toBe(first.onPress);
    fireEvent.click(view.getByText('Crimps'));
    expect(onOpen).toHaveBeenCalledWith('mine');
  });
});
