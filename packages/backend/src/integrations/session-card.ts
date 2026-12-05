import sharp from 'sharp';
import {
  OG_FAMILY_GROUND,
  OG_FAMILY_MUTED,
  OG_FAMILY_WHITE,
  ogFamilyGradeColor,
} from '@boardsesh/board-render/og-family';
import { escapePangoMarkup } from '@boardsesh/board-render/validation';
import type { PersonalSessionExportSnapshot } from './personal-session-export';

const CARD_SIZE = 1080;
const TEXT_LIMIT = 160;

function text(input: string, maximum = TEXT_LIMIT): string {
  const normalized = input
    .replace(/[\p{Cc}\p{Cf}]/gu, ' ')
    .replace(/\s+/g, ' ')
    .trim();
  const characters = Array.from(normalized);
  return escapePangoMarkup(characters.length > maximum ? `${characters.slice(0, maximum - 1).join('')}…` : normalized);
}

function countLabel(count: number): string {
  return new Intl.NumberFormat('en-US', { notation: count >= 10_000 ? 'compact' : 'standard' }).format(count);
}

function durationLabel(seconds: number): string {
  const minutes = Math.max(1, Math.round(seconds / 60));
  return minutes < 60 ? `${minutes}m` : `${Math.floor(minutes / 60)}h${minutes % 60 ? ` ${minutes % 60}m` : ''}`;
}

/** Fixed local SVG primitives only. User strings never become markup, styles or URLs. */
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

/** No public image URL or shared cache: the authenticated caller owns this PNG. */
export async function renderPersonalSessionCard(snapshot: PersonalSessionExportSnapshot): Promise<string> {
  const png = await sharp(Buffer.from(personalSessionCardSvg(snapshot)), {
    limitInputPixels: CARD_SIZE * CARD_SIZE,
  })
    .timeout({ seconds: 5 })
    .png({ compressionLevel: 9 })
    .toBuffer();
  return `data:image/png;base64,${png.toString('base64')}`;
}
