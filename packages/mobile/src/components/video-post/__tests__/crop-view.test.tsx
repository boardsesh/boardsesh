// @vitest-environment jsdom
//
// Crop by itself, and its stories. What it does to a post is in crop-on-post.test.tsx.
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { useEffect, type ReactNode } from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';

vi.mock('react-native', async () => (await import('./fake-native')).reactNative);
vi.mock('react-native-reanimated', async () => ({
  ...(await import('../../video-compare/__tests__/fake-reanimated')).reanimated,
  default: { View: (await import('./fake-native')).Box },
}));
vi.mock('react-native-gesture-handler', async () => (await import('./fake-gestures')).gestureHandler);
vi.mock('react-native-safe-area-context', () => ({ useSafeAreaInsets: () => ({ top: 47, bottom: 34 }) }));
vi.mock('expo-image', () => ({
  Image: function Photo({ onDisplay }: { onDisplay?: () => void }) {
    // The real one says so once, when it shows.
    useEffect(() => onDisplay?.(), []);
    return null;
  },
}));
vi.mock('posthog-react-native', () => ({
  PostHogMaskView: ({ children }: { children?: ReactNode }) => <div data-testid="masked">{children}</div>,
}));
vi.mock('react-i18next', async () => (await import('./english')).reactI18next);
vi.mock('../../../dev/stories/use-story-photos', () => {
  const photos = ['one.jpg', 'two.jpg', 'three.jpg'];
  return { useStoryPhotos: () => photos };
});
vi.mock('../../../hooks/use-grade-format', () => ({ useGradeFormat: () => ({ formatGrade: () => 'V6' }) }));
vi.mock('../../../hooks/use-keep-awake-while', () => ({ useKeepAwakeWhile: () => {} }));
vi.mock('../../../lib/haptics', () => ({ hapticSelection: () => {} }));
vi.mock('../../../providers/theme-provider', () => ({
  useTheme: () => ({ systemColors: {}, brandColors: { error: 'red' } }),
  AlwaysDark: ({ children }: { children: ReactNode }) => children,
}));
vi.mock('../../create-climb/use-create-climb-presentation', () => ({ useCreateClimbPresentation: () => 'cover' }));
vi.mock('../../highlight-share/StickerPreview', () => ({ StickerPreview: () => null }));
vi.mock('../../Stepper', () => ({ Stepper: () => null }));
vi.mock('../AudienceChoice', () => ({ AudienceChoice: () => null }));
vi.mock('../../RadioGroup', async () => (await import('../../video-player/__tests__/fake-sheets')).sheets.RadioGroup);
vi.mock('../../SheetTopBar', async () => (await import('../../../test/sheet-top-bar-stub')).sheetTopBarModule);
vi.mock('../../ActivityIndicator', async () => (await import('./fake-native')).controls.ActivityIndicator);
vi.mock('../../CardActionRow', async () => (await import('./fake-native')).controls.CardActionRow);
vi.mock('../../Icon', async () => (await import('./fake-native')).controls.Icon);
vi.mock('../../InlineSheetError', async () => (await import('./fake-native')).controls.InlineSheetError);
vi.mock('../../InsetGroupedActionRow', async () => (await import('./fake-native')).controls.InsetGroupedActionRow);
vi.mock('../../InsetGroupedList', async () => (await import('./fake-native')).controls.InsetGroupedList);
vi.mock('../../PressableSurface', async () => (await import('./fake-native')).controls.PressableSurface);
vi.mock('../../ReadableColumn', async () => (await import('./fake-native')).controls.ReadableColumn);
vi.mock('../../SegmentedControl', async () => (await import('./fake-native')).controls.SegmentedControl);
vi.mock('../../Text', async () => (await import('./fake-native')).controls.Text);

import type { VideoLayout } from '@boardsesh/video-edit';
import { buildStoryRegistry } from '../../../dev/stories/registry-core';
import module from '../Crop.stories';
import { CropView } from '../CropView';
import { fingers } from './fake-gestures';
import { native, resetNative } from './fake-native';

const registry = buildStoryRegistry([{ path: 'video-post/Crop.stories.tsx', module }]);
const button = (name: string) => screen.getByRole<HTMLButtonElement>('button', { name });
const press = (name: string) => fireEvent.click(button(name));

afterEach(() => {
  cleanup();
  resetNative();
});

describe('the stories of Crop', () => {
  it.each([
    ['landscape', 'Drag to move, pinch to zoom'],
    ['zoomed', 'Drag to move, pinch to zoom'],
    ['portrait', 'Drag to move, pinch to zoom'],
    ['square', 'Drag to move, pinch to zoom'],
    ['upright', 'Drag to move, pinch to zoom'],
    ['no-zoom', 'Drag to move'],
    ['narrow', 'Drag to move, pinch to zoom'],
    ['posting', 'Left Hand First'],
    ['posting-zoomed', 'Left Hand First'],
  ])('%s shows "%s"', (key, words) => {
    const story = registry.find(({ id }) => id === `crop--${key}`)?.story;
    const onReady = vi.fn();
    render(<>{story?.render({ onReady, onError: () => {} })}</>);
    expect(document.body.textContent).toContain(words);
    expect(onReady).toHaveBeenCalled();
  });

  it('goes from Crop to Post and back, as on the real screen', () => {
    const story = registry.find(({ id }) => id === 'crop--landscape')?.story;
    render(<>{story?.render({ onReady: () => {}, onError: () => {} })}</>);
    press('Done');
    press('Crop');
    expect(document.body.textContent).toContain('Drag to move, pinch to zoom');
  });
});

describe('the crop', () => {
  const MIDDLE: VideoLayout = { fit: 'fill', focusX: 0.5, focusY: 0.5 };
  const open = ({ aspect = 16 / 9, first = MIDDLE, mostZoom = 2 } = {}) => {
    const onDone = vi.fn<(layout: VideoLayout) => void>();
    const onCancel = vi.fn();
    render(
      <CropView aspect={aspect} first={first} mostZoom={mostZoom} onCancel={onCancel} onDone={onDone}>
        {null}
      </CropView>,
    );
    const done = () => {
      press('Done');
      const [layout] = onDone.mock.lastCall ?? [];
      if (!layout) {
        throw new Error('Done gave no crop');
      }
      return layout;
    };
    return { done, onDone, onCancel };
  };

  it('moves and zooms with the buttons, and says how far in it is', () => {
    const { done } = open();
    press('Zoom in');
    expect(done().zoom).toBeCloseTo(1.06);
    expect(native.said).toEqual(['106%']);
    press('Show more on the right');
    expect(done().focusX).toBeGreaterThan(0.5);
    expect(done().focusY).toBeCloseTo(0.5);
  });

  it('follows a finger, and two', () => {
    const { done } = open();
    act(() => {
      fingers.pan.onBegin({});
      fingers.pan.onUpdate({ translationX: 100, translationY: 0 });
      fingers.pan.onEnd({});
    });
    // The video went to the right, so more of its left side shows.
    expect(done().focusX).toBeCloseTo(0.5 - 100 / (400 * (16 / 9) - 225), 3);
    act(() => {
      fingers.pan.onBegin({});
      fingers.pinch.onUpdate({ scale: 1.5 });
      fingers.pinch.onEnd({});
    });
    expect(done().zoom).toBeCloseTo(1.5);
  });

  it('never leaves a bar, however far it is dragged', () => {
    const { done } = open();
    act(() => {
      fingers.pan.onBegin({});
      fingers.pan.onUpdate({ translationX: -5000, translationY: 5000 });
      fingers.pan.onEnd({});
    });
    expect(done()).toEqual({ fit: 'fill', focusX: 1, focusY: 0.5 });
    expect(button('Show more on the right').disabled).toBe(true);
    expect(button('Show more on the left').disabled).toBe(false);
  });

  it('has nothing to press where there is nothing more to see', () => {
    open();
    expect([button('Show more at the top').disabled, button('Show more at the bottom').disabled]).toEqual([true, true]);
    expect([button('Zoom out').disabled, button('Zoom in').disabled]).toEqual([true, false]);
    press('Zoom in');
    expect([button('Show more at the top').disabled, button('Zoom out').disabled]).toEqual([false, false]);
  });

  it('goes no closer than the cutter does', () => {
    const { done } = open({ mostZoom: 1.125 });
    act(() => {
      fingers.pan.onBegin({});
      fingers.pinch.onUpdate({ scale: 4 });
      fingers.pinch.onEnd({});
    });
    expect(done().zoom).toBe(1.125);
    expect(button('Zoom in').disabled).toBe(true);
  });

  it('only moves on a build that can’t zoom', () => {
    const { done } = open({ mostZoom: 1 });
    expect(document.body.textContent).toContain('Drag to move');
    expect(document.body.textContent).not.toContain('pinch');
    expect(screen.queryByRole('button', { name: 'Zoom in' })).toBeNull();
    act(() => {
      fingers.pan.onBegin({});
      fingers.pinch.onUpdate({ scale: 3 });
      fingers.pinch.onEnd({});
    });
    expect(done().zoom).toBeUndefined();
  });

  it('gives back the very same crop when nothing was done, and nothing at all with Cancel', () => {
    const first: VideoLayout = { fit: 'fill', focusX: 0.123456, focusY: 0.5, zoom: 1.2 };
    const { done, onCancel, onDone } = open({ first });
    expect(done()).toBe(first);
    onDone.mockClear();
    press('Zoom in');
    fireEvent.click(screen.getByTestId('sheet-top-bar-leading'));
    expect([onCancel.mock.calls.length, onDone.mock.calls.length]).toEqual([1, 0]);
  });

  it('hides the video from recordings', () => {
    open();
    expect(screen.getByTestId('masked')).toBeTruthy();
  });
});
