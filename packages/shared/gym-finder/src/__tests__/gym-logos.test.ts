import { describe, expect, it } from 'vitest';
import { deriveGymCardModel, deriveGymRowModel, type GymModelContext } from '../card-model';
import { decodeGymSnapshot, mergeOwnGyms, type DecodedGymSnapshot, type OwnGym } from '../snapshot';
import type { GymSnapshotV1 } from '../snapshot-types';
import { LONDON, gym } from './fixtures';

const BACKEND = 'https://ws.boardsesh.com';
const LOGO = '/static/gym-logos/0f8c2d1e-5b6a-4c3d-9e8f-7a6b5c4d3e2f.1a2b3c4d-5e6f-4a7b-8c9d-0e1f2a3b4c5d.png';
const NEW_LOGO = '/static/gym-logos/0f8c2d1e-5b6a-4c3d-9e8f-7a6b5c4d3e2f.webp?v=1734567890';

const row = (slug: string, extra: Record<string, unknown> = {}) => ({
  slug,
  name: slug,
  lat: 51.52653,
  lng: -0.13868,
  cc: 'GB',
  locality: 'London',
  flags: 0,
  boards: [[0, 1, 10, 'k', 0, 0]],
  ...extra,
});

function decoded(gyms: unknown[]): DecodedGymSnapshot {
  const file: GymSnapshotV1 = {
    v: 1,
    generatedAt: '2026-12-22T09:00:00.000Z',
    boardTypes: ['kilter'],
    gyms: gyms as GymSnapshotV1['gyms'],
  };
  const result = decodeGymSnapshot(JSON.stringify(file));
  if (!result.ok) {
    throw new Error(result.reason);
  }
  return result.snapshot;
}

describe('decodeGymSnapshot logos', () => {
  it('reads lg as the logo path and a missing key as no logo', () => {
    const snapshot = decoded([row('with-logo', { lg: LOGO }), row('without')]);
    expect(snapshot.bySlug.get('with-logo')?.logoPath).toBe(LOGO);
    expect(snapshot.bySlug.get('without')?.logoPath).toBeNull();
  });

  it.each([
    ['an external URL', 'https://cdn.example.com/logo.png'],
    ['a path outside the logo folder', '/static/gym-photos/abc.jpg'],
    ['a path that climbs out', '/static/gym-logos/../x.png'],
    ['null', null],
    ['a number', 7],
  ])('ignores %s in lg and keeps the gym', (_label, lg) => {
    const snapshot = decoded([row('odd', { lg })]);
    expect(snapshot.bySlug.get('odd')?.logoPath).toBeNull();
    expect(snapshot.dropped.rows).toBe(0);
  });
});

describe('mergeOwnGyms logos', () => {
  const base = decoded([row('eustonwall', { lg: LOGO })]);
  const own = (overrides: Partial<OwnGym>): OwnGym => ({
    slug: 'eustonwall',
    name: 'EustonWall',
    latitude: 51.52653,
    longitude: -0.13868,
    address: '1 Road, Regents Place, London',
    isPublic: true,
    isListed: true,
    listingState: 'RUN_BY_GYM',
    boardTypes: ['kilter'],
    ...overrides,
  });
  const mergedLogo = (overrides: Partial<OwnGym>) => mergeOwnGyms(base, [own(overrides)]).bySlug.get('eustonwall');

  it.each<[string, Partial<OwnGym>, string | null]>([
    ['a logo you just uploaded', { logoUrl: NEW_LOGO }, NEW_LOGO],
    ['a logo you just removed', { logoUrl: null }, null],
    ['an external logo, dropped as the snapshot drops it', { logoUrl: 'https://cdn.example.com/logo.png' }, null],
    ['the snapshot logo when the read did not ask', {}, LOGO],
  ])('shows %s', (_label, overrides, expected) => {
    expect(mergedLogo(overrides)?.logoPath).toBe(expected);
  });

  it('gives a gym you just created its logo', () => {
    const merged = mergeOwnGyms(base, [own({ slug: 'mine', latitude: 51.6, logoUrl: NEW_LOGO })]);
    expect(merged.bySlug.get('mine')?.logoPath).toBe(NEW_LOGO);
  });
});

describe('row and card logoUrl', () => {
  const context: GymModelContext = { origin: LONDON, units: 'metric', locale: 'en-GB', backendOrigin: BACKEND };
  const withLogo = gym('eustonwall', { logoPath: LOGO });

  it('resolves the logo against the backend origin on the row and the card', () => {
    expect(deriveGymRowModel(withLogo, context).logoUrl).toBe(`${BACKEND}${LOGO}`);
    expect(deriveGymCardModel({ gym: withLogo, context, boardsStatus: 'loading' }).logoUrl).toBe(`${BACKEND}${LOGO}`);
  });

  it.each<[string, { logoUrl?: string | null } | null, string | null]>([
    ['takes a logo the gym read has replaced', { logoUrl: NEW_LOGO }, `${BACKEND}${NEW_LOGO}`],
    ['clears a logo the gym read has removed', { logoUrl: null }, null],
    ['drops an external logo from the gym read', { logoUrl: 'https://cdn.example.com/logo.png' }, null],
    ['keeps the snapshot logo when the gym read has no logo field', {}, `${BACKEND}${LOGO}`],
    ['keeps the snapshot logo before the gym read arrives', null, `${BACKEND}${LOGO}`],
  ])('card %s', (_label, detail, expected) => {
    expect(deriveGymCardModel({ gym: withLogo, context, detail, boardsStatus: 'loading' }).logoUrl).toBe(expected);
  });

  it('keeps the board letters as the fallback beside the logo', () => {
    expect(deriveGymRowModel(withLogo, context)).toMatchObject({ letters: 'K', family: 'kilter' });
  });

  it('has no logo without a logo path or without a backend origin', () => {
    expect(deriveGymRowModel(gym('plain'), context).logoUrl).toBeNull();
    const noOrigin = { ...context, backendOrigin: null };
    expect(deriveGymRowModel(withLogo, noOrigin).logoUrl).toBeNull();
    expect(deriveGymCardModel({ gym: withLogo, context: noOrigin, boardsStatus: 'loading' }).logoUrl).toBeNull();
  });
});
