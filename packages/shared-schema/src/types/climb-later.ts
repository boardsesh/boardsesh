// Climb later (#6002): the climber's favourites. `AddClimbLaterInput` and
// `RemoveClimbLaterInput` are how test builds and writes still waiting on a phone
// name one; the server writes a favourite for both.

export type AddClimbLaterInput = {
  boardType: string;
  climbUuid: string;
  angle?: number | null;
  /** Ignored by the server, like `savedAt`: a favourite holds neither. */
  isMirror?: boolean | null;
  savedAt?: string | null;
};

export type RemoveClimbLaterInput = {
  boardType: string;
  climbUuid: string;
  savedAt?: string | null;
};

export type ClimbLaterEntry = {
  boardType: string;
  climbUuid: string;
  angle: number | null;
  /** Always false. */
  isMirror: boolean;
  savedAt: string;
  /** The climber has a flash or send of it in their logbook. */
  isSent: boolean;
  /** The uuids behind the entry: the climb's own, a duplicate's, or several. */
  savedUuids: string[];
};

/** What a confirm says before the list is cleared, and what the clear is sent with. */
export type ClimbLaterClearPreview = {
  climbCount: number;
  sentCount: number;
  savedBefore: string | null;
};

export type ClimbLaterClearScope = 'ALL' | 'SENT';

export type ClearClimbLaterListInput = {
  scope: ClimbLaterClearScope;
  savedBefore: string;
  /** What the climber was told. When more would go by now, nothing does. */
  confirmedCount?: number | null;
};

export type ClearClimbLaterListResult = {
  /** Each by its canonical climb, with the uuids it was saved under. */
  removed: Array<{ boardType: string; climbUuid: string; savedUuids: string[] }>;
  /** More would go than `confirmedCount`, so nothing did. */
  confirmAgain: boolean;
};
