// @vitest-environment jsdom
import { createElement, type ReactNode } from 'react';
import { render } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';

// What the screen reader hears for a Discover card (Discover round 5): the
// cover is hidden from it, so the label carries what the cover prints.
vi.mock('react-native', () => ({
  View: ({ children }: { children?: ReactNode }) => createElement('div', null, children),
  StyleSheet: { create: (styles: unknown) => styles },
  Platform: { OS: 'ios', select: (options: Record<string, unknown>) => options.ios ?? options.default },
  PlatformColor: (name: string) => name,
  DynamicColorIOS: (colors: { dark: string }) => colors.dark,
  PixelRatio: { get: () => 3, getFontScale: () => 1 },
}));
vi.mock('react-i18next', () => ({
  useTranslation: () => ({
    t: (key: string, options?: Record<string, unknown>) => (options ? `${key} ${JSON.stringify(options)}` : key),
    i18n: { language: 'en-US' },
  }),
}));
vi.mock('../../PressableSurface', () => ({
  PressableSurface: ({ children, accessibilityLabel }: { children?: ReactNode; accessibilityLabel?: string }) =>
    createElement('button', { 'aria-label': accessibilityLabel }, children),
}));
vi.mock('../../Text', () => ({
  Text: ({ children }: { children?: ReactNode }) => createElement('span', null, children),
}));
vi.mock('../DiscoverMutedLineText', () => ({ DiscoverMutedLineText: () => null }));
vi.mock('../../../lib/haptics', () => ({ hapticLight: vi.fn() }));
vi.mock('../../../hooks/use-grade-format', () => ({ useGradeFormat: () => ({ gradeFormat: 'v-grade' }) }));
vi.mock('../PlaylistCoverArt', () => ({
  PlaylistCoverArt: () => null,
  gradeCoverAccessibilityLabel: (grade: { range: { line: string } }) => `grades ${grade.range.line}`,
}));

import { PlaylistCard } from '../PlaylistCard';

const noop = () => {};
// Kilter 16 is V3, 24 is V8.
const GRADED = { coverBoardType: 'kilter', coverGradeLow: 16, coverGradeHigh: 24 };

function label(element: ReturnType<typeof createElement>) {
  return render(element).container.querySelector('button')?.getAttribute('aria-label');
}

describe('PlaylistCard label', () => {
  it('reads the grades, the creator once and the stamp', () => {
    expect(
      label(
        createElement(PlaylistCard, {
          name: 'Classics',
          size: 'large',
          coverId: 'p1',
          muted: { grade: null, detail: 'Sam' },
          onPress: noop,
          stampCreatorName: 'Sam',
          stampSaveCount: 24,
          ...GRADED,
        }),
      ),
    ).toBe('Classics, grades V3–V8, save.stampSavedMadeBy {"saves":"24","name":"Sam"}');
  });

  it('reads a Boardsesh list’s angle, which only the cover’s kicker prints', () => {
    expect(
      label(
        createElement(PlaylistCard, {
          name: 'Hidden Gems',
          size: 'large',
          coverId: 'g1',
          muted: { grade: null, detail: null },
          onPress: noop,
          stampSaveCount: 1240,
          ...GRADED,
          coverAngle: 40,
        }),
      ),
    ).toBe('Hidden Gems, grades V3–V8 · 40°, save.stampSaved {"saves":"1,240"}');
  });
});
