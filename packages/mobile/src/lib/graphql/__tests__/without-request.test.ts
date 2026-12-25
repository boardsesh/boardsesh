import { ClientError } from 'graphql-request';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { reportHandledError } from '../../error-reporting';
import { setObserveRuntime } from '../../observe-runtime';
import { captureToSentry } from '../../sentry';
import { withoutRequest } from '../without-request';

vi.mock('../../sentry', () => ({ captureToSentry: vi.fn(), addBreadcrumbToSentry: vi.fn() }));

type ServerError = { message: string; extensions?: { code: string } };

const NOTE = 'Kim threatened me on Tuesday';
const variables = { userId: 'kim-id', reason: 'BULLYING', note: NOTE };
const refusal = (errors: ServerError[] | undefined, status = 200) =>
  new ClientError({ status, errors: errors as never, headers: new Headers(), body: '' }, {
    query: 'mutation ReportClimber',
    variables,
  } as never);
const seen = vi.fn();
/** Everything that Sentry and Observe read off an error. */
const sent = () => {
  const [error] = vi.mocked(captureToSentry).mock.calls[0] ?? [];
  expect(seen).toHaveBeenCalledWith(error);
  const { name, message, stack, cause } = error as Error;
  return JSON.stringify([name, message, stack, cause]);
};
const report = (error: unknown) => reportHandledError(withoutRequest(error), { tags: { source: 'climber-report' } });

beforeEach(() => {
  vi.mocked(captureToSentry).mockClear();
  seen.mockClear();
  setObserveRuntime({ configure: () => {}, dispatchEvents: async () => {}, reportError: seen });
});

describe('an error without its request', () => {
  it('has the code, and nothing of what was asked', () => {
    const error = refusal([{ message: 'Internal server error', extensions: { code: 'INTERNAL_SERVER_ERROR' } }]);
    // This is why: graphql-request writes all of it into the message.
    expect(error.message).toContain(NOTE);
    report(error);
    expect(sent()).toContain('GraphQL request failed: INTERNAL_SERVER_ERROR');
    expect(sent()).not.toMatch(/Kim|kim-id|BULLYING/);
  });

  it('leaves out the words of the server as well, which can repeat the input', () => {
    report(refusal([{ message: `Variable "$input" got invalid value { note: "${NOTE}" }` }]));
    expect(sent()).toContain('GraphQL request failed: status 200');
    expect(sent()).not.toContain('Kim');
  });

  it('says the status when there is no answer in it', () => {
    report(refusal(undefined, 502));
    expect(sent()).toContain('GraphQL request failed: status 502');
    expect(sent()).not.toContain('Kim');
  });

  it('is still told apart by the filters', () => {
    report(refusal([{ message: 'Authentication required to perform this operation' }]));
    expect(captureToSentry).not.toHaveBeenCalled();
    const unknownField = 'Cannot query field "reportClimber" on type "Mutation".';
    report(refusal([{ message: unknownField, extensions: { code: 'GRAPHQL_VALIDATION_FAILED' } }], 400));
    expect(vi.mocked(captureToSentry).mock.calls[0]?.[1]).toMatchObject({
      level: 'warning',
      tags: { source: 'climber-report', schema_mismatch: true },
      fingerprint: ['graphql-validation-failed', unknownField],
    });
    expect(sent()).not.toContain('Kim');
  });

  it('is the same one when no server answered', () => {
    const lost = new TypeError('Network request failed');
    expect(withoutRequest(lost)).toBe(lost);
    expect(withoutRequest(null)).toBeNull();
  });
});
