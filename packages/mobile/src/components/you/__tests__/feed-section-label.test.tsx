// @vitest-environment jsdom
import { describe, it, expect, vi } from 'vitest';
import { render } from '@testing-library/react';
import { createElement, type ReactNode } from 'react';

// FeedSectionLabel takes its type from the UI variant, not Platform.OS, as SectionHeader does:
// footnote semibold in secondaryLabel on Liquid Glass, titleSmall (14/500) in onSurfaceVariant
// on Material. Sentence case on both.
const ctrl = vi.hoisted(() => ({ variant: 'liquidGlass' as 'liquidGlass' | 'material' }));

vi.mock('react-native', () => ({
  View: ({ children }: { children?: ReactNode }) => createElement('div', null, children),
  StyleSheet: { create: (styles: unknown) => styles },
  Platform: { OS: 'android' },
  PlatformColor: (name: string) => name,
}));
vi.mock('../../Text', () => ({
  Text: ({
    children,
    color,
    variant,
    accessibilityRole,
    style,
  }: {
    children?: ReactNode;
    color?: string;
    variant?: string;
    accessibilityRole?: string;
    style?: Array<{ fontWeight?: string } | undefined>;
  }) =>
    createElement(
      'span',
      {
        'data-color': color,
        'data-variant': variant,
        'data-weight': style?.[0]?.fontWeight,
        'data-role': accessibilityRole,
      },
      children,
    ),
}));
vi.mock('../../../providers/theme-provider', () => ({
  useTheme: () => ({
    variant: ctrl.variant,
    systemColors: { secondaryLabel: 'secondaryLabel' },
    m3: { onSurfaceVariant: 'onSurfaceVariant' },
  }),
}));

import { FeedSectionLabel } from '../FeedSectionLabel';

describe('FeedSectionLabel', () => {
  it.each([
    ['liquidGlass', 'footnote', '600', 'secondaryLabel'],
    ['material', 'subheadline', '500', 'onSurfaceVariant'],
  ] as const)('is a sentence-case header on %s', (variant, textVariant, weight, color) => {
    ctrl.variant = variant;
    const { getByText } = render(createElement(FeedSectionLabel, { label: 'Today' }));
    expect(Object.fromEntries(Object.entries(getByText('Today').dataset))).toEqual({
      variant: textVariant,
      weight,
      color,
      role: 'header',
    });
  });
});
