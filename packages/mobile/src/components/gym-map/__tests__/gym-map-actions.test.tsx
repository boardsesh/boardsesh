// @vitest-environment jsdom
//
// The no-match state's buttons, wired end to end: "No gym or town called …"
// shows Search all listings, and tapping it closes the keyboard and opens the
// listings for the typed name.
import { afterEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, renderHook, screen } from '@testing-library/react';
import { createElement, type ReactNode } from 'react';
import { GYM_FINDER_COPY, resolveFinderState } from '@boardsesh/gym-finder';
import type { GymFinderCopy } from '../../../lib/gym-map/use-gym-finder-copy';

type Children = { children?: ReactNode };

const io = vi.hoisted(() => ({ dismiss: vi.fn(), push: vi.fn(), track: vi.fn() }));

vi.mock('react-native', () => ({
  View: ({ children, testID }: Children & { testID?: string }) =>
    createElement('div', { 'data-testid': testID }, children),
  StyleSheet: { create: (styles: Record<string, unknown>) => styles },
  Keyboard: { dismiss: io.dismiss },
}));
vi.mock('expo-router', () => ({ useRouter: () => ({ push: io.push }) }));
vi.mock('../../../lib/analytics', () => ({ track: io.track }));
vi.mock('../../../lib/open-app-settings', () => ({ openAppSettings: vi.fn() }));
vi.mock('../../../lib/boards/add-board-wizard', () => ({ wizardWhereHref: () => '/boards/add/where' }));
vi.mock('../../Text', () => ({ Text: ({ children }: Children) => createElement('p', null, children) }));
vi.mock('../../Button', () => ({
  Button: ({ title, onPress }: { title: string; onPress: () => void }) =>
    createElement('button', { onClick: onPress, type: 'button' }, title),
}));
vi.mock('../../ActivityIndicator', () => ({ ActivityIndicator: () => createElement('progress') }));
vi.mock('../../PressableSurface', () => ({
  PressableSurface: ({ children }: Children) => createElement('div', null, children),
}));
vi.mock('../../../theme/tokens', () => ({ spacing: { 1: 4, 2: 8, 3: 12, 4: 16, 6: 24 }, borderRadius: {} }));
vi.mock('../../../providers/theme-provider', () => ({
  useTheme: () => ({ systemColors: { tertiaryFill: '#333', secondaryLabel: '#999' } }),
}));

const { GymMapStatus } = await import('../GymMapStatus');
const { useGymMapActions } = await import('../use-gym-map-actions');

// The copy keys themselves, so the test reads which button it presses.
const copy = { locale: 'en-GB', render: (ref: { key: string }) => ref.key } as unknown as GymFinderCopy;

const noMatch = resolveFinderState({
  snapshotStatus: 'ready',
  online: true,
  cachedAt: '2026-12-22T10:00:00Z',
  permission: 'granted',
  zoom: 12,
  inView: 4,
  matched: 4,
  query: 'xyzzy',
  suggestions: 0,
  placesStatus: 'ready',
  locale: 'en-GB',
});

afterEach(() => {
  cleanup();
  vi.clearAllMocks();
});

function renderNoMatch() {
  const openAllListings = vi.fn();
  const { result } = renderHook(() =>
    useGymMapActions({
      retry: vi.fn(),
      requestLocation: vi.fn(),
      goToNearest: undefined,
      clearFilters: vi.fn(),
      retryPlaces: vi.fn(),
      openAllListings,
    }),
  );
  render(createElement(GymMapStatus, { state: noMatch, handlers: result.current, copy }));
  return { openAllListings };
}

describe('the no-match state', () => {
  it('offers Search all listings beside Add your gym', () => {
    expect(noMatch.key).toBe('noMatch');
    renderNoMatch();
    expect(screen.getByText(GYM_FINDER_COPY.action.searchAllListings)).toBeTruthy();
    expect(screen.getByText(GYM_FINDER_COPY.action.addGym)).toBeTruthy();
  });

  it('closes the keyboard and opens the listings on a tap', () => {
    const { openAllListings } = renderNoMatch();
    fireEvent.click(screen.getByText(GYM_FINDER_COPY.action.searchAllListings));
    expect(io.dismiss).toHaveBeenCalledTimes(1);
    expect(openAllListings).toHaveBeenCalledTimes(1);
  });

  it('starts the add-a-gym wizard from Add your gym', () => {
    renderNoMatch();
    fireEvent.click(screen.getByText(GYM_FINDER_COPY.action.addGym));
    expect(io.push).toHaveBeenCalledWith('/boards/add/where');
    expect(io.track).toHaveBeenCalledTimes(1);
  });
});
