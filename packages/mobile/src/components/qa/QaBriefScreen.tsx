import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { ScrollView, StyleSheet, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { router } from 'expo-router';
import { useTranslation } from 'react-i18next';
import { ActivityIndicator } from '../ActivityIndicator';
import { InsetGroupedActionRow } from '../InsetGroupedActionRow';
import { InsetGroupedList } from '../InsetGroupedList';
import { SheetTopBar } from '../SheetTopBar';
import { Text } from '../Text';
import { useProfile } from '../../lib/graphql/hooks';
import { useUserDrawer } from '../user-drawer/UserDrawerProvider';
import { useTheme } from '../../providers/theme-provider';
import { useToast } from '../../providers/toast-provider';
import { spacing, borderRadius } from '../../theme/tokens';
import { openExternalUrl } from '../../lib/open-url';
import { track } from '../../lib/analytics';
import { reportHandledError } from '../../lib/error-reporting';
import { qaSurfingAvailable, readRunningPrNumber } from '../../lib/qa/qa-surf';
import { returnToOwnTrack } from '../../lib/qa/early-updates';
import { useEarlyUpdatesMember } from '../../lib/qa/use-early-updates';
import { riskTone, type QaRiskTone } from '../../lib/qa/qa-pick-rows';
import { useQaPreviews } from '../../lib/qa/use-qa-previews';
import { QA_PREVIEW_LEFT_EVENT, QA_SURF_FAILED_EVENT, surfFailureReason } from '../../lib/qa/qa-analytics';

// This screen was tester-only (hardcoded English, like Feature Flags) until it
// opened to every user in #5126. `DEV_HINT` is the one string left
// English-only: it's a dev-build-only hint no shipped user ever sees.

// i18n-ignore-next-line — dev-build-only hint, never shown in a shipped build
const DEV_HINT = 'Surfing is unavailable in a dev build — Leave preview is disabled here.';

/**
 * What this preview is and what to try — shown once per surfed bundle by
 * `QaTesterGate`, and reachable any time from the user drawer.
 *
 * The PR body's `## Test plan` is the whole point of the screen, but it must
 * degrade: a PR with no plan, or a backend that can't reach GitHub, still leaves
 * the tester with the PR number, a way to open it, and a way back to production.
 */
export function QaBriefScreen() {
  const insets = useSafeAreaInsets();
  const { t } = useTranslation('common');
  const { systemColors, brandColors } = useTheme();
  const { showToast } = useToast();
  const { presentQaVerdict } = useUserDrawer();
  const { data: profile } = useProfile();

  // Read once per mount: the running bundle cannot change without a reload.
  const runningPrNumber = useMemo(() => readRunningPrNumber(), []);
  const prNumbers = useMemo(() => (runningPrNumber === null ? [] : [runningPrNumber]), [runningPrNumber]);
  // `qaPreviews` needs an account. Signed out, skip the request rather than fire
  // one that can only be rejected — the brief degrades to the bare branch, the
  // same way the pick list degrades to bare `pr-N` rows.
  const previewsQuery = useQaPreviews(prNumbers, { enabled: profile?.id !== undefined });
  const preview = previewsQuery.data?.find((entry) => entry.prNumber === runningPrNumber) ?? null;

  const [leaving, setLeaving] = useState(false);
  const surfingAvailable = qaSurfingAvailable();
  // A "Get updates early" member leaves a preview for early updates, not production.
  const earlyUpdatesMember = useEarlyUpdatesMember();

  // Same sequencing as the user-drawer route: the verdict sheet is mounted at
  // the drawer provider's root and presents off the root view controller, so it
  // can only be presented once THIS modal route's own controller is gone.
  const pendingAfterCloseRef = useRef<(() => void) | null>(null);
  useEffect(
    () => () => {
      const after = pendingAfterCloseRef.current;
      pendingAfterCloseRef.current = null;
      if (after) {
        requestAnimationFrame(after);
      }
    },
    [],
  );

  const handleFinishTesting = useCallback(() => {
    pendingAfterCloseRef.current = () => presentQaVerdict();
    router.back();
  }, [presentQaVerdict]);

  const handleLeavePreview = useCallback(() => {
    if (!surfingAvailable || leaving) {
      return;
    }
    setLeaving(true);
    void returnToOwnTrack(earlyUpdatesMember)
      .then((outcome) => {
        track(QA_PREVIEW_LEFT_EVENT, { prNumber: runningPrNumber });
        // The app is restarting onto the other bundle; this screen is about to
        // be torn down and has nothing left to show.
        if (outcome === 'reloading') {
          return;
        }
        setLeaving(false);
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
        setLeaving(false);
        reportHandledError(error, { tags: { source: 'qa', op: 'surf-to-production' } });
        track(QA_SURF_FAILED_EVENT, { prNumber: null, reason: surfFailureReason(error) });
        showToast(t('qa.shared.leaveFailed'), 'error');
      });
  }, [earlyUpdatesMember, leaving, runningPrNumber, showToast, surfingAvailable, t]);

  const containerStyle = [styles.root, { backgroundColor: systemColors.groupedBackground, paddingTop: insets.top }];

  if (runningPrNumber === null) {
    return (
      <View style={containerStyle}>
        <SheetTopBar
          title=""
          leading={{ kind: 'close', onPress: () => router.back() }}
          trailing={{ kind: 'forward', label: t('userDrawer.qa.pick'), onPress: () => router.replace('/qa/pick') }}
        />
        <ScrollView contentContainerStyle={styles.content}>
          <Text variant="title3" style={styles.title}>
            {t('qa.brief.onProductionTitle')}
          </Text>
          <Text variant="body" color={systemColors.secondaryLabel}>
            {t('qa.brief.onProductionBody')}
          </Text>
        </ScrollView>
      </View>
    );
  }

  const showLoading = previewsQuery.isPending;
  const planSteps = preview?.testPlanSteps ?? [];
  const rawPlan = preview?.testPlan ?? null;

  const renderTestPlan = () => {
    if (planSteps.length > 0) {
      return (
        <View
          style={[
            styles.planCard,
            {
              backgroundColor: systemColors.elevatedSurface,
            },
          ]}
        >
          {/* Keyed on the position, not the text: a test plan may legitimately
                repeat a step ("Relaunch the app"), and duplicate keys drop the
                second copy from the render. */}
          {planSteps.map((step, index) => (
            <View key={`${String(index)}-${step}`} style={styles.planRow}>
              <Text variant="subheadline" color={systemColors.secondaryLabel} style={styles.planNumber}>
                {`${index + 1}.`}
              </Text>
              <Text variant="subheadline" style={styles.planStep}>
                {step}
              </Text>
            </View>
          ))}
        </View>
      );
    }
    if (rawPlan !== null) {
      return (
        <View
          style={[
            styles.planCard,
            {
              backgroundColor: systemColors.elevatedSurface,
            },
          ]}
        >
          <Text variant="subheadline">{rawPlan}</Text>
        </View>
      );
    }
    if (!showLoading) {
      return (
        <Text variant="subheadline" color={systemColors.secondaryLabel}>
          {t('qa.brief.noPlanText')}
        </Text>
      );
    }
    return null;
  };
  return (
    <View style={containerStyle}>
      {/* Close leading, Start testing trailing; the other actions are rows at the end. */}
      <SheetTopBar
        title=""
        leading={{ kind: 'close', onPress: () => router.back() }}
        trailing={{ kind: 'forward', prominent: true, label: t('qa.brief.startLabel'), onPress: () => router.back() }}
      />
      <ScrollView contentContainerStyle={styles.content}>
        <Text variant="footnote" color={systemColors.secondaryLabel}>
          {`${t('qa.brief.screenTitle')} · #${runningPrNumber}`}
        </Text>

        {showLoading ? <ActivityIndicator /> : null}

        <Text variant="title3" style={styles.title}>
          {preview?.title ?? `pr-${runningPrNumber}`}
        </Text>

        {preview === null && !showLoading ? (
          <Text variant="body" color={systemColors.secondaryLabel}>
            {t('qa.brief.unknownPr', { prNumber: runningPrNumber })}
          </Text>
        ) : null}

        {preview !== null ? (
          <View style={styles.metaRow}>
            <Text variant="footnote" color={systemColors.secondaryLabel}>
              {preview.author}
            </Text>
            {preview.risk !== null ? (
              <View style={[styles.riskChip, { backgroundColor: riskColorFor(riskTone(preview.risk), brandColors) }]}>
                <Text emphasized variant="caption2" color={brandColors.onPrimary}>
                  {t('qa.brief.riskLabel', { risk: preview.risk })}
                </Text>
              </View>
            ) : null}
          </View>
        ) : null}

        {preview?.riskReason ? (
          <Text variant="subheadline" color={systemColors.secondaryLabel}>
            {preview.riskReason}
          </Text>
        ) : null}

        {renderTestPlan()}

        {!surfingAvailable ? (
          <Text variant="footnote" color={systemColors.secondaryLabel}>
            {DEV_HINT}
          </Text>
        ) : null}

        <View style={styles.actions}>
          <InsetGroupedList separatorInset="gutter">
            <InsetGroupedActionRow key="finish" label={t('qa.brief.finishLabel')} onPress={handleFinishTesting} />
            {preview?.url ? (
              <InsetGroupedActionRow
                key="github"
                label={t('qa.brief.githubLabel')}
                onPress={() => void openExternalUrl(preview.url, 'qa-brief')}
              />
            ) : null}
            <InsetGroupedActionRow
              key="leave"
              label={t('qa.brief.leaveLabel')}
              onPress={handleLeavePreview}
              disabled={!surfingAvailable}
              loading={leaving}
            />
          </InsetGroupedList>
        </View>
      </ScrollView>
    </View>
  );
}

function riskColorFor(tone: QaRiskTone, brandColors: { success: string; warning: string; error: string }): string {
  if (tone === 'low') {
    return brandColors.success;
  }
  if (tone === 'medium') {
    return brandColors.warning;
  }
  return brandColors.error;
}

const styles = StyleSheet.create({
  root: {
    flex: 1,
  },
  content: {
    paddingHorizontal: spacing[4],
    paddingVertical: spacing[4],
    gap: spacing[3],
  },
  title: {
    fontWeight: '700',
  },
  metaRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing[2],
  },
  riskChip: {
    paddingHorizontal: spacing[2],
    paddingVertical: 1,
    borderRadius: borderRadius.full,
  },
  planCard: {
    borderRadius: borderRadius.lg,
    padding: spacing[3],
    gap: spacing[2],
  },
  planRow: {
    flexDirection: 'row',
    gap: spacing[2],
  },
  planNumber: {
    minWidth: 20,
  },
  planStep: {
    flex: 1,
  },
  actions: {
    marginTop: spacing[2],
  },
});
