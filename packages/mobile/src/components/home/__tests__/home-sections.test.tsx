// @vitest-environment jsdom
import { createElement } from 'react';
import { afterEach, expect, it, vi } from 'vitest';
import { cleanup, render, screen } from '@testing-library/react';
import type { HomeTopSectionId } from '../../../lib/home-sections';

vi.mock('../../live-sessions/LiveSessionsRail', () => ({
  LiveSessionsRail: ({ showStartPrompt }: { showStartPrompt?: boolean }) =>
    createElement('p', { 'data-testid': 'crew' }, showStartPrompt ? 'offers Start' : 'no Start'),
}));
vi.mock('../FreshBetaGate', () => ({ FreshBetaGate: () => null }));
vi.mock('../HomeBetaSection', () => ({ HomeBetaSection: () => null }));
vi.mock('../HomeClimbLaterSection', () => ({
  HomeClimbLaterSection: ({ projectsShow }: { projectsShow: boolean }) =>
    createElement('p', { 'data-testid': 'climb-later' }, projectsShow ? 'beside projects' : 'alone'),
}));
vi.mock('../HomeNewBenchmarksSection', () => ({ HomeNewBenchmarksSection: () => null }));
vi.mock('../HomePlaylistsSection', () => ({ HomePlaylistsSection: () => null }));
vi.mock('../HomeProjectsSection', () => ({ HomeProjectsSection: () => null }));
vi.mock('../HomeSessionSection', () => ({
  HomeSessionSection: ({ isJumpBackIn }: { isJumpBackIn?: boolean }) =>
    createElement('p', { 'data-testid': 'session' }, isJumpBackIn ? 'Jump back in' : 'Session'),
}));
vi.mock('../HomeWeekSection', () => ({ HomeWeekSection: () => null }));

import { HomeSections } from '../HomeSections';

afterEach(cleanup);

function renderSections(sectionIds: HomeTopSectionId[]) {
  return render(
    createElement(HomeSections, {
      sectionIds,
      cardsReady: true,
      liveBoardUuid: null,
      liveEnabled: false,
      betaBoard: null,
      onInvite: () => {},
    }),
  );
}

it.each<[string, HomeTopSectionId[], string]>([
  ['Back to your projects is on Home', ['climbLater', 'projects'], 'beside projects'],
  ['it is hidden', ['climbLater', 'week'], 'alone'],
])('tells Climb later whether %s', (_name, sectionIds, told) => {
  renderSections(sectionIds);
  expect(screen.getByTestId('climb-later').textContent).toBe(told);
});

it.each<[string, HomeTopSectionId[], string[]]>([
  ['hidden', ['rings', 'jumpBackIn', 'week'], ['Jump back in']],
  ['on', ['rings', 'jumpBackIn', 'week', 'session'], ['Jump back in', 'Session']],
])('draws Start in Jump back in with Session %s, and the crew row offers none', (_name, sectionIds, titles) => {
  renderSections(sectionIds);
  expect(screen.getAllByTestId('session').map((card) => card.textContent)).toEqual(titles);
  expect(screen.getByTestId('crew').textContent).toBe('no Start');
});

it('draws nothing for the sections that are not built yet', () => {
  const { container } = renderSections(['projectBeta', 'boardWeek', 'gym']);
  expect(container.innerHTML).toBe('');
});
