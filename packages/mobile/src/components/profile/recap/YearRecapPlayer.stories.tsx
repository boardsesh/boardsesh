import { RECAP_BENCHMARKS_YEAR } from '../../../dev/fixtures/profile-recap-benchmarks-data';
import {
  ESTABLISHED_YEAR,
  FINISHED_YEAR,
  LONG_BOARD_NAME_YEAR,
  MANY_BOARDS_YEAR,
  RUNNING_MARCH,
  SPRAY_WALL_YEAR,
  THREE_BOARD_YEAR,
  TIED_BOARDS_YEAR,
  TYPICAL_YEAR,
  YEAR_WITHOUT_TOP_BOARD,
  type YearRecapStoryFixture,
} from '../../../dev/fixtures/profile-year-recap-data';
import { YearRecapStory, type YearRecapStoryOptions } from '../../../dev/fixtures/profile-year-recap-story';
import type { ComponentStory, StoryModule } from '../../../dev/stories/types';

// Every page of the year recap for a year on two boards (300-odd sends) while December runs,
// the typical year (14 sends over 4 days), a year still in March ("so far", months to come) and
// the finished year as January's card plays it, plus a private profile, a share in flight, no
// board art and Reduce Motion, and the benchmarks page with three grades finished and one more.
// The top-board page also plays three boards, a long board name, a tie on sends, small boards
// folded into "Other" and a Spraywall.
// Shoot the XXXL text sizes on these same stories with the simulator's content size set
// (`xcrun simctl ui <device> content_size`).
function story(name: string, fixture: YearRecapStoryFixture, options: YearRecapStoryOptions): ComponentStory {
  return {
    name,
    layout: 'fullscreen',
    readiness: 'explicit',
    render: (controls) => <YearRecapStory fixture={fixture} options={options} {...controls} />,
  };
}

const stories: StoryModule = {
  title: 'Profile / Year recap player',
  stories: {
    title: story('2026: 300-odd sends on two boards', ESTABLISHED_YEAR, { page: 'yearSends' }),
    days: story('2026: the year as twelve calendars', ESTABLISHED_YEAR, { page: 'yearDays' }),
    months: story('2026: month by month, December running', ESTABLISHED_YEAR, { page: 'yearMonths' }),
    topBoard: story('2026: most on Kilter Original, then Tension', ESTABLISHED_YEAR, { page: 'yearTopBoard' }),
    topBoardThree: story('2026: Kilter Original, Tension Mirror, MoonBoard 2016', THREE_BOARD_YEAR, {
      page: 'yearTopBoard',
    }),
    topBoardOnly: story('Typical: the whole year on Kilter Original', TYPICAL_YEAR, { page: 'yearTopBoard' }),
    topBoardLongName: story('2026: mostly a Quantum Board S Fitness', LONG_BOARD_NAME_YEAR, { page: 'yearTopBoard' }),
    topBoardTie: story('2026: tied on sends, more days on Tension', TIED_BOARDS_YEAR, { page: 'yearTopBoard' }),
    topBoardMany: story('2026: four small boards folded into Other', MANY_BOARDS_YEAR, { page: 'yearTopBoard' }),
    topBoardSpray: story('2026: mostly a Spraywall, never named', SPRAY_WALL_YEAR, { page: 'yearTopBoard' }),
    boards: story('2026: Kilter and Tension, from a server before the top board', YEAR_WITHOUT_TOP_BOARD, {
      page: 'yearBoards',
    }),
    topClimbs: story('2026: three top sends, each its own board', ESTABLISHED_YEAR, { page: 'yearTopClimbs' }),
    grades: story('2026: where the sends sit', ESTABLISHED_YEAR, { page: 'yearGrades' }),
    benchmarks: story('2026: 50 benchmarks, three grades finished and one more', ESTABLISHED_YEAR, {
      page: 'benchmarks',
      benchmarks: RECAP_BENCHMARKS_YEAR,
    }),
    closing: story('2026: closing numbers and Share', ESTABLISHED_YEAR, { page: 'yearShare' }),
    closingPrivate: story('2026: closing on a private profile', ESTABLISHED_YEAR, {
      page: 'yearShare',
      isPrivate: true,
    }),
    sharing: story('2026: making the image', ESTABLISHED_YEAR, { page: 'yearShare', sharing: true }),
    noArt: story('2026: top sends without board art', ESTABLISHED_YEAR, { page: 'yearTopClimbs', withoutArt: true }),
    reduceMotion: story('2026: Reduce Motion, still progress bars', ESTABLISHED_YEAR, {
      page: 'yearMonths',
      reduceMotion: true,
    }),
    typicalTitle: story('Typical: 14 sends over 4 days', TYPICAL_YEAR, { page: 'yearSends' }),
    typicalDays: story('Typical: four days in the year', TYPICAL_YEAR, { page: 'yearDays' }),
    typicalMonths: story('Typical: four months with sends', TYPICAL_YEAR, { page: 'yearMonths' }),
    typicalTopClimbs: story('Typical: top sends', TYPICAL_YEAR, { page: 'yearTopClimbs' }),
    typicalGrades: story('Typical: where the sends sit', TYPICAL_YEAR, { page: 'yearGrades' }),
    typicalClosing: story('Typical: closing', TYPICAL_YEAR, { page: 'yearShare' }),
    marchTitle: story('March: 2026 so far, nine months to come', RUNNING_MARCH, { page: 'yearSends' }),
    marchDays: story('March: the calendar with the year ahead', RUNNING_MARCH, { page: 'yearDays' }),
    marchMonths: story('March: months to come marked not yet', RUNNING_MARCH, { page: 'yearMonths' }),
    marchClosing: story('March: closing, so far', RUNNING_MARCH, { page: 'yearShare' }),
    finishedTitle: story('January 2027: 2026 finished', FINISHED_YEAR, { page: 'yearSends' }),
    finishedMonths: story('January 2027: every month of 2026', FINISHED_YEAR, { page: 'yearMonths' }),
    finishedDays: story('January 2027: the whole of 2026', FINISHED_YEAR, { page: 'yearDays' }),
  },
};
export default stories;
