/**
 * In production Yoga logs every error the mask hid from the client, so every
 * failed query (#9165). The mask has reported it by then: the line comes out of
 * the logger without a second event.
 */
import { DrizzleQueryError } from 'drizzle-orm/errors';
import { afterEach, describe, expect, it, vi } from 'vite-plus/test';
import { transports } from 'winston';
import { SentryWinstonTransport } from '../utils/sentry-transport';
import { capturingStream } from './helpers/captured-log';

const validateToken = vi.hoisted(() => vi.fn());
vi.mock('../middleware/auth', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../middleware/auth')>()),
  validateToken,
}));
const captureException = vi.hoisted(() => vi.fn());
vi.mock('@sentry/node', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@sentry/node')>()),
  captureException,
}));

import { createYogaInstance } from '../graphql/yoga';
import { logger } from '../utils/logger';

const email = 'climber@example.com';

function failedLookup(): DrizzleQueryError {
  return new DrizzleQueryError('select "id" from "users" where "email" = $1', [email]);
}

describe('the line Yoga logs about a failed query', () => {
  const { lines, stream } = capturingStream();
  const added = [
    new transports.Stream({ stream }),
    new SentryWinstonTransport({ nodeEnv: 'production', capture: captureException }),
  ];

  afterEach(() => {
    added.forEach((transport) => logger.remove(transport));
    vi.unstubAllEnvs();
  });

  it('has the SQL and the frames, no values, and no event of its own', async () => {
    added.forEach((transport) => logger.add(transport));
    // The mask is on when neither says this is a test.
    vi.stubEnv('NODE_ENV', 'production');
    vi.stubEnv('VITEST', '');
    validateToken.mockRejectedValue(failedLookup());

    const response = await createYogaInstance().fetch('http://localhost/graphql', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: 'Bearer header.payload.signature' },
      body: JSON.stringify({ query: '{ __typename }' }),
    });

    expect(await response.text()).not.toContain('users');
    const printed = lines.join('');
    expect(printed).toContain('[Yoga]');
    expect(printed).toContain('"email" = $1');
    expect(printed).toContain('at failedLookup (');
    expect(printed).not.toContain(email);
    expect(captureException).toHaveBeenCalledOnce();
    expect(captureException.mock.calls[0][1]).toMatchObject({ tags: { source: 'graphql-yoga-mask' } });
  });
});
