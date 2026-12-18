import { MEDIUM_LARGE_SNAP_POINTS } from '../sheet-snap-points';
import { useScopedSheetError } from '../../hooks/use-scoped-sheet-error';
import { InlineSheetError } from '../InlineSheetError';
import { useUnsavedSheetGuard } from '../../hooks/use-unsaved-sheet-guard';
import { memo, useCallback, useEffect, useRef, useState, type RefObject } from 'react';
import { AccessibleBottomSheetTextInput as BottomSheetTextInput } from '../AccessibleBottomSheetTextInput';
import { useTypographyStyles, type TypographyScale } from '../../hooks/use-typography-styles';
import type { FeedbackDiagnosticsInput } from '@boardsesh/shared-schema';
import { getFeedbackDiagnostics } from '../../lib/mobile-diagnostics';
import { randomUUID } from 'expo-crypto';
import { StyleSheet, View } from 'react-native';

import { useTranslation } from 'react-i18next';
import { ModalSheet } from '../ModalSheet';
import { SheetTopBar } from '../SheetTopBar';
import { Text } from '../Text';
import { Icon } from '../Icon';
import { Button } from '../Button';
import { PressableSurface } from '../PressableSurface';
import { ScreenshotPicker } from '../feedback/ScreenshotPicker';
import { SessionRecordingSwitchRow } from '../settings/SessionRecordingSwitchRow';
import { SwitchRow } from '../SwitchRow';
import { useAuth } from '../../providers/auth-provider';
import { useTheme } from '../../providers/theme-provider';
import { useToast } from '../../providers/toast-provider';
import { spacing, borderRadius } from '../../theme/tokens';
import { FeedbackMetadataCollector, type FeedbackMetadataReader } from '../../lib/feedback/FeedbackMetadataCollector';
import { useSubmitMobileAppFeedback } from '../../lib/feedback/use-submit-app-feedback';
import { clearScreenshotUploadCache, uploadFeedbackScreenshots } from '../../lib/feedback/screenshot-upload';
import { runBleAdvertisementRecon } from '../../lib/ble/advertisement-recon';
import { openDiscordInvite } from '../../lib/discord';
import type { ManagedSheetHandle } from '../../providers/sheet-presentation-provider';

export type FeedbackSheetMode = 'rating' | 'bug';

const BUG_COMMENT_MIN_LENGTH = 10;
const COMMENT_MAX_LENGTH = 2000;
const STAR_RATING_VALUES = [1, 2, 3, 4, 5] as const;

type FeedbackSheetProps = {
  sheetRef: RefObject<ManagedSheetHandle | null>;
  mode: FeedbackSheetMode;
  visible: boolean;
  onClose: () => void;
  /**
   * Show a "Join Discord" link below the submit button. Used on the login screen,
   * where a stuck user has no other route to help; off everywhere else (the user
   * drawer already has its own Discord row).
   */
  showDiscordLink?: boolean;
};

export const FeedbackSheet = memo(function FeedbackSheet({
  sheetRef,
  mode,
  visible,
  onClose,
  showDiscordLink = false,
}: FeedbackSheetProps) {
  const styles = useTypographyStyles(createStyles);
  const { t } = useTranslation('settings');
  // The screenshot strings live in `common`, shared with the QA verdict sheet.
  const { t: tCommon } = useTranslation('common');
  const { systemColors, brandColors } = useTheme();
  const { showToast } = useToast();
  const { isAuthenticated } = useAuth();
  const metadataReaderRef = useRef<FeedbackMetadataReader | null>(null);
  const { mutateAsync, isPending, reset } = useSubmitMobileAppFeedback(metadataReaderRef);
  const [selectedRating, setSelectedRating] = useState<number | null>(null);
  const [comment, setComment] = useState('');
  const [captureBleDiag, setCaptureBleDiag] = useState(false);
  const [contactConsent, setContactConsent] = useState(true);
  const [screenshotUris, setScreenshotUris] = useState<string[]>([]);
  const [isUploading, setIsUploading] = useState(false);
  const [isSubmitting, setIsSubmitting] = useState(false);
  const submittingRef = useRef(false);
  const reportIdRef = useRef<string | null>(null);
  const diagnosticsRef = useRef<FeedbackDiagnosticsInput | null>(null);

  const isBugReport = mode === 'bug';
  // The upload endpoint needs a bearer token, so a signed-out reporter gets the
  // existing text-only form rather than a picker that could only fail on submit.
  const canAttachScreenshots = isBugReport && isAuthenticated;
  const trimmedComment = comment.trim();
  const remainingBugChars = Math.max(0, BUG_COMMENT_MIN_LENGTH - trimmedComment.length);
  const canSubmit = isBugReport ? remainingBugChars === 0 : selectedRating !== null;
  const title = isBugReport ? t('feedbackDialog.titleBug') : t('feedbackDialog.titleRating');
  const submitLabel = isBugReport ? t('feedbackDialog.submitBug') : t('feedbackDialog.submitRating');
  const inputPlaceholder = isBugReport ? t('feedbackForm.bugPlaceholder') : t('feedbackForm.ratingPlaceholder');

  const { submitError, setSubmitError, clearError } = useScopedSheetError(mode, visible);
  const resetForm = useCallback(() => {
    reportIdRef.current = null;
    diagnosticsRef.current = null;
    setSelectedRating(null);
    setComment('');
    setCaptureBleDiag(false);
    setContactConsent(true);
    setScreenshotUris([]);
    clearError();
    reset();
  }, [reset, clearError]);
  useEffect(resetForm, [mode, resetForm]);

  const dirty =
    selectedRating !== null || comment.length > 0 || captureBleDiag || !contactConsent || screenshotUris.length > 0;
  const guard = useUnsavedSheetGuard({
    visible,
    dirty,
    busy: isSubmitting || isPending || isUploading,
    onClose,
    onDiscard: resetForm,
    scope: mode,
  });

  const snapPoints = MEDIUM_LARGE_SNAP_POINTS;

  const handleSubmit = async () => {
    if (!canSubmit || submittingRef.current) {
      return;
    }
    if (!reportIdRef.current) {
      try {
        reportIdRef.current = randomUUID();
      } catch {
        reportIdRef.current = `feedback-${Date.now()}-${Math.floor(Math.random() * 1_000_000)}`;
      }
    }
    const reportId = reportIdRef.current;
    if (!diagnosticsRef.current) {
      try {
        diagnosticsRef.current = { ...getFeedbackDiagnostics(), schemaVersion: 1, reportId };
      } catch {
        diagnosticsRef.current = { schemaVersion: 1, reportId };
      }
    }
    const diagnostics = diagnosticsRef.current;
    submittingRef.current = true;
    setIsSubmitting(true);
    setSubmitError(null);
    try {
      // Uploaded before the report so it carries keys the backend can resolve. A
      // failed upload leaves the typed report and the picked shots untouched.
      let screenshotKeys: string[] = [];
      if (screenshotUris.length > 0) {
        setIsUploading(true);
        try {
          screenshotKeys = await uploadFeedbackScreenshots(screenshotUris);
        } catch {
          setSubmitError(tCommon('screenshots.uploadFailed'));
          return;
        } finally {
          setIsUploading(false);
        }
      }

      try {
        // The optional scan and persisted report share one private correlation ID.
        // Retries keep it, and scan failures never block the report.
        if (isBugReport && captureBleDiag) {
          void runBleAdvertisementRecon(reportId).catch(() => {});
        }
        await mutateAsync({
          diagnostics,
          source: isBugReport ? 'drawer-bug' : 'drawer-feedback',
          rating: isBugReport ? null : selectedRating,
          comment: trimmedComment.length > 0 ? trimmedComment : null,
          contactConsent: isBugReport ? contactConsent : null,
          screenshotKeys: screenshotKeys.length > 0 ? screenshotKeys : null,
        });
        reportIdRef.current = null;
        diagnosticsRef.current = null;
        onClose();
        const resolveHandleSubmit = () => {
          if (isBugReport) {
            if (isAuthenticated) {
              return t('feedbackDialog.successBugSignedIn');
            }
            return t('feedbackDialog.successBug');
          }
          return t('feedbackDialog.successRating');
        };
        showToast(resolveHandleSubmit(), 'success');
        setSelectedRating(null);
        setComment('');
        setContactConsent(true);
        setScreenshotUris([]);
        // The report is filed, so the uploaded objects now belong to it. The next
        // one must upload its own rather than reuse these.
        clearScreenshotUploadCache();
      } catch {
        setSubmitError(t('feedbackDialog.errorRating'));
      }
    } finally {
      submittingRef.current = false;
      setIsSubmitting(false);
    }
  };

  return (
    <>
      {visible || isSubmitting ? <FeedbackMetadataCollector readerRef={metadataReaderRef} /> : null}
      <ModalSheet
        ref={sheetRef}
        visible={visible}
        onDisplaced={onClose}
        onClose={guard.requestClose}
        onRequestClose={guard.requestClose}
        enablePanDownToClose={guard.enablePanDownToClose}
        snapPoints={snapPoints}
        scrollable
        androidContentSized
        contentContainerStyle={styles.content}
        header={
          <SheetTopBar
            title={title}
            leading={{ kind: 'close', onPress: guard.requestClose }}
            trailing={{
              kind: 'confirm',
              label: submitLabel,
              onPress: () => {
                void handleSubmit();
              },
              disabled: !canSubmit || isSubmitting || isPending || isUploading,
              loading: isSubmitting || isPending || isUploading,
              prominent: true,
            }}
          />
        }
      >
        <InlineSheetError message={submitError} visible={visible} scope={mode} />
        {!isBugReport ? (
          <View style={styles.starRow}>
            {STAR_RATING_VALUES.map((starRating) => {
              const selected = selectedRating !== null && starRating <= selectedRating;
              return (
                <PressableSurface
                  key={starRating}
                  onPress={() => setSelectedRating(starRating)}
                  feedback="scale"
                  hitSlop={6}
                  accessibilityRole="button"
                  accessibilityLabel={t('feedbackForm.starRating', { count: starRating })}
                  accessibilityState={{ selected }}
                  style={styles.starButton}
                >
                  <Icon name={selected ? 'star.fill' : 'star'} size={34} color={brandColors.warning} />
                </PressableSurface>
              );
            })}
          </View>
        ) : null}

        <BottomSheetTextInput
          style={[
            styles.input,
            {
              backgroundColor: systemColors.fill,
              borderColor: systemColors.separator,
              color: systemColors.label,
            },
          ]}
          placeholder={inputPlaceholder}
          placeholderTextColor={systemColors.tertiaryLabel}
          value={comment}
          onChangeText={setComment}
          multiline
          maxLength={COMMENT_MAX_LENGTH}
          textAlignVertical="top"
        />

        {isBugReport && remainingBugChars > 0 ? (
          <Text variant="footnote" color={systemColors.secondaryLabel} style={styles.helperText}>
            {t('feedbackForm.remainingChars', { count: remainingBugChars })}
          </Text>
        ) : null}

        {isBugReport ? (
          <View style={[styles.recordingCard, { backgroundColor: systemColors.secondaryBackground }]}>
            {/* The same switch, words and all, as Settings → Privacy, so the
                note to turn it off again reads the same in both places. */}
            <SessionRecordingSwitchRow
              label={tCommon('mobile.settings.diagnostics.recording')}
              description={tCommon('mobile.settings.diagnostics.recordingDescription')}
            />
            <SwitchRow
              label={t('feedbackForm.bluetoothBugLabel')}
              description={t('feedbackForm.bluetoothBugDescription')}
              value={captureBleDiag}
              onValueChange={setCaptureBleDiag}
            />
          </View>
        ) : null}

        {canAttachScreenshots ? (
          <ScreenshotPicker uris={screenshotUris} onChange={setScreenshotUris} disabled={isPending || isUploading} />
        ) : null}

        {isBugReport && isAuthenticated ? (
          <View style={[styles.recordingCard, { backgroundColor: systemColors.secondaryBackground }]}>
            <SwitchRow
              label={t('feedbackForm.contactConsentLabel')}
              description={t('feedbackForm.contactConsentDescription')}
              value={contactConsent}
              onValueChange={setContactConsent}
            />
            <Text variant="footnote" tone="secondary">
              {t('feedbackForm.inAppRepliesDescription')}
            </Text>
          </View>
        ) : null}

        {showDiscordLink ? (
          <Button
            title={t('feedbackDialog.joinDiscord')}
            onPress={() => {
              void openDiscordInvite('login');
            }}
            variant="text"
            icon="open.external"
            tintColor={brandColors.primary}
          />
        ) : null}
      </ModalSheet>
    </>
  );
});

const createStyles = (textStyles: TypographyScale) =>
  StyleSheet.create({
    content: {
      paddingHorizontal: spacing[4],
      paddingTop: spacing[4],
      paddingBottom: spacing[6],
      gap: spacing[4],
    },
    starRow: {
      flexDirection: 'row',
      justifyContent: 'center',
      gap: spacing[2],
    },
    starButton: {
      width: 44,
      height: 44,
      alignItems: 'center',
      justifyContent: 'center',
    },
    input: {
      minHeight: 116,
      maxHeight: 220,
      borderWidth: StyleSheet.hairlineWidth,
      borderRadius: borderRadius.lg,
      paddingHorizontal: spacing[3],
      paddingVertical: spacing[3],
      fontSize: textStyles.callout.fontSize,
    },
    helperText: {
      marginTop: -spacing[2],
    },
    recordingCard: {
      overflow: 'hidden',
      borderRadius: borderRadius.lg,
    },
  });
