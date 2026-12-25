import { climberReport, climberReviewItem } from '../../dev/fixtures/climber-reviews';
import type { ComponentStory, StoryModule } from '../../dev/stories/types';
import { ClimberReportsView, type ClimberReportsViewProps, type ClimberReviewRow } from './ClimberReportsView';
import { DealtWithSheet } from './DealtWithSheet';

// The admins' queue of reported climbers (#9121).

const noop = () => {};

const renamed = climberReviewItem({
  reports: [
    climberReport({
      reason: 'NAME_OR_PICTURE',
      note: 'Look at the name.',
      nameThen: 'A name we would not show here',
      pictureChanged: true,
    }),
    climberReport({ id: '2', reason: 'OTHER', note: 'Films people who asked them to stop.', reporter: null }),
  ],
});
const cameBack = climberReviewItem({
  climber: { id: 'samantha', displayName: 'Samantha Vandenberghe-Kowalczyk' },
  reports: [
    climberReport({ id: '9', note: 'It started again.' }),
    climberReport({
      id: '5',
      outcome: 'DEALT_WITH',
      adminNote: 'Took down two videos and wrote them an email.',
    }),
  ],
  postingStopped: true,
});
const nameless = climberReviewItem({
  climber: { id: 'nameless', displayName: null },
  reports: [climberReport({ reason: 'PRETENDING' })],
});
const robin = climberReviewItem({ climber: { id: 'robin', displayName: 'Robin' } });
const rows: ClimberReviewRow[] = [
  { item: renamed, state: 'idle' },
  { item: cameBack, state: 'changed' },
  { item: nameless, state: 'working' },
  { item: robin, state: 'failed' },
];

const queue = (name: string, changes: Partial<ClimberReportsViewProps> = {}): ComponentStory => ({
  name,
  layout: 'fullscreen',
  render: () => (
    <ClimberReportsView
      rows={rows}
      busyClimberId={null}
      isOffline={false}
      isRefreshing={false}
      isLoadingMore={false}
      placard={null}
      onRefresh={noop}
      onEndReached={noop}
      onOpenProfile={noop}
      onDealtWith={noop}
      onNothingToDo={noop}
      onSetPosting={noop}
      {...changes}
    />
  ),
});

const dealtWith = (name: string, hasFailed: boolean, draft?: string): ComponentStory => ({
  name,
  layout: 'fullscreen',
  readiness: 'explicit',
  render: ({ onReady }) => (
    <DealtWithSheet
      climber={renamed.climber}
      draft={draft}
      isOffline={false}
      isWorking={false}
      hasFailed={hasFailed}
      onSave={noop}
      onClose={noop}
      onPresented={onReady}
    />
  ),
});

const stories: StoryModule = {
  title: 'Community / Reported climbers',
  stories: {
    queue: queue('Four climbers'),
    empty: queue('Nobody waits', { rows: [] }),
    dealtWith: dealtWith('Say what you did', false),
    dealtWithFailed: dealtWith('It did not save', true, 'Asked them to pick another name.'),
  },
};
export default stories;
