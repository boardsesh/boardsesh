import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import type { ReactNode } from 'react';
import { vi } from 'vitest';
// Before the app: its stand-ins read this while they load.
import { back, chooser, move, phone } from './your-videos-phone';

import type { Attempt, AttemptProject } from '../../../lib/attempts/types';
import type { Archive } from '../../../lib/attempts/use-archive';
import { postFates } from '../../../lib/climb-videos/post-fates';
import { YourVideos } from '../YourVideos';
import { film, project } from './clips';

// The screen with its bar and menus, over a library that is only a list. What a row draws is in the stories. A test
// imports this before anything of the app.

type Container = { children?: ReactNode };
type Choice = {
  chosen: { clip: { id: string }; project: AttemptProject }[];
  isBusy: boolean;
  onChoose: (project: AttemptProject) => void;
  onLeave: () => void;
};
vi.mock('../../../lib/climb-videos/ask-own-post', () => ({ askOwnPost: vi.fn() }));
vi.mock('../../../lib/video-post/video-posts', () => ({
  videoPosts: { subscribe: () => () => {} },
  postViews: { byId: () => null },
}));
vi.mock('../../video-player/open-video', () => ({ openOwnVideos: phone.player, openVideo: vi.fn() }));
vi.mock('react-native', () => ({
  View: ({ children }: Container) => <div>{children}</div>,
  StyleSheet: { create: (styles: unknown) => styles },
  Platform: { OS: 'android', select: (options: { default?: unknown }) => options.default },
  BackHandler: {
    addEventListener: (_: string, listener: () => boolean) => {
      back.add(listener);
      return { remove: () => back.delete(listener) };
    },
  },
}));
vi.mock('@shopify/flash-list', () => import('./stand-ins'));
vi.mock('react-native-safe-area-context', () => ({ useSafeAreaInsets: () => ({ top: 0, bottom: 0 }) }));
vi.mock('posthog-react-native', () => ({ PostHogMaskView: ({ children }: Container) => <div>{children}</div> }));
vi.mock('expo-router', () => ({ useIsFocused: () => phone.focused }));
vi.mock('react-i18next', () => {
  const words = {
    t: (key: string, args?: object) => [key, ...Object.values(args ?? {})].join(' '),
    i18n: { language: 'en-US' },
  };
  return { useTranslation: () => words };
});
vi.mock('../../../../modules/video-cut/src', () => ({ isVideoCutAvailable: () => true }));
vi.mock('../../../lib/haptics', () => ({ hapticSelection: vi.fn() }));
vi.mock('../../../lib/video-edit/exporter', () => ({ canDrawOnVideo: () => true }));
vi.mock('../../../lib/video-post/send-batch', () => ({
  eligibleSend: ({ outcome, postId }: Attempt) => outcome === 'send' && !postId,
}));
vi.mock('../../../lib/board-code-scanner/camera-module', () => ({ isBoardCodeScannerAvailable: () => true }));
vi.mock('../../../lib/attempts/move-attempts', () => ({ moveAttempts: move }));
vi.mock('../../../lib/attempts/use-review-matches', () => ({
  useReviewMatches: () => ({ matches: new Map(), logs: new Map(), recent: [], loading: false }),
}));
vi.mock('../../../providers/theme-provider', () => ({
  useTheme: () => ({ brandColors: {}, systemColors: {}, surfaces: { grouped: {} } }),
  AlwaysDark: ({ children }: Container) => <>{children}</>,
}));
vi.mock('../../ReadableColumn', () => import('./stand-ins'));
vi.mock('../../ActivityIndicator', () => ({ ActivityIndicator: () => null }));
vi.mock('../../InsetGroupedCell', () => import('./stand-ins'));
// How it looks and what it says is in posting-row.test.tsx.
vi.mock('../PostingRow', () => import('./stand-ins'));
vi.mock('../../video-post/use-posting-sheet', () => ({ usePostingSheet: () => ({ open: phone.postingSheet }) }));
vi.mock('../../SectionHeader', () => ({ SectionHeader: ({ title }: { title: string }) => <h2>{title}</h2> }));
vi.mock('../../EmptyState', () => import('./stand-ins'));
vi.mock('../../Text', () => ({ Text: ({ children }: Container) => <p>{children}</p> }));
vi.mock('../../ChromeIconButton', () => import('./stand-ins'));
vi.mock('../../TextAction', () => import('./stand-ins'));
vi.mock('../../Button', () => import('./stand-ins'));
vi.mock('../../AppMenu', () => import('./stand-ins'));
vi.mock('../../SheetTopBar', () => import('./stand-ins'));
// How it asks, and the angle after that, is in which-climb-screen.test.tsx.
vi.mock('../../attempts/ClimbOfRecordings', () => ({
  ClimbOfRecordings: (props: Choice) => {
    chooser(props);
    return <p>chooser</p>;
  },
}));
vi.mock('../../attempts/AttemptStill', () => ({ AttemptStill: () => null }));
vi.mock('../../attempts/RecordAttempts', () => ({ RecordAttempts: () => <p>camera</p> }));
vi.mock('../../attempts/use-attempt-import', () => ({
  useAttemptImport: () => ({ gate: { step: null, pass: phone.gate }, pick: phone.pick }),
}));
vi.mock('../../../lib/attempts/import-pipeline/flag', () => ({ isImportWizardOn: () => phone.isWizardOn }));
vi.mock('../../../lib/attempts/import-pipeline/pipeline', () => ({
  importPipeline: {
    start: phone.start,
    stop: phone.stop,
    answer: phone.answer,
    snapshot: () => phone.run,
    subscribe: (listener: () => void) => {
      phone.listeners.add(listener);
      return () => phone.listeners.delete(listener);
    },
  },
}));
vi.mock('../../attempts/open-intake', () => ({
  openIntake: phone.open,
  hadNoRoom: async () => false,
  hadNoPicker: () => false,
}));
vi.mock('../../../lib/track-video-import', () => ({ trackVideoImport: phone.track }));
vi.mock('../../../lib/announce-queued', () => ({ announceQueued: vi.fn() }));
vi.mock('../../../providers/dialog-provider', () => ({ useChoose: () => phone.choose, useConfirm: () => vi.fn() }));
vi.mock('../../attempts/use-link-questions', () => ({ useLinkQuestions: () => phone.askLink }));
vi.mock('../../attempts/use-may-fetch', () => ({ useDataQuestion: () => phone.askData }));
vi.mock('../../attempts/use-film-save', () => ({
  useFilmSave: () => ({ isAsking: false, answer: async () => {} }),
}));
vi.mock('../../attempts/FilmGate', () => ({ FilmGate: () => null }));
vi.mock('../../attempts/ImportGate', () => ({ ImportGate: () => null }));
vi.mock('../../attempts/use-attempt-log', () => ({ useAttemptLog: () => ({ open: () => {}, sheet: null }) }));
vi.mock('../../attempts/use-copies', () => ({ useCopies: () => ({}) }));
vi.mock('../../attempts/use-personal-copies', () => ({ usePersonalCopies: () => ({}) }));
vi.mock('../../attempts/use-removal', () => ({ useRemoval: () => () => {} }));
vi.mock('../../attempts/FromCloud', () => ({ useFetchingWords: () => '' }));
vi.mock('../../attempts/use-find-videos', () => ({
  useFindVideos: () => ({ count: 0, action: null, notice: null, busy: false }),
}));
vi.mock('../../attempts/open-review', () => ({
  openReview: phone.review,
  useReviewSummary: (archive: unknown) => ({ count: archive ? phone.toSort : 0 }),
}));
vi.mock('../../video-post/open-post-video', () => ({
  openPostSends: phone.post,
  openSendsForInstagram: phone.instagram,
}));
vi.mock('../../video-post/use-share-clip', () => ({ shareClip: vi.fn() }));
vi.mock('../../video-post/use-climb-video-access', () => ({
  useClimbVideoAccess: () => ({ canWatch: true, canPost: phone.canPost }),
}));
vi.mock('../../video-compare/use-compare-tries-on', () => ({ useCompareTriesOn: () => false }));
vi.mock('../use-compare-selected', () => ({
  useCompareSelected: () => ({ tries: vi.fn(), beta: vi.fn(), getting: null, sheet: null }),
}));
vi.mock('../use-posted-elsewhere', () => {
  const nothing = { shown: [], isAny: false };
  return { usePostedElsewhere: () => nothing };
});
vi.mock('../PostedElsewhereRow', () => ({ PostedElsewhereRow: () => null }));
vi.mock('../AttemptGrade', () => ({ AttemptGrade: () => null }));
vi.mock('../ToSortRow', () => import('./stand-ins'));
vi.mock('../../attempts/CloudLine', () => import('./stand-ins'));
vi.mock('../CloudVideoRow', () => import('./stand-ins'));
vi.mock('../use-library', () => ({
  useLibrary: (_archive: unknown, project: unknown, filter: unknown, session?: unknown) => {
    phone.query(...[project, filter, session].filter((part) => part !== undefined));
    return {
      clips: phone.clips,
      query: { climbUuid: 'climb' },
      hasMore: phone.pages.length > 0,
      isLoading: phone.pages.length > 0,
      hasFailed: false,
      extent: phone.extent ?? { count: phone.clips.length, angles: [40, 45] },
      reload: vi.fn(),
      next: phone.next,
    };
  },
}));

export const fakeArchive = {
  owner: 'me',
  current: () => true,
  change: async (ids: string[], work: (id: string) => Promise<void>) => void (await Promise.all(ids.map(work))),
  edit: vi.fn(async () => {}),
  sessionVideos: phone.sessionVideos,
  reviewClips: phone.reviewClips,
  run: (task: () => unknown) => Promise.resolve(task()),
  catalog: { byIds: phone.byIds },
};
export const archive = fakeArchive as unknown as Archive;
export const choice = () => chooser.mock.lastCall?.[0] as Choice;
export const press = (name: string) => fireEvent.click(screen.getByText(name));
export const has = (name: string) => screen.queryByText(name) !== null;
export function open(...ids: string[]) {
  render(<YourVideos archive={archive} project={project} session={null} onClose={vi.fn()} />);
  ids.forEach(press);
}

/** Before every test. */
export function startPhone() {
  vi.clearAllMocks();
  Object.assign(phone, { focused: true, toSort: 0, canPost: true, extent: null, pages: [] });
  Object.assign(phone, { isWizardOn: false, run: null });
  phone.listeners.clear();
  phone.clips = [film('late', 9), film('early', 2), film('posted', 5, 'post')];
}
/** After every test. */
export function putAway() {
  cleanup();
  postFates.clear();
}
