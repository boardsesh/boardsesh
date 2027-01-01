import { createHash, randomUUID } from 'node:crypto';
import { GraphQLError } from 'graphql';
import type { ConnectionContext } from '@boardsesh/shared-schema';
import { redisClientManager } from '../redis/client';
import { logger } from '../utils/logger';

export const LEGACY_CHART_LIMIT = 2500;
const DAY = 86400000;
const MiB = 1024 * 1024;
const guest = { requests: 30, rows: 300, bytes: 2 * MiB, daily: 3000, profiles: 10, slots: 4 };
const signedIn = { requests: 120, rows: 1200, bytes: 8 * MiB, daily: 12000, profiles: 60, slots: 12 };

/** Set once when both store updates are available. A bad configured date closes access. */
export function legacyChartsOpen(now = Date.now()): boolean {
  const started = process.env.LOGBOOK_CLIENT_ROLLOUT_AT;
  return !started || now < Date.parse(started) + 14 * DAY;
}

// Installed clients read all ten boards in parallel. New apps read one
// aggregate. Neither a Progress visit nor the three Climbers sections should
// spend the allowance for unrelated logbooks, comments or playback.
const guestLegacy = { ...guest, slots: 12 };
const accountLegacy = { ...signedIn, rows: 25000, bytes: 24 * MiB, daily: 50000 };
const guestPlayer = { ...guest, requests: 60, rows: 600, bytes: 4 * MiB, daily: 6000, slots: 8 };
const accountPlayer = { ...signedIn, requests: 360, rows: 6000, bytes: 24 * MiB, daily: 60000, slots: 18 };

type Limits = typeof guest;
type Bucket = { key: string; limits: Limits };
export type ActivityRead = {
  fields: number;
  profiles: string[];
  legacy: boolean;
  player?: boolean;
  aggregatesOnly?: boolean;
};
const digest = (text: string) => createHash('sha256').update(text).digest('hex');

const allowances = {
  '': { guest, account: signedIn },
  ':legacy': { guest: guestLegacy, account: accountLegacy },
  ':player': { guest: guestPlayer, account: accountPlayer },
};

function bucketsFor(ctx: ConnectionContext, lane: keyof typeof allowances): Bucket[] {
  const address = digest(ctx.trustedClientIp ?? 'unknown');
  if (!ctx.isAuthenticated || !ctx.userId) {
    const limits = allowances[lane].guest;
    return [{ key: 'guest:' + address, limits }];
  }
  const limits = allowances[lane].account;
  return [
    { key: 'reader:' + digest(ctx.userId), limits },
    {
      key: 'network:' + address,
      limits: {
        requests: limits.requests * 10,
        rows: limits.rows * 10,
        bytes: limits.bytes * 10,
        daily: limits.daily * 10,
        profiles: limits.profiles * 10,
        slots: limits.slots * 10,
      },
    },
  ];
}

// All instances use Redis time. Check both the visitor and the network before
// changing either. Each top-level alias occupies a slot until serialization.
// A crashed worker loses its slots after 60s and a late answer cannot be sent.
const script = `
local clock = redis.call('TIME')
local now = tonumber(clock[1])
local action, lease = ARGV[1], ARGV[2]
local fields, rows, bytes = tonumber(ARGV[3]), tonumber(ARGV[4]), tonumber(ARGV[5])
local profiles, limits = cjson.decode(ARGV[6]), cjson.decode(ARGV[7])
local wait = 0
for i,prefix in ipairs(KEYS) do
  local cap = limits[i]
  local targets = prefix..':profiles'
  prefix = prefix..ARGV[8]
  local active = prefix..':active'
  local minute = prefix..':m:'..math.floor(now / 60)
  local day = prefix..':d:'..math.floor(now / 86400)
  redis.call('ZREMRANGEBYSCORE', active, '-inf', now)
  if action == 'start' then
    redis.call('ZREMRANGEBYSCORE', targets, '-inf', now-600)
    local count = redis.call('ZCARD', targets)
    for _,profile in ipairs(profiles) do
      if not redis.call('ZSCORE', targets, profile) then count=count+1 end
    end
    if count > cap.profiles then wait=math.max(wait, 600) end
    if redis.call('ZCARD',active)+fields > cap.slots then wait=math.max(wait,1) end
    if tonumber(redis.call('HGET',minute,'requests') or 0)+fields > cap.requests then wait=math.max(wait,60-now%60) end
  else
    if not redis.call('ZSCORE',active,lease..':1') then wait=math.max(wait,1) end
    for j=1,fields do redis.call('ZREM',active,lease..':'..j) end
  end
  local extra = action == 'start' and 1 or 0
  if tonumber(redis.call('HGET',minute,'rows') or 0)+rows+extra > cap.rows
    or tonumber(redis.call('HGET',minute,'bytes') or 0)+bytes+extra > cap.bytes then
    wait=math.max(wait,60-now%60)
  end
  if tonumber(redis.call('GET',day) or 0)+rows+extra > cap.daily then wait=math.max(wait,86400-now%86400) end
end
if wait>0 then return wait end
for i,prefix in ipairs(KEYS) do
  local targets = prefix..':profiles'
  prefix = prefix..ARGV[8]
  local active = prefix..':active'
  local minute = prefix..':m:'..math.floor(now / 60)
  local day = prefix..':d:'..math.floor(now / 86400)
  if action=='start' then
    for j=1,fields do redis.call('ZADD',active,now+60,lease..':'..j) end
    redis.call('EXPIRE',active,61)
    for _,profile in ipairs(profiles) do redis.call('ZADD',targets,now,profile) end
    redis.call('EXPIRE',targets,601)
    redis.call('HINCRBY',minute,'requests',fields)
  else
    redis.call('HINCRBY',minute,'rows',rows)
    redis.call('HINCRBY',minute,'bytes',bytes)
    redis.call('INCRBY',day,rows)
    redis.call('EXPIRE',day,86401)
  end
  redis.call('EXPIRE',minute,61)
end
return 0
`;

function refusal(retryAfterSeconds: number, unavailable = false) {
  return new GraphQLError(unavailable ? 'Activity temporarily unavailable' : 'Activity read limit reached', {
    extensions: {
      code: unavailable ? 'SERVICE_UNAVAILABLE' : 'RATE_LIMITED',
      retryAfterSeconds,
      http: { status: unavailable ? 503 : 429, headers: { 'Retry-After': String(retryAfterSeconds) } },
    },
  });
}

// One fixed-size summary per process and minute. Do not log addresses, ids,
// operation strings or one message for every denied request.
function emptyUsage() {
  return { allowed: 0, limited: 0, unavailable: 0, fields: 0, rows: 0, bytes: 0, legacy: 0 };
}
let usage = { guest: emptyUsage(), account: emptyUsage() };
let reporting = false;
function recordRead(
  ctx: ConnectionContext,
  read: ActivityRead,
  decision: 'allowed' | 'limited' | 'unavailable',
  rows = 0,
  bytes = 0,
) {
  const counters = ctx.isAuthenticated ? usage.account : usage.guest;
  counters[decision]++;
  counters.fields += read.fields;
  counters.rows += rows;
  counters.bytes += bytes;
  if (read.legacy) {
    counters.legacy++;
  }
  if (reporting) {
    return;
  }
  reporting = true;
  setTimeout(() => {
    const summary = usage;
    usage = { guest: emptyUsage(), account: emptyUsage() };
    reporting = false;
    logger.info('[Activity] Read quota', summary);
  }, 60000).unref();
}

export async function startActivityRead(ctx: ConnectionContext, read: ActivityRead) {
  // Separate workload counters, one distinct-profile window across all of them.
  // Mixed documents always pay the ordinary allowance.
  let lane: keyof typeof allowances = '';
  if (read.legacy && legacyChartsOpen()) {
    lane = ':legacy';
  } else if (read.player) {
    lane = ':player';
  }
  const buckets = bucketsFor(ctx, lane);
  const keys = buckets.map((bucket) => 'activity:{read}:' + bucket.key);
  const lease = randomUUID();
  const profiles = JSON.stringify([...new Set(read.profiles.map(digest))]);
  const limits = JSON.stringify(buckets.map((bucket) => bucket.limits));
  let admittedLocally = false;
  const account = async (action: 'start' | 'finish', rows: number, bytes: number) => {
    if (admittedLocally) {
      return;
    }
    let wait: number;
    try {
      if (!redisClientManager.isRedisConnected()) {
        throw new Error('Unavailable');
      }
      const { publisher } = redisClientManager.getClients();
      wait = Number(
        await publisher.eval(
          script,
          keys.length,
          ...keys,
          action,
          lease,
          read.fields,
          rows,
          bytes,
          profiles,
          limits,
          lane,
        ),
      );
      if (!Number.isFinite(wait)) {
        throw new Error('Unavailable');
      }
    } catch {
      recordRead(ctx, read, 'unavailable');
      // Aggregate-only summaries retain their per-process limit during outages.
      // Never use local fallback for individual activity.
      if (read.aggregatesOnly) {
        // Recovery between start and finish cannot create a missing lease.
        admittedLocally = true;
        return;
      }
      throw refusal(5, true);
    }
    if (wait || action === 'finish') {
      recordRead(ctx, read, wait ? 'limited' : 'allowed', rows, bytes);
    }
    if (wait > 0) {
      throw refusal(wait);
    }
  };
  await account('start', 0, 0);
  return (rows: number, bytes: number) => account('finish', rows, bytes);
}
