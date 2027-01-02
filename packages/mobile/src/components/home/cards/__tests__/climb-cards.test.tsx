// @vitest-environment jsdom
//
// The real cards, with stand-ins for the board art only. The sections' tests draw `home-card-stubs`.
import { createElement, type ReactNode } from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen } from '@testing-library/react';

type Box = { children?: ReactNode; testID?: string; accessibilityLabel?: string; onPress?: () => void };
const { box } = vi.hoisted(() => ({
  box: (tag: string) =>
    function BoxStub({ children, testID, accessibilityLabel, onPress }: Box) {
      return createElement(
        tag,
        { 'data-testid': testID, 'aria-label': accessibilityLabel, onClick: onPress },
        children,
      );
    },
}));
vi.mock('react-native', () => ({
  Platform: { OS: 'ios', select: (options: { ios?: unknown; default?: unknown }) => options.ios ?? options.default },
  DynamicColorIOS: (appearances: { light: string }) => appearances.light,
  PlatformColor: (name: string) => name,
  View: box('div'),
  Text: box('span'),
  StyleSheet: { create: (styles: unknown) => styles, hairlineWidth: 1 },
  useWindowDimensions: () => ({ fontScale: 1 }),
}));
vi.mock('../../../Text', () => ({ Text: box('span') }));
vi.mock('../../../PressableSurface', () => ({ PressableSurface: box('button') }));
vi.mock('../../../profile/ProfileGradePill', () => ({
  ProfileGradePill: ({ grade }: { grade: string }) => createElement('span', null, grade),
}));
vi.mock('../../../playlist/CoverPlate', () => ({
  CoverPlate: ({ render: art }: { render: { climbUuid: string } }) =>
    createElement('i', { 'data-testid': 'board-art' }, art.climbUuid),
}));
vi.mock('../../../playlist/PlaylistCoverArt', () => ({
  GradeGround: () => createElement('i', { 'data-testid': 'ground' }),
}));
vi.mock('../ProjectGlow', () => ({ ProjectGlow: () => createElement('i', { 'data-testid': 'glow' }) }));
vi.mock('../../../../lib/use-board-render-data', () => ({ useBoardRenderData: () => null }));

import { ClimbCover } from '../ClimbCover';
import type { HomeCardClimb } from '../home-card-climb';
import { ProjectCard } from '../ProjectCard';

const CLIMB: HomeCardClimb = {
  climbUuid: 'a',
  name: 'Jolly Roger',
  frames: 'p1r12',
  board: { boardName: 'kilter', layoutId: 1, sizeId: 10, setIds: '1,20' },
};
const SAID = 'Jolly Roger, V6, 5 tries, Yesterday';
const onOpen = vi.fn();
const showProject = (climb: HomeCardClimb, isOpenable = true) =>
  render(
    <ProjectCard
      climb={climb}
      grade="V6"
      tries="5 tries"
      lastTried="Yesterday"
      isOpenable={isOpenable}
      accessibilityLabel={SAID}
      position={2}
      onOpen={onOpen}
      testID="card"
    />,
  );

afterEach(() => {
  cleanup();
  onOpen.mockClear();
});

describe('a project card', () => {
  it('is a button that says everything it prints and hands back its place', () => {
    showProject(CLIMB);
    const card = screen.getByRole('button', { name: SAID });
    for (const words of ['Jolly Roger', 'V6', '5 tries', 'Yesterday']) {
      expect(card.textContent).toContain(words);
    }
    fireEvent.click(card);
    expect(onOpen).toHaveBeenCalledExactlyOnceWith(2);
  });

  it('is no button for a climb it cannot open', () => {
    showProject({ ...CLIMB, frames: null, board: null }, false);
    expect(screen.queryByRole('button')).toBeNull();
    const card = screen.getByTestId('card');
    expect(card.getAttribute('aria-label')).toBe(SAID);
    fireEvent.click(card);
    expect(onOpen).not.toHaveBeenCalled();
  });

  it('asks for no art, and no light, without holds', () => {
    showProject(CLIMB);
    expect(screen.getByTestId('board-art').textContent).toBe('a');
    expect(screen.getByTestId('glow')).toBeTruthy();
    cleanup();
    showProject({ ...CLIMB, frames: null });
    expect(screen.queryByTestId('board-art')).toBeNull();
    expect(screen.queryByTestId('glow')).toBeNull();
  });
});

describe('a climb cover', () => {
  const cover = (climb: HomeCardClimb) =>
    render(<ClimbCover climb={climb} size={160} stops={['#111111', '#222222']} grade="V6" angle="40°" />);

  it('is the climb on its ground, with its grade', () => {
    const { container } = cover(CLIMB);
    expect(screen.getByTestId('board-art').textContent).toBe('a');
    expect(container.textContent).toContain('V640°');
  });

  it.each([
    ['holds', { ...CLIMB, frames: null }],
    ['a board', { ...CLIMB, board: null }],
    ['a board the app knows', { ...CLIMB, board: { boardName: null, layoutId: 1, sizeId: 10, setIds: '1' } }],
  ])('is the plain ground and the grade without %s', (_what, climb) => {
    const { container } = cover(climb);
    expect(screen.getByTestId('ground')).toBeTruthy();
    expect(screen.queryByTestId('board-art')).toBeNull();
    expect(container.textContent).toContain('V6');
  });
});
