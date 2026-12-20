// "Sent on {Brand} before Boardsesh?" under the records card on Progress, and
// at the top of the one-scroll Profile. The whole card opens the import; the ✕
// hides it for good. Pure view: `useLogbookImportCard` decides whether it shows
// on both surfaces, stories render it bare.

import { boardTypeLabel } from '@boardsesh/board-constants';
import { memo, useCallback, useMemo, type ReactNode } from 'react';
import { useTranslation } from 'react-i18next';
import { StyleSheet, View, type AccessibilityActionEvent, type StyleProp, type ViewStyle } from 'react-native';
import { useTheme } from '../../providers/theme-provider';
import { spacing } from '../../theme/tokens';
import { BoardThumbnailView } from '../boards/BoardThumbnail';
import { Card } from '../Card';
import { ChromeIconButton } from '../ChromeIconButton';
import { Icon } from '../Icon';
import { Text } from '../Text';

export type LogbookImportCardViewProps = {
  /** The board type to bring over: its brand names the card. */
  boardType: string;
  /** The climber's own board art, or nothing for the boards glyph. */
  thumbnail?: ReactNode;
  onOpen: () => void;
  onDismiss: () => void;
  /** Replaces Progress's outer spacing; the Profile's list spaces its own cards. */
  style?: StyleProp<ViewStyle>;
};

const DISMISS_ACTION = 'dismiss';

export const LogbookImportCardView = memo(function LogbookImportCardView({
  boardType,
  thumbnail,
  onOpen,
  onDismiss,
  style,
}: LogbookImportCardViewProps) {
  const { t } = useTranslation('you');
  const { systemColors } = useTheme();
  const title = t('mobile.logbookImport.title', { boardName: boardTypeLabel(boardType) });
  const body = t('mobile.logbookImport.body');
  const dismissLabel = t('mobile.logbookImport.dismiss');
  // The card is one button to a screen reader, so the ✕ inside it is offered
  // as a named action on the card rather than lost.
  const accessibilityActions = useMemo(() => [{ name: DISMISS_ACTION, label: dismissLabel }], [dismissLabel]);
  const onAccessibilityAction = useCallback(
    (event: AccessibilityActionEvent) => {
      if (event.nativeEvent.actionName === DISMISS_ACTION) {
        onDismiss();
      }
    },
    [onDismiss],
  );

  return (
    <View style={style ?? styles.inset} testID="logbook-import-card">
      <Card
        onPress={onOpen}
        accessibilityLabel={`${title} ${body}`}
        accessibilityActions={accessibilityActions}
        onAccessibilityAction={onAccessibilityAction}
      >
        <View style={styles.row}>
          {thumbnail ?? <BoardThumbnailView size="regular" aspectRatio={null} placeholder="boards" art={null} />}
          <View style={styles.text}>
            <Text variant="headline">{title}</Text>
            <Text variant="subheadline" color={systemColors.secondaryLabel}>
              {body}
            </Text>
          </View>
          <View style={styles.accessories}>
            <ChromeIconButton
              icon="close"
              appearance="bare"
              onPress={onDismiss}
              accessibilityLabel={dismissLabel}
              testID="logbook-import-card-dismiss"
            />
            <Icon name="chevron.right" size={15} color={systemColors.tertiaryLabel} />
          </View>
        </View>
      </Card>
    </View>
  );
});

const styles = StyleSheet.create({
  inset: { marginHorizontal: spacing[4], marginTop: spacing[3] },
  row: { flexDirection: 'row', alignItems: 'center', gap: spacing[3] },
  text: { flex: 1, gap: 2 },
  accessories: {
    alignSelf: 'stretch',
    alignItems: 'center',
    justifyContent: 'space-between',
    marginTop: -spacing[2],
    marginRight: -spacing[2],
  },
});
