import { StoryPage } from '../../dev/stories/StoryPage';
import type { StoryModule } from '../../dev/stories/types';
import { STORY_GYM_COMPS } from '../../dev/fixtures/comps';
import { STORY_COMP_TIME_ZONE } from '../../dev/fixtures/comp-live';
import { compLeadUpOf } from '../../lib/comps/comp-lead-up';
import { CompTimeZoneContext } from '../../lib/comps/comp-time-zone';
import { orderGymComps } from '../../lib/comps/comp-summaries';
import { GymCompsSectionView, type GymCompsSectionViewProps } from './GymCompsSectionView';

const noop = () => {};

function Section(props: Pick<GymCompsSectionViewProps, 'comps' | 'state' | 'canCreate' | 'leadUp'>) {
  return (
    <StoryPage ground="grouped">
      <CompTimeZoneContext.Provider value={STORY_COMP_TIME_ZONE}>
        <GymCompsSectionView {...props} onOpenComp={noop} onNewComp={noop} onRetry={noop} />
      </CompTimeZoneContext.Provider>
    </StoryPage>
  );
}

const ORDERED = orderGymComps(STORY_GYM_COMPS);
// A climber never receives drafts, so their list is the live and scheduled comps.
const CLIMBER_COMPS = ORDERED.filter((comp) => comp.status !== 'draft').map((comp) => ({ ...comp, viewerRole: null }));
// The scheduled comp a week out, as the card above the list.
const [, WINTER] = CLIMBER_COMPS;
const WINTER_LEAD_UP = {
  comp: WINTER,
  onJoin: noop,
  leadUp: compLeadUpOf(
    {
      uuid: WINTER.uuid,
      gymUuid: 'story-gym-klimmuur',
      boardUuid: WINTER.boardUuid,
      name: WINTER.name,
      startsAt: WINTER.startsAt,
      status: WINTER.status,
      registrationUrl: null,
      categoryCount: WINTER.categoryCount,
    },
    'week',
  ),
};

const stories: StoryModule = {
  title: 'Gym page / Comps',
  stories: {
    staff: {
      name: 'Gym staff: live, scheduled and a draft',
      layout: 'fullscreen',
      render: () => <Section comps={ORDERED} state="ready" canCreate />,
    },
    climber: {
      name: 'Climber: live and scheduled',
      layout: 'fullscreen',
      render: () => <Section comps={CLIMBER_COMPS} state="ready" canCreate={false} />,
    },
    climberLeadUp: {
      name: "Climber: a comp a week out, with I'm in",
      layout: 'fullscreen',
      render: () => <Section comps={CLIMBER_COMPS} state="ready" canCreate={false} leadUp={WINTER_LEAD_UP} />,
    },
    staffEmpty: {
      name: 'Gym staff, no comps yet',
      layout: 'fullscreen',
      render: () => <Section comps={[]} state="ready" canCreate />,
    },
    error: {
      name: 'Gym staff, list failed',
      layout: 'fullscreen',
      render: () => <Section comps={[]} state="error" canCreate />,
    },
  },
};
export default stories;
