import { describe, expect, it } from 'vitest';
import type { KilterReferencePull } from './reference-pull';
import type { LayoutResolver } from './layout-resolver';
import { buildKilterLocationRecords } from './locations-sync';

function resolver(): LayoutResolver {
  return {
    resolve: (productLayoutUuid: string) => (productLayoutUuid === '27' ? 1 : null),
    drainNewAliases: () => [],
    unmapped: () => [],
  };
}

describe('buildKilterLocationRecords', () => {
  function sampleReference(): KilterReferencePull {
    return {
      products: [],
      holds: [],
      difficultyGrades: [],
      productLayouts: [
        {
          productLayoutUuid: '27',
          productName: 'Kilter Board Original',
          isListed: true,
          edgeLeft: 0,
          edgeRight: 144,
          edgeBottom: 12,
          edgeTop: 156,
        },
      ],
      gyms: [
        {
          id: 'gym-row',
          gymUuid: 'gym-uuid',
          name: 'Board House',
          address: '1 Wall St',
          city: 'Sydney',
          country: 'AU',
          countryCode: 'AU',
          postalCode: '2000',
          latitude: -33.86,
          longitude: 151.2,
          instagramUsername: null,
          gymLogo: null,
          bannerLogo: null,
          isListed: true,
        },
      ],
      walls: [
        {
          id: 'wall-row',
          wallUuid: 'wall-uuid',
          gymUuid: 'gym-uuid',
          name: null,
          productName: 'Kilter Board Original',
          productLayoutUuid: '27',
          isAdjustable: true,
          minAngle: null,
          maxAngle: null,
          angleIncrements: null,
          angle: 35,
          serialNumber: 'SERIAL-1',
          accumulatedHoldSetValue: 1,
          isListed: true,
          createdAt: null,
        },
      ],
    };
  }

  it('skips stale product names before resolving and still maps the valid sibling', () => {
    const reference = sampleReference();
    const valid = reference.walls[0];
    reference.walls = [
      { ...valid, wallUuid: 'stale', productName: 'Kilter Board Homewall' },
      { ...valid, productName: '  kilter  board original ' },
    ];
    const { records, skipped } = buildKilterLocationRecords(reference, {
      ...resolver(),
      resolve: (_uuid, name) => {
        expect(name).toBe('Kilter Board Original');
        return 1;
      },
    });
    expect(records.map((row) => row.sourceKey)).toEqual(['kilter:gym-uuid:wall-uuid']);
    expect(skipped.map((row) => row.sourceKey)).toEqual(['kilter:gym-uuid:stale']);
  });

  it('maps Kilter gyms and walls into public board location records', () => {
    const { records, skipped } = buildKilterLocationRecords(sampleReference(), resolver());

    expect(skipped).toEqual([]);
    expect(records).toHaveLength(1);
    expect(records[0]).toMatchObject({
      sourceKey: 'kilter:gym-uuid:wall-uuid',
      gymSourceKey: 'kilter:gym-uuid',
      boardType: 'kilter',
      layoutId: 1,
      sizeId: 27,
      setIds: '1',
      name: 'Board House - Kilter Board Original',
      locationName: 'Sydney, AU',
      angle: 35,
      isAngleAdjustable: true,
      serialNumber: 'SERIAL-1',
    });
  });

  it('skips unlisted gyms and walls', () => {
    const baseGym = {
      id: 'gym-row',
      gymUuid: 'gym-uuid',
      name: 'Board House',
      address: null,
      city: null,
      country: null,
      countryCode: null,
      postalCode: null,
      latitude: 1,
      longitude: 2,
      instagramUsername: null,
      gymLogo: null,
      bannerLogo: null,
      isListed: true,
    };
    const baseWall = {
      id: 'wall-row',
      wallUuid: 'wall-uuid',
      gymUuid: 'gym-uuid',
      name: null,
      productName: 'Kilter Board Original',
      productLayoutUuid: '27',
      isAdjustable: true,
      minAngle: null,
      maxAngle: null,
      angleIncrements: null,
      angle: 35,
      serialNumber: null,
      accumulatedHoldSetValue: 1,
      isListed: false,
      createdAt: null,
    };
    const reference: KilterReferencePull = {
      products: [],
      holds: [],
      difficultyGrades: [],
      productLayouts: [],
      gyms: [baseGym],
      walls: [baseWall],
    };

    expect(buildKilterLocationRecords(reference, resolver())).toEqual({
      records: [],
      skipped: [{ sourceKey: 'kilter:gym-uuid:wall-uuid', reason: 'unlisted wall' }],
    });

    expect(buildKilterLocationRecords({ ...reference, gyms: [{ ...baseGym, isListed: false }] }, resolver())).toEqual({
      records: [],
      skipped: [{ sourceKey: 'kilter:gym-uuid:wall-uuid', reason: 'unlisted gym' }],
    });
  });

  it('dedupes repeated skip entries for the same wall (defense-in-depth)', () => {
    const gym = {
      id: 'gym-row',
      gymUuid: 'gym-uuid',
      name: 'Board House',
      address: null,
      city: null,
      country: null,
      countryCode: null,
      postalCode: null,
      latitude: 1,
      longitude: 2,
      instagramUsername: null,
      gymLogo: null,
      bannerLogo: null,
      isListed: true,
    };
    const wall = {
      id: 'wall-row',
      wallUuid: 'wall-uuid',
      gymUuid: 'gym-uuid',
      name: null,
      productName: 'Unknown Product',
      productLayoutUuid: '99',
      isAdjustable: true,
      minAngle: null,
      maxAngle: null,
      angleIncrements: null,
      angle: 35,
      serialNumber: null,
      accumulatedHoldSetValue: 1,
      isListed: true,
      createdAt: null,
    };
    // Same wall surfaced twice (a dup that slipped past the reference pull).
    const reference: KilterReferencePull = {
      products: [],
      holds: [],
      difficultyGrades: [],
      productLayouts: [],
      gyms: [gym],
      walls: [wall, { ...wall }],
    };

    const { records, skipped } = buildKilterLocationRecords(reference, resolver());
    expect(records).toEqual([]);
    expect(skipped).toEqual([
      { sourceKey: 'kilter:gym-uuid:wall-uuid', reason: 'missing or inconsistent listed product layout' },
    ]);
  });
});
