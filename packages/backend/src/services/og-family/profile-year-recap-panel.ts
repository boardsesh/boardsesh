import { OG_FAMILY_MUTED, OG_FAMILY_WHITE } from '@boardsesh/board-render/og-family';
import type { OgFamilyPhotoArt } from '../board-render';
import { RECAP_VIOLET_FILL, RECAP_VIOLET_TINT } from './profile-recap-model';
import {
  RECAP_PANEL_PADDING_X,
  RECAP_PANEL_WIDTH,
  recapPanelArt,
  recapPanelSvg,
  recapPanelTiles,
  recapSvgText,
} from './profile-recap-panel';
import type { ProfileYearRecapCardData, YearRecapCardMonth } from './profile-year-recap-model';

// The year card's art slot: the twelve months as bars of sends, then the month
// card's three numbers. The busiest month is the tint, every other month the
// fill. A month with no sends is a short stub, never a gap, and a month still
// to come in a running year is a dashed outline with no number: not a month off.

const COUNT_BASELINE_GAP = 10;
const COUNT_PX = 17;
const BAR_TOP = 92;
const BAR_BOTTOM = 384;
const BAR_WIDTH = 26;
const STUB_HEIGHT = 4;
/** Under the bars, above the panel's divider (`RECAP_PANEL_DIVIDER_Y`, 440). */
const MONTH_BASELINE = 416;
const MONTH_PX = 15;
const UPCOMING_OPACITY = 0.28;
const STUB_OPACITY = 0.18;
/** A bar with a send never drops under this share of the tallest, so one send still reads as a bar. */
const BAR_MIN_SHARE = 0.04;

/** January to December, English only like every family card. */
const MONTH_LETTERS = ['J', 'F', 'M', 'A', 'M', 'J', 'J', 'A', 'S', 'O', 'N', 'D'] as const;

/** Where one month's bar sits: its centre and, for a month with sends, its top. */
export type YearRecapBar = { centre: number; top: number; height: number; busiest: boolean };

/** Each month's bar, January first. The busiest is the earliest month with the most sends. */
export function yearRecapBars(months: readonly YearRecapCardMonth[]): YearRecapBar[] {
  const pitch = (RECAP_PANEL_WIDTH - RECAP_PANEL_PADDING_X * 2) / months.length;
  const most = months.reduce((max, entry) => (entry.upcoming ? max : Math.max(max, entry.sends)), 0);
  const busiestIndex = most > 0 ? months.findIndex((entry) => !entry.upcoming && entry.sends === most) : -1;
  const room = BAR_BOTTOM - BAR_TOP;
  return months.map((entry, index) => {
    const centre = Math.round(RECAP_PANEL_PADDING_X + pitch * (index + 0.5));
    if (entry.upcoming) {
      return { centre, top: BAR_TOP, height: room, busiest: false };
    }
    const share = entry.sends > 0 && most > 0 ? Math.max(BAR_MIN_SHARE, entry.sends / most) : 0;
    const height = share > 0 ? Math.round(room * share) : STUB_HEIGHT;
    return { centre, top: BAR_BOTTOM - height, height, busiest: index === busiestIndex };
  });
}

function barMarkup(entry: YearRecapCardMonth, bar: YearRecapBar, letter: string): string {
  const left = bar.centre - BAR_WIDTH / 2;
  const label = recapSvgText(letter, {
    x: bar.centre,
    y: MONTH_BASELINE,
    px: MONTH_PX,
    weight: 700,
    color: OG_FAMILY_MUTED,
  });
  if (entry.upcoming) {
    return (
      `<rect x="${left + 1}" y="${bar.top + 1}" width="${BAR_WIDTH - 2}" height="${bar.height - 2}" rx="7" fill="none" ` +
      `stroke="${OG_FAMILY_WHITE}" stroke-opacity="${UPCOMING_OPACITY}" stroke-width="2" stroke-dasharray="6 5"/>${label}`
    );
  }
  if (entry.sends === 0) {
    return `<rect x="${left}" y="${bar.top}" width="${BAR_WIDTH}" height="${bar.height}" rx="2" fill="${OG_FAMILY_WHITE}" fill-opacity="${STUB_OPACITY}"/>${label}`;
  }
  const count = recapSvgText(entry.sends.toLocaleString('en-US'), {
    x: bar.centre,
    y: bar.top - COUNT_BASELINE_GAP,
    px: COUNT_PX,
    weight: 700,
    color: OG_FAMILY_WHITE,
  });
  const fill = bar.busiest ? RECAP_VIOLET_TINT : RECAP_VIOLET_FILL;
  return `${count}<rect x="${left}" y="${bar.top}" width="${BAR_WIDTH}" height="${bar.height}" rx="7" fill="${fill}"/>${label}`;
}

/** The year panel as SVG markup. Exported for the structure tests; the card draws `renderProfileYearRecapPanel`. */
export async function profileYearRecapPanelSvg(data: ProfileYearRecapCardData, fontFamily: string): Promise<string> {
  const bars = yearRecapBars(data.months);
  const art = data.months.map((entry, index) => barMarkup(entry, bars[index], MONTH_LETTERS[index] ?? '')).join('');
  return recapPanelSvg(art, recapPanelTiles(data), fontFamily);
}

/** The year panel as the family's photo art, a violet glow in the middle of each month with sends. */
export async function renderProfileYearRecapPanel(
  data: ProfileYearRecapCardData,
  fontFamily: string,
): Promise<OgFamilyPhotoArt> {
  const bars = yearRecapBars(data.months);
  const points = data.months.flatMap((entry, index) => {
    const bar = bars[index];
    return !entry.upcoming && entry.sends > 0
      ? [{ x: bar.centre, y: Math.round(bar.top + bar.height / 2), color: RECAP_VIOLET_FILL }]
      : [];
  });
  return recapPanelArt(await profileYearRecapPanelSvg(data, fontFamily), points);
}
