import { SCREEN_NAME_MAX_LENGTH } from '@boardsesh/comp-scoring';

export { SCREEN_NAME_MAX_LENGTH };

/**
 * A screen name's length as Postgres counts it (`char_length`): characters,
 * not UTF-16 units, so an emoji counts once. The server trims before counting.
 */
export function screenNameLength(screenName: string): number {
  return Array.from(screenName.trim()).length;
}

export type ScreenNameProblem = 'empty' | 'too_long';

/** Why the server would refuse this name, or null when it fits. */
export function screenNameProblem(screenName: string): ScreenNameProblem | null {
  const length = screenNameLength(screenName);
  if (length === 0) {
    return 'empty';
  }
  return length > SCREEN_NAME_MAX_LENGTH ? 'too_long' : null;
}

/** The counter beside the field, e.g. "12/16". */
export function screenNameCounter(screenName: string): { used: number; max: number; over: boolean } {
  const used = screenNameLength(screenName);
  return { used, max: SCREEN_NAME_MAX_LENGTH, over: used > SCREEN_NAME_MAX_LENGTH };
}
