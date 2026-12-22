import { describe, expect, it } from 'vite-plus/test';
import type { GymDirectoryCard } from '@boardsesh/graphql/operations';
import { fallbackFinderGym, fallbackSnapshot } from '../fallback-gyms';

const card = (overrides: Partial<GymDirectoryCard> = {}): GymDirectoryCard =>
  ({
    uuid: 'gym-1',
    slug: 'eustonwall',
    name: 'EustonWall',
    address: '1 Regents Place, London, NW1 3BT, United Kingdom',
    latitude: 51.523456,
    longitude: -0.143219,
    isClaimed: true,
    listingState: 'RUN_BY_GYM',
    boardCount: 2,
    logoUrl: null,
    boardSummaries: [
      { boardType: 'kilter', angle: 40 },
      { boardType: 'tension', angle: 40 },
    ],
    ...overrides,
  }) as unknown as GymDirectoryCard;

describe('fallbackFinderGym', () => {
  it('reads every board as setup not confirmed, with no angle', () => {
    const gym = fallbackFinderGym(card(), {});
    expect(gym?.boardTypes).toEqual(['kilter', 'tension']);
    expect(gym?.boards.every((board) => !board.confirmed && board.fixedAngle === null)).toBe(true);
  });

  it('puts an unplaceable climber listing on a 2 dp pin, as the snapshot does', () => {
    const gym = fallbackFinderGym(card({ listingState: 'CLIMBER_LISTED', address: null, boardCount: 1 }), {});
    expect(gym).toMatchObject({ lat: 51.52, lng: -0.14, approximate: true, homeWall: true });
  });

  it('rounds a two-board climber listing too, but does not call it a home wall', () => {
    const gym = fallbackFinderGym(card({ listingState: 'CLIMBER_LISTED', address: null, boardCount: 2 }), {});
    expect(gym).toMatchObject({ lat: 51.52, lng: -0.14, approximate: true, homeWall: false });
  });

  it('keeps a gym’s exact pin', () => {
    expect(fallbackFinderGym(card(), {})).toMatchObject({ lat: 51.523456, lng: -0.143219, approximate: false });
  });

  it('keeps an unclaimed listing’s exact pin', () => {
    const gym = fallbackFinderGym(card({ listingState: 'UNCLAIMED', address: null }), {});
    expect(gym).toMatchObject({ lat: 51.523456, lng: -0.143219, approximate: false });
  });

  it('rounds a listing whose state it does not know', () => {
    for (const listingState of [null, 'SOMETHING_NEW']) {
      const gym = fallbackFinderGym(card({ listingState, address: null } as unknown as Partial<GymDirectoryCard>), {});
      expect(gym).toMatchObject({ lat: 51.52, lng: -0.14, approximate: true });
    }
  });

  it('drops spray walls and board types this visitor may not see', () => {
    const gym = fallbackFinderGym(
      card({
        boardSummaries: [
          { boardType: 'kilter', angle: 40 },
          { boardType: 'spray', angle: null },
        ],
      } as Partial<GymDirectoryCard>),
      {},
    );
    expect(gym?.boardTypes).toEqual(['kilter']);
  });

  it('skips a row with no slug or no pin', () => {
    expect(fallbackFinderGym(card({ slug: null }), {})).toBeNull();
    expect(fallbackFinderGym(card({ latitude: null }), {})).toBeNull();
  });
});

describe('fallbackSnapshot', () => {
  it('indexes the rows by slug, west to east, with no build time', () => {
    const snapshot = fallbackSnapshot(
      [card({ slug: 'east', longitude: 0.1 }), card({ slug: 'west', longitude: -0.3 }), card({ slug: null })],
      {},
    );
    expect(snapshot.gyms.map((gym) => gym.slug)).toEqual(['west', 'east']);
    expect(snapshot.bySlug.get('east')?.lng).toBe(0.1);
    expect(snapshot.generatedAt).toBe('');
    expect(snapshot.dropped.rows).toBe(1);
  });
});
