import { afterEach, describe, expect, it, vi } from 'vitest';
import { RECENT_BETA_LINKS_QUERY_KEY } from '../../graphql/query-keys';
import { onLinkReported, refreshAfterLinkReport } from '../link-lists';
import { linkReportTrouble } from '../report-link';

const refused = (code: string) => ({ response: { errors: [{ message: 'no', extensions: { code } }] } });

describe('why a report on a link did not arrive', () => {
  it.each([
    ['the link is off the climb', refused('BETA_LINK_UNAVAILABLE'), 'gone'],
    ['too many reports', refused('RATE_LIMITED'), 'busy'],
    ['a fault on the server', refused('INTERNAL_SERVER_ERROR'), 'failed'],
    ['no signal', new TypeError('Network request failed'), 'failed'],
  ])('%s', (_why, error, trouble) => {
    expect(linkReportTrouble(error)).toBe(trouble);
  });
});

describe('after a report arrived', () => {
  const stops: (() => void)[] = [];
  afterEach(() => stops.splice(0).forEach((stop) => stop()));

  it('the lists that are queries are old, and the others hear which link it was until they stop', () => {
    const invalidateQueries = vi.fn(async () => {});
    const heard: string[] = [];
    stops.push(onLinkReported((link) => heard.push(`first ${link}`)));
    const second = onLinkReported((link) => heard.push(`second ${link}`));
    refreshAfterLinkReport({ invalidateQueries }, 'one');
    second();
    refreshAfterLinkReport({ invalidateQueries }, 'two');
    expect(heard).toEqual(['first one', 'second one', 'first two']);
    expect(invalidateQueries.mock.calls.slice(0, 2)).toEqual([
      [{ queryKey: ['betaLinks'] }],
      [{ queryKey: [RECENT_BETA_LINKS_QUERY_KEY] }],
    ]);
  });
});
