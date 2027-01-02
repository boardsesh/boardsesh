// @vitest-environment jsdom
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { cleanup, render, screen } from '@testing-library/react';
import type { ReactNode } from 'react';
import type { HomeTopSectionId } from '../../../lib/home-sections';

const lastTime = vi.hoisted(() => ({
  hadRings: undefined as boolean | undefined,
  tiles: {} as Record<string, boolean>,
}));

vi.mock('../../../lib/crew-rings-memory', () => ({ hadRingsLastTime: () => lastTime.hadRings }));
vi.mock('../../../lib/home-quick-tiles-memory', () => ({ rememberedQuickTiles: () => lastTime.tiles }));
vi.mock('../CrewRingsRow', () => ({
  CrewRingsRow: ({ rings, isHoldingPlace }: { rings: unknown[]; isHoldingPlace?: boolean }) => (
    <p data-testid="place">{`rings ${rings.length} ${isHoldingPlace}`}</p>
  ),
}));
vi.mock('../jump-back-in/JumpBackInSection', () => ({
  JumpBackInColumn: ({ children }: { children: ReactNode }) => <div>{children}</div>,
}));
vi.mock('../jump-back-in/HomeClimbTilesView', () => ({
  HomeClimbTilesPlace: () => <p data-testid="place">climb and session</p>,
}));
vi.mock('../jump-back-in/HomeQuickTilesView', () => ({
  HomeQuickTilesView: ({ slots }: { slots: Record<string, string> }) => (
    <p data-testid="place">{`tiles ${Object.entries(slots).flat().join(' ')}`}</p>
  ),
}));

import { HomeSectionPlaces } from '../HomeSectionPlaces';

const places = (...sectionIds: HomeTopSectionId[]) => {
  render(<HomeSectionPlaces sectionIds={sectionIds} />);
  return screen.queryAllByTestId('place').map(({ textContent }) => textContent);
};

beforeEach(() => {
  lastTime.hadRings = undefined;
  lastTime.tiles = {};
});
afterEach(cleanup);

// Nothing here mocks a request, a query client or an account: reading one would fail the suite.
it('has the rings, Climb and Session, and every tile as boxes, in the climber’s own order', () => {
  expect(places('jumpBackIn', 'rings', 'week')).toEqual([
    'climb and session',
    'tiles lastPlaylist placeholder climbLater placeholder atLevel placeholder yourVideos placeholder',
    'rings 0 true',
  ]);
});

it('leaves out what was not there last time', () => {
  lastTime.hadRings = false;
  lastTime.tiles = { lastPlaylist: false, yourVideos: false };
  expect(places('rings', 'jumpBackIn')).toEqual([
    'climb and session',
    'tiles climbLater placeholder atLevel placeholder',
  ]);
});

it('has no box for a section that is off, or for one below the first screen', () => {
  expect(places('week', 'beta')).toEqual([]);
});
