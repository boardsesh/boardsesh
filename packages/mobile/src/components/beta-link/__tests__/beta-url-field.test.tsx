// @vitest-environment jsdom
import { cleanup, render, screen } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';

vi.mock('react-native', async () => (await import('../../video-post/__tests__/fake-native')).reactNative);
vi.mock('react-i18next', async () => (await import('../../video-post/__tests__/english')).reactI18next);
vi.mock('../../../providers/theme-provider', () => ({ useTheme: () => ({ systemColors: {}, brandColors: {} }) }));
vi.mock('../../Text', () => ({ Text: () => null }));
vi.mock('../../sheet-scroll-into-view', () => ({ useSheetScrollIntoView: () => null }));
vi.mock('../../AccessibleBottomSheetTextInput', () => ({
  AccessibleBottomSheetTextInput: ({ style }: { style: object[] }) => (
    <input
      data-style={JSON.stringify(Object.assign({}, ...style))}
      data-line={'lineHeight' in Object.assign({}, ...style)}
    />
  ),
}));

import { native, resetNative, styleOf } from '../../video-post/__tests__/fake-native';
import { BetaUrlField } from '../BetaUrlField';

afterEach(() => {
  cleanup();
  resetNative();
});

it.each([
  [1, 50],
  [3, 94],
])('is as high as one line of its letters, at %f', (fontScale, height) => {
  native.fontScale = fontScale;
  render(<BetaUrlField value="" invalid={false} placeholder="Paste" onChangeText={vi.fn()} onSubmit={vi.fn()} />);
  const field = screen.getByRole('textbox');
  expect(styleOf(field).minHeight).toBe(height);
  // Set to nothing, over the body style's: with a line height the words sit at the bottom.
  expect(field.getAttribute('data-line')).toBe('true');
  expect(styleOf(field).lineHeight).toBeUndefined();
});
