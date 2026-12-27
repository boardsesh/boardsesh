import { memo, type ReactNode } from 'react';
import { StyleSheet, View } from 'react-native';
import { useTranslation } from 'react-i18next';
import { useAuthGeneration } from '../../hooks/use-auth-generation';
import type { ShownVideo } from '../../lib/climb-videos/shown-video';
import { boardTypeName } from '../../lib/climb-videos/video-place';
import { useTheme } from '../../providers/theme-provider';
import { borderRadius, spacing } from '../../theme/tokens';
import { useClimbName } from '../attempts/use-climb-name';
import { OfflineDownloadProgressBar } from '../board-discovery/OfflineDownloadProgressBar';
import { PosterCard } from '../climb-videos/LogVideoPicture';
import { InsetGroupedCell, type InsetGroupedCellPosition } from '../InsetGroupedCell';
import type { NestedSheet } from '../report-problem/ReportProblemSheet';
import { Text } from '../Text';
import { TextAction } from '../TextAction';
import { useChangeLog } from '../video-player/use-change-log';
import { useDeleteVideo } from '../video-player/use-delete-video';
import { useOwnWords } from '../video-player/use-own-words';

const noop = () => {};

type Action = { title: string; onPress: () => void };
type PostingCellProps = {
  video: ShownVideo;
  position: InsetGroupedCellPosition;
  /** Where it is, in words. */
  line: string | null;
  isWrong?: boolean;
  note?: string | null;
  /** The way out, on the leading side. */
  remove?: Action | null;
  /** They stay together, also where they go under each other. The one that gets it posted comes last, where the thumb is. */
  answers?: readonly Action[];
  /** Only for a story. The app reads its own out of the file. */
  still?: ReactNode;
};

export function PostingCell({
  video,
  position,
  line,
  isWrong = false,
  note = null,
  remove = null,
  answers = [],
  still,
}: PostingCellProps) {
  const { t } = useTranslation(['video', 'session']);
  const { systemColors, brandColors } = useTheme();
  const { climb, stage, post, id } = video;
  const name = useClimbName()(climb.name ?? '');
  const about = [
    climb.boardName ? boardTypeName(climb.boardName, t) : null,
    t('video:compare.angle', { angle: climb.angle }),
  ]
    .filter(Boolean)
    .join(' · ');
  const button = ({ title, onPress }: Action) => (
    <TextAction key={title} label={title} onPress={onPress} accessibilityLabel={`${title}, ${name}`} wraps />
  );
  return (
    <InsetGroupedCell position={position}>
      <View style={styles.card} testID={`posting-${id}`}>
        <View style={styles.row}>
          <View style={[styles.still, { backgroundColor: systemColors.fill }]}>
            {still ?? <PosterCard video={video} />}
          </View>
          <View style={styles.words}>
            <Text variant="headline">{name}</Text>
            <Text variant="subheadline" color={systemColors.secondaryLabel}>
              {about}
            </Text>
            <Text variant="subheadline" numeric color={isWrong ? brandColors.error : systemColors.secondaryLabel}>
              {line}
            </Text>
            {note ? (
              <Text variant="footnote" color={systemColors.secondaryLabel}>
                {note}
              </Text>
            ) : null}
            {stage.kind === 'uploading' ? (
              <OfflineDownloadProgressBar fraction={(post?.percent ?? 0) / 100} isTrackClear />
            ) : null}
          </View>
        </View>
        {remove || answers.length > 0 ? (
          <View style={styles.actions} testID={`answers-for-${id}`}>
            {remove ? button(remove) : null}
            {answers.length > 0 ? <View style={styles.answers}>{answers.map(button)}</View> : null}
          </View>
        ) : null}
      </View>
    </InsetGroupedCell>
  );
}

type PostingVideoProps = Pick<PostingCellProps, 'video' | 'position' | 'still'> & {
  /** The sheet is up. What changes after that is read out. */
  isActive: boolean;
  onSeeRules: (id: string) => void;
  /** Which logs it can go on comes up over the sheet that this is in. */
  nested?: NestedSheet;
  onNest?: () => void;
};

/** One video that is being posted, or that didn't post: where it is, and what can be done about it right here. */
export const PostingVideo = memo(function PostingVideo({ nested, onNest, ...row }: PostingVideoProps) {
  return row.video.stage.kind === 'live' ? (
    <PostedVideo {...row} nested={nested} onNest={onNest} />
  ) : (
    <VideoOnItsWay {...row} />
  );
});

function VideoOnItsWay({ video, isActive, onSeeRules, ...cell }: Omit<PostingVideoProps, 'nested' | 'onNest'>) {
  const own = useOwnWords(video, { isActive, follow: noop, seeRules: () => onSeeRules(video.id), seeWhy: noop });
  const remove = useDeleteVideo(video, useAuthGeneration(), noop);
  return (
    <PostingCell
      {...cell}
      video={video}
      line={own?.line ?? null}
      isWrong={own?.isWrong}
      note={own?.note}
      remove={own && { title: remove.label, onPress: remove.run }}
      answers={own ? [own.other, own.action].filter((answer) => answer != null) : undefined}
    />
  );
}

/** It is up. Without its log only they can watch it, and another log is the way out of that. */
function PostedVideo({ video, isActive, nested, onNest, ...cell }: Omit<PostingVideoProps, 'onSeeRules'>) {
  const { t } = useTranslation('video');
  const { noLog, whoWatches, open, sheet } = useChangeLog(video, useAuthGeneration(), {
    canChange: true,
    isActive,
    nested,
  });
  const change = () => {
    onNest?.();
    open?.();
  };
  return (
    <>
      <PostingCell
        {...cell}
        video={video}
        line={noLog ? whoWatches : t('sent.live')}
        isWrong={noLog === 'refused'}
        answers={noLog && open ? [{ title: t('log.change'), onPress: change }] : undefined}
      />
      {sheet}
    </>
  );
}

const styles = StyleSheet.create({
  card: { padding: spacing[4], gap: spacing[4] },
  row: { flexDirection: 'row', gap: spacing[3] },
  still: {
    width: 48,
    height: 68,
    borderRadius: borderRadius.md,
    overflow: 'hidden',
  },
  words: { flex: 1, minWidth: 0, gap: 2 },
  // The gaps keep the tap targets apart, which are taller and wider than the words.
  actions: { flexDirection: 'row', flexWrap: 'wrap', columnGap: spacing[5], rowGap: spacing[6] },
  answers: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    justifyContent: 'flex-end',
    maxWidth: '100%',
    marginStart: 'auto',
    columnGap: spacing[5],
    rowGap: spacing[6],
  },
});
