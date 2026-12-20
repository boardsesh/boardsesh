import { createHash } from 'node:crypto';
import { describe, it, expect, vi } from 'vite-plus/test';
import { getSetsForLayoutAndSize } from '@boardsesh/board-constants';
import {
  CNC_CATALOG,
  CNC_CATALOG_CONTENT_HASH,
  CNC_CATALOG_VERSION,
  findCatalogEntry,
  describeBoard,
  parseSetIds,
  RETIRED_OPTION_KEYS,
  validateCatalogOptions,
  validateSetIds,
} from '../catalog';

// The catalogue is the gate between a URL tuple and a purchasable pack, so
// these tests care about two things: that nothing outside it can be bought, and
// that an order's stored options are always the complete, catalogue-owned set
// rather than whatever the client happened to send.

const KILTER_HOMEWALL_10X12 = { boardName: 'kilter', layoutId: 8, sizeId: 25 };

function entryFor(sizeId: number) {
  const entry = findCatalogEntry({ boardName: 'kilter', layoutId: 8, sizeId });
  if (!entry) {
    throw new Error(`no catalogue entry for size ${sizeId}`);
  }
  return entry;
}

describe('CNC catalogue', () => {
  it('sells the four canonical Homewall sizes and four Original sizes', () => {
    expect(CNC_CATALOG.filter((entry) => entry.layoutId === 8).map((entry) => entry.sizeId)).toEqual([17, 21, 23, 25]);
    expect(CNC_CATALOG.filter((entry) => entry.layoutId === 1).map((entry) => [entry.sizeId, entry.label])).toEqual([
      [14, '7x10'],
      [8, '8x12'],
      [10, '12x12'],
      [28, '16x12'],
    ]);
    expect(CNC_CATALOG.filter((entry) => entry.boardName === 'kilter')).toHaveLength(8);
  });

  it('has a version string orders can be pinned to', () => {
    expect(CNC_CATALOG_VERSION).toBe('2026-11-26.1');
  });

  it('takes its default set ids from board-constants rather than a second hardcoded list', () => {
    for (const entry of CNC_CATALOG) {
      const expected = getSetsForLayoutAndSize(entry.boardName, entry.layoutId, entry.sizeId)
        .map((set) => set.id)
        .join(',');
      expect(entry.setIds).toBe(expected);
    }
    expect(entryFor(17).setIds).toBe('26,27');
    expect(entryFor(25).setIds).toBe('26,27,28,29');
  });

  it('marks a kicker optional only on the 12 ft walls that have one', () => {
    expect(entryFor(17).kickerOptional).toBe(false);
    expect(entryFor(21).kickerOptional).toBe(false);
    expect(entryFor(23).kickerOptional).toBe(true);
    expect(entryFor(25).kickerOptional).toBe(true);
  });

  it('offers only a free personal licence for every supported wall', () => {
    for (const entry of CNC_CATALOG) {
      expect(entry.tiers).toEqual([
        { tier: 'personal', priceCents: 0, currency: 'AUD', stripePriceEnv: 'STRIPE_PRICE_CNC_PERSONAL' },
      ]);
    }
  });
});

describe('findCatalogEntry', () => {
  it('resolves a canonical size id', () => {
    expect(findCatalogEntry(KILTER_HOMEWALL_10X12)?.label).toBe('10x12');
  });

  it.each([
    [18, '7x10'],
    [19, '7x10'],
    [22, '10x10'],
    [29, '10x10'],
    [24, '8x12'],
    [26, '10x12'],
  ])('resolves LED-kit size %i onto the %s wall', (sizeId, label) => {
    const entry = findCatalogEntry({ boardName: 'kilter', layoutId: 8, sizeId });
    expect(entry?.label).toBe(label);
    // The entry keeps its canonical id: the alias is an input, never stored.
    expect(entry?.sizeAliases).toContain(sizeId);
  });

  it('returns null for a board, layout or size that is not on sale', () => {
    expect(findCatalogEntry({ boardName: 'tension', layoutId: 8, sizeId: 25 })).toBeNull();
    expect(findCatalogEntry({ boardName: 'kilter', layoutId: 1, sizeId: 25 })).toBeNull();
    expect(findCatalogEntry({ boardName: 'kilter', layoutId: 8, sizeId: 999 })).toBeNull();
  });
});

describe('validateCatalogOptions', () => {
  const entry = entryFor(25);

  it('fills every missing option with its default', () => {
    const result = validateCatalogOptions(entry, {});
    expect(result.ok).toBe(true);
    if (!result.ok) {
      return;
    }
    expect(result.options).toEqual({
      sheetStock: '2440x1220',
      tnutHoleDiameterMm: 12.5,
      ledHoleDiameterMm: 12.5,
      kickerMatClearanceMm: 50,
      studClearanceOffsetMm: 60,
      gridPitchMm: 100,
      dxfFlavour: 'R12_circles',
      paper: 'A3',
      supportStrips: true,
      engraveHoldIds: true,
      engraveAngleTicks: true,
    });
  });

  it('offers the four paper sizes and defaults to the print-shop one', () => {
    const paper = entry.manufacturingOptions.find((option) => option.key === 'paper');
    expect(paper?.values).toEqual(['A3', 'A4', 'TABLOID', 'LETTER']);
    expect(paper?.defaultValue).toBe('A3');
  });

  it('offers the seam backing strips as a boolean that is on by default', () => {
    const strips = entry.manufacturingOptions.find((option) => option.key === 'supportStrips');
    expect(strips).toEqual({ key: 'supportStrips', values: [true, false], defaultValue: true, kickerOnly: false });
  });

  it('takes the seam backing strips off when the buyer says so', () => {
    const result = validateCatalogOptions(entry, { supportStrips: false });
    expect(result.ok).toBe(true);
    if (!result.ok) {
      return;
    }
    expect(result.options.supportStrips).toBe(false);
  });

  it('keeps chosen values and still returns the complete set', () => {
    const result = validateCatalogOptions(entry, { gridPitchMm: 101.6, dxfFlavour: 'R2010_polylines' });
    expect(result.ok).toBe(true);
    if (!result.ok) {
      return;
    }
    expect(result.options.gridPitchMm).toBe(101.6);
    expect(result.options.dxfFlavour).toBe('R2010_polylines');
    expect(Object.keys(result.options)).toHaveLength(entry.manufacturingOptions.length);
  });

  it('normalises transport-flattened values onto the catalogue value', () => {
    const result = validateCatalogOptions(entry, { gridPitchMm: '101.6', engraveHoldIds: 'true' });
    expect(result.ok).toBe(true);
    if (!result.ok) {
      return;
    }
    expect(result.options.gridPitchMm).toBe(101.6);
    expect(result.options.engraveHoldIds).toBe(true);
  });

  it('tolerates a retired option key from an order stored under an older catalogue version', () => {
    // panelThicknessMm was retired 2026-09-07: the drawings are 2D and never
    // depended on it. A preview or paid order bought before the retirement
    // still carries the key in its stored options, and a regenerate must not
    // fail validation over a key that once was real.
    expect(RETIRED_OPTION_KEYS).toContain('panelThicknessMm');
    const result = validateCatalogOptions(entry, { panelThicknessMm: 21 });
    expect(result.ok).toBe(true);
    if (!result.ok) {
      return;
    }
    expect(result.options).not.toHaveProperty('panelThicknessMm');
  });

  it('rejects a value outside the allowed set instead of clamping it', () => {
    const result = validateCatalogOptions(entry, { tnutHoleDiameterMm: 14 });
    expect(result.ok).toBe(false);
    if (result.ok) {
      return;
    }
    expect(result.errors).toEqual([
      {
        key: 'tnutHoleDiameterMm',
        code: 'invalid_value',
        message: '"tnutHoleDiameterMm" must be one of: 11.1, 12, 12.5, 13.',
      },
    ]);
  });

  it('rejects an unknown option rather than silently dropping it', () => {
    const result = validateCatalogOptions(entry, { wallColour: 'purple' });
    expect(result.ok).toBe(false);
    if (result.ok) {
      return;
    }
    expect(result.errors[0]).toMatchObject({ key: 'wallColour', code: 'unknown_option' });
  });

  it('collects every error in one pass', () => {
    const result = validateCatalogOptions(entry, { wallColour: 'purple', paper: 'A0', gridPitchMm: 42 });
    expect(result.ok).toBe(false);
    if (result.ok) {
      return;
    }
    expect(result.errors.map((error) => error.key).sort()).toEqual(['gridPitchMm', 'paper', 'wallColour']);
  });

  it.each([['not an object'], [42], [null], [['a']]])('rejects a non-object payload (%p)', (options) => {
    const result = validateCatalogOptions(entry, options);
    expect(result.ok).toBe(false);
    if (result.ok) {
      return;
    }
    expect(result.errors[0].code).toBe('not_an_object');
  });
});

describe('validateSetIds', () => {
  it('rejects a set id that is not part of the size (7x10 has no kicker at all)', () => {
    const result = validateSetIds(entryFor(17), [26, 27, 28]);
    expect(result.ok).toBe(false);
    if (result.ok) {
      return;
    }
    expect(result.errors).toEqual(["Set 28 is not part of this size's catalogue entry."]);
  });

  it('allows the 10x12 kicker sets to be left off since the kicker is optional there', () => {
    const result = validateSetIds(entryFor(25), [26, 27]);
    expect(result.ok).toBe(true);
    if (!result.ok) {
      return;
    }
    expect(result.setIds).toEqual([26, 27]);
  });

  it('accepts the 8x12 wall with every one of its sets, including the kicker', () => {
    const result = validateSetIds(entryFor(23), [26, 27, 28, 29]);
    expect(result.ok).toBe(true);
    if (!result.ok) {
      return;
    }
    expect(result.setIds).toEqual([26, 27, 28, 29]);
  });

  it('rejects a duplicated set id', () => {
    const result = validateSetIds(entryFor(25), [26, 26, 27]);
    expect(result.ok).toBe(false);
    if (result.ok) {
      return;
    }
    expect(result.errors).toEqual(['Set 26 was submitted more than once.']);
  });

  it('rejects a mainline set left off a wall where it is not optional', () => {
    const result = validateSetIds(entryFor(17), [26]);
    expect(result.ok).toBe(false);
    if (result.ok) {
      return;
    }
    expect(result.errors).toEqual(['Set 27 is required for this size.']);
  });

  it('sorts the result regardless of submission order', () => {
    const result = validateSetIds(entryFor(25), [27, 26]);
    expect(result.ok).toBe(true);
    if (!result.ok) {
      return;
    }
    expect(result.setIds).toEqual([26, 27]);
  });
});

describe('parseSetIds', () => {
  it('parses a comma-joined URL segment in order', () => {
    expect(parseSetIds('26,27')).toEqual([26, 27]);
    expect(parseSetIds('26,27,28,29')).toEqual([26, 27, 28, 29]);
    expect(parseSetIds('27')).toEqual([27]);
  });

  it('tolerates whitespace around the ids', () => {
    expect(parseSetIds(' 26 , 27 ')).toEqual([26, 27]);
  });

  it.each([[''], ['26,'], ['26,,27'], ['26,abc'], ['-26'], ['26.5'], ['26,26']])(
    'returns null for the malformed segment %p',
    (segment) => {
      expect(parseSetIds(segment)).toBeNull();
    },
  );
});

describe('CNC_CATALOG_VERSION', () => {
  it('is bumped whenever the catalogue content changes', () => {
    // Every order stores the version it was priced and configured under, and a
    // regenerate months later rebuilds against that version. A catalogue edit
    // shipped under an unchanged version silently rewrites history: the same
    // version string would then describe two different sets of prices, defaults
    // and allowed values, and a regenerate would hand the buyer a pack they
    // never bought. Nothing in the type system notices, so this hash does.
    const actual = createHash('sha256').update(JSON.stringify(CNC_CATALOG)).digest('hex');

    expect(
      actual,
      [
        'The CNC catalogue changed.',
        `Bump CNC_CATALOG_VERSION (currently ${CNC_CATALOG_VERSION}), then set`,
        `CNC_CATALOG_CONTENT_HASH to: ${actual}`,
      ].join(' '),
    ).toBe(CNC_CATALOG_CONTENT_HASH);
  });

  it('is a dated, sortable version string', () => {
    expect(CNC_CATALOG_VERSION).toMatch(/^\d{4}-\d{2}-\d{2}\.\d+$/);
  });
});

describe('Kilter Original catalogue', () => {
  it.each([14, 8, 10, 28])(
    'keeps both sets mandatory and publishes explicit kicker inclusion for size %i',
    (sizeId) => {
      const entry = findCatalogEntry({ boardName: 'kilter', layoutId: 1, sizeId });
      if (!entry) {
        throw new Error('Original entry missing');
      }
      expect(entry.setIds).toBe('1,20');
      expect(validateSetIds(entry, [1, 20])).toEqual({ ok: true, setIds: [1, 20] });
      expect(validateSetIds(entry, [1])).toMatchObject({ ok: false });
      expect(validateSetIds(entry, [20])).toMatchObject({ ok: false });
      expect(validateSetIds(entry, [1, 20, 28, 29])).toMatchObject({ ok: false });
      expect(validateCatalogOptions(entry, {})).toMatchObject({
        ok: true,
        options: { includeKicker: sizeId !== 14, ledHoleDiameterMm: 12.7, tnutHoleDiameterMm: 12.5 },
      });
      expect(validateCatalogOptions(entry, { includeKicker: false })).toMatchObject({ ok: true });
      expect(validateCatalogOptions(entry, { includeKicker: true })).toMatchObject({ ok: sizeId !== 14 });
      expect(entry.tiers).toEqual(entryFor(25).tiers);
    },
  );

  it('distinguishes Original and Homewall in order notifications', () => {
    expect(describeBoard({ boardName: 'kilter', layoutId: 1, sizeId: 8 })).toBe('Kilter Original 8x12');
    expect(describeBoard({ boardName: 'kilter', layoutId: 8, sizeId: 23 })).toBe('Kilter Homewall 8x12');
    expect(describeBoard({ boardName: 'kilter', layoutId: 1, sizeId: 999 })).toBe('kilter 999');
  });
});

it.each([
  ['tension', 1],
  ['kilter', 99],
] as const)('uses a generic label for a future %s layout %i catalogue entry', (boardName, layoutId) => {
  const futureEntry = { ...entryFor(23), boardName, layoutId };
  const catalogLookup = vi.spyOn(CNC_CATALOG, 'find').mockReturnValue(futureEntry);
  try {
    expect(describeBoard({ boardName, layoutId, sizeId: futureEntry.sizeId })).toBe(`${boardName} 8x12`);
  } finally {
    catalogLookup.mockRestore();
  }
});

describe('Tension Board 2 catalogue', () => {
  it.each([10, 11])('offers all five sizes for layout %i, without kickers or T-nut options', (layoutId) => {
    const entries = CNC_CATALOG.filter((entry) => entry.boardName === 'tension' && entry.layoutId === layoutId);
    expect(entries.map((entry) => entry.sizeId)).toEqual([9, 8, 7, 6, 10]);
    for (const entry of entries) {
      expect(entry.kickerOptional).toBe(false);
      expect(entry.manufacturingOptions.map((option) => option.key)).not.toContain('tnutHoleDiameterMm');
      const checked = validateCatalogOptions(entry, {});
      expect(checked).toMatchObject({
        ok: true,
        options: {
          tb2DimensionStandard: 'metric',
          tb2Engraving: layoutId === 10 ? 'both' : 'spray',
        },
      });
    }
  });

  it.each(['none', 'mirror', 'spray', 'both'])('validates the canonical tuple for %s', (mode) => {
    const layoutId = mode === 'spray' ? 11 : 10;
    const entry = findCatalogEntry({ boardName: 'tension', layoutId, sizeId: 10 })!;
    expect(validateCatalogOptions(entry, { tb2Engraving: mode, tb2DimensionStandard: 'imperial' }).ok).toBe(true);
    const other = findCatalogEntry({ boardName: 'tension', layoutId: layoutId === 10 ? 11 : 10, sizeId: 10 })!;
    expect(validateCatalogOptions(other, { tb2Engraving: mode }).ok).toBe(false);
    expect(entry.setIds).toBe(layoutId === 10 ? '12,13,14,15' : '12,13');
  });

  it('rejects arbitrary dimensions and dimensions from another board family', () => {
    const entry = findCatalogEntry({ boardName: 'tension', layoutId: 10, sizeId: 9 })!;
    expect(validateCatalogOptions(entry, { tb2DimensionStandard: 'custom' }).ok).toBe(false);
    expect(validateCatalogOptions(entry, { gridPitchMm: 101.6 }).ok).toBe(false);
    expect(validateCatalogOptions(entryFor(25), { tb2Engraving: 'both' }).ok).toBe(false);
  });
});
