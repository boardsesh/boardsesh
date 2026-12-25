// @vitest-environment jsdom
import { createElement } from 'react';
import { afterEach, expect, it, vi } from 'vitest';
import { cleanup, render, screen } from '@testing-library/react';
import type { HomeTopSectionId } from '../../../lib/home-sections';

vi.mock('../../live-sessions/LiveSessionsRail', () => ({ LiveSessionsRail: () => null }));
vi.mock('../FreshBetaGate', () => ({ FreshBetaGate: () => null }));
vi.mock('../HomeBetaSection', () => ({ HomeBetaSection: () => null }));
vi.mock('../HomeBoardSection', () => ({ HomeBoardSection: () => null }));
vi.mock('../HomeClimbLaterSection', () => ({
  HomeClimbLaterSection: ({ projectsShow }: { projectsShow: boolean }) =>
    createElement('p', { 'data-testid': 'climb-later' }, projectsShow ? 'beside projects' : 'alone'),
}));
vi.mock('../HomeNewBenchmarksSection', () => ({ HomeNewBenchmarksSection: () => null }));
vi.mock('../HomePlaylistsSection', () => ({ HomePlaylistsSection: () => null }));
vi.mock('../HomeProjectsSection', () => ({ HomeProjectsSection: () => null }));
vi.mock('../HomeSessionSection', () => ({ HomeSessionSection: () => null }));
vi.mock('../HomeWeekSection', () => ({ HomeWeekSection: () => null }));

import { HomeSections } from '../HomeSections';

afterEach(cleanup);

it.each<[string, HomeTopSectionId[], string]>([
  ['Back to your projects is on Home', ['climbLater', 'projects'], 'beside projects'],
  ['it is hidden', ['climbLater', 'week'], 'alone'],
])('tells Climb later whether %s', (_name, sectionIds, told) => {
  render(
    createElement(HomeSections, {
      sectionIds,
      cardsReady: true,
      liveBoardUuid: null,
      liveEnabled: false,
      betaBoard: null,
      onInvite: () => {},
    }),
  );
  expect(screen.getByTestId('climb-later').textContent).toBe(told);
});
