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
vi.mock('../HomeProjectBetaSection', () => ({
  HomeProjectBetaSection: () => createElement('p', { 'data-testid': 'project-beta' }),
}));
vi.mock('../HomeProjectsSection', () => ({ HomeProjectsSection: () => null }));
vi.mock('../HomeSessionSection', () => ({
  HomeSessionSection: ({ isJumpBackIn }: { isJumpBackIn?: boolean }) =>
    createElement('p', { 'data-testid': 'session' }, isJumpBackIn ? 'Jump back in' : 'Session'),
}));
vi.mock('../HomeWeekSection', () => ({ HomeWeekSection: () => null }));

import { HomeSections } from '../HomeSections';

afterEach(cleanup);

function renderSections(sectionIds: HomeTopSectionId[], cardsReady = true) {
  return render(
    createElement(HomeSections, {
      sectionIds,
      cardsReady,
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

it('mounts new beta for your projects only where it is on, and not before Home was visited', () => {
  renderSections(['projectBeta']);
  expect(screen.getAllByTestId('project-beta')).toHaveLength(1);
  cleanup();
  renderSections(['week']);
  renderSections(['projectBeta'], false);
  expect(screen.queryByTestId('project-beta')).toBeNull();
});

it('draws nothing for the sections that are not built yet', () => {
  const { container } = renderSections(['boardWeek', 'gym']);
  expect(container.innerHTML).toBe('');
});
