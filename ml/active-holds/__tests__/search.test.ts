import { describe, expect, it } from 'vite-plus/test';
import { parseHoldsFilter } from '../../../packages/shared/climb-filters/src/hold-filter-options';
import { holdsFilter, parseCatalogue, search } from '../search';

const example = { uuid: 'one', name: 'Traverse', frames: 'p1r42p23r43p198r44' };

describe('single-layout MoonBoard search', () => {
  it('round trips through the mobile hold picker without assuming a role', () => {
    const filter = holdsFilter([198, 1, 198]);
    expect(filter).toEqual({ 1: { ANY: 'include' }, 198: { ANY: 'include' } });
    expect(parseHoldsFilter(JSON.stringify(filter))).toEqual(filter);
    expect(holdsFilter([])).toEqual({});
    expect(search([example], [])).toEqual([]);
  });

  it('counts distinct positions, ignores order and roles, and keeps ties ahead of supersets', () => {
    const catalogue = parseCatalogue(
      JSON.stringify([
        { ...example, uuid: 'extra', frames: 'p1r42p23r43p197r43p198r44' },
        { ...example, uuid: 'repeated', frames: 'p23r42p1r43p1r42p198r44' },
        { ...example, uuid: 'prefix', frames: 'p11r42p23r43p198r44' },
        { ...example, uuid: 'suffix', frames: 'p1r42p123r43p198r44' },
        example,
      ]),
    );
    expect(search(catalogue, [198, 23, 1, 23])).toEqual([
      { uuid: 'one', name: 'Traverse', holds: 3, exact: true, missing: [] },
      { uuid: 'repeated', name: 'Traverse', holds: 3, exact: true, missing: [] },
      { uuid: 'extra', name: 'Traverse', holds: 4, exact: false, missing: [197] },
    ]);
  });

  it('picks up a new climb without reclassifying the image', () => {
    const catalogue = [example];
    const picks = [50, 187];
    expect(search(catalogue, picks)).toEqual([]);
    catalogue.push({ uuid: 'new', name: 'New project', frames: 'p50r42p187r44' });
    expect(search(catalogue, picks)).toEqual([
      { uuid: 'new', name: 'New project', holds: 2, exact: true, missing: [] },
    ]);
  });

  it.each([0, 199, 2.5, NaN, Infinity])('rejects invalid placement %s without broadening the search', (id) => {
    expect(() => search([example], [1, id])).toThrow();
    expect(() => holdsFilter([id])).toThrow();
  });
});

describe('catalogue import', () => {
  it('keeps just the fields used for matching and display', () => {
    expect(parseCatalogue(JSON.stringify([{ ...example, grade: '6A' }]))).toEqual([example]);
  });

  it.each(['', '{}', '[]', '[null]', JSON.stringify([example, example])])('rejects invalid catalogue %s', (text) => {
    expect(() => parseCatalogue(text)).toThrow();
  });

  it.each([
    { uuid: ' ' },
    { name: 2 },
    { frames: null },
    { frames: '' },
    { frames: 'p1r42p198r44,' },
    { frames: 'p1r42,p198r44' },
    { frames: 'p0r42' },
    { frames: 'p199r42' },
    { frames: 'p01r42' },
    { frames: 'p1r420' },
    { frames: 'p1r99' },
  ])('identifies the malformed row for %j', (patch) => {
    const bad = { ...example, uuid: 'two', ...patch };
    expect(() => parseCatalogue(JSON.stringify([example, bad]))).toThrow('climb 2');
  });
});

it('rejects a standard-only placement when the Mini is selected', () => {
  expect(() => parseCatalogue(JSON.stringify([example]), 12)).toThrow('board size');
  expect(parseCatalogue(JSON.stringify([{ ...example, frames: 'p50r42p132r44' }]), 12)).toHaveLength(1);
});
