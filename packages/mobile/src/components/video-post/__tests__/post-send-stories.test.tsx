// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { useEffect, type ReactNode } from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';

// The stories of Post draw the real page with no account and no server, as the story app does.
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
vi.mock('../../../hooks/use-keep-awake-while', () => ({ useKeepAwakeWhile: () => {} }));
vi.mock('../../../lib/haptics', () => ({ hapticSelection: () => {} }));
vi.mock('../../../providers/theme-provider', () => ({
  useTheme: () => ({ systemColors: {}, brandColors: {} }),
  AlwaysDark: ({ children }: { children: ReactNode }) => children,
}));
vi.mock('../../create-climb/use-create-climb-presentation', () => ({ useCreateClimbPresentation: () => 'cover' }));
vi.mock('../../Stepper', () => ({
  Stepper: ({ label, value }: { label: string; value: number }) => `${label} ${value}`,
}));
vi.mock('expo-router', () => ({ useIsFocused: () => true }));
vi.mock('../use-climb-caption', async () => (await import('./fake-native')).controls.ClimbCaption);
vi.mock('../../AppMenu', async () => (await import('./fake-native')).controls.AppMenu);
vi.mock('../../ArtRow', async () => (await import('./fake-native')).controls.ArtRow);
vi.mock('../../BottomActionBar', async () => (await import('./fake-native')).controls.BottomActionBar);
vi.mock('../../ChromeIconButton', async () => (await import('./fake-native')).controls.ChromeIconButton);
vi.mock('../../NavigationChevron', async () => (await import('./fake-native')).controls.NavigationChevron);
vi.mock('../../SheetTopBar', async () => (await import('../../../test/sheet-top-bar-stub')).sheetTopBarModule);
vi.mock('../../Icon', async () => (await import('./fake-native')).controls.Icon);
vi.mock('../../ActivityIndicator', async () => (await import('./fake-native')).controls.ActivityIndicator);
vi.mock('../../InlineSheetError', async () => (await import('./fake-native')).controls.InlineSheetError);
vi.mock('../../InsetGroupedActionRow', async () => (await import('./fake-native')).controls.InsetGroupedActionRow);
vi.mock('../../InsetGroupedList', async () => (await import('./fake-native')).controls.InsetGroupedList);
vi.mock('../../PressableSurface', async () => (await import('./fake-native')).controls.PressableSurface);
vi.mock('../../ReadableColumn', async () => (await import('./fake-native')).controls.ReadableColumn);
vi.mock('../../SegmentedControl', async () => (await import('./fake-native')).controls.SegmentedControl);
vi.mock('../../TextAction', async () => (await import('./fake-native')).controls.TextAction);
vi.mock('../../Text', async () => (await import('./fake-native')).controls.Text);

import { native, resetNative, styleOf } from './fake-native';
import { buildStoryRegistry } from '../../../dev/stories/registry-core';
import post from '../PostSend.stories';
import approved from '../ApprovedSends.stories';
import { STORY_CLIMBS } from '../../../dev/fixtures/climbs';

const registry = buildStoryRegistry([
  { path: 'video-post/PostSend.stories.tsx', module: post },
  { path: 'video-post/ApprovedSends.stories.tsx', module: approved },
]);

const show = (id: string) => {
  const onReady = vi.fn();
  const onError = vi.fn();
  render(<>{registry.find((story) => story.id === id)?.story.render({ onReady, onError })}</>);
  return { onReady, onError };
};
const words = (testId: string) => screen.queryByTestId(testId)?.textContent ?? null;
afterEach(cleanup);

describe('the stories of Post', () => {
  it.each([
    ['post-send--filed', 'Filed for you. Is this your send?'],
    ['post-send--no-log', 'No matching log'],
    ['post-send--unsure', 'Couldn’t check the log'],
    ['post-send--changed-in-photos', 'Changed in Photos. Check it.'],
    ['post-send--after-attempt', 'Last answer: Attempt'],
    ['post-send--outside-trim', 'This post includes parts outside your saved trim.'],
    ['post-send--needs-trim', 'Drag to pick up to 60 s'],
    ['post-send--not-cropped', 'crop'],
    [
      'approved-sends--one',
      'On a public climb, anyone can watch your beta video and see your name, even if your account is private.',
    ],
    ['approved-sends--mixed', 'Your video can show the board and gym names.'],
    ['approved-sends--no-board', 'Choose board'],
    ['approved-sends--board', 'Kilter Fullride · Blochaus'],
    ['approved-sends--hidden', 'Kilter Board'],
    ['approved-sends--home-wall', 'Garage 40'],
    ['approved-sends--size', 'Kilter Homewall · 10×12 · Full Ride'],
    ['approved-sends--only-sizes', 'Choose board'],
    ['approved-sends--one-wall', 'Kilter Homewall · 10×12 · Full Ride'],
    ['approved-sends--twelve', '+9'],
    ['approved-sends--new-log', 'FlashSendAttempt'],
    ['approved-sends--new-log', 'Tries 3'],
    ['approved-sends--mixed', 'Only your followers see the log'],
    ['approved-sends--log-changed', 'Check this video again.'],
    ['approved-sends--waiting', 'Not posted yet'],
    ['approved-sends--board', 'Posts this trim. Edits in Photos won’t change it.'],
  ])('%s shows "%s"', (id, line) => {
    const { onReady, onError } = show(id);
    expect(document.body.textContent).toContain(line);
    expect(onReady).toHaveBeenCalled();
    expect(onError).not.toHaveBeenCalled();
  });

  it('draws every story in the files', () => {
    expect(registry).toHaveLength(39);
    for (const { story } of registry) {
      const onError = vi.fn();
      render(<>{story.render({ onReady: () => {}, onError })}</>);
      expect(onError).not.toHaveBeenCalled();
      cleanup();
    }
  });

  it.each([
    ['one-coming', STORY_CLIMBS[0].name],
    ['several-coming', 'Post'],
    ['session-coming', 'Post'],
  ])('%s waits under "%s"', (id, title) => {
    show(`post-send--${id}`);
    expect(screen.getByTestId('sheet-top-bar-title').textContent).toBe(title);
    expect(screen.getByTestId('sheet-top-bar-leading').getAttribute('data-kind')).toBe('close');
  });
});

describe('the look at a video', () => {
  it('has its climb, one row of tools and one button, and no other word', () => {
    show('post-send--answered');
    expect(words('sheet-top-bar-title')).toMatch(/^\d of \d$/);
    expect(words('post-caption')).toBe('Left Hand First V6\u00a0·\u00a040°');
    expect([words('post-notice'), words('post-next'), screen.queryByTestId('post-filed')]).toEqual([
      null,
      'Next',
      null,
    ]);
    const footer = screen.getByTestId('post-next').closest('footer');
    expect(footer?.textContent).toBe('Next');
    expect([screen.getByTestId('post-crop'), screen.getByTestId('post-sound')].map((each) => each.textContent)).toEqual(
      ['', ''],
    );
  });

  it('never puts the grade out of sight with large letters: the video gives way instead', () => {
    native.fontScale = 3;
    show('post-send--long-name');
    expect(words('post-caption')).toMatch(/V6\u00a0·\u00a040°$/);
    // Without a height of its own, so nothing under it is pushed off the page.
    expect(styleOf(screen.getByTestId('post-video')).minHeight).toBeUndefined();
    resetNative();
  });

  it('lets its own words grow to twice their size and no further, as the page cannot scroll', () => {
    const largest = (line: string) => screen.getByText(line).getAttribute('data-largest');
    show('post-send--filed');
    expect(largest('Filed for you. Is this your send?')).toBe('2');
    expect(screen.getByTestId('post-caption').querySelector('[data-largest="2"]')?.textContent).toMatch(/V\d+/);
    cleanup();
    show('post-send--needs-trim');
    expect(largest('Drag to pick up to 60 s')).toBe('2');
    cleanup();
    show('post-send--unsure');
    expect(screen.getByTestId('post-notice').querySelector('[data-largest]')?.getAttribute('data-largest')).toBe('2');
  });

  it('says out loud what only a sign shows', () => {
    show('post-send--filed');
    expect(screen.getByTestId('post-caption').getAttribute('aria-label')).toMatch(/°, Filed for you$/);
    expect(screen.getByRole('switch', { name: 'Sound' })).toBeTruthy();
    cleanup();
    show('post-send--needs-crop');
    expect(screen.getByTestId('post-crop').getAttribute('aria-label')).toBe('Crop needed');
    expect(screen.getByTestId('post-crop-dot')).toBeTruthy();
  });

  it.each([
    ['filed', ['It was an attempt', 'Change log', 'Leave this one out']],
    ['answered', ['Change log', 'Leave this one out']],
  ])('%s has what it can do in the menu', (id, rows) => {
    show(`post-send--${id}`);
    expect(screen.getAllByRole('menuitem').map(({ textContent }) => textContent)).toEqual(rows);
  });

  it('takes the button away while there is nothing to go on with', () => {
    show('post-send--waiting');
    expect(screen.getByTestId<HTMLButtonElement>('post-next').disabled).toBe(true);
  });
});

describe('the details before Post', () => {
  it('counts what goes up, in the title and on the button', () => {
    show('approved-sends--mixed');
    expect([words('sheet-top-bar-title'), words('details-post')]).toEqual(['3 sends', 'Post 3']);
    cleanup();
    show('approved-sends--one');
    expect([words('sheet-top-bar-title'), words('details-post')]).toEqual(['1 send', 'Post']);
  });

  it('never makes Post wait for the board', () => {
    show('approved-sends--no-board');
    expect(screen.getByTestId<HTMLButtonElement>('details-post').disabled).toBe(false);
  });

  it('names the climbs of each row when not everybody can watch the same', () => {
    show('approved-sends--mixed');
    expect(screen.getAllByTestId('details-watchers').map((row) => row.getAttribute('aria-label'))).toEqual([
      'Climbers can watch, 2 sends: Left Hand First, Fender Bender',
      'Only your followers see the log, 1 send: Everything Is Better On The Other Side',
    ]);
    expect(screen.getAllByTestId('details-board')).toHaveLength(1);
  });

  it('has a row per board when they were on two walls', () => {
    show('approved-sends--two-walls');
    expect(screen.getAllByTestId('details-board').map((row) => row.getAttribute('aria-label'))).toEqual([
      'Board, Kilter Homewall · 10 by 12 · Full Ride, 2 sends: Left Hand First, Fender Bender',
      'Board, Choose board, 1 send: Everything Is Better On The Other Side',
    ]);
  });

  it('has no row for a board that nobody can pick', () => {
    show('approved-sends--no-boards');
    expect(screen.queryByTestId('details-board')).toBeNull();
  });

  it('has no tries to count for a flash', () => {
    show('approved-sends--new-log');
    fireEvent.click(screen.getByRole('radio', { name: 'Flash' }));
    expect(document.body.textContent).not.toContain('Tries');
  });
});
