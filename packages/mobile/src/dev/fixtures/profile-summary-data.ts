import {
  buildProfileSummary,
  type ProfileSummary,
  type ProfileSummaryScopeInput,
  type ProfileTickFact,
  type ProfileTopSend,
} from '@boardsesh/profile-stats';
import type { LogbookPreviewEntry } from '../../components/profile/LogbookPreviewCard';
import type { SessionPreviewEntry } from '../../components/profile/SessionsPreviewCard';
import type { TopSendCardItem } from '../../components/profile/TopSendsShelf';
import type { YearRecapPromo } from '../../lib/profile-summary/year-recap-promo';
import { STORY_BOARD, STORY_CLIMBS } from './climbs';
import {
  PROFILE_STORY_NOW,
  emptyFacts,
  establishedFacts,
  gappedFacts,
  longAgoFacts,
  multiBoardFacts,
  shortMonthFacts,
  thisWeekOnlyFacts,
  typicalFacts,
} from './profile-summary-facts';

// Climbs with a handful of holds read best at card size.
const ART_CLIMBS = [0, 1, 4, 2, 3].map((index) => STORY_CLIMBS[index]);

const isSend = (fact: ProfileTickFact) => fact.status !== 'attempt';
const dateOf = (fact: ProfileTickFact) => fact.climbedAt.slice(0, 10);

export type ProfileStoryFixture = {
  perspective: 'self' | 'other';
  summary: ProfileSummary;
  topSends: TopSendCardItem[];
  /** The recap's top climb with board art, for the recap story. */
  recapTopSend: TopSendCardItem | null;
  logbook: LogbookPreviewEntry[];
  sessions: SessionPreviewEntry[];
  followers: number;
  following: number;
  importHint: boolean;
  /** Another climber's profile. */
  identityName?: string;
  /** The viewer's local date; defaults to the stories' 13 December. */
  today?: string;
  /** December and January's year card, as `useYearRecapEntries` would answer. */
  yearRecapPromo?: YearRecapPromo | null;
  /** The board a thin year's import opens on, for the hero's link. */
  recapImportBoard?: string | null;
};

/** A top send with board art from the story climbs: the `index`th card's holds. */
export function storyArtOf(send: ProfileTopSend, index: number): TopSendCardItem {
  const art = ART_CLIMBS[index % ART_CLIMBS.length];
  return { ...send, frames: art.frames ?? '', sizeId: STORY_BOARD.sizeId, setIds: STORY_BOARD.setIds };
}

export function buildFixture(
  facts: ProfileTickFact[],
  perspective: 'self' | 'other',
  extras: Pick<ProfileStoryFixture, 'followers' | 'following' | 'importHint' | 'identityName'>,
  scope: ProfileSummaryScopeInput = { period: 'month' },
): ProfileStoryFixture {
  const summary = buildProfileSummary({ facts, scope, timeZone: 'UTC', now: PROFILE_STORY_NOW, perspective });
  const topSends = summary.topSends.map(storyArtOf);
  const recapTopSend = summary.recap?.topSend ? storyArtOf(summary.recap.topSend, 0) : null;
  const newestFirst = [...facts].sort((left, right) => right.climbedAt.localeCompare(left.climbedAt));
  const logbook = newestFirst.slice(0, 3).map((fact): LogbookPreviewEntry => ({
    key: fact.uuid,
    climbName: fact.climbName,
    difficulty: fact.difficulty,
    boardType: fact.boardType,
    status: fact.status,
    attemptCount: fact.attemptCount,
    date: dateOf(fact),
  }));
  return { perspective, summary, topSends, recapTopSend, logbook, sessions: sessionEntries(facts), ...extras };
}

function sessionEntries(facts: readonly ProfileTickFact[]): SessionPreviewEntry[] {
  const dates = [...new Set(facts.map(dateOf))].sort().reverse().slice(0, 3);
  return dates.map((date) => {
    const inSession = facts.filter((fact) => dateOf(fact) === date);
    const hardest = inSession
      .filter(isSend)
      .reduce<ProfileTickFact | null>(
        (best, fact) =>
          fact.difficulty !== null && (!best || fact.difficulty >= (best.difficulty ?? 0)) ? fact : best,
        null,
      );
    return {
      key: `story-session-${date}`,
      date,
      sends: new Set(inSession.filter(isSend).map((fact) => fact.climbUuid)).size,
      hardest:
        hardest && hardest.difficulty !== null
          ? { difficulty: hardest.difficulty, boardType: hardest.boardType }
          : null,
    };
  });
}

export const ESTABLISHED = buildFixture(establishedFacts(), 'self', {
  followers: 12,
  following: 9,
  importHint: false,
});
export const TYPICAL = buildFixture(typicalFacts(), 'self', { followers: 0, following: 0, importHint: true });
/** The typical climber with 4 sends in December so far: a short month's recap. */
export const SHORT_MONTH = buildFixture(shortMonthFacts(), 'self', { followers: 0, following: 0, importHint: false });
export const EMPTY = buildFixture(emptyFacts(), 'self', { followers: 0, following: 0, importHint: true });
/** Weekly-bars extremes for the chart story: one active week (this one), and none in twelve. */
export const THIS_WEEK_ONLY = buildFixture(thisWeekOnlyFacts(), 'self', {
  followers: 0,
  following: 0,
  importHint: false,
});
export const LONG_AGO = buildFixture(longAgoFacts(), 'self', { followers: 0, following: 0, importHint: false });
export const PUBLIC_CLIMBER = buildFixture(establishedFacts(), 'other', {
  followers: 38,
  following: 12,
  importHint: false,
  identityName: 'Priya Raman',
});

// The detail screens' scopes (#8682): a year, all time on two boards, and a logbook with a long gap.
const QUIET = { followers: 0, following: 0, importHint: false } as const;
export const ESTABLISHED_YEAR = buildFixture(establishedFacts(), 'self', QUIET, { period: 'year', year: 2026 });
export const MULTI_BOARD = buildFixture(multiBoardFacts(), 'self', QUIET, { period: 'allTime' });
export const GAPPED = buildFixture(gappedFacts(), 'self', QUIET, { period: 'allTime' });
