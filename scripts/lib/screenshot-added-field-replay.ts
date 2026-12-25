// Replay for nullable fields a pinned recording predates: the current document
// is the recorded one plus exactly one copy of the field, straight after a
// fixed sibling, and the field replays as null, which is what the screen drew
// when the set was recorded. Any other change to the document, a recording that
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
export function replayWorkoutHeadlinesWithoutBoard(requested: string, recorded: string, response: unknown): Replayed {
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
export function replayPublicProfileWithoutStanding(requested: string, recorded: string, response: unknown): Replayed {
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
