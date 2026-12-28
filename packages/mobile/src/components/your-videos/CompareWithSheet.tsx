import { useCallback, useMemo, useState } from 'react';
import { FlatList, StyleSheet, View } from 'react-native';
import { useTranslation } from 'react-i18next';
import { isWithinReach, readProject, type Attempt } from '../../lib/attempts/types';
import type { Archive } from '../../lib/attempts/use-archive';
import { shownRow, type ShownVideo } from '../../lib/climb-videos/shown-video';
import { useTheme } from '../../providers/theme-provider';
import { spacing } from '../../theme/tokens';
import { ActivityIndicator } from '../ActivityIndicator';
import { attemptDate } from '../attempts/attempt-view';
import { AttemptStill } from '../attempts/AttemptStill';
import { Button } from '../Button';
import { HostedVideoCard } from '../climb-videos/HostedVideoCard';
import { useHostedOnClimb } from '../climb-videos/use-hosted-on-climb';
import { EmptyState } from '../EmptyState';
import { InsetGroupedActionRow } from '../InsetGroupedActionRow';
import { InsetGroupedList } from '../InsetGroupedList';
import { ModalSheet } from '../ModalSheet';
import { PressableSurface } from '../PressableSurface';
import { SectionHeader } from '../SectionHeader';
import { MEDIUM_LARGE_SNAP_POINTS } from '../sheet-snap-points';
import { SheetTopBar } from '../SheetTopBar';
import { Text } from '../Text';
import { EVERYTHING } from './library-filter';
import { useLibrary } from './use-library';

/**
 * What a private video can be compared with: other ones of theirs, beta that somebody posted, or both. A video from
 * the phone's own photos always can.
 */
export type CompareWith = { attempt: Attempt; hasTries: boolean };
export type CompareChoice = { attempt: Attempt } | { video: ShownVideo } | 'pick';

/** One that can go next to `other`. */
const canBeCompared = ({ sync }: Archive, clip: Attempt, other: Attempt) =>
  clip.id !== other.id && isWithinReach(clip, sync?.enabled === true);

type CompareWithSheetProps = {
  archive: Archive;
  asked: CompareWith;
  /** They can watch what others posted. The server's answer can come while this is up. */
  hasBeta: boolean;
  visible: boolean;
  onChoose: (choice: CompareChoice) => void;
  onClose: () => void;
  onFullyDismissed: () => void;
};

/** Which video goes beside theirs. */
export function CompareWithSheet({
  archive,
  asked: { attempt, hasTries },
  hasBeta,
  visible,
  onChoose,
  onClose,
  onFullyDismissed,
}: CompareWithSheetProps) {
  const { t } = useTranslation('video');
  const beta = hasBeta ? <BetaChoices attempt={attempt} onChoose={(video) => onChoose({ video })} /> : null;
  return (
    <ModalSheet
      visible={visible}
      snapPoints={MEDIUM_LARGE_SNAP_POINTS}
      androidContentSized
      onClose={onClose}
      onFullyDismissed={onFullyDismissed}
      scrollable
      header={
        <SheetTopBar
          title={hasTries ? t('compare.title') : t('archiveCompare.beta')}
          leading={{ kind: 'close', onPress: onClose }}
        />
      }
    >
      {hasTries ? (
        <View>
          <OtherTries archive={archive} attempt={attempt} onChoose={(other) => onChoose({ attempt: other })} />
          {beta ? (
            <View>
              <SectionHeader title={t('archiveCompare.beta')} />
              {beta}
            </View>
          ) : null}
        </View>
      ) : (
        beta
      )}
      <View style={styles.pick}>
        <InsetGroupedList>
          <InsetGroupedActionRow
            icon="photo"
            label={t('archiveCompare.pick')}
            onPress={() => onChoose('pick')}
            testID="compare-pick-theirs"
          />
        </InsetGroupedList>
      </View>
    </ModalSheet>
  );
}

const idOf = ({ id }: { id: string }) => id;

type BetaChoicesProps = { attempt: Attempt; onChoose: (video: ShownVideo) => void };

/** The posted videos of the climb. Only the climb is asked about, never the private video. */
function BetaChoices({ attempt, onChoose }: BetaChoicesProps) {
  const { t } = useTranslation('video');
  const { t: common } = useTranslation('common');
  const { rows, isWaiting, isError, refetch } = useHostedOnClimb(attempt.boardName, attempt.climbUuid, true);
  const [page] = useState(() => ({ page: 'climb', angle: attempt.angle }) as const);
  const choices = rows
    .map(shownRow)
    .filter(({ isMine, stage, seconds, size }) => !isMine && stage.kind === 'live' && !!seconds && !!size);
  if (choices.length > 0) {
    return (
      <FlatList
        horizontal
        showsHorizontalScrollIndicator={false}
        contentContainerStyle={styles.choices}
        data={choices}
        keyExtractor={idOf}
        initialNumToRender={4}
        renderItem={({ item }) => (
          <HostedVideoCard video={item} on={page} onOpen={onChoose} accessibilityHint={t('archiveCompare.beta')} />
        )}
      />
    );
  }
  if (isError) {
    return <Button title={common('actions.retry')} variant="tonal" onPress={() => void refetch()} />;
  }
  return isWaiting ? (
    <ActivityIndicator accessibilityLabel={common('actions.loading')} />
  ) : (
    <EmptyState size="section" title={t('archiveCompare.empty')} />
  );
}

type OtherTriesProps = { archive: Archive; attempt: Attempt; onChoose: (other: Attempt) => void };

/** Their other videos of the climb. Nothing at all when there are none. */
function OtherTries({ archive, attempt, onChoose }: OtherTriesProps) {
  const { t } = useTranslation('video');
  const { t: common } = useTranslation('common');
  const project = useMemo(() => readProject(attempt), [attempt]);
  const { clips, isLoading, hasFailed, next, reload } = useLibrary(archive, project, EVERYTHING);
  const others = useMemo(
    () => clips.filter((clip) => canBeCompared(archive, clip, attempt)),
    [archive, clips, attempt],
  );
  const renderItem = useCallback(
    ({ item }: { item: Attempt }) => <OtherTry archive={archive} attempt={item} onChoose={onChoose} />,
    [archive, onChoose],
  );
  if (others.length === 0 && !isLoading && !hasFailed) {
    return null;
  }
  const loading = isLoading ? <ActivityIndicator accessibilityLabel={common('actions.loading')} /> : undefined;
  return (
    <View>
      <SectionHeader title={t('yours.title')} />
      <FlatList
        horizontal
        showsHorizontalScrollIndicator={false}
        data={others}
        renderItem={renderItem}
        keyExtractor={idOf}
        initialNumToRender={4}
        contentContainerStyle={styles.underTitle}
        onEndReached={() => void next()}
        ListFooterComponent={
          hasFailed ? <Button title={common('actions.retry')} variant="text" onPress={reload} /> : loading
        }
      />
    </View>
  );
}

function OtherTry({ archive, attempt, onChoose }: OtherTriesProps) {
  const { t, i18n } = useTranslation('video');
  const { systemColors } = useTheme();
  const { outcome, angle, isMirror, recordedAt, undated } = attempt;
  const title = outcome === 'send' ? t('bulk.ascent') : t('bulk.attempt');
  const about = [t('compare.angle', { angle }), isMirror && t('attempts.mirror')].filter(Boolean).join(' · ');
  const when = undated ? t('bulk.unknown') : attemptDate(recordedAt, i18n.language);
  return (
    <PressableSurface
      onPress={() => onChoose(attempt)}
      feedback="opacity"
      accessibilityRole="button"
      accessibilityLabel={[title, about, when].join(', ')}
      accessibilityHint={t('offer.compare')}
      style={styles.other}
    >
      <AttemptStill archive={archive} attempt={attempt} style={styles.still} />
      <Text variant="subheadline" emphasized>
        {title}
      </Text>
      <Text variant="caption1" color={systemColors.secondaryLabel}>
        {about}
      </Text>
      <Text variant="caption1" color={systemColors.secondaryLabel}>
        {when}
      </Text>
    </PressableSurface>
  );
}

const styles = StyleSheet.create({
  pick: { paddingHorizontal: spacing[4], paddingTop: spacing[3], paddingBottom: spacing[6] },
  choices: { gap: spacing[3], padding: spacing[4] },
  /** The title above them has the room already. */
  underTitle: { gap: spacing[3], paddingHorizontal: spacing[4], paddingBottom: spacing[4] },
  other: { width: 108, gap: 2 },
  still: { width: 108, height: 144 },
});
