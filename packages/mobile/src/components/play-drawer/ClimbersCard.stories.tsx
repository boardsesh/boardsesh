import { useTranslation } from 'react-i18next';
import {
  LIKE_YOU_LOGS,
  NOTED_LOGS,
  PLAIN_LOGS,
  STORY_ANGLE,
  STORY_BOARD,
  STORY_CONTEXT,
  STORY_GRADE_ID,
  renderStoryVideos,
  StoryLogSocial,
  withoutSocial,
} from '../../dev/stories/climber-log-fixtures';
import type { StoryModule } from '../../dev/stories/types';
import { CollapsibleSection } from '../CollapsibleSection';
import { getCachedNumberFormat } from '../../lib/intl-formatter-cache';
import { ClimbersCardView } from './climbers/ClimbersCardView';
import { planClimbersCard, type ClimberEntry, type ClimberLog } from './climbers/climber-log-model';
import { useLogWords } from './climbers/use-log-words';

const noop = () => {};
const renderSocial = (entry: ClimberEntry) => <StoryLogSocial log={entry.log} />;
const NOBODY: readonly ClimberLog[] = [];

type CardProps = {
  noted?: readonly ClimberLog[];
  likeYou?: readonly ClimberLog[];
  plain?: readonly ClimberLog[];
  count: number | null;
  viewerHasLogged?: boolean;
  signedOut?: boolean;
  withVideos?: boolean;
};

/** The section as the player draws it, open. */
function Card({
  noted = NOTED_LOGS,
  likeYou = LIKE_YOU_LOGS,
  plain = PLAIN_LOGS,
  count,
  viewerHasLogged = true,
  signedOut = false,
  withVideos = false,
}: CardProps) {
  const { t, i18n } = useTranslation('session');
  const words = useLogWords(STORY_BOARD, STORY_ANGLE, STORY_GRADE_ID);
  const plan = planClimbersCard({
    everyone: [...noted, ...plain],
    withNotes: noted,
    likeMe: likeYou,
    viewerId: undefined,
    viewerHasLogged,
    context: signedOut ? { ...STORY_CONTEXT, followedUserIds: new Set() } : STORY_CONTEXT,
  });
  return (
    <CollapsibleSection
      title={t('mobile.climberLogs.title')}
      titleDetail={count === null ? undefined : getCachedNumberFormat(i18n.language).format(count)}
      defaultExpanded
    >
      <ClimbersCardView
        plan={plan}
        count={count}
        words={words}
        onPressEntry={noop}
        renderSocial={renderSocial}
        renderVideos={withVideos ? renderStoryVideos : undefined}
        onSeeAll={noop}
      />
    </CollapsibleSection>
  );
}

const signedOutLogs = NOTED_LOGS.map((log) => ({ ...log, userVote: 0, sharedSends: null }));

const stories: StoryModule = {
  title: 'Play drawer / Climbers card',
  stories: {
    notes: { name: 'Notes, and climbers like you', render: () => <Card count={16} /> },
    videos: { name: 'Notes with a video on the log', render: () => <Card count={16} withVideos /> },
    quiet: { name: 'Nobody has written anything, and you follow Ben', render: () => <Card noted={NOBODY} count={7} /> },
    notLogged: {
      name: 'You have not logged it: three notes',
      render: () => <Card count={16} viewerHasLogged={false} />,
    },
    oldServer: {
      name: 'A server without likes, replies or a count',
      render: () => (
        <Card
          noted={NOTED_LOGS.map(withoutSocial)}
          plain={PLAIN_LOGS.map(withoutSocial)}
          likeYou={NOBODY}
          count={null}
        />
      ),
    },
    signedOut: {
      name: 'Signed out',
      render: () => <Card noted={signedOutLogs} likeYou={NOBODY} count={16} viewerHasLogged={false} signedOut />,
    },
    largeCount: { name: 'A climb a lot of people have logged', render: () => <Card count={2164} /> },
  },
};
export default stories;
