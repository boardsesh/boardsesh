import { and, eq, sql } from 'drizzle-orm';
import { isValidFramesString } from '@boardsesh/board-render';
import { publicClimbCondition, qualityInputCountSql } from '@boardsesh/db/queries';
import { boardClimbs, boardClimbStats as stats } from '@boardsesh/db/schema';
import { buildReadableClimbViewPath } from '@boardsesh/play-view/readable-url-utils';
import { KilterPreviewSchema } from '@boardsesh/public-api';
import type { PartnerDatabase } from '../../auth/partner/tables';
import { runInPartnerTransaction } from '../../auth/partner/transaction';
import { sharedClimbUuidSql } from '../../graphql/resolvers/shared/sql-expressions';
import { resolveCardGrade } from '../og-family/card-model';
import { PARTNER_CARD_THEME, type PartnerRenderRequest } from '../partner-render';
import { minimumKilterSetup, kilterSetupLabel } from './kilter-setup';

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
  const resolved = sharedClimbUuidSql('kilter', uuid);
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
          ratings: qualityInputCountSql({
            upstreamQualityAverage: sql`${stats.upstreamQualityAverage}`,
            boardseshQualityCount: sql`${stats.boardseshQualityCount}`,
          }).mapWith(Number),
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
  const config = minimumKilterSetup(layoutId, row);
  if (!config || !name || !setter || name.length > 100 || setter.length > 100) {
    return null;
  }
  const { sizeId, setIds } = config;
  const labels = kilterSetupLabel(layoutId, sizeId, setIds);
  if (!labels) {
    return null;
  }
  const { setup, boardLine } = labels;

  const grade =
    difficulty !== null && Number.isFinite(difficulty)
      ? (resolveCardGrade('kilter', Math.round(difficulty))?.label ?? null)
      : null;
  const display = grade?.replace(/^(.+)\/(V\d+[-+]?)$/i, '$2 ($1)');
  const title = `${name}, ${display ? display + ' ' : ''}Kilter climb at ${angle}°`;
  const description = `${name} is ${display || 'a climb'} on Kilter Board ${setup} at ${angle}°, set by ${setter}. ${statsSentence(row)}Light it on your board with Boardsesh.`;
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
  let render: Extract<PartnerRenderRequest, { preset: 'card' }> | undefined;
  if (images && frames && /^(?:p\d+r\d+){1,100}$/.test(frames) && isValidFramesString(frames)) {
    const showText = process.env.OG_CARD_TEXT_DISABLED !== '1';
    render = {
      preset: 'card',
      format: 'jpeg',
      theme: PARTNER_CARD_THEME,
      climb: { boardName: 'kilter', layoutId, sizeId, setIds, frames, mirrored: false },
      card: {
        boardLine,
        angle,
        grade,
        name: showText ? name : null,
        setter: showText ? setter : undefined,
      },
    };
  }
  const image = render ? 'https://api.boardsesh.com/v1/previews/kilter.jpg?uuid=' + uuid + '&angle=' + angle : null;
  const preview = KilterPreviewSchema.parse({
    uuid,
    angle,
    layoutId,
    sizeId,
    setIds,
    setup,
    name,
    setter,
    title,
    description,
    url,
    image,
  });
  return { preview, render };
}
