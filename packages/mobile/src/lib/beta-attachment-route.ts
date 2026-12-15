import type { AscentFeedItem } from '@boardsesh/graphql/operations';
import type { PrivacyPublicationInput } from '@boardsesh/graphql/operations/privacy';
import { toBoardName } from '@boardsesh/board-config';

export type BetaClimbTarget = {
  boardType: string;
  climbUuid: string;
  climbName: string;
  layoutId?: number | null;
  angle: number;
  isMirror: boolean;
  isBenchmark: boolean;
  baseAscensionistCount: number;
  consensusGradeName?: string;
  renderBoard?: AscentFeedItem['renderBoard'];
  frames?: string | null;
  compatibleSizeIds?: number[];
};

export type BetaAttachmentParams = {
  link?: string;
  boardType?: string;
  climbUuid?: string;
  climbName?: string;
  layoutId?: string;
  angle?: string;
  ascensionistCount?: string;
  consensusGradeName?: string;
  audience?: string;
  privacyRevision?: string;
  credentialScope?: string;
  frames?: string;
  compatibleSizeIds?: string;
};

function integerParam(input: string | undefined): number | undefined {
  if (input === undefined || input.trim() === '') {
    return undefined;
  }
  const parsed = Number(input);
  return Number.isSafeInteger(parsed) ? parsed : undefined;
}

export function betaClimbTarget(params: BetaAttachmentParams): BetaClimbTarget | null {
  const angle = integerParam(params.angle);
  if (!params.climbUuid || !params.boardType || !toBoardName(params.boardType) || angle === undefined) {
    return null;
  }
  return {
    boardType: params.boardType,
    climbUuid: params.climbUuid,
    climbName: params.climbName ?? params.climbUuid,
    layoutId: integerParam(params.layoutId),
    angle,
    isMirror: false,
    isBenchmark: false,
    baseAscensionistCount: integerParam(params.ascensionistCount) ?? 0,
    consensusGradeName: params.consensusGradeName,
    frames: params.frames,
    compatibleSizeIds: params.compatibleSizeIds
      ?.split(',')
      .map(Number)
      .filter((sizeId) => Number.isSafeInteger(sizeId) && sizeId > 0),
  };
}

export function betaPublication(params: BetaAttachmentParams): PrivacyPublicationInput | undefined {
  const privacyRevision = integerParam(params.privacyRevision);
  const audience = params.audience;
  if (
    privacyRevision === undefined ||
    privacyRevision < 0 ||
    (audience !== 'public' && audience !== 'followers' && audience !== 'only_me')
  ) {
    return undefined;
  }
  return { audience, privacyRevision };
}

export function betaTargetFromAscent(ascent: AscentFeedItem): BetaClimbTarget {
  return {
    boardType: ascent.boardType,
    climbUuid: ascent.climbUuid,
    climbName: ascent.climbName,
    layoutId: ascent.layoutId,
    angle: ascent.angle,
    isMirror: ascent.isMirror,
    isBenchmark: ascent.isBenchmark,
    // This target comes from a successful ascent, so this is never a first ascent.
    baseAscensionistCount: 1,
    consensusGradeName: ascent.consensusDifficultyName ?? undefined,
    renderBoard: ascent.renderBoard,
    frames: ascent.frames,
  };
}
