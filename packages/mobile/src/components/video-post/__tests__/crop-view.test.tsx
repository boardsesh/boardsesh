// @vitest-environment jsdom
//
// Crop by itself, and its stories. What it does to a post is in crop-on-post.test.tsx.
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { useEffect, type ReactNode } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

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
vi.mock('../use-climb-caption', async () => (await import('./fake-native')).controls.ClimbCaption);
vi.mock('../../AppMenu', async () => (await import('./fake-native')).controls.AppMenu);
vi.mock('../../BottomActionBar', async () => (await import('./fake-native')).controls.BottomActionBar);
vi.mock('../../ChromeIconButton', async () => (await import('./fake-native')).controls.ChromeIconButton);
vi.mock('../../NavigationChevron', async () => (await import('./fake-native')).controls.NavigationChevron);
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
import { CropView, type CropViewProps } from '../CropView';
import { fingers, touches } from './fake-gestures';
import { native, resetNative, styleOf } from './fake-native';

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
  type Opened = Partial<Omit<CropViewProps, 'playback'>> & { canPlay?: boolean };
  const open = ({ canPlay = true, ...props }: Opened = {}) => {
    const onDone = vi.fn<(layout: VideoLayout) => void>();
    const onCancel = vi.fn();
    const toggle = vi.fn();
    const page = (changed: Opened = {}) => (
      <CropView
        aspect={16 / 9}
        first={MIDDLE}
        mostZoom={2}
        playback={{ isPlaying: false, canPlay, toggle }}
        onCancel={onCancel}
        onDone={onDone}
        {...props}
        {...changed}
      >
        {null}
      </CropView>
    );
    const { rerender } = render(page());
    const done = () => {
      press('Done');
      const [layout] = onDone.mock.lastCall ?? [];
      if (!layout) {
        throw new Error('Done gave no crop');
      }
      return layout;
    };
    return { done, onDone, onCancel, toggle, change: (changed: Opened) => rerender(page(changed)) };
  };
  const pan = (translationX: number, translationY = 0) =>
    act(() => {
      fingers.pan.onBegin({});
      fingers.pan.onUpdate({ translationX, translationY });
      fingers.pan.onEnd({});
    });
  const pinch = (...scales: number[]) =>
    act(() => {
      fingers.pan.onBegin({});
      fingers.pinch.onBegin({});
      scales.forEach((scale) => fingers.pinch.onUpdate({ scale }));
      fingers.pinch.onEnd({});
    });
  const tapPicture = () => act(() => fingers.tap.onEnd({}));

  describe('with fingers', () => {
    it('follows one, and two', () => {
      const { done } = open();
      pan(100);
      // The video went to the right, so more of its left side shows.
      expect(done().focusX).toBeCloseTo(0.5 - 100 / (400 * (16 / 9) - 225), 3);
      pinch(1.5);
      expect(done().zoom).toBeCloseTo(1.5);
    });

    it('never leaves a bar, however far it is dragged', () => {
      const { done } = open();
      pan(-5000, 5000);
      expect(done()).toEqual({ fit: 'fill', focusX: 1, focusY: 0.5 });
    });

    it('goes no closer than the cutter does', () => {
      const { done } = open({ mostZoom: 1.125 });
      pinch(4);
      expect(done().zoom).toBe(1.125);
    });

    it('only moves a video that has no pixels for a zoom', () => {
      const { done } = open({ mostZoom: 1 });
      expect(document.body.textContent).toContain('Drag to move');
      expect(document.body.textContent).not.toContain('pinch');
      pinch(3);
      expect(done().zoom).toBeUndefined();
    });

    it('does nothing where there is nothing to crop', () => {
      const onMoved = vi.fn();
      const first = { ...MIDDLE, zoom: 1.6 };
      const { done } = open({ canCrop: false, first, onMoved });
      pan(100, 100);
      pinch(0.5);
      expect(done()).toBe(first);
      expect(onMoved).not.toHaveBeenCalled();
    });

    it('says what they do until they have done it', () => {
      open();
      expect(document.body.textContent).toContain('Drag to move, pinch to zoom');
      pan(10);
      expect(document.body.textContent).not.toContain('Drag to move');
    });

    it('has nothing under the video but what it is given', () => {
      open();
      expect(screen.queryAllByRole('button', { name: /^(Zoom|Show more)[^:]*$/ })).toEqual([]);
    });
  });

  describe('with taps', () => {
    beforeEach(() => {
      vi.useFakeTimers({ toFake: ['Date'] });
      vi.setSystemTime(50_000);
    });
    afterEach(() => vi.useRealTimers());

    it('plays at once, and pauses with the next tap', () => {
      const { toggle } = open();
      tapPicture();
      expect(toggle).toHaveBeenCalledTimes(1);
      vi.setSystemTime(51_000);
      tapPicture();
      expect(toggle).toHaveBeenCalledTimes(2);
    });

    it('takes a quick swipe for no tap', () => {
      const { toggle } = open({ canCrop: false });
      touches('crop-picture', {}, { moved: 40 });
      expect(toggle).not.toHaveBeenCalled();
      touches('crop-picture', {}, { moved: 4 });
      expect(toggle).toHaveBeenCalledOnce();
    });

    it('goes back out with two quick ones, and plays on as before', () => {
      const { toggle, done } = open({ first: { ...MIDDLE, zoom: 1.6 } });
      tapPicture();
      vi.setSystemTime(50_200);
      tapPicture();
      expect(toggle).toHaveBeenCalledTimes(2);
      expect(done()).toEqual(MIDDLE);
    });

    it('plays nothing while there is no video, and nothing to crop is nothing to zoom', () => {
      const { toggle, done } = open({ canPlay: false, canCrop: false, first: { ...MIDDLE, zoom: 1.6 } });
      tapPicture();
      tapPicture();
      expect(toggle).not.toHaveBeenCalled();
      expect(done().zoom).toBe(1.6);
    });
  });

  describe('where all of the video may show', () => {
    const whole = (showsAll: boolean) => {
      const onShowAll = vi.fn();
      return { onShowAll, ...open({ showsAll, onShowAll }) };
    };

    it('asks for all of it when they pinch further than what fills the frame', () => {
      const { onShowAll } = whole(false);
      pinch(0.95);
      expect(onShowAll).not.toHaveBeenCalled();
      pinch(0.7);
      expect(onShowAll.mock.calls).toEqual([[true]]);
    });

    it('has nothing to drag while all of it shows', () => {
      const onMoved = vi.fn();
      const { done } = open({ showsAll: true, onShowAll: () => {}, onMoved });
      pan(100);
      expect(done()).toBe(MIDDLE);
      expect(onMoved).not.toHaveBeenCalled();
    });

    it('comes back out of a zoom first', () => {
      const { onShowAll, done } = whole(false);
      pinch(1.8);
      pinch(0.6);
      expect(onShowAll).not.toHaveBeenCalled();
      expect(done().zoom).toBeCloseTo(1.08);
    });

    it('fills the frame when they spread two fingers, once, and goes on with the same two', () => {
      const { onShowAll, change, done } = whole(true);
      expect(document.body.textContent).toContain('Double-tap to fill the frame');
      act(() => {
        fingers.pinch.onBegin({});
        fingers.pinch.onUpdate({ scale: 1.02 });
      });
      expect(onShowAll).not.toHaveBeenCalled();
      act(() => {
        fingers.pinch.onUpdate({ scale: 1.1 });
        fingers.pinch.onUpdate({ scale: 1.2 });
      });
      expect(onShowAll.mock.calls).toEqual([[false]]);
      change({ showsAll: false });
      act(() => {
        fingers.pinch.onUpdate({ scale: 1.4 });
        fingers.pinch.onEnd({});
      });
      expect(done().zoom).toBeCloseTo(1.4);
    });

    it.each([true, false])('turns that around with a double tap (%s)', (showsAll) => {
      const { onShowAll } = whole(showsAll);
      tapPicture();
      tapPicture();
      expect(onShowAll.mock.calls).toEqual([[!showsAll]]);
    });

    it('never asks where the video has to fill the frame', () => {
      const { done } = open();
      pinch(0.5);
      expect(done()).toEqual(MIDDLE);
    });
  });

  describe('without fingers on the video', () => {
    /** What a screen reader and a switch find under Actions. */
    const actions = () =>
      screen
        .getAllByRole('button', { name: /: crop-picture$/ })
        .map(({ textContent }) => textContent?.replace(': crop-picture', ''));
    const take = (name: string) => press(`${name}: crop-picture`);
    const picture = () => screen.getByTestId('crop-picture');

    it('moves and zooms by its actions, and says where that is', () => {
      const { done } = open();
      take('Zoom in');
      expect(done().zoom).toBeCloseTo(1.1);
      take('Show more on the right');
      expect(done().focusX).toBeGreaterThan(0.53);
      take('Show more at the top');
      expect(done().focusY).toBe(0);
      take('Zoom out');
      expect(done()).not.toHaveProperty('zoom');
      expect(native.said).toEqual(['110%', '54% from the left', '0% from the top', '100%']);
      expect(picture().dataset.value).toBe('100%');
    });

    it('has only the actions that do something', () => {
      open({ mostZoom: 1.1 });
      expect(actions()).toEqual(['double tap', 'Show more on the left', 'Show more on the right', 'Zoom in']);
      pan(-5000);
      expect(actions()).toEqual(['double tap', 'Show more on the left', 'Zoom in']);
      take('Zoom in');
      expect(actions()).toEqual([
        'double tap',
        'Show more on the left',
        'Show more on the right',
        'Show more at the top',
        'Show more at the bottom',
        'Zoom out',
      ]);
    });

    it('plays with a double tap, and is a picture until there is a video', () => {
      const { toggle, change } = open();
      expect(picture().dataset.role).toBe('button');
      take('double tap');
      expect(toggle).toHaveBeenCalledOnce();
      change({ canCrop: false });
      expect(actions()).toEqual(['double tap']);
      cleanup();
      open({ canPlay: false });
      expect(picture().dataset.role).toBe('image');
      expect(actions()).not.toContain('double tap');
    });

    it('plays once when the phone sends a double tap as a touch as well', () => {
      const { toggle } = open();
      take('double tap');
      tapPicture();
      expect(toggle).toHaveBeenCalledOnce();
    });

    it('goes from all of the video to a full frame and back', () => {
      const onShowAll = vi.fn();
      const { change } = open({ showsAll: true, onShowAll });
      expect(picture().dataset.value).toBe('All of the video shows.');
      expect(actions()).toEqual(['double tap', 'Zoom in']);
      take('Zoom in');
      expect(onShowAll).toHaveBeenLastCalledWith(false);
      change({ showsAll: false });
      take('Zoom out');
      expect(onShowAll).toHaveBeenLastCalledWith(true);
      expect(native.said).toEqual(['100%', 'All of the video shows.']);
    });
  });

  it('gives back the very same crop when nothing was done, and nothing at all with Cancel', () => {
    const first: VideoLayout = { fit: 'fill', focusX: 0.123456, focusY: 0.5, zoom: 1.2 };
    const { done, onCancel, onDone } = open({ first });
    expect(done()).toBe(first);
    onDone.mockClear();
    pinch(1.2);
    fireEvent.click(screen.getByTestId('sheet-top-bar-leading'));
    expect([onCancel.mock.calls.length, onDone.mock.calls.length]).toEqual([1, 0]);
  });

  it('is on black, like the player', () => {
    open();
    expect(styleOf(screen.getByTestId('crop-stage').parentElement).backgroundColor).toBe('#000');
  });

  it('hides the video from recordings', () => {
    open();
    expect(screen.getByTestId('masked')).toBeTruthy();
  });
});
