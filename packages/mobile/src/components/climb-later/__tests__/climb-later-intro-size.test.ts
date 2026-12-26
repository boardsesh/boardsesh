// @vitest-environment jsdom
import { act, cleanup, renderHook } from '@testing-library/react';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import type { LayoutChangeEvent } from 'react-native';
import { SUPPORTED_LOCALES } from '@boardsesh/i18n';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const phone = vi.hoisted(() => ({ os: 'ios', width: 402, height: 874, top: 62, bottom: 34, fontScale: 1 }));
vi.mock('react-native', () => ({
  Platform: {
    get OS() {
      return phone.os;
    },
    Version: '26.5',
  },
  StyleSheet: { create: (styles: unknown) => styles },
  useWindowDimensions: () => ({ width: phone.width, height: phone.height, fontScale: phone.fontScale }),
}));
vi.mock('react-native-safe-area-context', () => ({ useSafeAreaInsets: () => ({ top: phone.top }) }));
vi.mock('../../../hooks/use-window-bottom-inset', () => ({ useWindowBottomInset: () => phone.bottom }));
vi.mock('../../../theme/tokens', () => ({ spacing: { 6: 24 } }));
vi.mock('../../SheetTopBar', () => ({ SHEET_TOP_BAR_HEIGHT: 56 }));

import { useClimbLaterIntroHeading, useClimbLaterIntroSize } from '../use-climb-later-intro-size';

const LARGEST_TEXT = 3.571;
const FRESH = { ...phone };
const page = (height: number, width = 402) => ({ nativeEvent: { layout: { width, height } } }) as LayoutChangeEvent;
const opened = (height: number, width?: number) => {
  const { result } = renderHook(useClimbLaterIntroSize);
  act(() => result.current.onPageLayout(page(height, width)));
  return result;
};

beforeEach(() => void Object.assign(phone, FRESH));
afterEach(cleanup);

describe('how high the sheet opens', () => {
  it('is as high as its text, under the drag handle and the bar', () => {
    const result = opened(500);
    // 20 for the handle, 56 for the bar. The 34 of the home indicator are in the page, and iOS adds them itself.
    expect(result.current.snapPoints).toEqual([20 + 56 + 500 - 34]);
    expect(result.current.bottomInset).toBe(34);
  });

  it('follows its text, and always has one height', () => {
    const { result } = renderHook(useClimbLaterIntroSize);
    expect(result.current.snapPoints).toEqual(['50%']);
    act(() => result.current.onPageLayout(page(500.4)));
    expect(result.current.snapPoints).toEqual([543]);
    // An iPad's card is narrower than its window, so the lines wrap again once it is up.
    act(() => result.current.onPageLayout(page(560)));
    expect(result.current.snapPoints).toEqual([602]);
  });

  it('shows all of a long text on the smallest phone', () => {
    Object.assign(phone, { width: 375, height: 667, top: 20, bottom: 0 });
    expect(opened(474).current.snapPoints).toEqual([550]);
  });

  it('stops at the large height, where the text scrolls', () => {
    // 90% of 874 - 62 - 24.
    expect(opened(633).current.snapPoints).toEqual([675]);
    expect(opened(634).current.snapPoints).toEqual(['90%']);
    expect(opened(1400).current.snapPoints).toEqual(['90%']);
  });

  it('stays at the large height when the text takes a line less there', () => {
    const result = opened(640);
    act(() => result.current.onPageLayout(page(618)));
    expect(result.current.snapPoints).toEqual(['90%']);
  });

  it.each([
    ['the text size', { fontScale: 0.823 }],
    ['the width of the window', { width: 440 }],
    ['the height of the window', { height: 956 }],
  ])('is as high as its text again after a change of %s', (_what, change) => {
    const { result, rerender } = renderHook(useClimbLaterIntroSize);
    act(() => result.current.onPageLayout(page(640)));
    Object.assign(phone, change);
    rerender();
    act(() => result.current.onPageLayout(page(500)));
    expect(result.current.snapPoints).toEqual([542]);
  });

  it.each([0, 40])('does not size itself by a page that is still %i wide', (width) => {
    const result = opened(2000, width);
    expect(result.current.snapPoints).toEqual(['50%']);
    act(() => result.current.onPageLayout(page(500)));
    expect(result.current.snapPoints).toEqual([542]);
  });

  it('leaves Android to fit the sheet itself', () => {
    phone.os = 'android';
    expect(opened(500).current.snapPoints).toEqual(['50%']);
  });
});

const title = (locale: string): string =>
  JSON.parse(readFileSync(join(__dirname, '../../../../../shared/i18n/locales', locale, 'common.json'), 'utf8'))
    .climbLater.intro.title;
const heading = (text: string) => renderHook(() => useClimbLaterIntroHeading(text)).result.current;

describe.each([...SUPPORTED_LOCALES])('the heading in %s', (locale) => {
  it('keeps the name on one line at normal text size, on the smallest phone too', () => {
    phone.width = 375;
    expect(heading(title(locale))).toBe(title(locale));
  });

  it.runIf(locale !== 'zh-CN')('may break the name where it is wider than the sheet', () => {
    Object.assign(phone, { width: 320, fontScale: LARGEST_TEXT });
    expect(heading(title(locale))).not.toContain('\u00A0');
    expect(heading(title(locale))).toBe(title(locale).replaceAll('\u00A0', ' '));
  });
});

it('goes by the width of the card on an iPad, not of its window', () => {
  Object.assign(phone, { width: 1194, fontScale: LARGEST_TEXT });
  expect(heading(title('fr'))).not.toContain('\u00A0');
});
