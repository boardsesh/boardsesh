import { and, eq } from 'drizzle-orm';
import { boardClimbs, boardClimbStats } from '@boardsesh/db/schema';
import { toFlatFrames } from '@boardsesh/board-constants';
import { toBoardName } from '@boardsesh/board-config';
import { isValidFramesString } from '@boardsesh/board-render';
import type { ShareTarget } from '@boardsesh/play-view/short-links';
import { db } from '../../db/client';
import { kilterSetupLabel } from '../public-api/kilter-setup';
import { listedClimb } from '../public-share-target';
import { renderOgFamilyArt } from '../board-render';
import {
  buildPartnerImageCacheKey,
  partnerCardArt,
  partnerCardContent,
  renderPartnerImage,
  PARTNER_CARD_THEME,
  type PartnerRenderRequest,
} from '../partner-render';
import { createSprayOgCardDeps, renderSprayOgCard } from '../spray-og-card';
import { resolveCardGrade } from './card-model';

// Only publicly listed catalogue previews may use the Reddit layout. Partner
// tick images still go through the mandatory credit encoder and its own cache.
export async function drawClimbPreview(request: Extract<PartnerRenderRequest, { preset: 'card' }>, reddit = false) {
  if (!reddit) {
    return (await renderPartnerImage(request)).image.bytes;
  }
  const { climb } = request;
  const result = await renderOgFamilyArt({
    reddit,
    partnerLane: true,
    cacheKey: buildPartnerImageCacheKey(request),
    art: partnerCardArt(climb),
    content: partnerCardContent(request),
  });
  return result.buffer;
}

export async function readClimbCard(target: Extract<ShareTarget, { kind: 'climb' | 'spray' }>, fontFamily: string) {
  const boardName = target.kind === 'spray' ? 'spray' : toBoardName(target.boardName);
  if (!boardName) {
    return null;
  }
  const { angle, climbUuid } = target;
  const [row] = await db
    .select({
      name: boardClimbs.name,
      setter: boardClimbs.setterUsername,
      frames: boardClimbs.frames,
      layoutId: boardClimbs.layoutId,
      difficulty: boardClimbStats.displayDifficulty,
    })
    .from(boardClimbs)
    .leftJoin(
      boardClimbStats,
      and(
        eq(boardClimbStats.boardType, boardClimbs.boardType),
        eq(boardClimbStats.climbUuid, boardClimbs.uuid),
        eq(boardClimbStats.angle, angle),
      ),
    )
    .where(and(eq(boardClimbs.uuid, climbUuid), eq(boardClimbs.boardType, boardName), listedClimb()))
    .limit(1);
  if (!row || (target.kind === 'climb' && row.layoutId !== target.layoutId)) {
    return null;
  }
  const name = row.name?.trim() || 'Climb';
  const grade =
    row.difficulty === null ? null : (resolveCardGrade(boardName, Math.round(row.difficulty))?.label ?? null);
  const title = [name, grade, boardName + ' ' + angle + '°'].filter(Boolean).join(' · ');
  const description = row.setter ? title + ' by ' + row.setter : title;
  const show = process.env.OG_CARD_TEXT_DISABLED !== '1';
  const frames = toFlatFrames(row.frames, boardName);
  if (!frames || !isValidFramesString(frames)) {
    return null;
  }
  const draw = async (reddit = false) => {
    const setter = show ? (row.setter ?? undefined) : undefined;
    if (target.kind === 'spray') {
      const result = await renderSprayOgCard(
        {
          layoutId: row.layoutId,
          frames,
          format: 'jpeg',
          card: {
            name: show ? name : undefined,
            grade: grade ?? undefined,
            setter,
            angle,
            fontFamily,
            ...(reddit && { reddit }),
          },
        },
        createSprayOgCardDeps(),
      );
      return result.kind === 'card' ? result.buffer : null;
    }
    const setIds = target.setIds.split(',').map(Number);
    const setup = boardName === 'kilter' ? kilterSetupLabel(row.layoutId, target.sizeId, setIds) : undefined;
    return drawClimbPreview(
      {
        preset: 'card',
        format: 'jpeg',
        theme: PARTNER_CARD_THEME,
        climb: {
          boardName,
          layoutId: row.layoutId,
          sizeId: target.sizeId,
          setIds,
          frames,
          mirrored: false,
        },
        card: { name: show ? name : null, grade, setter, angle, boardLine: setup?.boardLine },
      },
      reddit,
    );
  };
  return { name, title, description, draw };
}
