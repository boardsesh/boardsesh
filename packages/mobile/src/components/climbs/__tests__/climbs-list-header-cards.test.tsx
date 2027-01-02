// @vitest-environment jsdom
import { createElement } from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { cleanup, render, screen } from '@testing-library/react';
import type { UserBoard } from '@boardsesh/shared-schema';
import type { ClimbsOnboarding } from '../../../hooks/climbs/use-climbs-onboarding';

const authState = vi.hoisted(() => ({ isAuthenticated: true }));

vi.mock('react-native', () => ({ StyleSheet: { create: (styles: Record<string, unknown>) => styles } }));
vi.mock('react-i18next', () => ({ useTranslation: () => ({ t: (key: string) => key }) }));
vi.mock('../../../theme/tokens', () => ({ spacing: { 2: 8, 4: 16 } }));
vi.mock('../../../providers/auth-provider', () => ({ useAuth: () => authState }));
vi.mock('../../onboarding/FirstConnectCard', () => ({
  FirstConnectCard: ({ boardName, presentation }: { boardName: string | null; presentation: string }) =>
    createElement('div', { 'data-testid': 'first-connect-card', 'data-presentation': presentation }, boardName),
}));
vi.mock('../../onboarding/OnboardingTipBanner', () => ({
  OnboardingTipBanner: ({ text }: { text: string }) => createElement('div', { 'data-testid': 'tip' }, text),
}));
vi.mock('../../spray-wall/SprayWallArchivedBanner', () => ({ SprayWallArchivedBanner: () => null }));
vi.mock('../../gym-arrival/ClimbsArrivalCard', () => ({
  ClimbsArrivalCard: () => createElement('div', { 'data-testid': 'gym-arrival-card' }),
}));
vi.mock('../ClimbsGymPicksShelf', () => ({
  ClimbsGymPicksShelf: ({ picks }: { picks: readonly unknown[] }) =>
    createElement('div', { 'data-testid': 'gym-picks-shelf' }, `${picks.length} picks`),
}));

vi.mock('../ClimbsClimbLaterShelf', () => ({
  ClimbsClimbLaterShelf: ({ fitting }: { fitting: { totalCount: number } }) =>
    createElement('div', { 'data-testid': 'climb-later-shelf' }, `${fitting.totalCount} fit`),
}));

const { ClimbsListHeaderCards } = await import('../ClimbsListHeaderCards');

function board(gymUuid: string | null): UserBoard {
  return { uuid: 'tb2', name: 'Tension Board 2', boardType: 'tension', layoutId: 10, gymUuid } as unknown as UserBoard;
}

function onboarding(
  overrides: Partial<ClimbsOnboarding> & {
    shelf?: boolean;
    pending?: boolean;
    climbLaterShelf?: boolean;
    climbLaterPending?: boolean;
  } = {},
): ClimbsOnboarding {
  const { shelf = false, pending = false, climbLaterShelf = false, climbLaterPending = false, ...rest } = overrides;
  return {
    climbLater: {
      visible: climbLaterShelf,
      pending: climbLaterPending,
      fitting: climbLaterShelf ? ({ totalCount: 3 } as never) : null,
      userId: 'user-1',
      awaitingSight: false,
      onSeen: vi.fn(),
      onHide: vi.fn(),
    },
    gymPicks: {
      visible: shelf,
      pending,
      picks: shelf ? ([{}, {}] as never) : [],
      gymName: 'Toolbox',
      onOpenGym: null,
      onOpenPick: vi.fn(),
      onDismiss: vi.fn(),
    },
    isListAtTop: () => true,
    showRevealTip: false,
    showQuickActionsTip: false,
    connectCardBoardHasLights: true,
    dismissRevealTip: vi.fn(),
    dismissQuickActionsTip: vi.fn(),
    ...rest,
  };
}

function renderCards(props: { board: UserBoard; onboarding: ClimbsOnboarding }) {
  return render(<ClimbsListHeaderCards {...props} onOpenBoardDetail={vi.fn()} />);
}

describe('ClimbsListHeaderCards', () => {
  afterEach(() => {
    cleanup();
    authState.isAuthenticated = true;
  });

  it('heads the list with the gym shelf and holds the first-connect card back', () => {
    renderCards({ board: board('gym-1'), onboarding: onboarding({ shelf: true }) });
    expect(screen.getByTestId('gym-picks-shelf').textContent).toBe('2 picks');
    expect(screen.queryByTestId('first-connect-card')).toBeNull();
  });

  it('heads the list with the Climb later shelf and holds the first-connect card back', () => {
    renderCards({ board: board(null), onboarding: onboarding({ climbLaterShelf: true }) });
    expect(screen.getByTestId('climb-later-shelf').textContent).toBe('3 fit');
    expect(screen.queryByTestId('first-connect-card')).toBeNull();
  });

  it('draws the gym arrival card first, then both shelves when both are due, Climb later first', () => {
    const { container } = renderCards({
      board: board('gym-1'),
      onboarding: onboarding({ climbLaterShelf: true, shelf: true }),
    });
    const shown = [...container.querySelectorAll('[data-testid]')].map((node) => node.getAttribute('data-testid'));
    expect(shown).toEqual(['gym-arrival-card', 'climb-later-shelf', 'gym-picks-shelf']);
  });

  it('does not mount the first-connect card while the Climb later shelf may still turn up', () => {
    renderCards({ board: board(null), onboarding: onboarding({ climbLaterPending: true }) });
    expect(screen.queryByTestId('climb-later-shelf')).toBeNull();
    expect(screen.queryByTestId('first-connect-card')).toBeNull();
  });

  it('brings the first-connect card back once the shelf is hidden', () => {
    renderCards({ board: board('gym-1'), onboarding: onboarding({ shelf: false }) });
    expect(screen.queryByTestId('gym-picks-shelf')).toBeNull();
    expect(screen.getByTestId('first-connect-card').textContent).toBe('Tension Board 2');
  });

  it('draws neither the shelf nor the first-connect card while the picks have not answered', () => {
    renderCards({ board: board('gym-1'), onboarding: onboarding({ pending: true }) });
    expect(screen.queryByTestId('gym-picks-shelf')).toBeNull();
    expect(screen.queryByTestId('first-connect-card')).toBeNull();
  });

  it('draws the reveal tip only when the onboarding hook lets it through', () => {
    renderCards({ board: board('gym-1'), onboarding: onboarding({ shelf: false, showRevealTip: true }) });
    expect(screen.getByTestId('tip').textContent).toBe('mobile.onboarding.boardRevealTip');
  });

  it('gives a signed-in climber on a gym board the instruction card', () => {
    renderCards({ board: board('gym-1'), onboarding: onboarding() });
    expect(screen.getByTestId('first-connect-card').getAttribute('data-presentation')).toBe('instruction');
  });

  it("keeps today's connect card on the climber's own board", () => {
    renderCards({ board: board(null), onboarding: onboarding() });
    expect(screen.getByTestId('first-connect-card').getAttribute('data-presentation')).toBe('connect');
  });

  it("keeps today's connect card for a signed-out climber on a gym board", () => {
    authState.isAuthenticated = false;
    renderCards({ board: board('gym-1'), onboarding: onboarding() });
    expect(screen.getByTestId('first-connect-card').getAttribute('data-presentation')).toBe('connect');
  });
});
