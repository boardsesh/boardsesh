import { and, inArray } from 'drizzle-orm';
import { boardClimbs } from '@boardsesh/db/schema';
import { normalizeBetaVideoUrl } from '@boardsesh/shared-schema';
import { db } from '../../db/client';
import { REPORT_ANSWER_NOTICE_TYPES } from '../../graphql/resolvers/shared/notification-feed-types';
import { openableClimbCondition } from '../hosted-beta/admission';
import { noticeClimbColumns, setNoticeClimb, type NoticeClimbFields } from '../notice-climbs';
import { betaPrivacyEntityId } from '../privacy';

type LinkOnClimb = { boardType: string; climbUuid: string; link: string };

/**
 * What a notice about a link has as its `entity_id`: the climb and the link, without
 * the part of an Instagram address that says who shared it.
 */
export const linkEntityId = ({ boardType, climbUuid, link }: LinkOnClimb) =>
  betaPrivacyEntityId(boardType, climbUuid, normalizeBetaVideoUrl(link));

export function readLinkEntityId(entityId: string | null | undefined): LinkOnClimb | null {
  const [, boardType, climbUuid, link] = /^([^:]+):([^:]+):(.+)$/s.exec(entityId ?? '') ?? [];
  return link ? { boardType, climbUuid, link } : null;
}

const aboutLinks: readonly string[] = REPORT_ANSWER_NOTICE_TYPES.filter((type) => type !== 'climber_report_answered');

/**
 * Adds the climb to the notices about a link among these notifications or groups. Its
 * name and its holds stay out when the recipient can't open it any more.
 */
export async function enrichLinkNotices(
  targets: (NoticeClimbFields & { type: string; entityId?: string | null })[],
  recipientId: string,
) {
  const notices = targets.flatMap((notice) => {
    const on = aboutLinks.includes(notice.type) ? readLinkEntityId(notice.entityId) : null;
    return on ? [{ notice, ...on }] : [];
  });
  if (notices.length === 0) {
    return;
  }
  const uuids = notices.map(({ climbUuid }) => climbUuid);
  const climbs = await db
    .select({ uuid: boardClimbs.uuid, boardType: boardClimbs.boardType, ...noticeClimbColumns })
    .from(boardClimbs)
    .where(and(inArray(boardClimbs.uuid, uuids), openableClimbCondition(recipientId)));
  for (const { notice, boardType, climbUuid } of notices) {
    const climb = climbs.find((candidate) => candidate.uuid === climbUuid && candidate.boardType === boardType);
    setNoticeClimb(notice, boardType, climbUuid, climb);
  }
}
