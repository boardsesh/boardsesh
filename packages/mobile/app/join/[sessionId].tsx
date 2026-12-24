import { useIsBoardConfigVisible } from '../../src/hooks/use-board-visibility';
import type { UserBoard } from '@boardsesh/shared-schema';
import { RequestResourceAccess } from '../../src/components/privacy/RequestResourceAccess';
import { useCallback, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { Alert, StyleSheet, View } from 'react-native';
import { useLocalSearchParams, useRouter } from 'expo-router';
import { useTranslation } from 'react-i18next';
import {
  buildBoardPath,
  parseBoardPath,
  parseNamedBoardPath,
  formatBoardDisplayName,
  sessionBoardPathsMatch,
} from '@boardsesh/board-config';
import { SHARED_EVENTS } from '@boardsesh/analytics';
import { track } from '../../src/lib/analytics';
import {
  isSessionPreviewEnded,
  isSessionPreviewHostAway,
  trackSessionJoinOutcome,
} from '../../src/lib/session-join-analytics';
import { useSessionJoinOutcomeTracking } from '../../src/hooks/use-session-join-outcome-tracking';
import { Text } from '../../src/components/Text';
import { Card } from '../../src/components/Card';
import { Avatar } from '../../src/components/Avatar';
import { ActivityIndicator } from '../../src/components/ActivityIndicator';
import { JoinSessionFrame, JoinSessionNotice } from '../../src/components/live-sessions/JoinSessionFrame';
import { useTheme } from '../../src/providers/theme-provider';
import { useAuth } from '../../src/providers/auth-provider';
import { captureAuthCredentialGeneration, isAuthCredentialGenerationCurrent } from '../../src/lib/auth-store';
import { useQueueSessionId, useQueueActions } from '../../src/providers/queue-provider';
import { useToast } from '../../src/providers/toast-provider';
import { isNetworkError } from '@boardsesh/offline-sync/error-classification';
import { useSessionPreview, useCreateBoard, useBoardBySlug, fetchBoardBySlug } from '../../src/lib/graphql/hooks';
import { fetchAllMyOwnedBoards } from '../../src/lib/graphql/hooks/fetch-all-my-owned-boards';
import { createBoardOrAdoptDuplicate } from '../../src/lib/graphql/create-board-or-adopt-duplicate';
import { readSessionRestoreBoard, readSessionSprayBoard } from '../../src/lib/boards/session-restore-board';
import { resolveBoardForSession } from '../../src/lib/board-path-to-user-board';
import { spacing, cardCorners } from '../../src/theme/tokens';
import { holdUntilLaunchReady } from '../../src/components/launch-update/hold-until-launch-ready';

/** Human board label for the confirmation card, e.g. "Kilter · 40°". */
function boardLabelFromPath(boardPath: string): string {
  const parsed = parseBoardPath(boardPath);
  if (!parsed) {
    return boardPath;
  }
  const name = formatBoardDisplayName(parsed.boardName);
  return parsed.angle != null ? `${name} · ${parsed.angle}°` : name;
}

// Where a live-session card sent the climber (`/join/{id}?source=home_rail`).
// Only the known surfaces count: the join screen is also a deep-link target,
// and a hand-edited link must not add new values to the funnel.
const LIVE_SESSION_JOIN_SOURCES = ['home_rail', 'board_sheet'] as const;
type LiveSessionJoinSource = (typeof LIVE_SESSION_JOIN_SOURCES)[number];

type JoinOperation = {
  sessionId: string;
  boardPath: string;
  authCredentialGeneration: number;
  previousSessionId: string | null;
  liveSessionSource: LiveSessionJoinSource | null;
};

function parseLiveSessionJoinSource(source: string | string[] | undefined): LiveSessionJoinSource | null {
  const value = Array.isArray(source) ? source[0] : source;
  return LIVE_SESSION_JOIN_SOURCES.find((known) => known === value) ?? null;
}

function JoinSessionScreen() {
  const { sessionId, source } = useLocalSearchParams<{ sessionId: string; source?: string }>();
  const liveSessionSource = parseLiveSessionJoinSource(source);
  const { t } = useTranslation('session');
  const { systemColors, brandColors } = useTheme();
  const router = useRouter();
  const { isAuthenticated } = useAuth();
  const isAuthenticatedRef = useRef(isAuthenticated);
  isAuthenticatedRef.current = isAuthenticated;
  const screenMountedRef = useRef(false);
  const activeJoinOperationRef = useRef<JoinOperation | null>(null);
  const { showToast } = useToast();

  const { sessionId: activeSessionId } = useQueueSessionId();
  const activeSessionIdRef = useRef(activeSessionId);
  activeSessionIdRef.current = activeSessionId;
  const { joinSession } = useQueueActions();

  const preview = useSessionPreview(isAuthenticated ? sessionId : undefined, { inviteFallback: true });
  const createBoard = useCreateBoard();

  const [isJoining, setIsJoining] = useState(false);
  const isBoardConfigVisible = useIsBoardConfigVisible();
  const boardVisibilityRef = useRef(isBoardConfigVisible);
  boardVisibilityRef.current = isBoardConfigVisible;
  const blockedBoardRef = useRef(false);

  const session = preview.data;
  const currentSessionRef = useRef<{ id: string; boardPath: string } | null>(null);
  currentSessionRef.current = session ? { id: session.id, boardPath: session.boardPath } : null;

  useLayoutEffect(() => {
    screenMountedRef.current = true;
    return () => {
      screenMountedRef.current = false;
      activeJoinOperationRef.current = null;
    };
  }, []);

  const isJoinOperationCurrent = useCallback((operation: JoinOperation): boolean => {
    const currentSession = currentSessionRef.current;
    return (
      screenMountedRef.current &&
      activeJoinOperationRef.current === operation &&
      isAuthenticatedRef.current &&
      !blockedBoardRef.current &&
      currentSession?.id === operation.sessionId &&
      currentSession.boardPath === operation.boardPath &&
      isAuthCredentialGenerationCurrent(operation.authCredentialGeneration)
    );
  }, []);

  const beginJoinOperation = useCallback((): JoinOperation | null => {
    if (!session || !isAuthenticatedRef.current || !screenMountedRef.current || blockedBoardRef.current) {
      return null;
    }
    const activeOperation = activeJoinOperationRef.current;
    if (activeOperation && isJoinOperationCurrent(activeOperation)) {
      return null;
    }
    const operation = {
      sessionId: session.id,
      boardPath: session.boardPath,
      authCredentialGeneration: captureAuthCredentialGeneration(),
      previousSessionId: activeSessionIdRef.current,
      liveSessionSource,
    };
    activeJoinOperationRef.current = operation;
    setIsJoining(true);
    return operation;
  }, [isJoinOperationCurrent, liveSessionSource, session]);
  const hostName = useMemo(
    () => session?.users.find((sessionUser) => sessionUser.isLeader)?.username ?? t('mobileJoin.hostFallback'),
    [session, t],
  );

  // Named-board sessions (`/b/{slug}`) carry no parseable config in the path, so
  // resolve the slug to a real board for the confirmation-card label.
  const namedBoard = useMemo(() => (session ? parseNamedBoardPath(session.boardPath) : null), [session]);
  const slugBoard = useBoardBySlug(namedBoard?.slug ?? null, {
    enabled: isAuthenticated && namedBoard != null,
  });
  const targetBoard = session && (namedBoard ? slugBoard.data : parseBoardPath(session.boardPath));
  const blockedBoard = targetBoard != null && !isBoardConfigVisible(targetBoard);
  blockedBoardRef.current = blockedBoard;
  useSessionJoinOutcomeTracking(sessionId, {
    isAuthenticated,
    isLoading: preview.isLoading,
    isError: preview.isError || blockedBoard,
    session,
  });
  const boardLabel = useMemo(() => {
    if (namedBoard && slugBoard.data) {
      const name = formatBoardDisplayName(slugBoard.data.boardType);
      const angle = namedBoard.angle ?? slugBoard.data.angle;
      return `${name} · ${angle}°`;
    }
    return session ? boardLabelFromPath(session.boardPath) : '';
  }, [namedBoard, slugBoard.data, session]);

  const performJoin = useCallback(
    async (operation: JoinOperation) => {
      let userBoard: UserBoard | null = null;
      const isCurrent = () =>
        isJoinOperationCurrent(operation) && (!userBoard || boardVisibilityRef.current(userBoard));
      try {
        if (!isCurrent()) {
          return;
        }
        const currentTarget = await readSessionRestoreBoard(operation.sessionId);
        if (!isCurrent() || activeSessionIdRef.current !== operation.previousSessionId) {
          return;
        }
        const expectedBoardPath = currentTarget.geometryPath;
        if (
          currentTarget.status !== 'active' ||
          !expectedBoardPath ||
          !currentTarget.board ||
          !boardVisibilityRef.current(currentTarget.board) ||
          (parseBoardPath(operation.boardPath) && !sessionBoardPathsMatch(operation.boardPath, expectedBoardPath))
        ) {
          throw new Error('Session board changed or is unavailable');
        }
        userBoard = await resolveBoardForSession(operation.boardPath, {
          isOperationCurrent: isCurrent,
          isBoardAvailable: (board) => boardVisibilityRef.current(board),
          // `myBoards` includes followed boards as well as owned boards; this
          // loader verifies the signed-in profile and returns only its ownerId rows.
          loadOwnedBoards: fetchAllMyOwnedBoards,
          fetchSprayBoardByLayout: (layoutId) => readSessionSprayBoard(layoutId, isCurrent),
          // Absorbs the narrow race the walk can't: a board with this config
          // created on another device since the walk comes back as
          // BOARD_DUPLICATE_CONFIG naming the board to join on instead.
          createBoard: (input) =>
            createBoardOrAdoptDuplicate(input, (createInput) => createBoard.mutateAsync(createInput), isCurrent),
          fetchBoardBySlug,
        });
        if (!isCurrent() || activeSessionIdRef.current !== operation.previousSessionId) {
          return;
        }
        const resolvedGeometry = buildBoardPath(
          userBoard.boardType,
          userBoard.layoutId,
          userBoard.sizeId,
          userBoard.setIds,
          userBoard.angle,
        );
        if (!sessionBoardPathsMatch(expectedBoardPath, resolvedGeometry)) {
          throw new Error('Session board changed or is unavailable');
        }
        // joinSession returns early when we're already in this session, and that
        // isn't a join the live-sessions funnel should count.
        const joined = await joinSession(operation.sessionId, {
          boardPath: operation.boardPath,
          expectedBoardPath,
          userBoard,
          isOperationCurrent: isCurrent,
        });
        if (!joined || !isCurrent()) {
          return;
        }
        // Only count a new entry. Named board paths have no config, so use
        // the resolved board for those and preserve both analytics ID keys.
        if (operation.previousSessionId !== operation.sessionId) {
          const parsedBoard = parseBoardPath(operation.boardPath);
          track(SHARED_EVENTS.SessionJoined, {
            session_id: operation.sessionId,
            sessionId: operation.sessionId,
            board_name: parsedBoard?.boardName ?? userBoard.boardType,
            layout_id: parsedBoard?.layoutId ?? userBoard.layoutId,
          });
          // Only joins that started on a live-session card carry a source.
          if (operation.liveSessionSource) {
            track(SHARED_EVENTS.LiveSessionJoined, { source: operation.liveSessionSource });
          }
        }
        // Land on the Record tab so the user drops straight into the joined session.
        router.replace('/(tabs)/record');
      } catch (error) {
        if (!isCurrent()) {
          return;
        }
        if (__DEV__) {
          console.warn('[join] failed to join session', error);
        }
        trackSessionJoinOutcome(operation.sessionId, 'error', 'join');
        // Resolving the session's board needs the network, so a join attempted with
        // no signal fails on the transport rather than on anything the climber did.
        // Saying so is the difference between "move to where you have bars" and a
        // generic failure they can only retry blindly.
        showToast(isNetworkError(error) ? t('mobileJoin.offlineError') : t('mobileJoin.joinError'), 'error');
      } finally {
        if (screenMountedRef.current && activeJoinOperationRef.current === operation) {
          activeJoinOperationRef.current = null;
          setIsJoining(false);
        }
      }
    },
    [createBoard, isJoinOperationCurrent, joinSession, router, showToast, t],
  );

  const handleJoinPress = useCallback(() => {
    if (!session || !isAuthenticatedRef.current || blockedBoardRef.current) {
      return;
    }
    // Already in a different session — confirm the switch before clearing it.
    if (activeSessionId && activeSessionId !== session.id) {
      const confirmationGeneration = captureAuthCredentialGeneration();
      const confirmedSessionId = session.id;
      const confirmedBoardPath = session.boardPath;
      const confirmedActiveSessionId = activeSessionId;
      Alert.alert(t('mobileJoin.switchTitle'), t('mobileJoin.switchBody'), [
        { text: t('mobileJoin.cancel'), style: 'cancel' },
        {
          text: t('mobileJoin.join'),
          style: 'destructive',
          onPress: () => {
            const currentSession = currentSessionRef.current;
            if (
              !isAuthenticatedRef.current ||
              !isAuthCredentialGenerationCurrent(confirmationGeneration) ||
              currentSession?.id !== confirmedSessionId ||
              currentSession.boardPath !== confirmedBoardPath ||
              activeSessionIdRef.current !== confirmedActiveSessionId
            ) {
              return;
            }
            const operation = beginJoinOperation();
            if (operation) {
              void performJoin(operation);
            }
          },
        },
      ]);
      return;
    }
    const operation = beginJoinOperation();
    if (operation) {
      void performJoin(operation);
    }
  }, [activeSessionId, beginJoinOperation, performJoin, session, t]);

  const activeJoinOperation = activeJoinOperationRef.current;
  const isCurrentJoinPending = isJoining && activeJoinOperation !== null && isJoinOperationCurrent(activeJoinOperation);

  const close = () => router.back();
  const { secondaryLabel } = systemColors;

  // Not signed in — surface a sign-in CTA (the auth gate also handles this; this
  // is defense in depth so the modal never shows a dead confirmation card).
  if (!isAuthenticated) {
    return (
      <JoinSessionFrame
        onClose={close}
        trailing={{ kind: 'forward', label: t('mobileJoin.signIn'), onPress: () => router.replace('/auth/login') }}
      >
        <JoinSessionNotice icon="person" iconColor={secondaryLabel} title={t('mobileJoin.signInToJoin')} />
      </JoinSessionFrame>
    );
  }

  // Loading the preview.
  if (preview.isLoading) {
    return (
      <JoinSessionFrame onClose={close}>
        <View style={styles.centered}>
          <ActivityIndicator size="large" />
          <Text variant="subheadline" color={secondaryLabel}>
            {t('mobileJoin.loading')}
          </Text>
        </View>
      </JoinSessionFrame>
    );
  }

  // Errored — offer a retry.
  if (preview.isError) {
    return (
      <JoinSessionFrame
        onClose={close}
        trailing={{ kind: 'forward', label: t('mobileJoin.retry'), onPress: () => void preview.refetch() }}
      >
        <JoinSessionNotice icon="warning" iconColor={brandColors.warning} title={t('mobileJoin.error')} />
      </JoinSessionFrame>
    );
  }

  // Not found: neither the live session query nor the invite preview knows
  // this id. A running session with nobody connected is NOT this branch; the
  // invite fallback turns it into a joinable preview.
  if (!session) {
    return (
      <JoinSessionFrame onClose={close}>
        <JoinSessionNotice icon="search" iconColor={secondaryLabel} title={t('mobileJoin.notFound')}>
          <RequestResourceAccess kind="session" resourceId={sessionId} />
        </JoinSessionNotice>
      </JoinSessionFrame>
    );
  }

  // Dead ends keep only the close: there is nothing left to do here.
  if (blockedBoard) {
    return (
      <JoinSessionFrame onClose={close}>
        <JoinSessionNotice icon="warning" iconColor={brandColors.warning} title={t('mobileJoin.joinError')} />
      </JoinSessionFrame>
    );
  }

  if (isSessionPreviewHostAway(session)) {
    return (
      <JoinSessionFrame
        onClose={close}
        trailing={{ kind: 'forward', label: t('mobileJoin.retry'), onPress: () => void preview.refetch() }}
      >
        <JoinSessionNotice icon="clock" iconColor={secondaryLabel} title={t('mobileJoin.hostAway')}>
          <Text variant="subheadline" color={secondaryLabel} style={styles.boardLabel}>
            {session.invite?.hostName
              ? t('mobileJoin.hostAwayBody', { host: session.invite.hostName })
              : t('mobileJoin.hostAwayBodyNoHost')}
          </Text>
        </JoinSessionNotice>
      </JoinSessionFrame>
    );
  }

  if (isSessionPreviewEnded(session)) {
    return (
      <JoinSessionFrame onClose={close}>
        <JoinSessionNotice icon="clock" iconColor={secondaryLabel} title={t('mobileJoin.ended')} />
      </JoinSessionFrame>
    );
  }

  // A fallback preview has no roster. A live invite can be a host who
  // reconnected mid-load, so don't show a count of zero.
  let boardLine: string;
  if (session.invite?.state === 'dormant') {
    boardLine = t('mobileJoin.boardLabelDormant', { board: boardLabel });
  } else if (session.invite?.state === 'live') {
    boardLine = boardLabel;
  } else {
    boardLine = t('mobileJoin.boardLabel', { board: boardLabel, count: session.users.length });
  }
  return (
    <JoinSessionFrame
      onClose={close}
      closeDisabled={isCurrentJoinPending}
      trailing={{
        testID: 'session-join-confirm',
        kind: 'send',
        prominent: true,
        label: t('mobileJoin.join'),
        loading: isCurrentJoinPending,
        onPress: handleJoinPress,
      }}
    >
      <View style={styles.confirmContainer}>
        <Card style={styles.card}>
          <Text variant="title2" style={styles.cardTitle}>
            {t('mobileJoin.confirmTitle', { host: session.invite?.hostName ?? hostName })}
          </Text>
          <Text variant="subheadline" color={secondaryLabel} style={styles.boardLabel}>
            {boardLine}
          </Text>

          <View style={styles.avatarRow}>
            {session.users.slice(0, 6).map((sessionUser) => (
              <Avatar key={sessionUser.id} uri={sessionUser.avatarUrl} name={sessionUser.username} size={40} />
            ))}
          </View>

          {/* A gym's always-on session names nobody by membership: names there
              follow each climber's privacy settings, so the line would overstate. */}
          {session.isPermanent ? null : (
            <Text variant="footnote" color={secondaryLabel} style={styles.namesVisible}>
              {session.invite?.permanenceUnknown ? t('mobileJoin.namesMayBeVisible') : t('mobileJoin.namesVisible')}
            </Text>
          )}
        </Card>
      </View>
    </JoinSessionFrame>
  );
}

const styles = StyleSheet.create({
  confirmContainer: {
    flex: 1,
    justifyContent: 'center',
    padding: spacing[4],
  },
  centered: {
    flex: 1,
    alignItems: 'center',
    justifyContent: 'center',
    gap: spacing[4],
    padding: spacing[6],
  },
  card: {
    padding: spacing[5],
    ...cardCorners,
    gap: spacing[3],
  },
  cardTitle: {
    textAlign: 'center',
  },
  boardLabel: {
    textAlign: 'center',
  },
  namesVisible: {
    textAlign: 'center',
  },
  avatarRow: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    justifyContent: 'center',
    gap: spacing[2],
    marginVertical: spacing[2],
  },
});

// iOS presents this route as a native modal, above the launch update
// placeholder, and a URL can open it on a cold start. Held until launch is
// ready so a gate reload cannot land mid-tap (#6006).
export default holdUntilLaunchReady(JoinSessionScreen);
