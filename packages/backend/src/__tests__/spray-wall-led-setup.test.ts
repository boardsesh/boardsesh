import { beforeEach, describe, expect, it, vi } from 'vite-plus/test';
import { v4 as uuidv4 } from 'uuid';
import { eq, sql } from 'drizzle-orm';
import {
  createLedStripes,
  DEFAULT_TNUT_CORNERS,
  MAX_TNUT_LAYOUT_BYTES,
  type TnutLayout,
} from '@boardsesh/spray-wall-geometry';
import { gymMembers, gyms, resourcePrivacy, sprayWallLedSetups, sprayWalls, userBoards } from '@boardsesh/db/schema';
import type { ConnectionContext } from '@boardsesh/shared-schema';

/**
 * A wall's LED setup against the real database. Two things can go wrong here that
 * matter: a value reaching a climber who should not see the wall, and a value
 * landing on another climber's phone that it should not contact.
 */

vi.mock('../storage/s3', () => ({ isS3Configured: vi.fn(() => true) }));
vi.mock('../events', () => ({ publishSocialEvent: vi.fn(async () => undefined) }));
vi.mock('../utils/rate-limiter', () => ({ checkRateLimit: vi.fn(), resetAllRateLimits: vi.fn() }));
vi.mock('../utils/redis-rate-limiter', () => ({ checkRateLimitRedis: vi.fn().mockResolvedValue(undefined) }));

const { db } = await import('../db/client');
const { sprayWallMutations, sprayWallArchivedError } = await import('../graphql/resolvers/board/spray-walls');
const { socialBoardMutations } = await import('../graphql/resolvers/social/boards');
const {
  SPRAY_WALL_LED_EDIT_DENIED_CODE,
  SPRAY_WALL_LED_STRIPE_UPGRADE_REQUIRED_CODE,
  sprayWallLedSetupMutations,
  sprayWallLedSetupQueries,
} = await import('../graphql/resolvers/board/spray-wall-led-setup');

const OWNER = 'led-owner';
const STRANGER = 'led-stranger';
const GYM_ADMIN = 'led-gym-admin';

const ctxFor = (userId: string | null): ConnectionContext =>
  ({
    connectionId: `conn-${userId ?? 'anon'}`,
    isAuthenticated: userId != null,
    userId,
  }) as unknown as ConnectionContext;

function layout(overrides: Partial<TnutLayout> = {}): TnutLayout {
  return {
    version: 1,
    pattern: 'custom',
    rows: 1,
    columns: 1,
    firstRowOffset: false,
    corners: structuredClone(DEFAULT_TNUT_CORNERS),
    holes: [
      { x: 0.25, y: 0.5 },
      { x: 0.75, y: 0.5 },
    ],
    photoKey: '[1200,900,[1,0,0,0,1,0,0,0,1]]',
    ...overrides,
  };
}

const read = (uuid: string, viewer: string | null) =>
  sprayWallLedSetupQueries.sprayWallLedSetup({}, { boardUuid: uuid }, ctxFor(viewer));
const save = (uuid: string, viewer: string | null, fields: Record<string, unknown>) =>
  sprayWallLedSetupMutations.saveSprayWallLedSetup({}, { input: { boardUuid: uuid, ...fields } }, ctxFor(viewer));

async function createWall(owner = OWNER): Promise<string> {
  const wall = (await sprayWallMutations.createSprayWall(
    {},
    { input: { name: `Wall ${uuidv4().slice(0, 6)}`, angle: 40 } },
    ctxFor(owner),
  )) as { uuid: string };
  return wall.uuid;
}

const makePublic = (uuid: string) => db.update(userBoards).set({ isPublic: true }).where(eq(userBoards.uuid, uuid));

const insertUser = (id: string) =>
  db.execute(sql`
    INSERT INTO "users" (id, email, name, created_at, updated_at)
    VALUES (${id}, ${id + '@test.com'}, ${'User ' + id}, now(), now())
    ON CONFLICT (id) DO NOTHING
  `);

beforeEach(async () => {
  await db.execute(sql`
    TRUNCATE TABLE "spray_wall_led_setups", "spray_walls", "user_boards", "gym_members", "gyms",
                   "board_climbs", "board_climb_holds", "board_climb_stats",
                   "board_layouts", "board_product_sizes", "board_product_sizes_layouts_sets",
                   "board_sets", "board_placement_roles", "board_placements", "board_holes"
    CASCADE
  `);
  await Promise.all([insertUser(OWNER), insertUser(STRANGER), insertUser(GYM_ADMIN)]);
});

describe('reading a wall’s LED setup', () => {
  it('reads as "no setup" for the owner of a wall nobody has set up', async () => {
    const uuid = await createWall();
    await expect(read(uuid, OWNER)).resolves.toEqual({ viewerCanEdit: true, setup: null });
  });

  it('gives any climber on a public wall the setup, but not the right to change it', async () => {
    const uuid = await createWall();
    await makePublic(uuid);
    await save(uuid, OWNER, { enabled: true, controllerUrl: 'http://wled.local' });

    const seen = await read(uuid, STRANGER);
    expect(seen?.viewerCanEdit).toBe(false);
    expect(seen?.setup).toMatchObject({
      boardUuid: uuid,
      controllerType: 'wled',
      controllerUrl: 'http://wled.local',
      enabled: true,
      layout: null,
    });
  });

  it('needs an account to read, even on a public wall', async () => {
    const uuid = await createWall();
    await makePublic(uuid);
    await save(uuid, OWNER, { enabled: true, controllerUrl: 'http://wled.local' });
    await expect(read(uuid, null)).rejects.toThrow(/auth/i);
  });

  it('answers a private wall to a stranger exactly as it answers a wall that does not exist', async () => {
    const uuid = await createWall();
    await save(uuid, OWNER, { enabled: true, controllerUrl: 'http://wled.local' });

    await expect(read(uuid, STRANGER)).resolves.toBeNull();
    await expect(read(uuid.replace(/^.{8}/, '00000000'), STRANGER)).resolves.toBeNull();
    expect((await read(uuid, OWNER))?.setup?.enabled).toBe(true);
  });

  it('opens an unlisted wall to a viewer who holds its uuid, the same as sprayWall', async () => {
    const uuid = await createWall();
    await db.update(userBoards).set({ isUnlisted: true }).where(eq(userBoards.uuid, uuid));
    await save(uuid, OWNER, { enabled: true, controllerUrl: 'http://wled.local' });
    expect((await read(uuid, STRANGER))?.setup?.controllerUrl).toBe('http://wled.local');
  });

  it('answers a gym member on the wall’s private gym wall', async () => {
    const uuid = await createWall();
    const [gym] = await db
      .insert(gyms)
      .values({ uuid: uuidv4(), slug: 'led-gym', ownerId: OWNER, name: 'LED gym', isPublic: true })
      .returning();
    await db.update(userBoards).set({ gymId: gym.id }).where(eq(userBoards.uuid, uuid));
    await db.insert(gymMembers).values({ gymId: gym.id, userId: STRANGER, role: 'member' });
    await save(uuid, OWNER, { enabled: true, controllerUrl: 'http://wled.local' });

    const seen = await read(uuid, STRANGER);
    expect(seen?.setup?.enabled).toBe(true);
    expect(seen?.viewerCanEdit).toBe(false);
  });

  it('is null on a board that is not a spray wall', async () => {
    const boardUuid = uuidv4();
    await db.insert(userBoards).values({
      uuid: boardUuid,
      slug: `kilter-${boardUuid.slice(0, 8)}`,
      ownerId: OWNER,
      boardType: 'kilter',
      layoutId: 1,
      sizeId: 7,
      setIds: '1,2',
      name: 'Kilter at home',
    });
    await expect(read(boardUuid, OWNER)).resolves.toBeNull();
  });

  it('refuses a uuid that is not one', async () => {
    await expect(read('not-a-uuid', OWNER)).rejects.toThrow();
  });
});

describe('saving a wall’s LED setup', () => {
  it('rejects an older layout writer rather than silently erasing a configured stripe wall', async () => {
    const uuid = await createWall();
    const configured = createLedStripes(layout(), 'vertical', 3);
    if (configured === 'capacity') {
      throw new Error('Unexpected fixture capacity');
    }
    await save(uuid, OWNER, { layout: configured, brightness: 51, autoOffMinutes: 30 });
    const older = { ...layout(), ledGroups: [], tnutLeds: [], holdAboveLeds: [] };
    await expect(save(uuid, OWNER, { layout: older, brightness: 127, autoOffMinutes: 60 })).rejects.toMatchObject({
      extensions: { code: SPRAY_WALL_LED_STRIPE_UPGRADE_REQUIRED_CODE },
    });
    expect((await read(uuid, OWNER))?.setup).toMatchObject({
      brightness: 51,
      autoOffMinutes: 30,
      layout: { ledPlacement: 'stripe', ledStripes: configured.ledStripes },
    });
    // A settings-only change from that phone remains independent of geometry.
    await expect(save(uuid, OWNER, { enabled: false, brightness: 90, autoOffMinutes: 0 })).resolves.toMatchObject({
      enabled: false,
      brightness: 90,
      autoOffMinutes: 0,
    });
    expect((await read(uuid, OWNER))?.setup?.layout).toHaveProperty('ledPlacement', 'stripe');
  });

  it('accepts an explicit modern change away from stripes and its later legacy saves', async () => {
    const uuid = await createWall();
    const configured = createLedStripes(layout(), 'horizontal', 4);
    if (configured === 'capacity') {
      throw new Error('Unexpected fixture capacity');
    }
    await save(uuid, OWNER, { layout: configured });
    await save(uuid, OWNER, { layout: { ...layout(), ledPlacement: 'center', ledStripes: null } });
    expect((await read(uuid, OWNER))?.setup?.layout).toHaveProperty('ledPlacement', 'center');
    expect((await read(uuid, OWNER))?.setup?.layout).toHaveProperty('ledStripes', null);
    await expect(save(uuid, OWNER, { layout: layout() })).resolves.toBeDefined();
    expect((await read(uuid, OWNER))?.setup?.layout).not.toHaveProperty('ledStripes');
  });

  it('returns all four capability markers for a modern layout with default pairs and no strips', async () => {
    const uuid = await createWall();
    const modern = { ...layout(), ledGroups: null, ledStripes: null, tnutLeds: [], holdAboveLeds: [] };
    expect((await save(uuid, OWNER, { layout: modern })).layout).toEqual(modern);
    await save(uuid, OWNER, { brightness: 51 });
    expect((await read(uuid, OWNER))?.setup?.layout).toEqual(modern);
  });

  it('keeps each field through saves that touch only another', async () => {
    const uuid = await createWall();
    await save(uuid, OWNER, { enabled: true, controllerUrl: 'http://wled.local' });
    await save(uuid, OWNER, { layout: layout() });
    await save(uuid, OWNER, { enabled: false });

    const setup = (await read(uuid, OWNER))?.setup;
    expect(setup?.enabled).toBe(false);
    expect(setup?.controllerUrl).toBe('http://wled.local');
    expect(setup?.layout).toMatchObject({ photoKey: layout().photoKey, holes: layout().holes });
  });

  it('shares brightness and auto-off with every phone, and keeps them through other saves', async () => {
    const uuid = await createWall();
    expect((await save(uuid, OWNER, { layout: layout() })).brightness).toBe(64);
    await save(uuid, OWNER, { brightness: 51, autoOffMinutes: 30 });
    await save(uuid, OWNER, { enabled: true });
    const setup = (await read(uuid, OWNER))?.setup;
    expect(setup).toMatchObject({ brightness: 51, autoOffMinutes: 30, enabled: true });
    await expect(save(uuid, OWNER, { brightness: 0 })).rejects.toThrow();
    await expect(save(uuid, OWNER, { brightness: 256 })).rejects.toThrow();
    // Only the app's choices: never, 15, 30, 60 or 120 minutes.
    for (const minutes of [0, 15, 30, 60, 120]) {
      expect((await save(uuid, OWNER, { autoOffMinutes: minutes })).autoOffMinutes).toBe(minutes);
    }
    for (const minutes of [1, 45, 90, 255, 256, 1.5, -15]) {
      await expect(save(uuid, OWNER, { autoOffMinutes: minutes })).rejects.toThrow();
    }
    expect((await read(uuid, OWNER))?.setup?.autoOffMinutes).toBe(120);
  });

  it('saves hand-made hold links as the app sends them, and a layout without them clears them', async () => {
    const uuid = await createWall();
    const leds = [
      { id: 'led-a', x: 0.25, y: 0.5, hole: { x: 0.25, y: 0.5 } },
      { id: 'led-b', x: 0.75, y: 0.5, hole: { x: 0.75, y: 0.5 } },
    ];
    const linked = layout({ ledPositions: leds, holdLeds: [{ holdId: 7, ledIds: ['led-a', 'led-b'] }] });
    await save(uuid, OWNER, { layout: linked });
    expect((await read(uuid, OWNER))?.setup?.layout).toMatchObject({
      holdLeds: [{ holdId: 7, ledIds: ['led-a', 'led-b'] }],
    });
    // "Back to automatic" on the last link: an installed app leaves the key out.
    await save(uuid, OWNER, { layout: layout({ ledPositions: leds }) });
    expect((await read(uuid, OWNER))?.setup?.layout).not.toHaveProperty('holdLeds');
    // An explicit empty list clears them too.
    await save(uuid, OWNER, { layout: linked });
    await save(uuid, OWNER, { layout: layout({ ledPositions: leds, holdLeds: [] }) });
    expect((await read(uuid, OWNER))?.setup?.layout).toMatchObject({ holdLeds: [] });
  });

  describe('LED pairs across an older app', () => {
    // Two LEDs behind each hole, as a "sides" placement makes them: two default pairs.
    const sideLeds = [
      { id: 'a1', x: 0.24, y: 0.5, hole: { x: 0.25, y: 0.5 } },
      { id: 'a2', x: 0.26, y: 0.5, hole: { x: 0.25, y: 0.5 } },
      { id: 'b1', x: 0.74, y: 0.5, hole: { x: 0.75, y: 0.5 } },
      { id: 'b2', x: 0.76, y: 0.5, hole: { x: 0.75, y: 0.5 } },
    ];
    const sides = (overrides: Partial<TnutLayout> = {}) =>
      layout({ ledPlacement: 'sides', ledPositions: sideLeds, ...overrides });
    /** What an app from before pairs sends back: the layout without the keys it does not know. */
    function olderApp(saved: unknown) {
      const { ledGroups: _pairs, ...rest } = saved as TnutLayout;
      return rest;
    }
    const storedLayout = async (uuid: string) => (await read(uuid, OWNER))?.setup?.layout as TnutLayout;

    it('keeps a hand-made pair, while the hold links follow what the app sent', async () => {
      const uuid = await createWall();
      await save(uuid, OWNER, {
        layout: sides({ ledGroups: [['a1', 'b1']], holdLeds: [{ holdId: 7, ledIds: ['a1'] }] }),
      });
      await save(uuid, OWNER, { layout: olderApp(await storedLayout(uuid)) });
      expect(await storedLayout(uuid)).toMatchObject({
        ledGroups: [['a1', 'b1']],
        holdLeds: [{ holdId: 7, ledIds: ['a1'] }],
      });
      // The older app cleared its last hold link: the links go, the pair stays.
      const { holdLeds: _links, ...cleared } = olderApp(await storedLayout(uuid));
      await save(uuid, OWNER, { layout: cleared });
      const saved = await storedLayout(uuid);
      expect(saved.ledGroups).toEqual([['a1', 'b1']]);
      expect(saved).not.toHaveProperty('holdLeds');
    });

    it('keeps a separated default pair separated', async () => {
      const uuid = await createWall();
      await save(uuid, OWNER, { layout: sides({ ledGroups: [['b1', 'b2']], holdLeds: [] }) });
      await save(uuid, OWNER, { layout: olderApp(await storedLayout(uuid)) });
      expect((await storedLayout(uuid)).ledGroups).toEqual([['b1', 'b2']]);
      // Every pair separated is an empty list, and it stays empty.
      await save(uuid, OWNER, { layout: sides({ ledGroups: [], holdLeds: [] }) });
      await save(uuid, OWNER, { layout: olderApp(await storedLayout(uuid)) });
      expect((await storedLayout(uuid)).ledGroups).toEqual([]);
    });

    it('drops pairs whose LEDs an older app removed', async () => {
      const uuid = await createWall();
      await save(uuid, OWNER, {
        layout: sides({
          ledGroups: [
            ['a1', 'a2'],
            ['b1', 'b2'],
          ],
        }),
      });
      await save(uuid, OWNER, { layout: olderApp(sides({ ledPositions: sideLeds.slice(2) })) });
      expect((await storedLayout(uuid)).ledGroups).toEqual([['b1', 'b2']]);
    });

    it('takes a current app’s list as sent, and null as the default pairs', async () => {
      const uuid = await createWall();
      await save(uuid, OWNER, { layout: sides({ ledGroups: [] }) });
      await save(uuid, OWNER, { layout: { ...sides(), ledGroups: null } });
      expect(await storedLayout(uuid)).toHaveProperty('ledGroups', null);
      await save(uuid, OWNER, { layout: sides({ ledGroups: [['a1', 'b2']] }) });
      expect((await storedLayout(uuid)).ledGroups).toEqual([['a1', 'b2']]);
    });
  });

  describe('durable nut and upper links across older apps', () => {
    const leds = [
      { id: 'a', x: 0.25, y: 0.5 },
      { id: 'b', x: 0.75, y: 0.5 },
    ];
    const current = () =>
      layout({
        ledPositions: leds,
        tnutLeds: [{ hole: { x: 0.25, y: 0.5 }, ledIds: ['a', 'b'], aboveLedIds: [] }],
        holdAboveLeds: [{ holdId: 7, ledIds: ['b'] }],
      });
    const older = () => layout({ ledPositions: leds });
    const storedLayout = async (uuid: string) => (await read(uuid, OWNER))?.setup?.layout as TnutLayout;

    it('preserves modern role keys omitted by older clients, including empty lists', async () => {
      const uuid = await createWall();
      await save(uuid, OWNER, { layout: current() });
      await save(uuid, OWNER, { layout: older() });
      expect(await storedLayout(uuid)).toMatchObject({
        tnutLeds: current().tnutLeds,
        holdAboveLeds: current().holdAboveLeds,
      });
      await save(uuid, OWNER, { layout: { ...older(), tnutLeds: [], holdAboveLeds: [] } });
      await save(uuid, OWNER, { layout: older() });
      expect(await storedLayout(uuid)).toMatchObject({ tnutLeds: [], holdAboveLeds: [] });
    });

    it('saves brightness with an older layout without losing modern assignments or auto-off', async () => {
      const uuid = await createWall();
      await save(uuid, OWNER, { layout: current(), brightness: 51, autoOffMinutes: 30 });
      await expect(save(uuid, OWNER, { layout: older(), brightness: 127 })).resolves.toMatchObject({
        brightness: 127,
        autoOffMinutes: 30,
        layout: { tnutLeds: current().tnutLeds, holdAboveLeds: current().holdAboveLeds },
      });
      await save(uuid, OWNER, { autoOffMinutes: 0 });
      expect((await read(uuid, OWNER))?.setup).toMatchObject({
        brightness: 127,
        autoOffMinutes: 0,
        layout: { tnutLeds: current().tnutLeds, holdAboveLeds: current().holdAboveLeds },
      });
    });

    it('accepts modern per-role resets and prunes missing LEDs and holes during old saves', async () => {
      const uuid = await createWall();
      await save(uuid, OWNER, { layout: current() });
      await save(uuid, OWNER, { layout: { ...older(), ledPositions: leds.slice(1) } });
      expect((await storedLayout(uuid)).tnutLeds).toEqual([
        { hole: { x: 0.25, y: 0.5 }, ledIds: ['b'], aboveLedIds: [] },
      ]);
      await save(uuid, OWNER, { layout: { ...older(), ledPositions: leds.slice(1), holes: [{ x: 0.75, y: 0.5 }] } });
      expect((await storedLayout(uuid)).tnutLeds).toEqual([]);
      await save(uuid, OWNER, {
        layout: { ...older(), tnutLeds: [{ hole: { x: 0.75, y: 0.5 }, aboveLedIds: ['a'] }], holdAboveLeds: [] },
      });
      expect((await storedLayout(uuid)).tnutLeds).toEqual([{ hole: { x: 0.75, y: 0.5 }, aboveLedIds: ['a'] }]);
    });

    it('does not revive links on replaced photos or rebuilt layouts reusing LED IDs', async () => {
      const uuid = await createWall();
      await save(uuid, OWNER, { layout: current() });
      await save(uuid, OWNER, { layout: { ...older(), photoKey: 'replacement-photo' } });
      expect(await storedLayout(uuid)).not.toHaveProperty('tnutLeds');
      expect(await storedLayout(uuid)).not.toHaveProperty('holdAboveLeds');
      await save(uuid, OWNER, { layout: current() });
      await save(uuid, OWNER, {
        layout: { ...older(), rows: 2, ledPositions: leds.map((led) => ({ ...led, x: led.x + 0.01 })) },
      });
      expect(await storedLayout(uuid)).not.toHaveProperty('tnutLeds');
      expect(await storedLayout(uuid)).not.toHaveProperty('holdAboveLeds');
    });

    it('merges an older save after a concurrently committed modern role edit', async () => {
      const uuid = await createWall();
      await save(uuid, OWNER, { layout: older() });
      const [board] = await db.select({ id: userBoards.id }).from(userBoards).where(eq(userBoards.uuid, uuid));
      let pendingOlderSave: ReturnType<typeof save> | undefined;
      try {
        await db.transaction(async (transaction) => {
          const [blocker] = await transaction.execute<{ pid: number }>(sql`SELECT pg_backend_pid() AS pid`);
          await transaction
            .select({ id: userBoards.id })
            .from(userBoards)
            .where(eq(userBoards.id, board.id))
            .for('update');
          await transaction
            .update(sprayWallLedSetups)
            .set({ layout: current() as unknown as Record<string, unknown> })
            .where(eq(sprayWallLedSetups.boardId, board.id));
          pendingOlderSave = save(uuid, OWNER, { layout: older() });
          // Wait until the older writer reaches a database lock. Without the
          // parent-row lock it reads the old layout before waiting on its upsert.
          let waiting = false;
          for (let attempt = 0; attempt < 100 && !waiting; attempt++) {
            const rows = await db.execute<{ waiting: boolean }>(sql`
              SELECT EXISTS(SELECT 1 FROM pg_stat_activity WHERE datname = current_database()
                AND pid <> pg_backend_pid() AND wait_event_type = 'Lock'
                AND ${blocker.pid} = ANY(pg_blocking_pids(pid))) AS waiting
            `);
            waiting = rows[0]?.waiting === true;
            if (!waiting) {
              await new Promise((resolve) => setTimeout(resolve, 10));
            }
          }
          expect(waiting).toBe(true);
        });
      } finally {
        await pendingOlderSave;
      }
      expect(await storedLayout(uuid)).toMatchObject({
        tnutLeds: current().tnutLeds,
        holdAboveLeds: current().holdAboveLeds,
      });
    });
  });

  it('stores only what the layout reader keeps, and the normalised address', async () => {
    const uuid = await createWall();
    await save(uuid, OWNER, {
      controllerUrl: '  http://WLED.local/  ',
      layout: { ...layout(), smuggled: 'value' },
    });
    const setup = (await read(uuid, OWNER))?.setup;
    expect(setup?.controllerUrl).toBe('http://wled.local');
    expect(setup?.layout).not.toHaveProperty('smuggled');
  });

  it('refuses a climber who cannot edit a wall they can read, without changing the row', async () => {
    const uuid = await createWall();
    await makePublic(uuid);
    await save(uuid, OWNER, { enabled: true, controllerUrl: 'http://wled.local' });

    await expect(save(uuid, STRANGER, { controllerUrl: 'http://192.168.1.2' })).rejects.toMatchObject({
      extensions: { code: SPRAY_WALL_LED_EDIT_DENIED_CODE },
    });
    expect((await read(uuid, OWNER))?.setup?.controllerUrl).toBe('http://wled.local');
  });

  it('lets a gym admin save, as Edit board does', async () => {
    const uuid = await createWall();
    const [gym] = await db
      .insert(gyms)
      .values({ uuid: uuidv4(), slug: 'led-admin-gym', ownerId: GYM_ADMIN, name: 'LED admin gym', isPublic: true })
      .returning();
    await db.update(userBoards).set({ gymId: gym.id, isPublic: true }).where(eq(userBoards.uuid, uuid));

    await save(uuid, GYM_ADMIN, { enabled: true });
    const seen = await read(uuid, GYM_ADMIN);
    expect(seen?.viewerCanEdit).toBe(true);
    expect(seen?.setup?.enabled).toBe(true);
  });

  it('answers not-found to a stranger on a private wall, so a write is not an oracle', async () => {
    const uuid = await createWall();
    await expect(save(uuid, STRANGER, { enabled: true })).rejects.toMatchObject({
      extensions: { code: 'SPRAY_WALL_NOT_FOUND' },
    });
  });

  it('refuses a signed-out caller', async () => {
    const uuid = await createWall();
    await expect(save(uuid, null, { enabled: true })).rejects.toThrow(/auth/i);
  });

  it.each([
    'http://8.8.8.8',
    'http://example.com',
    'http://user:pw@wled.local',
    'http://wled.local?x=1',
    'http://wled.local#x',
    'http://[2001:db8::1]',
  ])('refuses the address %s and writes nothing', async (controllerUrl) => {
    const uuid = await createWall();
    await expect(save(uuid, OWNER, { controllerUrl })).rejects.toThrow(/controllerUrl/);
    await expect(read(uuid, OWNER)).resolves.toEqual({ viewerCanEdit: true, setup: null });
  });

  it('stores a Bluetooth controller by stable identity and preserves it on layout-only saves', async () => {
    const uuid = await createWall();
    await save(uuid, OWNER, { controllerType: 'wled-ble', controllerUrl: 'wled-ble:wled-aabbccddeeff', enabled: true });
    await save(uuid, OWNER, { enabled: false });
    expect((await read(uuid, OWNER))?.setup).toMatchObject({
      controllerType: 'wled-ble',
      controllerUrl: 'wled-ble:wled-aabbccddeeff',
      enabled: false,
    });
    await save(uuid, OWNER, { controllerUrl: 'http://wled.local' });
    expect((await read(uuid, OWNER))?.setup).toMatchObject({
      controllerType: 'wled',
      controllerUrl: 'http://wled.local',
    });
  });

  it.each([
    { controllerType: 'wled-ble', controllerUrl: 'http://wled.local' },
    { controllerType: 'wled', controllerUrl: 'wled-ble:wled-aabbccddeeff' },
    { controllerType: 'wled-ble', controllerUrl: 'wled-ble:phone-device-id' },
    { controllerType: 'wled-ble' },
    { controllerUrl: 'wled-ble:wled-aabbccddeeff' },
  ])('rejects incompatible controller type/address pairs: %j', async (input) => {
    const uuid = await createWall();
    await expect(save(uuid, OWNER, input)).rejects.toThrow();
    expect((await read(uuid, OWNER))?.setup).toBeNull();
  });

  it('accepts clearing the address', async () => {
    const uuid = await createWall();
    await save(uuid, OWNER, { controllerUrl: 'http://wled.local' });
    await save(uuid, OWNER, { controllerUrl: '' });
    expect((await read(uuid, OWNER))?.setup?.controllerUrl).toBe('');
  });

  it('refuses a layout over the byte limit, and an invalid one', async () => {
    const uuid = await createWall();
    const oversized = layout({ photoKey: 'x'.repeat(MAX_TNUT_LAYOUT_BYTES) });
    await expect(save(uuid, OWNER, { layout: oversized })).rejects.toThrow(/too large/);

    const overHoleCap = layout({ holes: Array.from({ length: 3001 }, () => ({ x: 0.5, y: 0.5 })) });
    await expect(save(uuid, OWNER, { layout: overHoleCap })).rejects.toThrow(/valid/);
    await expect(save(uuid, OWNER, { layout: { version: 2 } })).rejects.toThrow(/valid/);
    await expect(read(uuid, OWNER)).resolves.toEqual({ viewerCanEdit: true, setup: null });
  });

  it('refuses a save with nothing in it', async () => {
    const uuid = await createWall();
    await expect(save(uuid, OWNER, {})).rejects.toThrow(/Nothing to save/);
  });

  it('refuses an archived wall, and tells its owner they can no longer change it', async () => {
    const uuid = await createWall();
    await db.update(sprayWalls).set({ archivedAt: new Date() }).where(eq(sprayWalls.boardUuid, uuid));
    await expect(save(uuid, OWNER, { enabled: true })).rejects.toThrow(sprayWallArchivedError().message);
    expect((await read(uuid, OWNER))?.viewerCanEdit).toBe(false);
  });

  it('goes away with the board', async () => {
    const uuid = await createWall();
    await save(uuid, OWNER, { enabled: true });
    // `spray_walls.board_uuid` restricts a board delete, so the wall row goes first.
    await db.delete(sprayWalls).where(eq(sprayWalls.boardUuid, uuid));
    await db.delete(userBoards).where(eq(userBoards.uuid, uuid));
    await expect(db.select().from(sprayWallLedSetups)).resolves.toEqual([]);
  });

  it('reads as nothing once the wall is deleted', async () => {
    const uuid = await createWall();
    await save(uuid, OWNER, { enabled: true });
    await socialBoardMutations.deleteBoard({}, { boardUuid: uuid }, ctxFor(OWNER));
    await expect(read(uuid, OWNER)).resolves.toBeNull();
  });

  it('honours a private resource policy over a public flag', async () => {
    const uuid = await createWall();
    await makePublic(uuid);
    await db.insert(resourcePrivacy).values({ kind: 'board', resourceId: uuid, audience: 'only_me' });
    await save(uuid, OWNER, { enabled: true });
    await expect(read(uuid, STRANGER)).resolves.toBeNull();
  });
});
