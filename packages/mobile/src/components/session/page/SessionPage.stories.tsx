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
  STORY_WORKOUT,
  WORKOUT_BETA,
  WORKOUT_SESSION,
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
    crewClimbs: page('Its climbs, with a line for everyone who was on them', {
      session: CREW_SESSION,
      beta: CREW_BETA,
      scrolledBy: 1060,
    }),
    crewOfOthers: page('The same climbs for somebody who was not there', {
      session: CREW_SESSION,
      beta: CREW_BETA,
      hasBookmarks: true,
      scrolledBy: 1060,
    }),
    workout: page('A workout with a friend beside it', {
      session: WORKOUT_SESSION,
      workout: STORY_WORKOUT,
      beta: WORKOUT_BETA,
    }),
    workoutClimbs: page('Its blocks', {
      session: WORKOUT_SESSION,
      workout: STORY_WORKOUT,
      beta: WORKOUT_BETA,
      scrolledBy: 1060,
    }),
    workoutEnd: page('Its cool-down, a climb beside the plan, and the friend', {
      session: WORKOUT_SESSION,
      workout: STORY_WORKOUT,
      beta: WORKOUT_BETA,
      scrolledBy: 2040,
    }),
    own: page('Your own, with one video', { session: OWN_SESSION, beta: OWN_BETA, isOnlyMine: true }),
    ownWithoutVideos: page('Your own without videos', { session: OWN_SESSION, isOnlyMine: true }),
    mirrored: page('The hardest send is mirrored, by someone unnamed', { session: MIRRORED_SESSION }),
    noSends: page('Nothing sent', { session: NO_SEND_SESSION, isOnlyMine: true }),
    ownClimbs: page('The climbs of your own', {
      session: OWN_SESSION,
      beta: OWN_BETA,
      isOnlyMine: true,
      scrolledBy: 620,
    }),
    daily: page('A day’s logs without a session', { session: OWN_SESSION, isDaily: true }),
    bigClimbs: page('A climb that twelve of them were on', { session: BIG_SESSION, scrolledBy: 900 }),
    big: page('Twenty climbers, sixty logs, a long name', { session: BIG_SESSION }),
  },
};
export default stories;
