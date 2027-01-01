// @vitest-environment jsdom
import { createElement, type ReactNode } from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import type { UserBoard } from '@boardsesh/shared-schema';

const listedGym = vi.hoisted(() => ({ uuid: 'gym-1', name: 'Toolbox', isListed: true, isPublic: true, ownerId: 'me' }));
const state = vi.hoisted(() => ({
  shown: true,
  gym: listedGym as typeof listedGym | null,
  push: vi.fn(),
  track: vi.fn(),
}));

vi.mock('react-native', () => ({
  Platform: { OS: 'ios' },
  StyleSheet: { create: (styles: Record<string, unknown>) => styles },
  View: ({ children }: { children?: ReactNode }) => createElement('div', null, children),
  useWindowDimensions: () => ({ width: 402, height: 874, scale: 3, fontScale: 1 }),
}));
vi.mock('expo-router', () => ({ useRouter: () => ({ push: state.push }) }));
vi.mock('react-i18next', () => ({
  useTranslation: () => ({
    t: (key: string, options?: Record<string, unknown>) =>
      options ? `${key}:${Object.values(options).join(',')}` : key,
  }),
}));
vi.mock('../../../lib/analytics', () => ({ track: state.track }));
vi.mock('../../../lib/haptics', () => ({ hapticSelection: vi.fn() }));
vi.mock('../../gym-page/use-gym-page-data', () => ({ useGymPageGym: () => ({ data: state.gym }) }));
vi.mock('../../../settings/hooks', () => ({
  useSetting: (key: string) => [key === 'climbsPlaceRowShown' ? state.shown : undefined, vi.fn()],
}));
vi.mock('../../../theme/tokens', () => ({ spacing: { 1: 4, 2: 8, 4: 16 } }));
vi.mock('../../NavigationChevron', () => ({ NavigationChevron: () => null }));
vi.mock('../../Text', () => ({
  Text: ({ children }: { children?: ReactNode }) => createElement('span', null, children),
}));
vi.mock('../../PressableSurface', () => ({
  PressableSurface: (props: {
    children?: ReactNode;
    onPress: () => void;
    accessibilityLabel: string;
    accessibilityHint: string;
  }) =>
    createElement(
      'button',
      { onClick: props.onPress, 'aria-label': props.accessibilityLabel, title: props.accessibilityHint },
      props.children,
    ),
}));

const { ClimbsPlaceRow } = await import('../ClimbsPlaceRow');

const GYM_BOARD = { uuid: 'tb2', name: 'TB2', boardType: 'tension', gymUuid: 'gym-1', gymName: 'Toolbox' };
const gymBoard = GYM_BOARD as unknown as UserBoard;
const homeWall = { ...GYM_BOARD, name: 'Garage', gymUuid: null, gymName: null } as unknown as UserBoard;

describe('ClimbsPlaceRow', () => {
  afterEach(() => {
    cleanup();
    vi.clearAllMocks();
    state.shown = true;
    state.gym = listedGym;
  });

  it('is one button that spells out the place and opens the gym page, back to Climbs', () => {
    render(<ClimbsPlaceRow board={gymBoard} />);
    const link = screen.getByRole('button', { name: 'report.boardAtGym:TB2,Toolbox' });
    expect(link.textContent).toBe('TB2 · Toolbox');
    expect(link.title).toBe('mobile.gyms.seeGym');
    fireEvent.click(link);
    expect(state.push).toHaveBeenCalledWith({
      pathname: '/gyms/[gym]',
      params: { gym: 'gym-1', returnTo: '/(tabs)/climbs' },
    });
    expect(state.track).toHaveBeenCalledWith('Gym Link Tapped', { surface: 'climbs_place_row' });
  });

  it('strips the old prefix but names and opens the surviving gym after a merge', () => {
    state.gym = { ...listedGym, uuid: 'gym-2', name: ' New Gym ' };
    render(<ClimbsPlaceRow board={{ ...gymBoard, name: 'Toolbox - TB2' }} />);
    const link = screen.getByRole('button', { name: 'report.boardAtGym:TB2,New Gym' });
    expect(link.textContent).toBe('TB2 · New Gym');
    fireEvent.click(link);
    expect(state.push).toHaveBeenCalledWith({
      pathname: '/gyms/[gym]',
      params: { gym: 'gym-2', returnTo: '/(tabs)/climbs' },
    });
  });

  it('names a home wall in plain text with nothing to tap', () => {
    const { container } = render(<ClimbsPlaceRow board={homeWall} />);
    expect(container.textContent).toBe('Garage');
    expect(screen.queryByRole('button')).toBeNull();
  });

  it.each([
    ['a private home address', { ...listedGym, isPublic: false }],
    ['an unlisted gym', { ...listedGym, isListed: false }],
    ['a gym with a blank name', { ...listedGym, name: '  ' }],
    ['a gym without an identifier', { ...listedGym, uuid: '' }],
    ['an unavailable gym', null],
  ])('shows only the board name for %s even when the board omits listing status', (_label, gym) => {
    state.gym = gym;
    const { container } = render(<ClimbsPlaceRow board={{ ...gymBoard, ownerId: 'me' }} />);
    expect(container.textContent).toBe('TB2');
    expect(screen.queryByRole('button')).toBeNull();
  });

  it('draws nothing when turned off, or with no board', () => {
    expect(render(<ClimbsPlaceRow board={null} />).container.innerHTML).toBe('');
    state.shown = false;
    expect(render(<ClimbsPlaceRow board={gymBoard} />).container.innerHTML).toBe('');
  });
});
