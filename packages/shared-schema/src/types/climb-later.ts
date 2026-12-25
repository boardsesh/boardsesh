// Climb later (#6002). A save belongs to (userId, boardType, climbUuid); angle
// and isMirror record how the climb was seen.

export type AddClimbLaterInput = {
  boardType: string;
  climbUuid: string;
  angle?: number | null;
  isMirror?: boolean | null;
  savedAt?: string | null;
};

export type RemoveClimbLaterInput = {
  boardType: string;
  climbUuid: string;
  /** The savedAt of the save being removed, not the time of the tap. */
  savedAt?: string | null;
};

export type ClimbLaterEntry = {
  boardType: string;
  climbUuid: string;
  angle: number | null;
  isMirror: boolean;
  savedAt: string;
};
