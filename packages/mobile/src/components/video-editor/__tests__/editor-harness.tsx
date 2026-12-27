import { act, cleanup, fireEvent, isInaccessible, render, screen, within } from '@testing-library/react';
import type { ReactNode } from 'react';
import { afterEach, beforeEach, vi } from 'vitest';
import type { VideoEdit } from '@boardsesh/video-edit';
import type { EditorTab } from '../../../lib/video-edit/editor-tabs';

// The editor on a picked video, for its tests. Import this before anything of the app: it is what puts the
// stand-ins in place.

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
vi.mock(
  '../../SegmentedControl',
  async () => (await import('../../video-post/__tests__/fake-native')).controls.SegmentedControl,
);
vi.mock('../../Text', async () => (await import('../../video-post/__tests__/fake-native')).controls.Text);

import { defaultEdit, newSticker, withCropFor, type Sticker } from '@boardsesh/video-edit';
import { resetNative } from '../../video-post/__tests__/fake-native';
import { useVideoEdit, type VideoEditor } from '../../video-post/use-video-edit';
import type { VideoPostTarget } from '../../video-post/video-post-target';
import { EditorStep } from '../EditorStep';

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
  closed: 0,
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
  tabs?: readonly EditorTab[];
  canDraw?: boolean;
  canOpen?: boolean;
  tries?: number | null;
  clipMs?: number;
};
const NO_ZOOM = { canCrop: true, canZoom: false };
const ALL: readonly EditorTab[] = ['trim', 'stickers', 'text', 'layout', 'cover'];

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
  tabs = ALL,
  canDraw = true,
  canOpen = true,
  tries = null,
  clipMs = CLIP_MS,
}: HarnessProps) {
  // The page that opens it does the same: a video of another shape fills the frame from the start.
  const opened = withCropFor(defaultEdit(clipMs), { width: 1_000 * aspect, height: 1_000 }, NO_ZOOM);
  editor = useVideoEdit(clipMs, look, first, opened);
  const toggle = () => void (phone.toggled += 1);
  return (
    <EditorStep
      target={target}
      clipMs={clipMs}
      aspect={aspect}
      editor={editor}
      playback={{ isPlaying: phone.isPlaying, canPlay: true, playhead, toggle, look, showCard }}
      tabs={tabs}
      canDraw={canDraw}
      canOpen={canOpen}
      tries={tries}
      video={<b data-testid="frames" />}
      stills={() => <b data-testid="frames" />}
      onDone={() => void (phone.closed += 1)}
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
export const isPicked = (name: string) => screen.getByRole('radio', { name }).getAttribute('aria-checked') === 'true';
export const goTo = (name: string) => fireEvent.click(screen.getByRole('tab', { name }));
export const openTab = () => screen.getByRole('tab', { selected: true }).textContent;
export const inBar = async (side: 'leading' | 'trailing', page = 0) => {
  fireEvent.click(screen.getAllByTestId(`sheet-top-bar-${side}`)[page]);
  await settled();
};
/** What the video shows on top of it. */
export const onVideo = () => within(screen.getByTestId('editor-stage'));
export const says = (words: string | RegExp) => screen.queryByText(words) !== null;

beforeEach(() => {
  resetNative();
  Object.assign(phone, fresh());
});
afterEach(cleanup);
