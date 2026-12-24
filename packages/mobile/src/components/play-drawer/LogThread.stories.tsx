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
import type { StoryModule, StoryRenderControls } from '../../dev/stories/types';
import { Avatar } from '../Avatar';
import { SheetTopBar } from '../SheetTopBar';
import { CommentSheetView, type CommentSheetComment } from '../you/CommentSheetView';
import { formatRelativeTime } from '../../lib/format-relative-time';
import { LogThreadLead } from './climbers/LogThreadLead';
import type { ClimberLog } from './climbers/climber-log-model';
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
const OWN_REPLIES = [reply('Priya Nair', 'That heel worked for me too. Thanks!', OWN_LOG)];

type ThreadProps = StoryRenderControls & {
  log: ClimberLog;
  replies?: readonly CommentSheetComment[];
  own?: boolean;
};

function Thread({ onReady, log, replies = NO_REPLIES, own = false }: ThreadProps) {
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
          subtitle={STORY_SUBTITLE}
          leading={{ kind: 'close', onPress: close }}
        />
      }
      lead={
        <LogThreadLead
          log={log}
          words={words}
          onOpenProfile={own ? undefined : noop}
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
    noNote: {
      name: 'A log with nothing written, no replies yet',
      layout: 'fullscreen',
      readiness: 'explicit',
      render: (controls) => <Thread {...controls} log={PLAIN_LOGS[0]} />,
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
