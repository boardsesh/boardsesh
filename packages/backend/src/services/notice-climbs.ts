import { boardClimbs } from '@boardsesh/db/schema';

/** What a notification, or a group of them, says about its climb. */
export type NoticeClimbFields = {
  climbUuid?: string | null;
  climbName?: string | null;
  boardType?: string | null;
  climbLayoutId?: number | null;
  climbAngle?: number | null;
  climbFrames?: string | null;
  climbCompatibleSizeIds?: number[] | null;
  climbCharacteristics?: string[] | null;
};

/** What `setNoticeClimb` wants of the climb. */
export const noticeClimbColumns = {
  name: boardClimbs.name,
  layoutId: boardClimbs.layoutId,
  angle: boardClimbs.angle,
  frames: boardClimbs.frames,
  compatibleSizeIds: boardClimbs.compatibleSizeIds,
  characteristics: boardClimbs.characteristics,
};
type NoticeClimb = Pick<typeof boardClimbs.$inferSelect, keyof typeof noticeClimbColumns>;

/**
 * Puts a climb on a notice. Leave out `climb` when the recipient can't open it any
 * more: then its name and its holds stay out of the notice too.
 */
export function setNoticeClimb(
  notice: NoticeClimbFields,
  boardName: string,
  climbUuid: string,
  climb: NoticeClimb | null | undefined,
) {
  notice.climbUuid = climbUuid;
  notice.boardType = boardName;
  notice.climbName = climb?.name;
  notice.climbLayoutId = climb?.layoutId;
  notice.climbAngle = climb?.angle;
  notice.climbFrames = climb?.frames;
  notice.climbCompatibleSizeIds = climb?.compatibleSizeIds;
  notice.climbCharacteristics = climb?.characteristics;
}
