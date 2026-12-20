import { PressableSurface } from '../PressableSurface';
import { memo, useCallback, useMemo } from 'react';
import { View, StyleSheet } from 'react-native';
// RNGH ScrollView (not react-native's): the play drawer's outer scroll is an RNGH
// ScrollView, so this nested horizontal strip must join the same gesture tree or
// Android's outer scroll swallows its horizontal pans and it never scrolls. Same
// pattern as BetaVideosSection.
import { ScrollView } from 'react-native-gesture-handler';
import { useTranslation } from 'react-i18next';
import type { Climb, BoardName, SimilarClimb } from '@boardsesh/shared-schema';
import * as Haptics from 'expo-haptics';
import { Text } from '../Text';
import { Icon } from '../Icon';
import { ClimbListThumbnail } from '../ClimbListThumbnail';
import { buildClimbStub, formatByline, rankBySizeCompatibility, type RankedSimilarClimb } from './similar-climbs-utils';
import { useSimilarClimbs } from '../../lib/graphql/hooks';
import { useActiveBoard } from '../../lib/graphql/use-active-board';
import { useOfflineNudge } from '../../lib/offline-nudges/use-offline-nudge';
import { useConfirmBoardDownload } from '../../offline/use-confirm-board-download';
import { offlineBoardKeyForBoard, useSetting } from '../../settings';
import { OfflineNudgeCard } from '../offline/OfflineNudgeCard';
import { useIsOffline } from '../../hooks/use-is-offline';
import { useToast } from '../../providers/toast-provider';
import { useDisplayGrade } from '../../hooks/use-display-grade';
import { useTheme } from '../../providers/theme-provider';
import { iosSystemColors } from '../../theme/ios-colors';
import { spacing, borderRadius } from '../../theme/tokens';

type SimilarClimbsSectionProps = {
  climbUuid: string;
  boardName: string;
  layoutId: number;
  sizeId: number;
  setIds: string;
  angle: number;
  /**
   * A card was tapped. `similarClimbs` is the strip in its order, the climbs
   * this wall fits plus the tapped one, for the player to play from (#6665).
   */
  onClimbPress: (climb: Climb, similarClimbs: Climb[]) => void;
};

const SKELETON_COUNT = 3;
const CARD_WIDTH = 96;

export const SimilarClimbsSection = memo(function SimilarClimbsSection({
  climbUuid,
  boardName,
  layoutId,
  sizeId,
  setIds,
  angle,
  onClimbPress,
}: SimilarClimbsSectionProps) {
  const { t } = useTranslation('session');
  const { systemColors } = useTheme();
  const scope = useMemo(() => ({ boardName, layoutId, sizeId }), [boardName, layoutId, sizeId]);
  const {
    data: climbs,
    isLoading,
    isError,
    refetch,
    source,
    isResolvingSource,
  } = useSimilarClimbs(scope, climbUuid, angle);

  // Wall-compatible climbs rank first; incompatible ones are dimmed and last.
  const ranked = useMemo(() => rankBySizeCompatibility(climbs ?? [], sizeId), [climbs, sizeId]);

  // The strip as climbs, built once per result rather than per tap.
  const rankedStubs = useMemo(
    () => ranked.map(({ climb: similar, compatible }) => ({ stub: buildClimbStub(similar, boardName), compatible })),
    [ranked, boardName],
  );

  const handlePress = useCallback(
    (similar: SimilarClimb) => {
      void Haptics.selectionAsync();
      // Dimmed cards don't fit this wall, so swipes skip them; the tapped one
      // stays where it is in the strip.
      const similarClimbs: Climb[] = [];
      let tapped: Climb | null = null;
      for (const { stub, compatible } of rankedStubs) {
        if (stub.uuid === similar.uuid) {
          tapped = stub;
        }
        if (compatible || stub.uuid === similar.uuid) {
          similarClimbs.push(stub);
        }
      }
      onClimbPress(tapped ?? buildClimbStub(similar, boardName), similarClimbs);
    },
    [onClimbPress, boardName, rankedStubs],
  );

  const handleRetry = useCallback(() => {
    void Haptics.selectionAsync();
    void refetch();
  }, [refetch]);

  if (isLoading || isResolvingSource) {
    return (
      <View style={styles.loading}>
        <ScrollView
          horizontal
          nestedScrollEnabled
          showsHorizontalScrollIndicator={false}
          contentContainerStyle={styles.scroller}
        >
          {Array.from({ length: SKELETON_COUNT }, (_, index) => (
            <View
              key={index}
              style={[styles.card, styles.skeletonCard, { backgroundColor: systemColors.tertiaryFill }]}
            />
          ))}
        </ScrollView>
        {/* The first read of a downloaded board builds its holds index, which
            can take a few seconds on a big catalogue. Say so. */}
        {source === 'local' ? (
          <Text variant="caption1" color={systemColors.secondaryLabel}>
            {t('mobile.similarClimbs.preparing')}
          </Text>
        ) : null}
      </View>
    );
  }

  // Similar climbs only read a downloaded board (the server query is too
  // expensive to run for everyone), so a board that is not downloaded gets
  // the download offer in place of the strip.
  if (source === 'download') {
    return <SimilarClimbsDownloadOffer boardName={boardName} layoutId={layoutId} sizeId={sizeId} />;
  }

  if (isError) {
    return (
      <PressableSurface
        onPress={handleRetry}
        style={styles.emptyContainer}
        accessibilityRole="button"
        accessibilityLabel={t('mobile.similarClimbs.retry')}
      >
        <Icon name="refresh" size={20} color={systemColors.accent} />
        <Text variant="subheadline" color={systemColors.accent}>
          {t('mobile.similarClimbs.retry')}
        </Text>
      </PressableSurface>
    );
  }

  if (ranked.length === 0) {
    return <SimilarClimbsEmpty message={t('mobile.similarClimbs.empty')} />;
  }

  return (
    <SimilarClimbCards ranked={ranked} boardName={boardName} sizeId={sizeId} setIds={setIds} onPress={handlePress} />
  );
});

/** The strip is shared, but tapping a shared-link suggestion only changes the preview. */
export function SimilarClimbCards({
  ranked,
  boardName,
  sizeId,
  setIds,
  onPress,
}: Pick<SimilarClimbsSectionProps, 'boardName' | 'sizeId' | 'setIds'> & {
  ranked: RankedSimilarClimb[];
  onPress: (climb: SimilarClimb) => void;
}) {
  const { t } = useTranslation('session');
  const { t: tClimbs } = useTranslation('climbs');
  const { systemColors } = useTheme();
  const { resolveGrade } = useDisplayGrade();
  return (
    <ScrollView
      horizontal
      nestedScrollEnabled
      showsHorizontalScrollIndicator={false}
      contentContainerStyle={styles.scroller}
    >
      {ranked.map(({ climb: similar, compatible }) => {
        // SimilarClimb carries no Boardsesh grade today, so `resolveGrade` falls
        // back to the legacy label + colour — lights up once the backend stamps them.
        const { label: formattedGrade, color: gradeColor } = resolveGrade(
          { difficulty: similar.difficultyName },
          boardName,
        );
        const byline = formatByline(similar, tClimbs);
        return (
          <PressableSurface
            key={similar.uuid}
            onPress={() => onPress(similar)}
            style={({ pressed }) => [styles.card, !compatible && styles.cardDimmed, pressed && styles.cardPressed]}
            accessibilityRole="button"
            accessibilityLabel={similar.name || t('mobile.queue.unknownClimb')}
          >
            <ClimbListThumbnail
              frames={similar.frames ?? ''}
              boardName={boardName as BoardName}
              layoutId={similar.layoutId}
              sizeId={sizeId}
              setIds={setIds}
            />
            <Text variant="subheadline" numberOfLines={2} style={styles.name}>
              {similar.name}
            </Text>
            {formattedGrade ? (
              <View style={[styles.gradeChip, { backgroundColor: gradeColor }]}>
                <Text variant="caption2" color={iosSystemColors.white}>
                  {formattedGrade}
                </Text>
              </View>
            ) : null}
            {byline ? (
              <Text variant="caption2" color={systemColors.secondaryLabel} numberOfLines={1} style={styles.byline}>
                {byline}
              </Text>
            ) : null}
          </PressableSurface>
        );
      })}
    </ScrollView>
  );
}

function SimilarClimbsEmpty({ message }: { message: string }) {
  const { systemColors } = useTheme();
  return (
    <View style={styles.emptyContainer}>
      <Icon name="search" size={20} color={systemColors.secondaryLabel} />
      <Text variant="subheadline" color={systemColors.secondaryLabel}>
        {message}
      </Text>
    </View>
  );
}

type DownloadOfferProps = { boardName: string; layoutId: number; sizeId: number };

/**
 * The carrot for a board that is not on the phone. Offered only for the
 * climber's ACTIVE board, and only when the drawer shows that exact board
 * (type, layout, size): a climb reached by deep link or a party queue may be
 * on a board this climber does not own, and downloading a stranger's board
 * from here would be the wrong offer. Those get a neutral line instead.
 */
const SimilarClimbsDownloadOffer = memo(function SimilarClimbsDownloadOffer({
  boardName,
  layoutId,
  sizeId,
}: DownloadOfferProps) {
  const { t } = useTranslation('session');
  const { t: tBoards } = useTranslation('boards');
  const { data: activeBoard } = useActiveBoard();
  const resolveBoard = () => {
    if (
      activeBoard &&
      activeBoard.boardType === boardName &&
      activeBoard.layoutId === layoutId &&
      activeBoard.sizeId === sizeId
    ) {
      return activeBoard;
    }
    return null;
  };
  const board = resolveBoard();
  const isOffline = useIsOffline();
  const nudge = useOfflineNudge({ surface: 'similar_climbs', board, armOnly: isOffline });
  const { confirmAndDownload, armWithoutConfirm } = useConfirmBoardDownload();
  const [enabledScopeKeys] = useSetting('syncEnabledBoards');
  const { showToast } = useToast();

  const handleDownload = useCallback(() => {
    if (!board || !nudge.current()) {
      return;
    }
    void Haptics.selectionAsync();
    const nudgeExposureId = nudge.expose();
    const attribution = { nudgeExposureId, trigger: 'similar_climbs', source: 'play_drawer' } as const;
    // No signal: arm only. A cycle kicked from here would fail and spend a
    // bootstrap attempt (see OfflineCatalogCta); the scheduler pulls the board
    // the moment the phone reconnects.
    if (isOffline) {
      armWithoutConfirm(board, attribution);
      nudge.accept('armed', nudgeExposureId);
      showToast(tBoards('mobile.offline.nudge.noCatalog.armedToast', { name: board.name }), 'success');
      return;
    }
    // The size dialog inside confirmAndDownload is the consent gate: only a
    // confirmed download counts as an accept.
    void confirmAndDownload(board, attribution).then((confirmed) => {
      if (confirmed) {
        nudge.accept('single_board', nudgeExposureId);
      }
    });
  }, [board, isOffline, nudge, armWithoutConfirm, confirmAndDownload, showToast, tBoards]);

  const handleDismiss = useCallback(() => nudge.dismiss('once'), [nudge]);

  if (board && nudge.visible) {
    return (
      <OfflineNudgeCard
        viewRef={nudge.viewRef}
        onLayout={nudge.onLayout}
        testID="similar-climbs-download-offer"
        title={tBoards('mobile.offline.nudge.similarClimbs.title')}
        body={tBoards('mobile.offline.nudge.similarClimbs.body', { name: board.name })}
        primaryLabel={tBoards('mobile.offline.nudge.similarClimbs.cta', { name: board.name })}
        onPrimary={handleDownload}
        dismissLabel={tBoards('mobile.offline.nudge.notNow')}
        onDismiss={handleDismiss}
      />
    );
  }

  // Already asked for (armed or mid-download): say when the strip arrives
  // rather than "no similar climbs", which would read as the real answer.
  if (board && enabledScopeKeys.includes(offlineBoardKeyForBoard(board))) {
    return <SimilarClimbsEmpty message={t('mobile.similarClimbs.waitingForDownload', { name: board.name })} />;
  }

  // No card (a climb from another board, the card dismissed, or offline
  // downloads unavailable here): still not "no similar climbs", which would
  // read as the real answer for a board nobody searched.
  return <SimilarClimbsEmpty message={t('mobile.similarClimbs.downloadToSee')} />;
});

const styles = StyleSheet.create({
  scroller: {
    gap: spacing[3],
    paddingVertical: spacing[1],
  },
  card: {
    width: CARD_WIDTH,
    gap: spacing[1],
  },
  cardPressed: {
    opacity: 0.6,
  },
  cardDimmed: {
    opacity: 0.45,
  },
  skeletonCard: {
    height: spacing[16],
    borderRadius: borderRadius.md,
  },
  name: {
    marginTop: spacing[1],
  },
  gradeChip: {
    alignSelf: 'flex-start',
    paddingHorizontal: spacing[2],
    paddingVertical: 1,
    borderRadius: borderRadius.full,
  },
  byline: {
    width: '100%',
  },
  loading: {
    gap: spacing[2],
  },
  emptyContainer: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing[2],
  },
});
