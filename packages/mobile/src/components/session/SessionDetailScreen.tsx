import { formatTickAbsoluteTime } from '@boardsesh/profile-stats';
import type { SessionDetailTick, SessionFeedParticipant, SocialEntityType } from '@boardsesh/shared-schema';
import type { BottomSheet } from '../sheet-presentation';
import { useLocalSearchParams, useNavigation } from 'expo-router';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { useBottomChromeMetrics } from '../../hooks/use-bottom-chrome-metrics';
import { useBoardseshGradesActive } from '../../hooks/use-display-grade';
import { WEB_BASE_URL } from '../../lib/env';
import { useProfile } from '../../lib/graphql/hooks';
import { useSessionPage } from '../../lib/graphql/hooks/use-session-page';
import { useTickListActivation } from '../../lib/playlists/use-tick-list-activation';
import { canEditSessionDetail, isDailySessionId } from '../../lib/session-edit-permissions';
import { spacing } from '../../theme/tokens';
import { buildSessionRecapOgImageUrl } from '../../lib/share-prewarm';
import { ShareIconButton } from '../ShareIconButton';
import { CommentSheet } from '../you/CommentSheet';
import { stillsByTick, useSessionBeta, useSessionVideoActions } from './beta/use-session-beta';
import { logsByClimb } from './climbs/session-climb-entries';
import { sessionClimbRows, type SessionClimbsRow } from './climbs/session-climb-rows';
import { SessionClimbsItem } from './climbs/SessionClimbsItem';
import { sessionHeaderOptions } from './page/session-header-options';
import { SessionPageLead } from './page/SessionPageLead';
import { SessionDetailView } from './SessionDetailView';
import { SessionEditSheet } from './SessionEditSheet';
import { useSessionWorkoutView } from './workout/use-session-workout-view';

const EMPTY_TICKS: SessionDetailTick[] = [];

/**
 * The page of a session: its head, its videos, its people and its climbs. Mounted from a route in every tab
 * stack (`<tab>/session/[sessionId]`) and in the Wall display, so it pushes inside
 * the stack on screen and keeps the tab bar, rather than a root push that slides
 * it away. `sessionDetailHref` picks the route. Pushed routes are intentionally
 * not accessory surfaces, so the Liquid Glass BottomAccessory unmounts here.
 */
export default function SessionDetailScreen() {
  const { sessionId } = useLocalSearchParams<{ sessionId: string }>();
  const { t } = useTranslation('session');
  const navigation = useNavigation();
  const bottomChrome = useBottomChromeMetrics();
  // Session detail is a pushed route without queue/accessory chrome. Use the
  // floating-control metric so the final row clears whichever tab bar is actually
  // rendered: UIKit's raw inset for NativeTabs, or the explicit JS bar height.
  const paddingBottom = bottomChrome.floatingControlBottom + spacing[6];

  const { data: session, isPending } = useSessionPage(sessionId);
  // The workout this session was climbed to, if any (#6903): its blocks then
  // head the climbs. The viewer's own when they ran one, else the session
  // owner's (`chooseSessionWorkout`).
  const workout = useSessionWorkoutView(sessionId, 'session', session?.ownerUserId ?? null)?.workout;
  const ticks = session?.ticks ?? EMPTY_TICKS;
  const boardseshActive = useBoardseshGradesActive();
  const climbRows = useMemo(
    () => sessionClimbRows(ticks, workout ?? null, boardseshActive),
    [ticks, workout, boardseshActive],
  );
  const climbLogs = useMemo(() => logsByClimb(ticks), [ticks]);
  const beta = useSessionBeta(session);
  const stills = useMemo(() => stillsByTick(beta), [beta]);
  const videoActions = useSessionVideoActions(sessionId, beta);
  // A daily group is a synthesised feed key with no session row, so votes and
  // comments on it as a 'session' would be rejected (#5290). They live on the feed card.
  const isDaily = isDailySessionId(sessionId) || session?.sessionType === 'daily_highlight';
  const { data: profile } = useProfile();

  // Only the creator of a real session can rename it / edit the recap (the server
  // enforces this too; gating the affordance keeps the rejection from surfacing).
  const canEdit = canEditSessionDetail(session, profile?.id);

  const commentSheetRef = useRef<BottomSheet | null>(null);
  const [commentTarget, setCommentTarget] = useState<{ entityId: string; entityType: SocialEntityType } | null>(null);
  const [editVisible, setEditVisible] = useState(false);
  const openEdit = useCallback(() => setEditVisible(true), []);
  const closeEdit = useCallback(() => setEditVisible(false), []);

  // Session name, falling back to a generated "<date>" label when unnamed.
  const title = useMemo(() => {
    if (!session) {
      return '';
    }
    if (session.sessionName) {
      return session.sessionName;
    }
    return formatTickAbsoluteTime(session.lastTickAt, 'MMM D, YYYY');
  }, [session]);

  const isMultiUser = (session?.participants.length ?? 0) > 1;
  const participantById = useMemo(() => {
    const map = new Map<string, SessionFeedParticipant>();
    for (const participant of session?.participants ?? []) {
      map.set(participant.userId, participant);
    }
    return map;
  }, [session]);

  const openComments = useCallback((entityId: string, entityType: SocialEntityType) => {
    setCommentTarget({ entityId, entityType });
    commentSheetRef.current?.snapToIndex(0);
  }, []);

  const handleOpenSessionComments = useCallback((id: string) => openComments(id, 'session'), [openComments]);

  // A climb opens playing from this session's climbs, in the order listed: all
  // of them are loaded, so the track is the whole session (issue #6665).
  const handleTickPress = useTickListActivation<SessionDetailTick>({
    sourceId: `session:${sessionId ?? ''}`,
    label: t('playView.track.sessionClimbs'),
    rows: climbRows.orderedTicks,
  });

  // Stable per-row factory so the memoized rows keep their identity across
  // re-renders — a fresh inline arrow would force FlashList to re-evaluate
  // every visible item each pass.
  const renderItem = useCallback(
    ({ item }: { item: SessionClimbsRow }) => (
      <SessionClimbsItem
        row={item}
        participantById={isMultiUser ? participantById : null}
        logsByClimb={climbLogs}
        stillsByTick={stills}
        videoActions={videoActions}
        onOpenClimb={handleTickPress}
      />
    ),
    [isMultiUser, participantById, climbLogs, stills, videoActions, handleTickPress],
  );

  const headerTitle = title || t('mobileDetail.title');
  const canShare = !!session && !isPending;
  const artworkScope = !isDaily && session?.artworkScope;
  useEffect(() => {
    navigation.setOptions(
      sessionHeaderOptions(
        headerTitle,
        canShare,
        canShare
          ? () => (
              <ShareIconButton
                appearance="nativeHeader"
                highlight={artworkScope ? { kind: 'session', id: sessionId, scope: artworkScope } : undefined}
                url={`${WEB_BASE_URL}/session/${encodeURIComponent(sessionId)}`}
                message={t('detail.shareText')}
                accessibilityLabel={t('detail.share')}
                copiedMessage={t('detail.shareSuccess')}
                errorMessage={t('detail.shareError')}
                prewarmOgImageUrl={isDaily ? undefined : (buildSessionRecapOgImageUrl(sessionId) ?? undefined)}
              />
            )
          : undefined,
      ),
    );
  }, [navigation, headerTitle, canShare, artworkScope, sessionId, isDaily, t]);

  if (isPending || !session) {
    return (
      <SessionDetailView
        loading={isPending}
        found={!!session}
        title={title}
        lightGrade={null}
        rows={climbRows.rows}
        renderItem={renderItem}
        paddingBottom={paddingBottom}
      />
    );
  }

  return (
    <SessionDetailView
      loading={false}
      found
      rows={climbRows.rows}
      renderItem={renderItem}
      title={title}
      lightGrade={session.hardestGrade ?? null}
      renderHeader={(room) => (
        <SessionPageLead
          {...room}
          session={session}
          title={title}
          participantById={participantById}
          viewerId={profile?.id ?? null}
          isDaily={isDaily}
          workout={workout ?? null}
          beta={beta}
          videoActions={videoActions}
          onOpenClimb={handleTickPress}
          onOpenComments={handleOpenSessionComments}
          onEdit={canEdit ? openEdit : null}
        />
      )}
      paddingBottom={paddingBottom}
      overlays={
        <>
          <CommentSheet
            sheetRef={commentSheetRef}
            entityId={commentTarget?.entityId ?? null}
            entityType={commentTarget?.entityType ?? 'session'}
            onClose={() => setCommentTarget(null)}
          />

          {canEdit ? (
            <SessionEditSheet
              visible={editVisible}
              sessionId={session.sessionId}
              currentName={session.sessionName ?? null}
              currentNotes={session.notes ?? null}
              onClose={closeEdit}
            />
          ) : null}
        </>
      }
    />
  );
}
