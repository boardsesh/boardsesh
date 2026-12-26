// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import type { Climb } from '@boardsesh/queue';
import { climbLaterStore } from '@boardsesh/climb-actions';

const mocks = vi.hoisted(() => ({
  toggle: vi.fn(),
  run: vi.fn((action: () => void) => action()),
  segments: ['(tabs)'],
}));
vi.mock('react-i18next', () => ({ useTranslation: () => ({ t: (key: string) => key }) }));
vi.mock('expo-router', () => ({ useSegments: () => mocks.segments }));
vi.mock('../../../hooks/use-climb-later-taps', () => ({ useClimbLaterTaps: () => ({ toggle: mocks.toggle }) }));
vi.mock('../../../hooks/use-climb-target-availability', () => ({ useRunAvailableClimbAction: () => mocks.run }));
vi.mock('../../../lib/climb-later/climb-later-session', () => ({}));
vi.mock('../../../providers/theme-provider', () => ({
  useTheme: () => ({ brandColors: { primary: 'violet' }, systemColors: { secondaryLabel: 'grey' } }),
}));
vi.mock('../MiniPlayerIconButton', () => ({
  WIDE_SECONDARY_GLYPH_SIZE: 19,
  MiniPlayerIconButton: (props: {
    iconName: string;
    iconColor?: string;
    accessibilityLabel: string;
    selected: boolean;
    disabled?: boolean;
    onPress: () => void;
  }) => (
    <button
      type="button"
      aria-label={props.accessibilityLabel}
      aria-pressed={props.selected}
      data-icon={props.iconName}
      data-color={props.iconColor}
      disabled={props.disabled}
      onClick={props.onPress}
    />
  ),
}));

import { MiniPlayerClimbLaterButton } from '../MiniPlayerClimbLaterButton';

const climb = { uuid: 'crimp', name: 'Crimp Line', boardType: 'tension', mirrored: true } as unknown as Climb;
const board = { boardName: 'tension', layoutId: 10, sizeId: 6, setIds: '12,13', angle: 35 };
const button = () => screen.getByRole('button', { name: 'climbLater.title' });
const TARGET = { boardType: 'tension', climbUuid: 'crimp', angle: 35, isMirror: true };

beforeEach(() => {
  vi.clearAllMocks();
  mocks.segments = ['(tabs)'];
  climbLaterStore.replaceAll([], climbLaterStore.getWriteStamp());
});
afterEach(() => {
  cleanup();
  climbLaterStore.reset();
});

describe('MiniPlayerClimbLaterButton', () => {
  it('saves the climb on the bar, on its board, at the angle and the way round it is up', () => {
    render(<MiniPlayerClimbLaterButton climb={climb} climbBoard={board} size={44} wideLayout={false} />);
    fireEvent.click(button());
    expect(mocks.toggle).toHaveBeenCalledExactlyOnceWith(TARGET, 'player', { quiet: false, climbName: climb.name });
    expect(mocks.run).toHaveBeenCalledOnce();
  });

  it('shows a saved climb filled, in violet', () => {
    climbLaterStore.replaceAll([{ ...TARGET, savedAt: '2026-01-01' }], climbLaterStore.getWriteStamp());
    render(<MiniPlayerClimbLaterButton climb={climb} climbBoard={board} size={44} wideLayout />);
    expect(button().dataset).toMatchObject({ icon: 'saved.fill', color: 'violet' });
    expect(button().getAttribute('aria-pressed')).toBe('true');
  });

  it('fills for a tap made while the list still loads', () => {
    climbLaterStore.reset();
    render(<MiniPlayerClimbLaterButton climb={climb} climbBoard={board} size={44} wideLayout />);
    expect(button().getAttribute('aria-pressed')).toBe('false');
    act(() => void climbLaterStore.beginToggle(TARGET, { ...TARGET, savedAt: '2026-01-01' }));
    expect(button().getAttribute('aria-pressed')).toBe('true');
    expect(button().dataset.icon).toBe('saved.fill');
  });

  it('stays where it was on a server without Climb later, greyed out', () => {
    climbLaterStore.markUnsupported();
    render(<MiniPlayerClimbLaterButton climb={climb} climbBoard={board} size={44} wideLayout />);
    fireEvent.click(button());
    expect(button()).toHaveProperty('disabled', true);
    expect(mocks.toggle).not.toHaveBeenCalled();
  });

  it('says nothing in a toast while a tablet has the player over it', () => {
    mocks.segments = ['play'];
    render(<MiniPlayerClimbLaterButton climb={climb} climbBoard={board} size={44} wideLayout />);
    expect(button().dataset).toMatchObject({ icon: 'save', color: 'grey' });
    fireEvent.click(button());
    expect(mocks.toggle).toHaveBeenCalledExactlyOnceWith(TARGET, 'player', { quiet: true, climbName: climb.name });
  });
});
