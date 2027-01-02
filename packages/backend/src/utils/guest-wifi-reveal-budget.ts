import { GraphQLError } from 'graphql';
import { redisClientManager } from '../redis/client';
import { logger } from './logger';
import { withRedisDeadline } from './redis-rate-limiter';

/**
 * At how many gyms one climber may ask for the guest Wi-Fi password
 * (`revealGymGuestWifiPassword`, docs/product/gym-guest-wifi.md). A phone only
 * says that it is at a gym, and the server can't check that, so this is what
 * keeps one account from collecting every gym's password.
 *
 * Three caps on distinct gyms, like the boards in `serial-reveal-budget.ts`, and
 * one on tries. A gym that was counted in a window costs nothing more there, so
 * a climber can ask again at the gym they are at. Asking counts, also when the
 * answer is no: otherwise wrong guesses would be free. More guesses at one gym
 * cost only tries.
 *
 * - 3 gyms an hour, in one-hour buckets aligned to the epoch.
 * - 5 gyms a UTC day.
 * - 20 gyms in any 30 days. Each drops out 30 days after it was last asked about.
 * - 30 tries an hour, whatever the gym.
 *
 * Over a cap the climber hears RATE_LIMITED and when to come back. The caps are
 * public and the count is their own, so that says nothing about the gym.
 *
 * Redis only, and fail closed: when Redis is not connected, the command fails or
 * it takes more than 100 ms, nobody gets a password (SERVICE_UNAVAILABLE). One Lua script, so two
 * instances can't both spend the last place.
 *
 * The keys name the gyms a climber asked at, for at most 30 days. Nothing else
 * reads them.
 */
export const WIFI_GYMS_PER_HOUR = 3;
export const WIFI_GYMS_PER_DAY = 5;
export const WIFI_GYMS_PER_30_DAYS = 20;
export const WIFI_TRIES_PER_HOUR = 30;

const HOUR_MS = 60 * 60 * 1000;
const DAY_MS = 24 * HOUR_MS;
const ROLLING_WINDOW_MS = 30 * DAY_MS;

/**
 * KEYS[1] = the climber's tries this hour, KEYS[2] = their gyms this hour,
 * KEYS[3] = this UTC day, KEYS[4] = their gyms scored by when each was last asked about.
 * ARGV[1] = now in ms, ARGV[2] = the gym, ARGV[3..6] = the caps on tries, and on gyms
 * an hour, a day and in the rolling window, ARGV[7..8] = the lifetimes of the hour
 * and the day keys in seconds, ARGV[9] = the rolling window in ms, ARGV[10..11] = the
 * ms left of this hour and this UTC day.
 * Returns 0 when the climber may ask at this gym, or the seconds until they can.
 */
const CLAIM_SCRIPT = `
local now = tonumber(ARGV[1])
local gym = ARGV[2]
local tries = redis.call('INCR', KEYS[1])
if redis.call('TTL', KEYS[1]) == -1 then redis.call('EXPIRE', KEYS[1], ARGV[7]) end
local wait = 0
if tries > tonumber(ARGV[3]) then wait = tonumber(ARGV[10]) end
redis.call('ZREMRANGEBYSCORE', KEYS[4], '-inf', now - tonumber(ARGV[9]))
local hourRoom = redis.call('SISMEMBER', KEYS[2], gym) == 1 or redis.call('SCARD', KEYS[2]) < tonumber(ARGV[4])
local dayRoom = redis.call('SISMEMBER', KEYS[3], gym) == 1 or redis.call('SCARD', KEYS[3]) < tonumber(ARGV[5])
local rollingRoom = redis.call('ZSCORE', KEYS[4], gym) or redis.call('ZCARD', KEYS[4]) < tonumber(ARGV[6])
if not hourRoom then wait = math.max(wait, tonumber(ARGV[10])) end
if not dayRoom then wait = math.max(wait, tonumber(ARGV[11])) end
if not rollingRoom then
  local oldest = redis.call('ZRANGE', KEYS[4], 0, 0, 'WITHSCORES')
  wait = math.max(wait, tonumber(oldest[2]) + tonumber(ARGV[9]) - now)
end
if wait > 0 then return math.ceil(wait / 1000) end
redis.call('SADD', KEYS[2], gym)
redis.call('SADD', KEYS[3], gym)
redis.call('ZADD', KEYS[4], now, gym)
if redis.call('TTL', KEYS[2]) == -1 then redis.call('EXPIRE', KEYS[2], ARGV[7]) end
if redis.call('TTL', KEYS[3]) == -1 then redis.call('EXPIRE', KEYS[3], ARGV[8]) end
redis.call('PEXPIRE', KEYS[4], ARGV[9])
return 0
`;

const unavailable = () =>
  new GraphQLError("Wi-Fi passwords don't work right now. Try again later.", {
    extensions: { code: 'SERVICE_UNAVAILABLE' },
  });

/** Counts one ask for the password at this gym. Throws when the climber has none left, or nobody can tell. */
export async function spendGuestWifiAsk(userId: string, gymUuid: string): Promise<void> {
  if (!redisClientManager.isRedisConnected()) {
    logger.warn('[GymGuestWifi] Redis not connected, giving no passwords');
    throw unavailable();
  }
  const now = Date.now();
  const hour = Math.floor(now / HOUR_MS);
  const keys = [
    `guest-wifi:${userId}:tries:${hour}`,
    `guest-wifi:${userId}:hour:${hour}`,
    `guest-wifi:${userId}:day:${Math.floor(now / DAY_MS)}`,
    `guest-wifi:${userId}:rolling`,
  ];
  const args = [
    now,
    gymUuid,
    WIFI_TRIES_PER_HOUR,
    WIFI_GYMS_PER_HOUR,
    WIFI_GYMS_PER_DAY,
    WIFI_GYMS_PER_30_DAYS,
    HOUR_MS / 1000,
    // Two days, so the set outlives its own day whatever hour it was made.
    (2 * DAY_MS) / 1000,
    ROLLING_WINDOW_MS,
    HOUR_MS - (now % HOUR_MS),
    DAY_MS - (now % DAY_MS),
  ].map(String);
  let retryAfterSeconds: number;
  try {
    const { publisher } = redisClientManager.getClients();
    retryAfterSeconds = Number(await withRedisDeadline(publisher.eval(CLAIM_SCRIPT, keys.length, ...keys, ...args)));
  } catch (error) {
    logger.warn('[GymGuestWifi] Redis unavailable, giving no passwords:', (error as Error).message);
    throw unavailable();
  }
  if (retryAfterSeconds !== 0) {
    throw new GraphQLError("You've asked for a lot of Wi-Fi passwords. Try again later.", {
      extensions: { code: 'RATE_LIMITED', retryAfterSeconds },
    });
  }
}
