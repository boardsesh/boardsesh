import { describe, expect, it } from 'vitest';
import { SHARED_EVENTS } from '../events';
import { logbookFilterChanged, logbookSearched, logbookSortChanged } from '../logbook-events';

describe('logbook events', () => {
  it('pairs Logbook Searched with the term length and whose logbook it was', () => {
    expect(logbookSearched({ length: 5, source: 'own_profile' })).toEqual({
      name: SHARED_EVENTS.LogbookSearched,
      properties: { length: 5, source: 'own_profile' },
    });
  });

  it('pairs Logbook Filter Changed with the field names, the surface and the source', () => {
    expect(logbookFilterChanged({ fields: 'benchmarkOnly', surface: 'token', source: 'public_profile' })).toEqual({
      name: SHARED_EVENTS.LogbookFilterChanged,
      properties: { fields: 'benchmarkOnly', surface: 'token', source: 'public_profile' },
    });
  });

  it('pairs Logbook Sort Changed with the sort choice, the surface and the source', () => {
    expect(
      logbookSortChanged({
        preset: 'hardest',
        sortKey: 'grade',
        direction: 'desc',
        surface: 'capsule',
        source: 'own_profile',
      }),
    ).toEqual({
      name: SHARED_EVENTS.LogbookSortChanged,
      properties: { preset: 'hardest', sortKey: 'grade', direction: 'desc', surface: 'capsule', source: 'own_profile' },
    });
  });

  // Privacy: a builder copies only its declared keys, so a caller that hands
  // it a wider object (the typed term, a grade) still sends nothing more.
  it('sends only the declared keys', () => {
    const widerSearch = { length: 5, source: 'own_profile' as const, term: 'crimp' };
    const widerFilter = { fields: 'minGrade', surface: 'rail' as const, source: 'own_profile' as const, minGrade: 12 };
    expect(Object.keys(logbookSearched(widerSearch).properties).sort()).toEqual(['length', 'source']);
    expect(Object.keys(logbookFilterChanged(widerFilter).properties).sort()).toEqual(['fields', 'source', 'surface']);
  });
});
