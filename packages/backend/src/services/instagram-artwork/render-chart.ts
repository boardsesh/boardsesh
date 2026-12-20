import { OG_FAMILY_WHITE as WHITE, ogFamilyGradeColor } from '@boardsesh/board-render/og-family';
import { formatGradeByDifficultyId, splitGradeLabel } from '@boardsesh/play-view';
import { recapCalendarCells, RECAP_VIOLET_FILL, RECAP_VIOLET_TINT } from '../og-family/profile-recap-model';
import { recapSvgText } from '../og-family/profile-recap-panel';
import type { ArtworkModel, GradeBar } from './model';

const LILAC = '#D1C7FF';
const MONTHS = 'JFMAMJJASOND';
const WEEKDAYS = 'MTWTFSS';

type Column = { caption: string; count: number; color: string; upcoming?: boolean };

function gradeColumns(bars: readonly GradeBar[]): Column[] {
  return bars.map(({ grade, difficulty, count }) => ({
    caption: grade,
    count,
    color: ogFamilyGradeColor(formatGradeByDifficultyId(difficulty, 'font') ?? ''),
  }));
}

function calendar(model: Extract<ArtworkModel, { kind: 'month' }>, compact: boolean): string {
  const { cells, rows } = recapCalendarCells(model.recap);
  const pitch = compact ? 74 : 106;
  const rowHeight = (compact ? 310 : 560) / rows;
  const center = (column: number) => (column - 3) * pitch;
  const headings = Array.from(WEEKDAYS, (label, index) =>
    recapSvgText(label, {
      x: center(index),
      y: compact ? -163 : -299,
      px: compact ? 24 : 27,
      weight: 700,
      color: LILAC,
    }),
  );
  const days = cells.map(({ day, column, row, state }) => {
    const x = center(column);
    const y = (row - (rows - 1) / 2) * rowHeight + (compact ? 17 : 29);
    const radius = Math.min(pitch, rowHeight) * 0.41;
    const base =
      state === 'climbed'
        ? `fill="${RECAP_VIOLET_FILL}" stroke="${RECAP_VIOLET_TINT}" stroke-width="2"`
        : 'fill="none" stroke="#FFFFFF" stroke-opacity=".27" stroke-width="2"';
    const disc = state === 'ahead' ? '' : `<circle cx="${x}" cy="${y}" r="${radius}" ${base}/>`;
    if (compact) {
      return disc;
    }
    return (
      disc +
      recapSvgText(String(day), {
        x,
        y: Math.round(y + 10),
        px: 27,
        weight: state === 'climbed' ? 800 : 500,
        color: WHITE,
        opacity: state === 'ahead' ? 0.35 : 1,
      })
    );
  });
  return headings.join('') + days.join('');
}

// The same bars represent grades and monthly sends. Preserve empty months and
// keep future months distinct from months the climber skipped.
function barChart(columns: Column[], compact: boolean, title: string): string {
  if (!columns.length) {
    return recapSvgText('No graded sends', { x: 0, y: 12, px: 38, weight: 700, color: WHITE });
  }
  const maximum = Math.max(1, ...columns.map(({ count }) => count));
  const room = compact ? 236 : 382;
  const pitch = Math.min(120, (compact ? 672 : 812) / columns.length);
  const width = pitch * 0.66;
  const captionSize = compact ? 22 : 25;
  const top = -room / 2;
  const bottom = room / 2;
  const parts = [];
  if (!compact) {
    parts.push(recapSvgText(title, { x: 0, y: top - 104, px: 30, weight: 700, color: LILAC }));
  }
  // Leave room between the widest labels even with a long run of Font grades.
  const captions = columns.map(({ caption }) => splitGradeLabel(caption));
  const longest = Math.max(...captions.flat().map((label) => label.length));
  const stride = Math.max(1, Math.ceil((captionSize * longest * 0.8 + 10) / pitch));
  const half = (pitch * columns.length) / 2;
  for (let index = 0; index < columns.length; index++) {
    const { count, color, upcoming } = columns[index];
    const x = (index + 0.5) * pitch - half;
    const barHeight = count ? Math.max(10, (room * count) / maximum) : 5;
    const height = upcoming ? room : barHeight;
    const barTop = bottom - height;
    const paint = upcoming
      ? 'stroke="#FFFFFF" stroke-width="2" stroke-opacity=".32" stroke-dasharray="6 6" fill="none"'
      : `fill="${count ? color : LILAC}" fill-opacity="${count ? 1 : 0.42}"`;
    parts.push(
      `<rect x="${x - width / 2}" y="${barTop}" width="${width}" height="${height}" rx="${Math.min(13, width / 3)}" ${paint}/>`,
    );
    if ((columns.length - 1 - index) % stride === 0) {
      for (const [line, caption] of captions[index].entries()) {
        const y = bottom + 39 + line * (captionSize + 5);
        parts.push(recapSvgText(caption, { x, y, px: captionSize, weight: 700, color: WHITE }));
      }
    }
    const label = count.toLocaleString('en-US');
    const px = Math.min(28, Math.floor((pitch - 4) / (label.length * 0.72)));
    if (!compact && count && !upcoming && px >= 18) {
      parts.push(recapSvgText(label, { x, y: barTop - 14, px, weight: 700, color: WHITE }));
    }
  }
  return parts.join('');
}

/** Chart markup centred at the origin, ready to translate into a card or sticker. */
export function chartMarkup(model: ArtworkModel, compact: boolean): string {
  switch (model.kind) {
    case 'playlist':
      // An empty playlist or a playlist without a renderable climb still has
      // a cover. Use the collection glyph instead of inventing a climb.
      return model.art
        ? ''
        : `
        <g transform="scale(${compact ? 1 : 1.65})" stroke="${LILAC}" stroke-width="10" stroke-linecap="round" stroke-linejoin="round">
          <path d="M -105 -153 H 105 M -143 -112 H 143" />
          <rect x="-184" y="-72" width="368" height="222" rx="34" fill="${RECAP_VIOLET_FILL}" />
          <path d="M -92 -6 H 94 M -92 40 H 94 M -92 86 H 44" stroke="${WHITE}" />
        </g>`;
    case 'month':
      return calendar(model, compact);
    case 'year': {
      const peak = Math.max(...model.recap.months.map(({ sends }) => sends));
      const columns = model.recap.months.map(({ sends, upcoming }, index) => ({
        caption: MONTHS[index],
        count: sends,
        upcoming,
        color: sends === peak ? LILAC : RECAP_VIOLET_TINT,
      }));
      return barChart(columns, compact, 'Sends by month');
    }
    case 'profile':
    case 'session':
      return barChart(gradeColumns(model.bars), compact, 'Sends by grade');
    default:
      return '';
  }
}
