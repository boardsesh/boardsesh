import { buildProfileSummary, type ProfileSummary, type ProfileTickFact } from '@boardsesh/profile-stats';
import type { TopSendCardItem } from '../../components/profile/TopSendsShelf';
import { yearRecapPromoOf } from '../../lib/profile-summary/year-recap-promo';
import { buildFixture, storyArtOf, type ProfileStoryFixture } from './profile-summary-data';
import { emptyFacts, PROFILE_STORY_NOW, PROFILE_STORY_TODAY } from './profile-summary-facts';
import { establishedYearFacts, runningMarchFacts, thinYearFacts, typicalYearFacts } from './profile-year-recap-facts';

// The year recap's story fixtures: each a real `buildProfileSummary` answer for a year, with the
// viewer's today it is played on, and the Profile fixtures for the year card and the hero's year
// links. Every number on screen is one a builder produced.

export type YearRecapStoryFixture = {
  summary: ProfileSummary;
  /** The viewer's local date the story is played on. */
  today: string;
  /** The year's top climbs with board art, in the page's order. */
  art: TopSendCardItem[];
};

const MARCH_15 = Date.UTC(2026, 2, 15, 12);
const JANUARY_10 = Date.UTC(2027, 0, 10, 12);

function yearSummary(facts: ProfileTickFact[], year: number, now: number): ProfileSummary {
  return buildProfileSummary({ facts, scope: { period: 'year', year }, timeZone: 'UTC', now, perspective: 'self' });
}

function yearFixture(facts: ProfileTickFact[], year: number, now: number, today: string): YearRecapStoryFixture {
  const summary = yearSummary(facts, year, now);
  const climbs = summary.yearRecap?.status === 'ready' ? summary.yearRecap.recap.topSends : [];
  return { summary, today, art: climbs.map(storyArtOf) };
}

/** 2026 on Kilter and Tension, 300-odd sends, played on 13 December: plain "2026", December running. */
export const ESTABLISHED_YEAR = yearFixture(establishedYearFacts(), 2026, PROFILE_STORY_NOW, PROFILE_STORY_TODAY);
/** 14 sends over 4 days, played on 13 December. */
export const TYPICAL_YEAR = yearFixture(typicalYearFacts(), 2026, PROFILE_STORY_NOW, PROFILE_STORY_TODAY);
/** 2026 played on 15 March: "2026 so far", nine months still to come. */
export const RUNNING_MARCH = yearFixture(runningMarchFacts(), 2026, MARCH_15, '2026-03-15');
/** The same two-board 2026, played on 10 January 2027: the year finished, January's card. */
export const FINISHED_YEAR = yearFixture(establishedYearFacts(), 2026, JANUARY_10, '2027-01-10');

const OWN = { followers: 12, following: 9, importHint: false };
const NEW_CLIMBER = { followers: 0, following: 0, importHint: true };

/** December on the month scope, with the year card for 2026 above the cards. */
export const YEAR_CARD_PLAY: ProfileStoryFixture = {
  ...buildFixture(establishedYearFacts(), 'self', OWN),
  yearRecapPromo: yearRecapPromoOf(ESTABLISHED_YEAR.summary.yearRecap, null),
};
/** Six sends in 2026: the card offers the logbook import instead, and the import hint stands down. */
export const YEAR_CARD_THIN: ProfileStoryFixture = {
  ...buildFixture(thinYearFacts(), 'self', NEW_CLIMBER),
  yearRecapPromo: yearRecapPromoOf(yearSummary(thinYearFacts(), 2026, PROFILE_STORY_NOW).yearRecap, 'kilter'),
};
/** Nothing logged yet: the same import card for a year with no sends. */
export const YEAR_CARD_EMPTY: ProfileStoryFixture = {
  ...buildFixture(emptyFacts(), 'self', NEW_CLIMBER),
  yearRecapPromo: yearRecapPromoOf(yearSummary(emptyFacts(), 2026, PROFILE_STORY_NOW).yearRecap, 'kilter'),
};
/** "This year" picked: the hero plays the year. */
export const HERO_YEAR: ProfileStoryFixture = buildFixture(establishedYearFacts(), 'self', OWN, { period: 'year' });
/** "This year" picked with six sends: the hero's link brings the logbook over. */
export const HERO_THIN_YEAR: ProfileStoryFixture = {
  ...buildFixture(thinYearFacts(), 'self', { ...NEW_CLIMBER, importHint: false }, { period: 'year' }),
  recapImportBoard: 'kilter',
};
