// Points on another climber's profile (#8409, profile-integration.md sections
// 3, 5 and 6) for the shot round: Priya at Rung 6 with 1,240 points, seen by
// Sam at Rung 4 with 260, or by a newcomer below the first rung. Props only,
// through the same story Profile as the rest of Profile / Summary.

import { useCallback, useMemo, useRef } from 'react';
import { PROFILE_SECTION_IDS, type ProfileSectionId } from '../../lib/profile-sections';
import type { CompareViewer, PublicPointsShelfDetail } from '../../components/profile/points/public-points-model';
import { ProfilePointsShelfView } from '../../components/profile/points/ProfilePointsShelfView';
import { PublicPointsSection } from '../../components/profile/points/PublicPointsSection';
import type { StoryRenderControls } from '../stories/types';
import {
  STORY_NEW_CLIMBER_STANDING,
  STORY_PUBLIC_POINTS_THIS_MONTH,
  STORY_PUBLIC_STANDING,
  STORY_STANDING,
  type TempPublicRungPlacement,
} from './contributions';
import { ESTABLISHED, PUBLIC_CLIMBER } from './profile-summary-data';
import { ProfileSummaryStory } from './profile-summary-story';

const noop = () => {};
const VIEWER_NAME = 'Sam Okafor';
const PRIYA = { name: 'Priya', avatarName: 'Priya Raman' };

/** Sam, the story viewer: Rung 4 at 260 points, the own-profile fixtures' standing. */
const VIEWER_ON_A_RUNG: CompareViewer = { name: VIEWER_NAME, standing: STORY_STANDING };
/** A newcomer at 12 points, below the first rung. */
const VIEWER_NEW: CompareViewer = { name: VIEWER_NAME, standing: STORY_NEW_CLIMBER_STANDING };
/** Sam's own rung and points, as the planned public field would serve them. */
const OWN_PUBLIC_STANDING = { rung: STORY_STANDING.rung ?? 0, lifetimePoints: STORY_STANDING.lifetimePoints };

/** Story only: Points right under Top sends, so the shot shows it on the first screen. It ships after Logbook. */
export const PUBLIC_POINTS_MOVED_UP: readonly ProfileSectionId[] = [
  'topSends',
  'points',
  ...PROFILE_SECTION_IDS.filter((sectionId) => sectionId !== 'topSends' && sectionId !== 'points'),
];

/** Calls `onReady` once each named part has reported, so a capture waits for the sheet as well as the art. */
function useJointReady(onReady: () => void, parts: readonly string[]) {
  const seen = useRef(new Set<string>());
  return useCallback(
    (part: string) => {
      seen.current.add(part);
      if (parts.every((name) => seen.current.has(name))) {
        onReady();
      }
    },
    [onReady, parts],
  );
}

const PAGE_ONLY = ['page'] as const;
const PAGE_AND_SHEET = ['page', 'sheet'] as const;

export type PublicPointsStoryProps = StoryRenderControls & {
  placement?: TempPublicRungPlacement;
  detail?: PublicPointsShelfDetail;
  sections?: readonly ProfileSectionId[];
  /** Open the compare sheet without a tap, seen by `viewer`. */
  sheet?: 'closed' | 'onARung' | 'new';
};

/** Priya's profile with her rung and Points shelf in one of the shot round's options. */
export function PublicPointsStory({
  placement = 'shelfAndLine',
  detail = 'lifetime',
  sections = PROFILE_SECTION_IDS,
  sheet = 'closed',
  onReady,
  onError,
}: PublicPointsStoryProps) {
  const ready = useJointReady(onReady, sheet === 'closed' ? PAGE_ONLY : PAGE_AND_SHEET);
  const pageReady = useCallback(() => ready('page'), [ready]);
  const sheetReady = useCallback(() => ready('sheet'), [ready]);
  const viewer = sheet === 'new' ? VIEWER_NEW : VIEWER_ON_A_RUNG;
  const body = useMemo(
    () => ({
      kind: 'ready' as const,
      sections,
      contributionStanding: STORY_PUBLIC_STANDING,
      rungPlacement: placement,
      publicPoints: (
        <PublicPointsSection
          standing={STORY_PUBLIC_STANDING}
          owner={PRIYA}
          viewer={viewer}
          onOpenYourPoints={noop}
          detail={detail}
          pointsThisMonth={STORY_PUBLIC_POINTS_THIS_MONTH}
          initialSheetOpen={sheet !== 'closed'}
          onSheetPresented={sheetReady}
        />
      ),
    }),
    [sections, placement, viewer, detail, sheet, sheetReady],
  );
  return <ProfileSummaryStory fixture={PUBLIC_CLIMBER} body={body} onReady={pageReady} onError={onError} />;
}

/** D1 C: your own Profile with your rung after your own counts, and your own Points shelf. */
export function OwnRungLineStory(controls: StoryRenderControls) {
  const body = useMemo(
    () => ({
      kind: 'ready' as const,
      contributionStanding: OWN_PUBLIC_STANDING,
      rungPlacement: 'shelfAndLineOwn' as const,
      shelves: { points: <ProfilePointsShelfView standing={STORY_STANDING} onOpen={noop} /> },
    }),
    [],
  );
  return <ProfileSummaryStory fixture={ESTABLISHED} body={body} {...controls} />;
}
