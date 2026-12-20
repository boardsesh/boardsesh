import {
  RECAP_BENCHMARKS_KILTER_DECEMBER,
  RECAP_BENCHMARKS_NONE,
  RECAP_BENCHMARKS_TENSION_DECEMBER,
} from '../../../dev/fixtures/profile-recap-benchmarks-data';
import { ESTABLISHED, SHORT_MONTH } from '../../../dev/fixtures/profile-summary-data';
import { RecapStory, type RecapStoryOptions } from '../../../dev/fixtures/profile-recap-story';
import type { ComponentStory, StoryModule } from '../../../dev/stories/types';

// Every page of the December recap (14 sends: the full arc) while December is still running
// (today is the 13th) and once it has ended, the short arc (4 sends in December, no weeks page,
// still December alone), and the states that change a page: no board art, a private profile, a
// share in flight, a share error, and Reduce Motion. The benchmarks page: two Tension benchmarks
// in a Kilter month, a Kilter-only month that reads "Verified", and a month with none (no page, so
// the grades page leads into the closing one). Shoot the XXXL text sizes on these same stories
// with the simulator's content size set (`xcrun simctl ui <device> content_size`).
function story(name: string, fixture: typeof ESTABLISHED, options: RecapStoryOptions): ComponentStory {
  return {
    name,
    layout: 'fullscreen',
    readiness: 'explicit',
    render: (controls) => <RecapStory fixture={fixture} options={options} {...controls} />,
  };
}

const stories: StoryModule = {
  title: 'Profile / Recap player',
  stories: {
    title: story('December: 14 sends over the month', ESTABLISHED, { page: 'sends' }),
    sessions: story('December: the days on the wall', ESTABLISHED, { page: 'sessions' }),
    weeks: story('December so far: week by week, weeks to come marked', ESTABLISHED, { page: 'weeks' }),
    weeksEnded: story('December after it ended: every week', ESTABLISHED, { page: 'weeks', today: '2027-01-04' }),
    sessionsEnded: story('December after it ended: the calendar', ESTABLISHED, {
      page: 'sessions',
      today: '2027-01-04',
    }),
    topClimb: story('December: top send with its board art', ESTABLISHED, { page: 'topClimb' }),
    grades: story('December: where the sends sit', ESTABLISHED, { page: 'grades' }),
    closing: story('December: closing numbers and Share', ESTABLISHED, { page: 'share' }),
    closingPrivate: story('December: closing on a private profile', ESTABLISHED, { page: 'share', isPrivate: true }),
    sharing: story('December: making the image', ESTABLISHED, { page: 'share', sharing: true }),
    shareError: story('December: share hit the rate limit', ESTABLISHED, { page: 'share', shareError: 'rateLimited' }),
    noArt: story('December: top send without board art', ESTABLISHED, { page: 'topClimb', withoutArt: true }),
    reduceMotion: story('December: Reduce Motion, still progress bars', ESTABLISHED, {
      page: 'weeks',
      reduceMotion: true,
    }),
    benchmarksTension: story('December: two Tension benchmarks in a Kilter month', ESTABLISHED, {
      page: 'benchmarks',
      benchmarks: RECAP_BENCHMARKS_TENSION_DECEMBER,
    }),
    benchmarksVerified: story('December on Kilter: Verified climbs and a finished V3', ESTABLISHED, {
      page: 'benchmarks',
      benchmarks: RECAP_BENCHMARKS_KILTER_DECEMBER,
    }),
    benchmarksNone: story('December with no benchmark first sent: no page', ESTABLISHED, {
      page: 'grades',
      benchmarks: RECAP_BENCHMARKS_NONE,
    }),
    shortTitle: story('Short December: 4 sends so far, days to come', SHORT_MONTH, { page: 'sends' }),
    shortSessions: story('Short December: the days on the wall', SHORT_MONTH, { page: 'sessions' }),
    shortGrades: story('Short December: where the sends sit', SHORT_MONTH, { page: 'grades' }),
    shortClosing: story('Short December: closing numbers and Share', SHORT_MONTH, { page: 'share' }),
    shortClosingEnded: story('Short December after it ended: closing', SHORT_MONTH, {
      page: 'share',
      today: '2027-01-04',
    }),
  },
};
export default stories;
