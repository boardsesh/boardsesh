import type { ClimbLaterIntroContent } from '../../lib/climb-later/climb-later-intro-rule';
import { ModalSheet } from '../ModalSheet';
import { ClimbLaterIntroTopBar, ClimbLaterIntroView, useClimbLaterIntroTitle } from './ClimbLaterIntroView';
import { useClimbLaterIntroSize, withPlainSpaces } from './use-climb-later-intro-size';

export type ClimbLaterIntroSheetProps = {
  visible: boolean;
  content: ClimbLaterIntroContent;
  /** The X. */
  onClose: () => void;
  onSeeList: () => void;
  /** Swiped away, or dropped by the phone. */
  onClosedByPhone?: () => void;
  onPresented?: () => void;
  onDisplaced?: () => void;
  onFullyDismissed?: () => void;
};

/** The introduction as a climber sees it. What it counts and opens is `ClimbLaterIntroPrompt`'s. */
export function ClimbLaterIntroSheet({
  visible,
  content,
  onClose,
  onSeeList,
  onClosedByPhone,
  onPresented,
  onDisplaced,
  onFullyDismissed,
}: ClimbLaterIntroSheetProps) {
  const title = useClimbLaterIntroTitle(content);
  const { snapPoints, onPageLayout, bottomInset } = useClimbLaterIntroSize();
  return (
    <ModalSheet
      visible={visible}
      scrollable
      snapPoints={snapPoints}
      androidContentSized
      // Text too long for the screen runs on under the sheet's edge, instead of a line cut above it.
      bodyClearsBottomInset
      accessibilityLabel={withPlainSpaces(title)}
      onPresented={onPresented}
      onClose={onClosedByPhone}
      onDisplaced={onDisplaced}
      onFullyDismissed={onFullyDismissed}
      header={<ClimbLaterIntroTopBar onClose={onClose} onSeeList={onSeeList} />}
    >
      <ClimbLaterIntroView content={content} bottomInset={bottomInset} onLayout={onPageLayout} />
    </ModalSheet>
  );
}
