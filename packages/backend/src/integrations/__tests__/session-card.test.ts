import { afterEach, describe, expect, it, vi } from 'vite-plus/test';
import sharp from 'sharp';
import type { PersonalSessionExportSnapshot } from '../personal-session-export';

const renderer = vi.hoisted(() => ({ renderArt: vi.fn(), available: vi.fn() }));
vi.mock('../../services/board-render', async (original) => ({
  ...(await original<typeof import('../../services/board-render')>()),
  renderSessionCardArt: renderer.renderArt,
  ensureBoardRendererAvailable: renderer.available,
}));

import { RenderQueueSaturatedError } from '../../services/board-render';
import {
  SESSION_CARD_ART_DEADLINE_MS,
  SessionCardBusyError,
  renderPersonalSessionCard,
  sessionCardLayers,
} from '../session-card';
import type { CardRepMark, CardWorkoutBlock } from '../session-card-model';

const v1: PersonalSessionExportSnapshot = {
  activity: {
    name: 'Kilter session — 3 sends',
    description: '3 sends',
    startDateLocal: '2026-12-05T18:30:00',
    elapsedSeconds: 3600,
  },
  summary: {
    sessionId: 'card',
    boardLabel: 'Kilter',
    startedAt: '2026-12-05T07:30:00.000Z',
    durationSeconds: 3600,
    sends: 3,
    flashes: 1,
    attempts: 7,
    hardestClimb: { name: 'Old card climb', grade: '6b/V4' },
    gradeDistribution: [{ grade: '6b/V4', count: 3 }],
    workout: null,
  },
};

const v2: PersonalSessionExportSnapshot = {
  ...v1,
  summary: {
    ...v1.summary,
    board: {
      boardType: 'kilter',
      configLine: 'Kilter · Original 12×12 · 40°',
      boardName: 'Back Room Kilter',
      gymName: 'Example Bouldering',
      otherBoardCount: 0,
    },
    featured: {
      reason: 'hardest',
      name: 'Featured climb',
      grade: '8a+/V12',
      tries: 4,
      workoutPlace: null,
      art: null,
    },
    workoutBlocks: null,
    sendDots: [{ grade: '6b/V4', flash: true }],
    freeSends: [],
    freeSendCount: 0,
  },
};

const block = (overrides: Partial<CardWorkoutBlock>): CardWorkoutBlock => ({
  kind: 'fourByFour',
  title: '4x4 at V4',
  kindName: '4x4',
  targetGrade: 'V4',
  isWarmUp: false,
  isCoolDown: false,
  repsPerSet: 4,
  climbs: [],
  ...overrides,
});

describe('session card v2 layout', () => {
  it('names the board and its gym on one line, and the config under it', async () => {
    const { svg, artBox } = await sessionCardLayers(v2, 'square');
    expect(svg).toContain('Back Room Kilter');
    expect(svg).toContain(' at Example Bouldering');
    expect(svg).toContain('Kilter · Original 12×12 · 40°');
    // 30 pt name at baseline 644: the art stops 26 px above its cap top.
    expect(artBox).toEqual({ left: 56, top: 48, width: 968, height: 597 - 48 });
  });

  it('keeps the config line alone, and the art taller, when the board has no public name', async () => {
    const { svg, artBox } = await sessionCardLayers(
      { ...v2, summary: { ...v2.summary, board: { ...v2.summary.board!, boardName: null, gymName: 'Hidden' } } },
      'square',
    );
    expect(svg).not.toContain('Hidden');
    expect(artBox.top + artBox.height).toBe(628);
  });

  it('never cuts the V-grade; the climb name gives way instead', async () => {
    const longName = 'A climb with a really very long name that has to give way somewhere on the card';
    const { svg } = await sessionCardLayers(
      { ...v2, summary: { ...v2.summary, featured: { ...v2.summary.featured!, name: longName } } },
      'square',
    );
    expect(svg).toContain('>V12<');
    expect(svg).not.toContain(longName);
    expect(svg).toMatch(/A climb with a really[^<]*…/);
  });

  it('says the project took its tries, and zero-send sessions count tries instead', async () => {
    const projecting = await sessionCardLayers(
      {
        ...v2,
        summary: {
          ...v2.summary,
          sends: 0,
          flashes: 0,
          attempts: 18,
          featured: { ...v2.summary.featured!, reason: 'projecting' },
        },
      },
      'square',
    );
    expect(projecting.svg).toContain('Projecting');
    expect(projecting.svg).toContain(' tries');
    const project = await sessionCardLayers(
      { ...v2, summary: { ...v2.summary, featured: { ...v2.summary.featured!, reason: 'projectSent', tries: 9 } } },
      'square',
    );
    expect(project.svg).toContain('Project sent on try 9');
  });

  it('draws a 4x4 as one bar per rep, then the other blocks and free sends on one line', async () => {
    const sets: CardRepMark[][] = [
      ['send', 'send', 'send', 'send'],
      ['send', 'attempt', 'send', 'unlogged'],
    ];
    const { svg } = await sessionCardLayers(
      {
        ...v2,
        summary: {
          ...v2.summary,
          featured: { ...v2.summary.featured!, workoutPlace: '4x4 set 2, 2 of 4 reps' },
          workoutBlocks: [
            block({
              kind: 'warmUp',
              title: 'Warm-up',
              kindName: 'Warm-up',
              isWarmUp: true,
              repsPerSet: null,
              climbs: [{ grade: 'V1', difficulty: 11, reps: ['flash'] }],
            }),
            block({ climbs: sets.map((reps) => ({ grade: 'V4', difficulty: 18, reps })) }),
          ],
          freeSends: [{ grade: '7a/V6', flash: false }],
          freeSendCount: 1,
        },
      },
      'square',
    );
    expect(svg).toContain('Hardest send · 4x4 set 2, 2 of 4 reps');
    expect(svg).toContain('4x4 at V4');
    expect(svg).toContain(' of 8 reps');
    expect(svg.match(/fill="#7855FF"/g)).toHaveLength(6);
    expect(svg).toContain('Warm-up 1/1');
    expect(svg).toContain('Then 1 more send');
  });

  it('drops whole items from a crowded extras line, never part of a grade', async () => {
    const extraBlocks = ['V3', 'V5', 'V7', 'V9', 'V11', 'V13'].map((grade) =>
      block({
        kind: 'pyramid',
        title: `Pyramid at ${grade} with a long name`,
        kindName: 'Pyramid',
        repsPerSet: null,
        climbs: [{ grade, difficulty: null, reps: ['send'] }],
      }),
    );
    const { svg } = await sessionCardLayers(
      {
        ...v2,
        summary: {
          ...v2.summary,
          workoutBlocks: [block({ climbs: [{ grade: 'V4', difficulty: 18, reps: ['send'] }] }), ...extraBlocks],
        },
      },
      'square',
    );
    expect(svg).toContain('Pyramid at V3 with a long name 1/1');
    expect(svg).not.toContain('Pyramid at V13');
    expect(svg).not.toMatch(/V…|V\d*…/);
  });

  it('draws a pyramid as one column per climb', async () => {
    const climbs = ['V2', 'V3', 'V4', 'V5', 'V4', 'V3', 'V2'].map((grade, index) => ({
      grade,
      difficulty: null,
      reps: [index === 3 ? 'attempt' : 'send'] as CardRepMark[],
    }));
    const { svg } = await sessionCardLayers(
      {
        ...v2,
        summary: {
          ...v2.summary,
          workoutBlocks: [
            block({ kind: 'pyramid', title: 'Pyramid at V5', kindName: 'Pyramid', repsPerSet: null, climbs }),
          ],
        },
      },
      'square',
    );
    expect(svg).toContain(' of 7 climbs');
    expect(svg.match(/fill="#7855FF"/g)).toHaveLength(6);
    expect(svg.match(/stroke="#A9A2B6"/g)).toHaveLength(1);
  });

  it('shifts everything for the Story and adds the send dots', async () => {
    const { svg, height, artBox } = await sessionCardLayers(v2, 'story');
    expect(height).toBe(1920);
    expect(artBox.top).toBe(310);
    expect(svg).toContain('<circle');
  });
});

describe('renderPersonalSessionCard', () => {
  const withArt: PersonalSessionExportSnapshot = {
    ...v2,
    summary: {
      ...v2.summary,
      featured: {
        ...v2.summary.featured!,
        art: {
          boardName: 'kilter',
          layoutId: 1,
          sizeId: 10,
          setIds: [1, 20],
          angle: 40,
          frames: 'p1r1',
          mirrored: false,
        },
      },
    },
  };
  const decode = (dataUrl: string) => Buffer.from(dataUrl.slice('data:image/png;base64,'.length), 'base64');

  afterEach(() => {
    renderer.renderArt.mockReset();
    renderer.available.mockReset();
  });

  it('draws a stored v1 snapshot as the first card, square or centred on a Story', async () => {
    const square = await renderPersonalSessionCard(v1);
    const story = await renderPersonalSessionCard(v1, 'story');
    expect(await sharp(decode(square)).metadata()).toMatchObject({ width: 1080, height: 1080 });
    expect(await sharp(decode(story)).metadata()).toMatchObject({ width: 1080, height: 1920 });
  });

  it('draws a card with no board art without touching the renderer', async () => {
    const dataUrl = await renderPersonalSessionCard(v2);
    const png = Buffer.from(dataUrl.slice('data:image/png;base64,'.length), 'base64');
    expect(await sharp(png).metadata()).toMatchObject({ width: 1080, height: 1080, format: 'png' });
    expect(renderer.renderArt).not.toHaveBeenCalled();
  });

  it('keeps the card, with the plain panel, when the board render fails', async () => {
    renderer.available.mockResolvedValue(true);
    renderer.renderArt.mockRejectedValue(new Error('wasm trap'));
    const png = decode(await renderPersonalSessionCard(withArt));
    expect(await sharp(png).metadata()).toMatchObject({ width: 1080, height: 1080, format: 'png' });
    expect(renderer.renderArt).toHaveBeenCalledOnce();
  });

  it('keeps the card when the renderer never starts', async () => {
    renderer.available.mockResolvedValue(false);
    const png = decode(await renderPersonalSessionCard(withArt));
    expect(await sharp(png).metadata()).toMatchObject({ width: 1080, height: 1080 });
    expect(renderer.renderArt).not.toHaveBeenCalled();
  });

  it('asks the climber to retry only when the render queue is full', async () => {
    renderer.available.mockResolvedValue(true);
    renderer.renderArt.mockRejectedValue(new RenderQueueSaturatedError());
    await expect(renderPersonalSessionCard(withArt)).rejects.toBeInstanceOf(SessionCardBusyError);
  });

  it(
    'draws the panel after the deadline, and cancels the render still waiting for its slot',
    async () => {
      renderer.available.mockResolvedValue(true);
      let signal: AbortSignal | undefined;
      renderer.renderArt.mockImplementation(
        (_art: unknown, _box: unknown, _radius: unknown, abortSignal: AbortSignal) => {
          signal = abortSignal;
          return new Promise(() => undefined);
        },
      );
      const startedAt = performance.now();
      const png = decode(await renderPersonalSessionCard(withArt));
      expect(performance.now() - startedAt).toBeGreaterThanOrEqual(SESSION_CARD_ART_DEADLINE_MS - 50);
      expect(performance.now() - startedAt).toBeLessThan(SESSION_CARD_ART_DEADLINE_MS + 2000);
      expect(await sharp(png).metadata()).toMatchObject({ width: 1080, height: 1080 });
      expect(signal?.aborted).toBe(true);
    },
    SESSION_CARD_ART_DEADLINE_MS + 10_000,
  );
});
