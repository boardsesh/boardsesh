import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import sharp from 'sharp';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';

const previousConcurrency = process.env.BOARD_RENDER_CONCURRENCY;
const previousQueueLimit = process.env.BOARD_RENDER_MAX_QUEUE;
const previousImagesRoot = process.env.BOARD_IMAGES_ROOT;
process.env.BOARD_RENDER_CONCURRENCY = '1';
process.env.BOARD_RENDER_MAX_QUEUE = '1';
process.env.BOARD_IMAGES_ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '../../../web/public');

let service: typeof import('../services/board-render');

beforeAll(async () => {
  service = await import('../services/board-render');
});

afterAll(() => {
  if (previousConcurrency === undefined) {
    delete process.env.BOARD_RENDER_CONCURRENCY;
  } else {
    process.env.BOARD_RENDER_CONCURRENCY = previousConcurrency;
  }
  if (previousQueueLimit === undefined) {
    delete process.env.BOARD_RENDER_MAX_QUEUE;
  } else {
    process.env.BOARD_RENDER_MAX_QUEUE = previousQueueLimit;
  }
  if (previousImagesRoot === undefined) {
    delete process.env.BOARD_IMAGES_ROOT;
  } else {
    process.env.BOARD_IMAGES_ROOT = previousImagesRoot;
  }
});

const standardParams = {
  boardName: 'kilter',
  layoutId: 1,
  sizeId: 10,
  setIds: '1,20',
  frames: 'p1080r15p1202r12',
  format: 'webp' as const,
  thumbnail: false,
  includeBackground: true,
  dimBackground: 0,
  isOgVariant: false,
};

describe('board renderer initialization', () => {
  it('promise-locks concurrent initialization and starts one warm-up loop', async () => {
    const statsBefore = service.getBoardRenderRuntimeStats();
    await Promise.all([service.initBoardRenderer(), service.initBoardRenderer(), service.initBoardRenderer()]);
    const statsAfter = service.getBoardRenderRuntimeStats();

    expect(statsAfter.initializationAttempts - statsBefore.initializationAttempts).toBe(1);
    expect(statsAfter.warmupRuns - statsBefore.warmupRuns).toBe(1);
    expect(statsAfter.initializing).toBe(false);
    await service.waitForBoardRenderWarmup();
  }, 30_000);
});

describe('prepareRender — what an Aura request actually sends', () => {
  // Kilter Original 12x12: traced (99.1% of placements) and bright enough to
  // take a veil against the dark field. `p1080r15` lights hold 1080.
  const auraParams = { ...standardParams, renderMode: 'aura' as const };

  it('sends the shipped Aura tuning, not the renderer defaults', () => {
    // The regression this guards: the server used to emit only render_mode /
    // glow_falloff / glyphs, so an OG card drew the Rust neutral glow — a
    // flatter light with a hard colour seam between neighbouring roles — while
    // the app drew the tuned one from the same climb.
    const { config } = service.prepareRender(auraParams);
    expect(config.render_mode).toBe('aura');
    expect(config.mark_style).toBe('glow');
    expect(config.glow).toMatchObject({ spread_fraction: 0.91, seam_sharpness: 3, merge_softness: 0.6 });
    expect(config.fill).toEqual({ opacity: 0.55 });
  });

  it('attaches the traced silhouette to the lit holds', () => {
    const { config } = service.prepareRender(auraParams);
    const lit = config.holds.find((hold) => hold.id === 1080);
    expect(lit?.outline?.length).toBeGreaterThan(0);
    // An unlit, un-neighboured hold carries no polygon — the config would
    // otherwise ship all ~500 of the board's outlines on every request.
    expect(config.holds.filter((hold) => hold.outline !== undefined).length).toBeLessThan(config.holds.length);
  });

  it('washes the wall against the dark field and leaves it alone on the light one', () => {
    const { veil } = service.prepareRender({ ...auraParams, fieldColor: '#181225' }).config;
    expect(veil?.color).toBe('#181225');
    expect(veil?.opacity).toBeGreaterThan(0);

    // No field named means the light field, on which every board's wall is
    // darker than the field — nothing to quiet, so no veil at all.
    expect(service.prepareRender(auraParams).config.veil).toBeUndefined();
  });

  it('measures each board its own wall, rather than washing them all alike', () => {
    // The wiring this pins: `prepareRender` keys `getWallLightness` on the board
    // config it is rendering. Get that key wrong and every board would take one
    // board's wash — which looks plausible on the board you happened to open.
    //
    // The three numbers are `veilOpacityFor`'s buckets, not measurements of
    // their own: `veilStrongOpacity` (0.6) above a 0.34 lightness gap,
    // `veilSoftOpacity` (0.3) above 0.175, and none below the coverage floor.
    // So if one of these fails, read it this way: a board moving BETWEEN buckets
    // means its art was re-measured (expected drift — board-art-geometry's
    // veil.test.ts pins the gaps themselves and will say so), while all three
    // moving together, or one going undefined, means the server stopped
    // reaching the measurement at all.
    const veilFor = (boardName: string, layoutId: number, sizeId: number, setIds: string) =>
      service.prepareRender({
        ...standardParams,
        boardName,
        layoutId,
        sizeId,
        setIds,
        frames: '',
        renderMode: 'aura',
        fieldColor: '#181225',
      }).config.veil?.opacity;

    // Tension Board 2 Mirror: the loudest wall in the catalogue, strong bucket.
    expect(veilFor('tension', 10, 6, '12,13')).toBe(0.6);
    // Kilter Original 12x12: over the soft threshold, under the strong one.
    expect(veilFor('kilter', 1, 10, '1,20')).toBe(0.3);
    // MoonBoard 2016 reads only 4 of its 198 placements — under the coverage
    // floor, so there is no wall to quiet and no veil at all.
    expect(veilFor('moonboard', 1, 1, '1')).toBeUndefined();
  });

  it('leaves a classic request byte-identical to what it always was', () => {
    const { config } = service.prepareRender(standardParams);
    expect(config.render_mode).toBeUndefined();
    expect(config.glow).toBeUndefined();
    expect(config.veil).toBeUndefined();
    for (const hold of config.holds) {
      expect(hold.outline).toBeUndefined();
    }
  });
});

describe('board renderer memory and concurrency core', () => {
  beforeEach(async () => {
    await service.initBoardRenderer();
    await service.waitForBoardRenderWarmup();
    service.resetBoardRenderCaches();
  });

  it('separates every pixel-affecting final-byte key', () => {
    const baseKey = service.buildBoardRenderByteCacheKey(standardParams);
    const variants = [
      { ...standardParams, frames: 'p1096r15p1234r12' },
      { ...standardParams, format: 'png' as const },
      { ...standardParams, thumbnail: true },
      { ...standardParams, includeBackground: false },
      { ...standardParams, dimBackground: 0.18 },
      { ...standardParams, isOgVariant: true },
      { ...standardParams, layoutId: 2 },
      { ...standardParams, sizeId: 9 },
      { ...standardParams, setIds: '1' },
      { ...standardParams, renderMode: 'aura' as const },
      { ...standardParams, renderMode: 'aura' as const, glowFalloff: 'plateau' as const },
      { ...standardParams, colorScheme: 'dark' as const },
    ];

    expect(new Set(variants.map(service.buildBoardRenderByteCacheKey))).not.toContain(baseKey);
    expect(new Set(variants.map(service.buildBoardRenderByteCacheKey)).size).toBe(variants.length);
    const auraParams = { ...standardParams, renderMode: 'aura' as const };
    expect(
      new Set(
        [
          auraParams,
          { ...auraParams, glowFalloff: 'plateau' as const },
          { ...auraParams, glyphs: true },
          { ...auraParams, fieldColor: '#123456' },
        ].map(service.buildBoardRenderByteCacheKey),
      ).size,
    ).toBe(4);
    expect(standardParams).not.toHaveProperty('v');
    const versionAlias = { ...standardParams, v: '0123456789ab' };
    expect(service.buildBoardRenderByteCacheKey(versionAlias)).toBe(baseKey);
  });

  it('keys OG cards by the identity drawn on them', () => {
    const og = { ...standardParams, isOgVariant: true };
    const withName = { ...og, card: { name: 'BING BANG BOSH', grade: '7a/V6' } };
    const otherName = { ...og, card: { name: 'Small Cheese', grade: '7a/V6' } };

    expect(service.buildBoardRenderByteCacheKey(withName)).not.toBe(service.buildBoardRenderByteCacheKey(og));
    expect(service.buildBoardRenderByteCacheKey(withName)).not.toBe(service.buildBoardRenderByteCacheKey(otherName));
  });

  it('cannot collide across a different split of the same identity fields', () => {
    // The key is ':'-joined and a climb name may contain a colon. Hashing the
    // fields as structured data is what stops "7a: the sequel" with no setter
    // from keying identically to a different name/setter split.
    const og = { ...standardParams, isOgVariant: true };
    const oneWay = { ...og, card: { name: '7a', setter: 'the sequel' } };
    const otherWay = { ...og, card: { name: '7a:the sequel', setter: undefined } };

    expect(service.buildBoardRenderByteCacheKey(oneWay)).not.toBe(service.buildBoardRenderByteCacheKey(otherWay));
  });

  it('keys a card with only blank identity fields as one with none', () => {
    const og = { ...standardParams, isOgVariant: true };

    expect(service.buildBoardRenderByteCacheKey({ ...og, card: { name: '', setter: '' } })).toBe(
      service.buildBoardRenderByteCacheKey(og),
    );
  });

  it('leaves non-OG board-render keys unchanged by card text', () => {
    // `/render/board` never draws the column, so its cached bytes must not be
    // invalidated by a card param riding along on the params object.
    const standard = service.buildBoardRenderByteCacheKey(standardParams);

    expect(service.buildBoardRenderByteCacheKey({ ...standardParams, card: { name: 'BING BANG BOSH' } })).toBe(
      standard,
    );
  });

  it('keys an unnamed field colour the same as an explicit light one', () => {
    // Both draw the same pixels — the light field is what "unset" means — so
    // minting two cache entries for them would be paying twice for one render.
    const auraParams = { ...standardParams, renderMode: 'aura' as const };
    expect(service.buildBoardRenderByteCacheKey({ ...auraParams, fieldColor: '#FFFFFF' })).toBe(
      service.buildBoardRenderByteCacheKey(auraParams),
    );
    // Case is not a third variant either.
    expect(service.buildBoardRenderByteCacheKey({ ...auraParams, fieldColor: '#ffffff' })).toBe(
      service.buildBoardRenderByteCacheKey(auraParams),
    );
    // A real wash still keys apart from no wash.
    expect(service.buildBoardRenderByteCacheKey({ ...auraParams, fieldColor: '#181225' })).not.toBe(
      service.buildBoardRenderByteCacheKey(auraParams),
    );
  });

  it('normalizes classic render options and the default light art in the byte key', () => {
    expect(
      service.buildBoardRenderByteCacheKey({
        ...standardParams,
        renderMode: 'classic',
        glowFalloff: 'plateau',
        glyphs: true,
        fieldColor: '#123456',
        colorScheme: 'light',
      }),
    ).toBe(service.buildBoardRenderByteCacheKey(standardParams));
  });

  it('rejects unknown catalog geometry with the public-safe service error', async () => {
    await expect(service.renderBoardImage({ ...standardParams, sizeId: 999 })).rejects.toBeInstanceOf(
      service.InvalidBoardRenderConfigError,
    );
  });

  it('coalesces identical in-flight renders before they enter the semaphore', async () => {
    const first = service.renderBoardImage(standardParams);
    const second = service.renderBoardImage(standardParams);
    const during = service.getBoardRenderRuntimeStats();

    expect(during.active).toBe(1);
    expect(during.pending).toBe(0);
    expect(during.inFlightRenders).toBe(1);

    const [firstResult, secondResult] = await Promise.all([first, second]);
    expect(secondResult).toBe(firstResult);
    expect(service.getBoardRenderRuntimeStats().inFlightRenders).toBe(0);
  }, 30_000);

  it('shares one semaphore across OG and board work, reports queue time, and sheds past the queue limit', async () => {
    const ogRender = service.renderOgClimb({
      boardName: 'kilter',
      layoutId: 1,
      sizeId: 10,
      setIds: '1,20',
      frames: 'p1080r15p1202r12',
      format: 'jpeg',
    });
    const largestBoardRender = service.renderBoardImage({
      ...standardParams,
      layoutId: 5,
      sizeId: 15,
      setIds: '24',
      frames: '',
    });
    const shedRender = service.renderBoardImage({
      ...standardParams,
      frames: 'p1100r15p1240r12',
      // Invalid geometry proves queue shedding happens before prepareRender:
      // this must reject as saturated, not as an invalid board config.
      sizeId: 999,
    });
    const shedAssertion = expect(shedRender).rejects.toBeInstanceOf(service.RenderQueueSaturatedError);

    const queuedStats = service.getBoardRenderRuntimeStats();
    expect(queuedStats.concurrency).toBe(1);
    expect(queuedStats.queueLimit).toBe(1);
    expect(queuedStats.active).toBe(1);
    expect(queuedStats.pending).toBe(1);
    expect(queuedStats.inFlightRenders).toBe(2);

    await shedAssertion;
    const [, boardResult] = await Promise.all([ogRender, largestBoardRender]);
    expect(boardResult.queueMs).toBeGreaterThan(0);

    const metadata = await sharp(boardResult.buffer).metadata();
    expect(metadata.width).toBe(1080);
    expect(metadata.height).toBe(2498);

    const settledStats = service.getBoardRenderRuntimeStats();
    expect(settledStats.active).toBe(0);
    expect(settledStats.pending).toBe(0);
    expect(settledStats.inFlightRenders).toBe(0);
    expect(settledStats.boardBaseBytes).toBeGreaterThan(0);
    expect(settledStats.ogBaseBytes).toBeGreaterThan(0);
    expect(settledStats.byteCacheBytes).toBeGreaterThan(0);
    expect(settledStats.boardBaseBytes).toBeLessThanOrEqual(settledStats.boardBaseMaxBytes);
    expect(settledStats.ogBaseBytes).toBeLessThanOrEqual(settledStats.ogBaseMaxBytes);
    expect(settledStats.byteCacheBytes).toBeLessThanOrEqual(settledStats.byteCacheMaxBytes);
  }, 30_000);
});

/** A promise plus the handle to settle it from the test body. */
function deferred() {
  let resolve!: () => void;
  const promise = new Promise<void>((settle) => {
    resolve = settle;
  });
  return { promise, resolve };
}

/** Let queued slot hand-overs reach their waiters. */
const flushQueues = () => new Promise((settle) => setTimeout(settle, 0));

describe('the partner render lane', () => {
  // This file runs one shared slot and a public queue of one, so every slot the
  // partner lane takes or waits for shows up in the shared counters.

  it('runs one partner job at a time and holds at most one shared slot', async () => {
    const gates = Array.from({ length: 3 }, () => deferred());
    const started: number[] = [];
    const jobs = gates.map((gate, index) =>
      service.runOnPartnerRenderLane(async () => {
        started.push(index);
        await gate.promise;
      }),
    );
    await flushQueues();

    const during = service.getBoardRenderRuntimeStats();
    expect(started).toEqual([0]);
    expect(during.active).toBe(1);
    // The two partner jobs behind the first wait in their own lane, not the shared queue.
    expect(during.pending).toBe(0);
    expect(during.partnerActive).toBe(1);
    expect(during.partnerPending).toBe(2);
    expect(during.partnerWaitingForSharedSlot).toBe(false);

    for (const gate of gates) {
      gate.resolve();
    }
    await Promise.all(jobs);
    expect(started).toEqual([0, 1, 2]);
    const settled = service.getBoardRenderRuntimeStats();
    expect(settled.active).toBe(0);
    expect(settled.partnerActive).toBe(0);
    expect(settled.partnerPending).toBe(0);
  });

  it('lets public renders through first and keeps the public 503 threshold where it was', async () => {
    const order: string[] = [];
    const publicHolder = deferred();
    const holding = service.runOnRenderSemaphore(async () => {
      order.push('public-holder');
      await publicHolder.promise;
    });
    await flushQueues();

    const partnerGates = [deferred(), deferred()];
    const partnerJobs = partnerGates.map((gate, index) =>
      service.runOnPartnerRenderLane(async () => {
        order.push(`partner-${index}`);
        await gate.promise;
      }),
    );
    await flushQueues();

    const withPartnerQueued = service.getBoardRenderRuntimeStats();
    // Only the lane's head job waits for the shared slot; the other waits in its lane.
    expect(withPartnerQueued.pending).toBe(1);
    expect(withPartnerQueued.partnerWaitingForSharedSlot).toBe(true);
    expect(withPartnerQueued.partnerPending).toBe(1);

    // The queue of one still takes its one public render with a partner job waiting...
    const queuedPublic = service.runOnRenderSemaphore(async () => {
      order.push('public-queued');
    });
    expect(service.getBoardRenderRuntimeStats().pending).toBe(2);
    // ...and sheds the next one, exactly as it does with no partner load.
    expect(() => service.runOnRenderSemaphore(async () => undefined)).toThrow(service.RenderQueueSaturatedError);

    publicHolder.resolve();
    await holding;
    await queuedPublic;
    await flushQueues();
    // The queued public render took the freed slot ahead of the partner job.
    expect(order).toEqual(['public-holder', 'public-queued', 'partner-0']);
    expect(service.getBoardRenderRuntimeStats().partnerWaitingForSharedSlot).toBe(false);

    for (const gate of partnerGates) {
      gate.resolve();
    }
    await Promise.all(partnerJobs);
    expect(order).toEqual(['public-holder', 'public-queued', 'partner-0', 'partner-1']);
    const settled = service.getBoardRenderRuntimeStats();
    expect(settled.active).toBe(0);
    expect(settled.pending).toBe(0);
  });

  it('answers a full partner lane with the typed saturation error and leaves the public lane open', async () => {
    const gate = deferred();
    const limit = service.getBoardRenderRuntimeStats().partnerQueueLimit;
    expect(limit).toBe(8);
    // One running plus a full queue behind it.
    const jobs = Array.from({ length: limit + 1 }, () => service.runOnPartnerRenderLane(() => gate.promise));
    await flushQueues();
    expect(service.getBoardRenderRuntimeStats().partnerPending).toBe(limit);

    let saturation: unknown;
    try {
      // Throws before it enqueues, so there is no promise to await.
      void service.runOnPartnerRenderLane(async () => undefined);
    } catch (error) {
      saturation = error;
    }
    expect(saturation).toBeInstanceOf(service.PartnerRenderQueueSaturatedError);
    expect((saturation as InstanceType<typeof service.PartnerRenderQueueSaturatedError>).retryAfterSeconds).toBe(5);
    expect(service.PARTNER_RENDER_RETRY_AFTER_SECONDS).toBe(5);

    // A full partner lane takes no room from public renders: one may still queue.
    const publicRender = service.runOnRenderSemaphore(async () => 'public');

    gate.resolve();
    await Promise.all(jobs);
    await expect(publicRender).resolves.toBe('public');
    expect(service.getBoardRenderRuntimeStats().partnerPending).toBe(0);
  });

  it('keys partner bytes apart from public bytes and caches them in their own store', async () => {
    const partner = await import('../services/partner-render');
    partner.resetPartnerRenderCaches();
    const climb = {
      boardName: 'kilter' as const,
      layoutId: 1,
      sizeId: 10,
      setIds: [20, 1],
      frames: 'p1080r15p1202r12',
      mirrored: false,
    };
    const publicKeys = [true, false].flatMap((thumbnail) =>
      (['webp', 'png', 'jpeg'] as const).flatMap((format) =>
        (['light', 'dark'] as const).map((colorScheme) =>
          service.buildBoardRenderByteCacheKey({
            ...standardParams,
            thumbnail,
            format,
            colorScheme,
            renderMode: 'aura',
            fieldColor: colorScheme === 'dark' ? '#181225' : '#FFFFFF',
          }),
        ),
      ),
    );
    const partnerKeys = partner.PARTNER_IMAGE_PRESETS.flatMap((preset) =>
      (['webp', 'png', 'jpeg'] as const).flatMap((format) =>
        (['light', 'dark'] as const).map((theme) =>
          partner.buildPartnerImageCacheKey(
            partner.buildPartnerRenderRequest(
              { climb, card: { name: 'Floats Your Boat', grade: '6a/V3', angle: 40 } },
              { preset, format, theme },
            ),
          ),
        ),
      ),
    );

    for (const key of partnerKeys) {
      expect(key.startsWith('partner:')).toBe(true);
    }
    for (const key of publicKeys) {
      expect(key.startsWith('partner:')).toBe(false);
    }
    expect(new Set([...publicKeys, ...partnerKeys]).size).toBe(publicKeys.length + new Set(partnerKeys).size);

    const publicBytesBefore = service.getBoardRenderRuntimeStats().byteCacheBytes;
    const request = partner.buildPartnerRenderRequest(
      { climb, card: null },
      { preset: 'thumbnail', format: 'webp', theme: 'light' },
    );
    const first = await partner.renderPartnerImage(request);
    expect(first.cache).toBe('miss');
    expect(service.getBoardRenderRuntimeStats().byteCacheBytes).toBe(publicBytesBefore);
    expect(partner.getPartnerRenderStats().cacheBytes).toBeGreaterThan(0);
    expect(partner.peekPartnerImage(request)).toBe(first.image);
    partner.resetPartnerRenderCaches();
  }, 30_000);
});

describe('the board base shared by public and partner renders', () => {
  // `renderBoardPlane` builds its `boardBaseCache` key by hand because the key in
  // `pipeline.ts` is inline and that file is hashed into BOARD_RENDER_VERSION: a
  // shared builder there would turn over every public image URL. So the two keys
  // are pinned equal here instead: a partner render of a board the public path
  // has drawn must reuse its base, not fold a second copy.
  const boards = [
    { label: 'Kilter native', boardName: 'kilter', layoutId: 1, sizeId: 10, setIds: '1,20', thumbnail: false },
    { label: 'Kilter thumbnail', boardName: 'kilter', layoutId: 1, sizeId: 10, setIds: '1,20', thumbnail: true },
    {
      label: 'MoonBoard dark thumbnail',
      boardName: 'moonboard',
      layoutId: 2,
      sizeId: 1,
      setIds: '2,3,4',
      thumbnail: true,
      colorScheme: 'dark' as const,
    },
    { label: 'Tension native', boardName: 'tension', layoutId: 10, sizeId: 6, setIds: '12,13', thumbnail: false },
  ];
  const frames: Record<string, string> = {
    kilter: 'p1080r15p1202r12',
    moonboard: 'p50r42p82r43',
    tension: 'p561r6p685r8',
  };

  it.each(boards)(
    '$label: the partner plane reuses the base the public render folded',
    async (board) => {
      service.resetBoardRenderCaches();
      const colorScheme = board.colorScheme ?? 'light';
      await service.renderBoardImage({
        ...standardParams,
        boardName: board.boardName,
        layoutId: board.layoutId,
        sizeId: board.sizeId,
        setIds: board.setIds,
        frames: frames[board.boardName],
        thumbnail: board.thumbnail,
        renderMode: 'aura',
        colorScheme,
      });
      const afterPublic = service.getBoardRenderRuntimeStats().boardBaseBytes;
      expect(afterPublic).toBeGreaterThan(0);

      await service.renderBoardPlane({
        boardName: board.boardName,
        layoutId: board.layoutId,
        sizeId: board.sizeId,
        setIds: board.setIds,
        frames: frames[board.boardName],
        thumbnail: board.thumbnail,
        fieldColor: colorScheme === 'dark' ? '#181225' : '#FFFFFF',
        colorScheme,
        mirrored: false,
      });
      expect(service.getBoardRenderRuntimeStats().boardBaseBytes).toBe(afterPublic);
    },
    30_000,
  );
});
