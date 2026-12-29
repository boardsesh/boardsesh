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
vi.mock('../../SheetTopBar', async () => (await import('../../../test/sheet-top-bar-stub')).sheetTopBarModule);
vi.mock('../../Icon', async () => (await import('./fake-native')).controls.Icon);
vi.mock('../../ActivityIndicator', async () => (await import('./fake-native')).controls.ActivityIndicator);
vi.mock('../../InlineSheetError', async () => (await import('./fake-native')).controls.InlineSheetError);
vi.mock('../../InsetGroupedActionRow', async () => (await import('./fake-native')).controls.InsetGroupedActionRow);
vi.mock('../../InsetGroupedList', async () => (await import('./fake-native')).controls.InsetGroupedList);
vi.mock('../../PressableSurface', async () => (await import('./fake-native')).controls.PressableSurface);
vi.mock('../../ReadableColumn', async () => (await import('./fake-native')).controls.ReadableColumn);
vi.mock('../../SegmentedControl', async () => (await import('./fake-native')).controls.SegmentedControl);
vi.mock('../../Text', async () => (await import('./fake-native')).controls.Text);

import { buildStoryRegistry } from '../../../dev/stories/registry-core';
import post from '../PostSend.stories';
import approved from '../ApprovedSends.stories';
import { LogAndBoardRow, type LogAndBoardRowProps } from '../LogAndBoardRow';
import { STORY_CLIMBS } from '../../../dev/fixtures/climbs';
import { CLIMB_LOGS } from '../../../dev/fixtures/climb-logs';
import { HOME_WALL } from '../../../dev/fixtures/videos';

const registry = buildStoryRegistry([
  { path: 'video-post/PostSend.stories.tsx', module: post },
  { path: 'video-post/ApprovedSends.stories.tsx', module: approved },
]);

const nobody = { onReady: () => {}, onError: () => {} };
afterEach(cleanup);

describe('the stories of Post', () => {
  it('keeps Post available before and after dismissing the reminder', () => {
    const found = registry.find(({ id }) => id === 'post-send--captioned');
    render(<>{found?.story.render(nobody)}</>);
    expect(screen.getByText('Climb name on screen?')).toBeTruthy();
    expect(screen.getByText(/one continuous take/)).toBeTruthy();
    const postButton = () => screen.getByRole('button', { name: 'Post' }) as HTMLButtonElement;
    expect(postButton().disabled).toBe(false);
    fireEvent.click(screen.getByRole('button', { name: 'Dismiss footage reminder' }));
    expect(screen.queryByText('Climb name on screen?')).toBeNull();
    expect(postButton().disabled).toBe(false);
  });

  it.each([
    ['post-send--one', 'Sent in 4 · 40° · Everyone can watch'],
    ['post-send--one', 'Kilter Fullride · Blochaus'],
    ['post-send--new-log', 'New log · 40° · Everyone can watch'],
    ['post-send--new-log', 'FlashSendAttempt'],
    ['post-send--no-board', ' · Which board?'],
    ['post-send--home-wall', 'Garage 40 · Climbers only see Kilter Board'],
    ['post-send--loading', 'Whoever can see your log'],
    ['post-send--logs-failed', 'Your logs didn’t load. Check your signal.'],
    ['post-send--being-saved', 'being saved'],
    ['post-send--no-boards', 'Sent in 4 · 40°'],
    ['post-send--followers', 'Only your followers can watch'],
    ['post-send--only-me', 'Only you can watch'],
    ['post-send--several', 'Leave this one out'],
    ['post-send--several', '1 of 3 to check'],
    ['post-send--first-to-check', '1 of 2 to check'],
    ['post-send--first-to-check', 'We couldn’t check its log and board. Take a look.'],
    ['post-send--only-one-to-check', '1 to check'],
    ['post-send--only-one-to-check', 'No matching log. Check where it goes.'],
    ['post-send--only-one-to-check', 'Post 3'],
    ['post-send--needs-crop', 'Needs a crop.'],
    ['post-send--needs-trim', 'Over 60 seconds. Pick the part.'],
    ['post-send--changed-in-photos', 'Changed in Photos. Check it.'],
    ['approved-sends--asking', '3 left to post'],
    ['approved-sends--asking', 'Kilter Fullride · Blochaus'],
    ['approved-sends--after-no', 'Post 3'],
    ['approved-sends--log-changed', 'Check this video again.'],
    ['post-send--last', 'Post 3'],
    ['post-send--long', '1:00'],
    ['post-send--long-send', 'This post skips 14 seconds at the start of your saved trim.'],
    ['post-send--not-cropped', 'crop'],
    ['post-send--narrow-several', 'Next'],
  ])('%s shows "%s"', (id, words) => {
    const onReady = vi.fn();
    const onError = vi.fn();
    render(<>{registry.find((story) => story.id === id)?.story.render({ onReady, onError })}</>);
    expect(document.body.textContent).toContain(words);
    expect(onReady).toHaveBeenCalled();
    expect(onError).not.toHaveBeenCalled();
  });

  it.each([
    ['post-send--one-coming', STORY_CLIMBS[0].name, 'cancel'],
    ['post-send--several-coming', 'Post', 'cancel'],
    ['post-send--session-coming', 'Post', 'close'],
  ])('%s waits under "%s"', (id, title, wayOut) => {
    render(<>{registry.find((story) => story.id === id)?.story.render({ onReady: vi.fn(), onError: vi.fn() })}</>);
    expect(screen.getByTestId('sheet-top-bar-title').textContent).toBe(title);
    expect(screen.getByTestId('sheet-top-bar-leading').getAttribute('data-kind')).toBe(wayOut);
  });

  it('updates the missing footage as the posting window slides across the saved clip', () => {
    const found = registry.find(({ id }) => id === 'post-send--long-send');
    render(<>{found?.story.render({ onReady: () => {}, onError: () => {} })}</>);
    const tap = (name: string) => fireEvent.click(screen.getByRole('button', { name }));
    tap('double tap: post-end');
    tap('End, 0.1 seconds earlier');
    expect(
      screen.getByText('This post skips 14 seconds at the start and 0.1 seconds at the end of your saved trim.'),
    ).toBeTruthy();
    tap('End, 0.1 seconds later');
    expect(screen.getByText('This post skips 14 seconds at the start of your saved trim.')).toBeTruthy();
    tap('End, 0.1 seconds later');
    expect(screen.getByText('This post includes parts outside your saved trim.')).toBeTruthy();
    expect(screen.queryByText(/This post skips/)).toBeNull();
  });

  it('covers every story in the files', () => expect(registry).toHaveLength(35));

  it.each([
    ['first-to-check', ['V6 · 40°', '1 of 2 to check · We couldn’t check its log and board. Take a look.']],
    ['long-name', ['V6 · 40°', expect.stringMatching(/^1 of 2 to check · Needs a crop\. We couldn’t/)]],
    ['several', ['V6 · 40°', '1 of 3 to check']],
    ['one', ['V6 · 40°']],
  ])('%s has only the name in its bar, and the rest whole under it', (id, about) => {
    render(<>{registry.find((story) => story.id === `post-send--${id}`)?.story.render(nobody)}</>);
    const lines = screen.getAllByTestId('post-about');
    expect(lines.map((line) => line.textContent)).toEqual(about);
    expect(lines.every((line) => line.dataset.lines === undefined && !line.closest('[data-sheet-top-bar]'))).toBe(true);
    expect(screen.queryByTestId('sheet-top-bar-subtitle')).toBeNull();
    expect(JSON.parse(screen.getByTestId('post-video').dataset.style ?? '{}').minHeight).toBe(240);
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
