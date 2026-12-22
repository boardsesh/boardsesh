// @vitest-environment jsdom
// The Profile's Points shelf (#8409): one rung row drawn from the Your points
// fixtures under the "Points" title and a caption saying who sees it (none on a
// public account until visitors can see the rung), drawn together with the row
// once your privacy settings first answer (captioned from the kept answer until
// then, and never held back again by a refetch), a placeholder before the first
// answer only for a climber whose last answer had points and only on the first
// online attempt, nothing when the flag is off or the read failed, and every way
// in opening Your points.
import { FIRST_RUNG_AT } from '@boardsesh/contribution-points';
import type { ContributionStanding } from '@boardsesh/graphql/operations';
import enContributions from '@boardsesh/i18n/locales/en-US/contributions.json';
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import i18next from 'i18next';
import { createElement, useEffect, useReducer, type ReactNode } from 'react';
import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest';

type Props = Record<string, unknown> & { children?: ReactNode; testID?: string };

const i18n = vi.hoisted(() => ({ t: (key: string) => key }));
const state = vi.hoisted(() => ({
  standing: undefined as ContributionStanding | null | undefined,
  // The standing read as `offlineFirst` TanStack Query reports it.
  fetchStatus: 'idle' as 'idle' | 'fetching' | 'paused',
  standingFailed: false,
  failureCount: 0,
  offline: false,
  standingUserIds: [] as Array<string | undefined>,
  pushed: [] as unknown[],
  isPrivate: undefined as boolean | undefined,
  privacyFetching: false,
  privacyFailed: false,
  privacyUserIds: [] as Array<string | undefined>,
  tracked: [] as Array<[string, Record<string, unknown> | undefined]>,
  hadStanding: false,
  remembered: [] as boolean[],
  wasPrivate: false,
  rememberedPrivate: [] as boolean[],
}));
// The mocked reads re-render their component when the test changes `state`, as a query answering would.
const subscribers = vi.hoisted(() => new Set<() => void>());

function useStateSubscription() {
  const [, rerender] = useReducer((count: number) => count + 1, 0);
  useEffect(() => {
    subscribers.add(rerender);
    return () => {
      subscribers.delete(rerender);
    };
  }, []);
}

function answer(change: () => void) {
  act(() => {
    change();
    subscribers.forEach((rerender) => rerender());
  });
}

vi.mock('react-native', () => ({
  Platform: { OS: 'ios', select: (choices: Record<string, unknown>) => choices.ios ?? choices.default },
  PlatformColor: (name: string) => name,
  DynamicColorIOS: (appearances: { light: string }) => appearances.light,
  View: ({ children, testID, accessibilityLabel }: Props) =>
    createElement('div', { 'data-testid': testID, 'aria-label': accessibilityLabel }, children),
  StyleSheet: { create: (styles: unknown) => styles, hairlineWidth: 1 },
  useWindowDimensions: () => ({ fontScale: 1 }),
}));
vi.mock('react-i18next', () => ({
  useTranslation: () => ({ t: i18n.t, i18n: { language: 'en-GB' } }),
}));
vi.mock('../../../../providers/theme-provider', async () => {
  const { textStyles } = await import('../../../../theme/typography');
  return { useTheme: () => ({ systemColors: {}, textStyles }) };
});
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
  POINTS_PROGRESS_TRACK_BLOCK_HEIGHT: 14,
  PointsProgressTrack: ({ fraction }: { fraction: number }) =>
    createElement('div', { 'data-testid': 'track', 'data-fraction': fraction }),
}));
vi.mock('../../../contributions/use-contribution-points', () => ({
  useContributionStanding: (userId: string | undefined) => {
    useStateSubscription();
    state.standingUserIds.push(userId);
    const query = { data: state.standing, fetchStatus: state.fetchStatus, failureCount: state.failureCount };
    if (state.standing !== undefined) {
      return { ...query, status: 'success' };
    }
    return { ...query, status: state.standingFailed ? 'error' : 'pending' };
  },
}));
vi.mock('../../../../lib/connectivity/use-connectivity', () => ({
  selectEffectiveOffline: (snapshot: { effectiveOffline: boolean }) => snapshot.effectiveOffline,
  useConnectivityField: <Field,>(select: (snapshot: { effectiveOffline: boolean }) => Field) => {
    useStateSubscription();
    return select({ effectiveOffline: state.offline });
  },
}));
vi.mock('../../../../lib/graphql/hooks/use-privacy', () => ({
  // As TanStack Query 5 reports it: a refetch of a read with no data goes back to
  // pending (its `fetchState` clears the error), while `isFetched` stays true
  // once any attempt has answered or failed.
  usePrivacySettings: ({ userId }: { userId?: string } = {}) => {
    useStateSubscription();
    state.privacyUserIds.push(userId);
    const hasData = state.isPrivate !== undefined;
    return {
      data: hasData ? { isPrivate: state.isPrivate } : undefined,
      isPending: !hasData && (state.privacyFetching || !state.privacyFailed),
      isFetched: hasData || state.privacyFailed,
      fetchStatus: state.privacyFetching ? 'fetching' : 'idle',
    };
  },
}));
vi.mock('../../../../lib/profile-summary/points-shelf-memory', () => ({
  readPointsShelfHadStanding: () => state.hadStanding,
  rememberPointsShelfHadStanding: (hadStanding: boolean) => state.remembered.push(hadStanding),
  readPointsShelfWasPrivate: () => state.wasPrivate,
  rememberPointsShelfWasPrivate: (wasPrivate: boolean) => state.rememberedPrivate.push(wasPrivate),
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
  STORY_STANDING,
} from '../../../../dev/fixtures/contributions';
import { materialTextStyles, textStyles } from '../../../../theme/typography';
import { pointsRungRowHeight } from '../PointsShelfCompact';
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
  state.fetchStatus = 'idle';
  state.standingFailed = false;
  state.failureCount = 0;
  state.offline = false;
  state.standingUserIds = [];
  state.pushed = [];
  state.tracked = [];
  state.isPrivate = undefined;
  state.privacyFetching = false;
  state.privacyFailed = false;
  state.privacyUserIds = [];
  state.hadStanding = false;
  state.remembered = [];
  state.wasPrivate = false;
  state.rememberedPrivate = [];
});

function renderView(standing = STORY_STANDING, { isPrivate }: { isPrivate?: boolean } = {}) {
  const onOpen = vi.fn();
  render(createElement(ProfilePointsShelfView, { standing, isPrivate, onOpen }));
  return onOpen;
}

describe('ProfilePointsShelfView', () => {
  it('"Points", then one row with the rung, the points to the next one and the track, opening Your points', () => {
    const onOpen = renderView();
    expect(screen.getByRole('heading').textContent).toBe('Points');
    const row = screen.getByTestId('profile-points-rung-row');
    expect(row.textContent).toContain('Rung 4');
    expect(row.textContent).toContain('260 points · 240 to Rung 5');
    expect(row.getAttribute('aria-label')).toBe('Rung 4, 260 points, 240 to Rung 5. Opens your points.');
    expect(row.querySelector('[data-icon="chevron.right"]')).not.toBeNull();
    expect(screen.getByTestId('track').getAttribute('data-fraction')).toBe(String(10 / 250));
    fireEvent.click(row);
    fireEvent.click(screen.getByTestId('see-all'));
    expect(onOpen).toHaveBeenCalledTimes(2);
  });

  it('says only you see it on a private account', () => {
    renderView(STORY_STANDING, { isPrivate: true });
    expect(screen.getByRole('heading').textContent).toBe('Points');
    expect(screen.getByTestId('shelf-caption').textContent).toBe('Only you see this');
  });

  // A public account is told its rung is shown only when the server says visitors see it.
  it('captions a public account only when the standing says it is shown on the profile', () => {
    renderView({ ...STORY_STANDING, shownOnProfile: false });
    expect(screen.queryByTestId('shelf-caption')).toBeNull();
    cleanup();
    renderView(STORY_STANDING);
    expect(screen.getByTestId('shelf-caption').textContent).toBe('Shown on your profile');
    cleanup();
    renderView(STORY_STANDING, { isPrivate: true });
    expect(screen.getByTestId('shelf-caption').textContent).toBe('Only you see this');
  });

  it('says what earns points to a climber with none yet, over an empty track', () => {
    renderView(STORY_EMPTY_STANDING);
    const row = screen.getByTestId('profile-points-rung-row');
    expect(row.textContent).toContain(`First rung at ${FIRST_RUNG_AT} points`);
    expect(row.textContent).toContain('Sends, ratings and beta videos earn points');
    expect(screen.getByTestId('track').getAttribute('data-fraction')).toBe('0');
  });

  it('counts what is left to the first rung below it', () => {
    renderView(STORY_NEW_CLIMBER_STANDING);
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

  it('holds its place under the title with a still, busy placeholder while loading', () => {
    render(createElement(ProfilePointsShelfView, { standing: undefined, loading: true, onOpen: vi.fn() }));
    expect(screen.getByRole('heading').textContent).toBe('Points');
    expect(screen.getByTestId('profile-points-placeholder')).toBeTruthy();
    expect(screen.queryByTestId('profile-points-rung-row')).toBeNull();
  });

  // The placeholder takes this height, so the answer moves nothing at any text size.
  it('sizes the placeholder like the row: 88 at Large, taller at xLarge and with Material lines', () => {
    expect(pointsRungRowHeight(textStyles, 1, 'ios')).toBe(88);
    expect(pointsRungRowHeight(textStyles, 1.118, 'ios')).toBe(94);
    expect(pointsRungRowHeight(materialTextStyles, 1, 'android')).toBe(90);
  });
});

describe('ProfilePointsShelf', () => {
  it('captions the shelf from your privacy settings, and as shown only when the standing says so', () => {
    state.standing = STORY_STANDING;
    state.isPrivate = true;
    render(createElement(ProfilePointsShelf, { userId: 'climber-1' }));
    expect(screen.getByTestId('shelf-caption').textContent).toBe('Only you see this');
    cleanup();
    state.isPrivate = false;
    render(createElement(ProfilePointsShelf, { userId: 'climber-1' }));
    expect(screen.getByTestId('shelf-caption').textContent).toBe('Shown on your profile');
    cleanup();
    state.standing = { ...STORY_STANDING, shownOnProfile: false };
    render(createElement(ProfilePointsShelf, { userId: 'climber-1' }));
    expect(screen.queryByTestId('shelf-caption')).toBeNull();
  });

  // A caption arriving after the row would push every shelf below it down a line.
  it('waits for your settings before drawing a standing that answered first, then draws row and caption together', () => {
    state.standing = STORY_STANDING;
    state.privacyFetching = true;
    const { container } = render(createElement(ProfilePointsShelf, { userId: 'climber-1' }));
    expect(container.innerHTML).toBe('');
    answer(() => {
      state.privacyFetching = false;
      state.isPrivate = true;
    });
    expect(screen.getByTestId('profile-points-rung-row').textContent).toContain('Rung 4');
    expect(screen.getByTestId('shelf-caption').textContent).toBe('Only you see this');
    expect(state.rememberedPrivate).toEqual([true]);
  });

  // Settings are not kept across a cold start: the caption the placeholder carries is the kept answer's, so nothing below moves.
  it('captions the placeholder from the kept answer while your settings load', () => {
    state.hadStanding = true;
    state.wasPrivate = true;
    state.standing = STORY_STANDING;
    state.privacyFetching = true;
    render(createElement(ProfilePointsShelf, { userId: 'climber-1' }));
    expect(screen.getByTestId('profile-points-placeholder')).toBeTruthy();
    expect(screen.getByTestId('shelf-caption').textContent).toBe('Only you see this');
    answer(() => {
      state.privacyFetching = false;
      state.isPrivate = true;
    });
    expect(screen.queryByTestId('profile-points-placeholder')).toBeNull();
    expect(screen.getByTestId('shelf-caption').textContent).toBe('Only you see this');
  });

  // The profile query answers late on a cold launch, so the shelf starts its settings read by its own id.
  it('starts your settings read by your id, so a standing that answers first never draws without its caption', () => {
    state.wasPrivate = true;
    state.standing = STORY_STANDING;
    state.privacyFetching = true;
    const { container } = render(createElement(ProfilePointsShelf, { userId: 'climber-1' }));
    expect(state.privacyUserIds).toContain('climber-1');
    expect(container.innerHTML).toBe('');
    answer(() => {
      state.privacyFetching = false;
      state.isPrivate = true;
    });
    expect(screen.getByTestId('profile-points-rung-row').textContent).toContain('Rung 4');
    expect(screen.getByTestId('shelf-caption').textContent).toBe('Only you see this');
  });

  it('draws the row as a public account once a settings read fails', () => {
    state.standing = STORY_STANDING;
    state.privacyFetching = true;
    const { container } = render(createElement(ProfilePointsShelf, { userId: 'climber-1' }));
    expect(container.innerHTML).toBe('');
    answer(() => {
      state.privacyFetching = false;
      state.privacyFailed = true;
    });
    expect(screen.getByTestId('profile-points-rung-row').textContent).toContain('Rung 4');
    expect(screen.getByTestId('shelf-caption').textContent).toBe('Shown on your profile');
  });

  // Every app foreground refetches a failed read; the drawn row must not swap back to a placeholder or vanish.
  it('keeps the drawn row through a refetch after a failed settings read', () => {
    state.hadStanding = true;
    state.standing = STORY_STANDING;
    state.privacyFailed = true;
    render(createElement(ProfilePointsShelf, { userId: 'climber-1' }));
    expect(screen.getByTestId('profile-points-rung-row').textContent).toContain('Rung 4');
    answer(() => {
      state.privacyFetching = true;
    });
    expect(screen.getByTestId('profile-points-rung-row').textContent).toContain('Rung 4');
    expect(screen.queryByTestId('profile-points-placeholder')).toBeNull();
  });

  it('captions a failed settings read from the kept answer', () => {
    state.wasPrivate = true;
    state.standing = STORY_STANDING;
    state.privacyFailed = true;
    render(createElement(ProfilePointsShelf, { userId: 'climber-1' }));
    expect(screen.getByTestId('shelf-caption').textContent).toBe('Only you see this');
    expect(state.rememberedPrivate).toEqual([]);
  });

  it('opens Your points from See all and reports the tap as the points section', () => {
    state.standing = STORY_STANDING;
    render(createElement(ProfilePointsShelf, { userId: 'climber-1' }));
    expect(state.standingUserIds).toContain('climber-1');
    fireEvent.click(screen.getByTestId('see-all'));
    expect(state.pushed).toEqual(['/contributions']);
    expect(state.tracked).toEqual([['Profile Section Tapped', { section: 'points', own: true }]]);
  });

  // A flag-off climber's first read answers null: no header or placeholder at any point, so nothing below moves.
  it('draws nothing while the first read runs and nothing when it answers null', () => {
    state.fetchStatus = 'fetching';
    const { container } = render(createElement(ProfilePointsShelf, { userId: 'climber-1' }));
    expect(container.innerHTML).toBe('');
    answer(() => {
      state.fetchStatus = 'idle';
      state.standing = null;
    });
    expect(container.innerHTML).toBe('');
    expect(state.remembered).toEqual([false]);
  });

  // A climber whose last answer had points keeps the shelf's place, so the late answer moves nothing below it.
  it('holds the place while the first read runs when the last answer had points', () => {
    state.hadStanding = true;
    state.fetchStatus = 'fetching';
    render(createElement(ProfilePointsShelf, { userId: 'climber-1' }));
    expect(screen.getByTestId('profile-points-placeholder')).toBeTruthy();
    expect(state.remembered).toEqual([]);
    answer(() => {
      state.fetchStatus = 'idle';
      state.standing = STORY_STANDING;
    });
    expect(screen.queryByTestId('profile-points-placeholder')).toBeNull();
    expect(screen.getByTestId('profile-points-rung-row').textContent).toContain('Rung 4');
    expect(state.remembered).toEqual([true]);
  });

  // `offlineFirst` runs the first read even offline, and a reconnect refetch
  // starts again at pending with no failures: the shelf stays empty through
  // all of it, so nothing below moves until a standing arrives.
  it('draws nothing offline even when the last answer had points, nor on the reconnect refetch', () => {
    state.hadStanding = true;
    state.offline = true;
    state.fetchStatus = 'fetching';
    const { container } = render(createElement(ProfilePointsShelf, { userId: 'climber-1' }));
    expect(container.innerHTML).toBe('');
    answer(() => {
      state.fetchStatus = 'idle';
      state.standingFailed = true;
      state.failureCount = 1;
    });
    expect(container.innerHTML).toBe('');
    answer(() => {
      state.offline = false;
      state.fetchStatus = 'fetching';
      state.standingFailed = false;
      state.failureCount = 0;
    });
    expect(container.innerHTML).toBe('');
    answer(() => {
      state.fetchStatus = 'idle';
      state.standing = STORY_STANDING;
    });
    expect(screen.getByTestId('profile-points-rung-row').textContent).toContain('Rung 4');
  });

  // Online, the first attempt holds the place; once it fails the place goes for good, through retries and refetches.
  it('drops the placeholder when the first attempt fails and never brings it back', () => {
    state.hadStanding = true;
    state.fetchStatus = 'fetching';
    const { container } = render(createElement(ProfilePointsShelf, { userId: 'climber-1' }));
    expect(screen.getByTestId('profile-points-placeholder')).toBeTruthy();
    answer(() => {
      state.failureCount = 1;
    });
    expect(container.innerHTML).toBe('');
    answer(() => {
      state.fetchStatus = 'idle';
      state.standingFailed = true;
    });
    expect(container.innerHTML).toBe('');
    answer(() => {
      state.fetchStatus = 'fetching';
      state.standingFailed = false;
      state.failureCount = 0;
    });
    expect(container.innerHTML).toBe('');
  });

  it('draws nothing after a failed first read, and shows a kept standing through a refetch', () => {
    state.fetchStatus = 'fetching';
    const { container } = render(createElement(ProfilePointsShelf, { userId: 'climber-1' }));
    answer(() => {
      state.fetchStatus = 'idle';
      state.standingFailed = true;
      state.failureCount = 1;
    });
    expect(container.innerHTML).toBe('');
    answer(() => {
      state.standing = STORY_STANDING;
      state.fetchStatus = 'fetching';
    });
    expect(screen.getByTestId('profile-points-rung-row').textContent).toContain('Rung 4');
  });
});
