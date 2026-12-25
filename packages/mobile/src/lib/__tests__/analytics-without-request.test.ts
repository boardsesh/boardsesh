import type { PostHogOptions } from 'posthog-react-native';
import { describe, expect, it } from 'vitest';
import { grantAnalyticsForTest } from '../../../test/consent-fixture';
import { answered, PRIVATE, refusedWith } from '../graphql/__tests__/helpers/failing-server';
import { errorTextForAnalytics } from '../analytics-error-text';
import { buildPostHogOptions } from '../posthog-client';

type BeforeSend = Extract<NonNullable<PostHogOptions['before_send']>, (...args: never[]) => unknown>;
type Event = NonNullable<Parameters<BeforeSend>[0]>;

/** What the SDK sends, for each event it has: ours, its own, and what it knows about a person. */
const sent = (event: Partial<Event>) => {
  grantAnalyticsForTest();
  const beforeSend = buildPostHogOptions('https://posthog.test').before_send as BeforeSend;
  return beforeSend({ uuid: 'a', event: 'Something Failed', properties: {}, ...event } as Event);
};

describe('an analytics event about a failed request', () => {
  it('has the operation and the code, and not the request', async () => {
    const { message } = await refusedWith('INTERNAL_SERVER_ERROR');
    const event = sent({
      properties: { errorMessage: message, stage: 'manifest', attempt: 2 },
      $set: { last_error: `Sync failed: ${message}` },
    });
    expect(event).toMatchObject({
      properties: {
        errorMessage: 'GraphQL ReportClimber failed: INTERNAL_SERVER_ERROR',
        stage: 'manifest',
        attempt: 2,
      },
      $set: { last_error: 'Sync failed: GraphQL ReportClimber failed: INTERNAL_SERVER_ERROR' },
    });
    expect(JSON.stringify(event)).not.toMatch(PRIVATE);
  });

  it('has none of it either when the text is cut before it gets to the request', async () => {
    const answer = `Kim ${'said so '.repeat(40)}`;
    expect(errorTextForAnalytics(await answered([{ message: answer }]))).toBe(
      'GraphQL ReportClimber failed: status 200',
    );
    expect(errorTextForAnalytics(new Error('Could not open /dev/ttyUSB0'))).toBe('Could not open <path>');
  });
});

it('leaves any other event as it is', () => {
  const event = {
    uuid: 'a',
    event: 'Climb Viewed',
    properties: { climb: 'x', none: null, zero: 0, off: false, empty: '', flags: ['a', 'b'], nested: { deep: [1] } },
    timestamp: new Date(0),
  } as unknown as Event;
  expect(sent(event)).toEqual(event);
});
