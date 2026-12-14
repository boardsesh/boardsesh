import { AccessibleBottomSheetTextInput as BottomSheetTextInput } from '../AccessibleBottomSheetTextInput';
import { useTypographyStyles, type TypographyScale } from '../../hooks/use-typography-styles';
import { MEDIUM_LARGE_SNAP_POINTS } from '../sheet-snap-points';
import { useCallback, useMemo, useRef, useState, type RefObject } from 'react';
import { StyleSheet } from 'react-native';

import * as Updates from 'expo-updates';
import { useTranslation } from 'react-i18next';
import type { QaVerdictKind } from '@boardsesh/shared-schema';
import { useProfile } from '../../lib/graphql/hooks';
import { ModalSheet } from '../ModalSheet';
import { SheetTopBar } from '../SheetTopBar';
import { Text } from '../Text';
import { Button } from '../Button';
import { ScreenshotPicker } from '../feedback/ScreenshotPicker';
import { SegmentedControl } from '../SegmentedControl';
import { useTheme } from '../../providers/theme-provider';
import { useToast } from '../../providers/toast-provider';
import { spacing, borderRadius } from '../../theme/tokens';
import { setSetting } from '../../settings';
import { track } from '../../lib/analytics';
import { reportHandledError } from '../../lib/error-reporting';
import { clearScreenshotUploadCache, uploadFeedbackScreenshots } from '../../lib/feedback/screenshot-upload';
import { qaSurfingAvailable, readRunningPrNumber } from '../../lib/qa/qa-surf';
import { returnToOwnTrack } from '../../lib/qa/early-updates';
import { useEarlyUpdatesMember } from '../../lib/qa/use-early-updates';
import { prBranchName } from '../../lib/qa/pr-branch';
import { qaSessionKey } from '../../lib/qa/qa-keys';
import { useQaPreviews, useSubmitQaVerdict } from '../../lib/qa/use-qa-previews';
import {
  QA_PREVIEW_LEFT_EVENT,
  QA_SURF_FAILED_EVENT,
  QA_VERDICT_SUBMITTED_EVENT,
  surfFailureReason,
} from '../../lib/qa/qa-analytics';
import { dismissManagedSheetAndWait, type ManagedSheetHandle } from '../../providers/sheet-presentation-provider';

// This sheet was tester-only (hardcoded English, like the other QA screens and
// the dev rows on the More tab) until it opened to every user in #5126.
// `DEV_HINT` is the one string left English-only: it's a dev-build-only hint
// no shipped user ever sees.

// i18n-ignore-next-line — dev-build-only hint, never shown in a shipped build
const DEV_HINT = 'Surfing is unavailable in a dev build — the sheet will not switch back.';

const DECLINE_COMMENT_MIN_LENGTH = 10;
const COMMENT_MAX_LENGTH = 2000;

type QaActionOwner = 'submitting' | 'leaving';

type QaVerdictSheetProps = {
  sheetRef: RefObject<ManagedSheetHandle | null>;
};

/**
 * Approve or decline the PR preview this build is running, from the user drawer.
 *
 * Mounted at the `UserDrawerProvider` root beside `<FeedbackSheet />`, for the
 * same reason: @expo/ui native sheets present off the root window's view
 * controller, so one rendered inside the transparentModal drawer route would
 * present BEHIND it and stay hidden (#3211).
 *
 * Sending a verdict also takes the tester off the preview. That surf runs only
 * once the sheet is FULLY dismissed — a reload mid-dismissal would tear down a
 * live native presentation.
 */
export function QaVerdictSheet({ sheetRef }: QaVerdictSheetProps) {
  const styles = useTypographyStyles(createStyles);
  const { t } = useTranslation('common');
  const { systemColors, brandColors } = useTheme();
  const { showToast } = useToast();
  const { mutateAsync, isPending } = useSubmitQaVerdict();

  const verdictOptions = useMemo<{ key: QaVerdictKind; label: string }[]>(
    () => [
      { key: 'approved', label: t('qa.verdict.approveLabel') },
      { key: 'declined', label: t('qa.verdict.declineLabel') },
    ],
    [t],
  );

  const runningPrNumber = useMemo(() => readRunningPrNumber(), []);
  const prNumbers = useMemo(() => (runningPrNumber === null ? [] : [runningPrNumber]), [runningPrNumber]);
  // This sheet is mounted at the provider root for the whole app session, so its
  // query runs at launch whether or not anyone opens it. `qaPreviews` needs a
  // signed-in account, so gate on having one — otherwise every signed-out cold
  // start fires a request that can only be rejected.
  const { data: profile } = useProfile();
  const userId = profile?.id;
  const previewsQuery = useQaPreviews(prNumbers, { enabled: userId !== undefined });
  const preview = previewsQuery.data?.find((entry) => entry.prNumber === runningPrNumber) ?? null;

  const [verdict, setVerdict] = useState<QaVerdictKind>('approved');
  const [comment, setComment] = useState('');
  const [screenshotUris, setScreenshotUris] = useState<string[]>([]);
  const [isUploading, setIsUploading] = useState(false);
  const [actionOwner, setActionOwner] = useState<QaActionOwner | null>(null);
  const actionOwnerRef = useRef<QaActionOwner | null>(null);
  // Retained handlers must read current mutation/upload state, not the render
  // that produced the callback. The owner also closes React's scheduling gap.
  const submissionPendingRef = useRef(false);
  submissionPendingRef.current = isPending || isUploading;
  const claimAction = useCallback((nextOwner: QaActionOwner) => {
    if (actionOwnerRef.current !== null || submissionPendingRef.current) {
      return false;
    }
    actionOwnerRef.current = nextOwner;
    setActionOwner(nextOwner);
    return true;
  }, []);
  const releaseAction = useCallback(() => {
    actionOwnerRef.current = null;
    setActionOwner(null);
  }, []);
  const surfingAvailable = qaSurfingAvailable();
  // A "Get updates early" member leaves a preview for early updates, not production.
  const earlyUpdatesMember = useEarlyUpdatesMember();

  const trimmedComment = comment.trim();
  const remainingDeclineChars = Math.max(0, DECLINE_COMMENT_MIN_LENGTH - trimmedComment.length);
  // The account is part of the verdict, not decoration: `myLatestVerdict` is
  // per-caller and the "already signed off" marker is account-scoped, so filing
  // one before we know who is signed in would leave an unattributable marker.
  const canSubmit =
    runningPrNumber !== null && userId !== undefined && (verdict === 'approved' || remainingDeclineChars === 0);

  const leavePreview = useCallback(
    (withoutFeedback: boolean) => {
      if (actionOwnerRef.current !== 'leaving') {
        return;
      }
      if (!surfingAvailable) {
        releaseAction();
        return;
      }
      void returnToOwnTrack(earlyUpdatesMember)
        .then((outcome) => {
          // A native restart retains ownership until this runtime goes away.
          if (outcome !== 'reloading') {
            releaseAction();
          }
          if (withoutFeedback) {
            track(QA_PREVIEW_LEFT_EVENT, { prNumber: runningPrNumber });
          }
          // nothing-to-load confirms production is the selected track. A refused
          // exit rejects into the failure handler instead of reporting success.
          if (outcome === 'nothing-to-load') {
            showToast(t('qa.shared.backOnProduction'), 'info');
          }
          if (outcome === 'early-updates-next-launch') {
            showToast(t('qa.shared.backOnEarlyUpdates'), 'info');
          }
        })
        .catch((error: unknown) => {
          releaseAction();
          reportHandledError(error, { tags: { source: 'qa', op: 'surf-to-production' } });
          track(QA_SURF_FAILED_EVENT, { prNumber: null, reason: surfFailureReason(error) });
          // Only the surf back failed; on the submit path the verdict has already
          // landed and been toasted, so saying "could not send that verdict" here
          // would be a lie about which half broke. The thrown message itself goes
          // to Sentry and to the event's `reason` rather than into the tester's face.
          showToast(t('qa.shared.leaveFailed'), 'error');
        });
    },
    [earlyUpdatesMember, releaseAction, runningPrNumber, showToast, surfingAvailable, t],
  );

  const dismissBeforeLeaving = useCallback(
    async (withoutFeedback: boolean) => {
      // The tester may have closed the sheet while upload/submission was pending.
      // The managed wait also resolves when it is already gone; a second native
      // onFullyDismissed callback would never arrive in that case.
      const dismissal = await dismissManagedSheetAndWait(sheetRef.current);
      if (dismissal.status !== 'dismissed') {
        releaseAction();
        return;
      }
      leavePreview(withoutFeedback);
    },
    [leavePreview, releaseAction, sheetRef],
  );

  const handleSubmit = async () => {
    if (!canSubmit || runningPrNumber === null || userId === undefined || !claimAction('submitting')) {
      return;
    }
    const branch = prBranchName(runningPrNumber);

    try {
      // Uploaded before the verdict so the mutation carries keys the backend can
      // resolve. A failed upload keeps the typed comment and the picked shots on
      // screen — the tester retries rather than retypes.
      let screenshotKeys: string[] = [];
      if (screenshotUris.length > 0) {
        setIsUploading(true);
        try {
          screenshotKeys = await uploadFeedbackScreenshots(screenshotUris);
        } catch (error) {
          reportHandledError(error, { tags: { source: 'qa', op: 'upload-screenshots' } });
          showToast(t('screenshots.uploadFailed'), 'error');
          return;
        } finally {
          setIsUploading(false);
        }
      }

      try {
        await mutateAsync({
          prNumber: runningPrNumber,
          branch,
          verdict,
          comment: trimmedComment.length > 0 ? trimmedComment : null,
          // null, not [], for "none" — the same shape FeedbackSheet sends down the
          // same path, and the same shape the column stores.
          screenshotKeys: screenshotKeys.length > 0 ? screenshotKeys : null,
        });
        // Written before the dismissal so a relaunch that beats the surf still
        // knows this bundle is signed off — leaving usually can't reload the app,
        // so the marker is what stops the gate re-prompting.
        setSetting('qaVerdictSubmittedKey', qaSessionKey(userId, branch, Updates.updateId));
        track(QA_VERDICT_SUBMITTED_EVENT, { prNumber: runningPrNumber, verdict, risk: preview?.risk ?? null });
        showToast(t('qa.verdict.verdictSentToast', { prNumber: runningPrNumber }), 'success');
        // Transfer ownership without a gap between submitting and dismissal.
        actionOwnerRef.current = 'leaving';
        setActionOwner('leaving');
        void dismissBeforeLeaving(false);
        // The sheet lives at the provider root for the whole app session, so it is
        // never remounted — clearing here is what stops the next verdict opening
        // pre-filled with the last one.
        setVerdict('approved');
        setComment('');
        setScreenshotUris([]);
        // The verdict is filed, so the uploaded objects now belong to it. The next
        // one must upload its own rather than reuse these.
        clearScreenshotUploadCache();
      } catch (error) {
        releaseAction();
        reportHandledError(error, { tags: { source: 'qa', op: 'submit-verdict' } });
        showToast(t('qa.verdict.submitError'), 'error');
      }
    } finally {
      if (actionOwnerRef.current === 'submitting') {
        releaseAction();
      }
    }
  };

  const handleLeaveWithoutFeedback = () => {
    if (!surfingAvailable || !claimAction('leaving')) {
      return;
    }
    // Ownership begins before the dismissal request, not when it settles.
    void dismissBeforeLeaving(true);
  };

  const title =
    runningPrNumber === null ? t('qa.verdict.sheetTitle') : `#${runningPrNumber} ${preview?.title ?? ''}`.trim();

  return (
    <ModalSheet
      ref={sheetRef}
      snapPoints={SNAP_POINTS}
      scrollable
      androidContentSized
      contentContainerStyle={styles.content}
      header={
        <SheetTopBar
          title={title}
          leading={{ kind: 'close', onPress: () => sheetRef.current?.dismiss() }}
          trailing={{
            kind: 'confirm',
            label: t('qa.verdict.submitLabel'),
            onPress: () => {
              void handleSubmit();
            },
            disabled: !canSubmit || isPending || isUploading || actionOwner !== null,
            loading: isPending || isUploading || actionOwner === 'submitting',
            prominent: true,
          }}
        />
      }
    >
      {runningPrNumber === null ? (
        <Text variant="subheadline" color={systemColors.secondaryLabel}>
          {t('qa.verdict.notOnPreview')}
        </Text>
      ) : null}

      <SegmentedControl<QaVerdictKind>
        options={verdictOptions}
        selectedKey={verdict}
        onSelect={setVerdict}
        accessibilityLabel={t('qa.verdict.verdictGroupLabel')}
        tint={verdict === 'declined' ? brandColors.error : brandColors.success}
      />

      <BottomSheetTextInput
        style={[
          styles.input,
          {
            backgroundColor: systemColors.fill,
            borderColor: systemColors.separator,
            color: systemColors.label,
          },
        ]}
        placeholder={verdict === 'declined' ? t('qa.verdict.declinePlaceholder') : t('qa.verdict.approvePlaceholder')}
        placeholderTextColor={systemColors.tertiaryLabel}
        value={comment}
        onChangeText={setComment}
        multiline
        maxLength={COMMENT_MAX_LENGTH}
        textAlignVertical="top"
      />

      <ScreenshotPicker uris={screenshotUris} onChange={setScreenshotUris} disabled={isPending || isUploading} />

      {verdict === 'declined' && remainingDeclineChars > 0 ? (
        <Text variant="footnote" color={systemColors.secondaryLabel} style={styles.helperText}>
          {t('qa.verdict.moreCharsNeeded', { count: remainingDeclineChars })}
        </Text>
      ) : null}

      {!surfingAvailable ? (
        <Text variant="footnote" color={systemColors.secondaryLabel}>
          {DEV_HINT}
        </Text>
      ) : null}

      <Button
        title={t('qa.verdict.leaveLabel')}
        onPress={handleLeaveWithoutFeedback}
        variant="text"
        disabled={!surfingAvailable || isPending || isUploading || actionOwner !== null}
        loading={actionOwner === 'leaving'}
      />
    </ModalSheet>
  );
}

const SNAP_POINTS = MEDIUM_LARGE_SNAP_POINTS;

const createStyles = (textStyles: TypographyScale) =>
  StyleSheet.create({
    content: {
      paddingHorizontal: spacing[4],
      paddingTop: spacing[4],
      paddingBottom: spacing[6],
      gap: spacing[4],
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
  });
