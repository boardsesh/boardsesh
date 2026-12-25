import { vi } from 'vitest';

const AT_REST = {
  lit: false,
  ledless: false,
  localConnected: false,
  /** A connect is on its way. */
  pending: false,
  pressAction: 'noop' as string,
  holderIsAuthoritative: false,
};

/**
 * What `useLightbulbControl` answers in a player test, which sets it and then
 * renders: a wall that is lit or has no lights, the link this phone holds, and
 * what a bare tap would do (#7000).
 */
export const lightbulbState = {
  ...AT_REST,
  onPress: vi.fn(),
  connect: vi.fn(async () => true),
  moveToClimbBoard: vi.fn(async () => true),
};

export function resetLightbulbState(): void {
  Object.assign(lightbulbState, AT_REST);
}
