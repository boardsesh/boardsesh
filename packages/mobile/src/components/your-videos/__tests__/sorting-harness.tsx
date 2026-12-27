import { act, fireEvent, screen } from '@testing-library/react';
import type { ReactNode } from 'react';
import { vi } from 'vitest';
import { players } from '../../video-compare/__tests__/fake-video';
import { resetNative } from '../../video-post/__tests__/fake-native';
import { fakeOpenings } from '../../../lib/attempts/__tests__/fake-opening';
import type { Archive } from '../../../lib/attempts/use-archive';
import { setSetting } from '../../../settings';

// The player of an import with real pages, bars and gestures in it. The phone, the video decoder and the app around
// it are stand-ins. Import this before anything of the app.

type Question = { title: string; message?: string };
const hoisted = vi.hoisted(() => ({
  network: { type: 'wifi', details: null } as { type: string; details: null },
  asked: [] as { title: string; message?: string }[],
  /** What they say to the next questions, or will say. Without one, yes. */
  answers: [] as (boolean | Promise<boolean>)[],
  alerts: [] as { title: string; body: string; yes: () => void }[],
  reducesMotion: false,
  canSplit: false,
  /** What came of pointing at a video that was lost. */
  found: 'done',
}));
/** What the tests set on the phone and read back from it. */
export const phone = hoisted;

vi.mock('react-native', async () => {
  const { reactNative } = await import('../../video-post/__tests__/fake-native');
  type Choice = { style?: string; onPress?: () => void };
  return {
    ...reactNative,
    FlatList: (await import('../../video-player/__tests__/fake-list')).List,
    Alert: {
      alert: (title: string, body: string, choices: Choice[]) =>
        hoisted.alerts.push({ title, body, yes: () => choices.find(({ style }) => style !== 'cancel')?.onPress?.() }),
    },
  };
});
vi.mock('react-native-reanimated', async () => ({
  ...(await import('../../video-compare/__tests__/fake-reanimated')).reanimated,
  useReducedMotion: () => hoisted.reducesMotion,
  default: { View: (await import('../../video-post/__tests__/fake-native')).Box },
}));
vi.mock(
  'react-native-gesture-handler',
  async () => (await import('../../video-player/__tests__/fake-gestures')).gestureHandler,
);
vi.mock('react-native-safe-area-context', () => {
  const insets = { top: 47, bottom: 34, left: 0, right: 0 };
  return { useSafeAreaInsets: () => insets };
});
vi.mock('@react-native-community/netinfo', () => ({
  default: {
    fetch: async () => hoisted.network,
    refresh: async () => hoisted.network,
    addEventListener: (hear: (network: object) => void) => {
      hear(hoisted.network);
      return () => {};
    },
  },
}));
vi.mock('expo-modules-core', () => ({ requireOptionalNativeModule: () => null }));
vi.mock('expo-video', async () => (await import('../../video-compare/__tests__/fake-video')).expoVideo);
vi.mock('expo-image', () => ({ Image: () => <img alt="" data-testid="still" /> }));
vi.mock('expo-linear-gradient', () => ({ LinearGradient: () => null }));
vi.mock('posthog-react-native', () => ({
  PostHogMaskView: ({ children }: { children?: ReactNode }) => <div data-testid="masked">{children}</div>,
}));
vi.mock('react-i18next', async () => (await import('../../video-post/__tests__/english')).reactI18next);
vi.mock('../../../hooks/use-reduce-motion', () => ({ useReduceMotion: () => false }));
vi.mock('../../../hooks/use-screen-reader-enabled', () => ({ useScreenReaderEnabled: () => false }));
vi.mock('../../../hooks/use-grade-format', () => ({ useGradeFormat: () => ({ formatGrade: () => 'V6' }) }));
vi.mock('../../../hooks/use-display-grade', () => ({
  useDisplayGrade: () => ({ resolveGrade: () => ({ label: 'V6' }) }),
}));
vi.mock(
  '../../../lib/analytics',
  async () => (await import('../../video-player/__tests__/fake-app')).modules.analytics,
);
vi.mock('../../../lib/haptics', () => ({ hapticSelection: () => {}, hapticLight: () => {} }));
vi.mock('../../../providers/theme-provider', () => ({
  useTheme: () => ({ systemColors: {}, brandColors: {}, m3: {} }),
}));
vi.mock('../../../providers/dialog-provider', () => {
  const confirm = async (question: Question) => {
    hoisted.asked.push(question);
    return hoisted.answers.shift() ?? true;
  };
  return { useConfirm: () => confirm };
});
vi.mock('../../attempts/use-project-climb', () => ({ useProjectClimb: () => ({ climb: null }) }));
vi.mock('../../attempts/use-attempt-picture', () => ({ useAttemptPicture: () => ({ source: null, key: 'still' }) }));
vi.mock('../../attempts/use-photo-access', () => {
  const access = { access: 'all', refresh: async () => 'all' };
  return { usePhotoAccess: () => access };
});
vi.mock('../../attempts/find-videos', () => ({
  askForPhotos: async () => 'all',
  findVideo: async () => hoisted.found,
}));
vi.mock('../../attempts/can-split', () => ({ canSplit: () => hoisted.canSplit }));
vi.mock('../../attempts/ReviewTurns', () => ({ ReviewTurns: () => <p>find tries</p> }));
vi.mock('../../AppMenu', async () => (await import('../../video-player/__tests__/fake-sheets')).sheets.AppMenu);
vi.mock('../../Button', async () => (await import('../../video-player/__tests__/fake-sheets')).sheets.Button);
vi.mock('../../ChromeIconButton', async () => (await import('../../video-player/__tests__/fake-app')).modules.chrome);
vi.mock('../../Icon', async () => (await import('../../video-post/__tests__/fake-native')).controls.Icon);
vi.mock('../../LargeContentViewer', () => ({
  LargeContentViewer: ({ children }: { children: ReactNode }) => children,
}));
vi.mock(
  '../../PressableSurface',
  async () => (await import('../../video-post/__tests__/fake-native')).controls.PressableSurface,
);
vi.mock('../../SheetTopBar', async () => ({
  ...(await import('../../../../test/sheet-top-bar-stub')),
  SHEET_TOP_BAR_HEIGHT: 60,
}));
vi.mock('../../Text', async () => (await import('../../video-post/__tests__/fake-native')).controls.Text);
vi.mock(
  '../../video-compare/CompareText',
  async () => (await import('../../video-player/__tests__/fake-app')).modules.compareText,
);
vi.mock(
  '../../video-player/PageScrubber',
  async () => (await import('../../video-player/__tests__/fake-app')).modules.scrubber,
);

export const settled = () => act(async () => {});
const inFront = () => screen.getAllByTestId(/^page \d+$/);
export const button = (name: string) => screen.getByRole<HTMLButtonElement>('button', { name });
export const has = (name: string) => screen.queryByRole('button', { name }) !== null;
export const press = async (name: string) => {
  fireEvent.click(button(name));
  await settled();
};
/** At 1× and faster the speeds are behind one button. */
export const pickSpeed = async (name: string) => {
  if (!has(name)) {
    await press('Speed');
  }
  await press(name);
};
/** The menu on a page. */
export const menuOf = (page: number) => {
  const drawn = inFront().find((each) => each.dataset.testid === `page ${page}`);
  const menu = drawn?.querySelector('[role="group"]');
  return [...(menu?.querySelectorAll('button') ?? [])].map(({ textContent }) => textContent);
};
/** The files of these ids are here. `asked` is what was opened from the phone's library. */
export function fakeArchive() {
  const { asked, openVideo } = fakeOpenings();
  const current = vi.fn(() => true);
  const uri = vi.fn((id: string): string | null => `file:///${id}.mp4`);
  return { archive: { owner: 'me', current, uri, openVideo } as unknown as Archive, asked, current, uri };
}

export function startOver() {
  resetNative();
  setSetting('videoDragHintSeen', true);
  players.length = 0;
  Object.assign(phone, {
    network: { type: 'wifi', details: null },
    asked: [],
    answers: [],
    alerts: [],
    reducesMotion: false,
    canSplit: false,
    found: 'done',
  });
}
