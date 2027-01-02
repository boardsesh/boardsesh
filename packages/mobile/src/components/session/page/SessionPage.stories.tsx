import type { ComponentProps } from 'react';
import { SessionDetailStory } from '../../../dev/fixtures/session-detail';
import {
  BIG_SESSION,
  CREW_BETA,
  CREW_SESSION,
  MIRRORED_SESSION,
  NO_SEND_SESSION,
  OWN_BETA,
  OWN_SESSION,
} from '../../../dev/fixtures/session-page';
import type { ComponentStory, StoryModule } from '../../../dev/stories/types';

// The page of one session, in every state its head can have. Every still is one flat colour.

const page = (name: string, state: ComponentProps<typeof SessionDetailStory>): ComponentStory => ({
  name,
  layout: 'fullscreen',
  tab: 'home',
  tabRoot: false,
  readiness: 'explicit',
  render: (controls) => <SessionDetailStory {...controls} {...state} />,
});

const stories: StoryModule = {
  title: 'Session / Page',
  stories: {
    crew: page('A crew with videos, a goal and a note', { session: CREW_SESSION, beta: CREW_BETA }),
    crewWithoutVideos: page('The same without videos: the hardest send leads', { session: CREW_SESSION }),
    crewScrolled: page('The same further down, with its name in the bar', { session: CREW_SESSION, scrolledBy: 420 }),
    own: page('Your own, with one video', { session: OWN_SESSION, beta: OWN_BETA, isOnlyMine: true }),
    ownWithoutVideos: page('Your own without videos', { session: OWN_SESSION, isOnlyMine: true }),
    mirrored: page('The hardest send is mirrored, by someone unnamed', { session: MIRRORED_SESSION }),
    noSends: page('Nothing sent', { session: NO_SEND_SESSION, isOnlyMine: true }),
    daily: page('A day’s logs without a session', { session: OWN_SESSION, isDaily: true }),
    big: page('Twenty climbers, sixty logs, a long name', { session: BIG_SESSION }),
  },
};
export default stories;
