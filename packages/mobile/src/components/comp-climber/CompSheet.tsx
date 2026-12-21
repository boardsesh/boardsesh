import { memo } from 'react';
import { StyleSheet, View } from 'react-native';
import { useTranslation } from 'react-i18next';
import type { CompViewerModel } from '../../lib/comps/comp-viewer-types';
import { useCompTimeZone } from '../../lib/comps/comp-time-zone';
import { useTheme } from '../../providers/theme-provider';
import { spacing } from '../../theme/tokens';
import { ModalSheet } from '../ModalSheet';
import { SheetTopBar } from '../SheetTopBar';
import { Text } from '../Text';
import { MEDIUM_SNAP_POINTS } from '../sheet-snap-points';
import { CompLives } from '../comp-setup/CompLives';
import { entrantLabel, formatCompTime } from './comp-climber-text';

export type CompSheetProps = {
  visible: boolean;
  onClose: () => void;
  /** The board's comp; null while it loads or once it ends. */
  model: CompViewerModel | null;
  /** Opens the Comp screen. Absent while there is no comp to open. */
  onWatch?: () => void;
};

/**
 * Behind the wall button's "Comp on this board": what is on, who is on the
 * mat, and when the board is free again. It says what Boardsesh does (it won't
 * light the board while a category is live) and asks, never claims, that other
 * apps stay off it: nothing stops them.
 */
export const CompSheet = memo(function CompSheet({ visible, onClose, model, onWatch }: CompSheetProps) {
  const { t, i18n } = useTranslation('comps');
  const { systemColors } = useTheme();
  const timeZone = useCompTimeZone();
  const nextTime = model?.nextCategory ? formatCompTime(model.nextCategory.startAt, i18n.language, timeZone) : null;
  return (
    <ModalSheet
      visible={visible}
      onClose={onClose}
      snapPoints={MEDIUM_SNAP_POINTS}
      androidContentSized
      scrollable
      header={
        <SheetTopBar
          title={t('climber.sheet.title')}
          leading={{ kind: 'close', onPress: onClose, accessibilityLabel: t('climber.sheet.close') }}
          // The primary action, a brand capsule. "Open" is short enough to keep
          // the title centred; the spoken name, "Open the comp", says where.
          trailing={
            model && onWatch
              ? {
                  kind: 'forward',
                  prominent: true,
                  label: t('climber.sheet.open'),
                  accessibilityLabel: t('climber.sheet.watch'),
                  onPress: onWatch,
                  testID: 'comp-sheet-watch',
                }
              : undefined
          }
        />
      }
    >
      <View style={styles.content} testID="comp-sheet">
        {model ? (
          <>
            <Text variant="headline">{model.compName}</Text>
            <Text variant="body" color={systemColors.secondaryLabel}>
              {t('climber.sheet.body', { comp: model.compName })}
            </Text>
            {model.focus && model.climb ? (
              <Text variant="subheadline">
                {t('climber.sheet.now', { category: model.focus.name, position: model.climb.position })}
              </Text>
            ) : null}
            {model.upNow ? (
              <View style={styles.upNow}>
                <Text variant="subheadline">
                  {t('climber.sheet.upNow', { name: entrantLabel(model.upNow.entrant, t) })}
                </Text>
                <CompLives lives={model.upNow.lives} />
              </View>
            ) : null}
            {model.nextCategory && nextTime ? (
              <Text variant="subheadline" color={systemColors.secondaryLabel}>
                {t('climber.sheet.nextCategory', { category: model.nextCategory.name, time: nextTime })}
              </Text>
            ) : null}
            <Text variant="footnote" color={systemColors.secondaryLabel}>
              {t('climber.sheet.otherApps')}
            </Text>
          </>
        ) : (
          <Text variant="body" color={systemColors.secondaryLabel}>
            {t('climber.screen.loading')}
          </Text>
        )}
      </View>
    </ModalSheet>
  );
});

const styles = StyleSheet.create({
  content: { paddingHorizontal: spacing[5], paddingTop: spacing[4], paddingBottom: spacing[6], gap: spacing[3] },
  upNow: { flexDirection: 'row', alignItems: 'center', gap: spacing[3], flexWrap: 'wrap' },
});
