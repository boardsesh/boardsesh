// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import type { ReactNode } from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';

// Noon, before the stories are read: their log is from two hours ago, and just after midnight that is yesterday.
vi.hoisted(() => vi.useFakeTimers({ toFake: ['Date'], now: new Date(2026, 5, 22, 12) }));

// The stories draw the real views with no account, no queue and no server, as the story app does.
vi.mock('react-native', async () => {
  const { reactNative } = await import('./fake-native');
  const Image = { getSize: (_uri: string, found: () => void) => found() };
  return { ...reactNative, Image };
});
vi.mock('react-native-reanimated', async () => ({
  ...(await import('../../video-compare/__tests__/fake-reanimated')).reanimated,
  default: { View: (await import('./fake-native')).Box },
}));
vi.mock('react-native-gesture-handler', async () => (await import('./fake-gestures')).gestureHandler);
vi.mock('react-native-safe-area-context', () => ({ useSafeAreaInsets: () => ({ top: 47, bottom: 34 }) }));
vi.mock('expo-image', () => ({ Image: () => null }));
vi.mock('posthog-react-native', () => ({
  PostHogMaskView: ({ children }: { children?: ReactNode }) => <div>{children}</div>,
}));
vi.mock('react-i18next', async () => (await import('./english')).reactI18next);
vi.mock('../../../hooks/use-grade-format', () => ({ useGradeFormat: () => ({ formatGrade: () => 'V6' }) }));
vi.mock('../../../hooks/use-unsaved-sheet-guard', () => ({
  useUnsavedSheetGuard: ({ onClose }: { onClose: () => void }) => ({ requestClose: onClose }),
}));
vi.mock('../../../hooks/use-keep-awake-while', () => ({ useKeepAwakeWhile: () => {} }));
vi.mock('../../../lib/haptics', () => ({ hapticSelection: () => {} }));
vi.mock('../../../providers/theme-provider', () => ({
  useTheme: () => ({ systemColors: {}, brandColors: { error: 'red' } }),
  AlwaysDark: ({ children }: { children: ReactNode }) => children,
}));
vi.mock('../../beta-link/use-beta-link-form', () => ({
  useBetaLinkForm: () => {
    throw new Error('A story has no server to send a link to');
  },
}));
vi.mock('../../beta-link/BetaUrlField', () => ({
  BetaUrlField: ({ placeholder }: { placeholder: string }) => <input aria-label={placeholder} />,
}));
vi.mock('../../create-climb/use-create-climb-presentation', () => ({ useCreateClimbPresentation: () => 'cover' }));
vi.mock('../../highlight-share/StickerPreview', () => ({ StickerPreview: () => null }));
vi.mock('../../ModalSheet', () => ({
  ModalSheet: function ModalSheet({ header, children, onPresented }: Record<'header' | 'children', ReactNode> & Open) {
    useEffect(() => onPresented?.(), [onPresented]);
    return (
      <div role="dialog">
        {header}
        {children}
      </div>
    );
  },
}));
vi.mock('../../Stepper', () => ({
  Stepper: ({ label, value }: { label: string; value: number }) => `${label} ${value}`,
}));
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

import { useEffect } from 'react';
import { buildStoryRegistry } from '../../../dev/stories/registry-core';
import module from '../PostVideoScreen.stories';

type Open = { onPresented?: () => void };

const registry = buildStoryRegistry([{ path: 'video-post/PostVideoScreen.stories.tsx', module }]);

afterEach(cleanup);

describe('the stories of posting a video', () => {
  it.each([
    ['getting', 'Getting your video from Photos'],
    ['last-one', 'Still copying your last video'],
    // The board stands above who can watch.
    ['post', 'Kilter Fullride · BlochausShows on your videoEveryone can watch this'],
    ['home-wall', 'Garage 40Climbers only see Kilter BoardEveryone can watch this'],
    ['crew-board', 'Training room · BlochausClimbers without access only see Kilter BoardEveryone can watch this'],
    ['no-board', 'Which board?OptionalEveryone can watch this'],
    ['post', 'Sent in 4 · 40°Today, '],
    ['new-log', ' · Goes in your logbook when you postFlashSentAttemptTries 1'],
    ['only-me-log', 'Only you can watch this on Left Hand First.Same as your log.'],
    ['followers-log', 'Only your followers can watch this on Left Hand First.Same as your log.'],
    ['no-logbook-yet', 'Whoever can see your log can watch this on Left Hand First'],
    ['logs', 'New logSent in 4 · 40°6 tries, no send · 40°Flash · 45°'],
    ['many-logs', 'Show older logs'],
    ['logs-offline', 'Try again'],
    ['change-log', 'Which log?'],
    ['boards', 'Climbers see the board and its gym if both are public.'],
    ['boards-offline', 'Your other boards didn’t load. Check your signal.Try again'],
    ['long', 'Drag to pick up to 60 s'],
    ['long-send', 'This post skips 14 seconds at the start of your saved clip.'],
    ['private', 'Only your followers can watch this on Left Hand First.'],
    ['spray', 'Anyone who can see this wall can watch this.'],
    ['stickers', 'only go on your Instagram copy'],
    ['smaller', 'Making a smaller copy to send, 43%. Keep Boardsesh open.'],
    ['cropping', 'Cropping your video, 43%. Keep Boardsesh open.'],
    ['uploading', '62%'],
    ['wifi', 'Post now'],
    ['live', 'Open Instagram again'],
    ['failed', 'Try again'],
    ['making', '42%'],
    ['cutting', 'Making your video, 42%. Keep Boardsesh open.'],
    ['stuck', 'Share without them'],
    ['link', 'Add a reel link'],
  ])('%s shows "%s"', (key, words) => {
    const found = registry.find(({ id }) => id === `post-video-screen--${key}`);
    const onReady = vi.fn();
    render(<>{found?.story.render({ onReady, onError: () => {} })}</>);
    expect(document.body.textContent).toContain(words);
    // Whatever waits for an image or a sheet has to say when it is there.
    expect(onReady).toHaveBeenCalledTimes(found?.story.readiness === 'explicit' ? 1 : 0);
    expect(screen.queryByRole('alert')).toBeNull();
  });

  it('updates the missing footage as the posting window slides across the saved clip', () => {
    const found = registry.find(({ id }) => id === 'post-video-screen--long-send');
    render(<>{found?.story.render({ onReady: () => {}, onError: () => {} })}</>);
    const tap = (name: string) => fireEvent.click(screen.getByRole('button', { name }));
    expect(screen.getByText('1:00 of 2:00')).toBeTruthy();
    tap('Start, 0.1 seconds earlier');
    expect(
      screen.getByText('This post skips 13.9 seconds at the start and 0.1 seconds at the end of your saved clip.'),
    ).toBeTruthy();
    tap('End, 0.1 seconds later');
    expect(screen.getByText('This post skips 14 seconds at the start of your saved clip.')).toBeTruthy();
    tap('End, 0.1 seconds later');
    expect(screen.getByText('This post includes footage outside your saved clip.')).toBeTruthy();
    expect(screen.queryByText(/This post skips/)).toBeNull();
  });

  it('covers every story in the file', () => expect(registry).toHaveLength(32));
});
