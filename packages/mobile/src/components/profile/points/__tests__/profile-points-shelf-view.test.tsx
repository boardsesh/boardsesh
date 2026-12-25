// @vitest-environment jsdom
// The Profile's Points shelf as drawn (#8409): one rung row drawn from the Your
// points fixtures under the "Points" title, a caption saying who sees it (none
// on a public account until visitors can see the rung), a still placeholder of
// the row's height while loading that carries the caption the row will, and
// nothing without a standing. The connected shelf is in profile-points-shelf.test.tsx.
import { FIRST_RUNG_AT } from '@boardsesh/contribution-points';
import enContributions from '@boardsesh/i18n/locales/en-US/contributions.json';
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import i18next from 'i18next';
import { createElement, type ReactNode } from 'react';
import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest';

type Props = Record<string, unknown> & { children?: ReactNode; testID?: string };

const i18n = vi.hoisted(() => ({ t: (key: string) => key }));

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

import {
  STORY_EMPTY_STANDING,
  STORY_NEW_CLIMBER_STANDING,
  STORY_STANDING,
} from '../../../../dev/fixtures/contributions';
import { materialTextStyles, textStyles } from '../../../../theme/typography';
import { pointsRungRowHeight } from '../PointsShelfCompact';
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
    expect(screen.queryByTestId('shelf-caption')).toBeNull();
  });

  // The placeholder has no standing to ask, so the caption the row will carry comes in beside it.
  it('captions a public placeholder as shown when told the row will be, and a standing wins once it answers', () => {
    const onOpen = vi.fn();
    const { rerender } = render(
      createElement(ProfilePointsShelfView, {
        standing: undefined,
        loading: true,
        placeholderShownOnProfile: true,
        onOpen,
      }),
    );
    expect(screen.getByTestId('profile-points-placeholder')).toBeTruthy();
    expect(screen.getByTestId('shelf-caption').textContent).toBe('Shown on your profile');
    rerender(
      createElement(ProfilePointsShelfView, {
        standing: { ...STORY_STANDING, shownOnProfile: false },
        placeholderShownOnProfile: true,
        onOpen,
      }),
    );
    expect(screen.queryByTestId('shelf-caption')).toBeNull();
  });

  // The placeholder takes this height, so the answer moves nothing at any text size.
  it('sizes the placeholder like the row: 88 at Large, taller at xLarge and with Material lines', () => {
    expect(pointsRungRowHeight(textStyles, 1, 'ios')).toBe(88);
    expect(pointsRungRowHeight(textStyles, 1.118, 'ios')).toBe(94);
    expect(pointsRungRowHeight(materialTextStyles, 1, 'android')).toBe(90);
  });
});
