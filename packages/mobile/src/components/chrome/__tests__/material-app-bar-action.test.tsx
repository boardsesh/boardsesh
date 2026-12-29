// @vitest-environment jsdom
import { describe, expect, it, vi } from 'vitest';
import { render } from '@testing-library/react';
import { createElement } from 'react';

const state = vi.hoisted(() => ({ props: {} as Record<string, unknown> }));

vi.mock('react-native', () => ({ StyleSheet: { create: (styles: unknown) => styles } }));
vi.mock('react-native-paper', () => ({
  Appbar: {
    Action: (props: Record<string, unknown>) => {
      state.props = props;
      return null;
    },
  },
}));

import { MaterialAppBarAction } from '../MaterialAppBarAction';

/** Paper's own icon button: a 40dp box with a 6dp margin on each side. */
const PAPER_PITCH = 40 + 2 * 6;

describe('MaterialAppBarAction', () => {
  it('draws a 48dp target at the pitch Paper lays icons out on', () => {
    render(createElement(MaterialAppBarAction, { icon: 'magnify', onPress: vi.fn() }));
    const style = Object.assign({}, ...[state.props.style].flat(3)) as {
      width: number;
      height: number;
      margin: number;
    };
    expect(style).toMatchObject({ width: 48, height: 48 });
    expect(style.width + 2 * style.margin).toBe(PAPER_PITCH);
  });

  // Paper's Appbar hands its icon colour only to children with this name.
  it('keeps the display name Paper looks for', () => {
    expect(MaterialAppBarAction.displayName).toBe('Appbar.Action');
  });
});
