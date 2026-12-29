import { act, cleanup, fireEvent, isInaccessible, render, screen, within } from '@testing-library/react';
import type { ReactNode } from 'react';
import { afterEach, beforeEach, vi } from 'vitest';
import type { VideoEdit } from '@boardsesh/video-edit';

// The editor on a picked video, for its tests. Import this before anything of the app: it is what puts the
// stand-ins in place.

vi.mock('../../task-progress/TellMeRow', () => ({ TellMeRow: () => null }));
vi.mock('react-native', async () => (await import('../../video-post/__tests__/fake-native')).reactNative);
vi.mock('react-native-reanimated', async () => ({
  ...(await import('../../video-compare/__tests__/fake-reanimated')).reanimated,
  default: { View: (await import('../../video-post/__tests__/fake-native')).Box },
}));
vi.mock(
  'react-native-gesture-handler',
  async () => (await import('../../video-post/__tests__/fake-gestures')).gestureHandler,
);
vi.mock('react-native-safe-area-context', () => ({ useSafeAreaInsets: () => ({ top: 47, bottom: 34 }) }));
vi.mock('expo-crypto', () => ({ randomUUID: () => `made-${(phone.made += 1)}` }));
vi.mock('expo-router', () => ({ useIsFocused: () => phone.focused }));
vi.mock('expo-video', () => ({ VideoView: () => null }));
vi.mock('posthog-react-native', () => ({
  PostHogMaskView: ({ children }: { children?: ReactNode }) => <div data-testid="masked">{children}</div>,
}));
vi.mock('react-i18next', async () => (await import('../../video-post/__tests__/english')).reactI18next);
vi.mock('../../../hooks/use-grade-format', () => ({ useGradeFormat: () => ({ formatGrade: () => 'V3' }) }));
vi.mock('../../../hooks/use-keyboard-height', () => ({ useKeyboardHeight: () => 0 }));
vi.mock('../../../lib/haptics', () => ({ hapticSelection: () => {} }));
vi.mock('../../../providers/dialog-provider', () => {
  const confirm = async ({ title, message }: { title: string; message?: string }) => {
    phone.questions.push([title, message].filter(Boolean).join(' '));
    return phone.discards;
  };
  return { useConfirm: () => confirm };
});
vi.mock('../../create-climb/use-create-climb-presentation', () => ({ useCreateClimbPresentation: () => 'cover' }));
vi.mock('../../highlight-share/HighlightBoardThumbnail', async () => {
  const { useEffect } = await import('react');
  return {
    HighlightBoardThumbnail: ({ onArtDisplayed }: { onArtDisplayed?: () => void }) => {
      useEffect(() => onArtDisplayed?.(), [onArtDisplayed]);
      return <i data-testid="board-art" />;
    },
  };
});
vi.mock('../../LargeContentViewer', () => ({
  LargeContentViewer: ({ children }: { children?: ReactNode }) => children,
}));
vi.mock('../../../providers/theme-provider', () => ({
  AlwaysDark: ({ children }: { children: ReactNode }) => children,
  useTheme: () => ({ systemColors: {}, brandColors: {} }),
}));
vi.mock('../../../hooks/use-keep-awake-while', () => ({ useKeepAwakeWhile: () => {} }));
vi.mock('../../ChromeIconButton', () => ({
  ChromeIconButton: ({ accessibilityLabel, onPress }: { accessibilityLabel: string; onPress: () => void }) => (
    <button aria-label={accessibilityLabel} onClick={onPress} />
  ),
}));
vi.mock('../../ModalSheet', async () => (await import('../../video-player/__tests__/fake-sheets')).sheets.ModalSheet);
vi.mock('../../AppMenu', async () => (await import('../../video-player/__tests__/fake-sheets')).sheets.AppMenu);
vi.mock(
  '../../InsetGroupedList',
  async () => (await import('../../video-post/__tests__/fake-native')).controls.InsetGroupedList,
);
vi.mock('../../SheetTopBar', async () => (await import('../../../test/sheet-top-bar-stub')).sheetTopBarModule);
vi.mock('../../Icon', async () => (await import('../../video-post/__tests__/fake-native')).controls.Icon);
vi.mock(
  '../../PressableSurface',
  async () => (await import('../../video-post/__tests__/fake-native')).controls.PressableSurface,
);
vi.mock(
  '../../ReadableColumn',
  async () => (await import('../../video-post/__tests__/fake-native')).controls.ReadableColumn,
);
vi.mock('../../Text', async () => (await import('../../video-post/__tests__/fake-native')).controls.Text);

import { defaultEdit, newSticker, withCropFor, type Sticker } from '@boardsesh/video-edit';
import { resetNative } from '../../video-post/__tests__/fake-native';
import { useVideoEdit, type VideoEditor } from '../../video-post/use-video-edit';
import type { VideoPostTarget } from '../../video-post/video-post-target';
import { InstagramEditorView } from '../InstagramEditorView';

const fresh = () => ({
  /** Stickers that were made, for their ids. */
  made: 0,
  focused: true,
  questions: [] as string[],
  discards: false,
  /** Where the video was told to go, and whether it had to stand still there. */
  looks: [] as [atMs: number, isDone: boolean][],
  /** Where it is, in milliseconds of the clip. */
  at: 0,
  /** Whether the preview plays the board before the video, the last time it was told. */
  playsCard: false,
  toggled: 0,
  isPlaying: false,
  /** How often they asked to leave, to share, and to trim and crop. */
  left: 0,
  shared: 0,
  trimmed: 0,
});
/** What the tests read back from the phone around the editor, and what they set in it. */
export const phone = fresh();

export const CLIP_MS = 20_000;
export const BOARD = newSticker('board', { kind: 'board' });
export const ON_A_BOARD: VideoPostTarget = {
  climb: { boardName: 'kilter', uuid: 'abc', name: 'Floats Your Boat', angle: 40, isMirror: false },
  difficulty: '6a/V3',
  isHidden: false,
  sticker: { kind: 'climb', id: 'abc' } as VideoPostTarget['sticker'],
  frames: 'p1r12',
  caption: '',
};

let editor: VideoEditor;
export const edit = (): VideoEdit => editor.read();
export const change = (make: (now: VideoEdit) => VideoEdit) => act(() => void editor.change(make, 'by the test'));

type HarnessProps = {
  first?: readonly Sticker[];
  target?: VideoPostTarget;
  aspect?: number;
  canOpen?: boolean;
  tries?: number | null;
  clipMs?: number;
};

const playhead = {
  get value() {
    return phone.at;
  },
  get: () => phone.at,
} as never;
const look = (atMs: number, isDone: boolean) => void phone.looks.push([atMs, isDone]);
const showCard = (isOn: boolean) => void (phone.playsCard = isOn);

function Harness({
  first = [BOARD],
  target = ON_A_BOARD,
  aspect = 9 / 16,
  canOpen = true,
  tries = null,
  clipMs = CLIP_MS,
}: HarnessProps) {
  // The page that opens it does the same: a video of another shape fills the frame from the start.
  const opened = withCropFor(defaultEdit(clipMs), { width: 1_000 * aspect, height: 1_000 });
  editor = useVideoEdit(clipMs, look, first, opened);
  const toggle = () => void (phone.toggled += 1);
  return (
    <InstagramEditorView
      target={target}
      aspect={aspect}
      editor={editor}
      playback={{ isPlaying: phone.isPlaying, canPlay: true, playhead, toggle, look, showCard }}
      canOpen={canOpen}
      tries={tries}
      video={<b data-testid="frames" />}
      onTrimCrop={() => void (phone.trimmed += 1)}
      onShare={() => void (phone.shared += 1)}
      onCancel={() => void (phone.left += 1)}
    />
  );
}
export const open = (props: HarnessProps = {}) => render(<Harness {...props} />);

const settled = () => act(async () => {});
// `getByRole` works out the name of every button on the page and whether it shows. A video full of stickers has
// hundreds, and that took longer than a test may. So the words come first, and only a match is looked at.
const buttons = (name: string) =>
  [...document.querySelectorAll<HTMLButtonElement>('button, [role="button"]')].filter(
    (each) => (each.getAttribute('aria-label') ?? each.textContent) === name && !isInaccessible(each),
  );
export const button = (name: string) => {
  const found = buttons(name);
  if (found.length !== 1) {
    throw new Error(`there are ${found.length} buttons “${name}”`);
  }
  return found[0];
};
export const hasButton = (name: string) => buttons(name).length > 0;
export const tap = async (name: string) => {
  fireEvent.click(button(name));
  await settled();
};
export const pick = (name: string) => fireEvent.click(screen.getByRole('radio', { name }));
export const inBar = async (side: 'leading' | 'trailing', page = 0) => {
  fireEvent.click(screen.getAllByTestId(`sheet-top-bar-${side}`)[page]);
  await settled();
};
/** Opens the sheet and taps one, which puts it on the video and closes the sheet. */
export const add = async (name: string) => {
  await tap('Add');
  fireEvent.click(within(screen.getByRole('dialog')).getByRole('button', { name }));
  await settled();
};
/** A tap on a sticker, the way a screen reader does it. */
export const choose = (id: string) => tap(`double tap: sticker-${id}`);
/** What the video shows on top of it. */
export const onVideo = () => within(screen.getByTestId('editor-stage'));
export const says = (words: string | RegExp) => screen.queryByText(words) !== null;

beforeEach(() => {
  resetNative();
  Object.assign(phone, fresh());
});
afterEach(cleanup);
