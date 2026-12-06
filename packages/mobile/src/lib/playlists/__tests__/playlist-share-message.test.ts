import { beforeAll, describe, expect, it } from 'vitest';
import i18next, { type TFunction } from 'i18next';
import playlistsEnUs from '@boardsesh/i18n/locales/en-US/playlists.json';
import playlistsFr from '@boardsesh/i18n/locales/fr/playlists.json';
import {
  playlistShareBoardLabel,
  playlistShareGradeBand,
  playlistShareMessage,
  type PlaylistShareSource,
} from '../playlist-share-message';

// The real catalogs through a real i18next instance, so the plural and the
// interpolation run exactly as they do in the app.
let t: TFunction<'playlists'>;
let tFr: TFunction<'playlists'>;

beforeAll(async () => {
  const instance = i18next.createInstance();
  await instance.init({
    lng: 'en-US',
    fallbackLng: 'en-US',
    ns: ['playlists'],
    defaultNS: 'playlists',
    resources: { 'en-US': { playlists: playlistsEnUs }, fr: { playlists: playlistsFr } },
    interpolation: { escapeValue: false },
  });
  t = instance.getFixedT('en-US', 'playlists') as unknown as TFunction<'playlists'>;
  tFr = instance.getFixedT('fr', 'playlists') as unknown as TFunction<'playlists'>;
});

function playlist(overrides: Partial<PlaylistShareSource> = {}): PlaylistShareSource {
  return {
    name: 'Tuesday power',
    climbCount: 14,
    boardType: 'kilter',
    layoutId: 1,
    layoutName: 'Kilter Board Original',
    gradeSummary: { gradedClimbCount: 14, p10Difficulty: 16, p90Difficulty: 20 },
    ...overrides,
  };
}

const options = { gradeFormat: 'v-grade' as const, sprayKindLabel: 'Spraywall' };

describe('playlistShareMessage', () => {
  it('says the name, the count, the grade band and the board', () => {
    expect(playlistShareMessage(t, playlist(), options)).toBe('Tuesday power: 14 climbs, V3–V5, Kilter Original');
  });

  it('counts one climb in the singular', () => {
    const one = playlist({
      climbCount: 1,
      gradeSummary: { gradedClimbCount: 1, p10Difficulty: 18, p90Difficulty: 18 },
    });
    expect(playlistShareMessage(t, one, options)).toBe('Tuesday power: 1 climb, V4, Kilter Original');
  });

  it('keeps every V-grade whole, double digits included', () => {
    const hard = playlist({ gradeSummary: { gradedClimbCount: 9, p10Difficulty: 28, p90Difficulty: 33 } });
    expect(playlistShareMessage(t, hard, options)).toBe('Tuesday power: 14 climbs, V11–V16, Kilter Original');
  });

  it("uses the climber's grade format", () => {
    expect(playlistShareMessage(t, playlist(), { ...options, gradeFormat: 'font' })).toBe(
      'Tuesday power: 14 climbs, 6A–6C, Kilter Original',
    );
    // Both formats would make the band too long to read: it falls back to V.
    expect(playlistShareMessage(t, playlist(), { ...options, gradeFormat: 'both' })).toBe(
      'Tuesday power: 14 climbs, V3–V5, Kilter Original',
    );
  });

  it('leaves the band out when no climb has a grade yet', () => {
    expect(playlistShareMessage(t, playlist({ gradeSummary: null }), options)).toBe(
      'Tuesday power: 14 climbs, Kilter Original',
    );
    expect(
      playlistShareMessage(
        t,
        playlist({ gradeSummary: { gradedClimbCount: 0, p10Difficulty: 16, p90Difficulty: 20 } }),
        options,
      ),
    ).toBe('Tuesday power: 14 climbs, Kilter Original');
  });

  it('falls back to the bundled layout name, then the brand', () => {
    expect(playlistShareMessage(t, playlist({ layoutName: null }), options)).toBe(
      'Tuesday power: 14 climbs, V3–V5, Kilter Original',
    );
    expect(playlistShareMessage(t, playlist({ layoutName: null, layoutId: null }), options)).toBe(
      'Tuesday power: 14 climbs, V3–V5, Kilter',
    );
  });

  it('names a MoonBoard by its layout, not the brand twice', () => {
    const moon = playlist({ boardType: 'moonboard', layoutId: 2, layoutName: 'MoonBoard 2016', gradeSummary: null });
    expect(playlistShareMessage(t, moon, options)).toBe('Tuesday power: 14 climbs, MoonBoard 2016');
  });

  it('calls a Spraywall playlist by the translated kind of wall', () => {
    const spray = playlist({ boardType: 'spray', layoutId: 90001, layoutName: null, gradeSummary: null });
    expect(playlistShareMessage(t, spray, options)).toBe('Tuesday power: 14 climbs, Spraywall');
  });

  it('keeps a name with punctuation as typed', () => {
    expect(playlistShareMessage(t, playlist({ name: 'Crimps & slopers' }), options)).toBe(
      'Crimps & slopers: 14 climbs, V3–V5, Kilter Original',
    );
  });

  it('reads in the climber’s language', () => {
    expect(playlistShareMessage(tFr, playlist(), options)).toBe('Tuesday power : 14 blocs, V3–V5, Kilter Original');
  });
});

describe('playlistShareGradeBand', () => {
  it('is null without a summary', () => {
    expect(playlistShareGradeBand({ boardType: 'kilter', gradeSummary: undefined }, 'v-grade')).toBeNull();
  });
});

describe('playlistShareBoardLabel', () => {
  it('is the catalogue label for a board, the kind of wall for a Spraywall', () => {
    expect(playlistShareBoardLabel(playlist(), 'Spraywall')).toBe('Kilter Original');
    expect(playlistShareBoardLabel(playlist({ boardType: 'spray', layoutName: null }), 'Spraywall')).toBe('Spraywall');
  });
});
