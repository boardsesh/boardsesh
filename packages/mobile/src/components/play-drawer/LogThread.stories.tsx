import { useCallback, useMemo, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import {
  NOTED_LOGS,
  PLAIN_LOGS,
  STORY_ANGLE,
  STORY_BOARD,
  STORY_GRADE_ID,
  STORY_SUBTITLE,
  StoryLogSocial,
  storyLog,
} from '../../dev/stories/climber-log-fixtures';
import { LOG_VIDEOS } from '../../dev/fixtures/log-videos';
import { StoryLogVideos } from '../../dev/stories/StoryLogVideos';
import type { ComponentStory, StoryModule, StoryRenderControls } from '../../dev/stories/types';
import type { LogVideos } from '../../lib/climb-videos/log-videos';
import type { BottomSheet } from '../sheet-presentation';
import { SheetTopBar } from '../SheetTopBar';
import { threadRows, type Replies } from '../video-comments/thread-rows';
import BeforeYouPostSheet from '../video-post/BeforeYouPostSheet';
import { CommentSheetView, type CommentSheetComment } from '../you/CommentSheetView';
import { CommentThread } from '../you/CommentThread';
import { formatRelativeTime } from '../../lib/format-relative-time';
import type { ManagedSheetHandle } from '../../providers/sheet-presentation-provider';
import { LogThreadLead, THREAD_PICTURE } from './climbers/LogThreadLead';
import type { ClimberLog } from './climbers/climber-log-model';
import { formatClimbSubtitle } from './logbook/log-lines';
import { useLogWords } from './climbers/use-log-words';

// The comments on a log, in the thread that its row, its card and the player open. Nothing in them is sent
// anywhere. "Remove from your log" is in the ⋯ of `ownLog`. For large text set it on the phone: `largeText` has
// everything open that takes room.

const noop = () => {};
const NOTHING: readonly never[] = [];
const NOBODY: ReadonlySet<string> = new Set();
const ME = 'story-robin-kay';

function reply(
  name: string,
  body: string,
  log: ClimberLog,
  changes: Partial<CommentSheetComment> = {},
): CommentSheetComment {
  const slug = name.toLowerCase().replaceAll(' ', '-');
  return {
    uuid: `story-reply-${slug}`,
    userId: `story-${slug}`,
    userDisplayName: name,
    entityType: 'tick',
    entityId: log.uuid,
    parentCommentUuid: null,
    body,
    isDeleted: false,
    replyCount: 0,
    upvotes: 0,
    downvotes: 0,
    voteScore: 0,
    userVote: 0,
    createdAt: log.climbedAt,
    updatedAt: log.climbedAt,
    ...changes,
  };
}

const [NOTED] = NOTED_LOGS;
const ASKED = reply('Ada Okafor', 'Did the heel stay on for the cross, or did you cut?', NOTED, { replyCount: 2 });
const COMMENTS = [ASKED, reply('Mika Lind', 'It stays if you sit low. I cut on every try before that.', NOTED)];
const ANSWERS: Replies = {
  comments: [
    reply('Robin Kay', 'Same here. Low hips, then it is over.', NOTED, { parentCommentUuid: ASKED.uuid }),
    reply('Jo Park', 'I cut, and caught it on the third go.', NOTED, { parentCommentUuid: ASKED.uuid }),
  ],
  hasFailed: false,
};
const OWN_LOG = storyLog('Robin Kay', {
  attemptCount: 3,
  comment: 'Left heel on before the big move, then it is over.',
  upvotes: 3,
  commentCount: 1,
});
const LONG_NAME_LOG = storyLog('Wilhelmina van der Straaten-Oosterhuis', {
  attemptCount: 12,
  comment: 'Right hand to the far side of the sloper, then walk the feet.',
  upvotes: 4,
  commentCount: 2,
});
// The grade leads: a name this long is cut at its end, and the grade is whole.
const LONG_NAME_SUBTITLE = formatClimbSubtitle('The Slow Unravelling of a Perfectly Good Heel Hook', 'V4');
const OWN_COMMENTS = [
  reply('Priya Nair', 'That heel worked for me too. Thanks!', OWN_LOG),
  reply('Robin Kay', 'Nice, see you on the wall.', OWN_LOG),
];

type ThreadProps = StoryRenderControls & {
  log: ClimberLog;
  comments?: readonly CommentSheetComment[];
  /** Of `ASKED`, when they are open. */
  replies?: Replies;
  own?: boolean;
  signedOut?: boolean;
  subtitle?: string;
  videos?: LogVideos;
  draft?: string;
  /** They answer `ASKED`. */
  isReplying?: boolean;
  /** The server asked for the community rules before the first comment. */
  rulesFirst?: boolean;
};

function Thread({
  onReady,
  log,
  comments = NOTHING,
  replies,
  own = false,
  signedOut = false,
  subtitle = STORY_SUBTITLE,
  videos,
  draft: written = '',
  isReplying = false,
  rulesFirst = false,
}: ThreadProps) {
  const { t } = useTranslation('session');
  const { t: common } = useTranslation('common');
  const [visible, setVisible] = useState(true);
  const [draft, setDraft] = useState(written);
  // The rules are a sheet on this one, as in the app, and it only has an id once it is up.
  const sheetRef = useRef<BottomSheet | null>(null);
  const [rulesOn, setRulesOn] = useState<string | undefined>();
  const [rulesUp, setRulesUp] = useState(true);
  const words = useLogWords(STORY_BOARD, STORY_ANGLE, STORY_GRADE_ID);
  const close = useCallback(() => setVisible(false), []);
  const closeRules = useCallback(() => setRulesUp(false), []);
  const thread = useMemo(
    () => ({
      rows: threadRows(comments, new Map(replies ? [[ASKED.uuid, replies]] : []), NOBODY),
      status: 'ready' as const,
      hasMore: false,
      isLoadingMore: false,
      loadMore: () => undefined,
      tryAgain: () => undefined,
      toggleReplies: noop,
    }),
    [comments, replies],
  );
  const row = useMemo(
    () => ({
      viewerId: signedOut ? undefined : ME,
      owns: own ? ('log' as const) : null,
      videoSeconds: null,
      onGoTo: noop,
      onReply: signedOut ? undefined : noop,
      onAct: noop,
      onOpenProfile: noop,
    }),
    [own, signedOut],
  );
  const emptyText = own ? t('mobile.climberLogs.thread.emptyOwn') : t('mobile.climberLogs.thread.empty');
  return (
    <CommentSheetView
      sheetRef={sheetRef}
      visible={visible}
      header={
        <SheetTopBar
          title={t('mobile.climberLogs.thread.title')}
          subtitle={subtitle}
          leading={{ kind: 'close', onPress: close }}
        />
      }
      lead={
        <LogThreadLead
          log={log}
          words={words}
          onOpenProfile={own ? undefined : noop}
          videos={videos ? <StoryLogVideos videos={videos} style={THREAD_PICTURE} /> : null}
          social={<StoryLogSocial log={log} inThread />}
        />
      }
      placeholder={t('mobile.climberLogs.thread.placeholder')}
      signInPrompt={t('mobile.climberLogs.thread.signIn')}
      onSignIn={noop}
      comments={NOTHING}
      thread={<CommentThread thread={thread} row={row} emptyText={emptyText} />}
      loading={false}
      canComment={!signedOut}
      draft={draft}
      replyingTo={isReplying ? common('comment.replyingTo', { name: ASKED.userDisplayName }) : null}
      isPending={false}
      submitError={null}
      errorVisible={false}
      errorScope="story-log-thread"
      renderAvatar={() => null}
      renderAudienceControl={() => null}
      formatTime={formatRelativeTime}
      onChangeDraft={setDraft}
      onSubmit={noop}
      onClose={close}
      onPresented={
        rulesFirst ? () => setRulesOn((sheetRef.current as Partial<ManagedSheetHandle> | null)?.sheetId) : onReady
      }
    >
      {rulesOn ? (
        <BeforeYouPostSheet
          about="comment"
          nested={{ parentSheetId: rulesOn, presenterGroup: `comment:${rulesOn}` }}
          visible={rulesUp}
          isAgreeing={false}
          isOffline={false}
          trouble={null}
          onAgree={closeRules}
          onReadRules={noop}
          onClose={closeRules}
          onFullyDismissed={noop}
          onPresented={onReady}
        />
      ) : null}
    </CommentSheetView>
  );
}

const open = (name: string, props: Omit<ThreadProps, keyof StoryRenderControls>): ComponentStory => ({
  name,
  layout: 'fullscreen',
  readiness: 'explicit',
  render: (controls) => <Thread {...controls} {...props} />,
});

const stories: StoryModule = {
  title: "Play drawer / A log's comments",
  stories: {
    withNote: open('A log with a note and comments', { log: NOTED, comments: COMMENTS }),
    video: open('A log with a note and a video', { log: NOTED, comments: COMMENTS, videos: LOG_VIDEOS.one }),
    replies: open('A log with a video, and the replies to a comment open', {
      log: NOTED,
      comments: COMMENTS,
      replies: ANSWERS,
      videos: LOG_VIDEOS.one,
    }),
    replying: open('Replying to somebody', {
      log: NOTED,
      comments: COMMENTS,
      isReplying: true,
      draft: 'It stayed on, but only just.',
    }),
    rulesFirst: open('The rules come first', { log: NOTED, comments: COMMENTS, draft: 'So smooth!', rulesFirst: true }),
    signedOut: open('Signed out: to read, with a way to sign in', {
      log: NOTED,
      comments: COMMENTS,
      replies: ANSWERS,
      signedOut: true,
    }),
    ownLog: open('Your own log: Remove from your log in the menu', { log: OWN_LOG, comments: OWN_COMMENTS, own: true }),
    ownVideos: open('Your own log, with a posted video and saved attempts', {
      log: OWN_LOG,
      comments: OWN_COMMENTS,
      own: true,
      videos: LOG_VIDEOS.mixed,
    }),
    noNote: open('A log with nothing written, no comments yet', { log: PLAIN_LOGS[0] }),
    longName: open('A climb and a climber with long names', {
      log: LONG_NAME_LOG,
      comments: COMMENTS,
      subtitle: LONG_NAME_SUBTITLE,
    }),
    largeText: open('Everything that takes room at once, for large text', {
      log: LONG_NAME_LOG,
      comments: COMMENTS,
      replies: ANSWERS,
      subtitle: LONG_NAME_SUBTITLE,
      videos: LOG_VIDEOS.mixed,
      isReplying: true,
      draft: 'Hip in, then pull with the left heel. It feels far, and then it doesn’t.',
    }),
  },
};
export default stories;
