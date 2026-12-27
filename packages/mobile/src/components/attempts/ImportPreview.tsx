import { createContext, useContext, useEffect, useMemo, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { StyleSheet, View } from 'react-native';
import type { BoardName, Climb } from '@boardsesh/shared-schema';
import type { ReviewClip } from '../../lib/attempts/review';
import { tappedOutcome, type ReadClip, type ReviewGroup } from '../../lib/attempts/review-groups';
import type { AttemptProject } from '../../lib/attempts/types';
import type { Archive } from '../../lib/attempts/use-archive';
import { useBoardPreviewClimb } from '../../hooks/use-board-preview-climb';
import { useDisplayGrade } from '../../hooks/use-display-grade';
import { spacing } from '../../theme/tokens';
import { ClimbHeadingView, ClimbPicture, type ClimbHeadingProps } from './ClimbHeading';
import { ReviewGroupHeader } from './ReviewGroupHeader';
import { ReviewRow } from './ReviewRow';
import { SkeletonPiles } from './ReviewSkeleton';

/**
 * The pictures of the two videos, an attempt and then the send. Null draws the tile that a video without a picture
 * has. Put the `uri` of a bundled photo here, from a climber who agreed to be in every install.
 */
const previewStills: Record<'attempt' | 'send', string | null> = { attempt: null, send: null };

type Shown = { climb: Climb; board: { boardName: BoardName; layoutId: number; sizeId: number; setIds: string } };
/** For whoever has no board yet, or none that has climbs on this phone. */
export const example: Shown = {
  board: { boardName: 'kilter', layoutId: 1, sizeId: 7, setIds: '1,20' },
  climb: {
    uuid: '9E55C65719C2453F94508D7F7567E403',
    name: 'No. 15',
    frames: 'p1143r12p1175r12p1198r13p1202r13p1212r13p1215r13',
    difficulty: '6b/V4',
    angle: 40,
  } as Climb,
};
/** Longer than this, and the example takes the place of a climb that is still being looked for. */
const longestSearchMs = 1_000;

/** A climb on the climber's own board. Null while it is looked for, and then the same one to the end. */
function useShownClimb(): Shown | null {
  const { status, climb, preview } = useBoardPreviewClimb();
  const [shown, setShown] = useState<Shown | null>(null);
  if (!shown && status === 'ready' && climb && preview) {
    const { boardName, layoutId, sizeId, setIds, angle } = preview;
    setShown({ board: { boardName, layoutId, sizeId, setIds }, climb: { ...climb, angle: angle ?? climb.angle } });
  } else if (!shown && status === 'unavailable') {
    setShown(example);
  }
  useEffect(() => {
    const timer = setTimeout(() => setShown((found) => found ?? example), longestSearchMs);
    return () => clearTimeout(timer);
  }, []);
  return shown;
}

const filmed = (id: 'attempt' | 'send', minute: number, seconds: number): ReviewClip => ({
  id,
  filmedMs: new Date(2026, 0, 6, 18, minute).getTime(),
  addedAt: 0,
  durationMs: seconds * 1000,
  width: 1080,
  height: 1920,
  bytes: 1,
  link: previewStills[id] ? 'here' : undefined,
  project: null,
  outcome: id === 'send' ? 'send' : 'try',
});
const clips = [filmed('attempt', 21, 14), filmed('send', 28, 17)];
/** The pile that the list would make of the two. */
function pileOf({ climb, board }: Shown): ReviewGroup {
  const project: AttemptProject = {
    boardName: board.boardName,
    layoutId: board.layoutId,
    angle: climb.angle,
    isMirror: false,
    climbUuid: climb.uuid,
    climbName: climb.name,
    tickUuid: null,
    sessionId: null,
  };
  const read = (clip: ReviewClip): ReadClip => ({
    clip: { ...clip, project },
    project,
    outcome: clip.outcome,
    evidence: 'log',
    hint: null,
    isReady: true,
  });
  return {
    key: 'preview',
    project,
    evidence: 'log',
    loggedAt: new Date(2026, 0, 6, 18, 28).getTime(),
    litAt: null,
    day: null,
    clips: clips.map(read),
  };
}
/** Only what a row asks of the archive for its picture. */
const archive = {
  uri: () => null,
  current: () => true,
  links: { stills: { get: async (id: 'attempt' | 'send') => previewStills[id] } },
} as unknown as Archive;
const ignore = () => {};

const ShownClimb = createContext<Shown>(example);
function PreviewHeading({ detail, isLarge }: ClimbHeadingProps) {
  const { climb, board } = useContext(ShownClimb);
  const { resolveGrade } = useDisplayGrade();
  const grade = resolveGrade(climb, board.boardName);
  return (
    <ClimbHeadingView
      name={climb.name}
      grade={grade.label ? grade : null}
      detail={detail}
      isLarge={isLarge}
      picture={<ClimbPicture climb={climb} board={board} isMirror={false} />}
    />
  );
}

function Pile({ shown }: { shown: Shown }) {
  const group = useMemo(() => pileOf(shown), [shown]);
  return (
    <ShownClimb.Provider value={shown}>
      <ReviewGroupHeader group={group} disabled={false} onChange={ignore} Heading={PreviewHeading} />
      {group.clips.map((reading, index) => (
        <ReviewRow
          key={reading.clip.id}
          archive={archive}
          reading={reading}
          next={tappedOutcome(reading, group)}
          isLast={index === group.clips.length - 1}
          disabled={false}
          onOpen={ignore}
          onFlip={ignore}
        />
      ))}
    </ShownClimb.Provider>
  );
}

/**
 * What an import makes of a session, drawn by the list itself. A picture: nothing in it can be tapped. Without a
 * climb it keeps the room.
 */
export function ImportPreviewView({ shown }: { shown: Shown | null }) {
  const { t } = useTranslation('video');
  return (
    <View
      accessible
      accessibilityRole="image"
      accessibilityLabel={t('linking.introPreview')}
      style={styles.card}
      testID="import-preview"
    >
      <View pointerEvents="none" accessibilityElementsHidden importantForAccessibility="no-hide-descendants">
        {shown ? <Pile shown={shown} /> : <SkeletonPiles count={clips.length} />}
      </View>
    </View>
  );
}

/** With a climb from their own board. */
export function ImportPreview() {
  return <ImportPreviewView shown={useShownClimb()} />;
}

// The header brings its own room above it, for the list.
const styles = StyleSheet.create({ card: { marginTop: -spacing[3] } });
