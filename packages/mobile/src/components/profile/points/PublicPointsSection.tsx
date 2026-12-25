// The Points section of another climber's profile (#8409): their shelf, and
// the compare sheet its row opens. Props only: the standing is
// `PublicUserProfile.contributionStanding`, null when the visitor may not see
// it, and then this draws nothing.
// The "You" row waits for the sheet to finish closing before it opens Your
// points, so the push never lands under a sheet still on screen.

import { memo, useCallback, useRef, useState } from 'react';
import { PublicPointsCompareSheet } from './PublicPointsCompareSheet';
import { PublicPointsShelf } from './PublicPointsShelf';
import {
  publicRungOf,
  type CompareOwner,
  type CompareViewer,
  type PublicContributionStanding,
} from './public-points-model';

export type PublicPointsSectionProps = {
  /** The owner's standing. Null, undefined or a rung under 1 draws nothing. */
  standing: PublicContributionStanding | null | undefined;
  owner: CompareOwner;
  /** Who is looking, for the sheet's "You" row; null leaves it out. */
  viewer: CompareViewer | null;
  /** Opens Your points (`/contributions`). */
  onOpenYourPoints: () => void;
  /** The shelf's row was tapped and the sheet is opening. */
  onSheetOpen?: () => void;
  /** Stories only: the sheet starts open, so a screenshot needs no tap. */
  initialSheetOpen?: boolean;
  onSheetPresented?: () => void;
};

export const PublicPointsSection = memo(function PublicPointsSection({
  standing,
  owner,
  viewer,
  onOpenYourPoints,
  onSheetOpen,
  initialSheetOpen = false,
  onSheetPresented,
}: PublicPointsSectionProps) {
  const [sheetOpen, setSheetOpen] = useState(initialSheetOpen);
  const openYourPointsAfterClose = useRef(false);
  const openSheet = useCallback(() => {
    onSheetOpen?.();
    setSheetOpen(true);
  }, [onSheetOpen]);
  const closeSheet = useCallback(() => setSheetOpen(false), []);
  const chooseYourPoints = useCallback(() => {
    openYourPointsAfterClose.current = true;
    setSheetOpen(false);
  }, []);
  const handleDismissed = useCallback(() => {
    if (openYourPointsAfterClose.current) {
      openYourPointsAfterClose.current = false;
      onOpenYourPoints();
    }
  }, [onOpenYourPoints]);

  if (!standing || publicRungOf(standing) === null) {
    return null;
  }
  return (
    <>
      <PublicPointsShelf standing={standing} onOpen={openSheet} />
      <PublicPointsCompareSheet
        visible={sheetOpen}
        onClose={closeSheet}
        onPresented={onSheetPresented}
        onFullyDismissed={handleDismissed}
        owner={owner}
        standing={standing}
        viewer={viewer}
        onOpenYourPoints={chooseYourPoints}
      />
    </>
  );
});
