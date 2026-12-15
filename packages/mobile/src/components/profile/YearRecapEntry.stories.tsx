import {
  HERO_THIN_YEAR,
  HERO_YEAR,
  YEAR_CARD_EMPTY,
  YEAR_CARD_PLAY,
  YEAR_CARD_THIN,
} from '../../dev/fixtures/profile-year-recap-data';
import type { ProfileStoryFixture } from '../../dev/fixtures/profile-summary-data';
import { ProfileSummaryStory } from '../../dev/fixtures/profile-summary-story';
import type { ComponentStory, StoryModule } from '../../dev/stories/types';

// The year recap's ways in on your own Profile, on 13 December: the year card over the cards
// (a full year plays its story; a thin year, six sends or none, offers the logbook import and
// the import hint stands down), and the hero's link on "This year" (plays the year, or brings
// the logbook over for a thin one).
function story(name: string, fixture: ProfileStoryFixture): ComponentStory {
  return {
    name,
    layout: 'fullscreen',
    tab: 'profile',
    readiness: 'explicit',
    render: (controls) => <ProfileSummaryStory fixture={fixture} {...controls} />,
  };
}

const stories: StoryModule = {
  title: 'Profile / Year recap entry',
  stories: {
    cardPlay: story('December: "Your 2026 on the wall" card', YEAR_CARD_PLAY),
    cardThin: story('December: six sends, bring the logbook over', YEAR_CARD_THIN),
    cardEmpty: story('December: nothing logged, bring the logbook over', YEAR_CARD_EMPTY),
    heroYear: story('This year: the hero plays 2026', HERO_YEAR),
    heroThin: story('This year, six sends: the hero brings the logbook over', HERO_THIN_YEAR),
  },
};
export default stories;
