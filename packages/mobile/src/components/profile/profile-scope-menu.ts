import type { ProfileBoardCount, ProfilePeriod } from '@boardsesh/profile-stats';
import type { ProfileScopeRequest } from '../../lib/profile-scope-store';
import type { AppMenuAction } from '../AppMenu.types';
import { periodLabel } from './scope-label';

// The hero's one scope pop-up (#8682): the periods with sends, then the boards.
// Pure, so the rows and what each row asks for are tested without a screen.
//
// The check mark follows what is ON SCREEN: the scope the server resolved (a
// month with no sends falls back to all time). Picking a row only changes what
// is asked for; the half not picked (the board when picking a period, the
// period when picking a board) stays as the climber last asked.

/** Past months offered besides this month. Older ones are a year pick away. */
export const PROFILE_SCOPE_MENU_MONTHS = 12;

/** What the page shows, in the menu's terms. */
export type ProfileScopeSelection = {
  period: ProfilePeriod;
  /** `YYYY-MM` for a month. */
  month: string | null;
  year: number | null;
  boardType: string | null;
};

export type ProfileScopeMenuLabels = {
  thisMonth: string;
  thisYear: string;
  allTime: string;
  allBoards: string;
  /** "December 2026". */
  month: (month: string) => string;
  board: (boardType: string) => string;
  /** The capsule with a board chosen: "December 2026 · Kilter". */
  withBoard: (period: string, board: string) => string;
};

export type ProfileScopeMenuInput = {
  selection: ProfileScopeSelection;
  requested: ProfileScopeRequest;
  availableMonths: readonly string[];
  availableYears: readonly number[];
  /** The summary's boards; one row per board type. */
  boards: readonly Pick<ProfileBoardCount, 'boardType'>[];
  /** The viewer's local month, `YYYY-MM`. */
  currentMonth: string;
  labels: ProfileScopeMenuLabels;
};

export type ProfileScopeMenu = {
  /** The capsule's text. */
  label: string;
  actions: AppMenuAction[];
  /** What each row asks for, by `actions` index. */
  choices: ProfileScopeRequest[];
};

function yearOfMonth(month: string): number {
  return Number(month.slice(0, 4));
}

/** What the page shows while an asked-for scope has no answer of its own: the request, defaults filled in. */
export function selectionFromRequest(requested: ProfileScopeRequest, currentMonth: string): ProfileScopeSelection {
  return {
    period: requested.period,
    month: requested.period === 'month' ? (requested.month ?? currentMonth) : null,
    year: requested.period === 'year' ? (requested.year ?? yearOfMonth(currentMonth)) : null,
    boardType: requested.boardType,
  };
}

export function buildProfileScopeMenu({
  selection,
  requested,
  availableMonths,
  availableYears,
  boards,
  currentMonth,
  labels,
}: ProfileScopeMenuInput): ProfileScopeMenu {
  const currentYear = yearOfMonth(currentMonth);
  const actions: AppMenuAction[] = [];
  const choices: ProfileScopeRequest[] = [];
  const keepBoard = { boardType: requested.boardType, layoutId: requested.layoutId };
  const add = (action: AppMenuAction, choice: ProfileScopeRequest) => {
    actions.push(action);
    choices.push(choice);
  };

  const showsMonth = (month: string) => selection.period === 'month' && selection.month === month;
  add(
    { label: labels.thisMonth, selected: showsMonth(currentMonth) },
    { period: 'month', month: null, year: null, ...keepBoard },
  );
  const pastMonths = availableMonths.filter((month) => month !== currentMonth).slice(0, PROFILE_SCOPE_MENU_MONTHS);
  // A month picked from further back stays listed while it is on screen.
  if (selection.period === 'month' && selection.month && selection.month !== currentMonth) {
    if (!pastMonths.includes(selection.month)) {
      pastMonths.push(selection.month);
    }
  }
  for (const month of pastMonths) {
    add(
      { label: labels.month(month), selected: showsMonth(month) },
      { period: 'month', month, year: null, ...keepBoard },
    );
  }

  const showsYear = (year: number) => selection.period === 'year' && selection.year === year;
  add(
    { label: labels.thisYear, selected: showsYear(currentYear), dividerBefore: true },
    { period: 'year', month: null, year: null, ...keepBoard },
  );
  for (const year of availableYears.filter((candidate) => candidate !== currentYear)) {
    add({ label: String(year), selected: showsYear(year) }, { period: 'year', month: null, year, ...keepBoard });
  }
  add(
    { label: labels.allTime, selected: selection.period === 'allTime' },
    { period: 'allTime', month: null, year: null, ...keepBoard },
  );

  const boardTypes = [...new Set(boards.map((board) => board.boardType))];
  if (selection.boardType !== null && !boardTypes.includes(selection.boardType)) {
    boardTypes.push(selection.boardType);
  }
  // One board and none chosen: "All boards" would be the only answer.
  if (boardTypes.length >= 2 || selection.boardType !== null) {
    const keepPeriod = { period: requested.period, month: requested.month, year: requested.year };
    add(
      { label: labels.allBoards, selected: selection.boardType === null, dividerBefore: true },
      { ...keepPeriod, boardType: null, layoutId: null },
    );
    for (const boardType of boardTypes) {
      add(
        { label: labels.board(boardType), selected: selection.boardType === boardType },
        { ...keepPeriod, boardType, layoutId: null },
      );
    }
  }

  const period = periodLabel(selection, { monthWithYear: labels.month, allTime: labels.allTime });
  const label = selection.boardType === null ? period : labels.withBoard(period, labels.board(selection.boardType));
  return { label, actions, choices };
}
