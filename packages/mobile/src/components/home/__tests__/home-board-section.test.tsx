// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { createElement, type ReactNode } from 'react';
import type { UserBoard } from '@boardsesh/shared-schema';
import type { BoardSummaryGymLink } from '../../boards/BoardSummaryCard';

const state = vi.hoisted(() => ({ board: null as Partial<UserBoard> | null, push: vi.fn() }));

vi.mock('expo-router', () => ({ useRouter: () => ({ push: state.push }) }));
vi.mock('react-i18next', () => ({
  useTranslation: () => ({
    t: (key: string, options?: Record<string, unknown>) =>
      options ? `${key}:${Object.values(options).join(',')}` : key,
  }),
}));
vi.mock('../../../lib/haptics', () => ({ hapticLight: vi.fn() }));
vi.mock('../../../lib/boards/use-board-shortcut-navigation', () => ({
  useBoardShortcutNavigation: () => ({
    boardQuery: { data: state.board, isError: false },
    hasNoBoard: state.board === null,
    browseClimbs: vi.fn(),
    openBoardSwitcher: vi.fn(),
    retryBoard: vi.fn(),
  }),
}));
vi.mock('../HomeSectionFrame', () => ({
  HomeSectionFrame: ({ children }: { children?: ReactNode }) => createElement('section', null, children),
}));
vi.mock('../../boards/BoardSummaryCard', () => ({
  BoardSummaryCard: ({ gymLink }: { gymLink?: BoardSummaryGymLink | null }) =>
    gymLink
      ? createElement(
          'button',
          { onClick: gymLink.onPress, 'aria-description': gymLink.accessibilityHint },
          gymLink.label,
        )
      : null,
}));

const { HomeBoardSection } = await import('../HomeBoardSection');

afterEach(() => {
  cleanup();
  vi.clearAllMocks();
});

describe('HomeBoardSection', () => {
  it("links a board at a listed gym to the gym's page, returning to Home", () => {
    state.board = { uuid: 'b1', name: 'Kilter', gymUuid: 'gym-1', gymName: 'Toolbox' };
    render(createElement(HomeBoardSection));
    const link = screen.getByRole('button', { name: 'mobile.boardDetail.atGym:Toolbox' });
    expect(link.getAttribute('aria-description')).toBe('mobile.gyms.seeGym');
    fireEvent.click(link);
    expect(state.push).toHaveBeenCalledWith({
      pathname: '/gyms/[gym]',
      params: { gym: 'gym-1', returnTo: '/(tabs)/home' },
    });
  });

  it('shows no gym link for a home wall, an unlisted gym or a board stored without its gym', () => {
    for (const board of [
      { uuid: 'b1', name: 'Home wall', gymUuid: null, gymName: null },
      { uuid: 'b2', name: 'Kilter', gymUuid: 'gym-1', gymName: 'Toolbox', gymIsListed: false },
      { uuid: 'b3', name: 'Kilter' },
    ]) {
      state.board = board;
      render(createElement(HomeBoardSection));
      expect(screen.queryByRole('button')).toBeNull();
      cleanup();
    }
  });
});
