import { useCallback } from 'react';
import { StyleSheet, View } from 'react-native';
import { useTranslation } from 'react-i18next';
import { useUnsavedSheetGuard } from '../../hooks/use-unsaved-sheet-guard';
import { useTheme } from '../../providers/theme-provider';
import { spacing } from '../../theme/tokens';
import { BetaUrlField } from '../beta-link/BetaUrlField';
import { useBetaLinkForm, type BetaLinkForm, type BetaLinkTarget } from '../beta-link/use-beta-link-form';
import { InlineSheetError } from '../InlineSheetError';
import { ModalSheet } from '../ModalSheet';
import { MEDIUM_LARGE_SNAP_POINTS } from '../sheet-snap-points';
import { SheetTopBar } from '../SheetTopBar';
import { Text } from '../Text';

type ReelLinkSheetProps = {
  target: BetaLinkTarget;
  visible: boolean;
  onClose: () => void;
  onAdded: () => void;
  onFullyDismissed: () => void;
};

/** For a reel that is on Instagram or TikTok already: paste its link, and it is on the climb. */
export default function ReelLinkSheet({ target, visible, onClose, onAdded, onFullyDismissed }: ReelLinkSheetProps) {
  const form = useBetaLinkForm({ target, visible, onAttached: onAdded });
  return (
    <ReelLinkSheetView
      form={form}
      scope={target.climbUuid}
      visible={visible}
      onClose={onClose}
      onFullyDismissed={onFullyDismissed}
    />
  );
}

type ReelLinkSheetViewProps = Pick<ReelLinkSheetProps, 'visible' | 'onClose' | 'onFullyDismissed'> & {
  form: BetaLinkForm;
  /** The climb it is for. */
  scope: string;
  onPresented?: () => void;
};

export function ReelLinkSheetView({
  form,
  scope,
  visible,
  onClose,
  onFullyDismissed,
  onPresented,
}: ReelLinkSheetViewProps) {
  const { t } = useTranslation('video');
  const { systemColors } = useTheme();
  const { url, change, reset, invalid, canSubmit, isPending, submit, submitError } = form;
  const guard = useUnsavedSheetGuard({
    visible,
    dirty: url.trim().length > 0,
    busy: isPending,
    onClose,
    onDiscard: reset,
    scope,
  });
  const dismissed = useCallback(() => {
    reset();
    onFullyDismissed();
  }, [reset, onFullyDismissed]);
  return (
    <ModalSheet
      visible={visible}
      snapPoints={MEDIUM_LARGE_SNAP_POINTS}
      androidContentSized
      onDisplaced={onClose}
      onClose={guard.requestClose}
      onRequestClose={guard.requestClose}
      enablePanDownToClose={guard.enablePanDownToClose}
      onFullyDismissed={dismissed}
      onPresented={onPresented}
      scrollable
      header={
        <SheetTopBar
          title={t('link.title')}
          leading={{ kind: 'cancel', onPress: guard.requestClose, disabled: isPending }}
          trailing={{
            kind: 'confirm',
            label: t('link.add'),
            onPress: submit,
            disabled: !canSubmit,
            loading: isPending,
            prominent: true,
          }}
        />
      }
    >
      <View style={styles.body}>
        <InlineSheetError message={submitError} visible={visible} scope={scope} />
        <BetaUrlField
          value={url}
          invalid={invalid}
          placeholder={t('link.paste')}
          onChangeText={change}
          onSubmit={submit}
        />
        <Text variant="footnote" color={systemColors.secondaryLabel}>
          {t('link.note')}
        </Text>
      </View>
    </ModalSheet>
  );
}

const styles = StyleSheet.create({
  body: { paddingHorizontal: spacing[4], paddingTop: spacing[3], paddingBottom: spacing[6], gap: spacing[3] },
});
