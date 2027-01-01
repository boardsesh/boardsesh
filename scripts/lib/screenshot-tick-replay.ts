// Both documents have already passed through normalizeDocument. Only the
// paired grade fields and the nullable wall name may differ from the recording.
const recordedFields = 'effectiveDifficulty boardseshDifficulty boardseshConfidence climbedAt';
const requestedFields = 'effectiveDifficulty climbedAt';

function isObjectRow(row: unknown): row is Record<string, unknown> {
  return typeof row === 'object' && row !== null && !Array.isArray(row);
}

/** Project the pinned logbook response without modifying fixture bytes or inventing grades. */
export function replayUserTicksWithoutGrades(request: string, recorded: string, response: unknown) {
  const nameSelection = ' layoutId boardDisplayName }';
  const addName = request.split(nameSelection).length === 2 && !recorded.includes('boardDisplayName');
  const withoutName = addName ? request.replace(nameSelection, ' layoutId }') : request;
  const removeGrades =
    recorded.split(recordedFields).length === 2 && recorded.replace(recordedFields, requestedFields) === withoutName;
  if (!removeGrades && (!addName || recorded !== withoutName)) {
    return null;
  }
  if (!isObjectRow(response) || !isObjectRow(response.data) || !Array.isArray(response.data.userTicks)) {
    return null;
  }
  const userTicks: Record<string, unknown>[] = [];
  for (const tick of response.data.userTicks) {
    if (
      !isObjectRow(tick) ||
      (addName && 'boardDisplayName' in tick) ||
      (removeGrades && (!('boardseshDifficulty' in tick) || !('boardseshConfidence' in tick)))
    ) {
      return null;
    }
    const { boardseshDifficulty: _difficulty, boardseshConfidence: _confidence, ...selected } = tick;
    const projected = removeGrades ? selected : tick;
    userTicks.push(addName ? { ...projected, boardDisplayName: null } : projected);
  }
  return { response: { ...response, data: { ...response.data, userTicks } } };
}

export function replayTicksWithoutOpinions(requested: string, recorded: string, response: unknown) {
  // These logbooks predate current opinions. Preserve each tick's own snapshot.
  const selection =
    'currentOpinion { boardType climbUuid angle quality difficulty ratingUpdatedAt difficultyUpdatedAt updatedAt }';
  const location = ' quality effectiveQuality ';
  if (
    recorded.split(location).length !== 2 ||
    requested !== recorded.replace(location, ` quality ${selection} effectiveQuality `)
  ) {
    return null;
  }
  if (!isObjectRow(response) || !isObjectRow(response.data)) {
    return null;
  }
  const { ticks } = response.data;
  if (!Array.isArray(ticks) || !ticks.every(isObjectRow) || ticks.some((tick) => 'currentOpinion' in tick)) {
    return null;
  }
  const rows = ticks.map((tick) => ({ ...tick, currentOpinion: null }));
  return { response: { ...response, data: { ...response.data, ticks: rows } } };
}

// Search already selected statsAngle. Legacy playlists have no source angle
// on record, so leave it null. Never infer a private grade from a public one.
export function replayClimbListGrades(
  operation: 'SearchClimbs' | 'GetSmartPlaylist' | 'GetPlaylistClimbs',
  requested: string,
  replay: (legacy: string) => { response: unknown } | null,
) {
  const root = { SearchClimbs: 'searchClimbs', GetSmartPlaylist: 'smartPlaylist', GetPlaylistClimbs: 'playlistClimbs' }[
    operation
  ];
  const selection = ' angle statsAngle ascensionist_count difficulty myDifficulty quality_average ';
  if (requested.split(selection).length !== 2 || requested.split('myDifficulty').length !== 2) {
    return null;
  }
  const legacy = selection
    .replace(' myDifficulty', '')
    .replace(' statsAngle', operation === 'SearchClimbs' ? ' statsAngle' : '');
  const response = replay(requested.replace(selection, legacy))?.response;
  if (!isObjectRow(response) || !isObjectRow(response.data)) {
    return null;
  }
  const list = response.data[root];
  if (!isObjectRow(list) || !Array.isArray(list.climbs)) {
    return null;
  }
  const additions = operation === 'SearchClimbs' ? { myDifficulty: null } : { myDifficulty: null, statsAngle: null };
  const climbs = [];
  for (const climb of list.climbs) {
    if (!isObjectRow(climb) || Object.keys(additions).some((field) => field in climb)) {
      return null;
    }
    climbs.push({ ...climb, ...additions });
  }
  return { response: { ...response, data: { ...response.data, [root]: { ...list, climbs } } } };
}

/** The signed-in owner recordings use whole groups and the original numeric offsets. */
export function replayLogbookPage(
  operation: 'GetUserAscentsFeed' | 'GetUserGroupedAscentsFeed',
  requested: string,
  replay: (legacy: string) => { response: unknown } | null,
) {
  const grouped = operation === 'GetUserGroupedAscentsFeed';
  const root = grouped ? 'userGroupedAscentsFeed' : 'userAscentsFeed';
  const end = ' totalCount hasMore requiresSignIn } }';
  if (!requested.endsWith(end) || requested.split('requiresSignIn').length !== 2) {
    return null;
  }
  let legacy = requested.replace(end, ' totalCount hasMore } }');
  if (grouped) {
    const start = 'userGroupedAscentsFeed(userId: $userId, input: $input) {';
    const page = ' nextGroupPage { offset groupItemOffset }';
    if (!legacy.includes(start + page + ' groups {') || legacy.split('nextGroupPage').length !== 2) {
      return null;
    }
    legacy = legacy.replace(page, '');
  }
  const response = replay(legacy)?.response;
  if (!isObjectRow(response) || !isObjectRow(response.data) || 'errors' in response) {
    return null;
  }
  const feed = response.data[root];
  if (
    !isObjectRow(feed) ||
    !Array.isArray(feed[grouped ? 'groups' : 'items']) ||
    typeof feed.hasMore !== 'boolean' ||
    typeof feed.totalCount !== 'number' ||
    'requiresSignIn' in feed ||
    'nextGroupPage' in feed
  ) {
    return null;
  }
  const page = { ...feed, requiresSignIn: false, ...(grouped ? { nextGroupPage: null } : {}) };
  return { response: { ...response, data: { ...response.data, [root]: page } } };
}
