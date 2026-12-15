// Logbook rows with sessions (epic #8761) for the session-list stories: ticks
// that carry a session id, the feed's session summaries, and loose imported
// ticks that fall into day groups. Times are relative to the story's "now" so
// the headers read Today and Yesterday.

import type { LogbookAscentFeedItem, LogbookSessionSummary } from '@boardsesh/graphql/operations';
import type { StoryBoardPresentation } from '../stories/story-board-fixture';
import { buildStoryAscents } from './ascents';

export type LogbookSessionsScenario = 'typical' | 'importer' | 'filtered' | 'other' | 'live';

export type LogbookSessionsFixture = {
  items: LogbookAscentFeedItem[];
  sessions: LogbookSessionSummary[];
};

const MINUTE = 60_000;
const DAY = 24 * 60 * MINUTE;

type PlannedSession = {
  sessionId: string;
  /** Days before today, and the local start time. */
  daysAgo: number;
  startHour: number;
  ticks: LogbookAscentFeedItem['status'][];
  name?: string;
  participantCount?: number;
  upvotes?: number;
  commentCount?: number;
};

const PLANNED: PlannedSession[] = [
  {
    sessionId: 'story-session-today',
    daysAgo: 0,
    startHour: 9,
    ticks: ['flash', 'send', 'attempt', 'send'],
    participantCount: 3,
    upvotes: 4,
    commentCount: 2,
  },
  { sessionId: 'story-session-comp', daysAgo: 1, startHour: 18, ticks: ['send', 'send', 'flash'], name: 'Comp prep' },
  { sessionId: 'story-session-single', daysAgo: 3, startHour: 19, ticks: ['send'] },
];

function localTime(now: number, daysAgo: number, hour: number, minute: number): number {
  const day = new Date(now - daysAgo * DAY);
  day.setHours(hour, minute, 0, 0);
  return day.getTime();
}

function hardestGrade(items: readonly LogbookAscentFeedItem[]): string | null {
  return items.find((item) => item.status !== 'attempt')?.difficultyName ?? null;
}

export function buildLogbookSessionsFixture(
  presentation: StoryBoardPresentation,
  scenario: LogbookSessionsScenario,
  now: number,
): LogbookSessionsFixture {
  const base = buildStoryAscents(presentation);
  const ascentAt = (index: number, overrides: Partial<LogbookAscentFeedItem>): LogbookAscentFeedItem => ({
    ...base[index % base.length]!,
    comment: '',
    hasBetaVideo: false,
    ...overrides,
  });
  const items: LogbookAscentFeedItem[] = [];
  const sessions: LogbookSessionSummary[] = [];

  for (const plan of PLANNED) {
    const startMs = localTime(now, plan.daysAgo, plan.startHour, 10);
    // Newest first, as the feed sends them: 12 minutes apart.
    const ticks = plan.ticks.map((status, index) =>
      ascentAt(index, {
        uuid: `${plan.sessionId}-${index}`,
        status,
        attemptCount: status === 'flash' ? 1 : index + 2,
        sessionId: plan.sessionId,
        climbedAt: new Date(startMs + (plan.ticks.length - 1 - index) * 12 * MINUTE).toISOString(),
        comment: index === 1 ? 'Heel hook on the second move.' : '',
      }),
    );
    items.push(...ticks);
    const durationMinutes = (plan.ticks.length - 1) * 12 + 20;
    sessions.push({
      sessionId: plan.sessionId,
      origin: 'explicit',
      isLive: scenario === 'live' && plan.daysAgo === 0,
      viewerCanEdit: true,
      name: plan.name ?? null,
      firstTickAt: new Date(startMs).toISOString(),
      lastTickAt: new Date(startMs + (plan.ticks.length - 1) * 12 * MINUTE).toISOString(),
      durationMinutes,
      boardTypes: [presentation.board.boardName],
      wallLabels: [presentation.label],
      participantCount: plan.participantCount ?? 1,
      climbCount: plan.ticks.length,
      tickCount: plan.ticks.length,
      totalSends: plan.ticks.filter((status) => status !== 'attempt').length,
      totalFlashes: plan.ticks.filter((status) => status === 'flash').length,
      hardestGrade: hardestGrade(ticks),
      hardestDifficulty: null,
      upvotes: plan.upvotes ?? 0,
      commentCount: plan.commentCount ?? 0,
    });
  }

  // Imported ticks have no session: day groups. The importer has 200 days of
  // them, 10 a day, for the 2,000-row scroll check.
  const importedDays = scenario === 'importer' ? 200 : 1;
  const perDay = scenario === 'importer' ? 10 : 2;
  for (let day = 0; day < importedDays; day += 1) {
    for (let index = 0; index < perDay; index += 1) {
      items.push(
        ascentAt(day + index, {
          uuid: `story-imported-${day}-${index}`,
          status: index % 3 === 2 ? 'attempt' : 'send',
          sessionId: null,
          climbedAt: new Date(localTime(now, 6 + day, 14, 50 - index * 4)).toISOString(),
          importedFrom: presentation.board.boardName,
        }),
      );
    }
  }

  if (scenario === 'filtered') {
    // "Sends only": the attempts drop out, the summaries stay whole.
    return { items: items.filter((item) => item.status !== 'attempt'), sessions };
  }
  return { items, sessions };
}
