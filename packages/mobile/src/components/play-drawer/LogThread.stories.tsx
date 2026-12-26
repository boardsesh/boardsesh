import { useCallback, useState } from 'react';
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
import type { StoryModule, StoryRenderControls } from '../../dev/stories/types';
import type { LogVideos } from '../../lib/climb-videos/log-videos';
import { Avatar } from '../Avatar';
import { SheetTopBar } from '../SheetTopBar';
import { CommentSheetView, type CommentSheetComment } from '../you/CommentSheetView';
import { formatRelativeTime } from '../../lib/format-relative-time';
import { LogThreadLead, THREAD_PICTURE } from './climbers/LogThreadLead';
import type { ClimberLog } from './climbers/climber-log-model';
import { formatClimbSubtitle } from './logbook/log-lines';
import { useLogWords } from './climbers/use-log-words';

const noop = () => {};
const NO_REPLIES: readonly CommentSheetComment[] = [];

function reply(name: string, body: string, log: ClimberLog): CommentSheetComment {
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
  };
}

const [NOTED] = NOTED_LOGS;
const REPLIES = [
  reply('Ada Okafor', 'Did the heel stay on for the cross, or did you cut?', NOTED),
  reply('Mika Lind', 'It stays if you sit low. I cut on every try before that.', NOTED),
];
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
const OWN_REPLIES = [reply('Priya Nair', 'That heel worked for me too. Thanks!', OWN_LOG)];

type ThreadProps = StoryRenderControls & {
  log: ClimberLog;
  replies?: readonly CommentSheetComment[];
  own?: boolean;
  subtitle?: string;
  videos?: LogVideos;
};

function Thread({ onReady, log, replies = NO_REPLIES, own = false, subtitle = STORY_SUBTITLE, videos }: ThreadProps) {
  const { t } = useTranslation('session');
  const [visible, setVisible] = useState(true);
  const [draft, setDraft] = useState('');
  const words = useLogWords(STORY_BOARD, STORY_ANGLE, STORY_GRADE_ID);
  const close = useCallback(() => setVisible(false), []);
  return (
    <CommentSheetView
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
      emptyText={own ? t('mobile.climberLogs.thread.emptyOwn') : t('mobile.climberLogs.thread.empty')}
      placeholder={t('mobile.climberLogs.thread.placeholder')}
      comments={replies}
      loading={false}
      canComment
      draft={draft}
      isPending={false}
      submitError={null}
      errorVisible={false}
      errorScope="story-log-thread"
      renderAvatar={(comment) => <Avatar uri={null} name={comment.userDisplayName} size={36} />}
      renderAudienceControl={() => null}
      formatTime={formatRelativeTime}
      onChangeDraft={setDraft}
      onSubmit={noop}
      onClose={close}
      onPresented={onReady}
    />
  );
}

const stories: StoryModule = {
  title: "Play drawer / A log's replies",
  stories: {
    withNote: {
      name: 'A log with a note and replies',
      layout: 'fullscreen',
      readiness: 'explicit',
      render: (controls) => <Thread {...controls} log={NOTED} replies={REPLIES} />,
    },
    video: {
      name: 'A log with a note and a video',
      layout: 'fullscreen',
      readiness: 'explicit',
      render: (controls) => <Thread {...controls} log={NOTED} replies={REPLIES} videos={LOG_VIDEOS.one} />,
    },
    ownVideos: {
      name: 'Your own log, with a posted video and saved attempts',
      layout: 'fullscreen',
      readiness: 'explicit',
      render: (controls) => <Thread {...controls} log={OWN_LOG} replies={OWN_REPLIES} own videos={LOG_VIDEOS.mixed} />,
    },
    noNote: {
      name: 'A log with nothing written, no replies yet',
      layout: 'fullscreen',
      readiness: 'explicit',
      render: (controls) => <Thread {...controls} log={PLAIN_LOGS[0]} />,
    },
    longName: {
      name: 'A climb and a climber with long names',
      layout: 'fullscreen',
      readiness: 'explicit',
      render: (controls) => (
        <Thread {...controls} log={LONG_NAME_LOG} replies={REPLIES} subtitle={LONG_NAME_SUBTITLE} />
      ),
    },
    ownLog: {
      name: 'Your own log',
      layout: 'fullscreen',
      readiness: 'explicit',
      render: (controls) => <Thread {...controls} log={OWN_LOG} replies={OWN_REPLIES} own />,
    },
  },
};
export default stories;
