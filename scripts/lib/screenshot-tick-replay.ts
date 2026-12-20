// Both documents have already passed through normalizeDocument. Only the
// paired grade fields disappeared from the original logbook selection.
const recordedFields = 'effectiveDifficulty boardseshDifficulty boardseshConfidence climbedAt';
const requestedFields = 'effectiveDifficulty climbedAt';

function isObjectRow(row: unknown): row is Record<string, unknown> {
  return typeof row === 'object' && row !== null && !Array.isArray(row);
}

/** Project the pinned logbook response without modifying fixture bytes or inventing grades. */
export function replayUserTicksWithoutGrades(request: string, recorded: string, response: unknown) {
  if (recorded.split(recordedFields).length !== 2 || recorded.replace(recordedFields, requestedFields) !== request) {
    return null;
  }
  if (!isObjectRow(response) || !isObjectRow(response.data) || !Array.isArray(response.data.userTicks)) {
    return null;
  }
  const userTicks: Record<string, unknown>[] = [];
  for (const tick of response.data.userTicks) {
    if (!isObjectRow(tick) || !('boardseshDifficulty' in tick) || !('boardseshConfidence' in tick)) {
      return null;
    }
    const { boardseshDifficulty: _difficulty, boardseshConfidence: _confidence, ...selected } = tick;
    userTicks.push(selected);
  }
  return { response: { ...response, data: { ...response.data, userTicks } } };
}
