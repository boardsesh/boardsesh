/**
 * Renders the Strava session card from synthetic snapshots through the real
 * renderer, for docs/images/strava/session-card-example.png and for eyeballing
 * layout changes. No database: every number and name below is made up, and the
 * climbs are public Kilter catalogue climbs.
 *
 *   cd packages/backend && vp exec tsx src/scripts/render-session-card-example.ts <output-dir>
 */
import { mkdir, writeFile } from 'node:fs/promises';
import { join, resolve } from 'node:path';
import { initBoardRenderer } from '../services/board-render';
import { renderPersonalSessionCard, type SessionCardFormat } from '../integrations/session-card';
import type { PersonalSessionExportSnapshot } from '../integrations/personal-session-export';
import type { CardRepMark } from '../integrations/session-card-model';

const LITTLE_SQUEEZE =
  'p1134r12p1147r12p1202r13p1232r13p1287r13p1301r13p1338r13p1368r14p1389r14p1457r15p1469r15p1478r15p1496r15p1505r15p1541r15';

const sends: { grade: string; flash: boolean }[] = [
  { grade: '5c/V2', flash: true },
  { grade: '5c/V2', flash: false },
  { grade: '6a/V3', flash: true },
  { grade: '6a+/V3', flash: true },
  { grade: '6a/V3', flash: false },
  { grade: '6b/V4', flash: true },
  { grade: '6b/V4', flash: false },
  { grade: '6b+/V4', flash: false },
  { grade: '6b+/V4', flash: false },
  { grade: '6c/V5', flash: true },
  { grade: '6c/V5', flash: true },
  { grade: '6c+/V5', flash: false },
  { grade: '6c+/V5', flash: false },
  { grade: '7a/V6', flash: false },
];

const base: PersonalSessionExportSnapshot = {
  activity: {
    name: 'Kilter session — 14 sends',
    description: '14 sends · 6 flashes · 32 total tries',
    startDateLocal: '2026-12-05T18:30:00',
    elapsedSeconds: 5400,
  },
  summary: {
    sessionId: 'example',
    boardLabel: 'Kilter',
    startedAt: '2026-12-05T07:30:00.000Z',
    durationSeconds: 5400,
    sends: 14,
    flashes: 6,
    attempts: 32,
    hardestClimb: { name: 'The Little Squeeze', grade: '7a/V6' },
    gradeDistribution: [],
    workout: null,
    board: {
      boardType: 'kilter',
      configLine: 'Kilter · Original 12×12 · 40°',
      boardName: 'Back Room Kilter',
      gymName: 'Example Bouldering',
      otherBoardCount: 0,
    },
    featured: {
      reason: 'personalBest',
      name: 'The Little Squeeze',
      grade: '7a/V6',
      tries: 3,
      workoutPlace: null,
      art: {
        boardName: 'kilter',
        layoutId: 1,
        sizeId: 10,
        setIds: [1, 20],
        angle: 40,
        frames: LITTLE_SQUEEZE,
        mirrored: false,
      },
    },
    workoutBlocks: null,
    sendDots: sends,
    freeSends: [],
    freeSendCount: 0,
  },
};

const set = (...reps: CardRepMark[]) => ({ grade: 'V4', difficulty: 18, reps });
const workout: PersonalSessionExportSnapshot = {
  ...base,
  summary: {
    ...base.summary,
    featured: { ...base.summary.featured!, reason: 'hardest', tries: 3, workoutPlace: null },
    workoutBlocks: [
      {
        kind: 'warmUp',
        title: 'Warm-up',
        kindName: 'Warm-up',
        targetGrade: null,
        isWarmUp: true,
        isCoolDown: false,
        repsPerSet: null,
        climbs: [1, 2, 3, 4].map(() => ({ grade: 'V2', difficulty: 14, reps: ['flash'] as CardRepMark[] })),
      },
      {
        kind: 'fourByFour',
        title: '4x4 at V4',
        kindName: '4x4',
        targetGrade: 'V4',
        isWarmUp: false,
        isCoolDown: false,
        repsPerSet: 4,
        climbs: [
          set('send', 'send', 'send', 'send'),
          set('send', 'send', 'send', 'send'),
          set('send', 'attempt', 'send', 'send'),
          set('send', 'attempt', 'attempt', 'unlogged'),
        ],
      },
      {
        kind: 'warmUp',
        title: 'Cool-down',
        kindName: 'Cool-down',
        targetGrade: null,
        isWarmUp: false,
        isCoolDown: true,
        repsPerSet: null,
        climbs: [
          { grade: 'V2', difficulty: 14, reps: ['send'] },
          { grade: 'V1', difficulty: 12, reps: ['send'] },
          { grade: 'V0', difficulty: 10, reps: ['unlogged'] },
        ],
      },
    ],
    freeSends: [
      { grade: '6c/V5', flash: true },
      { grade: '7a/V6', flash: false },
    ],
    freeSendCount: 2,
  },
};

const noName: PersonalSessionExportSnapshot = {
  ...base,
  summary: { ...base.summary, board: { ...base.summary.board!, boardName: null, gymName: null } },
};

const longNames: PersonalSessionExportSnapshot = {
  ...base,
  summary: {
    ...base.summary,
    board: {
      ...base.summary.board!,
      boardName: 'Back Room Kilter, Competition Wall',
      gymName: 'Northside Bouldering and Training Centre',
    },
    featured: {
      ...base.summary.featured!,
      name: 'A climb with a really very long name that has to give way somewhere',
    },
  },
};

const examples: [string, PersonalSessionExportSnapshot, SessionCardFormat][] = [
  ['session-card-example', base, 'square'],
  ['session-card-story', base, 'story'],
  ['session-card-workout', workout, 'square'],
  ['session-card-no-name', noName, 'square'],
  ['session-card-long-names', longNames, 'square'],
];

const outputDir = resolve(process.argv[2] ?? '.');
await mkdir(outputDir, { recursive: true });
await initBoardRenderer();
for (const [name, snapshot, format] of examples) {
  const startedAt = performance.now();
  const dataUrl = await renderPersonalSessionCard(snapshot, format);
  const png = Buffer.from(dataUrl.slice('data:image/png;base64,'.length), 'base64');
  await writeFile(join(outputDir, `${name}.png`), png);
  process.stdout.write(
    `${name}.png ${Math.round(png.byteLength / 1024)} KB in ${Math.round(performance.now() - startedAt)} ms\n`,
  );
}
process.exit(0);
