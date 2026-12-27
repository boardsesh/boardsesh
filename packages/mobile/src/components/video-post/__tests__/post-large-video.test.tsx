// @vitest-environment jsdom
//
// The Post screen while a large video is made smaller. How that works is in posting-large.test.tsx.
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import type { ComponentProps, ReactNode } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { VideoCutOptions, VideoCutRequest } from '../../../../modules/video-cut/src';

const { phone } = vi.hoisted(() => ({
  phone: {
    cuts: [] as { signal: AbortSignal; progress: (done: number) => void; end: (code: string | null) => void }[],
    posted: [] as { uri: string; edit: { muted: boolean } }[],
    keep: () => {},
    awake: [] as unknown[],
    questions: [] as string[],
    pushed: '',
    receipt: null as object | null,
  },
}));
vi.mock('react-native', async () => {
  const { Box, reactNative } = await import('./fake-native');
  const ScrollView = (props: ComponentProps<typeof Box>) => (
    <div data-testid="scrolls">
      <Box {...props} />
    </div>
  );
  return { ...reactNative, ScrollView };
});
vi.mock('react-native-reanimated', async () => ({
  ...(await import('../../video-compare/__tests__/fake-reanimated')).reanimated,
  default: { View: (await import('./fake-native')).Box },
}));
vi.mock('react-native-gesture-handler', async () => (await import('./fake-gestures')).gestureHandler);
vi.mock('react-native-safe-area-context', () => ({ useSafeAreaInsets: () => ({ top: 47, bottom: 34 }) }));
vi.mock('expo-video', async () => {
  const { expoVideo } = await import('../../video-compare/__tests__/fake-video');
  return { ...expoVideo, VideoView: () => null };
});
vi.mock('expo-image', () => ({ Image: () => null }));
vi.mock('expo-crypto', () => ({ randomUUID: () => 'draft' }));
vi.mock('expo-router', () => ({
  router: { push: (to: { params: { id: string } }) => (phone.pushed = to.params.id) },
  useIsFocused: () => true,
}));
vi.mock('posthog-react-native', () => ({
  PostHogMaskView: ({ children }: { children?: ReactNode }) => <div>{children}</div>,
}));
vi.mock('react-i18next', async () => (await import('./english')).reactI18next);
vi.mock('../../video-compare/pick-videos', () => ({}));
vi.mock('../../../../modules/video-cut/src', () => ({
  isVideoCutAvailable: () => true,
  isVideoEditAvailable: () => false,
  isVideoOpeningAvailable: () => false,
  cutVideo: (_request: VideoCutRequest, { signal, onProgress }: Required<VideoCutOptions>) =>
    new Promise((resolve, reject) => {
      const end = (code: string | null) =>
        code === null
          ? resolve({ uri: 'copy.mp4', seconds: 19, width: 1080, height: 1920, bytes: 44_000_000 })
          : reject(Object.assign(new Error(code), { code }));
      phone.cuts.push({ signal, progress: onProgress, end });
    }),
}));
vi.mock('../use-is-hidden', () => ({ useIsHidden: ({ isHidden }: { isHidden: boolean | null }) => isHidden }));
vi.mock('../../../hooks/use-keep-awake-while', () => ({
  useKeepAwakeWhile: (...asked: unknown[]) => phone.awake.push(asked),
}));
vi.mock('../../../hooks/use-grade-format', () => ({ useGradeFormat: () => ({ formatGrade: () => 'V3' }) }));
vi.mock('../../../lib/analytics', () => ({ track: () => {} }));
vi.mock('../../../lib/auth-store', () => ({
  captureAuthCredentialGeneration: () => 1,
  isAuthCredentialGenerationCurrent: () => true,
  subscribeAuthCredentialGenerationChanges: () => () => {},
}));
vi.mock('../../../lib/error-reporting', () => ({ reportHandledError: () => {} }));
vi.mock('../../../lib/graphql/hooks/use-privacy', () => ({
  usePrivacySettings: () => ({ data: { enabled: true, isPrivate: false } }),
}));
vi.mock('../../../lib/haptics', () => ({ hapticSelection: () => {} }));
vi.mock('../../../lib/temporary-share-image', () => ({ releaseClip: () => {} }));
vi.mock('../../../lib/video-post/kept-videos', () => ({ keptVideos: { sizeOf: () => 1 } }));
vi.mock('../../../lib/video-post/use-video-posts', () => ({
  videoPostActions: {
    post: (input: (typeof phone.posted)[number]) => {
      phone.posted.push(input);
      return new Promise((resolve) => {
        phone.keep = () => resolve('one');
      });
    },
  },
}));
vi.mock('../../../providers/dialog-provider', () => {
  const confirm = async ({ title }: { title: string }) => {
    phone.questions.push(title);
    return false;
  };
  return { useConfirm: () => confirm };
});
vi.mock('../../../providers/theme-provider', () => ({
  useTheme: () => ({ systemColors: {}, brandColors: { error: 'red' } }),
}));
vi.mock('../../create-climb/use-create-climb-presentation', () => ({ useCreateClimbPresentation: () => 'cover' }));
vi.mock('../use-board-to-post', () => ({
  useBoardToPost: () => ({
    board: { uuid: 'board-1', name: 'Garage', gymUuid: null, gymName: null, seenBy: 'EVERYONE' },
    boardName: 'kilter',
    choices: { boards: [], chosenUuid: 'board-1', list: 'ready', onPick: () => {}, onAskAgain: () => {} },
  }),
}));
vi.mock('../use-log-to-post', async () => (await import('./fake-native')).controls.NoLog);
vi.mock('../AudienceChoice', () => ({ AudienceChoice: () => null }));
vi.mock('../use-who-watches', () => ({ useWhoWatches: () => 'everyone' }));
vi.mock('../../Stepper', () => ({ Stepper: () => null }));
vi.mock('../../../lib/video-post/video-posts', () => ({ postViews: { byId: (id: string) => ({ id }) } }));
vi.mock('../../../lib/climb-videos/shown-video', () => ({ shownPost: (post: object) => post }));
vi.mock('../../video-player/open-video', () => ({
  openVideo: (toWatch: object) => {
    phone.receipt = toWatch;
  },
}));
vi.mock('../../SheetTopBar', async () => (await import('../../../test/sheet-top-bar-stub')).sheetTopBarModule);
vi.mock('../../CardActionRow', async () => (await import('./fake-native')).controls.CardActionRow);
vi.mock('../../Icon', async () => (await import('./fake-native')).controls.Icon);
vi.mock('../../InlineSheetError', async () => (await import('./fake-native')).controls.InlineSheetError);
vi.mock('../../InsetGroupedActionRow', async () => (await import('./fake-native')).controls.InsetGroupedActionRow);
vi.mock('../../InsetGroupedList', async () => (await import('./fake-native')).controls.InsetGroupedList);
vi.mock('../../PressableSurface', async () => (await import('./fake-native')).controls.PressableSurface);
vi.mock('../../ReadableColumn', async () => (await import('./fake-native')).controls.ReadableColumn);
vi.mock('../../SegmentedControl', async () => (await import('./fake-native')).controls.SegmentedControl);
vi.mock('../../Text', async () => (await import('./fake-native')).controls.Text);

import { becomes, players } from '../../video-compare/__tests__/fake-video';
import { openPostVideo } from '../open-post-video';
import { PostVideoScreen } from '../PostVideoScreen';
import { native, pressBack, resetNative } from './fake-native';

const onClose = vi.fn();
const settled = () => act(async () => {});
const bar = (part: 'leading' | 'trailing') => screen.getByTestId<HTMLButtonElement>(`sheet-top-bar-${part}`);
const making = () => screen.queryByTestId('post-making')?.textContent ?? null;
const sound = () => screen.getByRole('switch', { name: 'Sound' });
const press = async (button: HTMLElement) => {
  fireEvent.click(button);
  await settled();
};

const scrolls = () => screen.getByTestId('scrolls');
const later = (ms: number) => vi.setSystemTime(Date.now() + ms);

/** A video of 513 MB that is being made smaller, with its sound on unless it is `asPicked`. */
async function open({ asPicked = false } = {}) {
  openPostVideo({
    target: {
      climb: { boardName: 'kilter', uuid: 'abc', name: 'Floats Your Boat', angle: 40, isMirror: false },
      difficulty: '6a/V3',
      isHidden: false,
      sticker: null,
      caption: '',
    },
    video: { uri: 'try.mov', seconds: 19, width: 1728, height: 3072, bytes: 538_000_000 },
    bytes: 538_000_000,
    filmedMs: null,
  });
  const view = render(<PostVideoScreen id={phone.pushed} onClose={onClose} />);
  becomes('try.mov', 'readyToPlay', 19);
  if (!asPicked) {
    await press(sound());
  }
  await press(bar('trailing'));
  return view;
}

beforeEach(() => {
  vi.useFakeTimers({ toFake: ['Date'] });
  resetNative();
  players.length = 0;
  onClose.mockClear();
  Object.assign(phone, { cuts: [], posted: [], keep: () => {}, awake: [], questions: [], receipt: null });
});
afterEach(() => {
  cleanup();
  vi.useRealTimers();
});

describe('the Post screen while a large video gets smaller', () => {
  it('says what it does and how far it is, in sight, and once to a screen reader', async () => {
    await open();
    expect(making()).toBe('Making a smaller copy to send, 0%. Keep Boardsesh open.');
    act(() => phone.cuts[0].progress(0.43));
    act(() => phone.cuts[0].progress(0.61));
    expect(making()).toBe('Making a smaller copy to send, 61%. Keep Boardsesh open.');
    expect(native.said).toEqual(['Making a smaller copy to send. Keep Boardsesh open.']);
    // The phone would lock, and stop it.
    expect(phone.awake.at(-1)).toEqual([true, 'post']);
    // Not in what scrolls, and nothing in there takes a touch. Cancel does.
    expect(scrolls().contains(screen.getByTestId('post-making'))).toBe(false);
    expect(scrolls().querySelector('[data-touch="none"]')).not.toBeNull();
    expect([bar('leading').disabled, bar('trailing').disabled]).toEqual([false, true]);
  });

  it('goes on to the page of the video with the smaller copy', async () => {
    await open();
    await act(async () => phone.cuts[0].end(null));
    expect(phone.posted).toMatchObject([{ uri: 'copy.mp4', edit: { muted: false } }]);
    // From here on it can't be stopped, and the bar shows that.
    expect(bar('leading').disabled).toBe(true);
    await press(bar('leading'));
    pressBack();
    expect([phone.cuts[0].signal.aborted, onClose.mock.calls, phone.questions]).toEqual([false, [], []]);
    expect(making()).toBe('Making a smaller copy to send, 100%. Keep Boardsesh open.');
    await act(async () => phone.keep());
    expect(phone.receipt).toMatchObject({ video: { id: 'one' } });
  });

  it.each([
    ['Cancel', () => press(bar('leading'))],
    ['Android’s Back', async () => pressBack()],
  ])('stops with %s, and keeps the page and the edit', async (_what, stop) => {
    await open();
    await stop();
    expect([phone.cuts[0].signal.aborted, making(), onClose.mock.calls, phone.questions]).toEqual([true, null, [], []]);
    expect(document.querySelector('[data-touch="none"]')).toBeNull();
    expect(sound().getAttribute('aria-checked')).toBe('true');
    await act(async () => phone.cuts[0].end('ERR_CANCELLED'));
    expect(screen.queryByRole('alert')).toBeNull();
    // A moment later Cancel means Cancel again.
    later(1_000);
    await stop();
    // The sound is one tap to put back, so nobody is asked about it.
    expect([onClose.mock.calls.length, phone.questions]).toEqual([1, []]);
    await press(bar('trailing'));
    await act(async () => phone.cuts[1].end(null));
    expect(phone.posted).toMatchObject([{ uri: 'copy.mp4', edit: { muted: false } }]);
  });

  it.each([
    ['two quick taps on Cancel', () => press(bar('leading'))],
    ['Android’s Back twice', async () => pressBack()],
  ])('keeps the video after %s, also when nothing was changed about it', async (_what, stop) => {
    await open({ asPicked: true });
    await stop();
    later(250);
    await stop();
    expect([phone.cuts[0].signal.aborted, onClose.mock.calls, phone.questions]).toEqual([true, [], []]);
    later(1_000);
    await stop();
    expect(onClose).toHaveBeenCalledOnce();
  });

  it('keeps the video when Cancel comes just after the copy failed', async () => {
    await open({ asPicked: true });
    await act(async () => phone.cuts[0].end('ERR_CUT'));
    await press(bar('leading'));
    expect([screen.queryByRole('alert') !== null, onClose.mock.calls]).toEqual([true, []]);
  });

  it('says what to do when it can not be made small enough, where the percentage was', async () => {
    await open();
    await act(async () => phone.cuts[0].end('ERR_CUT'));
    expect(scrolls().contains(screen.getByRole('alert'))).toBe(false);
    expect(screen.getByRole('alert').textContent).toBe(
      'We couldn’t make this video small enough to send. Pick a shorter part and try again.',
    );
    expect([making(), bar('trailing').disabled, phone.posted]).toEqual([null, false, []]);
  });

  it('sends the board along, which can not be changed any more', async () => {
    await open();
    expect(screen.getByTestId('post-place').textContent).toContain('Garage');
    expect(screen.getByTestId<HTMLButtonElement>('post-place').disabled).toBe(true);
    await act(async () => phone.cuts[0].end(null));
    expect(phone.posted).toEqual([expect.objectContaining({ boardUuid: 'board-1' })]);
  });
});
