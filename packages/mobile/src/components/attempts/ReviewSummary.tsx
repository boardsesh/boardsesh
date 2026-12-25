import { getLayoutDisplayName } from '@boardsesh/profile-stats';
import { withAlpha, brandColorsDark } from '@boardsesh/velvet-tokens';
import { useTranslation } from 'react-i18next';
import { FlatList, StyleSheet, View, useWindowDimensions } from 'react-native';
import type { ReviewClip } from '../../lib/attempts/review';
import type { Archive } from '../../lib/attempts/use-archive';
import { getCachedDateTimeFormat } from '../../lib/intl-formatter-cache';
import { borderRadius, spacing } from '../../theme/tokens';
import { Icon } from '../Icon';
import { PressableSurface } from '../PressableSurface';
import { Text } from '../Text';
import { storyColors as colors } from '../story-player/story-palette';
import { formatClock } from '../video-compare/format-clock';
import { AttemptStill } from './AttemptStill';
import type { VideoReview } from './use-video-review';

type Props = { archive: Archive; review: VideoReview };
const cover = (item: ReviewClip) => ({ ...item, coverMs: Math.floor(item.durationMs / 2), local: !item.missing });
const key = (item: ReviewClip) => item.id;
function Header({ archive, review }: Props) {
  const { t } = useTranslation('video');
  const { clips, count, covers, saved } = review;
  const remaining = clips.length - count;
  const complete = clips.length === 0;
  const heading = count ? t('bulk.ready', { number: count }) : t('bulk.remaining', { number: remaining });
  return (
    <View style={[styles.intro, complete && styles.center]}>
      {covers && saved ? (
        <View style={[styles.receipt, complete && styles.stack]}>
          <View
            style={[styles.covers, complete && styles.largeCovers]}
            accessibilityElementsHidden
            importantForAccessibility="no-hide-descendants"
          >
            {covers
              .slice()
              .reverse()
              .map((item, index) => {
                const place = index - (covers.length - 1) / 2;
                return (
                  <View
                    key={item.id}
                    style={[
                      styles.paper,
                      { transform: [{ translateX: place * (complete ? 36 : 16) }, { rotate: place * 12 + 'deg' }] },
                    ]}
                  >
                    <AttemptStill
                      archive={archive}
                      attempt={cover(item)}
                      style={complete ? styles.largePoster : styles.poster}
                    />
                  </View>
                );
              })}
          </View>
          <View style={[styles.message, complete && styles.centerMessage]}>
            <Icon name="tick.fill" size={28} color={brandColorsDark.success} />
            <Text
              variant="title1"
              emphasized
              accessibilityRole="alert"
              color={colors.label}
              style={complete ? styles.centerText : undefined}
            >
              {t('bulk.saved', { number: saved })}
            </Text>
          </View>
        </View>
      ) : (
        <Text variant="largeTitle" emphasized color={colors.label} accessibilityRole="header">
          {heading}
        </Text>
      )}
      {remaining > 0 && (count > 0 || saved > 0) ? (
        <Text variant="subheadline" color={colors.secondaryLabel}>
          {t('bulk.remaining', { number: remaining })}
        </Text>
      ) : null}
      {!saved && clips.length > 0 ? (
        <View style={styles.bar}>
          {clips.length <= 24 ? (
            clips.map((item) => (
              <View
                key={item.id}
                style={[styles.step, !!item.outcome && !!item.project && !item.missing && styles.done]}
              />
            ))
          ) : (
            <View style={styles.step}>
              <View style={[styles.done, styles.progress, { width: `${(100 * count) / clips.length}%` }]} />
            </View>
          )}
        </View>
      ) : null}
    </View>
  );
}

function Track({
  archive,
  item,
  index,
  total,
  day,
  showDay,
  watch,
  busy,
}: {
  archive: Archive;
  item: ReviewClip;
  index: number;
  total: number;
  day: string;
  showDay: boolean;
  watch: (id: string) => void;
  busy: boolean;
}) {
  const { t, i18n } = useTranslation('video');
  const { t: session } = useTranslation('session');
  const { fontScale, width } = useWindowDimensions();
  const stacked = fontScale > 1.2 || width < 355;
  const { project, filmedMs, missing, outcome } = item;
  const time = filmedMs
    ? getCachedDateTimeFormat(i18n.language, { hour: 'numeric', minute: '2-digit' }).format(filmedMs)
    : '';
  const title = project
    ? project.climbName || session('detail.unknownClimb')
    : t('bulk.recording', { index: index + 1 });
  const board =
    project &&
    t('share.board', { board: getLayoutDisplayName(project.boardName, project.layoutId), angle: project.angle });
  const detail = [time, board, project?.isMirror && t('attempts.mirror')].filter(Boolean).join(' · ');
  const duration = formatClock(item.durationMs / 1000);
  const verdict = outcome === 'send' ? t('bulk.ascent') : t('bulk.attempt');
  const result = outcome ? verdict : t('bulk.unreviewed');
  const status = missing ? t('attempts.missing') : result;
  const needsClimb = !missing && outcome && !project;
  const iconName = outcome === 'send' ? 'tick.fill' : 'refresh';
  const label = [
    t('bulk.position', { index: index + 1, total }),
    title,
    day,
    detail,
    duration,
    project?.tickUuid && t('attempts.linked'),
    status,
    needsClimb && t('bulk.choose'),
  ]
    .filter(Boolean)
    .join(', ');
  const statusColor = missing ? colors.error : colors.secondaryLabel;
  const tag = (
    <View style={styles.status}>
      {outcome && project && !missing ? (
        <Icon name={iconName} size={17} color={outcome === 'send' ? brandColorsDark.success : colors.secondaryLabel} />
      ) : null}
      <Text variant="footnote" color={statusColor} style={styles.tag}>
        {status}
      </Text>
    </View>
  );

  return (
    <>
      {showDay ? (
        <Text variant="subheadline" emphasized accessibilityRole="header" color={colors.label} style={styles.date}>
          {day}
        </Text>
      ) : null}
      <PressableSurface
        style={styles.row}
        accessibilityLabel={label}
        disabled={busy}
        onPress={() => watch(item.id)}
        feedback="opacity"
      >
        <View>
          <AttemptStill archive={archive} attempt={cover(item)} style={styles.thumb} />
          {!missing ? (
            <Text variant="caption2" numeric emphasized color={colors.progress} style={styles.duration}>
              {duration}
            </Text>
          ) : null}
        </View>
        <View style={styles.words}>
          <View style={styles.name}>
            <Text variant="headline" emphasized color={colors.label} style={styles.tag}>
              {title}
            </Text>
            {project?.tickUuid ? <Icon name="logbook" size={14} color={colors.secondaryLabel} /> : null}
          </View>
          {detail ? (
            <Text variant="footnote" color={colors.secondaryLabel}>
              {detail}
            </Text>
          ) : null}
          {needsClimb ? (
            <Text variant="footnote" color={colors.accent}>
              {t('bulk.choose')}
            </Text>
          ) : null}
          {stacked ? tag : null}
        </View>
        {!stacked ? <View style={styles.side}>{tag}</View> : null}
      </PressableSurface>
    </>
  );
}

export function ReviewSummary({ archive, review }: Props) {
  const { t, i18n } = useTranslation('video');
  const { t: common } = useTranslation('common');
  const { clips, count, busy, saved } = review;
  const date = getCachedDateTimeFormat(i18n.language, {
    weekday: 'short',
    day: 'numeric',
    month: 'short',
    year: 'numeric',
  });
  const day = (item: ReviewClip) => (item.filmedMs ? date.format(item.filmedMs) : t('bulk.unknown'));
  const next = clips.length ? t('bulk.resume', { number: clips.length }) : common('actions.done');
  const action = count ? t('bulk.finish', { number: count }) : next;
  const activate = () => {
    if (count) {
      review.finish();
    } else if (clips.length) {
      review.watch(clips[0].id);
    } else {
      review.back();
    }
  };
  return (
    <>
      <FlatList
        key={saved ? 'receipt' : 'selection'}
        data={clips}
        initialNumToRender={8}
        maxToRenderPerBatch={5}
        windowSize={3}
        keyExtractor={key}
        contentContainerStyle={styles.list}
        ListHeaderComponent={<Header archive={archive} review={review} />}
        ListHeaderComponentStyle={clips.length ? undefined : styles.center}
        renderItem={({ item, index }) => (
          <Track
            archive={archive}
            item={item}
            index={index}
            total={clips.length}
            day={day(item)}
            showDay={index === 0 || day(clips[index - 1]) !== day(item)}
            watch={review.watch}
            busy={busy}
          />
        )}
      />
      <View style={styles.footer}>
        <View style={styles.private}>
          <Icon name="lock" color={colors.secondaryLabel} size={14} />
          <Text variant="footnote" color={colors.secondaryLabel} style={styles.tag}>
            {t('bulk.private')}
          </Text>
        </View>
        <PressableSurface
          accessibilityLabel={action}
          style={styles.confirm}
          disabled={busy}
          onPress={activate}
          testID={count ? 'save-reviewed-videos' : 'review-continue'}
        >
          <Text emphasized variant="headline" color={colors.onFill} style={styles.centerText}>
            {action}
          </Text>
        </PressableSurface>
      </View>
    </>
  );
}

const styles = StyleSheet.create({
  list: { flexGrow: 1, paddingHorizontal: spacing[5], paddingBottom: spacing[4] },
  intro: { gap: spacing[2], paddingTop: spacing[3], paddingBottom: spacing[1] },
  bar: { flexDirection: 'row', gap: spacing[1], marginTop: spacing[3] },
  step: { height: 4, flex: 1, backgroundColor: colors.quiet, borderRadius: borderRadius.full },
  progress: { height: 4, borderRadius: borderRadius.full },
  done: { backgroundColor: colors.accent },
  receipt: { flexDirection: 'row', gap: spacing[5], alignItems: 'center', paddingBottom: spacing[3] },
  stack: { flexDirection: 'column', gap: spacing[8] },
  center: { flexGrow: 1, alignItems: 'center', justifyContent: 'center' },
  centerMessage: { alignItems: 'center' },
  centerText: { textAlign: 'center' },
  message: { gap: spacing[2], flexShrink: 1 },
  covers: { width: 110, height: 110, alignItems: 'center', justifyContent: 'center' },
  largeCovers: { width: 210, height: 190 },
  paper: { position: 'absolute', padding: 2, backgroundColor: colors.card, borderRadius: borderRadius.lg },
  poster: { width: 68, height: 88, borderRadius: borderRadius.md },
  largePoster: { width: 124, height: 164, borderRadius: borderRadius.lg },
  date: { marginTop: spacing[6], marginBottom: spacing[2] },
  row: { flexDirection: 'row', gap: spacing[3], alignItems: 'center', paddingVertical: spacing[2] },
  thumb: { width: 52, height: 66, borderRadius: borderRadius.md },
  duration: {
    position: 'absolute',
    bottom: 3,
    right: 3,
    backgroundColor: withAlpha(colors.ground, 0.75),
    paddingHorizontal: spacing[1],
    borderRadius: borderRadius.sm,
    overflow: 'hidden',
  },
  words: { flex: 1, gap: spacing[1] },
  name: { flexDirection: 'row', alignItems: 'center', gap: spacing[1] },
  side: { maxWidth: '30%' },
  status: { flexDirection: 'row', alignItems: 'center', gap: spacing[1] },
  tag: { flexShrink: 1 },
  footer: { paddingHorizontal: spacing[5], paddingBottom: spacing[3], paddingTop: spacing[2], gap: spacing[3] },
  private: { flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: spacing[1] },
  confirm: {
    backgroundColor: colors.fill,
    minHeight: 56,
    borderRadius: borderRadius.full,
    paddingHorizontal: spacing[4],
    paddingVertical: spacing[3],
    alignItems: 'center',
    justifyContent: 'center',
  },
});
