import { describe, expect, it } from 'vite-plus/test';
import { manifest, type MapSpec } from '../manifest';
import { holdsFilter, mapScope, parseCatalogue, search } from '../search';

const map: MapSpec = {
  geometry: {
    boardWidth: 250,
    boardHeight: 300,
    holdTargets: [
      { id: 0, cx: 10, cy: 15 },
      { id: 1042, cx: 240, cy: 20 },
      { id: 711, cx: 205, cy: 284 },
      { id: 72, cx: 22, cy: 254 },
      { id: 42, cx: 88, cy: 125 },
    ],
  },
  references: [0, 1042, 711, 72],
  lighting: 'point',
  roles: [1, 2, 3, 4],
};
const example = {
  image: 'demo.jpg',
  anchors: [
    [30, 32],
    [450, 35],
    [370, 610],
    [38, 520],
  ],
};
const common = { layout: 'My board', catalogue: 'climbs.json', examples: [example] };
const scope = mapScope(map);
const route = { uuid: 'one', name: 'Traverse', frames: 'p0r1p1042r2p72r3' };

describe('mapped demos', () => {
  it.each(['glow', 'point', 'diffuse'])('embeds the four calibration holds for %s lighting', (lighting) => {
    const manifestData = { ...common, map: { ...map, lighting } };
    expect(manifest.parse(manifestData)).toEqual(manifestData);
  });
  it('preserves a MoonBoard manifest', () => {
    const fields = { ...common, rows: 12, examples: [{ ...example, top: 12, bottom: 1 }] };
    expect(manifest.parse(fields)).toEqual(fields);
    expect(manifest.safeParse({ ...fields, map }).success).toBe(false);
  });
  it.each(['inset', 'below'])('keeps %s LED guidance on point-light maps', (ledPosition) => {
    const mapped = { ...common, map: { ...map, ledPosition } };
    expect(manifest.parse(mapped)).toEqual(mapped);
  });
  it.each([
    { references: [0, 1042, 711, 72, 42] },
    { references: [0, 1042, 711, 711] },
    { references: [0, 1042, 29, 72] },
    { references: [0, 1042, 72, 711] },
    { geometry: { ...map.geometry, holdTargets: [...map.geometry.holdTargets, map.geometry.holdTargets[0]] } },
    { roles: [] },
    { lighting: 'unknown' },
    { lighting: 'glow', ledPosition: 'below' },
    { ledPosition: 'above' },
  ])('rejects a broken map %o before packing', (patch) => {
    expect(manifest.safeParse({ ...common, map: { ...map, ...patch } }).success).toBe(false);
  });
});

describe('mapped catalogue search', () => {
  it('uses the layout IDs including zero and ignores role differences when ranking', () => {
    const catalogue = parseCatalogue(
      JSON.stringify([
        { ...route, uuid: 'extra', frames: route.frames + 'p711r4' },
        { ...route, uuid: 'other', frames: 'p0r1p42r2p72r3' },
        route,
      ]),
      scope,
    );
    expect(holdsFilter([0, 1042, 72], scope)).toEqual({
      0: { ANY: 'include' },
      1042: { ANY: 'include' },
      72: { ANY: 'include' },
    });
    expect(search(catalogue, [1042, 0, 72], scope)).toMatchObject([
      { uuid: 'one', exact: true, missing: [] },
      { uuid: 'extra', exact: false, missing: [711] },
    ]);
    expect(search(catalogue, [42], scope).map((match) => match.uuid)).toEqual(['other']);
  });
  it.each(['p0r1p33r2', 'p0r12', 'p0r001', 'p000r1', 'p0r1,p72r3', 'p0r1extra'])(
    'rejects a malformed frame or uninstalled hold %s',
    (frames) => {
      expect(() => parseCatalogue(JSON.stringify([{ ...route, frames }]), scope)).toThrow('climb 1');
      expect(search([{ ...route, frames }], [0], scope)).toEqual([]);
    },
  );
  it('checks corrections against the same placement map', () => {
    expect(() => search([route], [0, 3], scope)).toThrow();
  });
});
