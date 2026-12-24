/** What a `climb_video_*` notification is about. See `ClimbVideoNotice` in the SDL. */
export type ClimbVideoNotice = {
  videoId: string;
  removedReason:
    | 'CHECKING'
    | 'DID_NOT_AGREE'
    | 'ABUSE'
    | 'CHILD_OR_PRIVATE'
    | 'NOT_THEIRS'
    | 'NOT_THE_CLIMB'
    | 'OTHER'
    | 'WALL_OWNER'
    | null;
  reportOutcome: 'TAKEN_DOWN' | 'LEFT_UP' | 'GONE' | null;
};
