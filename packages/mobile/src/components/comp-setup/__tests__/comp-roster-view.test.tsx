// @vitest-environment jsdom
import { describe, it, expect, vi, afterEach } from 'vitest';
import { cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { createElement, type ReactElement, type ReactNode } from 'react';
import type { CompSetupEntrant } from '@boardsesh/graphql/operations/comps';
import { STORY_COMP_CATEGORY } from '../../../dev/fixtures/comps';

type Children = { children?: ReactNode };
type MenuAction = { label: string; disabled?: boolean };

vi.mock('react-native', () => ({
  View: ({ children }: Children) => createElement('div', null, children),
  StyleSheet: { create: (styles: Record<string, unknown>) => styles },
}));
vi.mock('react-i18next', () => ({
  useTranslation: () => ({
    t: (key: string, options?: { name?: string }) => (options?.name ? `${key}:${options.name}` : key),
  }),
}));
vi.mock('@shopify/flash-list', () => ({
  FlashList: ({
    data,
    renderItem,
    ListHeaderComponent,
    ListEmptyComponent,
  }: {
    data: unknown[];
    renderItem: (info: { item: unknown }) => ReactElement;
    ListHeaderComponent: ReactElement;
    ListEmptyComponent: ReactElement;
  }) =>
    createElement(
      'div',
      null,
      ListHeaderComponent,
      data.length > 0 ? data.map((item) => renderItem({ item })) : ListEmptyComponent,
    ),
}));
vi.mock('../../../hooks/use-bottom-chrome-metrics', () => ({
  useBottomChromeMetrics: () => ({ scrollBottomPadding: 0 }),
}));
vi.mock('../../../providers/theme-provider', () => ({ useTheme: () => ({ systemColors: {} }) }));
vi.mock('../../../theme/tokens', () => ({ spacing: { 4: 16 }, borderRadius: { full: 999 } }));
vi.mock('../../gym-page/InsetGroupedCell', () => ({
  InsetGroupedCell: ({ children }: Children) => createElement('div', null, children),
}));
vi.mock('../../gym-page/gym-page-view-model', () => ({ groupedCellPosition: () => 'middle' }));
vi.mock('../../EmptyState', () => ({ EmptyState: ({ title }: { title: string }) => createElement('p', null, title) }));
vi.mock('../../StatusPill', () => ({
  StatusPill: ({ label }: { label: string }) => createElement('span', null, label),
}));
vi.mock('../../Text', () => ({ Text: ({ children }: Children) => createElement('span', null, children) }));
vi.mock('../../board-discovery/board-menu-metrics', () => ({ BOARD_MENU_BUTTON_SIZE: 44 }));
vi.mock('../../AppMenu', () => ({
  AppMenu: ({ actions, onSelectIndex }: { actions: MenuAction[]; onSelectIndex: (index: number) => void }) =>
    createElement(
      'menu',
      null,
      actions.map((action, index) =>
        createElement(
          'button',
          { key: action.label, type: 'button', onClick: () => onSelectIndex(index) },
          action.label,
        ),
      ),
    ),
}));
vi.mock('../../ArtRow', () => ({
  ArtRow: ({
    title,
    status,
    accessory,
    testID,
  }: {
    title: string;
    status?: ReactNode;
    accessory?: ReactNode;
    testID: string;
  }) => createElement('li', { 'data-testid': testID }, title, status, accessory),
}));

import { CompRosterView, rosterPermissions, sortByRunningOrder, type RosterPermissions } from '../CompRosterView';

const DIVISIONS = new Map(STORY_COMP_CATEGORY.divisions.map((division) => [division.uuid, division.name]));
const HOST: RosterPermissions = { canCheckIn: true, canEdit: true, canRemove: true, canShowClaimCode: false };
const JUDGE: RosterPermissions = { canCheckIn: true, canEdit: false, canRemove: false, canShowClaimCode: false };

function renderRoster(permissions: RosterPermissions, entrants: CompSetupEntrant[] = STORY_COMP_CATEGORY.entrants) {
  const onAction = vi.fn();
  render(
    <CompRosterView
      entrants={entrants}
      divisionNames={DIVISIONS}
      permissions={permissions}
      onAction={onAction}
      header={<header>roster header</header>}
    />,
  );
  return onAction;
}

function menuLabels(entrantUuid: string): string[] {
  const row = screen.getByTestId(`comp-roster-entrant-${entrantUuid}`);
  return within(row)
    .queryAllByRole('button')
    .map((button) => button.textContent ?? '');
}

afterEach(cleanup);

describe('CompRosterView', () => {
  it('sorts climbers by running order', () => {
    const reversed = [...STORY_COMP_CATEGORY.entrants].reverse();
    expect(sortByRunningOrder(reversed).map((entrant) => entrant.runningOrder)).toEqual([1, 2, 3, 4, 5]);
  });

  it('gives a host status, order, edit and remove on a middle climber', () => {
    renderRoster(HOST);
    // Mia is registered and second in the order.
    expect(menuLabels('story-entrant-2')).toEqual([
      'roster.checkIn',
      'roster.noShow',
      'menu.moveUp',
      'menu.moveDown',
      'roster.edit',
      'roster.remove',
    ]);
  });

  it('leaves out the status a climber already has, and Move up on the first one', () => {
    renderRoster(HOST);
    // Sam is checked in and first.
    expect(menuLabels('story-entrant-1')).toEqual([
      'roster.noShow',
      'roster.backToRegistered',
      'menu.moveDown',
      'roster.edit',
      'roster.remove',
    ]);
  });

  it('gives a judge only check-in and no-show', () => {
    renderRoster(JUDGE);
    expect(menuLabels('story-entrant-2')).toEqual(['roster.checkIn', 'roster.noShow']);
  });

  it('offers no status change for a climber who withdrew', () => {
    const withdrawn = STORY_COMP_CATEGORY.entrants.map((entrant) =>
      entrant.uuid === 'story-entrant-2' ? { ...entrant, status: 'withdrawn' as const } : entrant,
    );
    renderRoster(JUDGE, withdrawn);
    expect(menuLabels('story-entrant-2')).toEqual([]);
  });

  it('hands the chosen action and climber to the screen', () => {
    const onAction = renderRoster(HOST);
    const row = screen.getByTestId('comp-roster-entrant-story-entrant-2');
    fireEvent.click(within(row).getByRole('button', { name: 'roster.checkIn' }));
    expect(onAction).toHaveBeenCalledWith(expect.objectContaining({ uuid: 'story-entrant-2' }), 'checkIn');
  });

  it('shows the empty state with no climbers', () => {
    renderRoster(HOST, []);
    expect(screen.getByText('roster.emptyTitle')).toBeTruthy();
  });
});

describe('the claim code on the roster', () => {
  const STAFF_AFTER_THE_COMP: RosterPermissions = {
    canCheckIn: false,
    canEdit: false,
    canRemove: false,
    canShowClaimCode: true,
  };

  it('offers a judge the claim code for a climber with no account, after the status changes', () => {
    renderRoster({ ...JUDGE, canShowClaimCode: true });
    expect(menuLabels('story-entrant-2')).toEqual(['roster.checkIn', 'roster.noShow', 'roster.showClaimCode']);
  });

  it('offers no claim code once the entry has an account', () => {
    renderRoster({ ...HOST, canShowClaimCode: true });
    // Ana (the fifth) claimed hers.
    expect(menuLabels('story-entrant-5')).not.toContain('roster.showClaimCode');
  });

  it('still offers it after the category is over, for a late claim, and for a climber who withdrew', () => {
    const withdrawn = STORY_COMP_CATEGORY.entrants.map((entrant) =>
      entrant.uuid === 'story-entrant-2' ? { ...entrant, status: 'withdrawn' as const } : entrant,
    );
    renderRoster(STAFF_AFTER_THE_COMP, withdrawn);
    expect(menuLabels('story-entrant-2')).toEqual(['roster.showClaimCode']);
  });

  it('hands the claim code action and climber to the screen', () => {
    const onAction = renderRoster(STAFF_AFTER_THE_COMP);
    const row = screen.getByTestId('comp-roster-entrant-story-entrant-3');
    fireEvent.click(within(row).getByRole('button', { name: 'roster.showClaimCode' }));
    expect(onAction).toHaveBeenCalledWith(expect.objectContaining({ uuid: 'story-entrant-3' }), 'claimCode');
  });
});

describe('rosterPermissions', () => {
  const live = { status: 'live' as const };
  const finished = { status: 'finished' as const };

  it('lets hosts and judges show a claim code before, during and after the category', () => {
    for (const role of ['host', 'judge'] as const) {
      expect(rosterPermissions(role, true, live).canShowClaimCode).toBe(true);
      expect(rosterPermissions(role, true, finished).canShowClaimCode).toBe(true);
    }
  });

  it('gives no one else a claim code, or any other roster action', () => {
    for (const role of [null, undefined]) {
      expect(rosterPermissions(role, true, live)).toEqual({
        canCheckIn: false,
        canEdit: false,
        canRemove: false,
        canShowClaimCode: false,
      });
    }
  });

  it('shows no claim code once the comp is cancelled', () => {
    expect(rosterPermissions('host', false, live).canShowClaimCode).toBe(false);
  });

  it('keeps check-in open to judges and editing to hosts while the roster is open', () => {
    expect(rosterPermissions('judge', true, live)).toEqual({
      canCheckIn: true,
      canEdit: false,
      canRemove: false,
      canShowClaimCode: true,
    });
    expect(rosterPermissions('host', true, { status: 'draft' })).toEqual({
      canCheckIn: true,
      canEdit: true,
      canRemove: true,
      canShowClaimCode: true,
    });
    expect(rosterPermissions('host', true, finished)).toMatchObject({ canCheckIn: false, canEdit: false });
  });
});
