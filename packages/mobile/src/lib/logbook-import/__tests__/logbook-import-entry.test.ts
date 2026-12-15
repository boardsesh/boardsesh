import { describe, expect, it } from 'vite-plus/test';
import { boardLinkPromptHref } from '../logbook-import-entry';

describe('boardLinkPromptHref', () => {
  it('keeps Connected apps while the flag is off', () => {
    expect(boardLinkPromptHref(false, 'kilter')).toBe('/settings/integrations');
    expect(boardLinkPromptHref(false, null)).toBe('/settings/integrations');
  });

  it('opens the import route on the climber’s board while the flag is on', () => {
    expect(boardLinkPromptHref(true, 'tension')).toEqual({
      pathname: '/import-logbook',
      params: { board: 'tension', entry: 'link_prompt' },
    });
    expect(boardLinkPromptHref(true, 'moonboard')).toEqual({
      pathname: '/import-logbook',
      params: { board: 'moonboard', entry: 'link_prompt' },
    });
  });

  it('opens the plain list for a board it cannot copy from', () => {
    const plainList = { pathname: '/import-logbook', params: { entry: 'link_prompt' } };
    expect(boardLinkPromptHref(true, 'spray')).toEqual(plainList);
    expect(boardLinkPromptHref(true, undefined)).toEqual(plainList);
  });
});
