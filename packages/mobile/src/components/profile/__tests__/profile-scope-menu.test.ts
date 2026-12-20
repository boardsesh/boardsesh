import { describe, expect, it } from 'vitest';
import { DEFAULT_PROFILE_SCOPE, type ProfileScopeRequest } from '../../../lib/profile-scope-store';
import {
  buildProfileScopeMenu,
  PROFILE_SCOPE_MENU_MONTHS,
  selectionFromRequest,
  type ProfileScopeMenuInput,
} from '../profile-scope-menu';

const LABELS: ProfileScopeMenuInput['labels'] = {
  thisMonth: 'This month',
  thisYear: 'This year',
  allTime: 'All time',
  allBoards: 'All boards',
  month: (month) => `M ${month}`,
  board: (boardType) => boardType.toUpperCase(),
  withBoard: (period, board) => `${period} · ${board}`,
};

function menu(overrides: Partial<ProfileScopeMenuInput> = {}) {
  return buildProfileScopeMenu({
    selection: { period: 'month', month: '2026-12', year: null, boardType: null },
    requested: DEFAULT_PROFILE_SCOPE,
    availableMonths: ['2026-12', '2026-11', '2026-09'],
    availableYears: [2026, 2025],
    boards: [{ boardType: 'kilter' }, { boardType: 'kilter' }, { boardType: 'tension' }],
    currentMonth: '2026-12',
    labels: LABELS,
    ...overrides,
  });
}

describe('buildProfileScopeMenu', () => {
  it('lists this month, past months with sends, this year, past years, all time, then the boards', () => {
    const { actions, label } = menu();
    expect(actions.map((action) => action.label)).toEqual([
      'This month',
      'M 2026-11',
      'M 2026-09',
      'This year',
      '2025',
      'All time',
      'All boards',
      'KILTER',
      'TENSION',
    ]);
    expect(actions.filter((action) => action.dividerBefore).map((action) => action.label)).toEqual([
      'This year',
      'All boards',
    ]);
    expect(actions.filter((action) => action.selected).map((action) => action.label)).toEqual([
      'This month',
      'All boards',
    ]);
    expect(label).toBe('M 2026-12');
  });

  it('checks what the server resolved, not what was asked', () => {
    // Asked for this month, which had no sends: the page shows all time.
    const { actions } = menu({ selection: { period: 'allTime', month: null, year: null, boardType: null } });
    expect(actions.find((action) => action.selected)?.label).toBe('All time');
  });

  it('keeps the board when picking a period, and the asked-for period when picking a board', () => {
    const requested: ProfileScopeRequest = {
      period: 'year',
      month: null,
      year: 2025,
      boardType: 'kilter',
      layoutId: 3,
    };
    const { actions, choices, label } = menu({
      requested,
      selection: { period: 'year', month: null, year: 2025, boardType: 'kilter' },
    });
    const pick = (rowLabel: string) => choices[actions.findIndex((action) => action.label === rowLabel)];
    expect(pick('This month')).toEqual({ period: 'month', month: null, year: null, boardType: 'kilter', layoutId: 3 });
    expect(pick('M 2026-11')).toMatchObject({ month: '2026-11', boardType: 'kilter' });
    expect(pick('TENSION')).toEqual({ period: 'year', month: null, year: 2025, boardType: 'tension', layoutId: null });
    expect(pick('All boards')).toMatchObject({ period: 'year', year: 2025, boardType: null });
    expect(label).toBe('2025 · KILTER');
  });

  it('offers no board rows for one board with none chosen', () => {
    const { actions } = menu({ boards: [{ boardType: 'kilter' }] });
    expect(actions.map((action) => action.label)).not.toContain('All boards');
  });

  it('caps the months, but keeps an older month that is on screen', () => {
    const months = Array.from({ length: 20 }, (_, index) => `2025-${String(index + 1).padStart(2, '0')}`);
    const capped = menu({ availableMonths: months });
    expect(capped.actions.filter((action) => action.label.startsWith('M '))).toHaveLength(PROFILE_SCOPE_MENU_MONTHS);
    const onScreen = menu({
      availableMonths: months,
      selection: { period: 'month', month: '2024-02', year: null, boardType: null },
    });
    expect(onScreen.actions.find((action) => action.selected)?.label).toBe('M 2024-02');
  });
});

describe('selectionFromRequest', () => {
  it('fills this month and this year in for an asked-for default', () => {
    expect(selectionFromRequest(DEFAULT_PROFILE_SCOPE, '2026-12')).toEqual({
      period: 'month',
      month: '2026-12',
      year: null,
      boardType: null,
    });
    expect(selectionFromRequest({ ...DEFAULT_PROFILE_SCOPE, period: 'year' }, '2026-12').year).toBe(2026);
  });
});
