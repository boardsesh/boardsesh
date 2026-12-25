import { ClientError } from 'graphql-request';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import {
  CLEAR_CLIMB_VIDEO_WATCHES,
  GET_VIDEO_WATCH_HISTORY,
  SAVE_CLIMB_VIDEO_WATCHES,
  SET_VIDEO_WATCH_HISTORY,
} from '@boardsesh/graphql/operations/climb-video-watches';

const { told } = vi.hoisted(() => ({ told: [] as unknown[] }));
vi.mock('react-native', () => ({
  AppState: { addEventListener: () => ({ remove: () => {} }) },
  Platform: { OS: 'ios' },
}));
vi.mock('../sentry', () => ({
  captureToSentry: (...report: unknown[]) => told.push(report),
  addBreadcrumbToSentry: (breadcrumb: unknown) => told.push(breadcrumb),
}));
vi.mock('../observe-runtime', () => ({ captureToObserve: (error: unknown) => told.push(error) }));

import { reportMutationFailure } from '../../providers/query-provider';
import { reportError, reportHandledError } from '../error-reporting';

const VIDEO = 'b3a7c6de-1f1e-4a0a-9f57-6d2f0f0a1c11';
const refused = (query: string, status: number | undefined, errors: { message: string; extensions?: object }[]) =>
  new ClientError({ status, errors } as never, { query, variables: { watches: [{ id: VIDEO, watchedMs: 4000 }] } });

const SERVER_FAULT = [{ message: 'Internal server error' }];
const failures: [string, unknown][] = [
  ['a fault of the server', refused(SAVE_CLIMB_VIDEO_WATCHES, 500, SERVER_FAULT)],
  [
    'a server from before this existed',
    refused(SAVE_CLIMB_VIDEO_WATCHES, 400, [
      { message: 'Unknown type', extensions: { code: 'GRAPHQL_VALIDATION_FAILED' } },
    ]),
  ],
  [
    'too many at once',
    refused(SAVE_CLIMB_VIDEO_WATCHES, 200, [{ message: 'Slow down', extensions: { code: 'RATE_LIMITED' } }]),
  ],
  ['an error around it', new Error('Failed', { cause: refused(SAVE_CLIMB_VIDEO_WATCHES, 500, SERVER_FAULT) })],
  ['a switch that did not turn', refused(SET_VIDEO_WATCH_HISTORY, 500, SERVER_FAULT)],
  ['a Clear that did not clear', refused(CLEAR_CLIMB_VIDEO_WATCHES, 500, SERVER_FAULT)],
  ['only its words', new Error(refused(SAVE_CLIMB_VIDEO_WATCHES, 500, SERVER_FAULT).message)],
];

beforeEach(() => {
  told.length = 0;
});

describe('a failure of what a climber watched', () => {
  it.each(failures)('is told to nobody: %s', (_name, failure) => {
    reportHandledError(failure);
    reportError(failure);
    reportMutationFailure(failure, ['anything']);
    expect(told).toEqual([]);
  });

  it('leaves at most that there was no connection', () => {
    reportHandledError(refused(SAVE_CLIMB_VIDEO_WATCHES, undefined, []));
    expect(told).toHaveLength(1);
    expect(JSON.stringify(told)).not.toContain(VIDEO);
  });

  it('hides no other failure', () => {
    reportHandledError(refused(GET_VIDEO_WATCH_HISTORY, 500, SERVER_FAULT));
    expect(told).toHaveLength(2);
  });
});
