import { describe, expect, it } from 'vitest';
import { looksLikePostcode } from '../postcode';

describe('looksLikePostcode', () => {
  it.each([
    'SE1 7PB',
    'se17pb',
    'SE1',
    'EC1A 1BB',
    '94110',
    '94110-1234',
    '2000',
    'K1A 0B1',
    '1012 AB',
    'D02 X285',
    '75011',
    ' 10115 ',
  ])('reads "%s" as a postcode', (text) => {
    expect(looksLikePostcode(text)).toBe(true);
  });

  it.each(['Euston', 'Sheffield', 'The Depot', 'Kilter 12x12', '123', '1234567', '', 'Bristol BS1'])(
    'reads "%s" as a name or a town',
    (text) => {
      expect(looksLikePostcode(text)).toBe(false);
    },
  );
});
