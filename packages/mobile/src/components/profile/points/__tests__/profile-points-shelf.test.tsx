// @vitest-environment jsdom
// The Profile's Points shelf (#8409): each look drawn from the Your points
// fixtures under the "Points" title and a caption saying who sees it (none on a
// public account until visitors can see the rung), nothing
// until the first answer, nothing when the flag is off or the read failed, and
// every way in opening Your points.
import { FIRST_RUNG_AT } from '@boardsesh/contribution-points';
import type { ContributionStanding } from '@boardsesh/graphql/operations';
import enContributions from '@boardsesh/i18n/locales/en-US/contributions.json';
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import i18next from 'i18next';
import { createElement, type ReactNode } from 'react';
import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest';

type Props = Record<string, unknown> & { children?: ReactNode; testID?: string };

const i18n = vi.hoisted(() => ({ t: (key: string) => key }));
const state = vi.hoisted(() => ({
  standing: undefined as ContributionStanding | null | undefined,
  isFetching: false,
  standingUserIds: [] as Array<string | undefined>,
  historyEnabled: [] as boolean[],
  pushed: [] as unknown[],
  isPrivate: undefined as boolean | undefined,
  tracked: [] as Array<[string, Record<string, unknown> | undefined]>,
}));

vi.mock('react-native', () => ({
  Platform: { OS: 'ios', select: (choices: Record<string, unknown>) => choices.ios ?? choices.default },
  PlatformColor: (name: string) => name,
  DynamicColorIOS: (appearances: { light: string }) => appearances.light,
  View: ({ children, testID, accessibilityLabel }: Props) =>
    createElement('div', { 'data-testid': testID, 'aria-label': accessibilityLabel }, children),
  StyleSheet: { create: (styles: unknown) => styles, hairlineWidth: 1 },
}));
vi.mock('react-i18next', () => ({
  useTranslation: () => ({ t: i18n.t, i18n: { language: 'en-GB' } }),
}));
vi.mock('../../../../providers/theme-provider', () => ({ useTheme: () => ({ systemColors: {} }) }));
vi.mock('../../../ShelfHeader', () => ({
  SHELF_SECTION_GAP: 28,
  SHELF_HEADER_CONTENT_GAP: 8,
  ShelfHeader: ({
    title,
    caption,
    action,
  }: {
    title: string;
    caption?: string;
    action?: { label: string; onPress: () => void };
  }) =>
    createElement(
      'header',
      null,
      createElement('h2', null, title),
      caption ? createElement('p', { 'data-testid': 'shelf-caption' }, caption) : null,
      action ? createElement('button', { 'data-testid': 'see-all', onClick: action.onPress }, action.label) : null,
    ),
}));
vi.mock('../../../InsetGroupedList', () => ({
  InsetGroupedList: ({ children }: Props) => createElement('section', null, children),
  insetGroupedRowStyles: { row: {}, text: {} },
}));
vi.mock('../../../InsetGroupedCell', () => ({
  InsetGroupedCell: ({ children }: Props) => createElement('section', null, children),
}));
vi.mock('../../../PressableSurface', () => ({
  PressableSurface: ({ children, testID, accessibilityLabel, onPress }: Props & { onPress?: () => void }) =>
    createElement(
      'button',
      { 'data-testid': testID, 'aria-label': accessibilityLabel as string, onClick: onPress },
      children,
    ),
}));
vi.mock('../../../Text', () => ({ Text: ({ children }: Props) => createElement('span', null, children) }));
vi.mock('../../../Icon', () => ({ Icon: ({ name }: { name: string }) => createElement('i', { 'data-icon': name }) }));
vi.mock('../../../contributions/PointsProgressTrack', () => ({
  PointsProgressTrack: ({ fraction }: { fraction: number }) =>
    createElement('div', { 'data-testid': 'track', 'data-fraction': fraction }),
}));
vi.mock('../../../contributions/ContributionGroupRow', () => ({
  ContributionGroupRow: ({ row }: { row: { key: string; title: string } }) =>
    createElement('div', { 'data-testid': `history-${row.key}` }, row.title),
}));
vi.mock('../../../contributions/use-contribution-points', () => ({
  useContributionStanding: (userId: string | undefined) => {
    state.standingUserIds.push(userId);
    return { data: state.standing, isFetching: state.isFetching };
  },
  useContributionHistory: (_userId: string | undefined, enabled: boolean) => {
    state.historyEnabled.push(enabled);
    return { groups: enabled ? STORY_POPULATED_GROUPS : [] };
  },
}));
vi.mock('../../../../lib/graphql/hooks/use-privacy', () => ({
  usePrivacySettings: () => ({ data: state.isPrivate === undefined ? undefined : { isPrivate: state.isPrivate } }),
}));
vi.mock('../../../../lib/routing/scoped-navigation', () => ({
  useScopedRouter: () => ({ push: (href: unknown) => state.pushed.push(href) }),
}));
vi.mock('../../../../lib/analytics', () => ({
  track: (name: string, properties?: Record<string, unknown>) => state.tracked.push([name, properties]),
}));

import {
  STORY_EMPTY_STANDING,
  STORY_NEW_CLIMBER_STANDING,
  STORY_POPULATED_GROUPS,
  STORY_STANDING,
  TEMP_POINTS_SHELF_LOOK_OPTIONS,
} from '../../../../dev/fixtures/contributions';
import { ProfilePointsShelf } from '../ProfilePointsShelf';
import { ProfilePointsShelfView } from '../ProfilePointsShelfView';

beforeAll(async () => {
  const instance = i18next.createInstance();
  await instance.init({
    lng: 'en-US',
    resources: { 'en-US': { contributions: enContributions } },
    defaultNS: 'contributions',
    interpolation: { escapeValue: false },
  });
  i18n.t = (key: string, options?: Record<string, unknown>) => instance.t(key, options);
});

afterEach(() => {
  cleanup();
  state.standing = undefined;
  state.isFetching = false;
  state.standingUserIds = [];
  state.historyEnabled = [];
  state.pushed = [];
  state.tracked = [];
  state.isPrivate = undefined;
});

function renderView(
  look: (typeof TEMP_POINTS_SHELF_LOOK_OPTIONS)[number],
  standing = STORY_STANDING,
  { isPrivate, visibleToOthers }: { isPrivate?: boolean; visibleToOthers?: boolean } = {},
) {
  const onOpen = vi.fn();
  render(
    createElement(ProfilePointsShelfView, {
      look,
      standing,
      recentGroups: STORY_POPULATED_GROUPS,
      isPrivate,
      visibleToOthers,
      onOpen,
    }),
  );
  return onOpen;
}

describe('ProfilePointsShelfView', () => {
  it('A: "Points", then one row with the rung, the points to the next one and the track, opening Your points', () => {
    const onOpen = renderView('compact');
    expect(screen.getByRole('heading').textContent).toBe('Points');
    const row = screen.getByTestId('profile-points-rung-row');
    expect(row.textContent).toContain('Rung 4');
    expect(row.textContent).toContain('260 points · 240 to Rung 5');
    expect(row.getAttribute('aria-label')).toBe('Rung 4, 260 points, 240 to Rung 5. Opens your points.');
    expect(row.querySelector('[data-icon="chevron.right"]')).not.toBeNull();
    expect(screen.getByTestId('track').getAttribute('data-fraction')).toBe(String(10 / 250));
    expect(screen.queryByTestId('profile-points-recent')).toBeNull();
    fireEvent.click(row);
    fireEvent.click(screen.getByTestId('see-all'));
    expect(onOpen).toHaveBeenCalledTimes(2);
  });

  it('B: the rung row, then the two newest history rows from the screen', () => {
    renderView('recent');
    const recent = screen.getByTestId('profile-points-recent');
    expect(recent.textContent).toContain('Rung 4');
    expect(recent.textContent).toContain('Crimpy Boi');
    expect(recent.textContent).toContain('4 first sends');
    expect(recent.querySelectorAll('[data-testid^="history-"]')).toHaveLength(2);
  });

  it('C: rung, points and this month as figures, with no track', () => {
    const onOpen = renderView('figures');
    const figures = screen.getByTestId('profile-points-figures');
    expect(figures.textContent).toBe('4Rung260Points+79This month');
    expect(screen.queryByTestId('track')).toBeNull();
    fireEvent.click(figures);
    expect(onOpen).toHaveBeenCalledTimes(1);
  });

  it('says only you see it on a private account, in every look', () => {
    for (const look of TEMP_POINTS_SHELF_LOOK_OPTIONS) {
      renderView(look, STORY_STANDING, { isPrivate: true });
      expect(screen.getByRole('heading').textContent).toBe('Points');
      expect(screen.getByTestId('shelf-caption').textContent).toBe('Only you see this');
      cleanup();
    }
  });

  // No visitor can see the rung until the public read ships, so a public account is not told it is shown.
  it('captions a public account only once visitors can see the rung', () => {
    renderView('compact');
    expect(screen.queryByTestId('shelf-caption')).toBeNull();
    cleanup();
    renderView('compact', STORY_STANDING, { visibleToOthers: true });
    expect(screen.getByTestId('shelf-caption').textContent).toBe('Shown on your profile');
    cleanup();
    renderView('compact', STORY_STANDING, { isPrivate: true, visibleToOthers: true });
    expect(screen.getByTestId('shelf-caption').textContent).toBe('Only you see this');
  });

  it('says what earns points to a climber with none yet, over an empty track', () => {
    renderView('compact', STORY_EMPTY_STANDING);
    const row = screen.getByTestId('profile-points-rung-row');
    expect(row.textContent).toContain(`First rung at ${FIRST_RUNG_AT} points`);
    expect(row.textContent).toContain('Sends, ratings and beta videos earn points');
    expect(screen.getByTestId('track').getAttribute('data-fraction')).toBe('0');
  });

  it('counts what is left to the first rung below it', () => {
    renderView('compact', STORY_NEW_CLIMBER_STANDING);
    const row = screen.getByTestId('profile-points-rung-row');
    expect(row.textContent).toContain(`First rung at ${FIRST_RUNG_AT} points`);
    expect(row.textContent).toContain(`12 points · ${FIRST_RUNG_AT - 12} to go`);
  });

  it('draws nothing without a standing: no answer yet, flag off or a failed read', () => {
    const { rerender } = render(createElement(ProfilePointsShelfView, { standing: undefined, onOpen: vi.fn() }));
    expect(screen.queryByTestId('profile-points-shelf')).toBeNull();
    rerender(createElement(ProfilePointsShelfView, { standing: null, onOpen: vi.fn() }));
    expect(screen.queryByTestId('profile-points-shelf')).toBeNull();
  });
});

describe('ProfilePointsShelf', () => {
  it('captions the shelf from your privacy settings, with no public caption until visitors see it', () => {
    state.standing = STORY_STANDING;
    const { rerender } = render(createElement(ProfilePointsShelf, { userId: 'climber-1' }));
    expect(screen.queryByTestId('shelf-caption')).toBeNull();
    state.isPrivate = true;
    rerender(createElement(ProfilePointsShelf, { userId: 'climber-1', look: 'compact' }));
    expect(screen.getByTestId('shelf-caption').textContent).toBe('Only you see this');
  });

  it('reads as public until your settings answer once visitors can see the rung', () => {
    state.standing = STORY_STANDING;
    const { rerender } = render(createElement(ProfilePointsShelf, { userId: 'climber-1', visibleToOthers: true }));
    expect(screen.getByTestId('shelf-caption').textContent).toBe('Shown on your profile');
    state.isPrivate = true;
    rerender(createElement(ProfilePointsShelf, { userId: 'climber-1', visibleToOthers: true, look: 'compact' }));
    expect(screen.getByTestId('shelf-caption').textContent).toBe('Only you see this');
  });

  it('opens Your points from See all and reports the tap as the points section', () => {
    state.standing = STORY_STANDING;
    render(createElement(ProfilePointsShelf, { userId: 'climber-1' }));
    expect(state.standingUserIds).toContain('climber-1');
    fireEvent.click(screen.getByTestId('see-all'));
    expect(state.pushed).toEqual(['/contributions']);
    expect(state.tracked).toEqual([['Profile Section Tapped', { section: 'points', own: true }]]);
  });

  it('reads the history only for look B', () => {
    state.standing = STORY_STANDING;
    render(createElement(ProfilePointsShelf, { userId: 'climber-1' }));
    expect(state.historyEnabled.every((enabled) => !enabled)).toBe(true);
    cleanup();
    state.historyEnabled = [];
    render(createElement(ProfilePointsShelf, { userId: 'climber-1', look: 'recent' }));
    expect(state.historyEnabled.every(Boolean)).toBe(true);
    expect(screen.getByTestId('profile-points-recent').textContent).toContain('Crimpy Boi');
  });

  // A flag-off climber's first read answers null: no header or placeholder at any point, so nothing below moves.
  it('draws nothing while the first read runs and nothing when it answers null', () => {
    state.isFetching = true;
    const { container, rerender } = render(createElement(ProfilePointsShelf, { userId: 'climber-1' }));
    expect(container.innerHTML).toBe('');
    state.isFetching = false;
    state.standing = null;
    rerender(createElement(ProfilePointsShelf, { userId: 'climber-1', look: 'compact' }));
    expect(container.innerHTML).toBe('');
  });

  it('draws nothing after a failed first read, and shows a kept standing through a refetch', () => {
    state.isFetching = true;
    const { container, rerender } = render(createElement(ProfilePointsShelf, { userId: 'climber-1' }));
    state.isFetching = false;
    rerender(createElement(ProfilePointsShelf, { userId: 'climber-1', look: 'compact' }));
    expect(container.innerHTML).toBe('');
    state.standing = STORY_STANDING;
    state.isFetching = true;
    rerender(createElement(ProfilePointsShelf, { userId: 'climber-1' }));
    expect(screen.getByTestId('profile-points-rung-row').textContent).toContain('Rung 4');
  });
});
