// @vitest-environment jsdom
import { render } from '@testing-library/react';
import type { ReactNode } from 'react';
import { expect, it, vi } from 'vitest';

type ViewProps = { children?: ReactNode; style?: { opacity?: number }; needsOffscreenAlphaCompositing?: boolean };
vi.mock('react-native', () => ({
  StyleSheet: { create: (styles: unknown) => styles },
  View: ({ children, style, needsOffscreenAlphaCompositing }: ViewProps) => (
    <div data-opacity={style?.opacity} data-as-one={needsOffscreenAlphaCompositing}>
      {children}
    </div>
  ),
}));
vi.mock('../../../theme/typography', () => ({ textStyles: {} }));
vi.mock('../../Text', () => ({ Text: ({ children }: { children?: ReactNode }) => <span>{children}</span> }));
vi.mock('../../video-editor/StickerWords', () => ({ ClimbName: () => null, GradeLine: () => null }));

import { Mark } from '../ShareArt';

// Otherwise Android fades each on its own, and the black shadow turns the white letters grey.
it('fades the letters of the mark and their shadow as one', () => {
  const { container } = render(<Mark handle="sam.climbs" />);
  const faded = container.querySelector('[data-opacity]');
  expect(faded?.getAttribute('data-as-one')).toBe('true');
  expect([...(faded?.children ?? [])].map(({ textContent }) => textContent)).toEqual(['Boardsesh', '@sam.climbs']);
});
