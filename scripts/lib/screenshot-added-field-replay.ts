// Replay for fields a pinned recording predates: the current document
// is the recorded one plus exactly one copy of the field, straight after a
// fixed sibling, and the field replays as null, or as empty where it can't be
// null, which is what the screen drew when the set was recorded. Any other change to the document, a recording that
// already carries the field, or a response of another shape stays a miss.
// Both documents arrive already normalized (`normalizeDocument`), as in
// screenshot-tick-replay.ts. Pure: no `node:` imports, so the mobile drift test
// can load it through screenshot-fixtures.ts.

type Replayed = { response: unknown } | null;

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

/** The request is the recorded document with `field` added once, straight after `after`. */
function addsFieldAfter(requested: string, recorded: string, after: string, field: string): boolean {
  const pieces = requested.split(`${after} ${field}`);
  // `field` names its selection by its first token, so a second copy anywhere shows here.
  const fieldName = field.split(' ')[0]!;
  return pieces.length === 2 && requested.split(fieldName).length === 2 && pieces.join(after) === recorded;
}

/**
 * GetSessionWorkoutHeadlines recorded before the board a headline's target
 * grade is on (#7027), selected straight after `mainTargetGrade`. Replays as
 * null: the card then reads the grade on the shared scale, exactly as it
 * rendered when recorded.
 */
function replayWorkoutHeadlinesWithoutBoard(requested: string, recorded: string, response: unknown): Replayed {
  if (!addsFieldAfter(requested, recorded, 'mainTargetGrade', 'mainTargetBoardType')) {
    return null;
  }
  if (!isRecord(response) || !isRecord(response.data)) {
    return null;
  }
  const data = response.data;
  const headlines = data.sessionWorkoutHeadlines;
  if (!Array.isArray(headlines)) {
    return null;
  }
  // A recording that already carries the board was made with it, so it is not this case.
  if (!headlines.every((headline) => isRecord(headline) && headline.mainTargetBoardType === undefined)) {
    return null;
  }
  return {
    response: {
      ...response,
      data: {
        ...data,
        sessionWorkoutHeadlines: headlines.map((headline: Record<string, unknown>) => ({
          ...headline,
          mainTargetBoardType: null,
        })),
      },
    },
  };
}

/**
 * GetPublicProfile recorded before another climber's rung and points (#8409),
 * selected straight after `isFollowedByMe`. Replays as null: no rung on the
 * follower line and no Points shelf, which is what a profile drew before the
 * field, and what it draws while `contribution-points-public` is off.
 */
function replayPublicProfileWithoutStanding(requested: string, recorded: string, response: unknown): Replayed {
  const standing = 'contributionStanding { rung lifetimePoints }';
  if (!addsFieldAfter(requested, recorded, 'isFollowedByMe', standing)) {
    return null;
  }
  if (!isRecord(response) || !isRecord(response.data)) {
    return null;
  }
  const data = response.data;
  const profile = data.publicProfile;
  if (profile === null) {
    return { response };
  }
  if (!isRecord(profile) || profile.contributionStanding !== undefined) {
    return null;
  }
  return { response: { ...response, data: { ...data, publicProfile: { ...profile, contributionStanding: null } } } };
}

/**
 * GetCrewFeed recorded before the videos on a session card (#9611), selected
 * straight after the shared session fields, with their fragment at the end.
 * Replays as no videos: the card had none when it was recorded.
 */
function replayCrewFeedWithoutVideos(requested: string, recorded: string, response: unknown): Replayed {
  const [withoutFragment, fragment, ...rest] = requested.split(' fragment ClimbVideoFields on ClimbVideo ');
  const videos = 'videos { ...ClimbVideoFields largePosterUrl } videoCount';
  const isLast = fragment !== undefined && rest.length === 0 && !fragment.includes('fragment ');
  if (!isLast || !addsFieldAfter(withoutFragment!, recorded, 'session { ...SessionFeedItemFields', videos)) {
    return null;
  }
  if (!isRecord(response) || !isRecord(response.data) || !isRecord(response.data.crewFeed)) {
    return null;
  }
  const { data } = response;
  const crewFeed = response.data.crewFeed;
  if (!Array.isArray(crewFeed.items)) {
    return null;
  }
  const items: unknown[] = [];
  for (const item of crewFeed.items) {
    if (!isRecord(item) || item.__typename !== 'CrewSessionItem') {
      items.push(item);
      continue;
    }
    const { session } = item;
    if (!isRecord(session) || session.videos !== undefined || session.videoCount !== undefined) {
      return null;
    }
    items.push({ ...item, session: { ...session, videos: [], videoCount: 0 } });
  }
  return { response: { ...response, data: { ...data, crewFeed: { ...crewFeed, items } } } };
}

const ARTWORK_FIELD = 'artworkScope ';
const SESSION_PAGE_FIELDS = 'gymName videos { ...ClimbVideoFields largePosterUrl linksElsewhere } ';

/** A request without `field`, which it has exactly once. */
function withoutOnce(requested: string, field: string): string | null {
  const pieces = requested.split(field);
  return pieces.length === 2 ? pieces.join('') : null;
}

/**
 * GetSessionDetail recorded before the gym and the videos of a session's page,
 * with the artwork scope that a phone with the share sheet asks for as well.
 * Replays as none of them, which is the page as it was recorded. What is left
 * is an older document, so `adaptOlder` has its say, as it has for a request
 * that never asked for the page.
 */
export function replaySessionPage<Fixture extends { response: unknown }>(
  requested: string,
  recorded: string,
  fixture: Fixture,
  adaptOlder: (older: string, fixture: Fixture) => Replayed,
): Replayed {
  const [withoutFragment, fragment, ...rest] = requested.split(' fragment ClimbVideoFields on ClimbVideo ');
  if (fragment === undefined) {
    return adaptOlder(requested, fixture);
  }
  const withoutPage =
    rest.length === 0 && !fragment.includes('fragment ') ? withoutOnce(withoutFragment!, SESSION_PAGE_FIELDS) : null;
  if (withoutPage === null) {
    return null;
  }
  const withoutArtwork = withoutOnce(withoutPage, ARTWORK_FIELD);
  const older = withoutArtwork ?? withoutPage;
  const replayed = older === recorded ? { response: fixture.response } : adaptOlder(older, fixture);
  if (!replayed || !isRecord(replayed.response) || !isRecord(replayed.response.data)) {
    return null;
  }
  const { response } = replayed;
  const data = replayed.response.data;
  const session = data.sessionDetail;
  if (session === null) {
    return { response };
  }
  if (!isRecord(session) || ['gymName', 'videos', 'artworkScope'].some((field) => session[field] !== undefined)) {
    return null;
  }
  const page = { ...(withoutArtwork === null ? {} : { artworkScope: null }), gymName: null, videos: [] };
  return { response: { ...response, data: { ...data, sessionDetail: { ...session, ...page } } } };
}

type AddedFieldReplay = (requested: string, recorded: string, response: unknown) => Replayed;

/** By operation name. */
export const addedFieldReplays: ReadonlyMap<string, AddedFieldReplay> = new Map([
  ['GetSessionWorkoutHeadlines', replayWorkoutHeadlinesWithoutBoard],
  ['GetPublicProfile', replayPublicProfileWithoutStanding],
  ['GetCrewFeed', replayCrewFeedWithoutVideos],
]);
