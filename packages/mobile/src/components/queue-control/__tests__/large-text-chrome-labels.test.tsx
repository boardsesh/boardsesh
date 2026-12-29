// @vitest-environment jsdom
import { describe, expect, it, vi } from 'vitest';
import { render } from '@testing-library/react';
import { createElement, type ReactNode } from 'react';
import type { Climb } from '@boardsesh/queue';

// Android at 200% text. `maxFontSizeMultiplier` leaves the line height uncapped
// there, so the labels of the fixed-height bars scale both themselves.

vi.mock('react-native', () => ({
  useWindowDimensions: () => ({ width: 411, height: 914, scale: 2.6, fontScale: 2 }),
  Platform: { OS: 'android', select: () => undefined },
  PlatformColor: (name: string) => name,
  DynamicColorIOS: (appearances: { light: string }) => appearances.light,
  StyleSheet: { create: <Styles,>(styles: Styles): Styles => styles },
  View: ({ children }: { children?: ReactNode }) => createElement('div', null, children),
}));
vi.mock('../../../providers/theme-provider', () => ({
  useTheme: () => ({
    systemColors: { label: '#fff' },
    textStyles: {
      title3: { fontSize: 20, lineHeight: 25 },
      subheadline: { fontSize: 15, lineHeight: 20 },
      footnote: { fontSize: 13, lineHeight: 18 },
    },
  }),
}));
vi.mock('../../Text', async () => {
  const { flattenStyle } = await import('../../../../test/flatten-style');
  return {
    Text: ({
      children,
      style,
      allowFontScaling,
    }: {
      children?: ReactNode;
      style?: unknown;
      allowFontScaling?: boolean;
    }) =>
      createElement(
        'span',
        { 'data-system-scaling': String(allowFontScaling ?? true), 'data-style': JSON.stringify(flattenStyle(style)) },
        children,
      ),
  };
});
vi.mock('../../MarqueeText', async () => {
  const { flattenStyle } = await import('../../../../test/flatten-style');
  return {
    MarqueeText: ({
      children,
      textStyle,
      allowFontScaling,
    }: {
      children?: ReactNode;
      textStyle?: unknown;
      allowFontScaling?: boolean;
    }) =>
      createElement(
        'span',
        {
          'data-system-scaling': String(allowFontScaling ?? true),
          'data-style': JSON.stringify(flattenStyle(textStyle)),
        },
        children,
      ),
  };
});
vi.mock('../../DraftChip', () => ({ DraftChip: () => null }));
vi.mock('../AccessoryClimbThumbnail', () => ({ AccessoryClimbThumbnail: () => null }));
vi.mock('../AccessoryConnectionBadge', () => ({ AccessoryConnectionBadge: () => null }));
vi.mock('../mini-player-controls', () => ({ ACCESSORY_LABEL_TRAILING_PADDING: 8, ACCESSORY_THUMBNAIL_GAP: 8 }));
vi.mock('react-native-paper', async () => {
  const { flattenStyle } = await import('../../../../test/flatten-style');
  return {
    Appbar: {
      Action: ({ icon, style }: { icon: () => ReactNode; style?: unknown }) =>
        createElement('button', { 'data-style': JSON.stringify(flattenStyle(style)) }, icon()),
    },
  };
});

import { MATERIAL_MINI_PLAYER_CARD_HEIGHT } from '../../../theme/layout';
import { CHROME_LABEL_MAX_FONT_SCALE } from '../../../theme/typography';
import { MaterialAngleButton } from '../../chrome/MaterialAngleButton';
import { AccessoryClimbLabel } from '../AccessoryClimbLabel';

function styleOf(node: Element | null): Record<string, number | string> {
  return JSON.parse(node?.getAttribute('data-style') ?? '{}') as Record<string, number | string>;
}

describe('fixed-height bars on Android at 200% text', () => {
  it('fits the MiniPlayer’s name and byline in the card, line heights included', () => {
    const { container } = render(
      <AccessoryClimbLabel
        climb={{ uuid: 'c1', name: 'Moon walk' } as unknown as Climb}
        labelColor="#fff"
        bylineColor="#999"
        byline="V4 · 7.7k sends"
        thumbnailSize={null}
        boardConfig={null}
        connectionBadge={null}
        nameVariant="subheadline"
      />,
    );
    const lines = Array.from(container.querySelectorAll('span'));
    expect(lines.map((line) => line.textContent)).toEqual(['Moon walk', 'V4 · 7.7k sends']);
    expect(lines.every((line) => line.getAttribute('data-system-scaling') === 'false')).toBe(true);
    const height = lines.reduce((total, line) => total + Number(styleOf(line).lineHeight), 0);
    expect(height).toBeCloseTo((20 + 18) * CHROME_LABEL_MAX_FONT_SCALE, 5);
    expect(height).toBeLessThanOrEqual(MATERIAL_MINI_PLAYER_CARD_HEIGHT);
  });

  it('lets the angle action grow past its 48dp circle, so the degree sign is never cut', () => {
    const { container } = render(<MaterialAngleButton angle={40} accessibilityLabel="Angle" onPress={vi.fn()} />);
    expect(container.querySelector('button')?.textContent).toBe('40°');
    expect(styleOf(container.querySelector('button'))).toMatchObject({ width: 'auto', minWidth: 48, flexShrink: 0 });
    expect(styleOf(container.querySelector('span')).fontSize).toBeCloseTo(20 * CHROME_LABEL_MAX_FONT_SCALE, 5);
  });
});
