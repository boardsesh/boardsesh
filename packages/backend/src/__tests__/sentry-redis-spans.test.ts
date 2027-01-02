/**
 * What the installed Sentry SDK sends about Redis commands: their names, never a key or a value. The
 * options are the ones `instrument.ts` passes, the client is ours and Redis is real.
 */
import { randomUUID } from 'node:crypto';
import type Redis from 'ioredis';
import * as Sentry from '@sentry/node';
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vite-plus/test';
import { redactRedisSpansFromEvent } from '../lib/redact-redis-spans';
import { spendGuestWifiAsk } from '../utils/guest-wifi-reveal-budget';
import { checkRateLimitRedis } from '../utils/redis-rate-limiter';
import { captureSentry, type SentPayload } from './helpers/captured-sentry';
import { connectRedis, useRedis } from './helpers/gym-guest-wifi-world';

const initMock = vi.hoisted(() => vi.fn());
vi.mock('@sentry/node', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@sentry/node')>()),
  init: initMock,
}));
// `instrument.ts` loads .env files on import; a developer's must not reach this worker.
vi.mock('dotenv', () => ({ default: { config: vi.fn() } }));

type Span = { description?: string; data: Record<string, unknown> };

let sent: SentPayload[] = [];
let redis: Redis;

beforeAll(async () => {
  await import('../instrument');
  sent = await captureSentry(initMock.mock.calls[0][0] as Sentry.NodeOptions);
  redis = await connectRedis();
  useRedis(redis);
});
beforeEach(async () => {
  await Sentry.flush(2000);
  sent.length = 0;
});
afterAll(async () => {
  await redis.quit();
  await Sentry.close(1000);
});

async function spansOf(work: () => Promise<unknown>): Promise<Span[]> {
  await Sentry.startSpan({ name: 'POST /graphql', op: 'http.server' }, work);
  await Sentry.flush(2000);
  return sent.flatMap((payload) => (payload.spans ?? []) as Span[]);
}

describe('Sentry and Redis commands', () => {
  it('leaves out who asked for Wi-Fi at which gym, and whom a rate limit counts', async () => {
    const climber = randomUUID();
    const gym = randomUUID();
    const spans = await spansOf(async () => {
      await spendGuestWifiAsk(climber, gym);
      await checkRateLimitRedis(climber, 'gym-guest-wifi-reveal', 10, 60_000);
    });

    // They were traced, so there was something to leave out.
    const redisSpans = spans.filter(({ data }) => data['db.system.name'] === 'redis' || data['db.system'] === 'redis');
    expect(redisSpans.length).toBeGreaterThanOrEqual(2);
    for (const { data } of redisSpans) {
      expect(data['db.query.text'] ?? data['db.statement']).toMatch(/^[a-z]+$/);
    }
    const everything = JSON.stringify(sent);
    expect(everything).toContain('eval');
    for (const secret of [climber, gym, 'guest-wifi:', 'hourRoom']) {
      expect(everything).not.toContain(secret);
    }
  });

  it('leaves out a key and its value, also when the command fails', async () => {
    const key = `secret-key-${randomUUID()}`;
    await spansOf(async () => {
      await redis.set(key, 'secret-value', 'EX', 60);
      await redis.get(key);
      await redis.lpush(key, 'secret-value').catch(() => undefined);
      await redis.call('NOSUCHCOMMAND', key).catch(() => undefined);
    });
    const everything = JSON.stringify(sent);
    expect(everything).toContain('lpush');
    expect(everything).not.toContain('secret-');
  });

  it('covers a streamed span, a span named after its statement and one that is a transaction itself', () => {
    const streamed = {
      name: 'get secret-key',
      attributes: {
        'db.system': { value: 'redis', type: 'string' },
        'db.statement': { value: 'get secret-key', type: 'string' },
        'cache.key': { value: ['secret-key'], type: 'array' },
      },
    };
    const root = {
      type: 'transaction',
      contexts: { trace: { op: 'db.redis', data: { 'db.query.text': 'eval \nreturn 1 secret-key' } } },
      spans: [
        { op: 'db', description: 'secret-key', data: { 'db.system': 'redis', 'db.statement': 'mget secret-key' } },
      ],
    };
    const redacted = JSON.stringify([redactRedisSpansFromEvent(streamed), redactRedisSpansFromEvent(root)]);
    expect(redacted).not.toContain('secret-key');
    expect(redacted).toContain('"db.query.text":"eval"');
    expect(redacted).toContain('"db.statement":"mget"');
    expect(redacted).toContain('"name":"get"');
    expect(redacted).toContain('"description":"mget"');
  });

  it('changes nothing about another span', () => {
    const query = {
      op: 'db',
      description: 'select 1',
      data: { 'db.system': 'postgresql', 'db.statement': 'select 1' },
    };
    expect(redactRedisSpansFromEvent(structuredClone(query))).toEqual(query);
  });
});
