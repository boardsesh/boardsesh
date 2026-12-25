import { vi } from 'vitest';

// The player's logbook and Climbers sheets, for suites about the player itself.
// They open none of these, and the real ones need native modules those suites
// have no runtime for. Import before the player.
vi.mock('../../logbook/LogbookSheets', () => ({ LogbookSheets: () => null }));
vi.mock('../../climbers/EveryoneSheet', () => ({ EveryoneSheet: () => null }));
vi.mock('../../climbers/LogThreadSheet', () => ({ LogThreadSheet: () => null }));
// What a Climb later tap says and writes: player-climb-later.test.tsx has both.
vi.mock('../../ClimbLaterLine', () => ({ ClimbLaterLine: () => null }));
vi.mock('../../../../lib/climb-later/climb-later-session', () => ({ toggleClimbLater: vi.fn(() => null) }));
vi.mock('../../../../hooks/use-climb-later-loss', () => ({ useClimbLaterLoss: () => vi.fn() }));
vi.mock('../../use-is-player-in-sight', () => ({ useIsPlayerInSight: () => () => true }));
