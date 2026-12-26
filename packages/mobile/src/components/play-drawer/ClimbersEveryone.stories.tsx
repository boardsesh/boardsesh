import { useCallback, useState } from 'react';
import { useTranslation } from 'react-i18next';
import {
  LIKE_YOU_LOGS,
  NOTED_LOGS,
  PLAIN_LOGS,
  STORY_ANGLE,
  STORY_BOARD,
  STORY_CONTEXT,
  STORY_GRADE_ID,
  STORY_SUBTITLE,
  hasStoryVideos,
  renderStoryVideos,
  StoryLogSocial,
} from '../../dev/stories/climber-log-fixtures';
import type { StoryModule, StoryRenderControls } from '../../dev/stories/types';
import { useClimberColumns } from './climbers/ClimbersCardView';
import { EveryoneSheetView } from './climbers/EveryoneSheetView';
import { FollowClimberButtonView } from './climbers/FollowClimberButtonView';
import {
  buildEveryoneItems,
  NO_FILTERS,
  type ClimberEntry,
  type ClimberLog,
  type EveryoneFilters,
} from './climbers/climber-log-model';
import { useLogWords } from './climbers/use-log-words';

const noop = () => {};
const renderSocial = (entry: ClimberEntry) => <StoryLogSocial log={entry.log} />;
const renderFollow = (entry: ClimberEntry) =>
  !entry.following && entry.sharedSends !== null ? (
    <FollowClimberButtonView name={entry.log.userDisplayName ?? ''} requested={false} loading={false} onPress={noop} />
  ) : null;
const NOBODY: readonly ClimberLog[] = [];
const bySharedSends = (first: ClimberLog, second: ClimberLog) => (second.sharedSends ?? 0) - (first.sharedSends ?? 0);
const LIKE_YOU_NOTED = NOTED_LOGS.filter((log) => log.sharedSends != null).sort(bySharedSends);

type ListProps = StoryRenderControls & {
  filters?: Partial<EveryoneFilters>;
  noted?: readonly ClimberLog[];
  others?: readonly ClimberLog[];
  empty?: boolean;
  count?: number;
  withVideos?: boolean;
};

function List({
  onReady,
  filters,
  noted = NOTED_LOGS,
  others = NOBODY,
  empty = false,
  count = 16,
  withVideos = false,
}: ListProps) {
  const { t } = useTranslation('session');
  const [visible, setVisible] = useState(true);
  const [chosen, setChosen] = useState<EveryoneFilters>({ ...NO_FILTERS, ...filters });
  const columns = useClimberColumns();
  const words = useLogWords(STORY_BOARD, STORY_ANGLE, STORY_GRADE_ID);
  const close = useCallback(() => setVisible(false), []);
  const toggle = useCallback(
    (filter: keyof EveryoneFilters) => setChosen((current) => ({ ...current, [filter]: !current[filter] })),
    [],
  );
  const clear = useCallback(() => setChosen(NO_FILTERS), []);
  return (
    <EveryoneSheetView
      visible={visible}
      count={count}
      subtitle={STORY_SUBTITLE}
      items={buildEveryoneItems({
        noted,
        others,
        viewerId: undefined,
        columns,
        hasVideo: withVideos ? hasStoryVideos : undefined,
        context: STORY_CONTEXT,
      })}
      filters={chosen}
      angle={STORY_ANGLE}
      columns={columns}
      likeYouAvailable
      words={words}
      footer="none"
      emptyText={empty ? t('mobile.climberLogs.filterEmpty') : null}
      onClearFilters={empty ? clear : undefined}
      onToggleFilter={toggle}
      onPressEntry={noop}
      renderSocial={renderSocial}
      renderVideos={withVideos ? renderStoryVideos : undefined}
      renderFollow={renderFollow}
      onEndReached={noop}
      onLoadMore={noop}
      onRetry={noop}
      onClose={close}
      onPresented={onReady}
    />
  );
}

const stories: StoryModule = {
  title: 'Play drawer / Everyone who logged it',
  stories: {
    default: {
      name: 'As it opens: everybody, no chips on',
      layout: 'fullscreen',
      readiness: 'explicit',
      render: (controls) => <List {...controls} others={[...LIKE_YOU_LOGS, ...PLAIN_LOGS]} />,
    },
    videos: {
      name: 'Logs with a video, with and without a note',
      layout: 'fullscreen',
      readiness: 'explicit',
      render: (controls) => <List {...controls} others={[...LIKE_YOU_LOGS, ...PLAIN_LOGS]} withVideos />,
    },
    likeYou: {
      name: 'Like you',
      layout: 'fullscreen',
      readiness: 'explicit',
      render: (controls) => (
        <List {...controls} filters={{ likeYou: true }} noted={LIKE_YOU_NOTED} others={LIKE_YOU_LOGS} />
      ),
    },
    withNotes: {
      name: 'With notes',
      layout: 'fullscreen',
      readiness: 'explicit',
      render: (controls) => <List {...controls} filters={{ withNotes: true }} />,
    },
    emptyFilter: {
      name: 'Chips that match nobody, and the way out',
      layout: 'fullscreen',
      readiness: 'explicit',
      render: (controls) => (
        <List {...controls} filters={{ withNotes: true, atAngle: true, sendsOnly: true }} noted={NOBODY} empty />
      ),
    },
  },
};
export default stories;
