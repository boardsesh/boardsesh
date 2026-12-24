import { vi } from 'vitest';

// The player's logbook and Climbers sheets, for suites about the player itself.
// They open none of these, and the real ones need native modules those suites
// have no runtime for. Import before the player.
vi.mock('../../logbook/LogbookNoteSheet', () => ({ LogbookNoteSheet: () => null }));
vi.mock('../../logbook/LogbookFullSheet', () => ({ LogbookFullSheet: () => null }));
vi.mock('../../climbers/EveryoneSheet', () => ({ EveryoneSheet: () => null }));
vi.mock('../../climbers/LogThreadSheet', () => ({ LogThreadSheet: () => null }));
