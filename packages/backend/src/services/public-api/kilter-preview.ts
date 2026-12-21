import { and, eq, sql } from 'drizzle-orm';
import { isValidFramesString } from '@boardsesh/board-render';
import { publicClimbCondition } from '@boardsesh/db/queries';
import { boardClimbs, boardClimbStats as stats } from '@boardsesh/db/schema';
import { buildReadableClimbViewPath } from '@boardsesh/play-view/readable-url-utils';
import { KilterPreviewSchema } from '@boardsesh/public-api';
import type { PartnerDatabase } from '../../auth/partner/tables';
import { runInPartnerTransaction } from '../../auth/partner/transaction';
import { canonicalClimbUuidSql } from '../../graphql/resolvers/shared/sql-expressions';
import { resolveCardGrade } from '../og-family/card-model';
import { PARTNER_CARD_THEME, type PartnerRenderRequest } from '../partner-render';

// Full layouts matching the links in integrations/kilter-links.
const boards = {
  1: { sizeId: 7, setIds: [1, 20], label: 'Original' },
  8: { sizeId: 25, setIds: [26, 27, 28, 29], label: 'Homewall' },
};

const number = new Intl.NumberFormat('en-US', { maximumFractionDigits: 1 });

// Match the English climb page. Raw Aurora averages are on a different scale.
function statsSentence(row: {
  sends: number | null;
  quality: number | null;
  normalized: boolean | null;
  ratings: number;
}) {
  const { sends, quality, normalized, ratings } = row;
  const hasRating = normalized && quality !== null && quality >= 1 && quality <= 5 && ratings > 0;
  const rated = hasRating ? number.format(quality) + ' of 5' : '';
  if (sends && sends > 0) {
    return number.format(sends) + (sends === 1 ? ' send' : ' sends') + (rated ? ', rated ' + rated : '') + '. ';
  }
  return rated ? 'Rated ' + rated + '. ' : '';
}

/** An exact public catalogue link, independent of logbook or OAuth identity. */
export async function readKilterPreview(database: PartnerDatabase, uuid: string, angle: number, images: boolean) {
  // Match www's fetchClimbFromDb. A listed UUID can have a stale alias after
  // its holds change. Never show the old fold target in place of that climb.
  const resolved = sql<string>`CASE WHEN EXISTS (
    SELECT 1 FROM ${boardClimbs} requested
    WHERE requested.uuid = ${uuid} AND requested.board_type = 'kilter' AND requested.is_listed
  ) THEN ${uuid} ELSE ${canonicalClimbUuidSql('kilter', uuid)} END`;
  const [row] = await runInPartnerTransaction(
    database,
    async (tx) =>
      tx
        .select({
          layoutId: boardClimbs.layoutId,
          name: boardClimbs.name,
          setter: boardClimbs.setterUsername,
          frames: boardClimbs.frames,
          compatibleSizes: boardClimbs.compatibleSizeIds,
          requiredSets: boardClimbs.requiredSetIds,
          difficulty: stats.displayDifficulty,
          sends: stats.ascensionistCount,
          quality: stats.qualityAverage,
          normalized: stats.qualityNormalized,
          ratings:
            sql`coalesce(case when ${stats.upstreamQualityAverage} is not null then ${stats.upstreamAscensionistCount} end, 0) + coalesce(${stats.boardseshQualityCount}, 0)`.mapWith(
              Number,
            ),
        })
        .from(boardClimbs)
        .leftJoin(
          stats,
          and(
            eq(stats.boardType, boardClimbs.boardType),
            eq(stats.climbUuid, boardClimbs.uuid),
            eq(stats.angle, angle),
          ),
        )
        .where(
          and(
            // Old portal links may use an alias. Keep the shared ID in both response URLs.
            eq(boardClimbs.uuid, resolved),
            eq(boardClimbs.boardType, 'kilter'),
            publicClimbCondition(boardClimbs),
            eq(boardClimbs.isHidden, false),
          ),
        )
        .limit(1),
    { accessMode: 'read only' },
  );
  if (!row || (row.layoutId !== 1 && row.layoutId !== 8)) {
    return null;
  }
  const { layoutId, frames, difficulty } = row;
  const name = row.name?.trim();
  const setter = row.setter?.trim();
  const { sizeId, setIds, label } = boards[layoutId];
  if (
    !name ||
    !setter ||
    name.length > 100 ||
    setter.length > 100 ||
    (row.compatibleSizes && !row.compatibleSizes.includes(sizeId)) ||
    row.requiredSets?.some((id) => !setIds.includes(id))
  ) {
    return null;
  }

  const grade =
    difficulty !== null && Number.isFinite(difficulty)
      ? (resolveCardGrade('kilter', Math.round(difficulty))?.label ?? null)
      : null;
  const display = grade?.replace(/^(.+)\/(V\d+[-+]?)$/i, '$2 ($1)');
  const title = `${name}, ${display ? display + ' ' : ''}Kilter climb at ${angle}°`;
  const description = `${name} is ${display || 'a climb'} on Kilter Board ${label} at ${angle}°, set by ${setter}. ${statsSentence(row)}Light it on your board with Boardsesh.`;
  const url =
    'https://www.boardsesh.com' +
    buildReadableClimbViewPath({
      boardName: 'kilter',
      layoutId,
      sizeId,
      setIds: setIds.join(','),
      angle,
      climbUuid: uuid,
      climbName: name,
    });

  // Never expose frames, account identifiers or a caller-supplied caption.
  let render: PartnerRenderRequest | undefined;
  if (images && frames && /^(?:p\d+r\d+){1,100}$/.test(frames) && isValidFramesString(frames)) {
    const showText = process.env.OG_CARD_TEXT_DISABLED !== '1';
    render = {
      preset: 'card',
      format: 'jpeg',
      theme: PARTNER_CARD_THEME,
      climb: { boardName: 'kilter', layoutId, sizeId, setIds, frames, mirrored: false },
      card: { angle, grade, name: showText ? name : null, setter: showText ? setter : undefined },
    };
  }
  const image = render ? 'https://api.boardsesh.com/v1/previews/kilter.jpg?uuid=' + uuid + '&angle=' + angle : null;
  const preview = KilterPreviewSchema.parse({ uuid, angle, layoutId, name, setter, title, description, url, image });
  return { preview, render };
}
