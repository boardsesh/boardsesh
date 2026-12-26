import { act, fireEvent, render, screen, within } from '@testing-library/react';
import { useMemo, useState, type ReactNode, type Ref } from 'react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { vi } from 'vitest';
import type { Comment } from '@boardsesh/shared-schema';
import type { AddCommentMutationVariables } from '@boardsesh/graphql/operations';

// The comments on a video over a page without the rest of the player. The server is a list in here. Import this
// before anything of the app: it is what puts the stand-ins in place.

type Asked = { limit: number; offset: number; parent: string | null };
type Question = { title: string; message?: string; confirmLabel: string };
type Written = AddCommentMutationVariables['input'];

const untouched = () => ({
  comments: [] as readonly Comment[],
  replies: [] as readonly Comment[],
  /** Every page that was asked for. */
  reads: [] as Asked[],
  /** Set to say how the next requests end. */
  read: async (): Promise<unknown> => true,
  write: async (): Promise<unknown> => true,
  take: async (): Promise<unknown> => true,
  report: async (): Promise<unknown> => true,
  setAudience: async (): Promise<unknown> => true,
  written: [] as Written[],
  /** What was asked of the server about a comment, in order. */
  sent: [] as unknown[][],
  asked: [] as Question[],
  answers: [] as boolean[],
  told: [] as string[],
  toldSentry: [] as unknown[],
  blocked: [] as string[],
  /** What the numbers on a log were told. */
  logCounts: [] as unknown[][],
  isOffline: false,
  commentsOpen: true,
  screenReader: false,
  keyboard: 0,
  account: 1,
  /** What a screen reader was sent to. */
  focused: [] as unknown[],
  /** The rules were asked for. Call it for "I agree". */
  agree: null as (() => void) | null,
});
export const server = untouched();

vi.mock('react-native', async () => {
  const { reactNative } = await import('../../video-post/__tests__/fake-native');
  return {
    ...reactNative,
    AccessibilityInfo: {
      ...reactNative.AccessibilityInfo,
      setAccessibilityFocus: (id: number) => server.focused.push(id),
    },
    Image: { getSize: (_uri: string, found: () => void) => found() },
    findNodeHandle: (view: HTMLElement | null) => view?.textContent ?? null,
    Keyboard: { dismiss: () => (document.activeElement as HTMLElement | null)?.blur() },
  };
});
vi.mock('react-native-reanimated', async () => {
  const { reanimated } = await import('../../video-compare/__tests__/fake-reanimated');
  return {
    ...reanimated,
    Easing: { ...reanimated.Easing, out: (curve: unknown) => curve, cubic: null },
    withTiming: (target: unknown, _how?: object, done?: (isDone: boolean) => void) => {
      done?.(true);
      return target;
    },
    default: { View: (await import('../../video-post/__tests__/fake-native')).Box },
  };
});
vi.mock(
  'react-native-gesture-handler',
  async () => (await import('../../video-player/__tests__/fake-gestures')).gestureHandler,
);
vi.mock('react-native-safe-area-context', () => {
  const insets = { top: 47, bottom: 34, left: 0, right: 0 };
  return { useSafeAreaInsets: () => insets };
});
vi.mock('@shopify/flash-list', async () => (await import('../../video-player/__tests__/fake-sheets')).sheets.FlashList);
vi.mock('posthog-react-native', () => ({
  PostHogMaskView: ({ children }: { children?: ReactNode }) => <div data-testid="masked">{children}</div>,
}));
vi.mock('react-i18next', async () => (await import('../../video-post/__tests__/english')).reactI18next);
vi.mock('../../../hooks/use-auth-generation', () => ({ useAuthGeneration: () => server.account }));
vi.mock('../../../hooks/use-current-user-id', () => ({
  useStoredUserId: () => ({ userId: 'me', isResolving: false }),
}));
vi.mock('../../../hooks/use-reduce-motion', () => ({ useReduceMotion: () => false }));
vi.mock('../../../hooks/use-screen-reader-enabled', () => ({ useScreenReaderEnabled: () => server.screenReader }));
vi.mock('../../../hooks/use-typography-styles', () => ({
  useTypographyStyles: (create: (sizes: object) => object) => create({ subheadline: { fontSize: 15 } }),
}));
vi.mock('../../../lib/auth-store', () => ({
  captureAuthCredentialGeneration: () => server.account,
  isAuthCredentialGenerationCurrent: (generation: number) => generation === server.account,
}));
vi.mock('../../../lib/comments/comment-requests', () => ({
  readComments: async (_on: object, parent: string | null, limit: number, offset: number) => {
    server.reads.push({ parent, limit, offset });
    await server.read();
    const all = parent ? server.replies : server.comments;
    return { comments: all.slice(offset, offset + limit), hasMore: all.length > offset + limit };
  },
  deleteComment: async (uuid: string) => {
    server.sent.push(['delete', uuid]);
    return server.take();
  },
  removeCommentFromVideo: async (uuid: string) => {
    server.sent.push(['remove', uuid]);
    return server.take();
  },
  setCommentAudience: async (...what: unknown[]) => {
    server.sent.push(['audience', ...what]);
    return server.setAudience();
  },
  reportComment: async (...what: unknown[]) => {
    server.sent.push(['report', ...what]);
    return server.report();
  },
}));
vi.mock('../../../lib/connectivity/connectivity-store', () => ({
  getConnectivitySnapshot: () => ({ effectiveOffline: server.isOffline }),
}));
vi.mock('../../../lib/connectivity/use-connectivity', () => ({
  useConnectivity: () => ({ effectiveOffline: server.isOffline }),
}));
vi.mock('../../../lib/error-reporting', () => ({
  reportHandledError: (error: unknown) => void server.toldSentry.push(error),
}));
vi.mock('../../../lib/graphql/hooks', () => ({
  /** For the sheet with comments on everything that is no video. */
  useComments: () => ({ data: { comments: server.comments }, isPending: false }),
  useAddComment: () => ({
    mutateAsync: async (input: Written) => {
      server.written.push(input);
      await server.write();
      const now = new Date().toISOString();
      return {
        uuid: `new-${server.written.length}`,
        userId: 'me',
        userDisplayName: 'Alex',
        parentCommentUuid: null,
        ...input,
        isDeleted: false,
        replyCount: 0,
        upvotes: 0,
        downvotes: 0,
        voteScore: 0,
        userVote: 0,
        createdAt: now,
        updatedAt: now,
      };
    },
  }),
}));
vi.mock('../../../lib/graphql/hooks/tick-social-cache', () => ({
  patchTickSocial: (_client: object, ...change: unknown[]) => void server.logCounts.push(change),
}));
vi.mock('../../../lib/haptics', () => ({ hapticLight: () => {}, hapticSelection: () => {} }));
vi.mock('../../../lib/user-blocks/blocked-users', () => ({
  block: async (_client: object, { id }: { id: string }) => {
    server.blocked.push(id);
    return null;
  },
}));
vi.mock('../../../providers/dialog-provider', () => ({
  useConfirm: () => async (question: Question) => {
    server.asked.push(question);
    return server.answers.shift() ?? false;
  },
  useChoose:
    () =>
    async ({ title }: { title: string }) =>
      void server.told.push(title),
}));
vi.mock('../../../providers/theme-provider', () => ({
  useTheme: () => ({
    systemColors: { tertiaryFill: 'marked' },
    brandColors: {},
    sheet: { handleStyle: {}, corners: null },
  }),
  AlwaysDark: ({ children }: { children: ReactNode }) => children,
}));
vi.mock('../../gym-directory/panel-keyboard', () => ({ useKeyboardOverlap: () => server.keyboard }));
vi.mock('../../video-post/use-video-rules', () => ({
  useVideoRules: ({ about }: { about: string }) => {
    const [isOpen, setOpen] = useState(false);
    return {
      ask: (onAgreed: () => void) => {
        server.sent.push(['rules', about]);
        setOpen(true);
        server.agree = () => {
          setOpen(false);
          onAgreed();
        };
      },
      close: () => setOpen(false),
      sheet: isOpen ? <i data-testid="rules" /> : null,
      isOpen,
    };
  },
}));
vi.mock('../../video-post/use-climb-video-access', () => ({
  useClimbVideoAccess: () => ({ commentsOpen: server.commentsOpen }),
}));
vi.mock('../../../lib/climb-videos/video-comment-counts', () => ({
  videoCommentCounts: {
    get: () => undefined,
    subscribe: () => () => {},
    change: (_id: string, by: number) => {
      counted.push(by);
      return (isDone: boolean) => void counted.push(isDone ? 'kept' : 'taken back');
    },
  },
}));
vi.mock('expo-router', () => ({
  router: { push: ({ params }: { params: { userId: string } }) => void profiles.push(params.userId) },
}));
vi.mock('../../AccessibleTextInput', () => ({
  AccessibleTextInput: ({ ref, value, placeholder, maxLength, onChangeText, onFocus, onBlur }: InputProps) => (
    <textarea
      ref={ref}
      aria-label={placeholder}
      value={value}
      maxLength={maxLength}
      onChange={({ target }) => onChangeText(target.value)}
      onFocus={onFocus}
      onBlur={onBlur}
    />
  ),
}));
vi.mock(
  '../../ActivityIndicator',
  async () => (await import('../../video-post/__tests__/fake-native')).controls.ActivityIndicator,
);
vi.mock('../../AppMenu', async () => (await import('../../video-player/__tests__/fake-sheets')).sheets.AppMenu);
vi.mock('../../Button', async () => (await import('../../video-player/__tests__/fake-sheets')).sheets.Button);
vi.mock('../../ChromeIconButton', async () => (await import('../../video-player/__tests__/fake-app')).modules.chrome);
vi.mock('../../Icon', () => ({ Icon: () => null }));
vi.mock(
  '../../InlineSheetError',
  async () => (await import('../../video-post/__tests__/fake-native')).controls.InlineSheetError,
);
vi.mock('../../PressableAvatar', () => ({
  PressableAvatar: ({ userId, name, onOpenProfile }: FaceProps) => (
    <button onClick={() => onOpenProfile(userId)}>{`face of ${name}`}</button>
  ),
}));
vi.mock('../../PressableSurface', async () => {
  const { Box, controls } = await import('../../video-post/__tests__/fake-native');
  const { PressableSurface } = controls.PressableSurface;
  // One that can be adjusted is a box here, which has a button for each way.
  return {
    PressableSurface: (props: Parameters<typeof PressableSurface>[0] & Parameters<typeof Box>[0]) =>
      props.onAccessibilityAction ? <Box {...(props as Parameters<typeof Box>[0])} /> : <PressableSurface {...props} />,
  };
});
vi.mock('../../report-problem/ReportSheet', async () => {
  const { useEffect } = await import('react');
  return {
    ReportSheet: ({ title, subject, reasons, state, sent, onSend, onClose, onPresented }: ReportProps) => {
      useEffect(() => onPresented?.(), [onPresented]);
      return (
        <div role="dialog" aria-label={`${title} ${subject}`}>
          {state.kind === 'sent' ? sent : state.kind}
          {reasons.map(({ value, label }) => (
            <button key={value} onClick={() => onSend({ reason: value, note: null, alsoBlock: false })}>
              {label}
            </button>
          ))}
          <button onClick={onClose}>close the report</button>
        </div>
      );
    },
  };
});
vi.mock('../../SheetTopBar', () => ({ SHEET_TOP_BAR_HEIGHT: 56, SheetTopBar: () => null }));
vi.mock('../../Text', () => ({
  Text: ({ children, onPress, accessibilityActions = [], onAccessibilityAction }: TextProps) => (
    <span>
      {onPress ? (
        <a href="#time" onClick={onPress}>
          {children}
        </a>
      ) : (
        children
      )}
      {accessibilityActions.map(({ name, label }) => (
        <button key={name} onClick={() => onAccessibilityAction?.({ nativeEvent: { actionName: name } })}>
          {label}
        </button>
      ))}
    </span>
  ),
}));
vi.mock('../../TextAction', async () => (await import('../../video-player/__tests__/fake-app')).modules.textAction);

import { CompareDeck, FROM_THE_START, viewAt } from '../../video-compare/compare-deck';
import type { Playback } from '../../video-compare/use-deck';
import { native, resetNative } from '../../video-post/__tests__/fake-native';
import type { CommentsAt } from '../../video-player/open-video';
import { pageLayout } from '../../video-player/page-layout';
import type { ShownVideo } from '../../../lib/climb-videos/shown-video';
import { goneComments } from '../../../lib/comments/gone-comments';
import { useCommentsStage } from '../use-comments-stage';
import { useVideoComments } from '../use-video-comments';

type InputProps = {
  ref?: Ref<HTMLTextAreaElement>;
  value: string;
  placeholder: string;
  maxLength: number;
  onChangeText: (text: string) => void;
  onFocus: () => void;
  onBlur: () => void;
};
type FaceProps = { userId: string; name: string; onOpenProfile: (id: string) => void };
type TextProps = {
  children?: ReactNode;
  onPress?: () => void;
  accessibilityActions?: readonly { name: string; label: string }[];
  onAccessibilityAction?: (event: { nativeEvent: { actionName: string } }) => void;
};
type ReportProps = {
  title: string;
  subject: string | null;
  reasons: readonly { value: string; label: string }[];
  state: { kind: string };
  sent: string;
  onSend: (report: { reason: string; note: null; alsoBlock: boolean }) => void;
  onClose: () => void;
  onPresented?: () => void;
};

/** The video under the comments, 24 seconds long. */
export const video = {
  phase: 'running' as 'running' | 'paused',
  at: 7,
  isThere: true,
  isActive: true,
  did: [] as string[],
  redraw: () => {},
};
/** How far the number of comments moved, and what came back for it. */
export const counted: (number | 'taken back' | 'kept')[] = [];
export const profiles: string[] = [];
let client = new QueryClient();

export function resetComments() {
  Object.assign(server, untouched());
  Object.assign(video, { phase: 'running', at: 7, isThere: true, isActive: true, did: [] });
  resetNative();
  goneComments.clear();
  counted.length = 0;
  profiles.length = 0;
  client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
}

const NOBODY = { onClock: () => {}, onView: () => {} };
const atOnce = (then: () => void) => then();

type PageProps = { isMine?: boolean; startAt?: CommentsAt };
function Page({ isMine = false, startAt }: PageProps) {
  const [, setDrawn] = useState(0);
  video.redraw = () => setDrawn((count) => count + 1);
  const deck = useMemo(() => {
    const made = new CompareDeck({}, NOBODY, FROM_THE_START);
    const goes = (phase: 'running' | 'paused', did: string) => {
      video.did.push(did);
      video.phase = phase;
      video.redraw();
    };
    made.pause = () => goes('paused', 'pause');
    made.send = ({ type }) => goes('running', type);
    made.seek = (to) => {
      video.at = to;
      goes(video.phase, `go to ${to}`);
    };
    return made;
  }, []);
  const playback = {
    deck,
    timeline: { total: 24 },
    view: { ...viewAt(FROM_THE_START), phase: video.phase, elapsed: video.at },
    ready: true,
  } as Playback;
  const page = pageLayout(native.window, { top: 47, bottom: 34, left: 0, right: 0 }, { width: 720, height: 1280 });
  const { button, open, sheet } = useVideoComments({
    video: { id: 'video-1', isMine, commentCount: 3 } as ShownVideo,
    canComment: video.isThere,
    isActive: video.isActive,
    startAt,
    leave: atOnce,
  });
  const { frameStyle, panel } = useCommentsStage(open, page, playback);
  return (
    <>
      <i data-testid="video" data-style={JSON.stringify(frameStyle)} />
      {panel}
      {sheet}
      {button ? (
        <button ref={button.ref as Ref<HTMLButtonElement>} onClick={button.onPress}>
          open the comments
        </button>
      ) : null}
    </>
  );
}

export const settled = () =>
  act(async () => {
    await vi.dynamicImportSettled();
    // React Query hands over its answers in a timer.
    await new Promise((resolve) => setTimeout(resolve));
  });
const drawPage = (props: PageProps) =>
  render(
    <QueryClientProvider client={client}>
      <Page {...props} />
    </QueryClientProvider>,
  );
export async function openComments(props: PageProps = {}) {
  const view = drawPage(props);
  await press('open the comments');
  return view;
}
/** They tapped a notice about a comment. */
export async function comeFor(commentUuid: string | null, parentCommentUuid: string | null = null) {
  const view = drawPage({ startAt: { commentUuid, parentCommentUuid } });
  await settled();
  return view;
}
export const press = async (name: string | RegExp, role = 'button') => {
  fireEvent.click(screen.getByRole(role, { name }));
  await settled();
};
export const has = (name: string | RegExp, role = 'button') => screen.queryByRole(role, { name }) !== null;
export const panel = () => screen.queryByTestId('comments-panel');
export const field = () => screen.getByRole<HTMLTextAreaElement>('textbox');
export const types = async (words: string) => {
  act(() => field().focus());
  fireEvent.change(field(), { target: { value: words } });
  await settled();
};
/** What stands in the list, a line for each. */
export const lines = () => screen.queryAllByRole('listitem').map((line) => line.textContent ?? '');
/** The line with these words in it. */
export const lineOf = (words: string) => {
  const line = screen.queryAllByRole('listitem').find((each) => each.textContent?.includes(words));
  if (!line) {
    throw new Error(`No comment says "${words}"`);
  }
  return within(line);
};
export const pressOn = async (words: string, name: string | RegExp) => {
  fireEvent.click(lineOf(words).getByRole('button', { name }));
  await settled();
};
/** A request that is on its way until the test lets it end. */
export function held() {
  let end = (_result: Promise<unknown>) => {};
  const wait = () => new Promise<unknown>((resolve) => (end = resolve));
  return {
    wait,
    end: async (result: Promise<unknown> = Promise.resolve(true)) => {
      end(result);
      await settled();
    },
  };
}
export const refused = (code: string) => async () => {
  const errors = [{ message: 'no', extensions: { code } }];
  throw Object.assign(new Error('no'), { response: { status: 200, errors } });
};
/** An error the server has only words for. */
export const says = (message: string) => async () => {
  throw Object.assign(new Error(message), { response: { status: 200, errors: [{ message }] } });
};
export const breaks = async () => {
  throw new Error('no');
};
