// @vitest-environment jsdom
import { render } from '@testing-library/react';
import { createElement, type ReactNode } from 'react';
import { expect, it, vi } from 'vitest';
import { LayeredClimbImage } from '../LayeredClimbImage';

type ViewProps = { children?: ReactNode; collapsable?: boolean; style?: unknown };

vi.mock('react-native', async () => {
  const { flattenStyle } = await import('../../../test/flatten-style');
  return {
    Platform: { OS: 'android' },
    StyleSheet: { create: (styles: unknown) => styles },
    View: ({ children, collapsable, style }: ViewProps) =>
      createElement(
        'div',
        {
          'data-collapsable': collapsable,
          'data-transform': JSON.stringify(flattenStyle(style).transform),
        },
        children,
      ),
  };
});
vi.mock('expo-image', () => ({ Image: () => createElement('img') }));
vi.mock('../../lib/app-visibility', () => ({ useIsAppBackgrounded: () => false }));

it('keeps the Android GPU surface under the same native parent when mirroring either way', () => {
  const liveOverlay = { identity: 'climb', displayed: true, node: <canvas /> };
  const board = (mirrored: boolean) => (
    <LayeredClimbImage
      backgroundPaths={['/bundled/tension.webp']}
      overlayUri={null}
      liveOverlay={liveOverlay}
      mirrored={mirrored}
    />
  );
  const { container, rerender } = render(board(false));
  const stack = container.firstElementChild!;
  const surface = stack.querySelector('canvas');
  expect(surface).not.toBeNull();
  expect(stack.getAttribute('data-collapsable')).toBe('false');

  for (const mirrored of [true, false]) {
    rerender(board(mirrored));
    expect(container.firstElementChild).toBe(stack);
    expect(stack.querySelector('canvas')).toBe(surface);
    expect(stack.getAttribute('data-collapsable')).toBe('false');
    expect(stack.getAttribute('data-transform')).toBe(mirrored ? JSON.stringify([{ scaleX: -1 }]) : null);
  }
});

it('still allows Android to flatten a static board thumbnail', () => {
  const { container } = render(
    <LayeredClimbImage backgroundPaths={['/bundled/tension.webp']} overlayUri="file:///overlay.png" />,
  );
  expect(container.firstElementChild!.getAttribute('data-collapsable')).not.toBe('false');
});
