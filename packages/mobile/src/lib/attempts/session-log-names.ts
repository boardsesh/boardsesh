import {
  GET_SESSION_LOG_NAMES,
  type GetSessionLogNamesQueryResponse,
} from '@boardsesh/graphql/operations/activity-feed';
import { getHttpClient } from '../graphql/client';
import type { Archive } from './archive';
import type { NamedLog } from './log-names';

/** A summer of videos can reach many sessions, and coming back online asks again for all that failed. */
const atOnce = 3;
let asking = 0;
const waiting: (() => void)[] = [];

/** First come, first served, so the closest sessions go first. */
async function inTurn<Answer>(ask: () => Promise<Answer>): Promise<Answer> {
  if (asking < atOnce) {
    asking += 1;
  } else {
    await new Promise<void>((resolve) => waiting.push(resolve));
  }
  try {
    return await ask();
  } finally {
    const next = waiting.shift();
    if (next) {
      // It takes over this turn.
      next();
    } else {
      asking -= 1;
    }
  }
}

/** The names of one session's logs. The request says which session, never when anything was filmed. */
export function readSessionLogNames(
  login: Pick<Archive, 'current'>,
  sessionId: string,
  signal?: AbortSignal,
): Promise<NamedLog[]> {
  return inTurn(async () => {
    // While it waited, the screen can have closed or the account changed. Nobody reads this answer.
    if (signal?.aborted || !login.current()) {
      return [];
    }
    const { sessionDetail } = await getHttpClient().request<GetSessionLogNamesQueryResponse>(GET_SESSION_LOG_NAMES, {
      sessionId,
    });
    return sessionDetail?.ticks ?? [];
  });
}
