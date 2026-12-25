// Screen B, "How points work" (plan 3.5): the explainer's text
// (HowPointsWorkBody) in a sheet. Read-only, so Done sits trailing in the top
// bar and the body has no buttons.

import { memo } from 'react';
import { useTranslation } from 'react-i18next';
import { StyleSheet } from 'react-native';
import { spacing } from '../../theme/tokens';
import { ModalSheet } from '../ModalSheet';
import { SheetTopBar } from '../SheetTopBar';
import { MEDIUM_LARGE_SNAP_POINTS } from '../sheet-snap-points';
import { HowPointsWorkBody } from './HowPointsWorkBody';

export type HowPointsWorkSheetProps = {
  visible: boolean;
  onClose: () => void;
  /** After the sheet has opened and laid out. */
  onPresented?: () => void;
};

export const HowPointsWorkSheet = memo(function HowPointsWorkSheet({
  visible,
  onClose,
  onPresented,
}: HowPointsWorkSheetProps) {
  const { t } = useTranslation('contributions');
  const { t: tCommon } = useTranslation('common');
  return (
    <ModalSheet
      visible={visible}
      onClose={onClose}
      onPresented={onPresented}
      snapPoints={MEDIUM_LARGE_SNAP_POINTS}
      scrollable
      contentContainerStyle={styles.content}
      header={
        <SheetTopBar
          title={t('explain.title')}
          trailing={{
            label: tCommon('actions.done'),
            kind: 'forward',
            onPress: onClose,
            testID: 'how-points-work-done',
          }}
        />
      }
    >
      <HowPointsWorkBody />
    </ModalSheet>
  );
});

const styles = StyleSheet.create({
  content: { paddingHorizontal: spacing[4], paddingTop: spacing[2], paddingBottom: spacing[6] },
});
