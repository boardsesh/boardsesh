import sharp from 'sharp';
import {
  OG_FAMILY_GROUND,
  OG_FAMILY_ICON_PATH,
  OG_FAMILY_MUTED,
  OG_FAMILY_WHITE,
  ogFamilyGradeColor,
} from '@boardsesh/board-render/og-family';
import { escapePangoMarkup } from '@boardsesh/board-render/validation';
import {
  RenderQueueSaturatedError,
  ensureBoardRendererAvailable,
  renderSessionCardArt,
  type SessionCardArtTile,
} from '../services/board-render';
import type { PersonalSessionExportSnapshot, SessionCardFeatured, SessionCardSendDot } from './personal-session-export';
import type { CardRepMark, CardWorkoutBlock } from './session-card-model';
import { logger } from '../utils/logger';

const CARD_SIZE = 1080;
const STORY_HEIGHT = 1920;
const TEXT_LIMIT = 160;

/** Square for the Strava post; Story (9:16) for Instagram and the camera roll. */
export type SessionCardFormat = 'square' | 'story';

function text(input: string, maximum = TEXT_LIMIT): string {
  return escapePangoMarkup(plain(input, maximum));
}

/** One line of untrusted text, control characters out, bounded in code points. Not escaped. */
function plain(input: string, maximum = TEXT_LIMIT): string {
  const normalized = input
    .replace(/[\p{Cc}\p{Cf}]/gu, ' ')
    .replace(/\s+/g, ' ')
    .trim();
  const characters = Array.from(normalized);
  return characters.length > maximum ? `${characters.slice(0, maximum - 1).join('')}…` : normalized;
}

function countLabel(count: number): string {
  return new Intl.NumberFormat('en-US', { notation: count >= 10_000 ? 'compact' : 'standard' }).format(count);
}

function durationLabel(seconds: number): string {
  const minutes = Math.max(1, Math.round(seconds / 60));
  return minutes < 60 ? `${minutes}m` : `${Math.floor(minutes / 60)}h${minutes % 60 ? ` ${minutes % 60}m` : ''}`;
}

/**
 * The first card (v1), kept for snapshots stored before the v2 fields: a stored
 * snapshot always draws the card it was made with. Fixed local SVG primitives
 * only. User strings never become markup, styles or URLs.
 */
export function personalSessionCardSvg({ summary, activity }: PersonalSessionExportSnapshot): string {
  const visibleGrades = summary.gradeDistribution.slice(-7);
  const hiddenGrades = summary.gradeDistribution.slice(0, -7);
  const chartGrades = hiddenGrades.length
    ? [{ grade: 'Other', count: hiddenGrades.reduce((sum, row) => sum + row.count, 0) }, ...visibleGrades]
    : visibleGrades;
  const highestCount = Math.max(1, ...chartGrades.map((row) => row.count));
  const slotWidth = 880 / Math.max(1, chartGrades.length);
  const bars = chartGrades
    .map((row, index) => {
      const center = 100 + slotWidth * (index + 0.5);
      const width = Math.min(78, slotWidth - 22);
      const height = (row.count / highestCount) * 142;
      const color = ogFamilyGradeColor(row.grade.split('/')[0]);
      return `<rect x="${center - width / 2}" y="${826 - height}" width="${width}" height="${height}" rx="10" fill="${color}"/>
        <text x="${center}" y="${811 - height}" text-anchor="middle" font-size="26" font-weight="700" fill="${OG_FAMILY_WHITE}">${text(countLabel(row.count))}</text>
        <text x="${center}" y="864" text-anchor="middle" font-size="22" fill="${OG_FAMILY_MUTED}">${text(row.grade, 12)}</text>`;
    })
    .join('');
  const hardest = summary.hardestClimb;
  const hardestGrade = hardest?.grade ?? '—';
  const hardestName = hardest ? `Hardest send · ${hardest.name}` : 'Your logged attempts';
  const subtitle = summary.workout?.title ?? 'Your climbing session';
  const date = activity.startDateLocal.slice(0, 10);
  return `<svg xmlns="http://www.w3.org/2000/svg" width="${CARD_SIZE}" height="${CARD_SIZE}" viewBox="0 0 ${CARD_SIZE} ${CARD_SIZE}">
    <defs>
      <clipPath id="title"><rect x="64" y="128" width="952" height="72"/></clipPath>
      <clipPath id="subtitle"><rect x="64" y="200" width="952" height="40"/></clipPath>
      <clipPath id="hardest"><rect x="64" y="914" width="952" height="48"/></clipPath>
      <clipPath id="hardest-grade"><rect x="704" y="505" width="312" height="62"/></clipPath>
    </defs>
    <rect width="1080" height="1080" fill="${OG_FAMILY_GROUND}"/>
    <circle cx="1090" cy="120" r="380" fill="${OG_FAMILY_WHITE}" opacity="0.025"/>
    <circle cx="1090" cy="120" r="245" fill="${OG_FAMILY_WHITE}" opacity="0.025"/>
    <g font-family="Noto Sans, sans-serif">
      <text x="64" y="88" font-size="38" font-weight="800" fill="${OG_FAMILY_WHITE}">Boardsesh</text>
      <text x="1016" y="84" text-anchor="end" font-size="20" letter-spacing="3" fill="${OG_FAMILY_MUTED}">CLIMBING SESSION</text>
      <text x="64" y="183" font-size="52" font-weight="700" fill="${OG_FAMILY_WHITE}" clip-path="url(#title)">${text(summary.boardLabel, 28)}</text>
      <text x="64" y="229" font-size="25" fill="${OG_FAMILY_MUTED}" clip-path="url(#subtitle)">${text(subtitle, 56)}</text>
      <text x="60" y="413" font-size="164" font-weight="800" fill="${OG_FAMILY_WHITE}">${text(countLabel(summary.sends))}</text>
      <text x="64" y="462" font-size="30" fill="${OG_FAMILY_MUTED}">${summary.sends === 1 ? 'SEND' : 'SENDS'}</text>
      <text x="64" y="555" font-size="45" font-weight="700" fill="${OG_FAMILY_WHITE}">${text(durationLabel(summary.durationSeconds))}</text>
      <text x="64" y="591" font-size="22" fill="${OG_FAMILY_MUTED}">DURATION</text>
      <text x="384" y="555" font-size="45" font-weight="700" fill="${OG_FAMILY_WHITE}">${text(countLabel(summary.flashes))}</text>
      <text x="384" y="591" font-size="22" fill="${OG_FAMILY_MUTED}">${summary.flashes === 1 ? 'FLASH' : 'FLASHES'}</text>
      <text x="704" y="555" font-size="${hardestGrade.length > 10 ? 30 : 45}" font-weight="700" fill="${OG_FAMILY_WHITE}" clip-path="url(#hardest-grade)">${text(hardestGrade, 18)}</text>
      <text x="704" y="591" font-size="22" fill="${OG_FAMILY_MUTED}">HARDEST</text>
      <rect x="64" y="632" width="952" height="268" rx="24" fill="${OG_FAMILY_WHITE}" opacity="0.04"/>
      ${bars || `<text x="540" y="777" text-anchor="middle" font-size="28" fill="${OG_FAMILY_MUTED}">No graded sends recorded</text>`}
      <text x="64" y="950" font-size="26" fill="${OG_FAMILY_WHITE}" clip-path="url(#hardest)">${text(hardestName, 58)}</text>
      <text x="64" y="1020" font-size="22" fill="${OG_FAMILY_MUTED}">${text(countLabel(summary.attempts))} total ${summary.attempts === 1 ? 'try' : 'tries'}</text>
      <text x="1016" y="1020" text-anchor="end" font-size="22" fill="${OG_FAMILY_MUTED}">${text(date, 10)}</text>
    </g>
  </svg>`;
}

// --- v2: "the board is the map" -------------------------------------------
// The layout is docs/integrations/strava-launch.md, "Session card": every
// number below is a pixel on the 1080 canvas, a "baseline" is a text baseline.

const COLOR = {
  label: '#F5F2FB',
  secondary: '#A9A2B6',
  tertiary: '#6E687C',
  hairline: '#221A32',
  sent: '#7855FF',
  unlogged: 'rgba(248,250,252,0.08)',
  wordmark: '#8791A3',
} as const;

const LEFT = 56;
const RIGHT = 1024;
const CONTENT_WIDTH = RIGHT - LEFT;
const ART_TOP = 48;
const ART_RADIUS = 18;
/** Cap height of Noto Sans, as a share of the font size. */
const CAP_HEIGHT = 0.714;
const FONT_FAMILY = 'Noto Sans';
const STORY_OFFSET = 262;
const STORY_ART_EXTRA = 240;
const SEPARATOR = '  ·  ';

type Run = { text: string; weight: number; color: string };

/**
 * Text widths through the same Pango and fontconfig that draw the SVG, so a fit
 * decision matches what lands on the card. A raster is the ink box: close
 * enough to the advance (a couple of pixels of side bearing) for fitting.
 */
class TextMeasure {
  private readonly cache = new Map<string, number>();

  async width(runs: readonly Run[], size: number): Promise<number> {
    if (runs.every((run) => run.text.trim() === '')) {
      return 0;
    }
    const markup = runs
      .filter((run) => run.text.length > 0)
      .map(
        (run) =>
          `<span font_family="${FONT_FAMILY}" weight="${run.weight}" size="${size}pt">${escapePangoMarkup(run.text)}</span>`,
      )
      .join('');
    const cached = this.cache.get(markup);
    if (cached !== undefined) {
      return cached;
    }
    const { info } = await sharp({ text: { text: markup, dpi: 72, rgba: true } })
      .png()
      .toBuffer({ resolveWithObject: true });
    this.cache.set(markup, info.width);
    return info.width;
  }

  /** The longest prefix of `value` that fits `maxWidth` with a trailing "…"; the whole value when it fits. */
  async ellipsize(value: string, weight: number, size: number, maxWidth: number): Promise<string> {
    if ((await this.width([{ text: value, weight, color: '' }], size)) <= maxWidth) {
      return value;
    }
    const characters = Array.from(value);
    let low = 0;
    let high = characters.length;
    while (low < high) {
      const middle = Math.ceil((low + high) / 2);
      const candidate = `${characters.slice(0, middle).join('').trimEnd()}…`;
      if ((await this.width([{ text: candidate, weight, color: '' }], size)) <= maxWidth) {
        low = middle;
      } else {
        high = middle - 1;
      }
    }
    return `${characters.slice(0, low).join('').trimEnd()}…`;
  }
}

function svgRuns(runs: readonly Run[], x: number, baseline: number, size: number, anchor?: 'end'): string {
  const spans = runs
    .filter((run) => run.text.length > 0)
    .map((run) => `<tspan font-weight="${run.weight}" fill="${run.color}">${escapePangoMarkup(run.text)}</tspan>`)
    .join('');
  return `<text x="${x}" y="${baseline}" font-size="${size}"${anchor ? ` text-anchor="${anchor}"` : ''} xml:space="preserve">${spans}</text>`;
}

/** "V4" from "6b/V4"; a label with no V grade stays as it is. */
function displayGrade(label: string): string {
  return label.split('/').find((part) => /^V\d/i.test(part)) ?? label;
}

/** The grade colour, read off the Font half of a "6b/V4" label. */
function gradeColor(label: string | null): string {
  if (!label) {
    return COLOR.secondary;
  }
  const font = label.split('/').find((part) => !/^V\d/i.test(part)) ?? label;
  return ogFamilyGradeColor(font);
}

function vNumber(label: string | null): number | null {
  const match = label?.match(/V(\d+)/i);
  return match ? Number(match[1]) : null;
}

function cardDate(startDateLocal: string): string {
  const [year, month, day] = startDateLocal.slice(0, 10).split('-').map(Number);
  if (!year || !month || !day) {
    return plain(startDateLocal.slice(0, 10));
  }
  return new Intl.DateTimeFormat('en-US', {
    weekday: 'short',
    month: 'short',
    day: 'numeric',
    year: 'numeric',
    timeZone: 'UTC',
  }).format(new Date(Date.UTC(year, month - 1, day)));
}

function repMarkSvg(x: number, y: number, width: number, height: number, radius: number, mark: CardRepMark): string {
  if (mark === 'send' || mark === 'flash') {
    return `<rect x="${x}" y="${y}" width="${width}" height="${height}" rx="${radius}" fill="${COLOR.sent}"/>`;
  }
  if (mark === 'attempt') {
    return `<rect x="${x + 1}" y="${y + 1}" width="${width - 2}" height="${height - 2}" rx="${Math.max(1, radius - 1)}" fill="none" stroke="${COLOR.secondary}" stroke-width="2"/>`;
  }
  const dashWidth = Math.round(width * 0.4);
  return `<rect x="${x}" y="${y}" width="${width}" height="${height}" rx="${radius}" fill="${COLOR.unlogged}"/><rect x="${x + (width - dashWidth) / 2}" y="${y + height / 2 - 1.5}" width="${dashWidth}" height="3" rx="1.5" fill="${COLOR.secondary}"/>`;
}

function dotSvg(cx: number, cy: number, dot: SessionCardSendDot): string {
  const color = gradeColor(dot.grade);
  return dot.flash
    ? `<circle cx="${cx}" cy="${cy}" r="10" fill="${color}"/>`
    : `<circle cx="${cx}" cy="${cy}" r="8.5" fill="none" stroke="${color}" stroke-width="3"/>`;
}

const REASON_LABEL: Record<SessionCardFeatured['reason'], string> = {
  personalBest: 'New high point',
  projectSent: 'Project sent',
  flash: 'Flash',
  hardest: 'Hardest send',
  projecting: 'Projecting',
};

function eyebrowText(featured: SessionCardFeatured, isWorkout: boolean): string {
  const label =
    featured.reason === 'projectSent'
      ? `Project sent on try ${countLabel(featured.tries)}`
      : REASON_LABEL[featured.reason];
  if (!isWorkout) {
    return label;
  }
  if (featured.workoutPlace) {
    return `${label} · ${featured.workoutPlace}`;
  }
  if (featured.reason === 'projectSent' || featured.reason === 'flash') {
    return label;
  }
  return `${label} · ${countLabel(featured.tries)} ${featured.tries === 1 ? 'try' : 'tries'}`;
}

/** The workout's main block: the first that is not a warm-up or cool-down, else the first. */
function mainBlockIndex(blocks: readonly CardWorkoutBlock[]): number {
  const main = blocks.findIndex((block) => !block.isWarmUp && !block.isCoolDown);
  return main === -1 ? 0 : main;
}

function climbOutcome(reps: readonly CardRepMark[]): CardRepMark {
  if (reps.some((rep) => rep === 'send' || rep === 'flash')) {
    return 'send';
  }
  if (reps.includes('attempt')) {
    return 'attempt';
  }
  return 'unlogged';
}

function blockTally(block: CardWorkoutBlock): { done: number; total: number; unit: 'reps' | 'climbs' } {
  if (block.repsPerSet !== null) {
    const marks = block.climbs.flatMap((climb) => climb.reps);
    return {
      done: marks.filter((mark) => mark === 'send' || mark === 'flash').length,
      total: marks.length,
      unit: 'reps',
    };
  }
  return {
    done: block.climbs.filter((climb) => climbOutcome(climb.reps) === 'send').length,
    total: block.climbs.length,
    unit: 'climbs',
  };
}

const PYRAMID_KINDS = new Set(['pyramid', 'ladder']);

type IdentityLine = { baseline: number; size: number; runs: Run[] };

async function identityLines(
  measure: TextMeasure,
  identity: { boardName: string | null; gymName: string | null; configLine: string },
  configBaseline: number,
): Promise<IdentityLine[]> {
  const config = plain(identity.configLine);
  if (!identity.boardName) {
    return [{ baseline: configBaseline, size: 26, runs: [{ text: config, weight: 600, color: COLOR.secondary }] }];
  }
  const configLine = {
    baseline: configBaseline,
    size: 24,
    runs: [{ text: config, weight: 500, color: COLOR.secondary }],
  };
  const boardName = plain(identity.boardName, 120);
  const nameRun = async (size: number): Promise<Run> => ({
    text: await measure.ellipsize(boardName, 700, size, CONTENT_WIDTH),
    weight: 700,
    color: COLOR.label,
  });
  if (!identity.gymName) {
    return [{ baseline: configBaseline - 40, size: 30, runs: [await nameRun(30)] }, configLine];
  }
  const gymRun: Run = { text: ` at ${plain(identity.gymName)}`, weight: 500, color: COLOR.secondary };
  for (const size of [30, 26]) {
    if ((await measure.width([{ text: boardName, weight: 700, color: '' }, gymRun], size)) <= CONTENT_WIDTH) {
      return [{ baseline: configBaseline - 40, size, runs: [await nameRun(size), gymRun] }, configLine];
    }
  }
  return [
    { baseline: configBaseline - 72, size: 26, runs: [await nameRun(26)] },
    {
      baseline: configBaseline - 36,
      size: 26,
      runs: [
        {
          text: await measure.ellipsize(`at ${plain(identity.gymName)}`, 500, 26, CONTENT_WIDTH),
          weight: 500,
          color: COLOR.secondary,
        },
      ],
    },
    configLine,
  ];
}

/** What a v2 card draws: the SVG (ground, words, marks) and where the board goes. */
export type SessionCardLayers = {
  width: number;
  height: number;
  svg: string;
  /** The art box; the board is fitted inside it, centred and standing on its bottom. */
  artBox: { left: number; top: number; width: number; height: number };
  icon: { left: number; top: number; size: number };
};

/** Lay out a v2 card. Pure apart from measuring text. Exported for tests. */
export async function sessionCardLayers(
  snapshot: PersonalSessionExportSnapshot,
  format: SessionCardFormat,
): Promise<SessionCardLayers> {
  const { summary, activity } = snapshot;
  const measure = new TextMeasure();
  const story = format === 'story';
  const height = story ? STORY_HEIGHT : CARD_SIZE;
  const offsetY = story ? STORY_OFFSET : 0;
  const shift = offsetY + (story ? STORY_ART_EXTRA : 0);
  const blocks = summary.workoutBlocks ?? [];
  const isWorkout = blocks.length > 0;
  const configBaseline = isWorkout ? 666 : 684;
  const climbBaseline = isWorkout ? 772 : 806;
  const statsBaseline = isWorkout ? 852 : 892;
  const parts: string[] = [`<rect width="1080" height="${height}" fill="${OG_FAMILY_GROUND}"/>`];

  // Identity, then the art box that stands 26 px above its first line's cap top.
  const board = summary.board ?? {
    boardType: 'unknown',
    configLine: summary.boardLabel,
    boardName: null,
    gymName: null,
    otherBoardCount: 0,
  };
  const lines = await identityLines(measure, board, configBaseline);
  const topLine = lines[0];
  const artBottom = board.boardName ? Math.round(topLine.baseline - topLine.size * CAP_HEIGHT - 26) : 628;
  const artTop = ART_TOP + offsetY;
  const artBox = { left: LEFT, top: artTop, width: CONTENT_WIDTH, height: artBottom + shift - artTop };
  for (const line of lines) {
    parts.push(svgRuns(line.runs, LEFT, line.baseline + shift, line.size));
  }

  const featured = summary.featured ?? null;
  if (!featured?.art) {
    // No board we may draw (a spray wall, a private climb, nothing featurable):
    // a quiet panel holds the art's place, so the words never move.
    const panelSize = Math.min(artBox.width, artBox.height);
    const panelLeft = LEFT + (CONTENT_WIDTH - panelSize) / 2;
    parts.push(
      `<rect x="${panelLeft}" y="${artBox.top + artBox.height - panelSize}" width="${panelSize}" height="${panelSize}" rx="${ART_RADIUS}" fill="${COLOR.hairline}"/>`,
    );
  }

  // The featured climb: the grade is never cut, the column takes what is left.
  if (featured) {
    const baseline = climbBaseline + shift;
    let columnX = LEFT;
    if (featured.grade) {
      const grade = plain(displayGrade(featured.grade), 16);
      parts.push(svgRuns([{ text: grade, weight: 800, color: gradeColor(featured.grade) }], LEFT, baseline, 96));
      columnX = LEFT + (await measure.width([{ text: grade, weight: 800, color: '' }], 96)) + 28;
    }
    const columnWidth = RIGHT - columnX;
    const eyebrow = await measure.ellipsize(eyebrowText(featured, isWorkout), 600, 22, columnWidth);
    parts.push(svgRuns([{ text: eyebrow, weight: 600, color: COLOR.secondary }], columnX, baseline - 50, 22));
    const name = plain(featured.name);
    const nameFits = (await measure.width([{ text: name, weight: 700, color: '' }], 40)) <= columnWidth;
    const nameSize = nameFits ? 40 : 32;
    const nameText = nameFits ? name : await measure.ellipsize(name, 700, 32, columnWidth);
    parts.push(svgRuns([{ text: nameText, weight: 700, color: COLOR.label }], columnX, baseline - 2, nameSize));
  }

  const separator: Run = { text: SEPARATOR, weight: 400, color: COLOR.tertiary };
  if (!isWorkout) {
    const stats: Run[] =
      summary.sends > 0
        ? [
            { text: countLabel(summary.sends), weight: 700, color: COLOR.label },
            { text: summary.sends === 1 ? ' send' : ' sends', weight: 400, color: COLOR.secondary },
            separator,
            { text: countLabel(summary.flashes), weight: 700, color: COLOR.label },
            { text: summary.flashes === 1 ? ' flash' : ' flashes', weight: 400, color: COLOR.secondary },
          ]
        : [
            { text: '0', weight: 700, color: COLOR.label },
            { text: ' sends', weight: 400, color: COLOR.secondary },
            separator,
            { text: countLabel(summary.attempts), weight: 700, color: COLOR.label },
            { text: summary.attempts === 1 ? ' try' : ' tries', weight: 400, color: COLOR.secondary },
          ];
    stats.push(separator, { text: durationLabel(summary.durationSeconds), weight: 700, color: COLOR.label });
    parts.push(svgRuns(stats, LEFT, statsBaseline + shift, 34));
    if (story) {
      (summary.sendDots ?? [])
        .slice(0, 30)
        .forEach((dot, index) => parts.push(dotSvg(66 + index * 30, statsBaseline + shift + 54, dot)));
    }
  } else {
    parts.push(...(await workoutParts(measure, summary, blocks, statsBaseline + shift)));
  }

  // Footer.
  const footerShift = shift + (story ? 30 : 0);
  const hairlineY = 960 + footerShift;
  const footerBaseline = hairlineY + 64;
  parts.push(`<rect x="${LEFT}" y="${hairlineY - 1}" width="${CONTENT_WIDTH}" height="2" fill="${COLOR.hairline}"/>`);
  parts.push(
    svgRuns(
      [{ text: cardDate(activity.startDateLocal), weight: 500, color: COLOR.secondary }],
      LEFT,
      footerBaseline,
      24,
    ),
  );
  parts.push(svgRuns([{ text: 'Boardsesh', weight: 700, color: COLOR.wordmark }], RIGHT, footerBaseline, 28, 'end'));
  const wordmarkWidth = await measure.width([{ text: 'Boardsesh', weight: 700, color: '' }], 28);
  const iconSize = 30;
  const icon = {
    left: Math.round(RIGHT - wordmarkWidth - 10 - iconSize),
    top: Math.round(footerBaseline - (28 * CAP_HEIGHT) / 2 - iconSize / 2),
    size: iconSize,
  };

  const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="1080" height="${height}" viewBox="0 0 1080 ${height}"><g font-family="${FONT_FAMILY}, sans-serif">${parts.join('')}</g></svg>`;
  return { width: 1080, height, svg, artBox, icon };
}

async function workoutParts(
  measure: TextMeasure,
  summary: PersonalSessionExportSnapshot['summary'],
  blocks: readonly CardWorkoutBlock[],
  headlineBaseline: number,
): Promise<string[]> {
  const parts: string[] = [];
  const mainIndex = mainBlockIndex(blocks);
  const main = blocks[mainIndex];
  const tally = blockTally(main);
  parts.push(
    svgRuns(
      [
        { text: plain(main.title, 60), weight: 700, color: COLOR.label },
        { text: SEPARATOR, weight: 400, color: COLOR.tertiary },
        { text: countLabel(tally.done), weight: 700, color: COLOR.label },
        { text: ` of ${countLabel(tally.total)} ${tally.unit}`, weight: 400, color: COLOR.secondary },
      ],
      LEFT,
      headlineBaseline,
      34,
    ),
  );

  const rowTop = headlineBaseline + 22;
  let extrasBaseline = headlineBaseline + 76;
  const hasExtras = blocks.length > 1 || (summary.freeSendCount ?? 0) > 0;
  if (PYRAMID_KINDS.has(main.kind) && main.repsPerSet === null) {
    // One column per climb, standing on a shared floor, 10 px per grade step.
    const numbers = main.climbs.map((climb) => vNumber(climb.grade));
    const known = numbers.filter((value): value is number => value !== null);
    const lowest = known.length ? Math.min(...known) : 0;
    const steps = numbers.map((value) => (value === null ? 1 : value - lowest + 1));
    const tallestSteps = Math.max(1, ...steps);
    const stepHeight = Math.min(10, (hasExtras ? 24 : 40) / tallestSteps);
    const floor = rowTop + tallestSteps * stepHeight;
    main.climbs.slice(0, 36).forEach((climb, index) => {
      const columnHeight = Math.max(6, steps[index] * stepHeight);
      parts.push(repMarkSvg(LEFT + index * 26, floor - columnHeight, 20, columnHeight, 4, climbOutcome(climb.reps)));
    });
  } else {
    // A bar per rep in groups per set (36 x 16, pitch 42, 20 between sets);
    // any other block draws one bar per climb as a single group.
    const groups =
      main.repsPerSet !== null
        ? main.climbs.map((climb) => climb.reps)
        : [main.climbs.map((climb) => climbOutcome(climb.reps))];
    let cursor = LEFT;
    let top = rowTop;
    for (const group of groups) {
      const groupWidth = group.length * 42 - 6;
      if (cursor > LEFT && cursor + groupWidth > RIGHT) {
        cursor = LEFT;
        top += 24;
      }
      group.forEach((mark, index) => {
        const x = cursor + index * 42;
        if (x + 36 > RIGHT) {
          return;
        }
        parts.push(repMarkSvg(x, top, 36, 16, 5, mark));
      });
      cursor += groupWidth + 20;
    }
    extrasBaseline += top - rowTop;
  }

  // Everything else, as one muted line, then the free sends as grade dots.
  const extras: string[] = [];
  blocks.forEach((block, index) => {
    if (index === mainIndex) {
      return;
    }
    const blockCount = blockTally(block);
    extras.push(`${plain(block.title, 120)} ${countLabel(blockCount.done)}/${countLabel(blockCount.total)}`);
  });
  const freeSendCount = summary.freeSendCount ?? 0;
  if (freeSendCount > 0) {
    extras.push(`Then ${countLabel(freeSendCount)} more ${freeSendCount === 1 ? 'send' : 'sends'}`);
  }
  // Past the margin whole items drop from the end, never part of one: an item
  // carries a grade ("4x4 at V4 3/4"), and a V-grade is never cut.
  const runsOf = (items: readonly string[]): Run[] =>
    items.flatMap((part, index) => [
      ...(index === 0 ? [] : [{ text: SEPARATOR, weight: 400, color: COLOR.tertiary }]),
      { text: part, weight: 500, color: COLOR.secondary },
    ]);
  let kept = extras.length;
  let lineRuns = runsOf(extras);
  let lineWidth = await measure.width(lineRuns, 24);
  while (kept > 0 && lineWidth > CONTENT_WIDTH) {
    kept -= 1;
    lineRuns = runsOf(extras.slice(0, kept));
    lineWidth = kept === 0 ? 0 : await measure.width(lineRuns, 24);
  }
  if (kept === 0) {
    return parts;
  }
  parts.push(svgRuns(lineRuns, LEFT, extrasBaseline, 24));
  const lineEnd = LEFT + lineWidth;
  (summary.freeSends ?? []).slice(0, 9).forEach((dot, index) => {
    const cx = lineEnd + 20 + index * 28;
    if (cx + 10 > RIGHT) {
      return;
    }
    parts.push(dotSvg(cx, extrasBaseline - 8, dot));
  });
  return parts;
}

/** The app icon with its corners cut, decoded once per process. A failed read is not remembered. */
let roundedIcon: Promise<Buffer> | undefined;
function appIcon(size: number): Promise<Buffer> {
  const mask = Buffer.from(
    `<svg xmlns="http://www.w3.org/2000/svg" width="${size}" height="${size}"><rect width="${size}" height="${size}" rx="7" fill="#fff"/></svg>`,
  );
  roundedIcon ??= sharp(OG_FAMILY_ICON_PATH)
    .resize(size, size)
    .ensureAlpha()
    .composite([{ input: mask, blend: 'dest-in' }])
    .png()
    .toBuffer()
    .catch((error: unknown) => {
      roundedIcon = undefined;
      throw error;
    });
  return roundedIcon;
}

/** The shared render queue is full or slow; the caller should try again. */
export class SessionCardBusyError extends Error {
  readonly retryable = true;

  constructor() {
    super('Session card renderer is busy; try again');
    this.name = 'SessionCardBusyError';
  }
}

/**
 * The card's time budget, about 5 s in all: the board gets 3 s for the
 * renderer to start, a render slot and its WASM pass, and each sharp pass
 * (text raster, final encode) at most 1 s. Measured locally: 85 to 250 ms.
 */
export const SESSION_CARD_ART_DEADLINE_MS = 3000;
const SHARP_PASS_TIMEOUT_SECONDS = 1;

/**
 * The board tile, or null to draw the plain panel. Only a full render queue
 * fails the card (the caller retries in a moment); a slow or failed render
 * keeps the card and drops the board. A job still waiting for its slot when
 * the deadline passes is cancelled before it starts.
 */
async function renderArt(
  featured: SessionCardFeatured,
  box: SessionCardLayers['artBox'],
): Promise<SessionCardArtTile | null> {
  const art = featured.art;
  if (!art) {
    return null;
  }
  const abort = new AbortController();
  let timer: ReturnType<typeof setTimeout> | undefined;
  const deadline = new Promise<null>((resolve) => {
    timer = setTimeout(() => {
      abort.abort();
      resolve(null);
    }, SESSION_CARD_ART_DEADLINE_MS);
  });
  const work = (async () => {
    if (!(await ensureBoardRendererAvailable()) || abort.signal.aborted) {
      return null;
    }
    return renderSessionCardArt(
      {
        boardName: art.boardName,
        layoutId: art.layoutId,
        sizeId: art.sizeId,
        setIds: art.setIds.join(','),
        frames: art.frames,
        mirrored: art.mirrored,
      },
      { width: box.width, height: box.height },
      ART_RADIUS,
      abort.signal,
    );
  })();
  // A render that fails after the deadline has nobody left to tell.
  work.catch(() => undefined);
  try {
    const tile = await Promise.race([work, deadline]);
    if (abort.signal.aborted) {
      logger.warn('[session-card] board art missed its deadline; drawing the panel', {
        deadlineMs: SESSION_CARD_ART_DEADLINE_MS,
      });
    }
    return tile;
  } catch (error) {
    if (error instanceof RenderQueueSaturatedError) {
      throw new SessionCardBusyError();
    }
    logger.warn('[session-card] board art failed; drawing the panel', {
      error: error instanceof Error ? error.message : String(error),
    });
    return null;
  } finally {
    clearTimeout(timer);
  }
}

async function encode(image: sharp.Sharp): Promise<string> {
  const png = await image.timeout({ seconds: SHARP_PASS_TIMEOUT_SECONDS }).png({ compressionLevel: 9 }).toBuffer();
  return `data:image/png;base64,${png.toString('base64')}`;
}

/**
 * No public image URL or shared cache: the authenticated caller owns this PNG.
 * A snapshot stored before the v2 fields draws the first card (square, or
 * centred on a Story canvas); a v2 snapshot draws the board, lit with its one
 * featured climb.
 */
export async function renderPersonalSessionCard(
  snapshot: PersonalSessionExportSnapshot,
  format: SessionCardFormat = 'square',
): Promise<string> {
  if (snapshot.summary.featured === undefined) {
    const square = sharp(Buffer.from(personalSessionCardSvg(snapshot)), {
      limitInputPixels: CARD_SIZE * CARD_SIZE,
    });
    if (format === 'square') {
      return encode(square);
    }
    const squarePng = await square.png().toBuffer();
    return encode(
      sharp({
        create: { width: CARD_SIZE, height: STORY_HEIGHT, channels: 4, background: OG_FAMILY_GROUND },
      }).composite([{ input: squarePng, left: 0, top: (STORY_HEIGHT - CARD_SIZE) / 2 }]),
    );
  }

  const layers = await sessionCardLayers(snapshot, format);
  const featured = snapshot.summary.featured;
  const [art, icon] = await Promise.all([
    featured ? renderArt(featured, layers.artBox) : Promise.resolve(null),
    appIcon(layers.icon.size).catch(() => null),
  ]);
  const overlays: sharp.OverlayOptions[] = [];
  if (art) {
    const width = Math.min(art.width, layers.artBox.width);
    const height = Math.min(art.height, layers.artBox.height);
    overlays.push({
      input: art.png,
      left: Math.round(layers.artBox.left + (layers.artBox.width - width) / 2),
      top: Math.round(layers.artBox.top + layers.artBox.height - height),
    });
  }
  if (icon) {
    overlays.push({ input: icon, left: layers.icon.left, top: layers.icon.top });
  }
  const base = await sharp(Buffer.from(layers.svg), { limitInputPixels: CARD_SIZE * STORY_HEIGHT })
    .timeout({ seconds: SHARP_PASS_TIMEOUT_SECONDS })
    .png()
    .toBuffer();
  return encode(sharp(base).composite(overlays));
}
