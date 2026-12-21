import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { AccessibilityInfo, StyleSheet, View } from 'react-native';
import { Stack, useLocalSearchParams, useRouter } from 'expo-router';
import { useTranslation } from 'react-i18next';
import type { JoinCompInput, MyCompEntry } from '@boardsesh/graphql/operations';
import { useStackScreenOptions } from '../../hooks/use-stack-screen-options';
import { useViewerUserId } from '../../hooks/use-viewer-user-id';
import { joinFailure, leaveFailure } from '../../lib/comps/comp-entry-errors';
import { suggestedScreenName } from '../../lib/comps/comp-screen-name';
import { useGymCompsEnabled } from '../../lib/comps/use-gym-comps-enabled';
import { useProfile } from '../../lib/graphql/hooks';
import { canLeaveEntry, joinableCategories } from '../../lib/comps/comp-join-rules';
import { viewerHasFinishedCategory } from '../../lib/comps/comp-viewer-model';
import { useCompViewer } from '../../lib/comps/use-comp-viewer';
import { useJoinComp, useLeaveComp } from '../../lib/comps/use-my-comp-entries';
import { hapticSelection, hapticSuccess } from '../../lib/haptics';
import { profileLogbookHref } from '../../lib/profile-summary/logbook-href';
import { openSignIn } from '../../lib/routing/open-sign-in';
import { useTheme } from '../../providers/theme-provider';
import { spacing } from '../../theme/tokens';
import { ActivityIndicator } from '../ActivityIndicator';
import { Button } from '../Button';
import { EmptyState } from '../EmptyState';
import { useCompBoard } from '../comp-setup/use-comp-board';
import { confirmCompAction } from '../comp-setup/comp-confirm';
import { useGymRouteStack } from '../gym-page/use-gym-route-stack';
import { CompJoinSheet } from './CompJoinSheet';
import type { CompYouActions } from './CompWatchHeader';
import { CompWatchView } from './CompWatchView';

type JoinProblem = { kind: 'join'; error: unknown; categoryUuid: string } | { kind: 'text'; text: string };

function firstParam(value: string | string[] | undefined): string | null {
  const first = Array.isArray(value) ? value[0] : value;
  return first && first.length > 0 ? first : null;
}

/**
 * The Comp screen route (`/gyms/comps/watch?compUuid=…`): the live comp for
 * competitors and spectators, the climber's own entry, "I'm in" and Leave.
 * `join=1` opens the join sheet on arrival.
 */
export default function CompWatchScreen() {
  const params = useLocalSearchParams<{ compUuid?: string; boardUuid?: string; join?: string }>();
  const compUuid = firstParam(params.compUuid);
  const { t } = useTranslation('comps');
  const { systemColors } = useTheme();
  const router = useRouter();
  const stack = useGymRouteStack();
  const screenOptions = useStackScreenOptions();
  const viewerUserId = useViewerUserId();
  const viewer = useCompViewer(compUuid, { boardUuid: firstParam(params.boardUuid) });
  const { model, comp, myEntries, isAuthenticated } = viewer;
  const board = useCompBoard(comp ? { gymUuid: comp.gymUuid, boardUuid: comp.boardUuid } : null);
  const joinable = useMemo(() => joinableCategories(comp, myEntries), [comp, myEntries]);
  const leavable = useMemo(
    () => myEntries.find((entry: MyCompEntry) => canLeaveEntry(comp, entry)) ?? null,
    [comp, myEntries],
  );

  const enabled = useGymCompsEnabled();
  const { data: profile } = useProfile({ enabled: enabled && isAuthenticated });
  const join = useJoinComp(compUuid ?? '');
  const leave = useLeaveComp(compUuid ?? '');
  const [joinOpen, setJoinOpen] = useState(false);
  // A failed join is kept as the error and its category, and put in words at
  // render: a CONFLICT reads against the entries the refetch after it brings.
  const [problem, setProblem] = useState<JoinProblem | null>(null);
  const joinError = useMemo(() => {
    if (problem === null || problem.kind === 'text') {
      return problem?.text ?? null;
    }
    return t(`climber.errors.${joinFailure(problem.error, { categoryUuid: problem.categoryUuid, myEntries })}`);
  }, [problem, myEntries, t]);
  const setJoinError = useCallback(
    (text: string | null) => setProblem(text === null ? null : { kind: 'text', text }),
    [],
  );
  const autoOpened = useRef(false);
  useEffect(() => {
    if (params.join === '1' && !autoOpened.current && isAuthenticated && joinable.length > 0) {
      autoOpened.current = true;
      setJoinOpen(true);
    }
  }, [params.join, isAuthenticated, joinable.length]);

  const openJoin = useCallback(() => {
    hapticSelection();
    if (!isAuthenticated) {
      openSignIn(router, stack);
      return;
    }
    setJoinError(null);
    setJoinOpen(true);
  }, [isAuthenticated, router, stack, setJoinError]);
  const closeJoin = useCallback(() => setJoinOpen(false), []);
  const submitJoin = useCallback(
    (input: JoinCompInput) => {
      setJoinError(null);
      join.mutate(input, {
        onSuccess: () => {
          hapticSuccess();
          setJoinOpen(false);
          // The sheet closing is the only visual cue; a screen reader hears where they landed.
          const category = comp?.categories.find((candidate) => candidate.uuid === input.categoryUuid);
          AccessibilityInfo.announceForAccessibility(t('climber.join.joined', { category: category?.name ?? '' }));
        },
        onError: (error) => setProblem({ kind: 'join', error, categoryUuid: input.categoryUuid }),
      });
    },
    [comp, join, t, setJoinError],
  );
  const leaveCategoryName = comp?.categories.find((category) => category.uuid === leavable?.categoryUuid)?.name ?? '';
  const confirmLeave = useCallback(async () => {
    if (!leavable) {
      return;
    }
    const agreed = await confirmCompAction({
      title: t('climber.join.leaveTitle', { category: leaveCategoryName }),
      body: t('climber.join.leaveBody'),
      confirm: t('climber.join.leaveConfirm'),
      cancel: t('climber.join.cancel'),
      destructive: true,
    });
    if (!agreed) {
      return;
    }
    leave.mutate(leavable.categoryUuid, {
      onError: (error) => {
        const failure = leaveFailure(error);
        setJoinError(
          failure === 'closed'
            ? t('climber.errors.leaveClosed', { category: leaveCategoryName })
            : t(`climber.errors.${failure}`),
        );
      },
    });
  }, [leavable, leave, leaveCategoryName, t, setJoinError]);

  const finishedEntry = viewerHasFinishedCategory(comp, myEntries);
  const openLogbook = useCallback(() => {
    if (viewerUserId) {
      router.push(profileLogbookHref({ userId: viewerUserId, source: 'other' }));
    }
  }, [router, viewerUserId]);
  const you = useMemo<CompYouActions>(
    () => ({
      join:
        joinable.length > 0
          ? {
              title: isAuthenticated ? t('climber.join.action') : t('climber.join.signIn'),
              onPress: openJoin,
              testID: 'comp-watch-join',
            }
          : undefined,
      leave: leavable
        ? {
            title: t('climber.join.leave', { category: leaveCategoryName }),
            variant: 'text',
            role: 'destructive',
            loading: leave.isPending,
            onPress: () => void confirmLeave(),
            testID: 'comp-watch-leave',
          }
        : undefined,
      logbook:
        finishedEntry && viewerUserId
          ? { title: t('climber.you.logbookAction'), onPress: openLogbook, testID: 'comp-watch-logbook' }
          : undefined,
      leaveNote: leavable ? t('climber.join.leaveUntilStart', { category: leaveCategoryName }) : undefined,
      // The join sheet shows its own errors; a failed Leave shows on the card.
      error: joinOpen ? null : joinError,
    }),
    [
      joinable.length,
      isAuthenticated,
      t,
      openJoin,
      leavable,
      leaveCategoryName,
      leave.isPending,
      confirmLeave,
      finishedEntry,
      viewerUserId,
      openLogbook,
      joinOpen,
      joinError,
    ],
  );

  const title = model?.compName ?? t('climber.screen.title');
  return (
    <>
      <Stack.Screen options={{ ...screenOptions, title, headerShown: true }} />
      {model ? (
        <View style={[styles.flex, { backgroundColor: systemColors.background }]}>
          <CompWatchView model={model} board={board} you={you} />
          <CompJoinSheet
            visible={joinOpen}
            onClose={closeJoin}
            categories={joinable}
            initialScreenName={suggestedScreenName(profile?.displayName)}
            onJoin={submitJoin}
            joining={join.isPending}
            error={joinOpen ? joinError : null}
          />
        </View>
      ) : (
        <View style={[styles.centered, { backgroundColor: systemColors.background }]}>
          {viewer.isLoading ? (
            <ActivityIndicator size="large" accessibilityLabel={t('climber.screen.loading')} />
          ) : (
            <>
              <EmptyState
                size="screen"
                icon="error"
                title={t('climber.screen.notFound')}
                body={enabled ? t('climber.screen.notFoundBody') : t('climber.errors.unavailable')}
              />
              {/* With the `gym-comps` flag off there is nothing to retry: a refetch would call the API anyway. */}
              {enabled ? (
                <Button
                  title={t('climber.screen.retry')}
                  variant="outlined"
                  onPress={viewer.refetch}
                  style={styles.retry}
                />
              ) : null}
            </>
          )}
        </View>
      )}
    </>
  );
}

const styles = StyleSheet.create({
  flex: { flex: 1 },
  centered: { flex: 1, alignItems: 'center', justifyContent: 'center', paddingHorizontal: spacing[8] },
  retry: { marginTop: spacing[4] },
});
