import { describe, expect, it, vi } from 'vite-plus/test';
import { SYSTEM_BOARD_OWNER_ID } from '@boardsesh/shared-schema';
import {
  KNOWN_PIN_SYNC_GUESSES,
  classifyBoardSetupSource,
  type BoardSetupSourceFacts,
} from '../lib/board-setup-source';

// A regenerated catalogue that moved Decoy's first layout: the live guess is
// now a setup no board was ever written with.
const { movedDecoyGuess } = vi.hoisted(() => ({
  movedDecoyGuess: { layoutId: 3, sizeId: 4, setIds: '21,22', angle: 40, isAngleAdjustable: true },
}));

vi.mock('@boardsesh/location-sync', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@boardsesh/location-sync')>();
  return {
    ...actual,
    resolveDefaultAuroraLocationConfig: (boardType: Parameters<typeof actual.resolveDefaultAuroraLocationConfig>[0]) =>
      boardType === 'decoy' ? { boardType, ...movedDecoyGuess } : actual.resolveDefaultAuroraLocationConfig(boardType),
  };
});

const SETUP_FIELDS = ['layoutId', 'sizeId', 'setIds', 'angle', 'isAngleAdjustable'] as const;

describe('KNOWN_PIN_SYNC_GUESSES', () => {
  it("holds today's live guess for every crawled board type", async () => {
    // Fails when a catalogue change moves a guess: add the new one to the
    // table and keep the old, since boards keep the guess they were written with.
    const { resolveDefaultAuroraLocationConfig } =
      await vi.importActual<typeof import('@boardsesh/location-sync')>('@boardsesh/location-sync');
    for (const [boardType, knownGuesses] of Object.entries(KNOWN_PIN_SYNC_GUESSES)) {
      const liveGuess = resolveDefaultAuroraLocationConfig(boardType as keyof typeof KNOWN_PIN_SYNC_GUESSES);
      expect(liveGuess, boardType).not.toBeNull();
      const liveSetup = Object.fromEntries(SETUP_FIELDS.map((field) => [field, liveGuess?.[field]]));
      expect(knownGuesses, boardType).toContainEqual(liveSetup);
    }
  });
});

describe('classifyBoardSetupSource after the catalogue moves a guess', () => {
  const [writtenDecoyGuess] = KNOWN_PIN_SYNC_GUESSES.decoy;
  const crawledDecoy = (setup: Partial<BoardSetupSourceFacts>): BoardSetupSourceFacts => ({
    boardType: 'decoy',
    ownerId: SYSTEM_BOARD_OWNER_ID,
    ...writtenDecoyGuess,
    hasKilterSource: false,
    hasAuroraWallSource: false,
    gymWallsCrawled: true,
    syncFrozen: false,
    ...setup,
  });

  it('keeps a board on the guess it was written with unconfirmed', () => {
    expect(classifyBoardSetupSource(crawledDecoy({}))).toBe('d');
  });

  it('keeps a board on the new live guess unconfirmed', () => {
    expect(classifyBoardSetupSource(crawledDecoy(movedDecoyGuess))).toBe('d');
  });

  it('still reads a setup that matches neither guess as crawled', () => {
    expect(classifyBoardSetupSource(crawledDecoy({ ...movedDecoyGuess, sizeId: 1 }))).toBe('a');
  });
});
