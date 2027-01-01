import { StyleSheet, View } from 'react-native';
import { useTranslation } from 'react-i18next';
import type { RulesTrouble } from '../../lib/video-post/video-rules';
import { useTheme } from '../../providers/theme-provider';
import { spacing } from '../../theme/tokens';
import { Icon } from '../Icon';
import type { IconName } from '../icon-map';
import { InsetGroupedActionRow } from '../InsetGroupedActionRow';
import { InlineSheetError } from '../InlineSheetError';
import { InsetGroupedList, insetGroupedRowStyles } from '../InsetGroupedList';
import { ModalSheet } from '../ModalSheet';
import { MEDIUM_LARGE_SNAP_POINTS } from '../sheet-snap-points';
import type { NestedSheet } from '../report-problem/ReportProblemSheet';
import { SheetTopBar } from '../SheetTopBar';
import { Text } from '../Text';

type BeforeYouPostSheetProps = {
  about?: 'post' | 'comment';
  nested?: NestedSheet;
  visible: boolean;
  isAgreeing: boolean;
  isOffline: boolean;
  trouble: RulesTrouble | null;
  onAgree: () => void;
  onReadRules: () => void;
  onClose: () => void;
  onFullyDismissed: () => void;
  onPresented?: () => void;
};

/** What to know before the first video or the first comment goes up. */
export default function BeforeYouPostSheet({
  about = 'post',
  nested,
  visible,
  isAgreeing,
  isOffline,
  trouble,
  onAgree,
  onReadRules,
  onClose,
  onFullyDismissed,
  onPresented,
}: BeforeYouPostSheetProps) {
  const { t } = useTranslation('video');
  const { systemColors, brandColors } = useTheme();
  const troubles: Record<RulesTrouble, string> = {
    update: t('rules.update'),
    newer: t('rules.newer'),
    busy: t('rules.busy'),
    failed: t('rules.failed'),
  };
  const isComment = about === 'comment';
  const message = trouble ? troubles[trouble] : null;
  const row = (icon: IconName, words: string) => (
    <View style={insetGroupedRowStyles.row} accessible accessibilityLabel={words}>
      <View style={insetGroupedRowStyles.leading}>
        <Icon name={icon} size={22} color={brandColors.primary} />
      </View>
      <View style={insetGroupedRowStyles.text}>
        <Text>{words}</Text>
      </View>
    </View>
  );
  return (
    <ModalSheet
      {...nested}
      visible={visible}
      snapPoints={MEDIUM_LARGE_SNAP_POINTS}
      androidContentSized
      onDisplaced={onClose}
      onClose={onClose}
      onRequestClose={onClose}
      enablePanDownToClose={!isAgreeing}
      onFullyDismissed={onFullyDismissed}
      onPresented={onPresented}
      scrollable
      header={
        <SheetTopBar
          title={isComment ? t('rules.commentTitle') : t('rules.title')}
          leading={{ kind: 'cancel', onPress: onClose, disabled: isAgreeing }}
          trailing={{
            // The word itself, never a ✓: this is what they agree to.
            kind: 'send',
            label: t('rules.agree'),
            onPress: onAgree,
            disabled: isOffline || trouble === 'update',
            loading: isAgreeing,
            prominent: true,
          }}
        />
      }
    >
      <View style={styles.body}>
        <InlineSheetError message={message} visible={visible} scope="video-rules" />
        <InsetGroupedList>
          {row('visibility', t('rules.public'))}
          {row('share', t('rules.share'))}
          {isComment ? row('favorite', t('rules.commentKind')) : null}
          {row('people', isComment ? t('rules.commentPeople') : t('rules.people'))}
          {row('flag', t('rules.reports'))}
          <InsetGroupedActionRow icon="open.external" label={t('rules.read')} onPress={onReadRules} />
        </InsetGroupedList>
        {isOffline ? (
          <Text variant="footnote" color={systemColors.secondaryLabel} style={styles.note}>
            {t('rules.offline')}
          </Text>
        ) : null}
      </View>
    </ModalSheet>
  );
}

const styles = StyleSheet.create({
  body: { paddingHorizontal: spacing[4], paddingTop: spacing[3], paddingBottom: spacing[6], gap: spacing[3] },
  note: { paddingHorizontal: spacing[4] },
});
