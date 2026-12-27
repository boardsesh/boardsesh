// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { useEffect, type ReactNode } from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';

// The mock-ups of the 3.0 Post and Crop screens draw with no account and no server, as the story app does.
vi.mock('react-native', async () => (await import('./fake-native')).reactNative);
vi.mock('react-native-reanimated', async () => ({
  ...(await import('../../video-compare/__tests__/fake-reanimated')).reanimated,
  default: { View: (await import('./fake-native')).Box },
}));
vi.mock('react-native-gesture-handler', async () => (await import('./fake-gestures')).gestureHandler);
vi.mock('react-native-safe-area-context', () => ({ useSafeAreaInsets: () => ({ top: 47, bottom: 34 }) }));
vi.mock('expo-image', () => ({
  Image: ({ onDisplay }: { onDisplay?: () => void }) => {
    useEffect(() => onDisplay?.(), [onDisplay]);
    return null;
  },
}));
vi.mock('posthog-react-native', () => ({
  PostHogMaskView: ({ children }: { children?: ReactNode }) => <div data-testid="masked">{children}</div>,
}));
vi.mock('react-i18next', async () => (await import('./english')).reactI18next);
vi.mock('../../../dev/stories/use-story-photos', () => {
  const photos = ['one', 'two', 'three'];
  return { useStoryPhotos: () => photos };
});
vi.mock('../../../hooks/use-grade-format', () => ({ useGradeFormat: () => ({ formatGrade: () => 'V6' }) }));
vi.mock('../../../lib/haptics', () => ({ hapticSelection: () => {} }));
vi.mock('../../../providers/theme-provider', () => ({
  useTheme: () => ({ systemColors: {}, brandColors: {} }),
  AlwaysDark: ({ children }: { children: ReactNode }) => children,
}));
vi.mock('../../create-climb/use-create-climb-presentation', () => ({ useCreateClimbPresentation: () => 'cover' }));
vi.mock('../../Stepper', () => ({
  Stepper: ({ label, value }: { label: string; value: number }) => `${label} ${value}`,
}));
vi.mock('../../SheetTopBar', async () => (await import('../../../test/sheet-top-bar-stub')).sheetTopBarModule);
vi.mock('../../Icon', async () => (await import('./fake-native')).controls.Icon);
vi.mock('../../InsetGroupedActionRow', async () => (await import('./fake-native')).controls.InsetGroupedActionRow);
vi.mock('../../InsetGroupedList', async () => (await import('./fake-native')).controls.InsetGroupedList);
vi.mock('../../PressableSurface', async () => (await import('./fake-native')).controls.PressableSurface);
vi.mock('../../ReadableColumn', async () => (await import('./fake-native')).controls.ReadableColumn);
vi.mock('../../SegmentedControl', async () => (await import('./fake-native')).controls.SegmentedControl);
vi.mock('../../Text', async () => (await import('./fake-native')).controls.Text);

import { buildStoryRegistry } from '../../../dev/stories/registry-core';
import crop from '../Crop.stories';
import post from '../PostSend.stories';
import { CropView } from '../CropView';
import { LogAndBoardRow, type LogAndBoardRowProps } from '../LogAndBoardRow';
import { CLIMB_LOGS } from '../../../dev/fixtures/climb-logs';
import { HOME_WALL } from '../../../dev/fixtures/videos';

const registry = buildStoryRegistry([
  { path: 'video-post/Crop.stories.tsx', module: crop },
  { path: 'video-post/PostSend.stories.tsx', module: post },
]);

afterEach(cleanup);

describe('the mock-ups of Post and Crop', () => {
  it.each([
    ['crop--landscape', 'Drag to move, pinch to zoom'],
    ['post-send--one', 'Sent in 4 · 40° · Everyone can watch'],
    ['post-send--one', 'Kilter Fullride · Blochaus'],
    ['post-send--new-log', 'New log · 40° · Everyone can watch'],
    ['post-send--new-log', 'FlashSentAttempt'],
    ['post-send--no-board', ' · Which board?'],
    ['post-send--home-wall', 'Garage 40 · Climbers only see Kilter Board'],
    ['post-send--several', 'Leave this one out'],
    ['post-send--last', 'Post 3'],
  ])('%s shows "%s"', (id, words) => {
    const onReady = vi.fn();
    const onError = vi.fn();
    render(<>{registry.find((story) => story.id === id)?.story.render({ onReady, onError })}</>);
    expect(document.body.textContent).toContain(words);
    expect(onReady).toHaveBeenCalled();
    expect(onError).not.toHaveBeenCalled();
  });
});

describe('the log and the board in one row', () => {
  const spoken = (board: LogAndBoardRowProps['board']) => {
    render(
      <LogAndBoardRow
        on={{ kind: 'log', log: CLIMB_LOGS[0] }}
        audience="Everyone can watch"
        board={board}
        onPress={() => {}}
      />,
    );
    return screen.getByTestId('post-place').getAttribute('aria-label') ?? '';
  };

  it('says only the log and the time when no board has the climb', () => {
    const words = spoken(null);
    expect(words).toMatch(/^Sent in 4 · 40° · Everyone can watch, /);
    expect(words).not.toContain('board');
    expect(words.trimEnd()).not.toMatch(/·$/);
  });

  it('says when nobody can tell yet who sees the name of the board', () => {
    const board = { ...HOME_WALL, seenBy: null };
    expect(spoken({ board, boardName: 'kilter' })).toContain('Garage 40 · Shows on your video if its gym is public');
  });
});

describe('the crop', () => {
  const open = (first = { x: 0.5, y: 0.5, zoom: 1 }) => {
    const onDone = vi.fn();
    render(
      <CropView aspect={16 / 9} first={first} onCancel={() => {}} onDone={onDone}>
        {null}
      </CropView>,
    );
    const press = (name: string) => fireEvent.click(screen.getByRole('button', { name }));
    const done = () => {
      press('Done');
      return onDone.mock.lastCall?.[0];
    };
    return { press, done };
  };

  it('moves and zooms with the buttons', () => {
    const { press, done } = open();
    press('Zoom in');
    expect(done().zoom).toBeCloseTo(1.06);
    press('Show more on the right');
    expect(done().x).toBeGreaterThan(0.5);
  });

  it('never leaves a bar: it can’t be zoomed out past the frame', () => {
    const { press, done } = open();
    press('Zoom out');
    press('Show more at the top');
    expect(done()).toEqual({ x: 0.5, y: 0.5, zoom: 1 });
  });

  it('hides the video from recordings', () => {
    open();
    expect(screen.getByTestId('masked')).toBeTruthy();
  });
});
