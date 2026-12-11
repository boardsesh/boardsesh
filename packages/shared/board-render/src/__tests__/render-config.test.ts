import { describe, expect, it } from 'vitest';
import { HOLD_STATE_MAP } from '@boardsesh/board-constants/hold-states';
import {
  AURA_GLOW_TUNING,
  BOARDSESH_SMALL_HOLD_MAX_BOOST,
  DEFAULT_BOARDSESH_RENDER_SETTINGS,
  VEIL_SETTING_OPACITY,
} from '@boardsesh/board-look';
import { getBoardDetailsForBoard, resolveRenderMirrored } from '../board-details';
import { buildRenderConfig, THUMBNAIL_WIDTH } from '../render-config';
import type { RenderableBoardDetails } from '../types';

const kilterDetails = getBoardDetailsForBoard({
  board_name: 'kilter',
  layout_id: 1,
  size_id: 10,
  set_ids: [1, 20],
});

const baseParams = {
  boardName: 'kilter',
  boardDetails: kilterDetails,
  frames: 'p1080r15',
  boardStates: HOLD_STATE_MAP.kilter,
};

describe('buildRenderConfig', () => {
  it('renders the OG variant with the thumbnail stroke treatment at OG scale', () => {
    const { config, ogScale } = buildRenderConfig({ ...baseParams, thumbnail: false, isOgVariant: true });
    expect(config.thumbnail).toBe(true);
    // Kilter 12x12 (1080x1170 board units) fitted into the share-card family's
    // `full` art slot, 544x602. Width-limited: 544/1080 = 0.5037…, so the board
    // is drawn 544 wide.
    expect(ogScale).toBeCloseTo(544 / 1080, 4);
    expect(config.output_width).toBe(544);
  });

  it('renders plain thumbnails at THUMBNAIL_WIDTH', () => {
    const { config } = buildRenderConfig({ ...baseParams, thumbnail: true, isOgVariant: false });
    expect(config.thumbnail).toBe(true);
    expect(config.output_width).toBe(THUMBNAIL_WIDTH);
  });

  it('renders native requests without the thumbnail treatment at native width', () => {
    const { config, ogScale } = buildRenderConfig({ ...baseParams, thumbnail: false, isOgVariant: false });
    expect(config.thumbnail).toBe(false);
    expect(config.output_width).toBe(kilterDetails.boardWidth);
    expect(ogScale).toBeNull();
  });

  it('classic mode never carries a render_mode, veil, glyphs, mark_style, led_cover, or per-hold/role fields', () => {
    // Byte-identical to today's classic output: none of the boardsesh-mode
    // keys exist at all, even when boardsesh-only params are (incorrectly)
    // passed alongside a classic renderMode.
    const { config } = buildRenderConfig({
      ...baseParams,
      thumbnail: false,
      isOgVariant: false,
      glowFalloff: 'plateau',
      glyphs: true,
      fieldColor: '#181225',
      wallLightness: { mean: 0.541, coverage: 0.9 },
    });
    expect(config.render_mode).toBeUndefined();
    expect(config.veil).toBeUndefined();
    expect(config.glyphs).toBeUndefined();
    expect(config.glow_falloff).toBeUndefined();
    expect(config.mark_style).toBeUndefined();
    expect(config.glow).toBeUndefined();
    expect(config.fill).toBeUndefined();
    expect(config.led_cover).toBeUndefined();
    for (const hold of config.holds) {
      expect(hold.outline).toBeUndefined();
      expect(hold.led).toBeUndefined();
      expect(hold.silhouette_lightness).toBeUndefined();
    }
    for (const stateInfo of Object.values(config.hold_state_map)) {
      expect(stateInfo.role).toBeUndefined();
    }
  });

  it('always emits shape_size_multiplier: 1, in classic mode too (closes the web/OG drift from mobile)', () => {
    const { config } = buildRenderConfig({ ...baseParams, thumbnail: false, isOgVariant: false });
    expect(config.shape_size_multiplier).toBe(1);
  });
});

describe('buildRenderConfig — boardsesh mode', () => {
  // Synthetic, not a real board: hold 100 and 200 mirror each other, 300 is
  // unmirrored. Only 100 is lit, so 200 exercises the mirrored-partner rule
  // and 300 exercises "present on the board but not lit".
  const syntheticBoardDetails: RenderableBoardDetails = {
    board_name: 'kilter',
    boardWidth: 1080,
    boardHeight: 1350,
    images_to_holds: {},
    holdsData: [
      { id: 100, mirroredHoldId: 200, cx: 10, cy: 20, r: 5 },
      { id: 200, mirroredHoldId: 100, cx: 90, cy: 20, r: 5 },
      { id: 300, mirroredHoldId: null, cx: 50, cy: 50, r: 5 },
    ],
  };

  const boardseshParams = {
    boardName: 'kilter',
    boardDetails: syntheticBoardDetails,
    // Role 15 is FOOT on Kilter (see HOLD_STATE_MAP.kilter).
    frames: 'p100r15',
    boardStates: HOLD_STATE_MAP.kilter,
    thumbnail: false,
    isOgVariant: false,
    renderMode: 'aura' as const,
  };

  it('emits render_mode, glow_falloff (defaulted), and glyphs: off (defaulted)', () => {
    const { config } = buildRenderConfig(boardseshParams);
    expect(config.render_mode).toBe('aura');
    expect(config.glow_falloff).toBe('soft');
    expect(config.glyphs).toBe('off');
  });

  it('threads an explicit glow_falloff through, and honours the setting otherwise', () => {
    expect(buildRenderConfig({ ...boardseshParams, glowFalloff: 'plateau' }).config.glow_falloff).toBe('plateau');

    // `auraSettings` is an override surface, so a falloff set there has to
    // reach the renderer rather than being silently dropped for the default.
    const fromSettings = buildRenderConfig({ ...boardseshParams, auraSettings: { glowFalloff: 'plateau' } }).config;
    expect(fromSettings.glow_falloff).toBe('plateau');

    // The query param still wins when both are named.
    const both = buildRenderConfig({
      ...boardseshParams,
      glowFalloff: 'soft',
      auraSettings: { glowFalloff: 'plateau' },
    }).config;
    expect(both.glow_falloff).toBe('soft');
  });

  it('maps glyphs: true to "role"', () => {
    const { config } = buildRenderConfig({ ...boardseshParams, glyphs: true });
    expect(config.glyphs).toBe('role');
  });

  it('draws the shipped Aura look — the same glow bundle the app sends', () => {
    const { config } = buildRenderConfig(boardseshParams);
    expect(config.mark_style).toBe('glow');
    expect(config.fill).toEqual({ opacity: DEFAULT_BOARDSESH_RENDER_SETTINGS.fillOpacity });
    expect(config.glow).toEqual({
      reach_scale: 1,
      plateau_share: 0.4,
      disc_opacity: 0,
      small_hold_max_boost: BOARDSESH_SMALL_HOLD_MAX_BOOST,
      ...AURA_GLOW_TUNING,
    });
  });

  it('skips the glow bundle on thumbnails and fills the mark instead', () => {
    // A bare glow reads faint at ~76px, and the wider distance field the bundle
    // needs is ~2.5x the render for a difference invisible at 200px.
    const { config } = buildRenderConfig({ ...boardseshParams, thumbnail: true });
    expect(config.mark_style).toBe('glow-fill');
    expect(config.glow).toEqual({
      reach_scale: 1,
      plateau_share: 0.4,
      disc_opacity: 0,
      small_hold_max_boost: BOARDSESH_SMALL_HOLD_MAX_BOOST,
    });
  });

  it('takes the play view glow on an OG card, which is nothing like a 76px thumbnail', () => {
    const { config } = buildRenderConfig({ ...boardseshParams, isOgVariant: true });
    // The thumbnail flag is about stroke weight; the mark treatment is not.
    expect(config.thumbnail).toBe(true);
    expect(config.mark_style).toBe('glow');
    expect(config.glow).toMatchObject(AURA_GLOW_TUNING);
  });

  it('builds the Aura Outline look end to end: outline mark, tight soft glow, stroke alpha in fill', () => {
    const holdGeometry = { outlines: { 100: [1, 0, 0, 1, -1, 0] } };
    const { config } = buildRenderConfig({
      ...boardseshParams,
      holdGeometry,
      auraSettings: {
        markStyle: 'outline',
        holdShape: 'silhouette',
        glowFalloff: 'soft',
        glowReach: 0.5,
        fillOpacity: 0.9,
      },
    });
    expect(config.render_mode).toBe('aura');
    expect(config.mark_style).toBe('outline');
    expect(config.glow_falloff).toBe('soft');
    // `fill.opacity` is the outline stroke's alpha under this mark.
    expect(config.fill).toEqual({ opacity: 0.9 });
    expect(config.glow).toEqual({
      reach_scale: 0.5,
      plateau_share: 0.4,
      disc_opacity: 0,
      small_hold_max_boost: BOARDSESH_SMALL_HOLD_MAX_BOOST,
      ...AURA_GLOW_TUNING,
    });
    // The outline is drawn on the traced silhouette, so the outlines must ship.
    expect(config.holds.find((hold) => hold.id === 100)?.outline).toEqual([1, 0, 0, 1, -1, 0]);
  });

  it('washes the wall against a dark field, and not at all against a light one', () => {
    const wallLightness = { mean: 0.541, coverage: 0.9 };
    const dark = buildRenderConfig({ ...boardseshParams, fieldColor: '#181225', wallLightness }).config;
    expect(dark.veil).toEqual({ color: '#181225', opacity: VEIL_SETTING_OPACITY.strong });

    // Every board's wall is darker than the white field, so there is nothing to
    // quiet and the veil is omitted rather than sent at opacity 0.
    const light = buildRenderConfig({ ...boardseshParams, fieldColor: '#FFFFFF', wallLightness }).config;
    expect(light.veil).toBeUndefined();

    // No measurement is not a guess: an unmeasured wall gets no wash.
    const unmeasured = buildRenderConfig({ ...boardseshParams, fieldColor: '#181225' }).config;
    expect(unmeasured.veil).toBeUndefined();
  });

  it('withholds the silhouettes for Modern Classic, but keeps the LED covers', () => {
    const holdGeometry = { outlines: { 100: [1, 0, 0, 1, -1, 0] }, ledBright: { 100: [0.1, 0.2] as [number, number] } };
    const silhouette = buildRenderConfig({ ...boardseshParams, holdGeometry }).config;
    expect(silhouette.holds.find((hold) => hold.id === 100)?.outline).toEqual([1, 0, 0, 1, -1, 0]);

    const modernClassic = buildRenderConfig({
      ...boardseshParams,
      holdGeometry,
      auraSettings: { holdShape: 'circle' },
    }).config;
    expect(modernClassic.holds.find((hold) => hold.id === 100)?.outline).toBeUndefined();
    expect(modernClassic.holds.find((hold) => hold.id === 100)?.led).toEqual([0.1, 0.2]);
    expect(modernClassic.led_cover).toEqual({});
  });

  it('paints the Aura palette, not the classic one, when Aura is what was asked for', () => {
    // The regression this guards: `buildRenderConfig` applied the classic
    // `displayColor ?? color` rule whatever mode was requested, so a server
    // render asked for Aura came back in the colours the app shows only in
    // classic. MoonBoard's HAND is the loudest case — Aura draws it cyan and
    // classic draws it a near-black blue, so a swap is a different hue, not a
    // shade.
    const moonboardHand = HOLD_STATE_MAP.moonboard[43];
    const auraConfig = buildRenderConfig({
      ...boardseshParams,
      boardName: 'moonboard',
      boardStates: HOLD_STATE_MAP.moonboard,
    }).config;
    expect(auraConfig.hold_state_map[43].color).toBe(moonboardHand.boardseshDisplayColor);

    const classicConfig = buildRenderConfig({
      ...boardseshParams,
      boardName: 'moonboard',
      boardStates: HOLD_STATE_MAP.moonboard,
      renderMode: 'classic',
    }).config;
    expect(classicConfig.hold_state_map[43].color).toBe(moonboardHand.displayColor);
    expect(classicConfig.hold_state_map[43].color).not.toBe(auraConfig.hold_state_map[43].color);
  });

  it('moves only the roles that carry an Aura colour, and leaves the rest alone', () => {
    // The guard that the palette fix changed one rule, not every colour: a code
    // moves between modes exactly when it has a `boardseshDisplayColor`. On
    // Kilter that is the six product HANDs and nothing else — the Tycho
    // colour-mode codes and every STARTING/FINISH/FOOT must be identical.
    const aura = buildRenderConfig(boardseshParams).config;
    const classic = buildRenderConfig({ ...boardseshParams, renderMode: 'classic' }).config;
    for (const code of Object.keys(aura.hold_state_map)) {
      const auraColor = aura.hold_state_map[Number(code)].color;
      const classicColor = classic.hold_state_map[Number(code)].color;
      const override = HOLD_STATE_MAP.kilter[Number(code)]?.boardseshDisplayColor;
      if (override) {
        expect(auraColor, `kilter code ${code}`).toBe(override);
        expect(auraColor, `kilter code ${code}`).not.toBe(classicColor);
      } else {
        expect(auraColor, `kilter code ${code}`).toBe(classicColor);
      }
    }
  });

  it('lower-cases HoldStateInfo.name onto role, only for STARTING/HAND/FINISH/FOOT', () => {
    const { config } = buildRenderConfig(boardseshParams);
    // Kilter set 1/20 codes: 12 STARTING, 13 HAND, 14 FINISH, 15 FOOT, 36 HAND
    // (Tycho color-mode, still a HAND state) — all get role; there is no
    // AUX/ANY/NOT/OFF code in HOLD_STATE_MAP.kilter to assert the negative on
    // directly, so this only asserts the positive mapping is exact.
    expect(config.hold_state_map[12].role).toBe('starting');
    expect(config.hold_state_map[13].role).toBe('hand');
    expect(config.hold_state_map[14].role).toBe('finish');
    expect(config.hold_state_map[15].role).toBe('foot');
  });

  it('attaches outline/silhouette_lightness only to lit holds, and led to every bright-LED placement', () => {
    const { config } = buildRenderConfig({
      ...boardseshParams,
      holdGeometry: {
        outlines: { 100: [-1, -1, 1, -1, 1, 1, -1, 1], 300: [-1, -1, 1, -1, 1, 1, -1, 1] },
        ledBright: { 100: [0, -0.6], 300: [0, -0.6] },
        silhouetteLightness: { 100: 0.4, 300: 0.4 },
      },
    });
    const holdsById = new Map(config.holds.map((hold) => [hold.id, hold]));

    expect(holdsById.get(100)?.outline).toEqual([-1, -1, 1, -1, 1, 1, -1, 1]);
    expect(holdsById.get(100)?.led).toEqual([0, -0.6]);
    expect(holdsById.get(100)?.silhouette_lightness).toBe(0.4);

    // 300 is on the board and has geometry available, but is not lit in the
    // first frame AND sits beyond the 5r spill range of the lit hold — no
    // outline or lightness (nothing to draw), but its LED cover still goes
    // on: the art's bright pip must not read as a mark.
    expect(holdsById.get(300)?.outline).toBeUndefined();
    expect(holdsById.get(300)?.led).toEqual([0, -0.6]);
    expect(holdsById.get(300)?.silhouette_lightness).toBeUndefined();
  });

  it('attaches outline (only) to an unlit hold within spill range of a lit one', () => {
    // 5r = 25 board units around lit hold 100 at (10, 20): hold 200 at
    // (30, 20) is inside, hold 300 at (50, 50) is out. Without this the
    // renderer's `spill_boost` mask is provably empty — the effect that
    // brightens glow landing on neighbouring holds never had a silhouette
    // to brighten.
    const nearBoardDetails: RenderableBoardDetails = {
      ...syntheticBoardDetails,
      holdsData: [
        { id: 100, mirroredHoldId: null, cx: 10, cy: 20, r: 5 },
        { id: 200, mirroredHoldId: null, cx: 30, cy: 20, r: 5 },
        { id: 300, mirroredHoldId: null, cx: 50, cy: 50, r: 5 },
      ],
    };
    const { config } = buildRenderConfig({
      ...boardseshParams,
      boardDetails: nearBoardDetails,
      spillNeighbourOutlines: true,
      holdGeometry: {
        outlines: {
          100: [-1, -1, 1, -1, 1, 1, -1, 1],
          200: [-1, -1, 1, -1, 1, 1, -1, 1],
          300: [-1, -1, 1, -1, 1, 1, -1, 1],
        },
        silhouetteLightness: { 100: 0.4, 200: 0.4, 300: 0.4 },
      },
    });
    const holdsById = new Map(config.holds.map((hold) => [hold.id, hold]));

    expect(holdsById.get(200)?.outline).toEqual([-1, -1, 1, -1, 1, 1, -1, 1]);
    // The outline is all the spill needs — the lit-only extras stay lit-only.
    expect(holdsById.get(200)?.silhouette_lightness).toBeUndefined();
    expect(holdsById.get(300)?.outline).toBeUndefined();

    // Off by default: the OG path must not carry the extra polygons.
    const { config: withoutFlag } = buildRenderConfig({
      ...boardseshParams,
      boardDetails: nearBoardDetails,
      holdGeometry: { outlines: { 200: [-1, -1, 1, -1, 1, 1, -1, 1] } },
    });
    expect(withoutFlag.holds.find((hold) => hold.id === 200)?.outline).toBeUndefined();
  });

  it('spill range scales with the lit hold, so a small neighbour of a big hold still counts', () => {
    // Lit hold 100 has r 20 (range 100); the tiny unlit hold 200 sits 60 away
    // — outside its own 5r = 25 but well inside the lit hold's reach.
    const mixedBoardDetails: RenderableBoardDetails = {
      ...syntheticBoardDetails,
      holdsData: [
        { id: 100, mirroredHoldId: null, cx: 10, cy: 20, r: 20 },
        { id: 200, mirroredHoldId: null, cx: 70, cy: 20, r: 5 },
      ],
    };
    const { config } = buildRenderConfig({
      ...boardseshParams,
      boardDetails: mixedBoardDetails,
      spillNeighbourOutlines: true,
      holdGeometry: { outlines: { 200: [-1, -1, 1, -1, 1, 1, -1, 1] } },
    });
    expect(config.holds.find((hold) => hold.id === 200)?.outline).toEqual([-1, -1, 1, -1, 1, 1, -1, 1]);
  });

  it("also attaches geometry to a lit hold's mirroredHoldId partner", () => {
    const { config } = buildRenderConfig({
      ...boardseshParams,
      holdGeometry: { outlines: { 200: [-1, -1, 1, -1, 1, 1, -1, 1] } },
    });
    const holdsById = new Map(config.holds.map((hold) => [hold.id, hold]));

    // 200 is not itself lit, but is 100's mirror partner.
    expect(holdsById.get(200)?.outline).toEqual([-1, -1, 1, -1, 1, 1, -1, 1]);
  });

  it('renders boardsesh mode with no outlines when holdGeometry is not passed', () => {
    const { config } = buildRenderConfig(boardseshParams);
    expect(config.render_mode).toBe('aura');
    for (const hold of config.holds) {
      expect(hold.outline).toBeUndefined();
      expect(hold.led).toBeUndefined();
      expect(hold.silhouette_lightness).toBeUndefined();
    }
  });

  it("attaches the LED base plate ring to a lit hold, but never without the silhouette it's traced inside", () => {
    const outline = [-1, -1, 1, -1, 1, 1, -1, 1];
    const plate = [-0.6, -0.6, 0.6, -0.6, 0.6, 0.6, -0.6, 0.6];
    const { config } = buildRenderConfig({
      ...boardseshParams,
      // 100 is lit and traced; 200 is lit as 100's mirror partner but has no
      // outline, which is the shape a half-finished annotation takes; 300 is
      // traced but unlit.
      holdGeometry: { outlines: { 100: outline, 300: outline }, ledInner: { 100: plate, 200: plate, 300: plate } },
    });
    const holdsById = new Map(config.holds.map((hold) => [hold.id, hold]));

    expect(holdsById.get(100)?.led_inner).toEqual(plate);
    expect(holdsById.get(200)?.led_inner).toBeUndefined();
    expect(holdsById.get(300)?.led_inner).toBeUndefined();
    // And a board nobody has annotated carries no ring anywhere, which is
    // every shard shipping today.
    for (const hold of buildRenderConfig({ ...boardseshParams, holdGeometry: { outlines: { 100: outline } } }).config
      .holds) {
      expect(hold.led_inner).toBeUndefined();
    }
  });

  it('emits led_cover: {} only when holdGeometry.ledBright has entries', () => {
    expect(buildRenderConfig(boardseshParams).config.led_cover).toBeUndefined();
    expect(buildRenderConfig({ ...boardseshParams, holdGeometry: { ledBright: {} } }).config.led_cover).toBeUndefined();
    expect(
      buildRenderConfig({ ...boardseshParams, holdGeometry: { ledBright: { 100: [0, -0.6] } } }).config.led_cover,
    ).toEqual({});
  });
});

describe('buildRenderConfig — the Woods reach correction', () => {
  // The REAL Woods 8x10, not a synthetic board: the correction is keyed by
  // board name, so building it through the catalogue is what proves the key
  // matches the name this route is actually called with (issue #4971).
  const woodsDetails = getBoardDetailsForBoard({
    board_name: 'woods',
    layout_id: 1,
    size_id: 1,
    set_ids: [1],
  });
  const woodsParams = {
    boardName: woodsDetails.board_name,
    boardDetails: woodsDetails,
    frames: `p${woodsDetails.holdsData[0].id}r2`,
    boardStates: HOLD_STATE_MAP.woods,
    thumbnail: false,
    isOgVariant: false,
    renderMode: 'aura' as const,
  };

  it('sends the wider Woods reach from the server, so a web render matches the app', () => {
    // Both renderers build their config through `buildAuraRenderFields`, so
    // this number and the mobile hook's are the same number by construction —
    // what this pins is that this caller passes the board along at all. Without
    // it a Woods OG card or web render would keep the tight glow while the app
    // drew the wide one.
    const { config } = buildRenderConfig(woodsParams);
    expect(config.glow).toEqual({
      reach_scale: 1.2,
      plateau_share: 0.4,
      disc_opacity: 0,
      small_hold_max_boost: BOARDSESH_SMALL_HOLD_MAX_BOOST,
      ...AURA_GLOW_TUNING,
    });
    // The reach is the ONLY thing that moves: same curve, same brightness,
    // same fill and mark as every other board.
    expect(config.glow_falloff).toBe('soft');
    expect(config.mark_style).toBe('glow');
    expect(config.fill).toEqual({ opacity: DEFAULT_BOARDSESH_RENDER_SETTINGS.fillOpacity });
  });

  it('multiplies an overridden Glow reach instead of overwriting it', () => {
    const { config } = buildRenderConfig({ ...woodsParams, auraSettings: { glowReach: 1.5 } });
    expect(config.glow?.reach_scale).toBeCloseTo(1.8, 10);
  });

  it('leaves classic Woods renders untouched', () => {
    // Classic carries no glow block at all, so a per-board reach cannot reach
    // the drawing every cached classic PNG was made from.
    const { config } = buildRenderConfig({ ...woodsParams, renderMode: 'classic' });
    expect(config.glow).toBeUndefined();
    expect(config.render_mode).toBeUndefined();
  });

  it('leaves every other board on the shared reach', () => {
    for (const [boardName, details] of [
      ['kilter', kilterDetails],
      ['moonboard', getBoardDetailsForBoard({ board_name: 'moonboard', layout_id: 1, size_id: 1, set_ids: [1] })],
    ] as const) {
      const { config } = buildRenderConfig({
        boardName,
        boardDetails: details,
        // The reach is a board-level field; nothing about it reads the climb.
        frames: '',
        boardStates: HOLD_STATE_MAP[boardName],
        thumbnail: false,
        isOgVariant: false,
        renderMode: 'aura',
      });
      expect(config.glow?.reach_scale, boardName).toBe(1);
    }
  });
});

describe('OG hold emphasis', () => {
  it('draws lit holds larger on a card than in the app', () => {
    // Nobody sees a card at 1200x630: a search engine crops it square and
    // renders it at ~110px, which leaves an individual hold about two pixels.
    const aura = { ...baseParams, renderMode: 'aura' as const, thumbnail: false };
    const { config: card } = buildRenderConfig({ ...aura, isOgVariant: true });
    const { config: app } = buildRenderConfig({ ...aura, isOgVariant: false });

    expect(card.shape_size_multiplier ?? 1).toBeGreaterThan(app.shape_size_multiplier ?? 1);
    expect(card.stroke_width_multiplier ?? 1).toBeGreaterThan(app.stroke_width_multiplier ?? 1);
    expect(card.glow?.reach_scale ?? 0).toBeGreaterThan(app.glow?.reach_scale ?? 0);
  });

  it(`stays inside the renderer's multiplier clamp`, () => {
    // The Rust core clamps both to 0.5-2.0; a value outside it is silently
    // pulled back, so the constant would stop meaning what it says.
    const { config } = buildRenderConfig({
      ...baseParams,
      renderMode: 'aura' as const,
      thumbnail: false,
      isOgVariant: true,
    });

    for (const multiplier of [config.shape_size_multiplier ?? 1, config.stroke_width_multiplier ?? 1]) {
      expect(multiplier).toBeGreaterThanOrEqual(0.5);
      expect(multiplier).toBeLessThanOrEqual(2);
    }
  });

  it(`multiplies the look's reach rather than replacing it`, () => {
    const aura = { ...baseParams, renderMode: 'aura' as const, thumbnail: false, isOgVariant: true };
    const { config: standard } = buildRenderConfig(aura);
    const { config: reachy } = buildRenderConfig({ ...aura, auraSettings: { glowReach: 1.5 } });

    expect(reachy.glow?.reach_scale ?? 0).toBeGreaterThan(standard.glow?.reach_scale ?? 0);
  });
});

describe('mirrored renders', () => {
  // Tension holds 1 and 2 are each other's mirror partners.
  const tensionDetails = getBoardDetailsForBoard({
    board_name: 'tension',
    layout_id: 9,
    size_id: 1,
    set_ids: [8, 9, 10, 11],
  });
  const tensionParams = {
    boardName: 'tension',
    boardDetails: tensionDetails,
    frames: 'p1r42',
    boardStates: HOLD_STATE_MAP.tension,
    thumbnail: false,
    isOgVariant: false,
  };

  it('draws as set unless asked, exactly as before the param existed', () => {
    // The version projection probes without `mirrored`. If the default config
    // changed in any field, BOARD_RENDER_VERSION would move with it.
    for (const renderMode of [undefined, 'aura' as const]) {
      const omitted = buildRenderConfig({ ...tensionParams, renderMode });
      const explicit = buildRenderConfig({ ...tensionParams, renderMode, mirrored: false });
      expect(omitted.config.mirrored).toBe(false);
      expect(omitted).toEqual(explicit);
    }
  });

  it('passes mirrored through to the renderer and changes nothing else', () => {
    for (const renderMode of [undefined, 'aura' as const]) {
      const asSet = buildRenderConfig({ ...tensionParams, renderMode });
      const mirrored = buildRenderConfig({ ...tensionParams, renderMode, mirrored: true });
      expect(mirrored.config.mirrored).toBe(true);
      expect({ ...mirrored, config: { ...mirrored.config, mirrored: false } }).toEqual(asSet);
    }
  });

  it.each([
    { boardName: 'tension', layoutId: 9, expected: true },
    { boardName: 'tension', layoutId: 10, expected: true },
    // Tension layout 11 has no mirror partners.
    { boardName: 'tension', layoutId: 11, expected: false },
    { boardName: 'decoy', layoutId: 2, expected: true },
    { boardName: 'woods', layoutId: 1, expected: true },
    { boardName: 'kilter', layoutId: 1, expected: false },
    { boardName: 'kilter', layoutId: 8, expected: false },
    { boardName: 'moonboard', layoutId: 2, expected: false },
    { boardName: 'spray', layoutId: 1, expected: false },
  ])(
    "applies a tick's mirrored flag on $boardName layout $layoutId: $expected",
    ({ boardName, layoutId, expected }) => {
      expect(resolveRenderMirrored({ boardName, layoutId, mirrored: true })).toBe(expected);
    },
  );

  it.each([false, null, undefined])('never mirrors a tick whose flag is %s', (mirrored) => {
    expect(resolveRenderMirrored({ boardName: 'tension', layoutId: 9, mirrored })).toBe(false);
  });
});
