import { StoryPage } from '../../dev/stories/StoryPage';
import type { StoryModule } from '../../dev/stories/types';
import { STORY_GYM_COMPS } from '../../dev/fixtures/comps';
import { orderGymComps } from '../../lib/comps/comp-summaries';
import { GymCompsSectionView, type GymCompsSectionViewProps } from './GymCompsSectionView';

const noop = () => {};

function Section(props: Pick<GymCompsSectionViewProps, 'comps' | 'state' | 'canCreate'>) {
  return (
    <StoryPage ground="grouped">
      <GymCompsSectionView {...props} onOpenComp={noop} onNewComp={noop} onRetry={noop} />
    </StoryPage>
  );
}

const ORDERED = orderGymComps(STORY_GYM_COMPS);
// A climber never receives drafts, so their list is the live and scheduled comps.
const CLIMBER_COMPS = ORDERED.filter((comp) => comp.status !== 'draft').map((comp) => ({ ...comp, viewerRole: null }));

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
