import { describe, expect, it } from 'vite-plus/test';
import { boardLinkPromptHref } from '../logbook-import-entry';

describe('boardLinkPromptHref', () => {
  it('keeps Connected apps while the flag is off', () => {
    expect(boardLinkPromptHref(false, 'kilter')).toBe('/settings/integrations');
    expect(boardLinkPromptHref(false, null)).toBe('/settings/integrations');
  });

  it('opens the import route on the climber’s board while the flag is on', () => {
    expect(boardLinkPromptHref(true, 'tension')).toEqual({ pathname: '/import-logbook', params: { board: 'tension' } });
    expect(boardLinkPromptHref(true, 'moonboard')).toEqual({
      pathname: '/import-logbook',
      params: { board: 'moonboard' },
    });
  });

  it('opens the plain list for a board it cannot copy from', () => {
    expect(boardLinkPromptHref(true, 'spray')).toBe('/import-logbook');
    expect(boardLinkPromptHref(true, undefined)).toBe('/import-logbook');
  });
});
