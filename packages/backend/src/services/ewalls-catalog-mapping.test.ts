import { describe, expect, it } from 'vite-plus/test';
import type { EwallsBootstrap, EwallsDelta, EwallsRecord } from '@boardsesh/quantum-sync';
import {
  getQuantumBundledGeometry,
  getQuantumSourceDiodeBindings,
  QUANTUM_HARDWARE_FINGERPRINT,
  type QuantumSourceDiodeBinding,
} from '@boardsesh/board-constants/quantum';
import { BOULDER_GRADES } from '@boardsesh/board-constants/boulder-grade-mapping';
import {
  mapQuantumGrade,
  prepareEwallsCatalog,
  normalizeEwallsRouteId,
  quantumCanonicalClimbUuid,
} from './ewalls-catalog-mapping';

const NOW = new Date('2026-11-19T18:00:00.000Z');
const ROUTE_ID = '11111111-1111-4111-8111-111111111111';
const SHARED = getQuantumSourceDiodeBindings(9101, 9203)!.slice(0, 3);
const EMPTY_CHANGES = { upsert: [], deleted: [] } as const;
const ACCOUNT = { ascents: EMPTY_CHANGES, favorites: EMPTY_CHANGES, projects: EMPTY_CHANGES };

function diode(binding: QuantumSourceDiodeBinding): EwallsRecord {
  return {
    id: binding.diodeUuid,
    autocadId: binding.autocadId,
    idLedNode: binding.idLedNode,
    type: binding.type,
    x: binding.x,
    y: binding.y,
    z: binding.z,
  };
}

function route(overrides: EwallsRecord = {}): EwallsRecord & { id: string } {
  return {
    id: ROUTE_ID,
    name: 'Synthetic eWalls climb',
    type: 'big',
    minVariant: 'small',
    angle: 35,
    grade: '[19]',
    disabled: false,
    lights: SHARED.map((binding, index) => ({ diode: { id: binding.diodeUuid }, step: index + 1 })),
    ...overrides,
  };
}

function bootstrap(
  sourceRoute = route(),
  diodes: readonly EwallsRecord[] | null = SHARED.map(diode),
  forcedType = 'big',
): EwallsBootstrap {
  return {
    kind: 'bootstrap',
    baseCheckpoint: null,
    scope: { board: '', forcedType },
    checkpoint: 'opaque-server-checkpoint',
    routes: { upsert: [sourceRoute], deleted: [] },
    diodes,
    account: ACCOUNT,
  };
}

describe('direct eWalls catalog normalization', () => {
  it('binds real bundled diode identities, retains the wire UUID, and maps the documented grade and light roles', () => {
    const sourceRoute = route({
      angle: '35',
      rating: '4.5',
      ascents: '12',
      plays: '20',
      createdAt: '2026-11-18T10:00:00+02:00',
      tags: ['technical', 'sloper'],
      tips: 'Synthetic beta',
      standard: true,
      edge: 0,
      routeSetter: { id: 'external-setter', firstName: 'Synthetic', lastName: 'Setter' },
      lights: [
        { diode: { id: SHARED[0]!.diodeUuid }, step: 1 },
        { diodeId: SHARED[1]!.diodeUuid, step: 2 },
        { id: SHARED[2]!.diodeUuid, step: 3 },
      ],
    });
    const prepared = prepareEwallsCatalog(bootstrap(sourceRoute), undefined, NOW);
    const climbUuid = quantumCanonicalClimbUuid(9101, ROUTE_ID);
    expect(prepared.upstreamRouteIds).toEqual([ROUTE_ID]);
    expect(prepared.catalog.climbs).toHaveLength(1);
    expect(prepared.catalog.climbs[0]).toMatchObject({
      uuid: climbUuid,
      controllerRouteUuid: ROUTE_ID,
      layoutId: 9101,
      compatibleSizeIds: [9201, 9202, 9203],
      angle: 35,
      setterId: null,
      userId: null,
      setterUsername: 'Synthetic Setter',
      createdAt: '2026-11-18T08:00:00.000Z',
      publishedAt: null,
      isListed: true,
      frames: SHARED.map((binding, index) => `p${binding.placementId}r${index + 12}`).join(''),
      characteristics: ['quantum_standard'],
    });
    expect(prepared.catalog.holds.map((hold) => hold.holdState)).toEqual(['STARTING', 'HAND', 'FINISH']);
    expect(prepared.catalog.aliases).toEqual([
      { aliasUuid: climbUuid, canonicalUuid: climbUuid },
      { aliasUuid: ROUTE_ID, canonicalUuid: climbUuid },
    ]);
    expect(prepared.catalog.stats[0]).toMatchObject({
      displayDifficulty: 21,
      difficultyAverage: 21,
      upstreamAscensionistCount: null,
      ascensionistCount: null,
      upstreamQualityAverage: null,
      qualityAverage: null,
      upstreamSyncedAt: NOW.toISOString(),
    });
    expect(
      BOULDER_GRADES.find((grade) => grade.difficulty_id === prepared.catalog.stats[0]!.displayDifficulty)
        ?.difficulty_name,
    ).toBe('6c+/V5');
    expect(prepared.catalog.climbs[0]!.sourceMetadata).toMatchObject({
      provider: 'ewalls',
      grade: '[19]',
      tags: ['technical', 'sloper'],
      plays: 20,
      ascents: 12,
      rating: 4.5,
      angle: '35',
    });
    expect(prepared.catalog.hardwareFingerprint).toBe(QUANTUM_HARDWARE_FINGERPRINT);
    expect(prepared.catalog.layouts.map((layout) => layout.id)).toEqual([9101, 9104]);
    expect(prepared.catalog.products.map((product) => product.id)).toEqual([91, 94]);
    expect(prepared.catalog.productSizes.map((size) => size.id)).toEqual([9201, 9202, 9203, 9204]);
    expect([...new Set(prepared.catalog.leds.map((led) => led.productSizeId))]).toEqual([9201, 9202, 9203, 9204]);
    expect([...new Set(prepared.catalog.holes.map((hole) => hole.productId))]).toEqual([91, 94]);
  });

  it('maps every source rule, bounds the route over all its holds, and keys LEDs per size', () => {
    const prepared = prepareEwallsCatalog(
      bootstrap(route({ standard: true, campusing: 1, edge: true, kickplate: 1, matching: true })),
      [],
      NOW,
    );
    const climb = prepared.catalog.climbs[0]!;
    expect(climb.characteristics).toEqual([
      'quantum_standard',
      'quantum_campusing',
      'quantum_edge',
      'quantum_kickplate',
      'quantum_matching',
    ]);
    const sharedPlacementIds = new Set(SHARED.map((binding) => binding.placementId));
    const positions = getQuantumBundledGeometry(9101, 9201)!.placements.filter((placement) =>
      sharedPlacementIds.has(placement.placementId),
    );
    expect(positions).toHaveLength(SHARED.length);
    expect(climb).toMatchObject({
      edgeLeft: Math.min(...positions.map((position) => position.x)),
      edgeRight: Math.max(...positions.map((position) => position.x)),
      edgeBottom: Math.min(...positions.map((position) => position.y)),
      edgeTop: Math.max(...positions.map((position) => position.y)),
    });
    // One physical hole on the shared layout gets its own LED row on every size.
    const sharedHole = SHARED[0]!;
    const sharedHoleLeds = prepared.catalog.leds.filter((led) => led.holeId === sharedHole.placementId);
    expect(sharedHoleLeds.map((led) => led.productSizeId)).toEqual([9201, 9202, 9203]);
    expect(sharedHoleLeds.every((led) => led.position === sharedHole.autocadId)).toBe(true);
    expect(new Set(prepared.catalog.leds.map((led) => led.id)).size).toBe(prepared.catalog.leds.length);
    expect(prepared.catalog.grades).toHaveLength(24);
    expect(prepared.catalog.grades[0]).toMatchObject({ difficulty: 10, boulderName: '4a/V0', isListed: true });
  });

  it('keeps one canonical climb identity across acquisition scopes and route fits in a physical family', () => {
    const standardTypes = ['big', 'medium', 'small'] as const;
    const identities = standardTypes.flatMap((forcedType) =>
      standardTypes.map(
        (minVariant) =>
          prepareEwallsCatalog(bootstrap(route({ minVariant }), SHARED.map(diode), forcedType), [], NOW).catalog
            .climbs[0]!.uuid,
      ),
    );
    expect(new Set(identities)).toEqual(new Set([quantumCanonicalClimbUuid(9101, ROUTE_ID)]));
  });

  it.each([
    ['[6]', 10],
    ['[7]', 10],
    ['[7,8]', 11],
    ['[8]', 11],
    ['[9]', 12],
    ['[9,10]', 13],
    ['[10]', 13],
    ['[11]', 14],
    ['[11,12]', 15],
    ['[12]', 15],
    ['[12,13]', 15],
    ['[13]', 15],
    ['[14]', 16],
    ['[15]', 17],
    ['[15,16]', 18],
    ['[19,20]', 22],
    ['[20,21]', 23],
    ['[21,22]', 24],
    ['[22,23]', 25],
    ['[31]', 33],
    ['[32]', 33],
    ['not-json', null],
    ['[5]', null],
    ['[14,15]', null],
    ['[1,2,3]', null],
  ] as const)('maps source grade %s to %s', (sourceGrade, expected) => {
    expect(mapQuantumGrade(sourceGrade)).toBe(expected);
  });

  it.each([
    ['big', [9201]],
    ['medium', [9201, 9202]],
    ['small', [9201, 9202, 9203]],
  ] as const)('honors route fit %s even when all holds also exist on smaller sizes', (minVariant, expectedSizes) => {
    const sourceRoute = route({ minVariant });
    // Acquisition scope is not a claim that the route fits that physical size.
    const prepared = prepareEwallsCatalog(bootstrap(sourceRoute, SHARED.map(diode), 'small'), [], NOW);
    expect(prepared.catalog.climbs[0]!.compatibleSizeIds).toEqual(expectedSizes);
  });

  it('intersects native fit with exact diode membership instead of assuming every smaller route fits', () => {
    const xl = getQuantumSourceDiodeBindings(9101, 9201)!;
    const largeIds = new Set(getQuantumSourceDiodeBindings(9101, 9202)!.map((binding) => binding.diodeUuid));
    const xlOnly = xl.find((binding) => !largeIds.has(binding.diodeUuid))!;
    const prepared = prepareEwallsCatalog(
      bootstrap(
        route({
          minVariant: 'small',
          lights: [{ diodeId: xlOnly.diodeUuid, step: 2 }],
        }),
        [diode(xlOnly)],
        'small',
      ),
      [],
      NOW,
    );
    expect(prepared.catalog.climbs[0]!.compatibleSizeIds).toEqual([9201]);
    const position = getQuantumBundledGeometry(9101, 9201)!.placements.find(
      (hold) => hold.placementId === xlOnly.placementId,
    )!;
    expect(prepared.catalog.climbs[0]).toMatchObject({
      edgeLeft: position.x,
      edgeRight: position.x,
      edgeTop: position.y,
      edgeBottom: position.y,
    });
  });

  it('keeps S Fitness in its own family and product', () => {
    const type = 'xsmall';
    const { layoutId, sizeId } = { layoutId: 9104, sizeId: 9204 };
    const binding = getQuantumSourceDiodeBindings(layoutId, sizeId)![0]!;
    const prepared = prepareEwallsCatalog(
      bootstrap(
        route({
          type,
          minVariant: type,
          lights: [{ diode: { id: binding.diodeUuid }, step: 2 }],
        }),
        [diode(binding)],
        type,
      ),
      [],
      NOW,
    );
    expect(prepared.catalog.climbs[0]).toMatchObject({
      uuid: quantumCanonicalClimbUuid(layoutId, ROUTE_ID),
      layoutId,
      compatibleSizeIds: [sizeId],
    });
    expect(() => prepareEwallsCatalog(bootstrap(route({ type, minVariant: type })), [], NOW)).toThrow(
      /another physical family/,
    );
  });

  it('rejects the deferred Belay scope and published route fit before geometry', () => {
    expect(() => prepareEwallsCatalog(bootstrap(route(), null, 'belay'), [], NOW)).toThrow(/Unsupported/);
    expect(() => prepareEwallsCatalog(bootstrap(route({ minVariant: 'belay' })), [], NOW)).toThrow(/Unsupported/);
  });

  it('requires a verified upstream UUID/address pair and ignores misleading ledId or placementId fields', () => {
    const known = SHARED[0]!;
    const input = bootstrap(route({ lights: [{ diodeId: known.diodeUuid, step: 2 }] }), [
      { ...diode(known), autocadId: known.autocadId + 1, ledId: known.autocadId, placementId: known.placementId },
    ]);
    expect(() => prepareEwallsCatalog(input, [], NOW)).toThrow(/wire address remap/);
    expect(() =>
      prepareEwallsCatalog(
        { ...input, diodes: [{ ...diode(known), id: 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa' }] },
        [],
        NOW,
      ),
    ).toThrow(/UUID does not belong/);
    expect(() =>
      prepareEwallsCatalog(
        { ...input, diodes: [diode(known), { ...diode(known), id: known.diodeUuid.toUpperCase() }] },
        [],
        NOW,
      ),
    ).toThrow(/duplicate diode UUID/);
  });

  it.each([
    { x: 'not-a-number' },
    { x: SHARED[0]!.x + 0.01 },
    { y: SHARED[0]!.y + 0.01 },
    { idLedNode: 'changed' },
    { type: 'other' },
  ])('rejects supplied physical fields that contradict the fixed source map: %o', (changed) => {
    expect(() => prepareEwallsCatalog(bootstrap(route(), [{ ...diode(SHARED[0]!), ...changed }]), [], NOW)).toThrow(
      /diode .* changed/,
    );
  });

  it.each([undefined, null, '1', 0, -1, 4, 2.5])(
    'rejects unknown or missing step %s instead of guessing a hand hold',
    (step) => {
      expect(() =>
        prepareEwallsCatalog(bootstrap(route({ lights: [{ diodeId: SHARED[0]!.diodeUuid, step }] })), [], NOW),
      ).toThrow(/light step/);
    },
  );

  it('withholds an enabled route with no holds while keeping other routes eligible', () => {
    const emptyRouteId = '22222222-2222-4222-8222-222222222222';
    const initial = bootstrap();
    const prepared = prepareEwallsCatalog(
      {
        ...initial,
        routes: {
          ...initial.routes,
          upsert: [
            route({
              id: emptyRouteId,
              name: 'EMPTY_ROUTE_SOURCE_TITLE',
              lights: [],
              updatedAt: '2026-11-18T10:00:00+02:00',
            }),
            ...initial.routes.upsert,
          ],
        },
      },
      [],
      NOW,
    );
    expect(prepared.withdrawals).toEqual([{ routeId: emptyRouteId, updatedAt: '2026-11-18T08:00:00.000Z' }]);
    expect(prepared.upstreamRouteIds).toEqual([ROUTE_ID]);
    expect(prepared.catalog).toEqual(prepareEwallsCatalog(initial, [], NOW).catalog);
  });

  it('validates an enabled route’s physical family before withholding an empty light array', () => {
    const input = bootstrap(route({ type: 'xsmall', minVariant: 'xsmall', lights: [] }));
    expect(() => prepareEwallsCatalog(input, [], NOW)).toThrow(/another physical family/);
  });

  it('maps repeated diode associations with the same normalized UUID and role to one hold', () => {
    const uniqueLights = SHARED.map((binding, index) => ({ diodeId: binding.diodeUuid, step: index + 1 }));
    const duplicateLights = uniqueLights.map(({ diodeId, step }) => ({
      diode: { id: diodeId.replaceAll('-', '').toUpperCase() },
      step,
    }));
    const unique = prepareEwallsCatalog(bootstrap(route({ lights: uniqueLights })), [], NOW);
    const repeated = prepareEwallsCatalog(bootstrap(route({ lights: [...uniqueLights, ...duplicateLights] })), [], NOW);
    expect(repeated.catalog.holds).toHaveLength(uniqueLights.length);
    expect(repeated).toEqual(unique);
  });

  it('rejects missing, malformed, or unverified route lights without truncating the climb', () => {
    for (const lights of [
      undefined,
      null,
      {},
      '[]',
      [{ step: 1 }],
      [{ diodeId: 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa', step: 1 }],
    ]) {
      expect(() => prepareEwallsCatalog(bootstrap(route({ lights })), [], NOW)).toThrow(/light/);
    }
    expect(() => prepareEwallsCatalog(bootstrap(route(), null), [], NOW)).toThrow(/no verified source binding/);
  });

  it.each([
    { step: 3, error: /conflicting roles/ },
    { step: 99, error: /unknown or missing light step/ },
  ])('rejects an ambiguous or invalid repeated diode role $step', ({ step, error }) => {
    const diodeId = SHARED[0]!.diodeUuid;
    const lights = [
      { diodeId, step: 1 },
      { diodeId: diodeId.replaceAll('-', '').toUpperCase(), step },
    ];
    expect(() => prepareEwallsCatalog(bootstrap(route({ lights })), [], NOW)).toThrow(error);
  });

  it('keeps every imported diode while the independent authoring/activation cap stays 92', () => {
    const bindings = getQuantumSourceDiodeBindings(9101, 9201)!.slice(0, 128);
    const prepared = prepareEwallsCatalog(
      bootstrap(
        route({
          minVariant: 'big',
          lights: bindings.map((binding) => ({ diodeId: binding.diodeUuid, step: 2 })),
        }),
        bindings.map(diode),
      ),
      [],
      NOW,
    );
    expect(prepared.catalog.holds).toHaveLength(128);
    expect(prepared.catalog.climbs[0]!.frames.match(/p\d+r\d+/g)).toHaveLength(128);
    expect(prepared.catalog.products[0]!.maxCountInFrame).toBe(92);
  });

  it('uses prior verified diode records on a delta, and never merges an incomplete replacement silently', () => {
    const initial = bootstrap();
    const delta: EwallsDelta = {
      ...initial,
      kind: 'delta',
      baseCheckpoint: initial.checkpoint,
      checkpoint: 'next',
      diodes: null,
    };
    const prior = SHARED.map(diode);
    expect(prepareEwallsCatalog(delta, prior, NOW).catalog.climbs[0]!.frames).toBe(
      prepareEwallsCatalog(initial, [], NOW).catalog.climbs[0]!.frames,
    );
    expect(prepareEwallsCatalog({ ...delta, diodes: [] }, prior, NOW).diodes).toEqual(
      SHARED.map((binding) => ({ id: binding.diodeUuid, autocadId: binding.autocadId })),
    );
    expect(() => prepareEwallsCatalog({ ...delta, diodes: prior.slice(0, 1) }, prior, NOW)).toThrow(
      /no verified source binding/,
    );
  });

  it('preserves unknown representations without inventing dates, zero counts, ratings, or angles', () => {
    const sourceRoute = route({
      angle: 'unknown',
      grade: '[999]',
      rating: 'NaN',
      ascents: '',
      createdAt: 1700000000,
      updatedAt: 'uninterpreted',
      publishedAt: '2026-11-18T10:00:00',
    });
    const prepared = prepareEwallsCatalog(bootstrap(sourceRoute), [], NOW);
    expect(prepared.catalog.stats).toEqual([]);
    expect(prepared.catalog.climbs[0]).toMatchObject({
      angle: null,
      createdAt: null,
      publishedAt: null,
      sourceMetadata: { grade: '[999]' },
    });
    const withAngle = prepareEwallsCatalog(bootstrap({ ...sourceRoute, angle: -10 }), [], NOW);
    expect(withAngle.catalog.stats[0]).toMatchObject({
      angle: -10,
      displayDifficulty: null,
      difficultyAverage: null,
      ascensionistCount: null,
      upstreamAscensionistCount: null,
      qualityAverage: null,
      upstreamQualityAverage: null,
    });
    expect(JSON.stringify(withAngle.catalog)).not.toContain('NaN');
  });

  it('keeps explicit zero only in the source metadata for unconfirmed aggregate semantics', () => {
    const prepared = prepareEwallsCatalog(bootstrap(route({ angle: 0, rating: 0, ascents: 0 })), [], NOW);
    expect(prepared.catalog.stats[0]).toMatchObject({ angle: 0, ascensionistCount: null, qualityAverage: null });
    expect(prepared.catalog.climbs[0]!.sourceMetadata).toMatchObject({ angle: 0, rating: 0, ascents: 0 });
    for (const invalid of [NaN, Infinity, true, '', ' ', '0x10', -1, 2.5, 2_147_483_648]) {
      const result = prepareEwallsCatalog(bootstrap(route({ ascents: invalid, rating: invalid })), [], NOW);
      expect(result.catalog.stats[0]!.ascensionistCount).toBeNull();
      if (invalid !== 2.5) {
        expect(result.catalog.stats[0]!.qualityAverage).toBeNull();
      }
    }
    expect(prepareEwallsCatalog(bootstrap(route({ angle: 91 })), [], NOW).catalog.climbs[0]!.angle).toBeNull();
  });

  it.each([-1, '-1'] as const)('retires the unknown angle sentinel %s', (sourceAngle) => {
    const prepared = prepareEwallsCatalog(bootstrap(route({ angle: sourceAngle })), [], NOW);
    expect(prepared.catalog.climbs[0]).toMatchObject({ angle: null, sourceMetadata: { angle: sourceAngle } });
    expect(prepared.catalog.stats).toEqual([]);
  });

  it('keeps account enrichment and personal collection records out of the public catalog', () => {
    const input = bootstrap(
      route({
        ascents: [{ userId: 'PRIVATE_ACCOUNT_MARKER' }],
        rating: { user: 'PRIVATE_ACCOUNT_MARKER' },
        angle: { user: 'PRIVATE_ACCOUNT_MARKER' },
        tags: ['technical', { user: 'PRIVATE_ACCOUNT_MARKER' }],
        grade: '[{"user":"PRIVATE_ACCOUNT_MARKER"}]',
        logged: true,
        userAscents: 'PRIVATE_ACCOUNT_MARKER',
        isFavourite: true,
        isProject: true,
        activatedBy: { email: 'PRIVATE_ACCOUNT_MARKER' },
        user: { id: 'PRIVATE_ACCOUNT_MARKER' },
      }),
      SHARED.map((binding) => ({ ...diode(binding), owner: { name: 'PRIVATE_ACCOUNT_MARKER' } })),
    );
    const account = {
      ascents: { upsert: [{ id: 'PRIVATE_ACCOUNT_MARKER' }], deleted: [] },
      favorites: { upsert: [{ routeId: 'PRIVATE_ACCOUNT_MARKER' }], deleted: [] },
      projects: { upsert: [{ routeId: 'PRIVATE_ACCOUNT_MARKER' }], deleted: [] },
    };
    const prepared = prepareEwallsCatalog({ ...input, account }, [], NOW);
    expect(JSON.stringify(prepared)).not.toContain('PRIVATE_ACCOUNT_MARKER');
    expect(prepared.catalog.climbs[0]!.sourceMetadata).not.toHaveProperty('logged');
    expect(prepared.catalog.climbs[0]!.sourceMetadata.ascents).toBeUndefined();
    expect(prepared.catalog.climbs[0]!.sourceMetadata.rating).toBeUndefined();
    expect(prepared.catalog.climbs[0]!.sourceMetadata.grade).toBeUndefined();
    expect(prepared.catalog.climbs[0]!.sourceMetadata.tags).toEqual(['technical']);
    expect(prepared.catalog.climbs[0]!.userId).toBeNull();
  });

  it.each([true, 1, undefined, null, 'false', { profile: 'PRIVATE_ACCOUNT_MARKER' }])(
    'classifies a nonpublic visibility %j before touching malformed geometry',
    (disabled) => {
      const prepared = prepareEwallsCatalog(
        bootstrap(
          route({
            disabled,
            type: 'invalid',
            lights: [{ profile: 'PRIVATE_ACCOUNT_MARKER' }],
          }),
          null,
        ),
        [],
        NOW,
      );
      expect(prepared.catalog).toMatchObject({ climbs: [], aliases: [], holds: [], stats: [] });
      expect(prepared.upstreamRouteIds).toEqual([]);
      expect(prepared.withdrawals).toEqual([{ routeId: ROUTE_ID, updatedAt: null }]);
      expect(JSON.stringify(prepared)).not.toContain('PRIVATE_ACCOUNT_MARKER');
    },
  );

  it('normalizes binary UUID representation without requiring a particular RFC UUID version', () => {
    const raw = 'ABCDEF0123456789ABCDEF0123456789';
    expect(normalizeEwallsRouteId(raw)).toBe('abcdef01-2345-6789-abcd-ef0123456789');
    const prepared = prepareEwallsCatalog(bootstrap(route({ id: raw })), [], NOW);
    expect(prepared.catalog.climbs[0]!.controllerRouteUuid).toBe(normalizeEwallsRouteId(raw));
    expect(prepared.catalog.climbs[0]!.sourceMetadata.id).toBe(normalizeEwallsRouteId(raw));
    expect(() =>
      prepareEwallsCatalog(
        {
          ...bootstrap(),
          routes: { upsert: [route({ id: raw }), route({ id: normalizeEwallsRouteId(raw) })], deleted: [] },
        },
        [],
        NOW,
      ),
    ).toThrow(/duplicate route UUID/);
    for (const invalid of ['not-a-uuid', raw + '00', 'abcdef01---23456789abcdef0123456789']) {
      expect(() => normalizeEwallsRouteId(invalid)).toThrow(/binary route\/diode UUID/);
    }
  });

  it.each([false, true])(
    'rejects a source UUID colliding with another climb’s canonical alias, reverse order=%s',
    (reverse) => {
      const firstRoute = route();
      const collidingRoute = route({ id: quantumCanonicalClimbUuid(9101, ROUTE_ID) });
      const upsert = reverse ? [collidingRoute, firstRoute] : [firstRoute, collidingRoute];
      expect(() => prepareEwallsCatalog({ ...bootstrap(), routes: { upsert, deleted: [] } }, [], NOW)).toThrow(
        /alias names multiple canonical climbs/,
      );
    },
  );
});
