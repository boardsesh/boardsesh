import {
  EMPTY,
  ESTABLISHED,
  ESTABLISHED_YEAR,
  GAPPED,
  MULTI_BOARD,
  TYPICAL,
  type ProfileStoryFixture,
} from '../../../dev/fixtures/profile-summary-data';
import { ProfileDetailStory } from '../../../dev/fixtures/profile-detail-story';
import type { StoryModule } from '../../../dev/stories/types';
import type { StoryRenderControls } from '../../../dev/stories/types';
import type { ProfileSummaryDetailKind } from '../../../lib/profile-summary/detail-route';

/** One story: a detail screen on a fixture, mounted as a pushed view in the Profile tab. */
function detailStory(name: string, kind: ProfileSummaryDetailKind, fixture: ProfileStoryFixture) {
  return {
    name,
    layout: 'fullscreen' as const,
    tab: 'profile' as const,
    tabRoot: false,
    readiness: 'explicit' as const,
    render: (controls: StoryRenderControls) => <ProfileDetailStory kind={kind} fixture={fixture} {...controls} />,
  };
}

const stories: StoryModule = {
  title: 'Profile / Details',
  stories: {
    gradesEstablished: detailStory('Grades: December, 4 grades, flashes outlined', 'grades', ESTABLISHED),
    gradesTypical: detailStory('Grades: all time, 3 grades', 'grades', TYPICAL),
    gradesMultiBoard: detailStory('Grades: Kilter and Tension, a pyramid each, angles', 'grades', MULTI_BOARD),
    gradesEmpty: detailStory('Grades: nothing logged', 'grades', EMPTY),
    daysEstablished: detailStory('Climbing days: December, 9 of 12 weeks', 'climbing-days', ESTABLISHED),
    daysTypical: detailStory('Climbing days: all time, two months', 'climbing-days', TYPICAL),
    daysYear: detailStory('Climbing days: 2026, a calendar per month', 'climbing-days', ESTABLISHED_YEAR),
    daysEmpty: detailStory('Climbing days: nothing logged', 'climbing-days', EMPTY),
    monthsEstablished: detailStory('Month by month: twelve months', 'months', ESTABLISHED),
    monthsTypical: detailStory('Month by month: one month', 'months', TYPICAL),
    monthsGapped: detailStory('Month by month: a gap of empty months', 'months', GAPPED),
    monthsEmpty: detailStory('Month by month: nothing logged', 'months', EMPTY),
    topSendsEstablished: detailStory('Top sends: December, two columns', 'top-sends', ESTABLISHED),
    topSendsTypical: detailStory('Top sends: all time, a few cards', 'top-sends', TYPICAL),
    topSendsEmpty: detailStory('Top sends: nothing logged', 'top-sends', EMPTY),
  },
};
export default stories;
