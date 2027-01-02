import { ClientError } from 'graphql-request';
import { ADD_COMMENT, UPDATE_COMMENT } from '@boardsesh/graphql/operations';
import { REPORT_COMMENT } from '@boardsesh/graphql/operations/comment-reports';
import { SAVE_GYM_GUEST_WIFI } from '@boardsesh/graphql/operations/gym-guest-wifi';
import { POST_GYM_NOTICE } from '@boardsesh/graphql/operations/gym-notices';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { reportHandledError } from '../error-reporting';
import { captureToSentry } from '../sentry';
import { captureToObserve } from '../observe-runtime';

vi.mock('../sentry', () => ({ captureToSentry: vi.fn(), addBreadcrumbToSentry: vi.fn() }));
vi.mock('../observe-runtime', () => ({ captureToObserve: vi.fn() }));

const WORDS = 'Sam slipped at 0:07 and it was me who filmed';
const refusal = (code: string) => [{ message: 'No', extensions: { code } }];
const failed = (query: string, variables: object, errors: object[] = [], status = 500) =>
  new ClientError({ status, errors } as never, { query, variables } as never);
const written = (errors?: object[]) => failed(ADD_COMMENT, { input: { body: WORDS } }, errors);

/** Everything of an error that could travel: its words, its stack, what it was made from and what hangs on it. */
const allOf = (each: unknown): string =>
  each instanceof Error
    ? [each.message, each.stack, JSON.stringify(each), allOf(each.cause)].join('\n')
    : (JSON.stringify(each) ?? '');

beforeEach(() => {
  vi.mocked(captureToSentry).mockClear();
  vi.mocked(captureToObserve).mockClear();
});

describe('a comment that was not sent', () => {
  it('really has the words in the error', () => {
    expect(written().message).toContain(WORDS);
  });

  it.each([
    ['a comment', written()],
    ['a changed comment', failed(UPDATE_COMMENT, { input: { body: WORDS } })],
    ['the note of a report', failed(REPORT_COMMENT, { commentUuid: 'c', reason: 'OTHER', note: WORDS })],
    ["a gym's notice", failed(POST_GYM_NOTICE, { gymUuid: 'g', body: WORDS })],
    ["a gym's Wi-Fi password", failed(SAVE_GYM_GUEST_WIFI, { input: { gymUuid: 'g', ssid: 'Gym', password: WORDS } })],
    ['words the server refused', written(refusal('COMMENT_WORDS_REFUSED'))],
    ['comments that are off', written(refusal('CLIMB_VIDEO_COMMENTS_OFF'))],
    ['somebody who was stopped', written(refusal('CLIMB_VIDEO_POSTING_STOPPED'))],
    ['the rules', written(refusal('CLIMB_VIDEO_RULES'))],
    ['the error around it', new Error('Could not save', { cause: written() })],
  ])('leaves no words in our error tracking: %s', (_what, error) => {
    reportHandledError(error, { tags: { source: 'react-query', kind: 'mutation' }, extra: { error } });
    // It is reported, or this would prove nothing.
    expect(captureToSentry).toHaveBeenCalledOnce();
    expect(captureToObserve).toHaveBeenCalledOnce();
    const sent = [...vi.mocked(captureToSentry).mock.calls, ...vi.mocked(captureToObserve).mock.calls].flat();
    const everything = sent.map((each) => allOf(each)).join('\n');
    expect(everything).not.toContain('slipped');
    expect(everything).toContain('GraphQL');
  });
});
