// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('react-native', async () => (await import('../../video-post/__tests__/fake-native')).reactNative);
vi.mock('react-i18next', async () => (await import('../../video-post/__tests__/english')).reactI18next);
vi.mock('../../../hooks/use-grade-format', () => ({ useGradeFormat: () => ({ formatGrade: () => 'V6' }) }));
vi.mock('../../../lib/haptics', () => ({ hapticSelection: () => {} }));
vi.mock('../../../providers/theme-provider', () => ({
  useTheme: () => ({ systemColors: {}, brandColors: {}, m3: {} }),
}));
vi.mock('../../Button', () => ({
  Button: ({
    title,
    accessibilityLabel,
    onPress,
  }: Record<'title' | 'accessibilityLabel', string> & { onPress: () => void }) => (
    <button aria-label={accessibilityLabel} onClick={onPress}>
      {title}
    </button>
  ),
}));
vi.mock('../../Icon', async () => (await import('../../video-post/__tests__/fake-native')).controls.Icon);
vi.mock(
  '../../PressableSurface',
  async () => (await import('../../video-post/__tests__/fake-native')).controls.PressableSurface,
);
vi.mock('../../Text', async () => (await import('../../video-post/__tests__/fake-native')).controls.Text);

import { SortRow } from '../SortRow';
import type { VideoToSort } from '../your-video';

const VIDEO: VideoToSort = {
  id: 'one',
  climb: { name: 'Left Hand First', boardName: 'kilter', difficulty: '7a/V6', angle: 40 },
  isClimbGuessed: false,
  when: 'Logged at 9:15 PM',
  seconds: 13,
  guess: 'send',
  answer: null,
};
const did = { onOpen: vi.fn(), onPickClimb: vi.fn(), onConfirmClimb: vi.fn(), onAnswer: vi.fn() };
const open = (more: Partial<VideoToSort> = {}) =>
  render(<SortRow video={{ ...VIDEO, ...more }} still={null} {...did} />);
const button = (name: string) => screen.getByRole('button', { name });

beforeEach(() => vi.clearAllMocks());
afterEach(cleanup);

describe('a video to sort', () => {
  it('has two answers without words on them, that a screen reader tells apart', () => {
    open();
    expect(document.body.textContent).not.toMatch(/Attempt|Send/);
    fireEvent.click(button('Attempt, Left Hand First'));
    expect(did.onAnswer).toHaveBeenLastCalledWith('one', 'try');
    fireEvent.click(button('Send, Suggested, Left Hand First'));
    expect(did.onAnswer).toHaveBeenLastCalledWith('one', 'send');
  });

  it('is no guess any more once there is an answer', () => {
    open({ answer: 'try' });
    expect(button('Attempt, Left Hand First').getAttribute('aria-selected')).toBe('true');
    expect(button('Send, Left Hand First').getAttribute('aria-selected')).toBe('false');
  });

  it('asks for a yes first when the climb is only what was lit', () => {
    open({ isClimbGuessed: true });
    expect(screen.queryByTestId('sort-send')).toBeNull();
    fireEvent.click(button('Confirm, Left Hand First'));
    expect(did.onConfirmClimb).toHaveBeenCalledWith('one');
  });

  it('goes to the climbs when nobody knows which one it is', () => {
    open({ climb: null, guess: null });
    fireEvent.click(screen.getByTestId('sort-row'));
    expect(did.onPickClimb).toHaveBeenCalledWith('one');
    expect(did.onOpen).not.toHaveBeenCalled();
  });
});
