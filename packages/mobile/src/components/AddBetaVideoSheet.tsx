// Both the play drawer and standalone sheets keep this form mounted while
// Instagram opens, so the posted link can be attached on return.
import { useScopedSheetError } from '../hooks/use-scoped-sheet-error';
import { InlineSheetError } from './InlineSheetError';
import { useUnsavedSheetGuard } from '../hooks/use-unsaved-sheet-guard';
import { AccessibleBottomSheetTextInput as BottomSheetTextInput } from './AccessibleBottomSheetTextInput';
import { lazy, Suspense, useCallback, useMemo, useRef, useState } from 'react';
import { ActivityIndicator, View, StyleSheet, type ViewInstance } from 'react-native';

import { useTranslation } from 'react-i18next';
import * as Clipboard from 'expo-clipboard';
import * as Haptics from 'expo-haptics';
import type { BoardName, Climb } from '@boardsesh/shared-schema';
import { isBetaVideoUrl, isInstagramShareUrl, isInstagramUrl, isTikTokUrl } from '@boardsesh/shared-schema';
import { buildInstagramCaption } from '@boardsesh/climb-actions';
import { SHARED_EVENTS } from '@boardsesh/analytics';
import { ModalSheet } from './ModalSheet';
import { Text } from './Text';
import { Button } from './Button';
import { SheetTopBar } from './SheetTopBar';
import { useSheetScrollIntoView } from './sheet-scroll-into-view';
import { openInstagram } from '../lib/instagram';
import { climbShareTarget } from '../lib/climb-share-target';
import { useHighlightShare } from '../hooks/use-highlight-share';
import { track } from '../lib/analytics';
import { useAttachBetaLink } from '../lib/graphql/hooks';
import { extractGraphqlMessage } from '../lib/graphql/extract-error-message';
import { useToast } from '../providers/toast-provider';
import { useTheme } from '../providers/theme-provider';
import { useFeatureFlag } from '../providers/feature-flag-context';
import { spacing, borderRadius } from '../theme/tokens';
import { textStyles } from '../theme/typography';
import { LARGE_SNAP_POINTS } from './sheet-snap-points';
import type { UploadState } from './hosted-beta/PrivateBetaSection';

const BetaReelLauncher = lazy(() => import('./highlight-share/BetaReelLauncher'));
const PrivateBetaSection = lazy(() => import('./hosted-beta/PrivateBetaSection'));

type AddBetaVideoSheetProps = {
  visible: boolean;
  climb: Climb | null;
  boardName: BoardName;
  layoutId: number;
  sizeId: number;
  setIds: string;
  angle: number;
  /** Request an animated close (pan-down, after submit). */
  onClose: () => void;
  /** Fired once the dismiss animation has settled — safe to unmount/clear.
   * Optional: always-mounted hosts (PlayDrawer) don't unmount, so they omit it. */
  onFullyDismissed?: () => void;
};

export function AddBetaVideoSheet({
  visible,
  climb,
  boardName,
  layoutId,
  sizeId,
  setIds,
  angle,
  onClose,
  onFullyDismissed,
}: AddBetaVideoSheetProps) {
  const { t } = useTranslation('session');
  const { showToast } = useToast();
  const { systemColors } = useTheme();
  const [url, setUrl] = useState('');
  const hostedBeta = useFeatureFlag('hosted-beta') === true;
  const [privateVideosOpen, setPrivateVideosOpen] = useState(false);
  const [uploadState, setUploadState] = useState<UploadState>('idle');
  const showingVideos = hostedBeta && privateVideosOpen;
  const uploading = uploadState === 'uploading';
  const paused = uploadState === 'paused';
  const shareHighlights = useHighlightShare();
  const target = useMemo(
    () =>
      visible && climb && shareHighlights
        ? climbShareTarget(climb, { boardName, layoutId, sizeId, setIds, angle })?.highlight
        : null,
    [visible, climb, shareHighlights, boardName, layoutId, sizeId, setIds, angle],
  );

  const attach = useAttachBetaLink();

  const { submitError, setSubmitError, clearError } = useScopedSheetError(climb?.uuid ?? 'beta', visible && !!climb);
  const guard = useUnsavedSheetGuard({
    visible: visible && !!climb,
    dirty: url.length > 0 || paused,
    busy: attach.isPending || uploading,
    onClose,
    scope: climb?.uuid,
  });
  // Going back preserves the link draft but would discard the upload checkpoint.
  const back = useUnsavedSheetGuard({
    visible: visible && showingVideos,
    dirty: paused,
    busy: uploading,
    onClose: () => setPrivateVideosOpen(false),
    scope: climb?.uuid,
  });

  const caption = useMemo(() => {
    if (!climb) {
      return '';
    }
    return buildInstagramCaption({
      climbName: climb.name,
      angle,
      boardType: boardName,
      grade: climb.difficulty,
      setter: climb.setter_username,
      layoutId,
    });
  }, [climb, angle, boardName, layoutId]);

  const handleFullyDismissed = useCallback(() => {
    setUrl('');
    setPrivateVideosOpen(false);
    clearError();
    onFullyDismissed?.();
  }, [onFullyDismissed, clearError]);

  const handleCopyCaption = useCallback(async () => {
    if (!caption || !climb) {
      return;
    }
    await Clipboard.setStringAsync(caption);
    // The success toast below plays the success haptic; don't double it.
    track(SHARED_EVENTS.BetaCaptionCopied, { boardType: boardName, climbUuid: climb.uuid });
    showToast(t('mobile.betaVideos.captionCopied'), 'success');
  }, [caption, climb, boardName, showToast, t]);

  const handleOpenInstagram = useCallback(async () => {
    if (!climb) {
      return;
    }
    void Haptics.selectionAsync();
    // Copy the caption first so anyone who taps "Open Instagram" without hitting
    // "Copy caption" still lands in the camera with it on the clipboard. The old
    // web flow copied + opened atomically; keep that guarantee here.
    if (caption) {
      await Clipboard.setStringAsync(caption);
    }
    const { opened, usedFallback } = await openInstagram();
    track(SHARED_EVENTS.BetaInstagramOpened, { boardType: boardName, climbUuid: climb.uuid, opened, usedFallback });
    if (!opened) {
      setSubmitError(t('mobile.betaVideos.instagramOpenFailed'));
    } else if (usedFallback) {
      showToast(t('mobile.betaVideos.instagramNotInstalled'), 'info');
    }
  }, [caption, climb, boardName, showToast, t, setSubmitError]);

  const trimmed = url.trim();
  const hasInput = trimmed.length > 0;
  const isValid = hasInput && isBetaVideoUrl(trimmed);
  // Only nag once they've typed something that fails the pattern.
  const showError = hasInput && !isValid;

  const handleSubmit = useCallback(() => {
    if (!climb || !isValid || attach.isPending || uploading) {
      return;
    }
    setSubmitError(null);
    attach.mutate(
      {
        boardType: boardName,
        climbUuid: climb.uuid,
        link: trimmed,
        angle,
      },
      {
        onSuccess: () => {
          let platform: 'TikTok' | 'Instagram' | 'Unknown' = 'Unknown';
          if (isTikTokUrl(trimmed)) {
            platform = 'TikTok';
          } else if (isInstagramUrl(trimmed) || isInstagramShareUrl(trimmed)) {
            platform = 'Instagram';
          }
          track(SHARED_EVENTS.BetaVideoAdded, { boardType: boardName, climbUuid: climb.uuid, platform });
          showToast(t('mobile.betaVideos.attachSuccess'), 'success');
          setUrl('');
          onClose();
        },
        onError: (error: unknown) => {
          setSubmitError(extractGraphqlMessage(error) ?? t('mobile.betaVideos.attachError'));
        },
      },
    );
  }, [climb, isValid, attach, uploading, boardName, trimmed, angle, showToast, t, onClose, setSubmitError]);

  // A form: large, so the field and its keyboard both fit (HIG Sheets).
  const snapPoints = LARGE_SNAP_POINTS;
  const submitDisabled = !isValid || attach.isPending || uploading;

  // Once a link is being entered, Attach is the primary action.
  const instagramVariant = hasInput ? 'outlined' : 'filled';
  const captionCard = (
    <View style={[styles.captionBox, { backgroundColor: systemColors.secondaryGroupedBackground }]}>
      <Text variant="subheadline" style={styles.caption}>
        {caption}
      </Text>
      <View style={[styles.divider, { backgroundColor: systemColors.separator }]} />
      <Button
        title={t('mobile.betaVideos.copyCaption')}
        variant="text"
        icon="copy"
        ignoreContainerSafeArea
        disabled={!caption}
        onPress={handleCopyCaption}
        style={styles.actionButton}
      />
    </View>
  );
  const cameraButton = (
    <Button
      title={t('mobile.betaVideos.openInstagram')}
      variant={instagramVariant}
      size="large"
      ignoreContainerSafeArea
      icon="instagram"
      onPress={handleOpenInstagram}
      style={styles.actionButton}
    />
  );

  const header = showingVideos ? (
    <SheetTopBar
      title={t('mobile.hostedBeta.title')}
      leading={{ kind: 'back', onPress: back.requestClose, disabled: uploading }}
    />
  ) : (
    <SheetTopBar
      title={t('mobile.betaVideos.shareTitle')}
      leading={{ kind: 'cancel', onPress: guard.requestClose }}
      trailing={{
        kind: 'confirm',
        label: t('mobile.betaVideos.submitButton'),
        onPress: handleSubmit,
        disabled: submitDisabled,
        loading: attach.isPending,
        prominent: true,
      }}
    />
  );
  const privateVideos = hostedBeta && visible && climb && (
    <Suspense fallback={showingVideos ? <ActivityIndicator /> : null}>
      <PrivateBetaSection
        target={{ boardName, climbUuid: climb.uuid, angle, isMirror: !!climb.mirrored }}
        onUploadChange={setUploadState}
        launcher={showingVideos ? undefined : { disabled: attach.isPending, onOpen: () => setPrivateVideosOpen(true) }}
      />
    </Suspense>
  );

  return (
    <ModalSheet
      visible={visible && !!climb}
      snapPoints={snapPoints}
      onDisplaced={onClose}
      onClose={guard.requestClose}
      onRequestClose={guard.requestClose}
      enablePanDownToClose={guard.enablePanDownToClose}
      onFullyDismissed={handleFullyDismissed}
      scrollable={!showingVideos}
      header={header}
    >
      {showingVideos ? (
        privateVideos
      ) : (
        <View style={styles.container}>
          <InlineSheetError message={submitError} visible={visible} scope={climb?.uuid ?? 'beta'} />
          {privateVideos}
          <View style={styles.section}>
            <Text variant="headline" accessibilityRole="header">
              {t('mobile.betaVideos.pasteSectionLabel')}
            </Text>
            <BetaUrlField
              value={url}
              invalid={showError}
              onChangeText={(next) => {
                setUrl(next);
                setSubmitError(null);
              }}
              onSubmit={handleSubmit}
            />
          </View>

          <View style={[styles.divider, { backgroundColor: systemColors.separator }]} />

          <View style={styles.section}>
            <Text variant="headline" accessibilityRole="header">
              {t('mobile.betaVideos.reelTitle')}
            </Text>
            {target ? (
              <Suspense
                fallback={
                  <>
                    {captionCard}
                    <ActivityIndicator />
                  </>
                }
              >
                <BetaReelLauncher
                  target={target}
                  caption={caption}
                  captionCard={captionCard}
                  cameraButton={cameraButton}
                  actionVariant={instagramVariant}
                />
              </Suspense>
            ) : (
              <>
                {captionCard}
                {cameraButton}
              </>
            )}
            <Text variant="footnote">{t('mobile.betaVideos.shareBackInstructions')}</Text>
          </View>
        </View>
      )}
    </ModalSheet>
  );
}

type BetaUrlFieldProps = {
  value: string;
  /** Shows the invalid-URL message under the input. */
  invalid: boolean;
  onChangeText: (next: string) => void;
  onSubmit: () => void;
};

/** The paste field and its error. The wrapper scrolls above the keyboard, so
 *  the error clears it too. */
function BetaUrlField({ value, invalid, onChangeText, onSubmit }: BetaUrlFieldProps) {
  const { t } = useTranslation('session');
  const { systemColors, brandColors } = useTheme();
  const fieldRef = useRef<ViewInstance>(null);
  const scrollIntoView = useSheetScrollIntoView();
  const [focused, setFocused] = useState(false);
  const handleFocus = useCallback(() => {
    setFocused(true);
  }, []);
  const handleBlur = useCallback(() => {
    setFocused(false);
  }, []);
  // The error line grows the wrapper after the focus reveal measured it, so
  // scroll again to keep the error above the keyboard. `follow`, not `reveal`:
  // it never moves the sheet's detent.
  const handleLayout = useCallback(() => {
    if (focused && fieldRef.current) {
      scrollIntoView?.follow(fieldRef.current);
    }
  }, [focused, scrollIntoView]);
  return (
    <View ref={fieldRef} style={styles.urlField} onLayout={handleLayout}>
      <BottomSheetTextInput
        value={value}
        onChangeText={onChangeText}
        sheetRevealTargetRef={fieldRef}
        onFocus={handleFocus}
        onBlur={handleBlur}
        accessibilityLabel={t('mobile.betaVideos.urlPlaceholder')}
        placeholder={t('mobile.betaVideos.urlPlaceholder')}
        placeholderTextColor={systemColors.secondaryLabel}
        keyboardType="url"
        autoCapitalize="none"
        autoCorrect={false}
        returnKeyType="send"
        onSubmitEditing={onSubmit}
        style={[
          styles.input,
          {
            color: systemColors.label,
            backgroundColor: systemColors.secondaryGroupedBackground,
            borderColor: focused ? brandColors.primary : systemColors.separator,
          },
        ]}
      />
      {invalid && (
        <Text variant="footnote" color={brandColors.error}>
          {t('mobile.betaVideos.urlInvalid')}
        </Text>
      )}
    </View>
  );
}

const styles = StyleSheet.create({
  container: {
    paddingHorizontal: spacing[4],
    paddingTop: spacing[3],
    paddingBottom: spacing[6],
    gap: spacing[3],
  },
  section: {
    gap: spacing[2],
  },
  divider: {
    height: StyleSheet.hairlineWidth,
  },
  captionBox: {
    borderRadius: borderRadius.lg,
    paddingHorizontal: spacing[3],
  },
  caption: {
    paddingVertical: spacing[2],
  },
  actionButton: {
    width: '100%',
  },
  input: {
    borderWidth: 2,
    borderRadius: borderRadius.lg,
    paddingHorizontal: spacing[3],
    paddingVertical: spacing[3],
    fontSize: textStyles.callout.fontSize,
  },
  urlField: {
    gap: spacing[1],
  },
});
