// Points on another climber's profile (#8409, profile-integration.md sections
// 3 and 6): Priya at Rung 6 with 1,240 points, seen by
// Sam at Rung 4 with 260, or by a newcomer below the first rung. Props only,
// through the same story Profile as the rest of Profile / Summary.

import { useCallback, useMemo, useRef } from 'react';
import { PROFILE_SECTION_IDS, type ProfileSectionId } from '../../lib/profile-sections';
import { compareOwnerOf, type CompareViewer } from '../../components/profile/points/public-points-model';
import { PublicPointsSection } from '../../components/profile/points/PublicPointsSection';
import type { StoryRenderControls } from '../stories/types';
import { STORY_NEW_CLIMBER_STANDING, STORY_PUBLIC_STANDING, STORY_STANDING } from './contributions';
import { PUBLIC_CLIMBER } from './profile-summary-data';
import { ProfileSummaryStory } from './profile-summary-story';

const noop = () => {};
const VIEWER_NAME = 'Sam Okafor';
/** Priya named as the profile screen names her: the first word for copy, the whole name for initials. */
const PRIYA = compareOwnerOf('Priya Raman', null);
/** A long first name, for the largest text sizes: "Alexander" must not break mid-word. */
const ALEXANDER = compareOwnerOf('Alexander Lindqvist', null);

/** Sam, the story viewer: Rung 4 at 260 points, the own-profile fixtures' standing. */
const VIEWER_ON_A_RUNG: CompareViewer = { name: VIEWER_NAME, standing: STORY_STANDING };
/** A newcomer at 12 points, below the first rung. */
const VIEWER_NEW: CompareViewer = { name: VIEWER_NAME, standing: STORY_NEW_CLIMBER_STANDING };

/** Story only: Points first, so the shot shows it on the first screen. It ships after Logbook. */
export const PUBLIC_POINTS_MOVED_UP: readonly ProfileSectionId[] = [
  'points',
  ...PROFILE_SECTION_IDS.filter((sectionId) => sectionId !== 'points'),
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
  sections?: readonly ProfileSectionId[];
  /** Open the compare sheet without a tap, seen by `viewer`. */
  sheet?: 'closed' | 'onARung' | 'new';
  /** Story only: name the owner "Alexander Lindqvist" instead of Priya, for the large-text shot. */
  longOwnerName?: boolean;
};

/** Priya's profile: "· Rung 6" on her follower line and her Points shelf after Logbook. */
export function PublicPointsStory({
  sections = PROFILE_SECTION_IDS,
  sheet = 'closed',
  longOwnerName = false,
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
      publicPoints: (
        <PublicPointsSection
          standing={STORY_PUBLIC_STANDING}
          owner={longOwnerName ? ALEXANDER : PRIYA}
          viewer={viewer}
          onOpenYourPoints={noop}
          initialSheetOpen={sheet !== 'closed'}
          onSheetPresented={sheetReady}
        />
      ),
    }),
    [sections, viewer, sheet, sheetReady, longOwnerName],
  );
  return <ProfileSummaryStory fixture={PUBLIC_CLIMBER} body={body} onReady={pageReady} onError={onError} />;
}
