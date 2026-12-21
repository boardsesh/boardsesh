import { describe, expect, it } from 'vitest';
import { buildGymNameIndex, matchGymNames as matchIndex, normalizeSearchText, type MatchableGym } from '../match-names';

/** Index then match, for one-shot assertions. */
const matchGymNames = <Gym extends MatchableGym>(
  query: string,
  gyms: readonly Gym[],
  origin?: { lat: number; lng: number } | null,
) => matchIndex(query, buildGymNameIndex(gyms), origin);

const LONDON = { lat: 51.5074, lng: -0.1278 };

const EUSTON_WALL = {
  name: 'EustonWall Climbing Centre',
  locality: 'Regents Place, London',
  lat: 51.5265,
  lng: -0.1387,
};
const THE_FONT = { name: 'The Font Climbing Borough', locality: 'Southwark, London', lat: 51.5003, lng: -0.0937 };
const EUSTON_NSW = { name: 'Euston Boulder Barn', locality: 'Euston, NSW', lat: -34.58, lng: 142.75 };
const CAFE = { name: 'Café Bloc', locality: 'Lyon', lat: 45.764, lng: 4.8357 };
const NO_PIN = { name: 'Bens Garage Moon', locality: null };

const names = (matches: { gym: { name: string } }[]) => matches.map((match) => match.gym.name);

describe('matchGymNames', () => {
  it('finds EustonWall from "Euston" as a name prefix', () => {
    const [first] = matchGymNames('Euston', [THE_FONT, EUSTON_WALL], LONDON);
    expect(first).toMatchObject({ gym: EUSTON_WALL, reason: 'name', score: 100 });
  });

  it('ignores a leading "The", so "font" finds The Font Climbing Borough', () => {
    expect(matchGymNames('font', [THE_FONT], LONDON)[0]).toMatchObject({ gym: THE_FONT, reason: 'name', score: 100 });
    expect(matchGymNames('the font', [THE_FONT])[0]?.reason).toBe('name');
  });

  it('scores a word inside the name at 80 and a locality at 40', () => {
    expect(matchGymNames('climbing', [EUSTON_WALL], LONDON)[0]).toMatchObject({ reason: 'word', score: 80 });
    expect(matchGymNames('regents', [EUSTON_WALL], LONDON)[0]).toMatchObject({ reason: 'locality', score: 40 });
  });

  it('takes 30 off a gym more than 300 km from the origin', () => {
    const matches = matchGymNames('Euston', [EUSTON_NSW, EUSTON_WALL], LONDON);
    expect(names(matches)).toEqual([EUSTON_WALL.name, EUSTON_NSW.name]);
    expect(matches[1]).toMatchObject({ reason: 'name', score: 70 });
  });

  it('breaks a tie by distance, unknown distance last', () => {
    const nearer = { ...THE_FONT, name: 'Font Annex', lat: 51.51, lng: -0.12 };
    expect(names(matchGymNames('font', [NO_PIN, THE_FONT, nearer], LONDON))).toEqual(['Font Annex', THE_FONT.name]);
    const bensFirst = matchGymNames('bens', [NO_PIN], LONDON)[0];
    expect(bensFirst).toMatchObject({ distanceMeters: null, score: 100 });
  });

  it('ignores case and accents and treats × as x', () => {
    expect(names(matchGymNames('CAFE', [CAFE]))).toEqual([CAFE.name]);
    expect(names(matchGymNames('café b', [CAFE]))).toEqual([CAFE.name]);
    const board = { name: 'Kilter 12×12 Wall' };
    expect(names(matchGymNames('12x12', [board]))).toEqual([board.name]);
  });

  it('matches nothing for an empty query or a miss', () => {
    expect(matchGymNames('   ', [EUSTON_WALL])).toEqual([]);
    expect(matchGymNames('depot', [EUSTON_WALL, THE_FONT])).toEqual([]);
  });

  it('does not count a match in the middle of a word', () => {
    expect(matchGymNames('wall', [EUSTON_WALL])).toEqual([]);
  });

  it('needs two characters before a locality matches', () => {
    // One letter ("l") would match every London gym by locality.
    expect(matchGymNames('l', [EUSTON_WALL])).toEqual([]);
    expect(matchGymNames('lo', [EUSTON_WALL])[0]).toMatchObject({ reason: 'locality', score: 40 });
    // A one-letter name prefix still counts.
    expect(matchGymNames('e', [EUSTON_WALL])[0]?.reason).toBe('name');
  });

  it('folds the letters NFKD leaves alone, and width', () => {
    const cases: [query: string, name: string][] = [
      ['strasse', 'Straße Boulder'],
      ['lodz', 'Łódź Boulder'],
      ['kayalik', 'Kayalık Tırmanış'],
      ['oslo', 'Øslo Klatresenter'],
      ['abc', 'ＡＢＣ Climbing'],
      ['fiction', 'ﬁction Bloc'],
    ];
    for (const [query, name] of cases) {
      expect(names(matchGymNames(query, [{ name }]))).toEqual([name]);
    }
  });

  it('reads 12x12, 12 × 12 and 12×12 as one thing', () => {
    const spaced = { name: 'Kilter 12 × 12 Club' };
    const closed = { name: 'Kilter 12×12 Club' };
    for (const query of ['12x12', '12 x 12', '12 × 12', '12×12']) {
      expect(names(matchGymNames(query, [spaced, closed])).sort()).toEqual([closed.name, spaced.name].sort());
    }
  });

  it('reuses one index across queries', () => {
    const index = buildGymNameIndex([THE_FONT, EUSTON_WALL]);
    expect(names(matchIndex('euston', index, LONDON))).toEqual([EUSTON_WALL.name]);
    expect(names(matchIndex('font', index, LONDON))).toEqual([THE_FONT.name]);
    expect(names(matchIndex('london', index, LONDON))).toEqual([EUSTON_WALL.name, THE_FONT.name]);
  });
});

describe('normalizeSearchText', () => {
  it('folds case, accents, apostrophes and punctuation', () => {
    expect(normalizeSearchText("  Ben's Boulder-Barn (Zürich) ")).toBe('bens boulder barn zurich');
    expect(normalizeSearchText('Kilter 12×12')).toBe('kilter 12x12');
    expect(normalizeSearchText('Kilter 12 × 12')).toBe('kilter 12x12');
    expect(normalizeSearchText('Großstadt-Ｗall')).toBe('grossstadt wall');
  });
});
