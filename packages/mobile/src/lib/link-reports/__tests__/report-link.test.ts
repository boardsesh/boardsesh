import { describe, expect, it, vi } from 'vitest';
import { RECENT_BETA_LINKS_QUERY_KEY } from '../../graphql/query-keys';
import { refreshBetaLinks } from '../link-lists';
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

it('asks again for the links on climbs and for recent beta', () => {
  const invalidateQueries = vi.fn(async () => {});
  refreshBetaLinks({ invalidateQueries });
  expect(invalidateQueries.mock.calls).toEqual([
    [{ queryKey: ['betaLinks'] }],
    [{ queryKey: [RECENT_BETA_LINKS_QUERY_KEY] }],
  ]);
});
