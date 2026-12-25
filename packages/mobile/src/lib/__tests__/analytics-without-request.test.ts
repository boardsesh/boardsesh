import type { AnalyticsEventProperties } from '@boardsesh/analytics';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { grantAnalyticsForTest } from '../../../test/consent-fixture';
import { answered, PRIVATE, refusedWith } from '../graphql/__tests__/helpers/failing-server';

const capture = vi.hoisted(() => vi.fn<(name: string, properties: AnalyticsEventProperties) => void>());
vi.mock('../posthog-client', () => ({
  getPostHogClient: () => ({ capture, getSessionId: () => 'session' }),
  registerAppSuperProperties: vi.fn(),
  clearPosthogQueues: vi.fn(),
  applyPosthogConsent: async () => {},
  subscribePosthogInitialized: () => () => {},
}));

import { track } from '../analytics';
import { errorTextForAnalytics } from '../analytics-error-text';

const CLEAN = 'GraphQL ReportClimber failed: INTERNAL_SERVER_ERROR';

beforeEach(() => {
  grantAnalyticsForTest();
  capture.mockClear();
});

describe('an analytics event about a failed request', () => {
  it('has the operation and the code, and not the request', async () => {
    const { message } = await refusedWith('INTERNAL_SERVER_ERROR');
    track('Something Failed', { errorMessage: message, stage: 'manifest', attempt: 2, lockSource: null });
    const [, sent] = capture.mock.calls[0];
    expect(sent).toMatchObject({ errorMessage: CLEAN, stage: 'manifest', attempt: 2, lockSource: null });
    expect(JSON.stringify(sent)).not.toMatch(PRIVATE);
  });

  it('has none of it either when the text is cut before it gets to the request', async () => {
    const answer = `Kim ${'said so '.repeat(40)}`;
    expect(errorTextForAnalytics(await answered([{ message: answer }]))).toBe(
      'GraphQL ReportClimber failed: status 200',
    );
    expect(errorTextForAnalytics(new Error('Could not open /dev/ttyUSB0'))).toBe('Could not open <path>');
  });
});
