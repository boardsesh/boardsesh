// @vitest-environment jsdom
import { createElement } from 'react';
import { afterEach, expect, it, vi } from 'vitest';
import { cleanup, render, screen } from '@testing-library/react';
import type { HomeTopSectionId } from '../../../lib/home-sections';

vi.mock('../HomeCrewRingsSection', () => ({
  HomeCrewRingsSection: () => createElement('p', { 'data-testid': 'crew' }, 'rings'),
}));
vi.mock('../FreshBetaGate', () => ({ FreshBetaGate: () => null }));
vi.mock('../board-week/HomeBoardWeekSection', () => ({
  HomeBoardWeekSection: () => createElement('p', { 'data-testid': 'board-week' }),
}));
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
  HomeSessionSection: () => createElement('p', { 'data-testid': 'session' }),
}));
vi.mock('../jump-back-in/JumpBackInSection', () => ({
  JumpBackInSection: ({ crewIsAsked }: { crewIsAsked: boolean }) =>
    createElement('p', { 'data-testid': 'jump-back-in' }, crewIsAsked ? 'with crew' : 'alone'),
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

it('keeps the board card in its place under the crew rings, with Session on', () => {
  const { container } = renderSections(['rings', 'jumpBackIn', 'session']);
  const drawn = [...container.querySelectorAll('p')].map((card) => [card.dataset.testid, card.textContent]);
  expect(drawn).toEqual([
    ['crew', 'rings'],
    ['jump-back-in', 'with crew'],
    ['session', ''],
  ]);
});

it('keeps the crew rings, and so their requests, away while they are hidden or Home was never opened', () => {
  renderSections(['rings']);
  expect(screen.getByTestId('crew')).toBeTruthy();
  cleanup();
  renderSections(['jumpBackIn', 'week']);
  expect(screen.queryByTestId('crew')).toBeNull();
  expect(screen.getByTestId('jump-back-in').textContent).toBe('alone');
  cleanup();
  renderSections(['rings'], false);
  expect(screen.queryByTestId('crew')).toBeNull();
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
  const { container } = renderSections(['gym']);
  expect(container.innerHTML).toBe('');
});

it('mounts the week on your board only where it is on, and not before Home was visited', () => {
  renderSections(['boardWeek']);
  expect(screen.getAllByTestId('board-week')).toHaveLength(1);
  cleanup();
  renderSections(['week']);
  renderSections(['boardWeek'], false);
  expect(screen.queryByTestId('board-week')).toBeNull();
});
