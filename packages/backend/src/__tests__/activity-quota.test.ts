import { randomUUID } from 'node:crypto';
import { buildSchema, execute, parse, type ExecutionArgs } from 'graphql';
import Redis from 'ioredis';
import { createYoga } from 'graphql-yoga';
import { afterAll, afterEach, beforeAll, expect, it, vi } from 'vite-plus/test';
import {
  activityFields,
  activityRows,
  activityQuotaPlugin,
  executeActivity,
  executeSocketActivity,
} from '../graphql/activity-execution';
import { legacyChartsOpen, startActivityRead } from '../graphql/activity-quota';
import { redisClientManager } from '../redis/client';
import type { ConnectionContext } from '@boardsesh/shared-schema';

const redis = new Redis(process.env.REDIS_URL || 'redis://127.0.0.1:6380', {
  lazyConnect: true,
  maxRetriesPerRequest: 1,
});
const schema = buildSchema(`
  type Tick {uuid:ID!}
  type Group { logs:[Tick!]! }
  type ProfileSummary { charts:[Tick!]!, topSends:[Tick!]! }
  type SessionDetail {ticks:[Tick!]!, tickCount:Int!}
  type Query {
    sessionDetail(sessionId:ID!):SessionDetail
    userTicksPage(userId:ID!):[Group!]!
    profileSummary(userId:ID!):ProfileSummary!
    userTicks(userId:ID!):[Tick!]!
    climbLogs:[Tick!]!
    betaLinks:[Tick!]!
    searchUsers(offset:Int):[Tick!]!
  }
`);
const visitor = () => ({ trustedClientIp: randomUUID(), isAuthenticated: false }) as ConnectionContext;
function operation(
  ctx: ConnectionContext,
  count: number,
  query = '{userTicksPage(userId:"one"){logs{uuid}}}',
): ExecutionArgs {
  const logs = Array.from({ length: count }, (_, i) => ({ uuid: String(i) }));
  return {
    schema,
    contextValue: ctx,
    document: parse(query),
    rootValue: {
      userTicksPage: () => [{ logs }],
      searchUsers: () => logs,
      userTicks: () => logs,
      climbLogs: () => logs,
      betaLinks: () => logs,
      profileSummary: () => ({ charts: logs, topSends: logs }),
    },
  };
}

beforeAll(async () => {
  await redis.connect();
  vi.spyOn(redisClientManager, 'isRedisConnected').mockReturnValue(true);
  vi.spyOn(redisClientManager, 'getClients').mockReturnValue({
    publisher: redis,
    subscriber: redis,
    streamConsumer: redis,
  });
});
afterEach(() => vi.unstubAllEnvs());
afterAll(() => {
  vi.restoreAllMocks();
  redis.disconnect();
});

it('collects executed aliases, fragments, variable defaults and nested aliases', async () => {
  const ctx = visitor();
  const args = operation(
    ctx,
    80,
    `query($skip:Boolean!=true,$id:ID!="one"){
   first:userTicksPage(userId:$id){logs{uuid} also:logs{uuid}}
   ...More
   skipped:searchUsers @skip(if:$skip){uuid}
 } fragment More on Query { second:searchUsers {uuid} }`,
  );
  expect(activityFields(args)?.read).toMatchObject({ fields: 2, profiles: ['one'] });
  const first = await executeActivity(args, () => execute(args));
  expect(first.errors).toBeUndefined();
  expect(activityRows(first.data)).toBe(241);
  const over = await executeSocketActivity(operation({ ...ctx, connectionId: 'new-connection' }, 301));
  expect(over.errors?.[0].extensions.code).toBe('RATE_LIMITED');
  expect(over.data).toBeUndefined();
  expect((await executeSocketActivity(operation(visitor(), 1))).errors).toBeUndefined();
});

it('rejects oversize row and byte responses for an account', async () => {
  const ctx = { ...visitor(), isAuthenticated: true, userId: randomUUID() };
  const charge = await startActivityRead(ctx, { fields: 1, profiles: ['one'], legacy: false });
  await charge(1100, 2048);
  const result = await executeSocketActivity(
    operation({ ...ctx, trustedClientIp: randomUUID() }, 1201, '{searchUsers{uuid}}'),
  );
  expect(result.errors?.[0].extensions.code).toBe('RATE_LIMITED');
  const tooLarge = await startActivityRead(ctx, { fields: 1, profiles: ['two'], legacy: false });
  await expect(tooLarge(1, 9 * 1024 * 1024)).rejects.toMatchObject({ extensions: { code: 'RATE_LIMITED' } });
});

it('shares an account’s profile window across devices without charging another reader', async () => {
  const ctx = { ...visitor(), isAuthenticated: true, userId: randomUUID() };
  for (let i = 0; i < 5; i++) {
    const profiles = Array.from({ length: 12 }, (_, index) => `person-${i}-${index}`);
    const finish = await startActivityRead(ctx, { fields: 12, profiles, legacy: false });
    await finish(12, 1000);
  }
  const device = { ...ctx, trustedClientIp: randomUUID(), connectionId: randomUUID() };
  const result = await executeSocketActivity(operation(device, 1));
  expect(result.errors?.[0].extensions.code).toBe('RATE_LIMITED');
  expect(result.data).toBeUndefined();
  const other = await executeSocketActivity(operation({ ...device, userId: randomUUID() }, 1));
  expect(other.errors).toBeUndefined();
  expect(other.data).toBeDefined();
});

it('limits concurrency atomically, releases slots and caps distinct profiles', async () => {
  const ctx = visitor();
  const start = (id: string) => startActivityRead(ctx, { fields: 1, profiles: [id], legacy: false });
  const group = await Promise.allSettled(Array.from({ length: 5 }, () => start('same')));
  expect(group.filter((slot) => slot.status === 'rejected')).toHaveLength(1);
  for (const slot of group) {
    if (slot.status === 'fulfilled') {
      await slot.value(1, 10);
    }
  }
  for (let index = 0; index < 9; index++) {
    await (
      await start('subject-' + index)
    )(1, 10);
  }
  await expect(start('extra')).rejects.toMatchObject({ extensions: { code: 'RATE_LIMITED' } });
  await (
    await start('same')
  )(1, 10);
});

it('allows aggregate-only charts and verified owners when shared admission is down', async () => {
  const ctx = visitor();
  const state = vi.spyOn(redisClientManager, 'isRedisConnected').mockReturnValue(false);
  try {
    const refused = await executeSocketActivity(operation(ctx, 1));
    expect(refused.errors?.[0].extensions.code).toBe('SERVICE_UNAVAILABLE');
    const self = await executeSocketActivity(operation({ ...ctx, isAuthenticated: true, userId: 'one' }, 1));
    expect(self.errors).toBeUndefined();
    const charts = await executeSocketActivity(
      operation(ctx, 371, '{profileSummary(userId:"one"){bars:charts{uuid}}}'),
    );
    expect(charts.errors).toBeUndefined();
    const request = operation(ctx, 1, '{profileSummary(userId:"one"){charts{uuid}}}');
    const recovered = await executeActivity(request, () => {
      state.mockReturnValue(true);
      return execute(request);
    });
    expect(recovered.errors).toBeUndefined();
    state.mockReturnValue(false);
    const featured = await executeSocketActivity(
      operation(ctx, 1, '{profileSummary(userId:"one"){bars:topSends{uuid}}}'),
    );
    expect(featured.errors?.[0].extensions.code).toBe('SERVICE_UNAVAILABLE');
  } finally {
    state.mockReturnValue(true);
  }
});

it('rejects deep discovery and expires legacy access exactly fourteen days after rollout', async () => {
  const result = await executeSocketActivity(operation(visitor(), 1, '{searchUsers(offset:1001){uuid}}'));
  expect(result.errors?.[0].extensions.code).toBe('BAD_USER_INPUT');
  vi.stubEnv('LOGBOOK_CLIENT_ROLLOUT_AT', '2026-12-01T00:00:00Z');
  expect(legacyChartsOpen(Date.parse('2026-12-14T23:59:59Z'))).toBe(true);
  expect(legacyChartsOpen(Date.parse('2026-12-15T00:00:00Z'))).toBe(false);
});

it('shares the profile window between Yoga and socket connections, including daily cards', async () => {
  const ctx = visitor();
  const yoga = createYoga({ schema, plugins: [activityQuotaPlugin()], context: () => ctx, logging: false });
  const send = (subject: string) =>
    yoga.fetch('http://localhost/graphql', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ query: `{ sessionDetail(sessionId:"daily:${subject}:2026-10-01"){ ticks{ uuid } } }` }),
    });
  for (let index = 0; index < 10; index++) {
    if (index % 2 === 0) {
      const response = await send('user-' + index);
      expect(response.status).toEqual(200);
      expect(await response.json()).toMatchObject({ data: { sessionDetail: null } });
    } else {
      const result = await executeSocketActivity(
        operation({ ...ctx, connectionId: randomUUID() }, 1, `{userTicksPage(userId:"user-${index}"){logs{uuid}}}`),
      );
      expect(result.errors).toBeUndefined();
    }
  }
  const limited = await send('eleventh');
  expect(limited.status).toBe(429);
  expect(Number(limited.headers.get('Retry-After'))).toBeGreaterThan(0);
  expect(await limited.json()).toMatchObject({ errors: [{ extensions: { code: 'RATE_LIMITED' } }] });
  expect((await send('user-1')).status).toBe(200);
});

it('meters signed-in daily previews even for a grade-only selection', () => {
  const query = '{sessionDetail(sessionId:"daily:somebody:2026-10-01"){tickCount}}';
  const ctx = visitor();
  expect(activityFields(operation(ctx, 1, query))).toBeNull();
  expect(
    activityFields(operation({ ...ctx, isAuthenticated: true, userId: 'reader' }, 1, query))?.read.profiles,
  ).toEqual(['somebody']);
});

it('handles ten installed Progress board queries without blocking a later feed read', async () => {
  vi.stubEnv('LOGBOOK_CLIENT_ROLLOUT_AT', '');
  for (const ctx of [visitor(), { ...visitor(), isAuthenticated: true, userId: randomUUID() }]) {
    const spans = Array.from({ length: 10 }, (_, index) =>
      executeSocketActivity(
        operation(ctx, ctx.isAuthenticated ? ([2000, 1200][index] ?? 0) : 2, '{userTicks(userId:"other"){uuid}}'),
      ),
    );
    for (const result of await Promise.all(spans)) {
      expect(result.errors).toBeUndefined();
    }
    expect((await executeSocketActivity(operation(ctx, 20, '{searchUsers{uuid}}'))).errors).toBeUndefined();
  }
});

it('shares the distinct profile cap across guest charts, legacy requests and both transports', async () => {
  const ctx = visitor();
  for (let i = 0; i < 10; i++) {
    const result = await executeSocketActivity(operation(ctx, 1, `{profileSummary(userId:"u${i}"){charts{uuid}}}`));
    expect(result.errors).toBeUndefined();
  }
  const result = await executeSocketActivity(operation(ctx, 1, '{userTicks(userId:"last"){uuid}}'));
  expect(result.errors?.[0].extensions.code).toBe('RATE_LIMITED');
});

it('keeps mixed aliases on the ordinary allowance and never exempts them during outages', async () => {
  const ctx = visitor();
  for (const query of [
    '{climbLogs{uuid} userTicksPage(userId:"other"){logs{uuid}}}',
    '{userTicks(userId:"other"){uuid} searchUsers{uuid}}',
    '{profileSummary(userId:"other"){charts{uuid}} betaLinks{uuid}}',
  ]) {
    expect(activityFields(operation(ctx, 1, query))?.read).toMatchObject({
      legacy: false,
      player: false,
      aggregatesOnly: false,
    });
  }
});

it('keeps the player usable across 40 climbs without consuming the feed allowance', async () => {
  const ctx = { ...visitor(), userId: randomUUID(), isAuthenticated: true };
  const play = (count: number) => executeSocketActivity(operation(ctx, count, '{climbLogs{uuid}}'));
  for (let i = 0; i < 40; i++) {
    const card = await Promise.all([
      play(20),
      play(20),
      play(50),
      executeSocketActivity(operation(ctx, 10, '{betaLinks{uuid}}')),
    ]);
    for (const result of card) {
      expect(result.errors).toBeUndefined();
    }
  }
  expect((await play(6001)).errors?.[0].extensions.code).toBe('RATE_LIMITED');
  expect((await executeSocketActivity(operation(ctx, 50))).errors).toBeUndefined();
});
