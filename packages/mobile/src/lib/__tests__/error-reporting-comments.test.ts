import { ClientError } from 'graphql-request';
import { ADD_COMMENT, UPDATE_COMMENT } from '@boardsesh/graphql/operations';
import { REPORT_COMMENT } from '@boardsesh/graphql/operations/comment-reports';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { reportHandledError } from '../error-reporting';
import { captureToSentry } from '../sentry';
import { captureToObserve } from '../observe-runtime';

vi.mock('../sentry', () => ({ captureToSentry: vi.fn(), addBreadcrumbToSentry: vi.fn() }));
vi.mock('../observe-runtime', () => ({ captureToObserve: vi.fn() }));

const WORDS = 'Sam slipped at 0:07 and it was me who filmed';
const failed = (query: string, variables: object, errors: object[] = [], status = 500) =>
  new ClientError({ status, errors } as never, { query, variables } as never);

beforeEach(() => {
  vi.mocked(captureToSentry).mockClear();
  vi.mocked(captureToObserve).mockClear();
});
const expectNothing = () => {
  expect(captureToSentry).not.toHaveBeenCalled();
  expect(captureToObserve).not.toHaveBeenCalled();
};

describe('a failed request with a comment in it', () => {
  const written = failed(ADD_COMMENT, { input: { body: WORDS } });

  it('really has the words in its message, which is why it stays here', () => {
    expect(written.message).toContain(WORDS);
  });

  it.each([
    ['a comment', written],
    ['a changed comment', failed(UPDATE_COMMENT, { input: { body: WORDS } })],
    ['the note of a report', failed(REPORT_COMMENT, { commentUuid: 'c', reason: 'OTHER', note: WORDS })],
    [
      'a field the server does not know',
      failed(ADD_COMMENT, { input: { body: WORDS } }, [
        { message: 'Unknown', extensions: { code: 'GRAPHQL_VALIDATION_FAILED' } },
      ]),
    ],
    [
      'too many at once',
      failed(ADD_COMMENT, { input: { body: WORDS } }, [{ message: 'Slow', extensions: { code: 'RATE_LIMITED' } }]),
    ],
    ['the error around it', new Error('Could not save', { cause: written })],
  ])('goes nowhere: %s', (_what, error) => {
    reportHandledError(error, { tags: { source: 'react-query', kind: 'mutation' } });
    expectNothing();
  });

  it('leaves every other failure as it was', () => {
    const other = failed('mutation Vote($input: VoteInput!) { vote(input: $input) { upvotes } }', { input: {} });
    reportHandledError(other);
    expect(captureToSentry).toHaveBeenCalledOnce();
    expect(captureToObserve).toHaveBeenCalledOnce();
  });
});
