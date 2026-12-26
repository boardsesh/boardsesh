import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import type { TextInputInstance } from 'react-native';
import { Gesture } from 'react-native-gesture-handler';
import { useTranslation } from 'react-i18next';
import type { Comment } from '@boardsesh/shared-schema';
import { ANSWERS, ASKED, COMMENTS, MINE } from '../../dev/fixtures/comments';
import { ownVideo, theirVideo } from '../../dev/fixtures/videos';
import type { ComponentStory, StoryModule, StoryRenderControls } from '../../dev/stories/types';
import { VideoPageScene } from '../../dev/stories/VideoPageScene';
import { withTime } from '../../lib/comments/comment-times';
import type { CommentTrouble } from '../../lib/comments/comment-trouble';
import { AlwaysDark } from '../../providers/theme-provider';
import ReportCommentSheet from '../comments/ReportCommentSheet';
import { useCommentTroubleWords } from '../comments/use-comment-trouble-words';
import { useKeyboardOverlap } from '../gym-directory/panel-keyboard';
import BeforeYouPostSheet from '../video-post/BeforeYouPostSheet';
import { heightOf } from './comments-layout';
import { CommentsPanelView } from './CommentsPanelView';
import { threadRows, type Replies } from './thread-rows';
import type { CommentsStage, OpenComments } from './use-comments-stage';
import type { ThreadStatus } from './use-comment-thread';

// The comments on a video (#9146), over a page of the player. Nothing in them is sent anywhere. For large text
// set it on the phone: `largeText` has everything open that takes room.

const noop = () => {};
const NOBODY: ReadonlySet<string> = new Set();
const SECONDS = 24;
const AT = 7;

type Look = {
  comments?: readonly Comment[];
  status?: ThreadStatus;
  hasMore?: boolean;
  /** Of `ASKED`. */
  replies?: Replies;
  /** The one a notice brought them to. */
  goTo?: string;
  /** Under a video of theirs. */
  isMine?: boolean;
  isTall?: boolean;
  /** With the keyboard up, and the video waiting. */
  isTyping?: boolean;
  draft?: string;
  replyTo?: Comment;
  trouble?: CommentTrouble;
};

function Panel({ stage, look }: { stage: CommentsStage; look: Look }) {
  const { t } = useTranslation('common');
  const { layout, shown } = stage;
  const { comments = COMMENTS, status = 'ready', hasMore = false, replies, isMine = false, isTyping = false } = look;
  const keyboard = useKeyboardOverlap();
  const [isTall, setTall] = useState(look.isTall ?? false);
  const settled = heightOf(layout, isTall, keyboard);
  // It stands where it belongs from the first frame, so a picture never has it on its way.
  useLayoutEffect(() => {
    shown.value = settled;
  }, [shown, settled]);
  const gesture = useMemo(() => Gesture.Pan().enabled(false), []);
  const [draft, setDraft] = useState(look.draft ?? '');
  const input = useRef<TextInputInstance>(null);
  useEffect(() => {
    if (isTyping) {
      input.current?.focus();
    }
  }, [isTyping]);
  const trouble = useCommentTroubleWords(look.trouble ?? null);
  const rows = useMemo(
    () => threadRows(comments, new Map(replies ? [[ASKED.uuid, replies]] : []), NOBODY),
    [comments, replies],
  );
  const row = useMemo(
    () => ({
      viewerId: MINE.userId,
      owns: isMine ? ('video' as const) : null,
      videoSeconds: SECONDS,
      onGoTo: noop,
      onReply: noop,
      onAct: noop,
      onOpenProfile: noop,
    }),
    [isMine],
  );
  const time = isTyping || look.draft ? '0:07' : null;
  return (
    <CommentsPanelView
      layout={layout}
      shown={shown}
      height={{ settled, isTall, setTall, close: noop, gesture }}
      keyboard={keyboard}
      rows={status === 'ready' ? rows : []}
      goTo={look.goTo}
      status={status}
      hasMore={hasMore}
      isLoadingMore={false}
      onLoadMore={noop}
      onTryAgain={noop}
      onToggleReplies={noop}
      row={row}
      composer={{
        ref: input,
        draft,
        replyingTo: look.replyTo ? t('comment.replyingTo', { name: look.replyTo.userDisplayName }) : null,
        time,
        trouble,
        isSending: false,
        onChange: setDraft,
        onStopReplying: noop,
        onAddTime: () => time && setDraft((now) => withTime(now, time)),
        onSend: noop,
        onFocus: noop,
        onBlur: noop,
      }}
    />
  );
}

function Scene({ look, ...controls }: StoryRenderControls & { look: Look }) {
  const comments = useCallback<OpenComments>((stage) => <Panel stage={stage} look={look} />, [look]);
  const isWaiting = look.isTyping || look.draft !== undefined;
  const count = (look.comments ?? COMMENTS).length;
  const video = look.isMine
    ? { ...ownVideo({ kind: 'live' }), commentCount: count }
    : theirVideo({ commentCount: count });
  return (
    <AlwaysDark>
      <VideoPageScene
        {...controls}
        video={video}
        moment={isWaiting ? 'paused' : 'playing'}
        at={AT}
        comments={comments}
      />
    </AlwaysDark>
  );
}

const open = (name: string, look: Look = {}): ComponentStory => ({
  name,
  layout: 'fullscreen',
  readiness: 'explicit',
  render: (controls) => <Scene {...controls} look={look} />,
});

/** What a refusal for the rules opens over the comments. */
function RulesFirst({ onReady, onError }: StoryRenderControls) {
  const [isUp, setUp] = useState(true);
  return (
    <>
      <Scene look={{ draft: 'So smooth at 0:07!' }} onReady={noop} onError={onError} />
      <BeforeYouPostSheet
        about="comment"
        visible={isUp}
        isAgreeing={false}
        isOffline={false}
        trouble={null}
        onAgree={() => setUp(false)}
        onReadRules={noop}
        onClose={() => setUp(false)}
        onFullyDismissed={noop}
        onPresented={onReady}
      />
    </>
  );
}

const stories: StoryModule = {
  title: 'Beta videos / Comments',
  stories: {
    none: open('No comments yet', { comments: [] }),
    many: open('Many', { hasMore: true }),
    replies: open('With the replies to one open', { isTall: true, replies: { comments: ANSWERS, hasFailed: false } }),
    fromNotice: open('Opened from a notice, at the reply it is about', {
      goTo: ANSWERS[0].uuid,
      replies: { comments: ANSWERS, hasFailed: false },
    }),
    repliesFailed: open('Replies that did not load', { replies: { comments: undefined, hasFailed: true } }),
    own: open('Their own on top: Delete in its menu', {
      comments: [MINE, ...COMMENTS.filter((each) => each !== MINE)],
    }),
    onYourVideo: open('On a video of theirs: Remove in the menu', { isMine: true }),
    deleted: open('An empty place with replies under it', {
      comments: COMMENTS.map((each) => (each === ASKED ? { ...each, isDeleted: true, body: null } : each)),
    }),
    typing: open('Typing, with the time of the video in reach', { isTyping: true, draft: 'Left foot first' }),
    replying: open('Replying to somebody', { replyTo: ASKED, draft: 'The big one, at 0:07' }),
    refused: open('Words the server doesn’t take', { draft: 'Something unkind', trouble: 'words' }),
    commentsOff: open('Comments switched off meanwhile', { draft: 'So smooth!', trouble: 'off' }),
    stopped: open('Somebody who can’t comment', { draft: 'So smooth!', trouble: 'stopped' }),
    offline: open('No signal while sending', { draft: 'So smooth!', trouble: 'offline' }),
    sendFailed: open('Did not go up', { draft: 'So smooth!', trouble: 'failed' }),
    rulesNeeded: {
      name: 'The rules come first',
      layout: 'fullscreen',
      readiness: 'explicit',
      render: (controls) => <RulesFirst {...controls} />,
    },
    loading: open('Loading', { status: 'loading' }),
    failed: open('Did not load', { status: 'failed' }),
    notLoadedOffline: open('No signal while loading', { status: 'offline' }),
    tall: open('Dragged up, at 90%', { isTall: true, hasMore: true }),
    largeText: open('Everything that takes room at once, for large text', {
      isTall: true,
      hasMore: true,
      replies: { comments: ANSWERS, hasFailed: false },
      replyTo: COMMENTS[3],
      draft: 'Hip in at 0:03, then pull with the left heel. It feels far, and then it doesn’t.',
      trouble: 'words',
    }),
    report: {
      name: 'Report a comment',
      layout: 'fullscreen',
      readiness: 'explicit',
      render: ({ onReady }) => (
        <ReportCommentSheet
          climberName="Robin"
          state={{ kind: 'writing', trouble: null }}
          isOffline={false}
          onSend={noop}
          onBlockAgain={noop}
          onClose={noop}
          onPresented={onReady}
        />
      ),
    },
  },
};
export default stories;
