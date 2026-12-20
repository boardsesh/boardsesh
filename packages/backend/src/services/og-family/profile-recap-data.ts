import type { BoardName } from '@boardsesh/board-constants';
import { selectProfileTickFacts } from '../../graphql/resolvers/ticks/profile-summary/tick-facts';
import { summarizeProfileFacts } from '../../graphql/resolvers/ticks/profile-summary/summarize';
import type { ProfileRecapSpan } from './profile-recap-link';
import { recapCardDataOf, recapFactsWindow, type ProfileRecapCardData } from './profile-recap-model';
import { recapYearFactsWindow, yearRecapCardDataOf, type ProfileYearRecapCardData } from './profile-year-recap-model';

type RecapRequest = ProfileRecapSpan & { userId: string; timeZone: string; boardType: BoardName | null };

export type RecapData =
  | { span: 'month'; data: ProfileRecapCardData }
  | { span: 'year'; data: ProfileYearRecapCardData };

/**
 * After the profile gate, read the same bounded facts as profileSummary.
 * An authenticated export and an owner-signed OG link can see the owner's
 * recap. Every other reader gets the stranger's view. No caching here.
 */
export async function readRecapData(request: RecapRequest, viewerId: string | null): Promise<RecapData | null> {
  const isOwner = viewerId === request.userId;
  const window = request.year === undefined ? recapFactsWindow(request.month) : recapYearFactsWindow(request.year);
  const rows = await selectProfileTickFacts(request.userId, isOwner ? viewerId : null, window);
  const facts = rows.map((row) => row.fact);
  const base = { boardType: request.boardType, timeZone: request.timeZone };
  const now = Date.now();
  if (request.year !== undefined) {
    const summary = summarizeProfileFacts(facts, { ...base, period: 'year', year: request.year }, isOwner, now);
    const data = yearRecapCardDataOf(summary, now);
    return data ? { span: 'year', data } : null;
  }
  const summary = summarizeProfileFacts(facts, { ...base, period: 'month', month: request.month }, isOwner, now);
  const data = recapCardDataOf(summary, facts, now);
  return data ? { span: 'month', data } : null;
}
