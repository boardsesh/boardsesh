import { memo, useMemo, useSyncExternalStore } from 'react';
import { useTranslation } from 'react-i18next';
import { StyleSheet, View } from 'react-native';
import { logClips } from '../../lib/attempts/log-clips';
import type { Attempt, AttemptProject } from '../../lib/attempts/types';
import { goneVideos, isHidden } from '../../lib/climb-videos/gone-videos';
import { postOf } from '../../lib/climb-videos/log-videos';
import { shownRow, type ShownVideo } from '../../lib/climb-videos/shown-video';
import { hapticSelection } from '../../lib/haptics';
import type { ClimbVideo } from '../../lib/video-post/climb-video-requests';
import { useTheme } from '../../providers/theme-provider';
import { borderRadius, spacing } from '../../theme/tokens';
import { PosterCard } from '../climb-videos/LogVideoPicture';
import { useHostedOnClimb } from '../climb-videos/use-hosted-on-climb';
import { usePostFates, usePostNames } from '../climb-videos/use-post-fates';
import { useVideoWords } from '../climb-videos/use-video-words';
import { PressableSurface } from '../PressableSurface';
import { Text } from '../Text';
import { formatClock } from '../video-compare/format-clock';
import { openVideo } from '../video-player/open-video';
import { attemptDate, type AttemptFilters } from './attempt-view';

type PostedRowsProps = {
  project: AttemptProject;
  filters: AttemptFilters;
  /** The saved ones on this page. Those that were posted are looked up when the climb's videos don't have them. */
  clips: readonly Attempt[];
};

const isDeleted = ({ stage }: ShownVideo) => stage.kind === 'failed' && stage.reason === 'removed';

/**
 * Their posted videos of this climb that this phone has no copy of, above the ones it has: filmed on another
 * phone, or the copy was deleted. Without them My attempts would say there are fewer videos than the picture on
 * the log does. They open in the player for posted videos, and can't be picked or changed here.
 */
export function PostedRows({ project, filters, clips }: PostedRowsProps) {
  const { boardName, climbUuid, climbName, tickUuid } = project;
  const { thisLog, angle, day, onlySends } = filters;
  const { rows, canWatch, isKnown } = useHostedOnClimb(boardName, climbUuid, true);
  const gone = useSyncExternalStore(goneVideos.subscribe, goneVideos.get, goneVideos.get);
  const names = usePostNames();
  const missing = useMemo(() => {
    const listed = new Set(rows.map(({ id }) => id));
    return clips.flatMap((clip) => postOf(clip, names) ?? []).filter((id) => !listed.has(id));
  }, [rows, clips, names]);
  // The rows below read the answers: "Posted" goes off one whose post was deleted.
  usePostFates(missing, canWatch && isKnown);
  // One value for the whole library, so this looks again after each change to it.
  const library = useSyncExternalStore(logClips.subscribe, logClips.postIds, logClips.postIds);
  const saved = useMemo(() => library && new Set([...library].map((id) => names.get(id) ?? id)), [library, names]);
  const posted = useMemo(
    () =>
      // They have no day of filming here, and nobody wrote down whether they were the send.
      day || onlySends || saved === null
        ? []
        : rows
            .filter(
              (row) =>
                row.isMine &&
                !saved.has(row.id) &&
                (!thisLog || row.logUuid === tickUuid) &&
                (angle === undefined || row.angle === angle),
            )
            .map((row) => ({ row, video: shownRow(row) }))
            .filter(({ video }) => !isHidden(gone, video) && !isDeleted(video)),
    [rows, gone, saved, thisLog, tickUuid, angle, day, onlySends],
  );
  if (posted.length === 0) {
    return null;
  }
  const videos = posted.map(({ video }) => video);
  const open = (video: ShownVideo) => {
    hapticSelection();
    openVideo({ video, list: { videos, from: { kind: 'climb', boardName, uuid: climbUuid, name: climbName } } });
  };
  return (
    <View testID="posted-elsewhere">
      {posted.map(({ row, video }) => (
        <PostedRow key={row.id} row={row} video={video} onOpen={open} />
      ))}
    </View>
  );
}

/** Drawing only. */
export const PostedRow = memo(function PostedRow({
  row,
  video,
  onOpen,
}: {
  row: Pick<ClimbVideo, 'angle' | 'isMirror' | 'postedAt'>;
  video: ShownVideo;
  onOpen: (video: ShownVideo) => void;
}) {
  const { t, i18n } = useTranslation('video');
  const { systemColors } = useTheme();
  const words = useVideoWords()(video);
  const name = [t('attempts.shared'), t('compare.angle', { angle: row.angle }), row.isMirror && t('attempts.mirror')]
    .filter(Boolean)
    .join(' · ');
  const when = attemptDate(Date.parse(row.postedAt), i18n.language);
  const detail = [video.seconds === null ? null : formatClock(video.seconds), words?.short ?? t('attempts.notHere')]
    .filter(Boolean)
    .join(' · ');
  return (
    <PressableSurface
      onPress={() => onOpen(video)}
      feedback="opacity"
      accessibilityLabel={t('attempts.watch', { label: [name, when, detail].join(', ') })}
      style={[styles.row, { borderBottomColor: systemColors.separator }]}
    >
      <View style={[styles.picture, { backgroundColor: systemColors.fill }]}>
        <PosterCard video={video} />
      </View>
      <View style={styles.words}>
        <Text variant="headline">{name}</Text>
        <Text variant="subheadline">{when}</Text>
        <Text variant="footnote" color={systemColors.secondaryLabel}>
          {detail}
        </Text>
      </View>
    </PressableSurface>
  );
});

// As the rows of saved attempts below them (AttemptRow, AttemptStill).
const styles = StyleSheet.create({
  row: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing[3],
    paddingVertical: spacing[3],
    borderBottomWidth: StyleSheet.hairlineWidth,
  },
  picture: { width: 72, height: 88, borderRadius: borderRadius.md, overflow: 'hidden' },
  words: { flex: 1, gap: spacing[1] },
});
