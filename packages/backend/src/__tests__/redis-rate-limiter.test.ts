import { describe, it, expect, vi, beforeEach, afterEach } from 'vite-plus/test';
import {
  checkRateLimitRedis,
  consumeRateLimitRedis,
  countRateLimitRedis,
  peekRateLimitRedis,
} from '../utils/redis-rate-limiter';
import { RateLimitError, resetAllRateLimits } from '../utils/rate-limiter';

// Use vi.hoisted() so mock variables are available when vi.mock factories run
const { mockEval, mockGet, mockIsRedisConnected, mockCheckRateLimit, mockCheckFixedWindowRateLimit } = vi.hoisted(
  () => ({
    mockEval: vi.fn(),
    mockGet: vi.fn(),
    mockIsRedisConnected: vi.fn(),
    mockCheckRateLimit: vi.fn(),
    mockCheckFixedWindowRateLimit: vi.fn(),
  }),
);

vi.mock('../redis/client', () => ({
  redisClientManager: {
    isRedisConnected: mockIsRedisConnected,
    getClients: () => ({
      publisher: {
        eval: mockEval,
        get: mockGet,
      },
    }),
  },
}));

// Spread the real module so the genuine RateLimitError class survives — both
// checkRateLimitRedis (which throws it) and its catch (`instanceof RateLimitError`)
// depend on the real class, not the mocked checkRateLimit.
vi.mock('../utils/rate-limiter', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../utils/rate-limiter')>();
  return {
    ...actual,
    checkRateLimit: mockCheckRateLimit,
    checkFixedWindowRateLimit: mockCheckFixedWindowRateLimit,
  };
});

describe('checkRateLimitRedis', () => {
  beforeEach(() => {
    vi.resetAllMocks();
    vi.useFakeTimers();
    vi.setSystemTime(new Date('2024-01-15T10:00:00.000Z'));
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  describe('when Redis is connected', () => {
    beforeEach(() => {
      mockIsRedisConnected.mockReturnValue(true);
    });

    it('executes atomic Lua script with correct key and expire', async () => {
      mockEval.mockResolvedValue(1);

      await checkRateLimitRedis('user-1', 'vote', 30, 60_000);

      expect(mockEval).toHaveBeenCalledOnce();
      // eval(script, numKeys, key, expireSeconds)
      const [script, numKeys, key, expireSeconds] = mockEval.mock.calls[0];
      expect(script).toContain('INCR');
      expect(script).toContain('EXPIRE');
      expect(numKeys).toBe(1);
      expect(key).toContain('ratelimit:');
      expect(key).toContain('user-1');
      expect(key).toContain('vote');
      expect(expireSeconds).toBe('60');
    });

    it('allows requests within the limit', async () => {
      mockEval.mockResolvedValue(30); // exactly at limit

      await expect(checkRateLimitRedis('user-1', 'vote', 30, 60_000)).resolves.toBeUndefined();
    });

    it('throws when rate limit is exceeded', async () => {
      mockEval.mockResolvedValue(31); // over limit of 30

      await expect(checkRateLimitRedis('user-1', 'vote', 30, 60_000)).rejects.toThrow('Rate limit exceeded');
    });

    it('uses correct window bucket based on current time', async () => {
      mockEval.mockResolvedValue(1);

      await checkRateLimitRedis('user-1', 'vote', 30, 60_000);

      const key = mockEval.mock.calls[0][2]; // third arg is key
      const expectedBucket = Math.floor(Date.now() / 60_000);
      expect(key).toBe(`ratelimit:user-1:vote:${expectedBucket}`);
    });

    it('uses different keys for different operations', async () => {
      mockEval.mockResolvedValue(1);

      await checkRateLimitRedis('user-1', 'vote', 30, 60_000);
      await checkRateLimitRedis('user-1', 'comment', 10, 60_000);

      const key1 = mockEval.mock.calls[0][2];
      const key2 = mockEval.mock.calls[1][2];
      expect(key1).toContain('vote');
      expect(key2).toContain('comment');
      expect(key1).not.toBe(key2);
    });

    it('uses different keys for different users', async () => {
      mockEval.mockResolvedValue(1);

      await checkRateLimitRedis('user-1', 'vote', 30, 60_000);
      await checkRateLimitRedis('user-2', 'vote', 30, 60_000);

      const key1 = mockEval.mock.calls[0][2];
      const key2 = mockEval.mock.calls[1][2];
      expect(key1).toContain('user-1');
      expect(key2).toContain('user-2');
      expect(key1).not.toBe(key2);
    });

    it('passes expire seconds as string argument', async () => {
      mockEval.mockResolvedValue(1);

      // 30 second window → ceil(30000 / 1000) = 30
      await checkRateLimitRedis('user-1', 'vote', 10, 30_000);

      const expireSeconds = mockEval.mock.calls[0][3];
      expect(expireSeconds).toBe('30');
    });

    it('keeps a daily window in one day-long bucket with a day-long TTL', async () => {
      const dayMs = 24 * 60 * 60 * 1000;
      mockEval.mockResolvedValue(1);

      await checkRateLimitRedis('user-1', 'requestResourceAccessDaily', 5, dayMs);
      vi.setSystemTime(new Date('2024-01-15T23:59:00.000Z'));
      await checkRateLimitRedis('user-1', 'requestResourceAccessDaily', 5, dayMs);

      const [firstKey, firstExpire] = mockEval.mock.calls[0].slice(2);
      const [laterKey] = mockEval.mock.calls[1].slice(2);
      expect(firstKey).toBe(`ratelimit:user-1:requestResourceAccessDaily:${Math.floor(Date.now() / dayMs)}`);
      expect(laterKey).toBe(firstKey);
      expect(firstExpire).toBe('86400');

      // Over the cap at 10:00 UTC: wait for the rest of the day (14 hours), not a minute.
      vi.setSystemTime(new Date('2024-01-15T10:00:00.000Z'));
      mockEval.mockResolvedValue(6);
      await expect(checkRateLimitRedis('user-1', 'requestResourceAccessDaily', 5, dayMs)).rejects.toMatchObject({
        retryAfterSeconds: 14 * 60 * 60,
      });
    });
  });

  describe('when Redis is not connected', () => {
    beforeEach(() => {
      mockIsRedisConnected.mockReturnValue(false);
    });

    it('falls back to in-memory rate limiter', async () => {
      await checkRateLimitRedis('user-1', 'vote', 30, 60_000);

      expect(mockEval).not.toHaveBeenCalled();
      expect(mockCheckRateLimit).toHaveBeenCalledWith('user-1:vote', 30, 60_000);
    });

    it('re-throws in-memory rate limit errors', async () => {
      mockCheckRateLimit.mockImplementation(() => {
        throw new Error('Rate limit exceeded. Try again in 30 seconds.');
      });

      await expect(checkRateLimitRedis('user-1', 'vote', 30, 60_000)).rejects.toThrow('Rate limit exceeded');
    });

    it('falls back to the fixed-bucket memory limiter when asked, so both tiers share bucket edges', async () => {
      const dayMs = 24 * 60 * 60 * 1000;
      await checkRateLimitRedis('socket-peer:10.0.0.8', 'daily:86400000ms', 600, dayMs, {
        fallbackToMemory: true,
        fixedWindowFallback: true,
      });

      expect(mockCheckRateLimit).not.toHaveBeenCalled();
      expect(mockCheckFixedWindowRateLimit).toHaveBeenCalledWith('socket-peer:10.0.0.8:daily:86400000ms', 600, dayMs);
    });

    it('does not double-count when the caller already applied an in-memory tier', async () => {
      await checkRateLimitRedis('user-1', 'vote', 30, 60_000, { fallbackToMemory: false });

      expect(mockEval).not.toHaveBeenCalled();
      expect(mockCheckRateLimit).not.toHaveBeenCalled();
    });
  });

  describe('when Redis throws a connection error', () => {
    beforeEach(() => {
      mockIsRedisConnected.mockReturnValue(true);
    });

    it('falls back to in-memory rate limiter on Redis error', async () => {
      mockEval.mockRejectedValue(new Error('ECONNREFUSED'));

      await checkRateLimitRedis('user-1', 'vote', 30, 60_000);

      expect(mockCheckRateLimit).toHaveBeenCalledWith('user-1:vote', 30, 60_000);
    });

    it('re-throws rate limit errors even when Redis has issues', async () => {
      // A RateLimitError surfacing from the eval path must never be swallowed as
      // a Redis failure — it's the throttle signal, detected by instanceof.
      mockEval.mockRejectedValue(new RateLimitError(30));

      await expect(checkRateLimitRedis('user-1', 'vote', 30, 60_000)).rejects.toThrow('Rate limit exceeded');
    });

    it('does not re-throw non-rate-limit errors', async () => {
      mockEval.mockRejectedValue(new Error('Redis cluster timeout'));

      // Should not throw — falls back to in-memory
      await expect(checkRateLimitRedis('user-1', 'vote', 30, 60_000)).resolves.toBeUndefined();
    });

    it('does not repeat an already-applied memory tier after a Redis command failure', async () => {
      mockEval.mockRejectedValue(new Error('Redis cluster timeout'));

      await expect(
        checkRateLimitRedis('user-1', 'vote', 30, 60_000, { fallbackToMemory: false }),
      ).resolves.toBeUndefined();
      expect(mockCheckRateLimit).not.toHaveBeenCalled();
    });

    it('falls back to the dedicated memory bucket after a Redis command failure when requested', async () => {
      mockEval.mockRejectedValue(new Error('Redis cluster timeout'));

      await expect(
        checkRateLimitRedis('socket-peer:10.0.0.8', 'createSession', 600, 60_000, {
          fallbackToMemory: true,
        }),
      ).resolves.toBeUndefined();
      expect(mockCheckRateLimit).toHaveBeenCalledWith('socket-peer:10.0.0.8:createSession', 600, 60_000);
    });
  });
});

describe('partner limiter helpers', () => {
  const REDIS_PAUSED = () => new Promise<never>(() => undefined);

  beforeEach(() => {
    vi.resetAllMocks();
    resetAllRateLimits();
    mockIsRedisConnected.mockReturnValue(true);
    mockCheckRateLimit.mockReturnValue({ count: 1, resetAt: Date.now() + 60_000 });
  });

  describe('when Redis stops answering', () => {
    it('consumeRateLimitRedis falls back to memory quickly', async () => {
      mockEval.mockImplementation(REDIS_PAUSED);
      const started = performance.now();
      const usage = await consumeRateLimitRedis('address', 'oauth-test', 60, 60_000);
      expect(performance.now() - started).toBeLessThan(500);
      expect(mockCheckRateLimit).toHaveBeenCalledWith('address:oauth-test', 60, 60_000);
      expect(usage.limit).toBe(60);
    });

    it('peekRateLimitRedis falls back to memory quickly', async () => {
      mockGet.mockImplementation(REDIS_PAUSED);
      const started = performance.now();
      const usage = await peekRateLimitRedis('client', 'oauth-test', 60, 60_000);
      expect(performance.now() - started).toBeLessThan(500);
      expect(usage.remaining).toBe(60);
    });

    it('countRateLimitRedis returns quickly and counts in memory instead', async () => {
      mockEval.mockImplementation(REDIS_PAUSED);
      const started = performance.now();
      await countRateLimitRedis('client', 'oauth-test', 60_000);
      expect(performance.now() - started).toBeLessThan(500);
      mockGet.mockImplementation(REDIS_PAUSED);
      expect((await peekRateLimitRedis('client', 'oauth-test', 60, 60_000)).remaining).toBe(59);
    });
  });

  describe('peekRateLimitRedis', () => {
    it('reads the window without counting this call', async () => {
      mockGet.mockResolvedValue('5');
      const usage = await peekRateLimitRedis('client', 'oauth-test', 6, 60_000);
      expect(usage.remaining).toBe(1);
      expect(mockEval).not.toHaveBeenCalled();
    });

    it('throws at the limit, so exactly the limit is allowed through', async () => {
      mockGet.mockResolvedValue('6');
      await expect(peekRateLimitRedis('client', 'oauth-test', 6, 60_000)).rejects.toBeInstanceOf(RateLimitError);
    });

    it('treats a window nobody has written as empty', async () => {
      mockGet.mockResolvedValue(null);
      expect((await peekRateLimitRedis('client', 'oauth-test', 6, 60_000)).remaining).toBe(6);
    });

    it('applies the limit from memory when Redis is not connected', async () => {
      mockIsRedisConnected.mockReturnValue(false);
      for (let attempt = 0; attempt < 3; attempt += 1) {
        await countRateLimitRedis('client', 'oauth-memory', 60_000);
      }
      await expect(peekRateLimitRedis('client', 'oauth-memory', 3, 60_000)).rejects.toBeInstanceOf(RateLimitError);
      expect((await peekRateLimitRedis('client', 'oauth-memory', 4, 60_000)).remaining).toBe(1);
    });
  });

  describe('countRateLimitRedis', () => {
    it('increments without a limit and never throws', async () => {
      mockEval.mockResolvedValue(999_999);
      await expect(countRateLimitRedis('client', 'oauth-test', 60_000)).resolves.toBeUndefined();
      expect(mockEval).toHaveBeenCalledTimes(1);
    });

    it('survives a Redis error', async () => {
      mockEval.mockRejectedValue(new Error('connection lost'));
      await expect(countRateLimitRedis('client', 'oauth-test', 60_000)).resolves.toBeUndefined();
    });
  });
});
